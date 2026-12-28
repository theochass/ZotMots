/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Ce qui sert à plusieurs fichiers de tests : charger les données et les enregistrements de l'outil Python,
 * fabriquer en mémoire une archive ou un livre inventé, exécuter un calcul avec un délai.
 *
 * Les tests du moteur tournent sous Node (node --test tests/*.test.cjs), sans Zotero : ils chargent
 * les fichiers de moteur/ avec require. Ceux qui ont besoin des lexiques ou des enregistrements
 * se sautent d'eux-mêmes quand ces fichiers manquent. */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawnSync } = require("node:child_process");

// Le dossier du dépôt, celui des lexiques de l'extension, et celui des enregistrements de l'outil
// Python, qui reste hors de Git parce qu'il contient le texte de livres.
const RACINE = path.resolve(__dirname, "..");
const DONNEES = path.join(RACINE, "donnees");
const PARITE = path.join(RACINE, ".parite");

// Les octets d'un fichier de donnees/, ou null s'il n'existe pas.
function octets(nom) {
  let fichier = path.join(DONNEES, nom);
  return fs.existsSync(fichier) ? new Uint8Array(fs.readFileSync(fichier)) : null;
}

// Les données de l'extension, ou null si elles n'ont pas été fabriquées (scripts/donnees.py) :
// { lexique (texte), hunspell, lemmes, langues, fiches, bases (octets), entites (objet) }.
// Elles sont lues une seule fois par fichier de tests.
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

// Les noms des livres dont l'outil Python a enregistré le résultat ; aucun si le dossier manque.
function livres() {
  if (!fs.existsSync(PARITE)) return [];
  return fs.readdirSync(PARITE).filter(nom => nom.endsWith(".resultat.json")).map(nom => nom.slice(0, -".resultat.json".length));
}

/* Fabrique une archive zip en mémoire. Chaque fichier est [nom, contenu, compressé ?, particularités].
 * Le contenu est un texte ou des octets. Les particularités servent aux archives fautives :
 * « tailleAnnoncee » (la taille écrite au répertoire), « drapeaux » (0x0800, par défaut, dit que le
 * nom est en UTF-8), « nom » (les octets du nom, quand ils ne sont pas de l'UTF-8),
 * « tailleCompresseeAnnoncee » (la taille des données écrite au répertoire, quand elle est fausse). */
function fabriquerZip(fichiers) {
  let morceaux = [], repertoire = [], position = 0;
  for (let [nom, contenu, compresse, particularites = {}] of fichiers) {
    if (typeof contenu === "string") contenu = Buffer.from(contenu, "utf8");
    let octetsDuNom = particularites.nom ? Buffer.from(particularites.nom) : Buffer.from(nom, "utf8");
    let donnees = compresse ? zlib.deflateRawSync(contenu) : contenu;
    let drapeaux = particularites.drapeaux ?? 0x0800;
    let taille = particularites.tailleAnnoncee ?? contenu.length;
    let entete = Buffer.alloc(30);
    entete.writeUInt32LE(0x04034b50, 0);
    entete.writeUInt16LE(20, 4);
    entete.writeUInt16LE(drapeaux, 6);
    entete.writeUInt16LE(compresse ? 8 : 0, 8);
    let tailleCompressee = particularites.tailleCompresseeAnnoncee ?? donnees.length;
    entete.writeUInt32LE(tailleCompressee, 18);
    entete.writeUInt32LE(taille, 22);
    entete.writeUInt16LE(octetsDuNom.length, 26);
    // Un champ supplémentaire de 4 octets, pour vérifier qu'il est sauté.
    entete.writeUInt16LE(4, 28);
    morceaux.push(entete, octetsDuNom, Buffer.alloc(4), donnees);
    let central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(drapeaux, 8);
    central.writeUInt16LE(compresse ? 8 : 0, 10);
    central.writeUInt32LE(tailleCompressee, 20);
    central.writeUInt32LE(taille, 24);
    central.writeUInt16LE(octetsDuNom.length, 28);
    central.writeUInt32LE(position, 42);
    repertoire.push(central, octetsDuNom);
    position += 30 + octetsDuNom.length + 4 + donnees.length;
  }
  let tailleDuRepertoire = repertoire.reduce((somme, morceau) => somme + morceau.length, 0);
  let fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(fichiers.length, 8);
  fin.writeUInt16LE(fichiers.length, 10);
  fin.writeUInt32LE(tailleDuRepertoire, 12);
  fin.writeUInt32LE(position, 16);
  return new Uint8Array(Buffer.concat([...morceaux, ...repertoire, fin]));
}

// Une page XHTML d'un livre inventé, autour de ce corps.
function page(corps) {
  return `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page</title></head><body>${corps}</body></html>`;
}

/* Fabrique un ePub inventé, en mémoire. « pages » : [nom du fichier, contenu] dans l'ordre de lecture.
 * « options » : { titre, css (le texte d'une feuille de style), spine (les identifiants « p0 », « p1 »…
 * de l'ordre de lecture, quand il n'est pas celui des pages), manifeste (du XML ajouté au manifeste),
 * opf (le fichier OPF entier), autres (des fichiers de plus, comme pour fabriquerZip), particularites
 * (celles du fichier de chaque page, par son nom) }. */
function fabriquerEpub(pages, options = {}) {
  let conteneur = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
    + '<rootfiles><rootfile full-path="OEBPS/livre.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
  let items = pages.map(([nom], rang) => `<item id="p${rang}" href="${nom}" media-type="application/xhtml+xml"/>`).join("");
  let spine = (options.spine || pages.map((_, rang) => `p${rang}`)).map(identifiant => `<itemref idref="${identifiant}"/>`).join("");
  let opf = options.opf || '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0">'
    + `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${options.titre || "Le Livre inventé"}</dc:title>`
    + `<dc:creator>Personne</dc:creator></metadata><manifest>${items}`
    + `${options.css === undefined ? "" : '<item id="css" href="style.css" media-type="text/css"/>'}${options.manifeste || ""}</manifest>`
    + `<spine>${spine}</spine></package>`;
  let fichiers = [["mimetype", "application/epub+zip", false], ["META-INF/container.xml", conteneur, true], ["OEBPS/livre.opf", opf, true]];
  if (options.css !== undefined) fichiers.push(["OEBPS/style.css", options.css, true]);
  for (let [nom, contenu] of pages) fichiers.push(["OEBPS/" + nom, contenu, true, (options.particularites || {})[nom]]);
  return fabriquerZip([...fichiers, ...(options.autres || [])]);
}

/* Exécute du code dans un autre processus Node, avec un délai, et rend ce qu'il a rendu (passé en
 * JSON). C'est ainsi que sont essayées les entrées hostiles : un calcul qui ne finit pas, ou qui épuise
 * la mémoire, fait échouer le test au bout du délai au lieu de bloquer toute la suite.
 * Le code dispose de « aides » (ce fichier) et de « moteur(nom) », qui charge un fichier du moteur. */
function ailleurs(code, delai = 15000) {
  let script = `const aides = require(${JSON.stringify(__filename)});
    const moteur = nom => require(${JSON.stringify(path.join(RACINE, "moteur") + path.sep)} + nom);
    const rendu = (() => { ${code} })();
    process.stdout.write(JSON.stringify(rendu === undefined ? null : rendu));`;
  let processus = spawnSync(process.execPath, ["--max-old-space-size=1024", "-e", script], { timeout: delai, encoding: "utf8", maxBuffer: 1 << 28 });
  if (processus.error) throw new Error(`le calcul n'a pas fini en ${delai / 1000} secondes`);
  if (processus.status !== 0) {
    let lignes = (processus.stderr || "").split("\n").filter(ligne => /Error|error|FATAL|heap/.test(ligne));
    throw new Error(`le calcul a échoué : ${lignes[0] || "code de sortie " + processus.status}`);
  }
  return JSON.parse(processus.stdout);
}

module.exports = { RACINE, DONNEES, PARITE, lireDonnees, enregistrement, livres, fabriquerZip, fabriquerEpub, page, ailleurs };
