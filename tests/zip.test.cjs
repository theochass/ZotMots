/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture des archives zip et décompression, comparées à la bibliothèque zlib de Node ; puis les archives
 * fautives ou hostiles : tailles mensongères, fichiers qui enflent, données qui manquent, noms mal codés. */
const test = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const { Archive, ErreurZip, decompresser, LIMITE_PAR_FICHIER, LIMITE_TOTALE } = require("../moteur/zip.js");
const { fabriquerZip } = require("./aides.cjs");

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

test("archive : la taille annoncée ne décide pas de la mémoire réservée", () => {
  let contenu = Buffer.from("Un chapitre. ".repeat(100));
  // Un gigaoctet, puis le maximum que le format sait écrire, annoncés pour 1 300 octets.
  for (let annoncee of [0x40000000, 0xffffffff]) {
    let archive = new Archive(fabriquerZip([["a.txt", contenu, true, { tailleAnnoncee: annoncee }]]));
    let lu = archive.lire("a.txt");
    assert.ok(Buffer.from(lu).equals(contenu));
    assert.ok(lu.buffer.byteLength < 1 << 20, `${lu.buffer.byteLength} octets réservés pour ${contenu.length}`);
  }
  // Une taille annoncée trop petite ne coupe rien.
  let archive = new Archive(fabriquerZip([["a.txt", contenu, true, { tailleAnnoncee: 3 }]]));
  assert.ok(Buffer.from(archive.lire("a.txt")).equals(contenu));
});

test("archive : un fichier qui enfle au-delà de la limite est refusé", () => {
  assert.strictEqual(LIMITE_PAR_FICHIER, 50 * 1024 * 1024);
  // Des zéros : plus de 50 Mo tiennent en 50 Ko une fois compressés.
  let bombe = fabriquerZip([["OEBPS/a.xhtml", Buffer.alloc(LIMITE_PAR_FICHIER + 1), true, { tailleAnnoncee: 1000 }]]);
  assert.throws(() => new Archive(bombe).lire("OEBPS/a.xhtml"),
    erreur => erreur instanceof ErreurZip && erreur.message === "fichier trop volumineux dans l'archive (plus de 50 Mo une fois décompressé) : OEBPS/a.xhtml");
  // La limite vaut aussi pour un fichier stocké sans compression, et se règle à l'ouverture de l'archive.
  let archive = new Archive(fabriquerZip([["a.txt", Buffer.alloc(1001, 97), false], ["b.txt", Buffer.alloc(1000, 98), false],
    ["c.txt", Buffer.alloc(1001, 99), true]]), { parFichier: 1000, total: 100000 });
  assert.throws(() => archive.lire("a.txt"), erreur => erreur instanceof ErreurZip && erreur.message.startsWith("fichier trop volumineux dans l'archive"));
  assert.throws(() => archive.lire("c.txt"), erreur => erreur instanceof ErreurZip && erreur.message.startsWith("fichier trop volumineux dans l'archive"));
  assert.strictEqual(archive.lire("b.txt").length, 1000);
});

test("archive : la somme de ce qui est lu est bornée, lectures répétées comprises", () => {
  assert.strictEqual(LIMITE_TOTALE, 200 * 1024 * 1024);
  let archive = new Archive(fabriquerZip([["a.txt", Buffer.alloc(1000, 97), true], ["b.txt", Buffer.alloc(1000, 98), false]]),
    { parFichier: 1000, total: 2500 });
  assert.strictEqual(archive.lire("a.txt").length, 1000);
  assert.strictEqual(archive.lire("b.txt").length, 1000);
  for (let nom of ["a.txt", "b.txt"]) {
    assert.throws(() => archive.lire(nom), erreur => erreur instanceof ErreurZip && erreur.message.startsWith("archive trop volumineuse : plus de "));
  }
});

test("archive : des données annoncées et absentes sont refusées, non rendues écourtées", () => {
  let contenu = Buffer.from("Un chapitre. ".repeat(100));
  // Le répertoire annonce un million d'octets ; l'archive finit bien avant.
  let archive = new Archive(fabriquerZip([["a.txt", contenu, false, { tailleCompresseeAnnoncee: 1000000, tailleAnnoncee: 1000000 }]]));
  assert.throws(() => archive.lire("a.txt"), erreur => erreur instanceof ErreurZip && erreur.message === "fichier tronqué dans l'archive : a.txt");
  archive = new Archive(fabriquerZip([["a.txt", contenu, true, { tailleCompresseeAnnoncee: 1000000 }]]));
  assert.throws(() => archive.lire("a.txt"), erreur => erreur instanceof ErreurZip && erreur.message === "fichier tronqué dans l'archive : a.txt");
});

test("archive : noms en UTF-8 annoncé ou non, sinon dans le codage d'origine du format zip", () => {
  let contenu = Buffer.from("texte");
  // « été » : en UTF-8 sans que l'archive le dise, puis dans le codage CP437, où « é » est l'octet 0x82.
  let archive = new Archive(fabriquerZip([
    ["annoncé.txt", contenu, false],
    ["OEBPS/été.xhtml", contenu, false, { drapeaux: 0 }],
    ["OEBPS/hiver.xhtml", contenu, false, { drapeaux: 0, nom: [0x4f, 0x45, 0x42, 0x50, 0x53, 0x2f, 0x82, 0x74, 0x82, 0x20, 0x85, 0x20, 0x4e, 0x6f, 0x89, 0x6c, 0x2e, 0x78] }],
  ]));
  assert.deepStrictEqual(archive.noms(), ["annoncé.txt", "OEBPS/été.xhtml", "OEBPS/été à Noël.x"]);
  // Les 128 caractères du haut de la table, tels que les lit le module zipfile de Python.
  let haut = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";
  assert.strictEqual(haut.length, 128);
  // Par moitiés : la table entière, d'un seul tenant, n'est pas de l'UTF-8 valide, mais chaque nom est lu à part.
  archive = new Archive(fabriquerZip([
    ["a", contenu, false, { drapeaux: 0, nom: Array.from({ length: 64 }, (_, rang) => 128 + rang) }],
    ["b", contenu, false, { drapeaux: 0, nom: Array.from({ length: 64 }, (_, rang) => 192 + rang) }],
  ]));
  assert.deepStrictEqual(archive.noms(), [haut.slice(0, 64), haut.slice(64)]);
});
