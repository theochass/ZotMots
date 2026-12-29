#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fabrique le paquet ZotMots (.xpi), toujours identique pour les mêmes fichiers.

    python3 scripts/build.py

Les lexiques réduits du dossier donnees/ sont mis dans le paquet : ils doivent avoir été
fabriqués avant, par scripts/donnees.py. Seule la bibliothèque standard de Python sert ici.
"""
# Le paquet est l'archive que Zotero installe. Ce script écrit trois fichiers dans dist/ : le
# paquet, son empreinte, et updates.json, que Zotero lit pour proposer les nouvelles versions.
# tests/runtime/run.py le lance avant chaque série de contrôles.
import hashlib
import json
from pathlib import Path
import sys
import zipfile

# Le dossier du dépôt.
RACINE = Path(__file__).resolve().parents[1]
# Ce qui entre dans le paquet, fichier par fichier : rien d'autre n'y est mis. Un fichier ajouté
# à l'extension doit donc l'être ici aussi.
FICHIERS = (
    "LICENCES-DONNEES.md",
    "LICENSE",
    "bootstrap.js",
    "icons/icon-48.png",
    "icons/icon-96.png",
    "locale/fr/zotmots.ftl",
    "manifest.json",
    "moteur/analyse.js",
    "moteur/classement.js",
    "moteur/decoupage.js",
    "moteur/epub.js",
    "moteur/formation.js",
    "moteur/html.js",
    "moteur/lexiques.js",
    "moteur/note.js",
    "moteur/outils.js",
    "moteur/pdf.js",
    "moteur/score.js",
    "moteur/tables.js",
    "moteur/travail.js",
    "moteur/wiktionnaire.js",
    "moteur/xml.js",
    "moteur/zip.js",
    "prefs.js",
    "zotmots.js",
)
# Les lexiques réduits, absents de Git.
DONNEES = (
    "donnees/bases.mrt",
    "donnees/entites.json",
    "donnees/fiches.mrt",
    "donnees/hunspell.mrt",
    "donnees/langues.mrt",
    "donnees/lemmes.mrt",
    "donnees/lexique.tsv",
    "donnees/sources.json",
)
# La page où les paquets sont publiés ; le manifeste doit y renvoyer pour les mises à jour.
PUBLICATIONS = "https://github.com/theogonie/ZotMots/releases"


# Ajoute un fichier au paquet, sous ce nom. La date et les droits sont fixes : le paquet ne
# dépend ni du jour ni de l'ordinateur où il est fabriqué.
def ajouter(archive, chemin, nom):
    entree = zipfile.ZipInfo(nom, (2026, 12, 27, 0, 0, 0))
    entree.compress_type = zipfile.ZIP_DEFLATED
    entree.external_attr = 0o644 << 16
    archive.writestr(entree, chemin.read_bytes())


# Fabrique le paquet et ce qui l'accompagne. S'arrête si un fichier manque, ou si le manifeste
# n'a pas ce que Zotero demande pour installer l'extension et la mettre à jour.
def fabriquer():
    manquants = [nom for nom in FICHIERS + DONNEES if not (RACINE / nom).is_file()]
    if manquants:
        sys.exit("Fichiers absents : %s.\nLes lexiques se fabriquent avec scripts/donnees.py." % ", ".join(manquants))
    manifeste = json.loads((RACINE / "manifest.json").read_text(encoding="utf-8"))
    zotero = manifeste["applications"]["zotero"]
    # L'identifiant, l'adresse des mises à jour et les versions de Zotero admises doivent y être.
    for cle in ("id", "update_url", "strict_min_version", "strict_max_version"):
        assert zotero.get(cle), f"Champ absent du manifeste : {cle}"
    assert zotero["update_url"] == f"{PUBLICATIONS}/latest/download/updates.json", "Adresse de mise à jour inattendue"
    version = manifeste["version"]
    sortie = RACINE / "dist"
    sortie.mkdir(exist_ok=True)
    paquet = sortie / f"ZotMots-{version}.xpi"
    # Les fichiers sont rangés par nom : l'ordre dans l'archive est toujours le même.
    noms = sorted(FICHIERS + DONNEES)
    with zipfile.ZipFile(paquet, "w") as archive:
        for nom in noms:
            ajouter(archive, RACINE / nom, nom)
    # Relecture : l'archive est intacte, et contient la liste voulue, rien de plus.
    with zipfile.ZipFile(paquet) as archive:
        assert archive.testzip() is None
        assert archive.namelist() == noms
    empreinte = hashlib.sha256(paquet.read_bytes()).hexdigest()
    (sortie / "SHA256SUMS.txt").write_text(f"{empreinte}  {paquet.name}\n")
    # Ce que Zotero lit, à l'adresse de mise à jour, pour apprendre qu'une version existe.
    mises_a_jour = {"addons": {zotero["id"]: {"updates": [{
        "version": version,
        "update_link": f"{PUBLICATIONS}/download/v{version}/{paquet.name}",
        "update_hash": f"sha256:{empreinte}",
        "applications": {"zotero": {
            "strict_min_version": zotero["strict_min_version"],
            "strict_max_version": zotero["strict_max_version"],
        }},
    }]}}}
    (sortie / "updates.json").write_text(json.dumps(mises_a_jour, indent=2) + "\n")
    print(f"{paquet.name} : {paquet.stat().st_size:,} octets".replace(",", " "))


if __name__ == "__main__":
    fabriquer()
