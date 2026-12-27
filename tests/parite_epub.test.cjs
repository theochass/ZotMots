/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* L'extension extrait-elle d'un ePub le même texte que l'outil Python ?
 * Les ePub d'essai sont ceux de ../MotsRares/livres ; ils sont seulement lus. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { RACINE, lireDonnees, enregistrement, livres } = require("./aides.cjs");
const { extraireEpub } = require("../moteur/epub.js");

const donnees = lireDonnees();
const dossier = path.join(RACINE, "..", "MotsRares", "livres");
const titres = livres().filter(titre => fs.existsSync(path.join(dossier, `${titre}.epub`)));

// Les positions de Python comptent les caractères ; celles de JavaScript les unités de 16 bits.
function enCaracteres(bloc) {
  if (!/[\ud800-\udfff]/.test(bloc.texte)) return bloc;
  let rangs = new Map(), unites = 0, rang = 0;
  for (let caractere of bloc.texte) {
    rangs.set(unites, rang++);
    unites += caractere.length;
  }
  rangs.set(unites, rang);
  return { ...bloc, reperes: bloc.reperes.map(([position, page]) => [rangs.get(position), page]),
    italiques: bloc.italiques.map(([debut, fin]) => [rangs.get(debut), rangs.get(fin)]) };
}

test("ePub d'essai présents", { skip: !donnees || !livres().length ? "données ou enregistrements absents" : false }, () => {
  assert.ok(titres.length > 0, "aucun ePub d'essai dans ../MotsRares/livres");
});

for (let titre of titres) {
  test(`même texte que l'outil Python : ${titre}`, { skip: !donnees ? "données absentes" : false }, () => {
    let attendu = enregistrement(`${titre}.document.json`);
    let document = extraireEpub(new Uint8Array(fs.readFileSync(path.join(dossier, `${titre}.epub`))), donnees.entites);
    assert.strictEqual(document.titre, attendu.titre);
    assert.deepStrictEqual(document.annexes, attendu.annexes);
    assert.deepStrictEqual(document.avertissements, attendu.avertissements);
    let ecarts = [];
    for (let rang = 0; rang < Math.max(document.blocs.length, attendu.blocs.length) && ecarts.length < 12; rang++) {
      let obtenu = document.blocs[rang] && enCaracteres(document.blocs[rang]), voulu = attendu.blocs[rang];
      for (let champ of ["texte", "titre", "chapitre", "source", "reperes", "italiques"]) {
        if (JSON.stringify(obtenu && obtenu[champ]) !== JSON.stringify(voulu && voulu[champ])) {
          ecarts.push(`bloc ${rang}, ${champ} : ${JSON.stringify(obtenu && obtenu[champ]).slice(0, 160)} au lieu de ${JSON.stringify(voulu && voulu[champ]).slice(0, 160)}`);
          break;
        }
      }
    }
    assert.strictEqual(ecarts.length, 0, `${document.blocs.length} blocs (attendu ${attendu.blocs.length}) :\n  ${ecarts.join("\n  ")}`);
  });
}
