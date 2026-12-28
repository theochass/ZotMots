/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Fil de travail de l'extension : charge le moteur et les lexiques, lit un livre, cherche ses
 * mots rares et rédige les notes. Tout se passe ici, hors du fil principal de Zotero, qui
 * resterait figé le temps de l'analyse.
 *
 * Reçoit { numero, genre, octets ou texte, seuil, infos } ; répond par des messages
 * { type: "suivi" }, puis un seul { type: "resultat" } ou { type: "erreur" }.
 *
 * Ce fil est lancé par zotmots.js, qui lui envoie une demande par livre. Il ne voit ni Zotero ni
 * la bibliothèque : un ePub lui arrive en octets, un PDF sous la forme du texte que Zotero en a
 * tiré. Les autres fichiers de ce dossier forment le moteur, que les tests chargent aussi sous Node. */
/* global importScripts, postMessage, MotsLexiques, MotsWiktionnaire, MotsAnalyse, MotsEpub, MotsZip, MotsPdf, MotsNote */
// L'ordre compte : chaque fichier se sert, dès son chargement, des globales (MotsOutils,
// MotsTables…) que les précédents ont posées.
importScripts("outils.js", "tables.js", "lexiques.js", "decoupage.js", "score.js", "classement.js", "formation.js",
  "wiktionnaire.js", "analyse.js", "html.js", "xml.js", "zip.js", "epub.js", "pdf.js", "note.js");

// Les fichiers de données, dans l'ordre de leur chargement, avec leur poids approximatif en mégaoctets :
// il sert à dire où en est le chargement.
const FICHIERS = [["lexique.tsv", 4], ["hunspell.mrt", 4], ["lemmes.mrt", 1], ["langues.mrt", 37], ["fiches.mrt", 35],
  ["bases.mrt", 25], ["entites.json", 1]];

// Les lexiques une fois chargés ; ils servent à toutes les demandes que reçoit ce fil.
let donnees = null;

// Délai minimal, en millisecondes, entre deux messages d'avancement d'une même étape. Le moteur donne
// de ses nouvelles à chaque fichier, à chaque paragraphe, à chaque mot : Zotero, qui arrête un fil
// resté muet plus de deux minutes (voir zotmots.js), n'a pas besoin d'en recevoir plus de cinq par seconde.
const RYTHME = 200;

/* Les octets d'un fichier de donnees/, lu dans le paquet de l'extension. La lecture est
 * synchrone, ce qui est permis dans un fil de travail. Elle ne sort pas de l'ordinateur :
 * l'adresse, relative à celle de ce script, est une adresse chrome:// de l'extension. */
function lireUnFichier(nom) {
  let demande = new XMLHttpRequest();
  demande.open("GET", "../donnees/" + nom, false);
  demande.responseType = "arraybuffer";
  demande.send();
  if (!demande.response || !demande.response.byteLength) throw new Error("Donnée absente de l'extension : " + nom);
  return new Uint8Array(demande.response);
}

/* Les lexiques et le Wiktionnaire, lus une fois par fil de travail : { lexiques, wiktionnaire,
 * entites }. « suivi » reçoit la part du chargement faite, de 0 à 1 : la lecture des fichiers en
 * fait les neuf dixièmes, la préparation des lexiques le reste. */
function chargerLesDonnees(suivi) {
  if (donnees) return donnees;
  let total = FICHIERS.reduce((somme, [, poids]) => somme + poids, 0);
  let lus = {};
  let fait = 0;
  for (let [nom, poids] of FICHIERS) {
    lus[nom] = lireUnFichier(nom);
    fait += poids;
    suivi(0.9 * fait / total);
  }
  let texte = nom => new TextDecoder().decode(lus[nom]);
  donnees = {
    lexiques: new MotsLexiques.Lexiques({ lexique: texte("lexique.tsv"), hunspell: lus["hunspell.mrt"], lemmes: lus["lemmes.mrt"],
      langues: lus["langues.mrt"] }),
    wiktionnaire: new MotsWiktionnaire.Wiktionnaire(lus["fiches.mrt"], lus["bases.mrt"]),
    entites: JSON.parse(texte("entites.json")),
  };
  suivi(1);
  return donnees;
}

/* Une demande de zotmots.js : charger les données, lire le livre, l'analyser, rédiger les notes.
 * Tout est fait d'une traite : ce fil ne traite qu'une demande à la fois, et seul son arrêt
 * (terminate, côté Zotero) peut interrompre une analyse. */
onmessage = evenement => {
  let demande = evenement.data;
  // Dit où en est le travail. Le début et la fin d'une étape sont toujours dits ; entre les deux, un
  // message qui en suit un autre de trop près n'est pas envoyé.
  let derniereEtape = null, dernierEnvoi = 0;
  let suivi = (etape, part) => {
    let maintenant = Date.now();
    if (etape === derniereEtape && part > 0 && part < 1 && maintenant - dernierEnvoi < RYTHME) return;
    derniereEtape = etape;
    dernierEnvoi = maintenant;
    postMessage({ type: "suivi", numero: demande.numero, etape, part });
  };
  try {
    suivi("preparation", 0);
    let { lexiques, wiktionnaire, entites } = chargerLesDonnees(part => suivi("preparation", part));
    suivi("analyse", 0);
    // Le livre devient un « document » : des blocs de texte avec leurs pages (voir analyse.js). Sa
    // lecture fait le premier cinquième de l'étape.
    let pendantLaLecture = part => suivi("analyse", 0.2 * part);
    let document;
    if (demande.genre === "epub") document = MotsEpub.extraireEpub(new Uint8Array(demande.octets), entites, pendantLaLecture);
    else {
      document = MotsPdf.lireLeTexte(demande.texte, lexiques, { premierePage: demande.premierePage || 1, pages: demande.pages ?? null,
        wiktionnaire, suivi: pendantLaLecture });
      // Zotero n'a pas pu compter toutes les pages vides du début (voir texteDuPdf, dans zotmots.js).
      if (demande.debutIncertain) {
        document.avertissements.push(`Ce PDF commence par plus de ${demande.debutIncertain} pages sans texte, qui n'ont pas toutes été `
          + "comptées : les pages indiquées peuvent être décalées.");
      }
    }
    suivi("analyse", 0.2);
    let resultat = MotsAnalyse.analyserDocument(document, { lexiques, wiktionnaire, seuil: demande.seuil,
      suivi: part => suivi("analyse", 0.2 + 0.8 * part) });
    // La réponse porte les notes déjà rédigées en HTML, et les comptes que montre la fenêtre de progression.
    postMessage({
      type: "resultat", numero: demande.numero,
      notes: MotsNote.rediger(resultat, { ...demande.infos, seuil: demande.seuil }),
      retenus: resultat.retenus.length, ecartes: resultat.ecartes.length,
      avertissements: resultat.avertissements, statistiques: resultat.statistiques, titre: resultat.titre,
    });
  }
  catch (erreur) {
    // Une erreur du lecteur d'ePub ou de PDF dit en français ce qui ne va pas dans le fichier.
    let attendue = erreur instanceof MotsEpub.ErreurEpub || erreur instanceof MotsZip.ErreurZip || erreur instanceof MotsPdf.ErreurPdf;
    postMessage({ type: "erreur", numero: demande.numero, attendue, message: String(erreur?.message ?? erreur), pile: String(erreur?.stack ?? "") });
  }
  finally {
    // Ce que les lexiques ont retenu pour ce livre ne servira pas au suivant : d'un livre à l'autre
    // d'une même suite d'extractions, la mémoire ne grandit pas.
    donnees?.lexiques.oublier();
    donnees?.wiktionnaire.oublier();
  }
};
