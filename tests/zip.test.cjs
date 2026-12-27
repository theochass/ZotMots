/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture des archives zip et décompression, comparées à la bibliothèque zlib de Node. */
const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const { Archive, ErreurZip, decompresser } = require("../moteur/zip.js");

// Suite pseudo-aléatoire reproductible.
function hasard(graine) {
  let etat = graine >>> 0;
  return () => {
    etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0;
    return etat / 4294967296;
  };
}

function donneesDEssai() {
  let tirer = hasard(7);
  let phrase = "Les sanglots longs des violons de l’automne blessent mon cœur d’une langueur monotone. ";
  let aleatoire = Buffer.from(Array.from({ length: 70000 }, () => Math.floor(tirer() * 256)));
  let peuDeSymboles = Buffer.from(Array.from({ length: 50000 }, () => 97 + Math.floor(tirer() * 3)));
  return {
    vide: Buffer.alloc(0),
    "un octet": Buffer.from("a"),
    texte: Buffer.from(phrase.repeat(40)),
    "long texte": Buffer.from(Array.from({ length: 3000 }, (_, rang) => phrase.slice(rang % 17) + rang).join("\n")),
    "octets répétés": Buffer.alloc(100000, 120),
    aleatoire,
    "peu de symboles": peuDeSymboles,
  };
}

test("décompression : mêmes octets que zlib, à tous les niveaux", () => {
  for (let [nom, donnees] of Object.entries(donneesDEssai())) {
    for (let options of [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: zlib.constants.Z_FIXED },
      { strategy: zlib.constants.Z_HUFFMAN_ONLY }, { level: 9, memLevel: 1 }]) {
      let compresse = zlib.deflateRawSync(donnees, options);
      for (let taille of [donnees.length, 0]) {
        let rendu = decompresser(new Uint8Array(compresse), taille);
        assert.ok(Buffer.from(rendu).equals(donnees), `${nom}, ${JSON.stringify(options)}, taille annoncée ${taille}`);
      }
    }
  }
});

test("décompression : des données abîmées sont refusées, sans boucle infinie", () => {
  let compresse = new Uint8Array(zlib.deflateRawSync(donneesDEssai().texte));
  assert.throws(() => decompresser(compresse.subarray(0, compresse.length - 5)), ErreurZip);
  assert.throws(() => decompresser(new Uint8Array([0x07])), ErreurZip);
});

// Fabrique une archive zip : chaque fichier est [nom, contenu, compressé ?].
function fabriquerZip(fichiers) {
  let morceaux = [], repertoire = [], position = 0;
  for (let [nom, contenu, compresse] of fichiers) {
    let octetsDuNom = Buffer.from(nom, "utf8");
    let donnees = compresse ? zlib.deflateRawSync(contenu) : contenu;
    let entete = Buffer.alloc(30);
    entete.writeUInt32LE(0x04034b50, 0);
    entete.writeUInt16LE(20, 4);
    entete.writeUInt16LE(0x0800, 6);
    entete.writeUInt16LE(compresse ? 8 : 0, 8);
    entete.writeUInt32LE(donnees.length, 18);
    entete.writeUInt32LE(contenu.length, 22);
    entete.writeUInt16LE(octetsDuNom.length, 26);
    // Un champ supplémentaire de 4 octets, pour vérifier qu'il est sauté.
    entete.writeUInt16LE(4, 28);
    morceaux.push(entete, octetsDuNom, Buffer.alloc(4), donnees);
    let central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(compresse ? 8 : 0, 10);
    central.writeUInt32LE(donnees.length, 20);
    central.writeUInt32LE(contenu.length, 24);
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

test("archive : fichiers compressés ou non, noms accentués, dossiers ignorés", () => {
  let texte = Buffer.from("Un chapitre. ".repeat(500));
  let archive = new Archive(fabriquerZip([
    ["mimetype", Buffer.from("application/epub+zip"), false],
    ["OEBPS/", Buffer.alloc(0), false],
    ["OEBPS/chapitre été.xhtml", texte, true],
    ["OEBPS/vide.css", Buffer.alloc(0), true],
  ]));
  assert.deepStrictEqual(archive.noms(), ["mimetype", "OEBPS/chapitre été.xhtml", "OEBPS/vide.css"]);
  assert.strictEqual(Buffer.from(archive.lire("mimetype")).toString(), "application/epub+zip");
  assert.ok(Buffer.from(archive.lire("OEBPS/chapitre été.xhtml")).equals(texte));
  assert.strictEqual(archive.lire("OEBPS/vide.css").length, 0);
  assert.strictEqual(archive.lire("absent.txt"), null);
});

test("archive : un fichier qui n'est pas un zip est refusé", () => {
  assert.throws(() => new Archive(new Uint8Array(Buffer.from("%PDF-1.7 ceci n'est pas une archive"))), ErreurZip);
  assert.throws(() => new Archive(new Uint8Array(0)), ErreurZip);
});

module.exports = { fabriquerZip };
