/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Le Wiktionnaire réduit de l'extension répond-il comme la base de l'outil Python ? */
const test = require("node:test");
const assert = require("node:assert");
const { lireDonnees, enregistrement } = require("./aides.cjs");
const { Wiktionnaire } = require("../moteur/wiktionnaire.js");

const donnees = lireDonnees();
const fiches = enregistrement("wiktionnaire.fiche.json");
const variantes = enregistrement("wiktionnaire.variante_de.json");
const sauter = !donnees || !fiches || !variantes ? "données ou enregistrements absents (scripts/donnees.py, tests/exporter_parite.py)" : false;

test("fiche répond comme l'outil Python", { skip: sauter }, () => {
  let wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
  let ecarts = [], nombre = 0, trouvees = 0;
  for (let [question, attendue] of Object.entries(fiches)) {
    let [lemme, formes] = JSON.parse(question);
    let obtenue = wiktionnaire.fiche(lemme, formes);
    nombre++;
    if (attendue) trouvees++;
    let lue = obtenue && { mot: obtenue.mot, definition: obtenue.definition, mentions: obtenue.mentions, classe: obtenue.classe,
      variante_de: obtenue.varianteDe, source: obtenue.source };
    let voulue = attendue && { ...attendue, mentions: attendue.mentions.join(", ") };
    if (JSON.stringify(lue) !== JSON.stringify(voulue)) ecarts.push(`${question} : ${JSON.stringify(lue)} au lieu de ${JSON.stringify(voulue)}`);
  }
  assert.ok(nombre > 100 && trouvees > 100, `trop peu de questions enregistrées (${nombre}, dont ${trouvees} avec une fiche)`);
  assert.strictEqual(ecarts.length, 0, `${ecarts.length} écarts sur ${nombre} :\n  ${ecarts.slice(0, 10).join("\n  ")}`);
});

test("varianteDe répond comme l'outil Python", { skip: sauter }, () => {
  let wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
  let ecarts = [], nombre = 0;
  for (let [question, attendue] of Object.entries(variantes)) {
    let obtenue = wiktionnaire.varianteDe(...JSON.parse(question));
    nombre++;
    if (obtenue !== attendue) ecarts.push(`${question} : ${JSON.stringify(obtenue)} au lieu de ${JSON.stringify(attendue)}`);
  }
  assert.ok(nombre > 100, `trop peu de questions enregistrées (${nombre})`);
  assert.strictEqual(ecarts.length, 0, `${ecarts.length} écarts sur ${nombre} :\n  ${ecarts.slice(0, 10).join("\n  ")}`);
});
