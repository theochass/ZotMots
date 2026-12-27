#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Enregistre ce que fait l'outil Python sur des livres, pour y comparer l'extension.

Pour chaque livre de ../MotsRares/livres : le texte extrait (blocs), le résultat de
l'analyse, et chaque question posée aux lexiques et au Wiktionnaire avec sa réponse.
Les tests de parité (tests/parite.test.cjs) rejouent tout cela en JavaScript.

    ../MotsRares/.venv/bin/python tests/exporter_parite.py [--projet ../MotsRares]

Les fichiers vont dans .parite/, hors de Git : ils contiennent le texte des livres.
"""
import argparse
import dataclasses
import json
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
SORTIE = RACINE / ".parite"


def en_json(valeur):
    if isinstance(valeur, (set, frozenset)):
        return sorted(valeur)
    if isinstance(valeur, tuple):
        return [en_json(element) for element in valeur]
    if isinstance(valeur, dict):
        return {cle: en_json(element) for cle, element in valeur.items()}
    return valeur


def main():
    arguments = argparse.ArgumentParser()
    arguments.add_argument("--projet", default=str(RACINE.parent / "MotsRares"))
    options = arguments.parse_args()
    projet = Path(options.projet).resolve()
    sys.path.insert(0, str(projet))
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from mots_rares.analyse import analyser_document, extraire
    from mots_rares.lexiques import Lexiques
    from mots_rares.wiktionnaire import Wiktionnaire

    appels = {}

    def noter(nom, arguments_de_l_appel, reponse):
        appels.setdefault(nom, {})[json.dumps(arguments_de_l_appel, ensure_ascii=False)] = en_json(reponse)
        return reponse

    class Enregistreur(Lexiques):
        """Les lexiques de l'outil, qui notent chaque question et sa réponse."""

    def enregistrer(nom):
        origine = getattr(Lexiques, nom)

        def methode(self, *arguments_de_l_appel):
            return noter(nom, list(arguments_de_l_appel), origine(self, *arguments_de_l_appel))
        setattr(Enregistreur, nom, methode)

    for nom in ("dans_lexique", "est_inversion", "lemme_lexique", "zipf_livres", "zipf_films", "natures",
                "variante_d_accents", "est_un_affixe", "zipf_recent", "dans_hunspell", "radical_hunspell",
                "est_atteste", "est_nom_propre_connu", "frequence_de_la_forme", "plutot_francais", "lemmatiser",
                "langues_etrangeres"):
        enregistrer(nom)
    # Méthodes statiques : appelées sur l'objet, elles ne reçoivent pas « self ».
    Enregistreur._zipf = lambda self, mot, langue: noter("_zipf", [mot, langue], Lexiques._zipf(mot, langue))
    Enregistreur.est_un_nombre = lambda self, mot: noter("est_un_nombre", [mot], Lexiques.est_un_nombre(mot))

    class Dictionnaire(Wiktionnaire):
        def fiche(self, lemme, formes=()):
            fiche = super().fiche(lemme, formes)
            return noter("fiche", [lemme, list(formes)], dataclasses.asdict(fiche) if fiche else None) and fiche

        def variante_de(self, mot):
            return noter("variante_de", [mot], super().variante_de(mot))

    lexiques, wiktionnaire = Enregistreur(), Dictionnaire()
    SORTIE.mkdir(exist_ok=True)
    livres = sorted(chemin for chemin in (projet / "livres").iterdir() if chemin.suffix.lower() in (".epub", ".pdf"))
    for chemin in livres:
        document = extraire(chemin)
        resultat = analyser_document(document, lexiques=lexiques, wiktionnaire=wiktionnaire)
        (SORTIE / f"{chemin.stem}.document.json").write_text(json.dumps({
            "titre": document.titre, "annexes": document.annexes, "avertissements": document.avertissements,
            "blocs": [dataclasses.asdict(bloc) for bloc in document.blocs],
        }, ensure_ascii=False), encoding="utf-8")
        (SORTIE / f"{chemin.stem}.resultat.json").write_text(json.dumps({
            "retenus": [dataclasses.asdict(ligne) for ligne in resultat.retenus],
            "ecartes": [dataclasses.asdict(ligne) for ligne in resultat.ecartes],
            "statistiques": resultat.statistiques, "annexes": resultat.annexes,
            "avertissements": resultat.avertissements, "titre": resultat.titre,
        }, ensure_ascii=False), encoding="utf-8")
        print(f"{chemin.name} : {len(document.blocs)} blocs, {len(resultat.retenus)} retenus, {len(resultat.ecartes)} écartés", flush=True)
    # Ce que Python lit dans chaque fichier XHTML des ePub : référence du lecteur HTML de l'extension.
    import zipfile
    from exporter_cas import lire
    fichiers = []
    for chemin in livres:
        if chemin.suffix.lower() != ".epub":
            continue
        with zipfile.ZipFile(chemin) as archive:
            for nom in archive.namelist():
                if nom.lower().endswith((".xhtml", ".html", ".htm")):
                    source = archive.read(nom).decode("utf-8", errors="replace")
                    fichiers.append({"livre": chemin.stem, "nom": nom, "source": source, "evenements": lire(source)})
    (SORTIE / "html.json").write_text(json.dumps(fichiers, ensure_ascii=False), encoding="utf-8")
    print(f"{len(fichiers)} fichiers XHTML lus par Python")
    for nom in ("fiche", "variante_de"):
        (SORTIE / f"wiktionnaire.{nom}.json").write_text(json.dumps(appels.pop(nom, {}), ensure_ascii=False), encoding="utf-8")
    (SORTIE / "lexiques.json").write_text(json.dumps(appels, ensure_ascii=False), encoding="utf-8")
    print({nom: len(reponses) for nom, reponses in appels.items()})


if __name__ == "__main__":
    main()
