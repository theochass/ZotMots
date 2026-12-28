/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture du texte d'un PDF, tel que Zotero le rend.
 *
 * Zotero lit le PDF en entier et rend son texte page par page (un saut de page entre deux
 * pages), un paragraphe par ligne, sans coordonnées ni italiques. Ce lecteur en fait les blocs
 * que l'analyse attend :
 * - numéros de page et lignes répétées en tête ou en pied de page (titre courant) retirés ;
 * - paragraphe coupé par un changement de page continué, le mot coupé à cet endroit étant
 *   recollé si la forme recollée existe dans un lexique ;
 * - traits d'union rétablis : Zotero recolle sans condition tout mot coupé en fin de ligne,
 *   ce qui donne « demanda-telle » ou « infolio ». Le trait d'union est remis quand la forme
 *   collée est inconnue et que la forme à trait d'union est connue : écrite ailleurs dans le
 *   livre, présente dans un lexique ou dans le Wiktionnaire, ou faite d'un verbe et de son pronom ;
 * - pages sans aucun texte signalées : elles sont peut-être numérisées. Aucune reconnaissance
 *   de caractères n'est lancée.
 *
 * La page indiquée pour un mot est le rang de la page dans le fichier. Faute de coordonnées,
 * l'ordre des colonnes est celui que Zotero a trouvé, et les italiques sont inconnues.
 *
 * Le PDF lui-même n'est jamais ouvert ici : zotmots.js demande son texte à Zotero et le passe au
 * fil de travail. Le résultat est le « document » que décrit analyse.js. */
var MotsPdf = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Outils = charger ? require("./outils.js") : MotsOutils;
  const Decoupage = charger ? require("./decoupage.js") : MotsDecoupage;

  /* Le PDF ne peut pas être analysé ; le message, en français, dit pourquoi. */
  class ErreurPdf extends Error {}

  // En dessous de ce nombre de lettres, un fichier n'a « presque pas de texte ».
  const LETTRES_MINIMALES = 20;
  // Une ligne de tête ou de pied répétée sur ce nombre de pages au moins est un en-tête ou un pied de page.
  const REPETITIONS_MINIMALES = 3;
  // Nombre de paragraphes regardés en tête et en pied de chaque page.
  const PARAGRAPHES_DE_MARGE = 2;
  // Nombre de pages sans texte nommées dans l'avertissement.
  const PAGES_NOMMEES = 12;
  /* Longueur au-delà de laquelle une suite de lettres n'est pas examinée pour y remettre un trait
   * d'union. Chaque place entre deux lettres est essayée, et chaque essai relit la suite : le
   * travail croît comme le carré de la longueur, et un « mot » de cent mille lettres épuiserait la
   * mémoire. Les plus longs composés du français (« arrière-arrière-grand-père ») ont une trentaine
   * de lettres, et aucun mot attesté n'en a cent : trois cents laissent une marge large. */
  const SUITE_REPARABLE = 300;
  // Ce qui peut marquer, en fin de page, un mot coupé : trait d'union, trait d'union typographique,
  // trait d'union conditionnel.
  const TIRETS_DE_COUPURE = "-\u2010\u00ad";
  // Après l'un de ces signes, le paragraphe est fini : le haut de la page suivante n'en est pas la suite.
  const FIN_DE_PARAGRAPHE = ".!?…:»”\"";
  // Un paragraphe qui n'est qu'un numéro de page, en chiffres arabes ou romains, avec ce qui
  // l'orne : « 12 », « – 12 – », « Page 12 », « 12 / 340 », « xiv ».
  const NUMERO_DE_PAGE = new RegExp(`^[^\\p{L}\\p{N}]*(page[${Outils.ESPACE}]*)?(\\p{Nd}+|[ivxlcdm]+)`
    + `([${Outils.ESPACE}]*/[${Outils.ESPACE}]*\\p{Nd}+)?[^\\p{L}\\p{N}]*$`, "iu");
  // Les ligatures typographiques qu'un PDF garde d'un seul tenant, et les lettres qu'elles valent.
  const LIGATURES = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
  const UNE_LIGATURE = /[ﬀ-ﬆ]/g;
  // Une suite d'espaces ; les lettres qui commencent, puis qui finissent, un texte.
  const DES_ESPACES = new RegExp(`[${Outils.ESPACE}]+`, "g");
  const DEBUT_DE_MOT = new RegExp(`^[${Outils.LETTRE}]+`, "u");
  const FIN_DE_MOT = new RegExp(`[${Outils.LETTRE}]+$`, "u");
  // Une suite de lettres, avec des apostrophes ou des traits d'union à l'intérieur : la même que celle du découpage en mots.
  const MOT = new RegExp(`[${Outils.LETTRE}]+(?:[’\\-][${Outils.LETTRE}]+)*`, "gu");
  const MOT_FINAL = new RegExp(MOT.source + "$", "u");
  const MOT_INITIAL = new RegExp("^" + MOT.source, "u");
  // Une suite de chiffres ; une lettre qui a une casse ; une lettre qui n'est pas une capitale.
  const DES_CHIFFRES = /\p{Nd}+/gu;
  const CASSE = /[\p{Lu}\p{Ll}\p{Lt}]/u;
  const PAS_EN_CAPITALE = /[\p{Ll}\p{Lt}]/u;
  // Ce qui reste accroché à un nom par un trait d'union : cet homme-là, celui-ci.
  const PARTICULES = new Set(["ci", "là"]);

  // Un seul caractère, qui est une lettre minuscule.
  const estMinuscule = caractere => /^\p{Ll}$/u.test(caractere);
  // str.isupper de Python : au moins une lettre à casse, et aucune en minuscule.
  const toutEnMajuscules = texte => CASSE.test(texte) && !PAS_EN_CAPITALE.test(texte);
  // Lexique donne-t-il ce mot pour un verbe ou un auxiliaire ?
  const estUnVerbe = (mot, lexiques) => lexiques.natures(mot).some(nature => nature === "VER" || nature === "AUX");

  /* Les mots d'une suite de lettres sont-ils tous connus des lexiques ? Rend ces mots, ou null. */
  function motsConnus(suite, lexiques) {
    let mots = Decoupage.decouper(suite, lexiques).map(mot => mot.texte);
    return mots.every(mot => lexiques.estAtteste(mot.replace(/’$/, ""))) ? mots : null;
  }

  /* Ce que le livre apprend sur lui-même : les mots à trait d'union qu'il écrit (en minuscules), et ses
   * noms propres, reconnus à leur majuscule en milieu de phrase. */
  function indicesDuLivre(paragraphes) {
    let composes = new Set(), nomsPropres = new Set();
    for (let paragraphe of paragraphes) {
      for (let trouve of paragraphe.matchAll(MOT)) {
        let suite = trouve[0];
        if (suite.includes("-")) composes.add(suite.toLowerCase());
        let position = trouve.index;
        for (let partie of suite.split("’")) {
          if (partie && Outils.estMajuscule(Outils.caractereA(partie, 0))) {
            let avant = Outils.rogner(paragraphe.slice(0, position));
            let precedent = Outils.caractereAvant(avant, avant.length);
            if (estMinuscule(precedent) || precedent === "," || precedent === ";" || precedent === "’") nomsPropres.add(partie);
          }
          position += partie.length + 1;
        }
      }
    }
    return { composes, nomsPropres };
  }

  /* Le Wiktionnaire connaît-il ce mot, par sa page ou comme la forme d'un mot qui en a une ?
   * Sans Wiktionnaire (« wiktionnaire » à null), la réponse est non. */
  function connuDuWiktionnaire(mot, wiktionnaire) {
    if (!wiktionnaire) return false;
    let minuscules = mot.toLowerCase();
    return wiktionnaire.ficheDuMot(mot) !== null || wiktionnaire.ficheDuMot(minuscules) !== null || wiktionnaire.basesDe(minuscules).length > 0;
  }

  /* Cette suite de lettres est-elle connue telle qu'elle est écrite ? Chacun de ses mots doit l'être, des
   * lexiques ou du Wiktionnaire. Elle n'a alors rien à réparer. */
  function connue(suite, lexiques, wiktionnaire) {
    return Decoupage.decouper(suite, lexiques).every(mot => {
      let texte = mot.texte.replace(/’$/, "");
      return lexiques.estAtteste(texte) || connuDuWiktionnaire(texte, wiktionnaire);
    });
  }

  /* « essai » est « suite » avec un trait d'union de plus : ce trait d'union est-il justifié ?
   *
   * Trois cas, et seulement eux, pour ne pas fabriquer de mots :
   * - le livre écrit ailleurs ce mot avec son trait d'union (« habitsvestes » → « habits-vestes ») ;
   * - c'est un composé que les lexiques ou le Wiktionnaire connaissent en entier (« infolio » → « in-folio ») ;
   * - c'est un verbe suivi de son pronom, ou un mot suivi de « ci » ou « là » (« demanda-telle » →
   *   « demanda-t-elle », « voyezvous » → « voyez-vous », « hommelà » → « homme-là »). Un nom propre du livre
   *   n'est pas coupé ainsi : « Argueil » n'est pas « argue-il ».
   * « indices » : { composes, nomsPropres, wiktionnaire }, chacun facultatif. */
  function traitDUnionAdmis(suite, essai, lexiques, indices = {}) {
    let { composes = null, nomsPropres = null, wiktionnaire = null } = indices;
    if (composes !== null && composes.has(essai.toLowerCase())) return true;
    let avant = Decoupage.decouper(suite, lexiques).map(mot => mot.texte);
    let mots = Decoupage.decouper(essai, lexiques).map(mot => mot.texte);
    let atteste = mot => lexiques.estAtteste(mot.replace(/’$/, ""));
    if (mots.length === avant.length) {
      // Un composé : le mot qui a reçu le trait d'union doit être connu en entier, les autres n'ayant pas changé.
      let rang = mots.findIndex((mot, place) => mot !== avant[place]);
      return rang >= 0 && mots.every((mot, place) => place === rang || mot === avant[place])
        && (atteste(mots[rang]) || (wiktionnaire !== null && wiktionnaire.ficheDuMot(mots[rang]) !== null));
    }
    // Le trait d'union a détaché un mot : ce qui précède doit être un verbe, ou ce qui suit « ci » ou « là ».
    if (!mots.every(atteste)) return false;
    if (nomsPropres !== null && suite.split("’").some(partie => nomsPropres.has(partie))) return false;
    let rang = 0;
    while (rang < avant.length && rang < mots.length && avant[rang] === mots[rang]) rang++;
    let suivant = mots[rang + 1];
    return suivant !== undefined && (estUnVerbe(mots[rang], lexiques) || PARTICULES.has(suivant.toLowerCase()));
  }

  /* Le trait d'union qu'il faut remettre dans une suite de lettres inconnue : rend la suite corrigée, ou null.
   * Chaque place entre deux lettres est essayée, de gauche à droite ; la première qui convient est gardée. */
  function avecTraitDUnion(suite, lexiques, indices = {}) {
    let essais = [];
    for (let position = 1; position < suite.length; position++) {
      if (Outils.estLettre(suite[position - 1]) && Outils.estLettre(suite[position])) essais.push(suite.slice(0, position) + "-" + suite.slice(position));
    }
    // Ce que le livre écrit ailleurs passe d'abord : « pêlemêle » redevient « pêle-mêle » si le livre l'écrit ainsi.
    let { composes = null, wiktionnaire = null } = indices;
    let ecrit = composes !== null ? essais.find(essai => composes.has(essai.toLowerCase())) : undefined;
    if (ecrit !== undefined) return ecrit;
    // Sinon, un mot que le Wiktionnaire connaît tel quel est laissé comme il est : « porteballe ».
    if (connue(suite, lexiques, wiktionnaire)) return null;
    return essais.find(essai => traitDUnionAdmis(suite, essai, lexiques, indices)) ?? null;
  }

  /* Le paragraphe avec ses traits d'union rétablis. « memoire » garde la réponse trouvée pour chaque suite.
   * Une suite de moins de quatre lettres, ou dont tous les mots sont connus des lexiques, reste comme
   * elle est ; une suite démesurée aussi (voir SUITE_REPARABLE), sans être gardée en mémoire. */
  function retablirLesTraitsDUnion(texte, lexiques, indices = {}, memoire = new Map()) {
    return texte.replace(MOT, suite => {
      if (suite.length > SUITE_REPARABLE) return suite;
      let reponse = memoire.get(suite);
      if (reponse === undefined) {
        reponse = suite.length < 4 || motsConnus(suite, lexiques) !== null ? suite : avecTraitDUnion(suite, lexiques, indices) ?? suite;
        memoire.set(suite, reponse);
      }
      return reponse;
    });
  }

  /* Texte d'une ligne de marge, chiffres neutralisés : « Chapitre 3 » et « Chapitre 4 » se valent. */
  function cleDeMarge(texte) {
    return Outils.rogner(texte.toLowerCase().replace(DES_CHIFFRES, "#"));
  }

  /* Les paragraphes de tête et de pied d'une page : [zone, rang], « zone » valant « haut » ou « bas ».
   * Sur une page courte, un même paragraphe peut être des deux zones. */
  function* paragraphesDeMarge(paragraphes) {
    for (let rang = 0; rang < paragraphes.length; rang++) {
      if (rang < PARAGRAPHES_DE_MARGE) yield ["haut", rang];
      if (rang >= paragraphes.length - PARAGRAPHES_DE_MARGE) yield ["bas", rang];
    }
  }

  /* Le mot coupé par le changement de page, et dont le tiret est resté, doit-il être recollé sans ce tiret ?
   * « avant » : la fin de page, tiret compris ; « apres » : le début de la page suivante.
   * La suite doit commencer par une minuscule. Le mot recollé doit alors être attesté, sauf si le
   * tiret est un trait d'union conditionnel, qui n'est jamais qu'une coupure. */
  function recolle(avant, apres, lexiques) {
    let debut = FIN_DE_MOT.exec(avant.slice(0, -1));
    let fin = DEBUT_DE_MOT.exec(apres);
    if (!debut || !fin || !estMinuscule(Outils.caractereA(fin[0], 0))) return false;
    // « demanda-t- » puis « elle » : le « t » d'une inversion garde son trait d'union.
    if (debut[0] === "t" && ["-", "\u2010"].includes(avant[debut.index - 1])) return false;
    if (avant.endsWith("\u00ad")) return true;
    return lexiques.estAtteste(debut[0] + fin[0]);
  }

  /* Ce qui joint la fin d'une page au début de la suivante quand un paragraphe continue :
   * rend [la fin de page, corrigée s'il le faut, et ce qui la sépare de la suite].
   *
   * Zotero retire le tiret d'un mot coupé en fin de page, sans recoller ses deux moitiés. Elles
   * sont recollées quand l'une des deux est inconnue et que l'ensemble est connu, avec ou sans
   * trait d'union : « invrai » + « semblable », « l’eau-de » + « vie ». */
  function lier(avant, apres, lexiques, indices) {
    if (TIRETS_DE_COUPURE.includes(avant[avant.length - 1])) {
      if (recolle(avant, apres, lexiques)) return [avant.slice(0, -1), ""];
      // Mot composé coupé à son trait d'union, ou mot inconnu des lexiques : le tiret reste.
      return [avant, DEBUT_DE_MOT.test(apres) ? "" : " "];
    }
    let fin = MOT_FINAL.exec(avant), debut = MOT_INITIAL.exec(apres);
    if (fin && debut && !(connue(fin[0], lexiques, indices.wiktionnaire) && connue(debut[0], lexiques, indices.wiktionnaire))) {
      let colle = fin[0] + debut[0];
      if (connue(colle, lexiques, indices.wiktionnaire)) return [avant, ""];
      if (traitDUnionAdmis(colle, fin[0] + "-" + debut[0], lexiques, indices)) return [avant, "-"];
    }
    return [avant, " "];
  }

  /* Le texte d'un PDF, en blocs, dans l'ordre de lecture.
   *
   * « texte » est celui que rend Zotero.PDFWorker.getFullText. Zotero en retire les pages vides
   * du début et de la fin : « premierePage » est le rang de la première page présente, et
   * « pages » le nombre de pages du fichier, s'ils sont connus. Le Wiktionnaire, s'il est donné,
   * sert à reconnaître les mots composés. « suivi », s'il est donné, reçoit avant chaque page la part
   * de la lecture déjà faite, de 0 à 1. */
  function lireLeTexte(texte, lexiques, { premierePage = 1, pages: nombreDePages = null, wiktionnaire = null, suivi = null } = {}) {
    texte = String(texte ?? "").replace(UNE_LIGATURE, ligature => LIGATURES[ligature]);
    // Une page par saut de page, un paragraphe par ligne ; les lignes vides sont laissées de côté.
    let pages = texte.split("\f").map((contenu, rang) => ({
      numero: String(premierePage + rang),
      paragraphes: contenu.split("\n").map(paragraphe => Outils.rogner(paragraphe.replace(DES_ESPACES, " "))).filter(paragraphe => paragraphe),
    }));
    if (Outils.nombreDeLettres(texte) < LETTRES_MINIMALES) {
      throw new ErreurPdf("Ce PDF ne contient presque pas de texte. S'il s'agit d'un livre numérisé, il doit d'abord passer par une "
        + "reconnaissance de caractères (OCR) ; aucune reconnaissance n'a été lancée.");
    }
    let document = { blocs: [], annexes: [], avertissements: [], titre: "" };

    // Pages sans aucun texte : celles du milieu, celles que Zotero a retirées au début, et celles de la fin.
    let vides = [];
    for (let rang = 1; rang < premierePage; rang++) vides.push(String(rang));
    for (let page of pages) if (!page.paragraphes.length) vides.push(page.numero);
    let derniere = premierePage + pages.length - 1;
    for (let rang = derniere + 1; nombreDePages !== null && rang <= nombreDePages; rang++) vides.push(String(rang));
    if (vides.length) {
      let nommees = vides.slice(0, PAGES_NOMMEES).join(", ") + (vides.length > PAGES_NOMMEES ? "…" : "");
      document.avertissements.push(vides.length === 1
        ? `La page ${nommees} n'a aucun texte : si elle est numérisée, elle doit passer par une reconnaissance de caractères (OCR) `
          + "pour être analysée ; aucune reconnaissance n'a été lancée."
        : `${vides.length} pages n'ont aucun texte (${nommees}) : si elles sont numérisées, elles doivent passer par une `
          + "reconnaissance de caractères (OCR) pour être analysées ; aucune reconnaissance n'a été lancée.");
    }

    // En-têtes et pieds de page : paragraphes de marge répétés de page en page.
    let repetitions = new Map();
    for (let page of pages) {
      let cles = new Set();
      for (let [zone, rang] of paragraphesDeMarge(page.paragraphes)) cles.add(zone + "\n" + cleDeMarge(page.paragraphes[rang]));
      for (let cle of cles) repetitions.set(cle, (repetitions.get(cle) || 0) + 1);
    }
    // Une ligne de marge est un en-tête ou un pied de page si elle revient sur trois pages au moins,
    // et sur le quart des pages qui ont du texte.
    let pagesAvecTexte = pages.filter(page => page.paragraphes.length).length;
    let seuil = Math.max(REPETITIONS_MINIMALES, pagesAvecTexte / 4);
    // Ce que le livre écrit lui-même, pour rétablir les traits d'union, et les réponses déjà trouvées.
    let indices = { ...indicesDuLivre(pages.flatMap(page => page.paragraphes)), wiktionnaire };
    let memoire = new Map();

    // Les blocs : page après page, sans les numéros de page ni les lignes de marge répétées.
    for (let [rangDeLaPage, page] of pages.entries()) {
      if (suivi) suivi(rangDeLaPage / pages.length);
      let aRetirer = new Set();
      for (let [zone, rang] of paragraphesDeMarge(page.paragraphes)) {
        let paragraphe = page.paragraphes[rang];
        if (NUMERO_DE_PAGE.test(paragraphe) || (repetitions.get(zone + "\n" + cleDeMarge(paragraphe)) || 0) >= seuil) aRetirer.add(rang);
      }
      let premier = true;
      page.paragraphes.forEach((paragraphe, rang) => {
        if (aRetirer.has(rang)) return;
        paragraphe = retablirLesTraitsDUnion(paragraphe, lexiques, indices, memoire);
        let dernier = document.blocs[document.blocs.length - 1];
        // Un paragraphe qui continue sur la page suivante : pas de ponctuation finale avant, une minuscule après.
        let suite = premier && dernier !== undefined && dernier.reperes[dernier.reperes.length - 1][1] !== page.numero
          && !FIN_DE_PARAGRAPHE.includes(dernier.texte[dernier.texte.length - 1])
          && estMinuscule(Outils.caractereA(paragraphe, 0)) && !toutEnMajuscules(dernier.texte);
        premier = false;
        if (!suite) {
          document.blocs.push({ texte: paragraphe, titre: false, chapitre: "", source: `page ${page.numero}`,
            reperes: [[0, page.numero]], italiques: [] });
          return;
        }
        // Le paragraphe continue le bloc précédent : il s'y ajoute, et un repère dit où commence la
        // nouvelle page.
        let [avant, liaison] = lier(dernier.texte, paragraphe, lexiques, indices);
        avant += liaison;
        dernier.reperes.push([avant.length, page.numero]);
        dernier.texte = avant + paragraphe;
      });
    }
    return document;
  }

  return { lireLeTexte, ErreurPdf, retablirLesTraitsDUnion, avecTraitDUnion, indicesDuLivre, lier, LETTRES_MINIMALES };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsPdf;
