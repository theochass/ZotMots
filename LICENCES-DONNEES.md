# Licences des données embarquées

Le code de ZotMots est sous licence AGPL-3.0-or-later (fichier `LICENSE`). Les fichiers du dossier
`donnees/` sont des versions réduites de ressources linguistiques publiées par d'autres. Chacun
reste sous la licence de sa source. Ils sont fabriqués par `scripts/donnees.py`, qui est la
description exacte des transformations faites ; `donnees/sources.json` donne la date de
fabrication, les versions utilisées et le nombre d'entrées.

| Fichier | Tiré de | Ce qui en est gardé | Licence |
|---|---|---|---|
| `lexique.tsv` | Lexique 3.83, B. New, C. Pallier et coll., <http://www.lexique.org> | lemmes, fréquences dans les livres et les films, formes, natures | CC BY-SA 4.0 |
| `hunspell.mrt` | Dictionnaire orthographique français de Grammalecte (paquet `dictionary-fr` 3.0.0), <https://grammalecte.net> | la liste des formes que le dictionnaire accepte, avec leur radical | MPL 2.0 |
| `lemmes.mrt` | simplemma 2.0.0, A. Barbaresi, <https://github.com/adbar/simplemma> | les lemmes français des mots absents de Lexique | données : licences de leurs sources (voir la documentation de simplemma) |
| `langues.mrt` | simplemma 2.0.0 (lexiques latin, italien, anglais, espagnol, allemand) et wordfreq 3.1.1, R. Speer, <https://github.com/rspeer/wordfreq> | pour chaque mot, les langues qui le connaissent et sa fréquence | simplemma : comme ci-dessus ; données de wordfreq : CC BY-SA 4.0, avec les conditions de leurs sources |
| `fiches.mrt`, `bases.mrt` | Wiktionnaire français, <https://fr.wiktionary.org>, d'après l'extrait publié par kaikki.org | le premier sens de chaque mot ou les deux premiers, mentions de registre et de domaine, renvois d'une forme à son mot de base | CC BY-SA 4.0 et GFDL |
| `entites.json` | table des entités HTML 5 de la bibliothèque standard de Python | les noms d'entités et leurs caractères | PSF License |

Textes des licences :

- CC BY-SA 4.0 : <https://creativecommons.org/licenses/by-sa/4.0/legalcode.fr>
- MPL 2.0 : <https://www.mozilla.org/MPL/2.0/>
- GFDL : <https://www.gnu.org/licenses/fdl-1.3.html>
- PSF License : <https://docs.python.org/3/license.html>

Les notes créées par l'extension recopient des définitions du Wiktionnaire. Chaque mot y renvoie
à sa page, et le bas de la note cite le Wiktionnaire et sa licence : ces deux mentions sont à
garder si la note est diffusée.
