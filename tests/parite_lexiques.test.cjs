/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Les lexiques de l'extension répondent-ils comme ceux de l'outil Python ?
 * Chaque question posée par l'outil sur les livres d'essai est rejouée ici. */
const test = require("node:test");
const assert = require("node:assert");
const { lireDonnees, enregistrement } = require("./aides.cjs");
const { Lexiques } = require("../moteur/lexiques.js");

const NOMS = {
  dans_lexique: "dansLexique", est_inversion: "estInversion", lemme_lexique: "lemmeLexique", zipf_livres: "zipfLivres",
  zipf_films: "zipfFilms", natures: "natures", variante_d_accents: "varianteDAccents", est_un_affixe: "estUnAffixe",
  zipf_recent: "zipfRecent", dans_hunspell: "dansHunspell", radical_hunspell: "radicalHunspell", est_atteste: "estAtteste",
  est_nom_propre_connu: "estNomPropreConnu", frequence_de_la_forme: "frequenceDeLaForme", plutot_francais: "plutotFrancais",
  lemmatiser: "lemmatiser", langues_etrangeres: "languesEtrangeres", _zipf: "zipf", est_un_nombre: "estUnNombre",
};

function pareil(obtenu, attendu) {
  if (typeof attendu === "number" && typeof obtenu === "number") return Math.abs(obtenu - attendu) < 1e-9;
  if (Array.isArray(attendu)) {
    // Les ensembles de Python sont enregistrés triés.
    return Array.isArray(obtenu) && obtenu.length === attendu.length && [...obtenu].sort().every((valeur, rang) => valeur === attendu[rang]);
  }
  if (attendu && typeof attendu === "object") {
    return obtenu && Object.keys(obtenu).length === Object.keys(attendu).length
      && Object.keys(attendu).every(cle => pareil(obtenu[cle], attendu[cle]));
  }
  return obtenu === attendu;
}

const donnees = lireDonnees();
const appels = enregistrement("lexiques.json");
const sauter = !donnees || !appels ? "données ou enregistrements absents (scripts/donnees.py, tests/exporter_parite.py)" : false;

for (let [python, javascript] of Object.entries(NOMS)) {
  test(`${javascript} répond comme ${python}`, { skip: sauter }, () => {
    let lexiques = new Lexiques(donnees);
    let ecarts = [], nombre = 0;
    for (let [question, attendu] of Object.entries(appels[python] || {})) {
      let obtenu = lexiques[javascript](...JSON.parse(question));
      nombre++;
      if (!pareil(obtenu, attendu)) ecarts.push(`${question} : ${JSON.stringify(obtenu)} au lieu de ${JSON.stringify(attendu)}`);
    }
    assert.ok(nombre > 0, "aucune question enregistrée");
    assert.strictEqual(ecarts.length, 0, `${ecarts.length} écarts sur ${nombre} :\n  ${ecarts.slice(0, 15).join("\n  ")}`);
  });
}
