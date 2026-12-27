/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Ce qui sert à plusieurs fichiers de tests : charger les données et les enregistrements de l'outil Python. */
const fs = require("node:fs");
const path = require("node:path");

const RACINE = path.resolve(__dirname, "..");
const DONNEES = path.join(RACINE, "donnees");
const PARITE = path.join(RACINE, ".parite");

function octets(nom) {
  let fichier = path.join(DONNEES, nom);
  return fs.existsSync(fichier) ? new Uint8Array(fs.readFileSync(fichier)) : null;
}

// Les données de l'extension, ou null si elles n'ont pas été fabriquées (scripts/donnees.py).
let donnees;
function lireDonnees() {
  if (donnees !== undefined) return donnees;
  let noms = { lexique: "lexique.tsv", hunspell: "hunspell.mrt", lemmes: "lemmes.mrt", langues: "langues.mrt",
    fiches: "fiches.mrt", bases: "bases.mrt", entites: "entites.json" };
  donnees = {};
  for (let [cle, nom] of Object.entries(noms)) {
    let contenu = octets(nom);
    if (!contenu) return (donnees = null);
    donnees[cle] = nom.endsWith(".mrt") ? contenu : new TextDecoder().decode(contenu);
  }
  donnees.entites = JSON.parse(donnees.entites);
  return donnees;
}

// Un enregistrement de l'outil Python (tests/exporter_parite.py), ou null s'il n'existe pas.
function enregistrement(nom) {
  let fichier = path.join(PARITE, nom);
  return fs.existsSync(fichier) ? JSON.parse(fs.readFileSync(fichier, "utf8")) : null;
}

function livres() {
  if (!fs.existsSync(PARITE)) return [];
  return fs.readdirSync(PARITE).filter(nom => nom.endsWith(".resultat.json")).map(nom => nom.slice(0, -".resultat.json".length));
}

module.exports = { RACINE, DONNEES, PARITE, lireDonnees, enregistrement, livres };
