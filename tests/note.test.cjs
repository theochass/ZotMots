/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Rédaction de la note : un tableau à deux colonnes par catégorie, les mots écartés par motif, et plusieurs
 * notes quand une seule serait trop longue pour la synchronisation de Zotero. Les mots et
 * les phrases sont inventés. */
const test = require("node:test");
const assert = require("node:assert");
const Note = require("../moteur/note.js");
const Classement = require("../moteur/classement.js");

const mot = (lemme, categorie, autres = {}) => ({
  lemme, formes: [lemme], categorie, score: 1.5, occurrences: 1, pages: ["12"], phrase: `Une phrase avec ${lemme} dedans.`,
  mentions: "", definition: "Définition de " + lemme + ".", source: "https://fr.wiktionary.org/wiki/" + lemme, motif: "", correction: "", base: "",
  ...autres,
});
const ecarte = (lemme, motif, autres = {}) => mot(lemme, Classement.ECARTE, { motif, definition: "", source: "", ...autres });
const resultat = (retenus, ecartes = [], avertissements = []) => ({
  retenus, ecartes, avertissements, statistiques: { mots: 57700 }, titre: "", annexes: [], avecWiktionnaire: true,
});
const infos = { titre: "Le Cabinet des mots", fichier: "cabinet.epub", seuil: 2.5, date: "27/12/2026", version: "0.1.0" };
// Les sections d'une note : [titre, nombre de lignes] ; les lignes d'un tableau hors en-tête, ou les paragraphes des mots écartés.
const tableaux = note => note.split("<h2>").slice(1).map(morceau => {
  let [titre, suite] = morceau.split("</h2>");
  return [titre, suite.startsWith("<table>") ? suite.split("<tr>").length - 2 : suite.split("<p><strong>").length - 1];
});

test("une note : titre, résumé, un tableau par catégorie dans l'ordre, puis les mots écartés par motif", () => {
  let notes = Note.rediger(resultat(
    [mot("cautèle", Classement.ERUDIT, { mentions: "Littéraire", pages: ["7", "9"], occurrences: 2, formes: ["cautèle", "cautèles"] }),
      mot("nitescence", Classement.ERUDIT), mot("sycophante", Classement.RARE), mot("grimoirer", Classement.NON_ATTESTE, { definition: "non trouvé", source: "" })],
    [ecarte("lontemps", Classement.MOTIF_COQUILLE, { correction: "longtemps" }), ecarte("Vasselin", Classement.MOTIF_NOM_PROPRE),
      ecarte("refaisable", Classement.MOTIF_DERIVE, { base: "faisable" }), ecarte("Quimper", Classement.MOTIF_NOM_PROPRE)]), infos);
  assert.strictEqual(notes.length, 1);
  let note = notes[0];
  assert.ok(note.startsWith("<h1>Mots rares : Le Cabinet des mots</h1><p>4 mots retenus (2 érudits, 1 rare, 1 inventé ou non attesté) "
    + "sous le seuil de rareté 2,5, sur 57700 mots lus. 4 mots écartés, avec le motif, à la fin.</p>"
    + "<p>Fichier analysé : cabinet.epub, le 27/12/2026, ZotMots 0.1.0.</p>"), note.slice(0, 400));
  assert.deepStrictEqual(tableaux(note), [["Érudit (2)", 2], ["Rare (1)", 1], ["Inventé ou non attesté (1)", 1], ["Écarté (4)", 3]]);
  // Deux colonnes : le mot et sa définition, puis ce qu'en dit le livre.
  assert.strictEqual(note.split("<tr><th><p>Mot et définition</p></th><th><p>Dans le livre</p></th></tr>").length - 1, 3);
  // La ligne d'un mot : lien vers sa page, autres formes, nombre de passages, mentions ; puis la phrase avec le mot en gras, et les pages.
  assert.ok(note.includes('<tr><td><p><a href="https://fr.wiktionary.org/wiki/caut%C3%A8le"><strong>cautèle</strong></a> (cautèles) ×2</p>'
    + "<p><em>Littéraire</em> — Définition de cautèle.</p></td><td><p>Une phrase avec <strong>cautèle</strong> dedans.</p><p>p. 7, 9</p></td></tr>"));
  // Un mot sans page au Wiktionnaire n'a pas de lien.
  assert.ok(note.includes("<tr><td><p><strong>grimoirer</strong></p><p>non trouvé</p></td>"));
  // Les mots écartés, par motif, dans l'ordre des motifs, avec la correction supposée ou le mot de base.
  let ecartes = note.slice(note.indexOf("<h2>Écarté (4)</h2>"));
  assert.ok(ecartes.startsWith("<h2>Écarté (4)</h2><p><strong>Coquille probable (1)</strong> : lontemps → longtemps</p>"
    + "<p><strong>Dérivé transparent d'un mot courant (1)</strong> : refaisable (faisable)</p>"
    + "<p><strong>Nom propre (2)</strong> : Vasselin, Quimper</p><p>Définitions et mentions"), ecartes);
  assert.ok(!ecartes.includes("<table>"));
  assert.ok(note.endsWith('<p>Définitions et mentions : <a href="https://fr.wiktionary.org/">Wiktionnaire</a> (CC BY-SA 4.0). '
    + "Fréquences : Lexique 3.83 et wordfreq.</p>"));
});

test("ce qui vient du livre est échappé, et l'adresse d'une page à espace ou à apostrophe est valide", () => {
  let note = Note.rediger(resultat(
    [mot("a <b> & c", Classement.RARE, { phrase: "Il dit <i>a <b> & c</i> « ici ».", definition: "x < y & \"z\"", mentions: "<vieilli>", pages: ["<3>"],
      source: "https://fr.wiktionary.org/wiki/tout d'un coup" })],
    [ecarte("<script>", Classement.MOTIF_ETRANGER)], ["Fichier <étrange> & absent."]), { ...infos, titre: "Titre <i>&</i>", fichier: "a&b.epub" })[0];
  assert.ok(!/<(b|i|script|vieilli|étrange|3)>/.test(note), note);
  assert.ok(note.includes("<h1>Mots rares : Titre &lt;i&gt;&amp;&lt;/i&gt;</h1>"));
  assert.ok(note.includes('<a href="https://fr.wiktionary.org/wiki/tout_d\'un_coup">'));
  assert.ok(note.includes("<p><em>&lt;vieilli&gt;</em> — x &lt; y &amp; &quot;z&quot;</p></td>"));
  assert.ok(note.includes("<p>&lt;3&gt;</p></td></tr>"));
  assert.ok(note.includes("<p><strong>Mot étranger (1)</strong> : &lt;script&gt;</p>"));
  assert.ok(note.includes("Il dit &lt;i&gt;<strong>a &lt;b&gt; &amp; c</strong>&lt;/i&gt; « ici »."));
  assert.ok(note.includes("<p><strong>À savoir :</strong></p><ul><li>Fichier &lt;étrange&gt; &amp; absent.</li></ul>"));
  assert.ok(note.includes("Fichier analysé : a&amp;b.epub"));
});

test("le mot est mis en gras dans la phrase sous la forme où il s'y trouve, et pas au milieu d'un autre mot", () => {
  assert.strictEqual(Note.phraseAvecLeMot("Des cautèles, puis une cautèle.", ["cautèle", "cautèles"]), "Des <strong>cautèles</strong>, puis une cautèle.");
  assert.strictEqual(Note.phraseAvecLeMot("Un surmoi, puis moi.", ["moi"]), "Un surmoi, puis <strong>moi</strong>.");
  assert.strictEqual(Note.phraseAvecLeMot("CAPTIEUX, dit-il.", ["captieux"]), "<strong>CAPTIEUX</strong>, dit-il.");
  assert.strictEqual(Note.phraseAvecLeMot("Rien ici.", ["absent"]), "Rien ici.");
});

test("l'endroit du livre : des numéros de page, ou le chapitre quand le livre n'a pas de repère à cet endroit", () => {
  assert.strictEqual(Note.lieu(["409"]), "p. 409");
  assert.strictEqual(Note.lieu(["211", "249"]), "p. 211, 249");
  assert.strictEqual(Note.lieu(["II. Les sycophantes", "9"]), "II. Les sycophantes ; p. 9");
  assert.strictEqual(Note.lieu(["9", "Postface", "12", "14"]), "p. 9 ; Postface ; p. 12, 14");
  assert.strictEqual(Note.lieu(["Chapitre un", "Chapitre deux"]), "Chapitre un ; Chapitre deux");
  // Une page en chiffres romains n'est pas prise pour un numéro : ce peut être le titre d'un chapitre.
  assert.strictEqual(Note.lieu(["xii", "3"]), "xii ; p. 3");
  assert.strictEqual(Note.lieu([]), "");
});

test("un seul mot, aucun mot écarté : le singulier, et pas de tableau vide", () => {
  let note = Note.rediger(resultat([mot("cautèle", Classement.ERUDIT)]), { seuil: 2.5, titre: "T" })[0];
  assert.ok(note.includes("<p>1 mot retenu (1 érudit) sous le seuil de rareté 2,5, sur 57700 mots lus. 0 mot écarté.</p>"), note);
  assert.deepStrictEqual(tableaux(note), [["Érudit (1)", 1]]);
  let vide = Note.rediger(resultat([]), { seuil: 2.5, titre: "T" })[0];
  assert.ok(vide.includes("<p>0 mot retenu sous le seuil de rareté 2,5"), vide);
  assert.deepStrictEqual(tableaux(vide), []);
});

test("la précision sur le fichier suit son nom", () => {
  let note = Note.rediger(resultat([mot("cautèle", Classement.ERUDIT)]), { ...infos, fichier: "livre.pdf", precision: "les pages sont des rangs" })[0];
  assert.ok(note.includes("<p>Fichier analysé : livre.pdf (les pages sont des rangs), le 27/12/2026, ZotMots 0.1.0.</p>"));
});

test("une liste trop longue donne plusieurs notes, numérotées, sans perdre ni couper une ligne", () => {
  let retenus = [];
  for (let rang = 0; rang < 300; rang++) retenus.push(mot("mot" + rang, rang < 200 ? Classement.ERUDIT : Classement.RARE, { phrase: "x".repeat(150) + " mot" + rang + " fin." }));
  let ecartes = Array.from({ length: 50 }, (_, rang) => ecarte("Nom" + rang, Classement.MOTIF_NOM_PROPRE));
  let limite = 30000;
  let notes = Note.rediger(resultat(retenus, ecartes), infos, limite);
  assert.ok(notes.length > 3, String(notes.length));
  notes.forEach((note, rang) => {
    assert.ok(note.length <= limite, `note ${rang + 1} : ${note.length} caractères`);
    assert.ok(note.startsWith(`<h1>Mots rares : Le Cabinet des mots (${rang + 1}/${notes.length})</h1>`), note.slice(0, 80));
    assert.ok(note.endsWith("Fréquences : Lexique 3.83 et wordfreq.</p>"));
    // Chaque tableau est entier : autant d'ouvertures que de fermetures, chaque ligne et chaque paragraphe fermés.
    assert.strictEqual(note.split("<table>").length, note.split("</table>").length);
    assert.strictEqual(note.split("<tr>").length, note.split("</tr>").length);
    assert.strictEqual(note.split("<p>").length, note.split("</p>").length);
  });
  // Le résumé n'est que dans la première note.
  assert.strictEqual(notes.filter(note => note.includes("mots retenus")).length, 1);
  assert.ok(notes[0].includes("300 mots retenus (200 érudits, 100 rares)"));
  // Tous les mots y sont, une fois chacun, dans l'ordre.
  let lus = notes.flatMap(note => [...note.matchAll(/<td><p><a href="[^"]*"><strong>(mot\d+)<\/strong>/g)].map(trouve => trouve[1]));
  assert.deepStrictEqual(lus, retenus.map(ligne => ligne.lemme));
  // Une catégorie coupée reprend avec son titre, marqué « (suite) », et son en-tête.
  let titres = notes.map(note => tableaux(note).map(([titre]) => titre));
  assert.deepStrictEqual(titres[0], ["Érudit (200)"]);
  assert.ok(titres[1][0] === "Érudit (200) (suite)", JSON.stringify(titres));
  assert.strictEqual(titres.flat().filter(titre => titre === "Rare (100)").length, 1);
  assert.strictEqual(titres.flat().filter(titre => titre.startsWith("Écarté (50)")).length, 1);
  let total = notes.flatMap(tableaux).filter(([titre]) => !titre.startsWith("Écarté")).reduce((somme, [, lignes]) => somme + lignes, 0);
  assert.strictEqual(total, 300);
});

test("une note ordinaire tient en une seule, sous la longueur permise", () => {
  let retenus = Array.from({ length: 360 }, (_, rang) => mot("mot" + rang, Classement.RARE, { phrase: "x".repeat(190) + " mot" + rang }));
  let notes = Note.rediger(resultat(retenus), infos);
  assert.ok(notes.every(note => note.length <= Note.LONGUEUR_MAXIMALE));
  assert.ok(Note.LONGUEUR_MAXIMALE <= 200000);
});
