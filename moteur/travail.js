/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Fil de travail de l'extension : charge le moteur et les lexiques, lit un livre, cherche ses
 * mots rares et rédige les notes. Tout se passe ici, hors du fil principal de Zotero, qui
 * resterait figé le temps de l'analyse.
 *
 * Reçoit { numero, genre, octets ou texte, seuil, infos } ; répond par des messages
 * { type: "suivi" }, puis un seul { type: "resultat" } ou { type: "erreur" }. */
/* global importScripts, postMessage, MotsLexiques, MotsWiktionnaire, MotsAnalyse, MotsEpub, MotsZip, MotsPdf, MotsNote */
importScripts("outils.js", "tables.js", "lexiques.js", "decoupage.js", "score.js", "classement.js", "formation.js",
  "wiktionnaire.js", "analyse.js", "html.js", "xml.js", "zip.js", "epub.js", "pdf.js", "note.js");

// Les fichiers de données, dans l'ordre de leur chargement, avec leur poids approximatif en mégaoctets :
// il sert à dire où en est le chargement.
const FICHIERS = [["lexique.tsv", 4], ["hunspell.mrt", 4], ["lemmes.mrt", 1], ["langues.mrt", 37], ["fiches.mrt", 35],
  ["bases.mrt", 25], ["entites.json", 1]];

let donnees = null;

function lireUnFichier(nom) {
  let demande = new XMLHttpRequest();
  demande.open("GET", "../donnees/" + nom, false);
  demande.responseType = "arraybuffer";
  demande.send();
  if (!demande.response || !demande.response.byteLength) throw new Error("Donnée absente de l'extension : " + nom);
  return new Uint8Array(demande.response);
}

/* Les lexiques et le Wiktionnaire, lus une fois par fil de travail. */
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

onmessage = evenement => {
  let demande = evenement.data;
  let suivi = (etape, part) => postMessage({ type: "suivi", numero: demande.numero, etape, part });
  try {
    suivi("preparation", 0);
    let { lexiques, wiktionnaire, entites } = chargerLesDonnees(part => suivi("preparation", part));
    suivi("analyse", 0);
    let document = demande.genre === "epub"
      ? MotsEpub.extraireEpub(new Uint8Array(demande.octets), entites)
      : MotsPdf.lireLeTexte(demande.texte, lexiques, { premierePage: demande.premierePage || 1, pages: demande.pages ?? null, wiktionnaire });
    suivi("analyse", 0.2);
    let resultat = MotsAnalyse.analyserDocument(document, { lexiques, wiktionnaire, seuil: demande.seuil,
      suivi: part => suivi("analyse", 0.2 + 0.8 * part) });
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
};
