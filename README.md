<img src="icons/icon.svg" width="96" height="96" align="right" alt="Logo de ZotMots : un mot qui ressort parmi des lignes de texte">

# ZotMots

ZotMots repère les mots rares et érudits d'un livre de votre bibliothèque Zotero. Un clic droit sur un document, « Extraire les mots rares », et l'extension crée une note liée au document, avec un tableau par catégorie : chaque mot, sa définition, la phrase du livre où il se trouve et sa page.

Tout se passe sur votre ordinateur. L'analyse ne fait appel à aucune IA ni à aucun service en ligne, et le livre est seulement lu : son fichier n'est jamais modifié.

![Une note « Mots rares » ouverte dans Zotero, sous le document : un résumé, puis le tableau des mots érudits](docs/images/note.png)

*La note créée pour un livre d'essai, inventé pour les tests.*

L'extension est la suite de l'outil Python « Mots rares », dont elle refait l'analyse en JavaScript. Elle n'a besoin ni de Python ni de l'outil : ses lexiques sont dans le paquet.

## Installation

Il faut Zotero 10 ou Zotero 11. L'extension a été essayée avec Zotero 10.0.11 et Zotero 11.0 sous macOS.

1. Téléchargez le fichier `.xpi` de la dernière version depuis la page [Releases](https://github.com/theogonie/ZotMots/releases) du dépôt. Il pèse environ 33 Mo, à cause des lexiques.
2. Dans Zotero : Outils → Extensions, roue dentée, « Install Plugin From File… », puis choisissez le fichier.

Zotero propose ensuite les nouvelles versions de lui-même.

**Pour installer une nouvelle version à la main**, installez le nouveau fichier par-dessus l'ancien, sans cliquer « Remove » avant. Dans Zotero 10.0.11, retirer une extension puis l'installer de nouveau dans la même fenêtre des extensions la fait disparaître au redémarrage suivant : le retrait reste en attente, et Zotero l'applique à la version qui vient d'être installée. Après un « Remove », cliquez « Undo » ou fermez la fenêtre des extensions avant d'installer.

## Utilisation

1. Dans la bibliothèque, sélectionnez un livre qui a un fichier ePub ou PDF. Le fichier lui-même convient aussi, ainsi que plusieurs documents à la fois.
2. Clic droit → « Extraire les mots rares ». L'entrée n'apparaît que si la sélection contient un ePub ou un PDF.
3. Une fenêtre de progression, en bas de l'écran, suit la lecture et l'analyse, puis annonce le nombre de mots retenus. Quand une seule note est créée, elle est sélectionnée.

L'analyse a pris une à deux secondes pour chacun des trois livres essayés, dont un PDF de 904 pages.

À savoir :

- **ePub ou PDF** : si un document a les deux, l'ePub est lu, car il donne des pages et des italiques plus sûres. Pour lire le PDF, sélectionnez le fichier PDF lui-même.
- **Où va la note** : sous le document. Un fichier sans document parent ne peut pas porter de note : elle est alors créée à côté de lui, dans les mêmes collections, et liée au fichier dans les « Connexes ».
- **Une note par extraction** : relancer l'extraction ajoute une note et ne touche pas aux précédentes.
- **Langue** : l'outil est fait pour des livres en français. Le menu et les notes sont en français, quelle que soit la langue de Zotero.

## La note

| Partie | Contenu |
|---|---|
| Titre | « Mots rares : » suivi du titre du document |
| Résumé | nombre de mots retenus par catégorie, seuil de rareté utilisé, nombre de mots lus, nombre de mots écartés ; puis le fichier analysé, la date et la version de l'extension |
| À savoir | les remarques sur le fichier, s'il y en a : pages d'un PDF sans texte, livre sans repères de page |
| Un tableau par catégorie | à gauche, le mot et sa définition ; à droite, sa phrase dans le livre et sa page |
| Écarté | les mots laissés de côté, rangés par motif : rien n'est supprimé en silence |
| Pied | les sources des définitions et des fréquences, avec leur licence |

Dans un tableau :

- **Le mot** renvoie à sa page du Wiktionnaire. Il est suivi des autres formes rencontrées et du nombre de passages (« sycophante (sycophantes) ×3 »). Les formes d'une même famille font une seule ligne.
- **La définition** est le premier sens que donne le Wiktionnaire, ou les deux premiers, précédés des mentions en italique (« vieilli », « rhétorique »). Un mot que le Wiktionnaire ignore porte « non trouvé ».
- **La phrase** est celle du premier passage, limitée à 200 caractères environ, avec le mot en gras.
- **La page** est celle de l'édition, comme l'ePub l'écrit (« p. 211, 249 », « p. xii »). Quand l'ePub n'a pas de repère de page à cet endroit, c'est le titre du chapitre, précédé de « chapitre » s'il n'est qu'un numéro (« chapitre 3 »).

Les tableaux n'ont que deux colonnes, larges. L'éditeur de notes de Zotero coupe en effet les mots n'importe où dans les cases d'un tableau : dans une colonne étroite réservée au mot ou à la page, il ne resterait que quelques lettres par ligne.

Un livre très riche en mots rares donne plusieurs notes, numérotées « (1/2) », « (2/2) » : la synchronisation de Zotero refuse les notes trop longues, et l'extension coupe à 180 000 caractères, entre deux lignes. *À rebours*, avec 430 mots retenus, en donne deux.

Aucune note ne dépasse cette longueur, même pour un fichier mal fait. Ce qu'un tel fichier donnerait de démesuré est abrégé, et l'abrègement se voit : un « mot » ou une phrase de plus de 600 caractères finissent par « … », la liste des pages d'un mot s'arrête à 5 000 caractères et compte les endroits qui restent, seules les vingt premières remarques sont reproduites et les suivantes sont comptées. Les mots écartés pour un même motif, quand ils sont très nombreux, se partagent en paragraphes de 30 000 caractères au plus : aucun n'est omis.

### Catégories

Un mot retenu va dans une seule catégorie.

| Catégorie | Sens |
|---|---|
| Érudit | mot connu, que le Wiktionnaire dit littéraire, vieilli, désuet, archaïque, didactique, soutenu ou poétique, ou qu'il range dans un domaine savant (rhétorique, philosophie, religion, histoire, arts, musique, architecture, langue et littérature) |
| Rare | mot connu, sans mention de ce type |
| Spécialisé ou récent | mot d'une science, d'une technique, d'un métier, d'un sport ou d'un jeu ; anglicisme ou néologisme |
| Inventé ou non attesté | mot absent des lexiques et du Wiktionnaire : souvent une création de l'auteur |
| Composé | mot à trait d'union absent des dictionnaires |

### Motifs d'écart

| Motif | Ce qui est montré avec le mot |
|---|---|
| Nom propre | |
| Nom propre probable (vu seulement en début de phrase) | |
| Mot étranger | |
| Coquille probable | la correction supposée : « lontemps → longtemps » |
| Dérivé transparent d'un mot courant | le mot de base, entre parenthèses |
| Graphie expressive ou onomatopée | |
| Fragment de mot (affixe cité seul) | |

Les règles de classement sont celles de l'outil Python ; son README les détaille.

## Le seuil de rareté

Chaque mot reçoit un score de fréquence sur l'échelle Zipf, de 0 (jamais vu) à 7 (très courant). C'est le plus grand de sa fréquence dans les livres (Lexique 3.83) et de sa fréquence dans la langue récente (wordfreq). Un mot est retenu si son score est inférieur au seuil, 2,5 par défaut.

Pour changer le seuil : Paramètres de Zotero → Avancées → Éditeur de configuration, puis la préférence `extensions.zotmots.seuil`.

- Un seuil plus bas (`2`) donne une liste plus courte, de mots plus rares.
- Un seuil plus haut (`3`) donne une liste plus longue.
- La valeur s'écrit avec un point ou une virgule. Hors de l'intervalle de 0 à 7, ou illisible, elle est ignorée et le seuil reste 2,5.

La note rappelle le seuil utilisé.

## Ce qui est lu dans le fichier

### ePub

- Les chapitres sont lus dans l'ordre du livre. Un fichier que cet ordre cite plusieurs fois n'est lu qu'une fois, et la note le signale.
- Une page qui n'est pas en UTF-8 est lue dans le codage qu'elle déclare ; si elle n'en déclare pas, en Windows-1252.
- Les pages annexes sont laissées de côté : couverture, page de titre, crédits, « Du même auteur », copyright, table.
- La page vient des repères de l'édition papier, quand l'ePub en contient. Elle est calculée à l'endroit exact du mot, même si le repère tombe au milieu d'un paragraphe.
- Les italiques sont lues dans la feuille de style. Elles aident à reconnaître une citation en langue étrangère.

### PDF

- Le texte est celui que rend le lecteur de PDF de Zotero, pour le fichier entier. L'extension ne se sert pas de l'index de recherche de Zotero, qui s'arrête par défaut à 100 pages ou 500 000 caractères.
- **La page est le rang de la page dans le fichier**, pas le numéro imprimé. La note le précise.
- Les en-têtes, pieds de page et numéros de page sont retirés.
- Zotero recolle sans trait d'union les mots coupés en fin de ligne (« demanda-t-elle » devient « demanda-telle »). L'extension rétablit le trait d'union quand le livre écrit la forme ailleurs, quand le mot composé est dans un dictionnaire, ou pour un verbe suivi d'un pronom.
- Les pages sans texte sont signalées dans la note. Si le PDF commence par plus de vingt pages sans texte, elles ne sont pas toutes comptées : la note prévient que les pages indiquées peuvent être décalées. Un PDF sans texte, par exemple un livre numérisé, ne donne pas de note : il doit d'abord passer par une reconnaissance de caractères (OCR). L'extension n'en lance jamais.

## Fidélité à l'outil Python

Les notes créées dans Zotero ont été comparées aux listes de l'outil Python sur trois livres.

| Livre | Format | Mots retenus | Comparaison |
|---|---|---|---|
| Un essai contemporain (livre témoin de l'outil) | ePub avec repères de page | 361 | identique : mots, catégories, pages, définitions, phrases |
| *À rebours*, Huysmans (Wikisource) | ePub sans repères de page | 430 | identique |
| *Madame Bovary*, Flaubert (Bibliothèque électronique du Québec) | PDF de 904 pages | 252 | les 248 mots de l'outil Python, aux mêmes pages, et 4 mots latins en plus |

Les 4 mots en plus du PDF sont des mots latins isolés (« cataria », « nepeta », « misericordia », « quod »). L'outil Python les écarte grâce à leurs italiques, que Zotero ne transmet pas.

## Limites

- **Zotero 10.0 et 11.0 seulement.** Le paquet déclare `strict_max_version` à `11.0.*`, d'après la dernière version réellement essayée (11.0) : une version suivante de Zotero, la 11.1 comprise, refusera l'extension tant qu'elle n'aura pas été essayée avec elle.
- **Essayé sous macOS seulement**, dans un Zotero sans fenêtre et sur des profils d'essai. Windows et Linux n'ont pas été essayés, ni la synchronisation des notes créées.
- **PDF** : sans italiques ni position des lignes, quelques mots étrangers isolés restent dans la liste, et l'ordre des colonnes est celui que rend Zotero. Un mot composé inconnu de tous les dictionnaires et coupé à son trait d'union reste collé. Une page blanche ne se distingue pas d'une page numérisée.
- **Fichiers démesurés ou mal faits** : un ePub de plus de 500 Mo n'est pas lu. Il est refusé aussi quand l'un de ses fichiers dépasse 50 Mo une fois décompressé, ou quand il en fait lire plus de 200 Mo en tout. Une analyse qui ne donne plus de nouvelles pendant plus de deux minutes est arrêtée. Dans chaque cas, la fenêtre de progression dit pourquoi, et les documents suivants sont traités.
- **Définitions** : ce sont les premiers sens du Wiktionnaire, pas toujours celui du livre.
- **« Rare »** mêle de vrais mots rares, des noms d'habitants et de langues (« ouzbek ») et des dérivés réguliers. La catégorie « Érudit » est sûre, pas complète.
- **Français seulement**, pour les livres comme pour l'interface.
- **Pas de mise à jour d'une note** : chaque extraction en crée une nouvelle.
- **Pas de surlignage** des mots dans le PDF ou l'ePub.

## Données embarquées

Le dossier `donnees/` contient des versions réduites de cinq ressources : Lexique 3.83, le dictionnaire Hunspell français de Grammalecte, simplemma, wordfreq et le Wiktionnaire français (extrait de kaikki.org). Chacune reste sous sa licence ; [LICENCES-DONNEES.md](LICENCES-DONNEES.md) les détaille, et ce fichier est dans le paquet.

Les notes recopient des définitions du Wiktionnaire (CC BY-SA 4.0). Chaque mot renvoie à sa page et le bas de la note cite la source : ces deux mentions sont à garder si une note est diffusée.

## Construire et tester

Le dossier `donnees/` (100 Mo) n'est pas dans Git. Le plus simple est de le reprendre du paquet publié :

```sh
unzip ZotMots-0.1.2.xpi 'donnees/*'                  # dans le dossier du dépôt
python3 scripts/build.py                             # écrit dist/ZotMots-0.1.2.xpi
```

`scripts/donnees.py` le fabrique à partir de l'outil Python « Mots rares », de ses lexiques et de sa base du Wiktionnaire. Cet outil n'est pas publié : le script est là pour montrer exactement comment les données sont réduites.

```sh
../MotsRares/.venv/bin/python scripts/donnees.py     # fabrique donnees/
```

Les tests :

```sh
node --test tests/*.test.cjs                         # les tests du moteur, sans Zotero
python3 tests/runtime/run.py                         # 102 contrôles dans Zotero, en français
python3 tests/runtime/run.py --locale en-US          # les mêmes, Zotero en anglais
python3 tests/runtime/run.py --livres DOSSIER        # avec vos propres livres, en plus
```

- Les tests du moteur tournent sous Node. Ils couvrent aussi le fil de travail et `zotmots.js`, devant un faux Zotero, et les fichiers mal faits ou hostiles, tous inventés et fabriqués en mémoire. Ceux qui ont besoin de `donnees/` sont sautés quand ce dossier manque.
- Une partie des tests du moteur compare l'extension à l'outil Python, question par question. Les enregistrements de l'outil se font avec `tests/exporter_parite.py`, dans `.parite/`. Ce dossier reste hors de Git, car il contient le texte des livres ; sans lui, ces tests sont sautés.
- `tests/runtime/run.py` construit le paquet, lance un Zotero sans fenêtre sur un profil jetable, coupé du réseau, y installe l'extension et joue les contrôles de `tests/runtime/checks/`. Il ne touche ni à votre profil ni à votre bibliothèque. Les livres d'essai sont inventés et fabriqués par `tests/runtime/essais.py`.
- Les contrôles passent dans Zotero 10.0.11 et dans Zotero 11.0, en français et en anglais ; `--zotero PROGRAMME` désigne un autre Zotero que celui qui est installé.
- `python3 tests/runtime/run.py --captures docs/images` refait l'image de ce README.

## Licence

Le code est sous licence [AGPL-3.0-or-later](LICENSE). Les données embarquées restent sous la licence de leur source : voir [LICENCES-DONNEES.md](LICENCES-DONNEES.md).
