/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture d'ePub fautifs ou hostiles, tous inventés et fabriqués en mémoire : livre qui enfle ou
 * qui se répète, pages mal codées, balises sans fin, suites interminables d'un même signe. Chacun doit
 * être lu en un temps proportionnel à sa taille, ou refusé par une phrase qui dit pourquoi. */
const test = require("node:test");
const assert = require("node:assert");
const { extraireEpub, reglesItalique, simplifier, numeroFinal } = require("../moteur/epub.js");
const Outils = require("../moteur/outils.js");
const { ErreurZip } = require("../moteur/zip.js");
const { lireDonnees, fabriquerEpub, page, ailleurs } = require("./aides.cjs");

// La lecture d'un ePub demande la table des entités, qui fait partie des données de l'extension : sans elles, ces tests se sautent.
const donnees = lireDonnees();
const options = { skip: !donnees ? "données absentes (scripts/donnees.py)" : false };
const entites = donnees && donnees.entites;
const textes = document => document.blocs.map(bloc => bloc.texte);

test("ePub : un fichier cité plusieurs fois dans l'ordre de lecture n'est lu qu'une fois", options, () => {
  let livre = fabriquerEpub([["a.xhtml", page("<p>Premier chapitre.</p>")], ["b.xhtml", page("<p>Second chapitre.</p>")]],
    { spine: ["p0", "p1", "p0", "p0", "p1", "double"], manifeste: '<item id="double" href="a.xhtml" media-type="application/xhtml+xml"/>' });
  let document = extraireEpub(livre, entites);
  assert.deepStrictEqual(textes(document), ["Premier chapitre.", "Second chapitre."]);
  assert.ok(document.avertissements.includes("L'ordre de lecture du livre cite plusieurs fois un même fichier : il n'est lu qu'une fois."));
  // Un livre bien fait ne reçoit pas cet avertissement.
  document = extraireEpub(fabriquerEpub([["a.xhtml", page("<p>Premier chapitre.</p>")]]), entites);
  assert.deepStrictEqual(document.avertissements, ["Ce livre n'a pas de repères de page : le chapitre est indiqué à la place de la page."]);
});

test("ePub : un livre qui fait relire sans fin le même fichier est refusé", options, () => {
  // Trente feuilles de style déclarées, qui sont toutes le même fichier de 8 Mo : 240 Mo à lire.
  let feuilles = Array.from({ length: 30 }, (_, rang) => `<item id="css${rang}" href="style.css" media-type="text/css"/>`).join("");
  let livre = fabriquerEpub([["a.xhtml", page("<p>Un chapitre.</p>")]], {
    manifeste: feuilles, autres: [["OEBPS/style.css", "/*" + " ".repeat(8 * 1024 * 1024) + "*/", false]],
  });
  assert.throws(() => extraireEpub(livre, entites),
    erreur => erreur instanceof ErreurZip && erreur.message === "archive trop volumineuse : plus de 200 Mo à lire une fois décompressée");
});

test("ePub : une page qui enfle démesurément est refusée, avec le nom du fichier", options, () => {
  let livre = fabriquerEpub([["a.xhtml", page("<p>Un chapitre.</p>")], ["b.xhtml", page("<p>" + " ".repeat(50 * 1024 * 1024) + "</p>")]]);
  assert.ok(livre.length < 200000, "50 Mo d'espaces tiennent en quelques dizaines de kilo-octets");
  assert.throws(() => extraireEpub(livre, entites),
    erreur => erreur instanceof ErreurZip && erreur.message === "fichier trop volumineux dans l'archive (plus de 50 Mo une fois décompressé) : OEBPS/b.xhtml");
});

test("ePub : des pages et des tables hostiles sont lues en un temps proportionnel à leur taille", { ...options, timeout: 90000 }, () => {
  // Chaque motif fait un million de caractères. Avant correction, la plupart demandaient des minutes
  // ou des heures : le temps de lecture croissait comme le carré de la longueur.
  let temps = ailleurs(`
    const { fabriquerEpub, page, lireDonnees } = aides;
    const { extraireEpub, reglesItalique } = moteur("epub.js");
    const entites = lireDonnees().entites;
    const n = 1000000;
    const pages = {
      "espaces insécables": "<p>mot" + "\\u00a0".repeat(n) + "fin</p>",
      "entités d'espace": "<p>mot" + "&nbsp;".repeat(n / 6) + "fin</p>",
      "points de conduite": "<p>Titre" + ".".repeat(n) + "12</p>",
      "tirets": "<p>a" + "-".repeat(n) + "b</p>",
      "points de suspension": "<p>a" + "…".repeat(n / 3) + "b</p>",
      "espaces et retours": "<p>mot" + " \\u00a0".repeat(n / 2) + "<br/>fin. Mot</p>",
      "retours et espaces insécables": "<p>mot" + "\\u00a0<br/>".repeat(n / 6) + "fin. Mot</p>",
      "retours à la ligne": "<p>a" + "<br/>".repeat(n / 5) + "b</p>",
      "balises jamais fermées": "<b>".repeat(n / 3) + "x",
      "fermetures orphelines": "<b>".repeat(n / 7) + "</i>".repeat(n / 7),
      "blocs emboîtés": "<div>".repeat(n / 5) + "x",
      "repère de page à rallonge": '<p>a<span epub:type="pagebreak" title="1' + "\\u00a0".repeat(n) + '2"/>b</p>',
      "identifiant de page à rallonge": '<p>a<span epub:type="pagebreak" id="p' + "1".repeat(n) + 'x"/>b</p>',
      "liens": "<p>" + '<a href="b.xhtml#n">a</a> '.repeat(n / 26) + "</p>",
    };
    let temps = {};
    for (let [nom, corps] of Object.entries(pages)) {
      let livre = fabriquerEpub([["a.xhtml", page(corps)]]);
      let debut = Date.now();
      let document = extraireEpub(livre, entites);
      temps[nom] = [Date.now() - debut, document.blocs.length];
    }
    const structures = {
      "titre à rallonge": { titre: "a" + "\\u00a0".repeat(n) + "b" },
      "commentaires de style jamais fermés": { css: "/* ".repeat(n / 3) },
      "règle de style jamais fermée": { css: "i { font-style: italic }" + "a".repeat(n) + "{" + "b".repeat(n) },
      "accolades ouvertes": { css: "a{".repeat(n / 2) },
      "chemin à rallonge": { manifeste: '<item id="x" href="a' + "/".repeat(n) + 'b/c.css" media-type="text/css"/>' },
    };
    for (let [nom, options] of Object.entries(structures)) {
      let livre = fabriquerEpub([["a.xhtml", page("<p>Un chapitre.</p>")]], options);
      let debut = Date.now();
      let document = extraireEpub(livre, entites);
      temps[nom] = [Date.now() - debut, document.blocs.length];
    }
    return temps;`, 60000);
  for (let [nom, [duree]] of Object.entries(temps)) assert.ok(duree < 5000, `${nom} : ${duree} ms`);
  assert.strictEqual(temps["espaces insécables"][1], 1);
});

test("ePub : un fichier de centaines de milliers de paragraphes est lu en entier", options, () => {
  // Les paragraphes d'un fichier étaient versés dans le livre par un seul appel, qui en recevait un
  // par argument : au-delà de cent mille et quelques, l'appel débordait la pile.
  let document = extraireEpub(fabriquerEpub([["a.xhtml", page('<p>Un mot<a href="#n">1</a>.</p>'.repeat(300000))]]), entites);
  assert.strictEqual(document.blocs.length, 300000);
  assert.strictEqual(document.blocs[299999].texte, "Un mot1.");
});

// Suite pseudo-aléatoire reproductible, et un texte fait de morceaux tirés au hasard dans une liste.
function hasard(graine) {
  let etat = graine >>> 0;
  return () => {
    etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0;
    return etat / 4294967296;
  };
}
function texteAuHasard(tirer, morceaux, longueurMaximale) {
  let texte = "";
  for (let reste = Math.floor(tirer() * (longueurMaximale + 1)); reste > 0; reste--) texte += morceaux[Math.floor(tirer() * morceaux.length)];
  return texte;
}

test("ePub : les lectures faites à la main rendent ce que rendaient les expressions régulières", () => {
  let tirer = hasard(1228);
  // Outils.rogner et Outils.rognerLaFin : les espaces de Python, aux deux bouts ou à la fin.
  let BORDS = new RegExp(`^[${Outils.ESPACE}]+|[${Outils.ESPACE}]+$`, "g"), FIN = new RegExp(`[${Outils.ESPACE}]+$`);
  for (let code = 0; code < 65536; code++) {
    let texte = String.fromCharCode(code) + "a" + String.fromCharCode(code);
    assert.strictEqual(Outils.rogner(texte), texte.replace(BORDS, ""), `caractère ${code}`);
  }
  let espaces = [" ", "\u00a0", "\n", "\t", "\u2009", "\u202f", "\u3000", "\u0085", "\u001c", "a", "é", ".", "\u200b", "\ufeff"];
  for (let essai = 0; essai < 20000; essai++) {
    let texte = texteAuHasard(tirer, espaces, 8);
    assert.strictEqual(Outils.rogner(texte), texte.replace(BORDS, ""));
    assert.strictEqual(Outils.rognerLaFin(texte), texte.replace(FIN, ""));
  }

  // simplifier : la fin de l'ancienne fonction ôtait les bords par une expression régulière.
  let ancienSimplifier = texte => {
    texte = texte.replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae");
    texte = texte.toLowerCase().replace(/’/g, "'").normalize("NFKD");
    texte = texte.replace(/(?!\u0327)\p{Mn}/gu, "").replace(/c\u0327/g, "c");
    return texte.replace(/[\u00a0\u202f]/g, " ").replace(/[ \t\r\n\f]+/g, " ").replace(/^[ .:–—-]+|[ .:–—-]+$/g, "");
  };
  let signes = [" ", ".", ":", "–", "—", "-", "…", "\u00a0", "\n", "É", "ç", "Œ", "a", "’", "1", "\u202f", "\t"];
  for (let essai = 0; essai < 20000; essai++) {
    let texte = texteAuHasard(tirer, signes, 10);
    assert.strictEqual(simplifier(texte), ancienSimplifier(texte), JSON.stringify(texte));
  }

  // numeroFinal : le numéro qui termine un identifiant.
  let NUMERO_FINAL = /(\p{Nd}+|[ivxlcdm]+)\n?$/iu;
  let chiffres = ["1", "2", "0", "i", "v", "X", "L", "c", "D", "m", "a", "p", "-", "_", "\n", "٣", "𝟗", "ı", "K", "é", " "];
  for (let essai = 0; essai < 40000; essai++) {
    let texte = texteAuHasard(tirer, chiffres, 7);
    let trouve = NUMERO_FINAL.exec(texte);
    assert.strictEqual(numeroFinal(texte), trouve ? trouve[1] : null, JSON.stringify(texte));
  }

  // reglesItalique : l'ancienne fonction cherchait commentaires et règles par deux expressions régulières.
  let E = Outils.ESPACE;
  let STYLE_ITALIQUE = new RegExp(`font-style[${E}]*:[${E}]*(italic|oblique|normal)`, "i");
  let POLICE_ITALIQUE = new RegExp(`(^|;)[${E}]*font[${E}]*:[^;]*\\b(italic|oblique)\\b`, "i");
  let mots = texte => texte.split(new RegExp(`[${E}]+`)).filter(Boolean);
  let anciennesRegles = css => {
    let classes = new Set(), balises = new Set(), classesRomaines = new Set();
    css = css.replace(/\/\*[^]*?\*\//g, "");
    for (let [, selecteurs, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      let style = STYLE_ITALIQUE.exec(declarations);
      let italique;
      if (style) italique = style[1].toLowerCase() !== "normal";
      else if (POLICE_ITALIQUE.test(declarations)) italique = true;
      else continue;
      for (let selecteur of selecteurs.split(",")) {
        let parties = mots(selecteur);
        if (!parties.length) continue;
        let dernier = parties[parties.length - 1].replace(/::?[\p{L}\p{N}_-]+(\([^)]*\))?/gu, "");
        let classesDuSelecteur = [...dernier.matchAll(/\.([\p{L}\p{N}_-]+)/gu)].map(trouve => trouve[1]);
        let balise = /^[a-zA-Z][\p{L}\p{N}_-]*/u.exec(dernier);
        if (classesDuSelecteur.length) {
          for (let classe of classesDuSelecteur) (italique ? classes : classesRomaines).add(classe);
        }
        else if (balise && italique) balises.add(balise[0].toLowerCase());
      }
    }
    return [classes, balises, classesRomaines];
  };
  let lisible = regles => JSON.stringify(regles.map(ensemble => [...ensemble]));
  let style = ["{", "}", "{", "}", "/*", "*/", " ", ",", ";", "\n", "font-style:italic", "font-style: normal", "font: italic 1em x", ".cit", ".rom",
    "p", "em", "div ", ":hover", "::before", ":not(", ":nth-child(2)", ")", "(", "@media x", "color:red", "a", "/", "*"];
  for (let essai = 0; essai < 40000; essai++) {
    let css = texteAuHasard(tirer, style, 16);
    assert.strictEqual(lisible(reglesItalique(css)), lisible(anciennesRegles(css)), JSON.stringify(css));
  }
  // Une feuille ordinaire, pour finir.
  let feuille = "/* titres */ h1, h2 { font-weight: bold }\n.cit, p.vers em:first-child { font-style: italic; }\n"
    + "@media screen { blockquote { font: italic 1em serif } .rom { font-style: normal } }\ncite { font-style : oblique }";
  assert.strictEqual(lisible(reglesItalique(feuille)), '[["cit"],["em","blockquote","cite"],["rom"]]');
});

test("ePub : une page est lue dans le codage qu'elle déclare, et sinon en UTF-8 ou en Windows-1252 selon ses octets", options, () => {
  const phrase = "Le général a regardé son cœur, l’été dernier, à Noël.";
  // Les codages à un octet par caractère, écrits à la main : Node ne sait que les lire.
  const octetsDe = (texte, table) => Buffer.from([...texte].map(caractere => table[caractere] ?? caractere.charCodeAt(0)));
  const windows1252 = { "œ": 0x9c, "’": 0x92 }, iso885915 = { "œ": 0xbd, "’": 0x27 };
  const utf16 = (texte, gros) => {
    let octets = Buffer.from(texte, "utf16le");
    return gros ? octets.swap16() : octets;
  };
  const lu = contenu => textes(extraireEpub(fabriquerEpub([["a.xhtml", contenu]]), entites));
  const enPage = (corps, entete = "") => `${entete}<html><head><title>Page</title></head><body><p>${corps}</p></body></html>`;
  // Une page de longueur paire, une de longueur impaire : l'ancienne lecture prenait la première pour de l'UTF-16.
  for (let fin of ["", " "]) {
    // Codage déclaré par la déclaration XML : « iso-8859-1 » se lit, comme dans un navigateur, en Windows-1252.
    assert.deepStrictEqual(lu(octetsDe(enPage(phrase + fin, '<?xml version="1.0" encoding="iso-8859-1"?>'), windows1252)), [phrase]);
    // Codage déclaré par une balise <meta>, sous ses deux écritures.
    assert.deepStrictEqual(lu(octetsDe(`<html><head><meta charset="ISO-8859-15"/><title>Page</title></head><body><p>${phrase}${fin}</p></body></html>`, iso885915)),
      [phrase.replace("’", "'")]);
    assert.deepStrictEqual(lu(octetsDe(`<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-15"/></head><body><p>${phrase}${fin}</p></body></html>`, iso885915)),
      [phrase.replace("’", "'")]);
    // Rien de déclaré, ou un codage inconnu : Windows-1252, celui des anciens fichiers français.
    assert.deepStrictEqual(lu(octetsDe(enPage(phrase + fin), windows1252)), [phrase]);
    assert.deepStrictEqual(lu(octetsDe(enPage(phrase + fin, '<?xml version="1.0" encoding="x-inconnu"?>'), windows1252)), [phrase]);
    // Une page en UTF-8 où un octet s'est perdu reste lisible : seul le caractère abîmé est remplacé.
    let abimee = Buffer.from(enPage(phrase + " Une ligne abîmée : é." + fin, '<?xml version="1.0" encoding="UTF-8"?>'), "utf8");
    abimee = Buffer.concat([abimee.subarray(0, abimee.lastIndexOf(0xc3) + 1), abimee.subarray(abimee.lastIndexOf(0xc3) + 2)]);
    assert.deepStrictEqual(lu(abimee), [phrase + " Une ligne abîmée : \ufffd."]);
    assert.deepStrictEqual(lu(Buffer.from(abimee.toString("latin1").replace(' encoding="UTF-8"', ""), "latin1")), [phrase + " Une ligne abîmée : \ufffd."]);
    // Une page en UTF-8 qui se dit par erreur dans un autre codage est lue en UTF-8, comme avant.
    assert.deepStrictEqual(lu(Buffer.from(enPage(phrase + fin, '<?xml version="1.0" encoding="iso-8859-1"?>'), "utf8")), [phrase]);
    // UTF-16 : avec sa marque d'ordre d'octets, dans les deux ordres ; sans marque, reconnu au premier « < ».
    let page16 = enPage(phrase + fin, '<?xml version="1.0" encoding="UTF-16"?>');
    assert.deepStrictEqual(lu(utf16("\ufeff" + page16, false)), [phrase]);
    assert.deepStrictEqual(lu(utf16("\ufeff" + page16, true)), [phrase]);
    assert.deepStrictEqual(lu(utf16(page16, false)), [phrase]);
    assert.deepStrictEqual(lu(utf16(page16, true)), [phrase]);
    // Même sans lettre accentuée, où les octets seraient aussi de l'UTF-8 valide, semé d'octets nuls.
    assert.deepStrictEqual(lu(utf16(enPage("Une page sans accent." + fin), false)), ["Une page sans accent."]);
    assert.deepStrictEqual(lu(utf16(enPage("Une page sans accent." + fin), true)), ["Une page sans accent."]);
  }
  // La page ordinaire : UTF-8, avec ou sans marque d'ordre d'octets.
  assert.deepStrictEqual(lu(page("<p>" + phrase + "</p>")), [phrase]);
  assert.deepStrictEqual(lu("\ufeff" + page("<p>" + phrase + "</p>")), [phrase]);
});
