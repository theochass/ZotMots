/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Le lecteur HTML de l'extension lit-il comme html.parser de Python ?
 * Les cas fabriqués (tests/cas/html.json) sont suivis par Git ; les fichiers des livres
 * d'essai (.parite/html.json) ne le sont pas. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { lireDonnees, enregistrement } = require("./aides.cjs");
const { LecteurHtml } = require("../moteur/html.js");

const donnees = lireDonnees();
const sauter = !donnees ? "données absentes (scripts/donnees.py)" : false;

function lire(source) {
  let evenements = [];
  let lecteur = new LecteurHtml(donnees.entites, {
    debut: (balise, attributs) => evenements.push(["debut", balise, [...attributs]]),
    fin: balise => evenements.push(["fin", balise]),
    texte: texte => evenements.push(["texte", texte]),
  });
  lecteur.lire(source);
  return evenements;
}

function premierEcart(obtenus, attendus) {
  for (let rang = 0; rang < Math.max(obtenus.length, attendus.length); rang++) {
    if (JSON.stringify(obtenus[rang]) !== JSON.stringify(attendus[rang])) {
      return `événement ${rang} : ${JSON.stringify(obtenus[rang])} au lieu de ${JSON.stringify(attendus[rang])}`.slice(0, 500);
    }
  }
  return null;
}

test("cas fabriqués : mêmes événements que Python", { skip: sauter }, () => {
  let cas = JSON.parse(fs.readFileSync(path.join(__dirname, "cas", "html.json"), "utf8"));
  assert.ok(cas.length >= 40);
  let ecarts = [];
  for (let { source, evenements } of cas) {
    let ecart = premierEcart(lire(source), evenements);
    if (ecart) ecarts.push(`${JSON.stringify(source)}\n      ${ecart}`);
  }
  assert.strictEqual(ecarts.length, 0, `${ecarts.length} cas sur ${cas.length} :\n  ${ecarts.join("\n  ")}`);
});

test("fichiers des livres d'essai : mêmes événements que Python", { skip: sauter || (!enregistrement("html.json") && "enregistrements absents (tests/exporter_parite.py)") }, () => {
  let fichiers = enregistrement("html.json");
  let ecarts = [], evenementsLus = 0;
  for (let { livre, nom, source, evenements } of fichiers) {
    evenementsLus += evenements.length;
    let ecart = premierEcart(lire(source), evenements);
    if (ecart) ecarts.push(`${livre} ${nom} : ${ecart}`);
  }
  assert.ok(evenementsLus > 10000, `trop peu d'événements enregistrés (${evenementsLus})`);
  assert.strictEqual(ecarts.length, 0, `${ecarts.length} fichiers sur ${fichiers.length} :\n  ${ecarts.slice(0, 10).join("\n  ")}`);
});
