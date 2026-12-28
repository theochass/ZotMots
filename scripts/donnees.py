#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fabrique les lexiques réduits que l'extension embarque, dans donnees/.

L'extension refait en JavaScript l'analyse de l'outil Python « Mots rares ».
Elle ne peut pas lire les lexiques de l'outil tels quels (paquets Python, base
SQLite de 160 Mo) : ce script en tire des fichiers compacts, une fois pour toutes.

À lancer avec le Python de l'outil, qui a les lexiques installés :

    ../MotsRares/.venv/bin/python scripts/donnees.py [--projet ../MotsRares]

Fichiers écrits :

    lexique.tsv     Lexique 3.83 : formes, lemmes, fréquences, natures
    hunspell.mrt    toutes les formes du dictionnaire Hunspell français, avec leur radical
    lemmes.mrt      lemmes de simplemma pour les mots que Lexique ignore
    langues.mrt     wordfreq (français, anglais, italien, espagnol, allemand) et
                    lexiques étrangers de simplemma (latin, italien, anglais, espagnol, allemand)
    fiches.mrt      Wiktionnaire : définition, mentions et catégorie de chaque mot
    bases.mrt       Wiktionnaire : le mot dont une forme fléchie est la forme
    entites.json    entités HTML (pour lire les ePub)
    sources.json    provenance, versions et licences de tout cela

Aucun appel réseau : tout est lu dans les paquets installés et dans data/ de l'outil.
"""
# Ce script n'est pas lancé par l'extension, et les tests ne s'en servent pas : il sert une fois,
# à fabriquer donnees/. Chaque fichier qu'il écrit est lu par un fichier de moteur/ : les tables
# .mrt par tables.js, lexique.tsv par lexiques.js, entites.json par html.js. Un changement de
# format ici doit donc être fait aussi là-bas.
import argparse
import datetime
import html.entities
import importlib.metadata
import json
import re
import struct
import sqlite3
import sys
import time
from pathlib import Path

# Le dossier du dépôt, et celui où les données sont écrites.
RACINE = Path(__file__).resolve().parents[1]
DOSSIER = RACINE / "donnees"

# Préfixes d'élision du dictionnaire Hunspell (« l'arbre », « qu'il ») : l'analyse sépare
# toujours l'élision du mot avant de consulter le dictionnaire, ces formes ne servent donc pas.
ELISIONS_HUNSPELL = {"L'", "D'", "Q'", "Q*", "Qj", "Si", "n'", "q'", "d'", "j'", "c'", "l'", "m'", "t'", "s'"}
# Un mot que l'analyse peut chercher : des lettres, avec des apostrophes ou des traits d'union à l'intérieur.
MOT = re.compile(r"[^\W\d_]+(?:['’\-][^\W\d_]+)*")

# Les langues étrangères gardées, dans l'ordre des bits écrits par ecrire_langues ; le même ordre
# est supposé par moteur/lexiques.js.
LANGUES_SIMPLEMMA = ("la", "it", "en", "es", "de")
LANGUES_WORDFREQ = ("fr", "en", "it", "es", "de")


# Écrit un message tout de suite : certaines étapes durent plusieurs minutes.
def dire(message):
    print(message, flush=True)


# ---- Table triée à préfixes communs ----

# Un entier à taille variable : 7 bits par octet, des bits de poids faible aux bits de poids fort,
# le bit de poids fort d'un octet annonçant une suite.
def varint(nombre):
    octets = bytearray()
    while True:
        bas = nombre & 0x7F
        nombre >>= 7
        if nombre:
            octets.append(bas | 0x80)
        else:
            octets.append(bas)
            return bytes(octets)


def ecrire_table(chemin, entrees, taille_de_bloc=16):
    """Écrit une table clé -> valeur (octets), cherchable sans la décompresser.

    Les clés sont triées par leurs octets UTF-8 et rangées par blocs : la première
    clé d'un bloc est écrite en entier, les suivantes par leur seule différence
    avec la précédente. Un index donne la position de chaque bloc.

        "MRT1", nombre d'entrées, taille d'un bloc, nombre de blocs      (4 + 3 × 4 octets)
        position de chaque bloc dans la zone des entrées                (4 octets par bloc)
        entrées : longueur commune, longueur du reste, reste, longueur de la valeur, valeur
    """
    lignes = sorted(((cle.encode("utf-8"), valeur) for cle, valeur in entrees), key=lambda ligne: ligne[0])
    blocs, donnees, precedente = [], bytearray(), b""
    for rang, (cle, valeur) in enumerate(lignes):
        if rang and cle == precedente:
            raise ValueError(f"clé en double : {cle.decode('utf-8')}")
        commun = 0
        if rang % taille_de_bloc == 0:
            blocs.append(len(donnees))
        else:
            limite = min(len(cle), len(precedente))
            while commun < limite and cle[commun] == precedente[commun]:
                commun += 1
        reste = cle[commun:]
        donnees += varint(commun) + varint(len(reste)) + reste + varint(len(valeur)) + valeur
        precedente = cle
    with open(chemin, "wb") as fichier:
        fichier.write(b"MRT1" + struct.pack("<III", len(lignes), taille_de_bloc, len(blocs)))
        fichier.write(struct.pack(f"<{len(blocs)}I", *blocs))
        fichier.write(donnees)
    return len(lignes)


def relatif(mot, reference):
    """« mot » écrit par sa différence avec « reference » : vide s'ils sont égaux, sinon le
    nombre d'octets communs au début (255 au plus), puis la suite."""
    if mot == reference:
        return b""
    a, b = mot.encode("utf-8"), reference.encode("utf-8")
    commun, limite = 0, min(len(a), len(b), 255)
    while commun < limite and a[commun] == b[commun]:
        commun += 1
    return bytes([commun]) + a[commun:]


# ---- Lexique 3.83 ----

def _nombre(valeur):
    """Une fréquence de Lexique, avec ses deux décimales au plus."""
    return f"{valeur:.2f}".rstrip("0").rstrip(".") or "0"


def ecrire_lexique(lex, chemin):
    """Deux sections, séparées par une ligne vide.

    Lemmes : lemme, fréquence dans les livres, fréquence dans les films.
    Formes : forme, lemme retenu (vide s'il est la forme), natures, « V » si la forme
    peut être un verbe conjugué, « N » si elle peut être un nom.
    """
    with open(chemin, "w", encoding="utf-8", newline="\n") as fichier:
        for lemme in lex.lemmes:
            fichier.write(f"{lemme}\t{_nombre(lex.lemmes[lemme])}\t{_nombre(lex.films.get(lemme, 0.0))}\n")
        fichier.write("\n")
        for forme in lex.formes:
            lemme = lex.lemme_lexique(forme)
            marques = ("V" if forme in lex.verbes else "") + ("N" if forme in lex.noms else "")
            fichier.write(f"{forme}\t{'' if lemme == forme else lemme}\t{','.join(sorted(lex.natures(forme)))}\t{marques}\n")
    return len(lex.lemmes), len(lex.formes)


# ---- Hunspell ----

# Lit le fichier d'affixes du dictionnaire Hunspell. Rend les groupes de règles par drapeau :
# { type (PFX ou SFX), croise (un préfixe et un suffixe peuvent-ils se combiner ?), regles },
# une règle étant (ce qu'elle retire, ce qu'elle ajoute, ses drapeaux de suite, sa condition) ;
# et les drapeaux spéciaux NEEDAFFIX et FORBIDDENWORD.
def lire_aff(chemin):
    groupes, speciaux = {}, {}
    for ligne in open(chemin, encoding="utf-8"):
        parties = ligne.split()
        if not parties:
            continue
        if parties[0] in ("NEEDAFFIX", "FORBIDDENWORD"):
            speciaux[parties[0]] = parties[1]
        if parties[0] not in ("PFX", "SFX"):
            continue
        # L'en-tête d'un groupe : type, drapeau, Y ou N, nombre de règles.
        if len(parties) == 4 and parties[2] in ("Y", "N") and parties[3].isdigit():
            groupes[parties[1]] = {"type": parties[0], "croise": parties[2] == "Y", "regles": []}
            continue
        # Une règle : type, drapeau, ce qu'on retire (0 : rien), ce qu'on ajoute (0 : rien) avec
        # d'éventuels drapeaux de suite après une barre, puis la condition. Un drapeau fait deux caractères.
        retirer = "" if parties[2] == "0" else parties[2]
        ajouter, _, suite = parties[3].partition("/")
        ajouter = "" if ajouter == "0" else ajouter
        condition = parties[4] if len(parties) > 4 else "."
        motif = re.compile(("^" + condition) if parties[0] == "PFX" else (condition + "$"))
        groupes[parties[1]]["regles"].append(
            (retirer, ajouter, [suite[rang:rang + 2] for rang in range(0, len(suite), 2)], motif))
    return groupes, speciaux


# La forme que donne une règle de suffixe appliquée à ce mot, ou None si elle ne s'applique pas.
def _suffixer(mot, regle):
    retirer, ajouter, _, motif = regle
    if (retirer and not mot.endswith(retirer)) or not motif.search(mot):
        return None
    return mot[:len(mot) - len(retirer)] + ajouter


# De même pour une règle de préfixe.
def _prefixer(mot, regle):
    retirer, ajouter, _, motif = regle
    if (retirer and not mot.startswith(retirer)) or not motif.search(mot):
        return None
    return ajouter + mot[len(retirer):]


def developper_hunspell(dossier):
    """Toutes les formes que les règles du dictionnaire produisent, élisions mises à part.
    Ce développement peut en produire trop : chaque forme est ensuite vérifiée."""
    groupes, speciaux = lire_aff(dossier / "index.aff")
    formes = set()
    for ligne in (dossier / "index.dic").read_text(encoding="utf-8").splitlines()[1:]:
        mot, _, reste = ligne.partition("/")
        mot = mot.split("\t")[0].strip()
        if not mot:
            continue
        drapeaux = reste.split()[0] if reste else ""
        drapeaux = [drapeaux[rang:rang + 2] for rang in range(0, len(drapeaux), 2)]
        # Un mot interdit n'entre pas ; un mot qui exige un affixe n'existe pas seul.
        if speciaux.get("FORBIDDENWORD") in drapeaux:
            continue
        if speciaux.get("NEEDAFFIX") not in drapeaux:
            formes.add(mot)
        suffixes = [d for d in drapeaux if d in groupes and groupes[d]["type"] == "SFX"]
        prefixes = [d for d in drapeaux if d in groupes and groupes[d]["type"] == "PFX" and d not in ELISIONS_HUNSPELL]
        suffixees = []
        for drapeau in suffixes:
            for regle in groupes[drapeau]["regles"]:
                forme = _suffixer(mot, regle)
                if forme:
                    formes.add(forme)
                    suffixees.append((forme, groupes[drapeau]["croise"]))
        for drapeau in prefixes:
            for regle in groupes[drapeau]["regles"]:
                prefixee = _prefixer(mot, regle)
                if not prefixee:
                    continue
                formes.add(prefixee)
                # Préfixe et suffixe ensemble, quand les deux groupes se croisent ; puis les suffixes que
                # le préfixe appelle lui-même.
                if groupes[drapeau]["croise"]:
                    formes.update(filter(None, (_prefixer(forme, regle) for forme, croise in suffixees if croise)))
                for suite in regle[2]:
                    if suite in groupes and groupes[suite]["type"] == "SFX":
                        formes.update(filter(None, (_suffixer(prefixee, autre) for autre in groupes[suite]["regles"])))
    return formes


def ecrire_hunspell(lex, dossier, chemin, vocabulaire):
    """Table forme -> radical. Une forme n'y entre que si le dictionnaire, lu par spylls
    comme dans l'outil, l'accepte ; le radical est celui que spylls donne.

    « vocabulaire » : des mots venus d'ailleurs (Lexique, wordfreq, Wiktionnaire…). Ceux que
    spylls accepte et que le développement a manqués sont ajoutés, et comptés.
    """
    developpees = developper_hunspell(dossier)
    table, refusees = {}, 0
    for forme in developpees:
        if lex.dans_hunspell(forme):
            table[forme] = lex.radical_hunspell(forme) or forme
        else:
            refusees += 1
    manquees = []
    for mot in vocabulaire:
        if mot in table or mot in developpees or not MOT.fullmatch(mot):
            continue
        if lex.dans_hunspell(mot):
            table[mot] = lex.radical_hunspell(mot) or mot
            manquees.append(mot)
    ecrire_table(chemin, ((forme, relatif(radical, forme)) for forme, radical in table.items()))
    return {"formes": len(table), "developpees": len(developpees), "refusees_par_spylls": refusees,
            "ajoutees_par_le_vocabulaire": len(manquees), "exemples_ajoutes": sorted(manquees)[:40]}


# ---- simplemma ----

# Le dictionnaire de simplemma pour une langue : forme -> lemme.
def dictionnaire_simplemma(langue):
    from simplemma.strategies.dictionaries.dictionary_factory import DEFAULT_DICTIONARY_FACTORY

    return DEFAULT_DICTIONARY_FACTORY.get_dictionary(langue)


# Le mot avec des apostrophes droites.
def droit(mot):
    return mot.replace("’", "'").replace("ʼ", "'")


def ecrire_lemmes(lex, chemin):
    """Table mot -> lemme, pour les seuls cas où l'outil suit simplemma : le mot est absent
    de Lexique, sans trait d'union, et simplemma le ramène à un autre mot, attesté."""
    import simplemma

    table = {}
    for cle in dictionnaire_simplemma("fr").keys():
        minuscules = cle.lower()
        if "-" in minuscules or not MOT.fullmatch(minuscules):
            continue
        # L'analyse écrit l'apostrophe courbe ; certaines règles la redressent avant de chercher.
        for mot in {minuscules, droit(minuscules), droit(minuscules).replace("'", "’")}:
            if mot in table or lex.lemme_lexique(mot):
                continue
            propose = simplemma.lemmatize(mot, lang="fr")
            if propose and propose != mot and lex.est_atteste(propose):
                table[mot] = propose.lower()
    ecrire_table(chemin, ((mot, relatif(lemme, mot)) for mot, lemme in table.items()))
    return len(table)


def ecrire_langues(chemin):
    """Table mot -> ce que wordfreq et les lexiques étrangers de simplemma en savent.

    Valeur : un octet pour simplemma (bit 0 latin, 1 italien, 2 anglais, 3 espagnol, 4 allemand),
    un octet pour wordfreq (bit 0 français, 1 anglais, 2 italien, 3 espagnol, 4 allemand), puis,
    pour chaque langue de wordfreq présente, la fréquence Zipf multipliée par 100.
    Les apostrophes des clés sont droites.
    """
    import simplemma
    from wordfreq import get_frequency_dict

    connus, frequences = {}, {}
    for rang, langue in enumerate(LANGUES_SIMPLEMMA):
        vus = set()
        for cle in dictionnaire_simplemma(langue).keys():
            mot = droit(cle.lower())
            if mot in vus or not MOT.fullmatch(mot):
                continue
            vus.add(mot)
            if simplemma.is_known(mot, lang=langue):
                connus[mot] = connus.get(mot, 0) | (1 << rang)
        dire(f"    simplemma {langue} : {sum(1 for masque in connus.values() if masque & (1 << rang))} mots")
    for rang, langue in enumerate(LANGUES_WORDFREQ):
        dictionnaire = get_frequency_dict(langue, "best")
        for mot, frequence in dictionnaire.items():
            import math

            # wordfreq donne une fréquence entre 0 et 1 ; l'échelle Zipf en est le logarithme, plus 9.
            centizipf = round((math.log10(frequence) + 9) * 100)
            frequences.setdefault(mot, {})[rang] = centizipf
        dire(f"    wordfreq {langue} : {len(dictionnaire)} mots")

    def valeur(mot):
        par_langue = frequences.get(mot, {})
        masque = sum(1 << rang for rang in par_langue)
        return bytes([connus.get(mot, 0), masque]) + b"".join(varint(par_langue[rang]) for rang in sorted(par_langue))

    mots = set(connus) | set(frequences)
    ecrire_table(chemin, ((mot, valeur(mot)) for mot in mots))
    return {"mots": len(mots), "simplemma": len(connus), "wordfreq": len(frequences)}


# ---- Wiktionnaire ----

# La catégorie d'une fiche s'écrit d'une lettre. Les champs d'une fiche et les fiches d'une même
# clé sont séparés par deux caractères de commande : moteur/wiktionnaire.js lit les mêmes.
CODES_DES_CLASSES = {"érudit": "e", "rare": "r", "spécialisé ou récent": "s"}
SEPARATEUR, ENTRE_FICHES = "\x1f", "\x1e"


def ecrire_wiktionnaire(wiktionnaire, chemin_de_la_base, chemin_des_fiches, chemin_des_bases):
    """fiches.mrt : clé -> fiches des pages de cette clé (titre, catégorie, variante de, mentions,
    définition). bases.mrt : clé d'une forme fléchie sans page à elle -> les mots dont elle est la forme."""
    from mots_rares.wiktionnaire import cle_de_recherche

    # La base est ouverte en lecture seule. Les titres des pages sont rangés par clé de recherche,
    # dans l'ordre de la base : plusieurs pages peuvent avoir la même clé.
    connexion = sqlite3.connect(f"{Path(chemin_de_la_base).resolve().as_uri()}?mode=ro", uri=True)
    titres = {}
    for cle, mot in connexion.execute("SELECT cle, mot FROM entrees ORDER BY rowid"):
        liste = titres.setdefault(cle, [])
        if mot not in liste:
            liste.append(mot)

    # Les champs d'une fiche, dans l'ordre où moteur/wiktionnaire.js les lit ; None sans fiche.
    def enregistrement(titre):
        fiche = wiktionnaire._fiche_du_mot(titre)
        if fiche is None:
            return None
        assert fiche.mot == titre, (fiche.mot, titre)
        champs = [titre, CODES_DES_CLASSES[fiche.classe], fiche.variante_de or "", ", ".join(fiche.mentions), fiche.definition]
        assert not any(SEPARATEUR in champ or ENTRE_FICHES in champ for champ in champs)
        return SEPARATEUR.join(champs)

    fiches = {}
    for cle, liste in titres.items():
        lignes = [ligne for ligne in (enregistrement(titre) for titre in liste) if ligne]
        if lignes:
            fiches[cle] = ENTRE_FICHES.join(lignes).encode("utf-8")
    ecrire_table(chemin_des_fiches, fiches.items(), taille_de_bloc=8)

    bases = {}
    for (cle,) in connexion.execute("SELECT DISTINCT cle FROM formes"):
        # Une clé qui a sa page est trouvée avant qu'on cherche ses bases.
        if cle in fiches:
            continue
        utiles = [base for base in wiktionnaire._bases(cle) if cle_de_recherche(base) in fiches]
        if utiles:
            assert not any(SEPARATEUR in base for base in utiles)
            bases[cle] = SEPARATEUR.join(utiles).encode("utf-8")
    ecrire_table(chemin_des_bases, bases.items())
    connexion.close()
    return {"fiches": len(fiches), "cles_a_plusieurs_pages": sum(1 for liste in titres.values() if len(liste) > 1),
            "bases": len(bases)}


# Tous les mots de la base du Wiktionnaire : titres de pages et formes fléchies.
def vocabulaire_du_wiktionnaire(chemin_de_la_base):
    connexion = sqlite3.connect(f"{Path(chemin_de_la_base).resolve().as_uri()}?mode=ro", uri=True)
    mots = {mot for (mot,) in connexion.execute("SELECT DISTINCT mot FROM entrees")}
    mots |= {mot for (mot,) in connexion.execute("SELECT DISTINCT mot FROM formes")}
    connexion.close()
    return mots


# ---- Entités HTML ----

def ecrire_entites(chemin):
    """Les entités nommées de HTML 5, telles que Python les connaît, et les codes de caractères
    que les navigateurs corrigent : l'extension lit les ePub comme l'outil."""
    from html import _invalid_charrefs, _invalid_codepoints

    donnees = {
        "noms": html.entities.html5,
        "corriges": {str(code): caractere for code, caractere in _invalid_charrefs.items()},
        "interdits": sorted(_invalid_codepoints),
    }
    chemin.write_text(json.dumps(donnees, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return len(donnees["noms"])


# ---- Tout ensemble ----

# La version installée d'un paquet Python, ou une chaîne vide.
def version(paquet):
    try:
        return importlib.metadata.version(paquet)
    except importlib.metadata.PackageNotFoundError:
        return ""


# Fabrique les fichiers de donnees/ l'un après l'autre, puis sources.json, qui dit d'où vient
# chacun. Les étapes nommées par --sans sont sautées : leurs fichiers restent ceux d'avant.
def main():
    arguments = argparse.ArgumentParser(description="Fabrique les lexiques réduits de l'extension.")
    arguments.add_argument("--projet", default=str(RACINE.parent / "MotsRares"), help="dossier de l'outil Python Mots rares")
    arguments.add_argument("--sans", default="", help="étapes à sauter, séparées par des virgules (hunspell, langues, wiktionnaire…)")
    options = arguments.parse_args()
    projet = Path(options.projet).resolve()
    sauter = set(filter(None, options.sans.split(",")))
    if not (projet / "mots_rares").is_dir():
        sys.exit(f"Outil Python introuvable dans {projet} : indiquer son dossier avec --projet.")
    # Le code de l'outil Python est chargé depuis son dossier : ce sont ses propres réponses qui
    # sont écrites, pour que l'extension donne les mêmes.
    sys.path.insert(0, str(projet))
    from mots_rares.lexiques import Lexiques
    from mots_rares.wiktionnaire import CHEMIN_DE_LA_BASE, Wiktionnaire

    DOSSIER.mkdir(exist_ok=True)
    debut = time.time()
    lex = Lexiques()
    comptes = {}

    dire("Lexique 3.83…")
    comptes["lexique"] = dict(zip(("lemmes", "formes"), ecrire_lexique(lex, DOSSIER / "lexique.tsv")))

    if "lemmes" not in sauter:
        dire("Lemmes de simplemma…")
        comptes["lemmes"] = ecrire_lemmes(lex, DOSSIER / "lemmes.mrt")

    if "langues" not in sauter:
        dire("wordfreq et lexiques étrangers…")
        comptes["langues"] = ecrire_langues(DOSSIER / "langues.mrt")

    base = Path(CHEMIN_DE_LA_BASE)
    if not base.exists():
        sys.exit(f"Base du Wiktionnaire introuvable : {base}. La construire d'abord (README de l'outil).")
    if "hunspell" not in sauter:
        dire("Dictionnaire Hunspell (quelques minutes)…")
        from wordfreq import get_frequency_dict

        vocabulaire = set(lex.formes) | set(get_frequency_dict("fr", "best")) | vocabulaire_du_wiktionnaire(base)
        vocabulaire |= {cle.lower() for cle in dictionnaire_simplemma("fr").keys()}
        vocabulaire |= {mot.lower() for mot in vocabulaire}
        comptes["hunspell"] = ecrire_hunspell(lex, projet / "data" / "hunspell-fr", DOSSIER / "hunspell.mrt", vocabulaire)
        dire(f"    {comptes['hunspell']}")

    if "wiktionnaire" not in sauter:
        dire("Wiktionnaire…")
        wiktionnaire = Wiktionnaire(base)
        comptes["wiktionnaire"] = ecrire_wiktionnaire(wiktionnaire, base, DOSSIER / "fiches.mrt", DOSSIER / "bases.mrt")
        infos = dict(sqlite3.connect(f"{base.resolve().as_uri()}?mode=ro", uri=True).execute("SELECT * FROM infos"))
        comptes["wiktionnaire"]["extrait"] = infos.get("extrait", "")

    dire("Entités HTML…")
    comptes["entites"] = ecrire_entites(DOSSIER / "entites.json")

    # Les comptes d'une étape sautée sont repris du fichier précédent.
    ancien = {}
    if (DOSSIER / "sources.json").exists():
        ancien = json.loads((DOSSIER / "sources.json").read_text(encoding="utf-8")).get("comptes", {})
    sources = {
        "fabrique_le": datetime.date.today().isoformat(),
        "comptes": {**ancien, **comptes},
        "ressources": [
            {"nom": "Lexique 3.83", "fichier": "lexique.tsv", "licence": "CC BY-SA 4.0",
             "source": "http://www.lexique.org", "paquet": f"pylexique {version('pylexique')}"},
            {"nom": "Dictionnaire Hunspell français (Grammalecte)", "fichier": "hunspell.mrt", "licence": "MPL 2.0",
             "source": "https://grammalecte.net", "paquet": "dictionary-fr 3.0.0"},
            {"nom": "simplemma", "fichier": "lemmes.mrt, langues.mrt", "licence": "MIT (code) ; données : licences de leurs sources",
             "source": "https://github.com/adbar/simplemma", "paquet": f"simplemma {version('simplemma')}"},
            {"nom": "wordfreq", "fichier": "langues.mrt", "licence": "Apache 2.0 (code) ; données : CC BY-SA 4.0",
             "source": "https://github.com/rspeer/wordfreq", "paquet": f"wordfreq {version('wordfreq')}"},
            {"nom": "Wiktionnaire français, extrait par kaikki.org", "fichier": "fiches.mrt, bases.mrt",
             "licence": "CC BY-SA 4.0 et GFDL", "source": "https://fr.wiktionary.org"},
            {"nom": "Entités HTML 5 (table de Python)", "fichier": "entites.json", "licence": "PSF", "source": "https://www.python.org"},
        ],
    }
    (DOSSIER / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    dire(f"Terminé en {time.time() - debut:.0f} s.")
    for fichier in sorted(DOSSIER.iterdir()):
        dire(f"  {fichier.stat().st_size / 1e6:8.2f} Mo  {fichier.name}")


if __name__ == "__main__":
    main()
