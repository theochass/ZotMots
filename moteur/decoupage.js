/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Découpage du texte en mots.
 *
 * - apostrophes unifiées, traits d'union conditionnels retirés ;
 * - élisions séparées (l', d', qu', jusqu'…) et pronoms inversés détachés (-t-il, -vous…),
 *   sans casser les mots que Lexique connaît en entier (« aujourd'hui », « rendez-vous ») ;
 * - un mot à trait d'union inconnu des dictionnaires reste entier : c'est un composé.
 *
 * L'analyse (analyse.js) découpe ainsi chaque bloc du livre ; le lecteur de PDF (pdf.js) s'en
 * sert pour savoir de quels mots une suite de lettres est faite. */
var MotsDecoupage = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const Outils = typeof require === "function" && typeof module !== "undefined" ? require("./outils.js") : MotsOutils;

  // L'apostrophe courbe, sous laquelle toutes les apostrophes sont unifiées, et le trait d'union
  // conditionnel, invisible, qui dit seulement où un mot peut être coupé en fin de ligne.
  const APOSTROPHE = "’";
  const TRAIT_CONDITIONNEL = "\u00ad";
  // Ce qui s'élide devant une voyelle.
  const ELISIONS = new Set(["l", "d", "j", "m", "t", "s", "n", "c", "ç", "qu", "jusqu", "lorsqu", "puisqu", "quoiqu", "presqu", "quelqu"]);
  // Pronoms et particules qui s'accrochent par un trait d'union : dit-il, a-t-il, dites-le-moi, cet homme-là.
  const ACCROCHES = new Set(["je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ce",
    "le", "la", "les", "lui", "leur", "moi", "toi", "y", "en", "ci", "là"]);
  // La longueur de la plus longue élision, et celle du plus long segment accroché (« quelqu’elles »,
  // s'il existait) : un texte plus long n'est ni l'une ni l'autre, sans qu'il faille le lire.
  const PLUS_LONGUE_ELISION = Math.max(...[...ELISIONS].map(elision => elision.length));
  const PLUS_LONGUE_ACCROCHE = PLUS_LONGUE_ELISION + 1 + Math.max(...[...ACCROCHES].map(accroche => accroche.length));
  // Une suite de lettres, avec des apostrophes ou des traits d'union à l'intérieur.
  const MOT = new RegExp(`[${Outils.LETTRE}]+(?:[’\\-][${Outils.LETTRE}]+)*’?`, "gu");
  // Ce qui oblige à réécrire le texte : trait d'union conditionnel, apostrophe droite, apostrophe
  // de lettre modificative, guillemet simple ouvrant, trait d'union insécable.
  const A_NORMALISER = /[\u00ad'ʼ‘‑]/;

  /* Le texte avec ses apostrophes unifiées et sans traits d'union conditionnels, et, pour
   * chaque caractère rendu, sa position d'origine (null quand le texte n'a pas changé). */
  function normaliserAvecPositions(texte) {
    if (!A_NORMALISER.test(texte)) return [texte, null];
    let caracteres = [], positions = [];
    for (let position = 0; position < texte.length; position++) {
      let caractere = texte[position];
      if (caractere === TRAIT_CONDITIONNEL) continue;
      // Une apostrophe droite n'en est une que collée à une lettre : sinon c'est un guillemet.
      if ((caractere === "'" || caractere === "ʼ" || caractere === "‘")
          && Outils.estLettre(Outils.caractereAvant(texte, position))) {
        caractere = APOSTROPHE;
      }
      else if (caractere === "‑") caractere = "-"; // trait d'union insécable
      caracteres.push(caractere);
      positions.push(position);
    }
    return [caracteres.join(""), positions];
  }

  // Le texte aux apostrophes unifiées et sans traits d'union conditionnels, sans les positions.
  function normaliser(texte) {
    return normaliserAvecPositions(texte)[0];
  }

  /* Les mots du texte, dans l'ordre, avec leur position dans le texte donné : { texte, debut, fin }.
   * « texte » est le mot normalisé ; « debut » et « fin » se rapportent au texte reçu, et non au
   * texte normalisé, qui peut être plus court. « lexiques » : un objet Lexiques. */
  function decouper(texte, lexiques) {
    let [normalise, positions] = normaliserAvecPositions(texte);
    let mots = [];
    for (let trouve of normalise.matchAll(MOT)) {
      for (let [debut, fin] of morceaux(normalise, trouve.index, trouve.index + trouve[0].length, lexiques)) {
        mots.push({
          texte: normalise.slice(debut, fin),
          debut: positions ? positions[debut] : debut,
          fin: positions ? positions[fin - 1] + 1 : fin,
        });
      }
    }
    return mots;
  }

  /* Ce qui suit le dernier trait d'union est-il un pronom ou une particule accrochés ?
   * « il » dans « dit-il », « t’en » dans « va-t’en ». */
  function estAccroche(segment) {
    segment = segment.toLowerCase();
    if (ACCROCHES.has(segment)) return true;
    let apostrophe = segment.indexOf(APOSTROPHE);
    return apostrophe >= 0 && ELISIONS.has(segment.slice(0, apostrophe)) && ACCROCHES.has(segment.slice(apostrophe + 1));
  }

  /* Découpe une suite de lettres, d'apostrophes et de traits d'union en mots.
   * « Connu en entier » veut dire : entrée de Lexique. Hunspell ne peut pas servir ici,
   * car ses règles acceptent « l’époux » et « dit-il » comme des mots entiers.
   * La suite va de « debut » à « fin » dans « texte », déjà normalisé. Rend la liste des
   * [début, fin] de ses mots.
   *
   * La suite est rognée par ses deux bouts, tour à tour : une élision s'en détache à gauche, un
   * pronom accroché à droite, jusqu'à ce qu'il reste un mot à garder entier. Rien n'est relu : les
   * apostrophes et les traits d'union sont relevés une fois (« separateurs »), et chaque tour ne
   * regarde que les deux bouts. Une chaîne de cent mille « -il » ou « l’ », telle qu'un livre mal fait
   * peut en contenir, se découpe ainsi en un temps proportionnel à sa longueur, et sans que la
   * fonction se rappelle elle-même. */
  function morceaux(texte, debut, fin, lexiques) {
    let separateurs = [];
    for (let position = debut; position < fin; position++) {
      let caractere = texte[position];
      if (caractere === APOSTROPHE || caractere === "-") separateurs.push(position);
    }
    // Les mots détachés à gauche, dans l'ordre ; ceux détachés à droite, du dernier au premier.
    let gauche = [], droite = [];
    // Les séparateurs encore dans la suite sont ceux de rang « premier » à « dernier » exclu.
    let premier = 0, dernier = separateurs.length;
    for (;;) {
      if (premier === dernier) break;
      // Une apostrophe finale n'appartient au mot que pour une élision (« l’ » en fin de ligne).
      if (separateurs[dernier - 1] === fin - 1 && texte[fin - 1] === APOSTROPHE) {
        if (fin - 1 - debut <= PLUS_LONGUE_ELISION && ELISIONS.has(texte.slice(debut, fin - 1).toLowerCase())) break;
        fin--;
        dernier--;
        continue;
      }
      // Au-delà de la longueur du plus long mot de Lexique, la suite n'y est pas : inutile de la lire.
      let entier = false;
      if (fin - debut <= lexiques.longueurMaximale) {
        let mot = texte.slice(debut, fin);
        entier = lexiques.dansLexique(mot) && !lexiques.estInversion(mot);
      }
      // Élision en tête : « l’époux », « jusqu’au », « qu’est-ce ». Une locution que
      // Lexique connaît en entier (« c’est-à-dire ») n'est pas coupée. L'élision ne contient pas de
      // trait d'union : son apostrophe est donc le premier séparateur de la suite.
      let apostrophe = separateurs[premier];
      if (texte[apostrophe] === APOSTROPHE && apostrophe - debut <= PLUS_LONGUE_ELISION
          && ELISIONS.has(texte.slice(debut, apostrophe).toLowerCase())
          && !(entier && dernier - premier > 1)) {
        gauche.push([debut, apostrophe + 1]);
        debut = apostrophe + 1;
        premier++;
        continue;
      }
      // « aujourd’hui », « prud’homme », « rendez-vous » : connus en entier, on n'y touche pas.
      if (entier) break;
      // Pronoms inversés et particules en queue : « dit-il », « a-t-il », « dites-le-moi ». Ce qui
      // suit le dernier trait d'union contient au plus une apostrophe (« va-t’en ») : ce trait
      // d'union est donc le dernier séparateur, ou l'avant-dernier.
      let rang = dernier - 1;
      if (texte[separateurs[rang]] !== "-") rang--;
      if (rang < premier || texte[separateurs[rang]] !== "-") break;
      let tiret = separateurs[rang];
      if (fin - tiret - 1 > PLUS_LONGUE_ACCROCHE || !estAccroche(texte.slice(tiret + 1, fin))) break;
      // Le segment accroché se découpe à son tour (« t’en » : « t’ », « en ») ; il n'a pas de trait d'union.
      droite.push(rang === dernier - 1 ? [[tiret + 1, fin]] : morceaux(texte, tiret + 1, fin, lexiques));
      fin = tiret;
      dernier = rang;
      // Le « t » euphonique de « a-t-il » n'est pas un mot.
      if (fin - debut >= 2 && texte[fin - 2] === "-" && (texte[fin - 1] === "t" || texte[fin - 1] === "T")) {
        fin -= 2;
        dernier--;
      }
    }
    // Ce qui reste est gardé entier : mot simple, mot connu de Lexique, composé inconnu, mot à
    // apostrophe intérieure.
    let mots = gauche;
    mots.push([debut, fin]);
    for (let rang = droite.length - 1; rang >= 0; rang--) {
      for (let mot of droite[rang]) mots.push(mot);
    }
    return mots;
  }

  return { APOSTROPHE, ELISIONS, ACCROCHES, normaliser, normaliserAvecPositions, decouper };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsDecoupage;
