/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Classement des mots sous le seuil de rareté.
 *
 * Un mot va dans une seule catégorie : érudit, rare, spécialisé ou récent (d'après les
 * mentions du Wiktionnaire), inventé ou non attesté, composé, ou écarté.
 *
 * Motifs d'écart : nom propre, mot étranger, coquille probable, et trois motifs ajoutés
 * pour que la liste reste courte et utile à qui veut apprendre des mots : dérivé
 * transparent d'un mot courant, graphie expressive, fragment de mot.
 *
 * Ce fichier donne les noms des catégories et des motifs, les réglages du classement, et trois
 * règles : nom propre, passage étranger, coquille. C'est analyse.js qui les applique, mot par
 * mot, avec les règles de formation.js ; note.js reprend les noms pour rédiger la note. */
var MotsClassement = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const Score = typeof require === "function" && typeof module !== "undefined" ? require("./score.js") : MotsScore;
  const { calculerScore } = Score;

  // Les catégories. Ces textes sont aussi ceux de l'outil Python et des fiches du Wiktionnaire
  // (wiktionnaire.js). « attesté » ne sert que pour une analyse faite sans le Wiktionnaire.
  const ERUDIT = "érudit";
  const RARE = "rare";
  const SPECIALISE = "spécialisé ou récent";
  const ATTESTE = "attesté";
  const NON_ATTESTE = "inventé ou non attesté";
  const COMPOSE = "composé";
  const ECARTE = "écarté";
  // Ordre de tri des catégories dans la liste.
  const ORDRE_DES_CATEGORIES = [ERUDIT, RARE, SPECIALISE, ATTESTE, NON_ATTESTE, COMPOSE, ECARTE];

  // Les motifs d'écart, tels que la note les écrit, et l'ordre où elle les présente.
  const MOTIF_NOM_PROPRE = "nom propre";
  const MOTIF_NOM_PROPRE_PROBABLE = "nom propre probable (vu seulement en début de phrase)";
  const MOTIF_ETRANGER = "mot étranger";
  const MOTIF_COQUILLE = "coquille probable";
  const MOTIF_DERIVE = "dérivé transparent d'un mot courant";
  const MOTIF_EXPRESSIF = "graphie expressive ou onomatopée";
  const MOTIF_FRAGMENT = "fragment de mot (affixe cité seul)";
  const ORDRE_DES_MOTIFS = [MOTIF_COQUILLE, MOTIF_DERIVE, MOTIF_EXPRESSIF, MOTIF_FRAGMENT, MOTIF_ETRANGER,
    MOTIF_NOM_PROPRE_PROBABLE, MOTIF_NOM_PROPRE];

  // Comment un mot est écrit à un endroit du livre.
  const MINUSCULE = "minuscule"; // en minuscules
  const MAJUSCULE = "majuscule"; // majuscule hors début de phrase
  const DEBUT = "début"; // majuscule en début de phrase : elle ne dit rien
  const TITRE = "titre"; // titre en capitales : elles ne disent rien non plus

  // Passage étranger : nombre de mots voisins regardés de chaque côté, dans la phrase.
  const VOISINAGE = 4;
  // Passage en langue ancienne ou sans lexique : nombre de mots regardés de chaque côté, au-delà de la phrase,
  // nombre de voisins inconnus qu'il faut y trouver, et longueur d'un « petit mot ».
  const PORTEE_DU_PASSAGE = 8;
  const VOISINS_INCONNUS = 3;
  const PETIT_MOT = 4;
  // … et part de mots inconnus qu'il faut dans le paragraphe du mot lui-même, sauf s'il est très court.
  const PART_D_INCONNUS_DU_BLOC = 0.15;
  const BLOC_COURT = 8;
  // Mot cité seul entre guillemets ou parenthèses : nombre de mots au plus dans la citation.
  const MOTS_D_UNE_CITATION_COURTE = 3;
  // Les lettres essayées pour retrouver la lettre qui manque à une coquille.
  const LETTRES = [..."abcdefghijklmnopqrstuvwxyzàâäçéèêëîïôöùûüÿœæ"];

  /* Nom commun, nom propre ou nom propre probable, d'après les majuscules.
   *
   * Règle : nom propre si le mot porte une majuscule hors début de phrase et n'est jamais vu
   * en minuscules dans le livre. En cas de doute (mot vu seulement en début de phrase ou en
   * titre), les lexiques tranchent. Rend null pour un nom commun, sinon le motif d'écart.
   * « genres » : pour une famille de mots, le nombre de ses occurrences par façon d'être écrites
   * (MINUSCULE, MAJUSCULE, DEBUT, TITRE) ; « formes » : ses formes, en minuscules. */
  function nature(genres, formes, lexiques) {
    if (genres[MINUSCULE]) return null;
    if (genres[MAJUSCULE]) return MOTIF_NOM_PROPRE;
    // Doute : vu seulement en début de phrase ou en titre.
    if (formes.some(forme => lexiques.estAtteste(forme))) return null;
    if (formes.some(forme => lexiques.estNomPropreConnu(forme))) return MOTIF_NOM_PROPRE;
    if (genres[DEBUT] && !genres[TITRE]) {
      // Un composé de mots communs (« Non-application ») en tête de phrase n'est pas un nom propre.
      let composeDeMotsCommuns = formes.every(forme => forme.includes("-")
        && forme.split("-").filter(Boolean).every(partie => lexiques.estAtteste(partie)));
      return composeDeMotsCommuns ? null : MOTIF_NOM_PROPRE_PROBABLE;
    }
    // Inconnu des lexiques et vu en titre : les capitales d'un titre ne signalent pas un nom propre.
    return null;
  }

  /* Les langues étrangères pour lesquelles ce voisin plaide : il est inconnu du français,
   * ce n'est pas un nom propre, et un lexique étranger le connaît. Rend { langue: fréquence },
   * vide s'il ne plaide pour aucune. « estNomPropre » : une fonction qui le dit d'une occurrence. */
  function preuveDe(voisin, estNomPropre, lexiques) {
    if (estNomPropre(voisin) || lexiques.estAtteste(voisin.cle)) return {};
    return lexiques.languesEtrangeres(voisin.cle);
  }

  /* Le mot se trouve-t-il dans un passage en langue étrangère ?
   *
   * On raisonne par passage : ce sont les mots voisins qui comptent (« avant » et « après »,
   * du plus proche au plus lointain). Un voisin plaide pour une langue étrangère s'il est
   * inconnu du français et connu d'un lexique de cette langue ; il plaide pour le français
   * s'il est français et que la langue du passage ne le connaît pas (ou bien moins).
   * Le passage est étranger :
   * - si le mot, lui-même étranger, touche un mot de la même langue ;
   * - ou si au moins deux voisins sont étrangers, et plus nombreux que les voisins français.
   * L'italique est un indice : un seul voisin étranger suffit alors. Elle ne prouve rien seule. */
  function dansUnPassageEtranger(occurrence, avant, apres, estNomPropre, lexiques) {
    // Deux mots étrangers de la même langue qui se suivent forment un passage.
    let duMot = lexiques.estAtteste(occurrence.cle) ? {} : lexiques.languesEtrangeres(occurrence.cle);
    if (Object.keys(duMot).length) {
      for (let voisin of [...avant.slice(0, 1), ...apres.slice(0, 1)]) {
        if (Object.keys(preuveDe(voisin, estNomPropre, lexiques)).some(langue => langue in duMot)) return true;
      }
    }
    let voisins = [...avant, ...apres];
    let preuves = voisins.map(voisin => preuveDe(voisin, estNomPropre, lexiques)).filter(preuve => Object.keys(preuve).length);
    if (preuves.length < (occurrence.italique ? 1 : 2)) return false;
    // Chaque langue reçoit la somme des fréquences des voisins qui plaident pour elle.
    let forces = new Map();
    for (let preuve of preuves) {
      for (let [langue, force] of Object.entries(preuve)) forces.set(langue, (forces.get(langue) || 0) + force);
    }
    // La langue dominante ; à égalité, la première dans l'ordre alphabétique.
    let dominante = null;
    for (let langue of [...forces.keys()].sort()) {
      if (dominante === null || forces.get(langue) > forces.get(dominante)) dominante = langue;
    }
    // Les voisins qui plaident pour le français, face à cette langue.
    let francais = 0;
    for (let voisin of voisins) {
      if (!estNomPropre(voisin) && lexiques.estAtteste(voisin.cle) && lexiques.plutotFrancais(voisin.cle, dominante)) francais++;
    }
    return preuves.length > francais;
  }

  /* Le mot courant dont ce mot serait la coquille, ou null. Entre plusieurs, le plus fréquent.
   *
   * Trois fautes de frappe sont reconnues : une lettre manquante, une lettre doublée à tort,
   * deux lettres voisines interverties. Une lettre remplacée par une autre n'en fait pas
   * partie : un mot rare authentique est souvent à une lettre d'un mot courant (« malacie »
   * et « maladie »), et le prendre pour une coquille le ferait disparaître de la liste.
   * La correction doit être un mot courant : attesté, et de score au moins égal à « seuil ». */
  function correctionProbable(mot, lexiques, seuil) {
    let lettres = [...mot];
    // Une correction a une lettre de plus ou de moins que le mot, et doit être attestée : au-delà de
    // la longueur du plus long mot des lexiques, il n'y en a pas. Les chercher tout de même pour une
    // suite de mille lettres ferait essayer, et garder en mémoire, cinquante mille mots de mille lettres.
    if (lettres.length > lexiques.longueurMaximale + 1) return null;
    let candidats = new Set();
    // Lettre manquante : on la remet.
    for (let rang = 0; rang <= lettres.length; rang++) {
      let debut = lettres.slice(0, rang).join(""), fin = lettres.slice(rang).join("");
      for (let lettre of LETTRES) candidats.add(debut + lettre + fin);
    }
    for (let rang = 0; rang < lettres.length - 1; rang++) {
      let debut = lettres.slice(0, rang).join("");
      // Lettre doublée à tort : on en ôte une.
      if (lettres[rang] === lettres[rang + 1]) candidats.add(debut + lettres.slice(rang + 1).join(""));
      // Lettres interverties : on les remet dans l'ordre.
      else candidats.add(debut + lettres[rang + 1] + lettres[rang] + lettres.slice(rang + 2).join(""));
    }
    candidats.delete(mot);
    let meilleur = null, meilleureFrequence = 0;
    // Entre deux corrections possibles, la plus fréquente ; à fréquence égale, la première dans
    // l'ordre alphabétique.
    for (let candidat of [...candidats].sort()) {
      let frequence = lexiques.frequenceDeLaForme(candidat);
      if (frequence <= meilleureFrequence) continue;
      if (!lexiques.estAtteste(candidat)) continue;
      if (calculerScore(lexiques.lemmatiser(candidat), candidat, lexiques) >= seuil) {
        meilleur = candidat;
        meilleureFrequence = frequence;
      }
    }
    return meilleur;
  }

  return {
    ERUDIT, RARE, SPECIALISE, ATTESTE, NON_ATTESTE, COMPOSE, ECARTE, ORDRE_DES_CATEGORIES,
    MOTIF_NOM_PROPRE, MOTIF_NOM_PROPRE_PROBABLE, MOTIF_ETRANGER, MOTIF_COQUILLE, MOTIF_DERIVE, MOTIF_EXPRESSIF,
    MOTIF_FRAGMENT, ORDRE_DES_MOTIFS, MINUSCULE, MAJUSCULE, DEBUT, TITRE,
    VOISINAGE, PORTEE_DU_PASSAGE, VOISINS_INCONNUS, PETIT_MOT, PART_D_INCONNUS_DU_BLOC, BLOC_COURT,
    MOTS_D_UNE_CITATION_COURTE, nature, dansUnPassageEtranger, correctionProbable,
  };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsClassement;
