/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* L'analyse de l'extension rend-elle les mêmes listes que l'outil Python ?
 * Le texte extrait par l'outil Python est donné tel quel à l'analyse en JavaScript, et les
 * mots retenus, les mots écartés et les statistiques sont comparés un à un. */
const test = require("node:test");
const assert = require("node:assert");
const { lireDonnees, enregistrement, livres } = require("./aides.cjs");
const { Lexiques } = require("../moteur/lexiques.js");
const { Wiktionnaire } = require("../moteur/wiktionnaire.js");
const { analyserDocument } = require("../moteur/analyse.js");

const donnees = lireDonnees();
const titres = livres();
const sauter = !donnees || !titres.length ? "données ou enregistrements absents (scripts/donnees.py, tests/exporter_parite.py)" : false;

/* Python compte les positions en caractères, JavaScript en unités de 16 bits : elles ne
 * diffèrent que pour un texte qui contient un caractère hors du plan de base. */
function enUnites(bloc) {
  if (!/[\ud800-\udfff]/.test(bloc.texte)) return bloc;
  let positions = [0];
  for (let caractere of bloc.texte) positions.push(positions[positions.length - 1] + caractere.length);
  return {
    ...bloc,
    reperes: bloc.reperes.map(([position, page]) => [positions[position], page]),
    italiques: bloc.italiques.map(([debut, fin]) => [positions[debut], positions[fin]]),
  };
}

function ecarts(obtenues, attendues, cle) {
  let liste = [];
  let parLemme = new Map(obtenues.map(ligne => [ligne.lemme, ligne]));
  for (let attendue of attendues) {
    let obtenue = parLemme.get(attendue.lemme);
    if (!obtenue) {
      liste.push(`${cle} : « ${attendue.lemme} » manque`);
      continue;
    }
    for (let champ of Object.keys(attendue)) {
      if (JSON.stringify(obtenue[champ]) !== JSON.stringify(attendue[champ])) {
        liste.push(`${cle} « ${attendue.lemme} », ${champ} : ${JSON.stringify(obtenue[champ])} au lieu de ${JSON.stringify(attendue[champ])}`);
      }
    }
  }
  let attendus = new Set(attendues.map(ligne => ligne.lemme));
  for (let obtenue of obtenues) {
    if (!attendus.has(obtenue.lemme)) liste.push(`${cle} : « ${obtenue.lemme} » en trop (${obtenue.categorie} ${obtenue.motif})`);
  }
  if (!liste.length && obtenues.map(ligne => ligne.lemme).join("\n") !== attendues.map(ligne => ligne.lemme).join("\n")) {
    liste.push(`${cle} : mêmes lignes, dans un autre ordre`);
  }
  return liste;
}

for (let titre of titres) {
  test(`même liste que l'outil Python : ${titre}`, { skip: sauter }, () => {
    let document = enregistrement(`${titre}.document.json`);
    let attendu = enregistrement(`${titre}.resultat.json`);
    document.blocs = document.blocs.map(enUnites);
    let lexiques = new Lexiques(donnees);
    let wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
    let resultat = analyserDocument(document, { lexiques, wiktionnaire });
    let liste = [...ecarts(resultat.retenus, attendu.retenus, "retenus"), ...ecarts(resultat.ecartes, attendu.ecartes, "écartés")];
    assert.strictEqual(liste.length, 0, `${liste.length} écarts :\n  ${liste.slice(0, 25).join("\n  ")}`);
    assert.deepStrictEqual(resultat.statistiques, attendu.statistiques);
    assert.deepStrictEqual(resultat.annexes, attendu.annexes);
    assert.deepStrictEqual(resultat.avertissements, attendu.avertissements);
    assert.strictEqual(resultat.titre, attendu.titre);
  });
}
