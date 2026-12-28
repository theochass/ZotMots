/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Le Wiktionnaire français, réduit à ce que l'analyse en lit : pour chaque mot, sa
 * définition, ses mentions de registre, sa catégorie et le mot dont il est la variante.
 *
 * Les fiches sont préparées par scripts/donnees.py avec le code de l'outil Python
 * (premier sens, mentions traduites, variantes suivies) ; ce fichier ne fait que les lire.
 * Le texte des définitions vient du Wiktionnaire, sous licence CC BY-SA 4.0 et GFDL.
 *
 * Tout est lu dans les fichiers du paquet (fiches.mrt et bases.mrt, par tables.js) : le site du
 * Wiktionnaire n'est jamais interrogé. Son adresse ne sert qu'au lien que la note donne pour
 * chaque mot. analyse.js y prend les définitions, pdf.js y cherche les mots composés. */
var MotsWiktionnaire = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const Tables = typeof require === "function" && typeof module !== "undefined" ? require("./tables.js") : MotsTables;

  // Début de l'adresse de la page d'un mot, pour le lien de la note.
  const ADRESSE = "https://fr.wiktionary.org/wiki/";
  // Ce que la note écrit à la place de la définition d'un mot retenu que le Wiktionnaire ignore.
  const NON_TROUVE = "non trouvé";
  // La catégorie d'une fiche, écrite d'une lettre par scripts/donnees.py ; les noms sont ceux de classement.js.
  const CLASSES = { e: "érudit", r: "rare", s: "spécialisé ou récent" };
  // Ce qui sépare les fiches d'une même clé, et les champs d'une fiche : deux caractères de
  // commande, qu'aucun texte ne contient.
  const ENTRE_FICHES = "\x1e", ENTRE_CHAMPS = "\x1f";

  /* La clé sous laquelle un mot est rangé : apostrophe droite, « oe » et « ae » pour les
   * ligatures (Lexique écrit « oeuvre », le Wiktionnaire « œuvre »). */
  function cleDeRecherche(mot) {
    return mot.replace(/’/g, "'").replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/Œ/g, "Oe").replace(/Æ/g, "Ae");
  }

  // Le Wiktionnaire réduit, ouvert sur ses deux tables.
  class Wiktionnaire {
    // « fiches » et « bases » : les octets de fiches.mrt et de bases.mrt.
    constructor(fiches, bases) {
      this.fiches = new Tables.Table(fiches);
      this.bases = new Tables.Table(bases);
      // Les fiches déjà lues, par mot, gardées jusqu'à l'appel de « oublier ».
      this._memoire = new Map();
    }

    // Oublie les fiches gardées : le fil de travail l'appelle après chaque livre (voir Lexiques.oublier).
    oublier() {
      this._memoire.clear();
    }

    /* La fiche de ce mot tel quel, sans chercher ses formes ; null s'il n'a pas de page.
     * Une fiche : { mot (le titre de la page), definition, mentions, classe (une catégorie de
     * classement.js), varianteDe, source (l'adresse de la page) }. Les réponses sont gardées. */
    ficheDuMot(mot) {
      let connue = this._memoire.get(mot);
      if (connue !== undefined) return connue;
      let fiche = null;
      let texte = this.fiches.texte(cleDeRecherche(mot));
      if (texte !== null) {
        let pages = texte.split(ENTRE_FICHES).map(ligne => ligne.split(ENTRE_CHAMPS));
        // À clé égale, la page écrite exactement comme le mot passe d'abord.
        let [titre, classe, varianteDe, mentions, definition] = pages.find(page => page[0] === mot) || pages[0];
        fiche = { mot: titre, definition, mentions, classe: CLASSES[classe], varianteDe, source: ADRESSE + titre };
      }
      this._memoire.set(mot, fiche);
      return fiche;
    }

    // Les mots dont celui-ci est une forme fléchie, parmi ceux qui ont une page.
    basesDe(mot) {
      let texte = this.bases.texte(cleDeRecherche(mot));
      return texte === null ? [] : texte.split(ENTRE_CHAMPS);
    }

    /* La fiche du lemme, à défaut celle d'une de ses formes, à défaut celle du mot dont le
     * lemme ou une forme est une forme fléchie. null si le Wiktionnaire ne connaît rien de tout cela. */
    fiche(lemme, formes = []) {
      let candidats = [lemme, ...formes.filter(forme => forme !== lemme)];
      for (let candidat of candidats) {
        let fiche = this.ficheDuMot(candidat);
        if (fiche !== null) return fiche;
      }
      for (let candidat of candidats) {
        for (let base of this.basesDe(candidat)) {
          let fiche = this.ficheDuMot(base);
          if (fiche !== null) return fiche;
        }
      }
      return null;
    }

    // Le mot dont celui-ci n'est qu'une variante, ou une chaîne vide.
    varianteDe(mot) {
      let fiche = this.ficheDuMot(mot);
      return fiche !== null ? fiche.varianteDe : "";
    }
  }

  return { Wiktionnaire, ADRESSE, NON_TROUVE, cleDeRecherche };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsWiktionnaire;
