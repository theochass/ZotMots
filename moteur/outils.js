/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Ce que JavaScript et Python ne lisent pas de la même façon : lettres, majuscules, espaces.
 * L'extension doit rendre les mêmes listes que l'outil Python ; ces fonctions suivent donc
 * les définitions de Python (str.isalpha, str.isupper, str.isspace, \w, \s).
 *
 * Ce fichier ne dépend d'aucun autre ; presque tous les autres fichiers du moteur s'en servent. */
var MotsOutils = (function () {
  // Les espaces de Python. Ceux de JavaScript comptent U+FEFF en plus, et pas U+001C à U+001F ni U+0085.
  const ESPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
  // Ce dont un mot est fait : [^\W\d_] de Python, soit les lettres et les nombres qui ne sont pas des chiffres.
  const LETTRE = "\\p{L}\\p{Nl}\\p{No}";

  // Un seul caractère, qui est une espace (str.isspace), une lettre (str.isalpha), une majuscule (str.isupper).
  const UN_ESPACE = new RegExp(`^[${ESPACE}]$`);
  const UNE_LETTRE = /^\p{L}$/u;
  const UNE_MAJUSCULE = /^\p{Uppercase}$/u;
  // str.isdigit : les chiffres, y compris en exposant, en indice ou cerclés.
  const UN_CHIFFRE = /^[\p{Nd}\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u2080-\u2089\u2460-\u2468\u2474-\u247c\u2488-\u2490\u24ea\u24f5-\u24fd\u24ff\u2776-\u277e\u2780-\u2788\u278a-\u2792]$/u;
  // Une lettre, pour les compter ; une lettre qui n'est pas une capitale ; la moitié d'un caractère
  // hors du plan de base, que JavaScript écrit en deux unités.
  const LETTRES = /\p{L}/gu;
  const PAS_EN_CAPITALE = /[\p{Ll}\p{Lt}\p{Lm}\p{Lo}]/u;
  const DEMI_CODE = /[\ud800-\udfff]/;

  // Le caractère entier qui commence à cette position (deux unités hors du plan de base).
  function caractereA(texte, position) {
    let code = texte.codePointAt(position);
    return code === undefined ? "" : String.fromCodePoint(code);
  }

  // Le caractère entier qui finit juste avant cette position ; vide en début de texte.
  function caractereAvant(texte, position) {
    if (position <= 0) return "";
    let unite = texte.charCodeAt(position - 1);
    if (unite >= 0xdc00 && unite <= 0xdfff && position >= 2) {
      let haute = texte.charCodeAt(position - 2);
      if (haute >= 0xd800 && haute <= 0xdbff) return texte.slice(position - 2, position);
    }
    return texte[position - 1];
  }

  // Ces quatre fonctions attendent un seul caractère entier ; une chaîne vide donne faux.
  const estLettre = caractere => UNE_LETTRE.test(caractere);
  const estMajuscule = caractere => UNE_MAJUSCULE.test(caractere);
  const estChiffre = caractere => UN_CHIFFRE.test(caractere);
  const estEspace = caractere => UN_ESPACE.test(caractere);

  // Le code de ce caractère est-il celui d'une espace (la classe ESPACE, ci-dessus) ?
  function estCodeDEspace(code) {
    return (code >= 9 && code <= 13) || (code >= 28 && code <= 32) || code === 0x85 || code === 0xa0 || code === 0x1680
      || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
  }

  /* Le texte sans ses espaces de début et de fin (str.strip). Les deux bouts sont parcourus un
   * caractère à la fois. Une expression régulière (« des espaces, puis la fin ») ferait le même
   * travail, mais elle relit jusqu'à son bout chaque suite d'espaces du milieu du texte : sur une
   * page qui en aligne cent mille, la lecture prendrait des heures. */
  function rogner(texte) {
    let debut = 0;
    while (debut < texte.length && estCodeDEspace(texte.charCodeAt(debut))) debut++;
    return rognerLaFin(debut ? texte.slice(debut) : texte);
  }

  // Le texte sans ses espaces de fin (str.rstrip), de la même façon.
  function rognerLaFin(texte) {
    let fin = texte.length;
    while (fin > 0 && estCodeDEspace(texte.charCodeAt(fin - 1))) fin--;
    return fin === texte.length ? texte : texte.slice(0, fin);
  }

  // Nombre de caractères entiers (len de Python).
  function longueur(texte) {
    return DEMI_CODE.test(texte) ? [...texte].length : texte.length;
  }

  // Nombre de lettres du texte : chiffres, ponctuation et traits d'union ne comptent pas.
  function nombreDeLettres(texte) {
    let trouvees = texte.match(LETTRES);
    return trouvees ? trouvees.length : 0;
  }

  // Au moins deux lettres, toutes en capitales : « ÉTAT », « P.-S. », mais ni « A » ni « État ».
  function toutEnCapitales(texte) {
    return !PAS_EN_CAPITALE.test(texte) && nombreDeLettres(texte) >= 2;
  }

  // Arrondi à deux décimales, comme round(x, 2) de Python.
  function arrondir(nombre) {
    return Number(nombre.toFixed(2));
  }

  return {
    ESPACE, LETTRE, caractereA, caractereAvant, estLettre, estMajuscule, estChiffre, estEspace, rogner, rognerLaFin, longueur,
    nombreDeLettres, toutEnCapitales, arrondir,
  };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsOutils;
