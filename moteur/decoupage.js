/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Découpage du texte en mots.
 *
 * - apostrophes unifiées, traits d'union conditionnels retirés ;
 * - élisions séparées (l', d', qu', jusqu'…) et pronoms inversés détachés (-t-il, -vous…),
 *   sans casser les mots que Lexique connaît en entier (« aujourd'hui », « rendez-vous ») ;
 * - un mot à trait d'union inconnu des dictionnaires reste entier : c'est un composé. */
var MotsDecoupage = (function () {
  const Outils = typeof require === "function" && typeof module !== "undefined" ? require("./outils.js") : MotsOutils;

  const APOSTROPHE = "’";
  const TRAIT_CONDITIONNEL = "\u00ad";
  // Ce qui s'élide devant une voyelle.
  const ELISIONS = new Set(["l", "d", "j", "m", "t", "s", "n", "c", "ç", "qu", "jusqu", "lorsqu", "puisqu", "quoiqu", "presqu", "quelqu"]);
  // Pronoms et particules qui s'accrochent par un trait d'union : dit-il, a-t-il, dites-le-moi, cet homme-là.
  const ACCROCHES = new Set(["je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ce",
    "le", "la", "les", "lui", "leur", "moi", "toi", "y", "en", "ci", "là"]);
  // Une suite de lettres, avec des apostrophes ou des traits d'union à l'intérieur.
  const MOT = new RegExp(`[${Outils.LETTRE}]+(?:[’\\-][${Outils.LETTRE}]+)*’?`, "gu");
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

  function normaliser(texte) {
    return normaliserAvecPositions(texte)[0];
  }

  // Les mots du texte, dans l'ordre, avec leur position dans le texte donné.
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
   * car ses règles acceptent « l’époux » et « dit-il » comme des mots entiers. */
  function morceaux(texte, debut, fin, lexiques) {
    let mot = texte.slice(debut, fin);
    if (!mot.includes(APOSTROPHE) && !mot.includes("-")) return [[debut, fin]];
    // Une apostrophe finale n'appartient au mot que pour une élision (« l’ » en fin de ligne).
    if (mot.endsWith(APOSTROPHE)) {
      if (ELISIONS.has(mot.slice(0, -1).toLowerCase())) return [[debut, fin]];
      return morceaux(texte, debut, fin - 1, lexiques);
    }
    let entier = lexiques.dansLexique(mot) && !lexiques.estInversion(mot);
    // Élision en tête : « l’époux », « jusqu’au », « qu’est-ce ». Une locution que
    // Lexique connaît en entier (« c’est-à-dire ») n'est pas coupée.
    let apostrophe = mot.indexOf(APOSTROPHE);
    if (apostrophe > 0 && ELISIONS.has(mot.slice(0, apostrophe).toLowerCase())) {
      let reste = mot.slice(apostrophe + 1);
      if (!(entier && (reste.includes("-") || reste.includes(APOSTROPHE)))) {
        let coupe = debut + apostrophe + 1;
        return [[debut, coupe], ...morceaux(texte, coupe, fin, lexiques)];
      }
    }
    // « aujourd’hui », « prud’homme », « rendez-vous » : connus en entier, on n'y touche pas.
    if (entier) return [[debut, fin]];
    // Pronoms inversés et particules en queue : « dit-il », « a-t-il », « dites-le-moi ».
    let tiret = texte.lastIndexOf("-", fin - 1);
    if (tiret > debut && estAccroche(texte.slice(tiret + 1, fin))) {
      let finDuReste = tiret;
      // Le « t » euphonique de « a-t-il » n'est pas un mot.
      if (texte.slice(debut, finDuReste).toLowerCase().endsWith("-t")) finDuReste -= 2;
      return [...morceaux(texte, debut, finDuReste, lexiques), ...morceaux(texte, tiret + 1, fin, lexiques)];
    }
    // Composé inconnu de Lexique, ou mot à apostrophe intérieure : gardé entier.
    return [[debut, fin]];
  }

  return { APOSTROPHE, ELISIONS, ACCROCHES, normaliser, normaliserAvecPositions, decouper };
})();

if (typeof module !== "undefined") module.exports = MotsDecoupage;
