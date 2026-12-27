/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Pour un PDF, l'extension ne part pas du même texte que l'outil Python : Zotero le lui donne
 * sans coordonnées ni italiques. Les deux listes doivent pourtant rester très proches.
 *
 * Le texte de Zotero s'enregistre avec :
 *   python3 tests/runtime/run.py --livres ../MotsRares/livres --script tests/runtime/exporter_texte_pdf.js */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { PARITE, lireDonnees, enregistrement, livres } = require("./aides.cjs");
const { Lexiques } = require("../moteur/lexiques.js");
const { Wiktionnaire } = require("../moteur/wiktionnaire.js");
const Pdf = require("../moteur/pdf.js");
const { analyserDocument } = require("../moteur/analyse.js");

const donnees = lireDonnees();
const titres = livres().filter(titre => fs.existsSync(path.join(PARITE, `${titre}.zotero.txt`)));
// Part des mots retenus par l'un et pas par l'autre, au plus.
const ECART_PERMIS = 0.03;

test("texte de PDF enregistré", { skip: !donnees || !titres.length ? "données ou texte de Zotero absents" : false }, () => {
  assert.ok(titres.length > 0);
});

for (let titre of titres) {
  test(`liste proche de celle de l'outil Python : ${titre}`, { skip: !donnees ? "données absentes" : false }, () => {
    let lexiques = new Lexiques(donnees), wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
    let texte = fs.readFileSync(path.join(PARITE, `${titre}.zotero.txt`), "utf8");
    let document = Pdf.lireLeTexte(texte, lexiques, { wiktionnaire });
    let resultat = analyserDocument(document, { lexiques, wiktionnaire, seuil: 2.5 });
    let attendu = enregistrement(`${titre}.resultat.json`);
    let cle = ligne => `${ligne.lemme}|${ligne.categorie}|${ligne.pages.join(",")}`;
    let ici = new Set(resultat.retenus.map(cle)), la = new Set(attendu.retenus.map(cle));
    let enPlus = [...ici].filter(ligne => !la.has(ligne)), enMoins = [...la].filter(ligne => !ici.has(ligne));
    let ecart = (enPlus.length + enMoins.length) / la.size;
    assert.ok(ecart <= ECART_PERMIS, `${enPlus.length} en plus (${enPlus.join(" ; ")}), ${enMoins.length} en moins (${enMoins.join(" ; ")})`);
    // Aucun mot retenu par l'outil Python ne manque ici.
    assert.deepStrictEqual(enMoins, []);
  });
}
