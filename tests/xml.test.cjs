/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Le lecteur XML : mêmes éléments que l'expression régulière qu'il remplace, sur des milliers de
 * textes inventés bien ou mal formés ; puis des fichiers hostiles (balises sans fin, emboîtements
 * profonds), qui doivent être lus en un temps proportionnel à leur taille et sans récursion. */
const test = require("node:test");
const assert = require("node:assert");
const Xml = require("../moteur/xml.js");
const { ailleurs } = require("./aides.cjs");

/* L'ancien lecteur, gardé ici comme référence : une seule expression régulière reconnaissait tout.
 * Elle est exacte, mais son temps de calcul croît comme le carré de la taille d'un fichier mal formé. */
const BALISE = /<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>|<\?[^]*?\?>|<!DOCTYPE[^[>]*(?:\[[^]*?\][^>]*)?>|<\/([^\s>]+)\s*>|<([^\s/>!?][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g;
const ATTRIBUT = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const PREDEFINIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function desechapper(texte) {
  return texte.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (entier, nom) => {
    if (nom[0] === "#") {
      let nombre = nom[1] === "x" ? parseInt(nom.slice(2), 16) : parseInt(nom.slice(1), 10);
      return nombre > 0 && nombre <= 0x10ffff && !(nombre >= 0xd800 && nombre <= 0xdfff) ? String.fromCodePoint(nombre) : entier;
    }
    return Object.prototype.hasOwnProperty.call(PREDEFINIES, nom) ? PREDEFINIES[nom] : entier;
  });
}
function lireAncien(source) {
  source = source.replace(/\r\n?/g, "\n");
  let racine = null, pile = [], position = 0;
  const texte = morceau => {
    if (morceau && pile.length) pile[pile.length - 1].contenu.push(morceau);
  };
  BALISE.lastIndex = 0;
  let trouve;
  while ((trouve = BALISE.exec(source))) {
    texte(desechapper(source.slice(position, trouve.index)));
    position = trouve.index + trouve[0].length;
    let [, cdata, fermante, ouvrante, attributs, vide] = trouve;
    if (cdata !== undefined) texte(cdata);
    else if (fermante !== undefined) {
      for (let rang = pile.length - 1; rang >= 0; rang--) {
        if (pile[rang].nomEcrit === fermante) {
          pile.length = rang;
          break;
        }
      }
    }
    else if (ouvrante !== undefined) {
      let element = { nom: ouvrante.slice(ouvrante.lastIndexOf(":") + 1), nomEcrit: ouvrante, attributs: new Map(), enfants: [], contenu: [] };
      for (let attribut of attributs.matchAll(ATTRIBUT)) {
        let valeur = attribut[2] !== undefined ? attribut[2] : attribut[3];
        element.attributs.set(attribut[1], desechapper(valeur.replace(/[\t\n]/g, " ")));
      }
      if (pile.length) {
        let parent = pile[pile.length - 1];
        parent.enfants.push(element);
        parent.contenu.push(element);
      }
      else if (!racine) racine = element;
      if (!vide) pile.push(element);
    }
  }
  return racine;
}

// Un arbre d'éléments sous une forme comparable : noms, attributs dans l'ordre, contenu.
function forme(element) {
  if (element === null || typeof element === "string") return element;
  return [element.nom, element.nomEcrit, [...element.attributs], element.contenu.map(forme), element.enfants.length];
}

// Suite pseudo-aléatoire reproductible.
function hasard(graine) {
  let etat = graine >>> 0;
  return () => {
    etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0;
    return etat / 4294967296;
  };
}

test("XML : un fichier bien formé donne ses éléments, ses attributs et son texte", () => {
  let racine = Xml.lire('<?xml version="1.0"?>\r\n<!DOCTYPE package [<!ENTITY a "b">]>\n<!-- en-tête -->\n'
    + '<package xmlns:dc="x" version = \'2.0\'><dc:title id="t">Le &amp; la<![CDATA[ <b> ]]>fin</dc:title>'
    + '<item href="a&#233;.xhtml" vide="" seul/><spine toc="ncx"><itemref idref="p1"/></spine></package>');
  assert.strictEqual(racine.nom, "package");
  assert.deepStrictEqual([...racine.attributs], [["xmlns:dc", "x"], ["version", "2.0"]]);
  let noms = [...Xml.tous(racine)].map(element => element.nom);
  assert.deepStrictEqual(noms, ["package", "title", "item", "spine", "itemref"]);
  assert.strictEqual(Xml.texteEntier(racine), "Le & la <b> fin");
  assert.deepStrictEqual([...racine.enfants[1].attributs], [["href", "aé.xhtml"], ["vide", ""]]);
});

test("XML : mêmes éléments que l'ancienne expression régulière, sur des textes inventés au hasard", () => {
  let tirer = hasard(20261228);
  let jetons = ["<", ">", "/", "<!--", "-->", "--", "<![CDATA[", "]]>", "<?", "?>", "<!DOCTYPE", "<!", "[", "]", "=", '"', "'", " ", " ", "\n",
    "\t", "\r", "\u00a0", "\u2028", "\ufeff", "a", "b", "c:d", "é", "&amp;", "&#65;", "&x", "-", "!", "?", "</", "/>", "<a", "</a>", '="', "='", "<a b"];
  let differences = [];
  for (let essai = 0; essai < 60000 && differences.length < 3; essai++) {
    let longueur = 1 + Math.floor(tirer() * 24);
    let source = "";
    for (let rang = 0; rang < longueur; rang++) source += jetons[Math.floor(tirer() * jetons.length)];
    // Une fois sur deux, le texte est placé dans un élément, pour que ce qu'il contient soit gardé.
    if (essai % 2) source = "<r>" + source + "</r>";
    let attendu = JSON.stringify(forme(lireAncien(source))), obtenu = JSON.stringify(forme(Xml.lire(source)));
    if (attendu !== obtenu) differences.push({ source, attendu, obtenu });
  }
  assert.deepStrictEqual(differences, []);
});

test("XML : les espaces sont celles des expressions régulières", () => {
  // Chaque unité de code entre deux attributs : la balise n'est reconnue que si c'est une espace.
  let ecarts = [];
  for (let code = 0; code < 65536; code++) {
    let caractere = String.fromCharCode(code);
    if (caractere === "<") continue;
    let source = `<r><a${caractere}b="1"/></r>`;
    let attendu = JSON.stringify(forme(lireAncien(source))), obtenu = JSON.stringify(forme(Xml.lire(source)));
    if (attendu !== obtenu) ecarts.push(code);
  }
  assert.deepStrictEqual(ecarts, []);
});

test("XML : un fichier hostile est lu en un temps proportionnel à sa taille, sans récursion", { timeout: 60000 }, () => {
  // Chaque motif est répété jusqu'à faire deux millions de caractères : l'ancien lecteur y passait
  // des minutes, ou des heures.
  let temps = ailleurs(`
    const Xml = moteur("xml.js");
    const n = 2000000;
    const motifs = {
      "commentaires sans fin": "<r>" + "<!-- ".repeat(n / 5),
      "sections CDATA sans fin": "<r>" + "<![CDATA[ ".repeat(n / 10),
      "instructions sans fin": "<r>" + "<? ".repeat(n / 3),
      "DOCTYPE sans fin": "<r>" + "<!DOCTYPE ".repeat(n / 10),
      "DOCTYPE à crochets sans fin": "<r>" + "<!DOCTYPE a [ ".repeat(n / 14),
      "fermetures sans chevron": "<r>" + "</a".repeat(n / 3),
      "noms de balise sans fin": "<r>" + "<a".repeat(n / 2),
      "attributs sans chevron": "<r>" + "<a b ".repeat(n / 5),
      "attributs à valeur sans chevron": "<r>" + '<a b="c" '.repeat(n / 9),
      "guillemets jamais fermés": "<r>" + '<a b="'.repeat(n / 6),
      "apostrophes jamais fermées": "<r>" + "<a b='<a c=\\"".repeat(n / 12),
      "espaces sans fin": "<r>" + ("<a" + " ".repeat(1000)).repeat(n / 1002),
      "un seul nom d'attribut": "<r><a " + "b".repeat(n) + "/></r>",
      "attributs sans valeur": "<r><a" + " b".repeat(n / 2) + "/></r>",
      "emboîtement profond": "<a>".repeat(n / 3),
      "emboîtement et fermetures orphelines": "<a>".repeat(n / 7) + "</b>".repeat(n / 7),
      "emboîtement refermé": "<a>".repeat(n / 7) + "</a>".repeat(n / 7),
    };
    let temps = {};
    for (let [nom, source] of Object.entries(motifs)) {
      let debut = Date.now();
      let racine = Xml.lire(source);
      let elements = 0;
      for (let element of Xml.tous(racine)) elements++;
      Xml.texteEntier(racine);
      temps[nom] = [Date.now() - debut, elements];
    }
    return temps;`, 40000);
  for (let [nom, [duree]] of Object.entries(temps)) assert.ok(duree < 4000, `${nom} : ${duree} ms`);
  assert.strictEqual(temps["emboîtement profond"][1], 666666);
  assert.strictEqual(temps["attributs sans valeur"][1], 2);
});
