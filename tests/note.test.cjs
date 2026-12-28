/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Rédaction de la note : un tableau à deux colonnes par catégorie, les mots écartés par motif, et plusieurs
 * notes quand une seule serait trop longue pour la synchronisation de Zotero ; la longueur permise
 * est tenue même quand le livre donne un mot, une liste de pages ou des remarques démesurés. Les mots et
 * les phrases sont inventés. */
const test = require("node:test");
const assert = require("node:assert");
const Note = require("../moteur/note.js");
const Classement = require("../moteur/classement.js");
const { lireDonnees } = require("./aides.cjs");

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
  assert.ok(note.includes("<p>p. &lt;3&gt;</p></td></tr>"));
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

test("l'endroit du livre : des pages, ou le chapitre quand le livre n'a pas de repère à cet endroit", () => {
  // Le second argument : ceux des endroits qui sont des chapitres ; les autres sont des pages.
  assert.strictEqual(Note.lieu(["409"]), "p. 409");
  assert.strictEqual(Note.lieu(["211", "249"]), "p. 211, 249");
  assert.strictEqual(Note.lieu(["II. Les sycophantes", "9"], ["II. Les sycophantes"]), "II. Les sycophantes ; p. 9");
  assert.strictEqual(Note.lieu(["9", "Postface", "12", "14"], ["Postface"]), "p. 9 ; Postface ; p. 12, 14");
  assert.strictEqual(Note.lieu(["Chapitre un", "Chapitre deux"], ["Chapitre un", "Chapitre deux"]), "Chapitre un ; Chapitre deux");
  assert.strictEqual(Note.lieu([]), "");
});

test("l'endroit du livre : une page en chiffres romains ou à lettres est une page, un chapitre qui n'a qu'un numéro n'en est pas une", () => {
  // Les pages liminaires se numérotent en chiffres romains, celles d'une annexe avec une lettre.
  assert.strictEqual(Note.lieu(["xii", "3", "A-12"]), "p. xii, 3, A-12");
  assert.strictEqual(Note.lieu(["XIV", "Postface", "12 bis"], ["Postface"]), "p. XIV ; Postface ; p. 12 bis");
  // Un livre sans repère de page, aux chapitres numérotés : « 3 » n'est pas la page 3.
  assert.strictEqual(Note.lieu(["3", "IV", "12."], ["3", "IV", "12."]), "chapitre 3 ; chapitre IV ; chapitre 12");
  // Un titre fait de lettres qui sont aussi des chiffres romains reste un titre.
  assert.strictEqual(Note.lieu(["Dix", "Civil"], ["Dix", "Civil"]), "Dix ; Civil");
  // Dans la note : la ligne d'un mot porte ses chapitres à côté de ses endroits.
  let note = Note.rediger(resultat([mot("cautèle", Classement.ERUDIT, { pages: ["xii", "3", "7"], chapitres: ["3"] })]), infos)[0];
  assert.ok(note.includes("<p>p. xii ; chapitre 3 ; p. 7</p></td></tr>"), note);
});

test("le mot est retrouvé dans la phrase malgré un trait d'union conditionnel, une apostrophe droite ou un trait d'union insécable", () => {
  // Le trait d'union conditionnel, invisible, que l'analyse ne lit pas dans le mot, n'a rien à faire dans la note.
  assert.strictEqual(Note.phraseAvecLeMot("Une cau\u00adtèle, sans dou\u00adte.", ["cautèle"]), "Une <strong>cautèle</strong>, sans doute.");
  // L'analyse unifie les apostrophes et les traits d'union ; la phrase garde ceux du livre.
  assert.strictEqual(Note.phraseAvecLeMot("L'aujourd'hui d'alors.", ["aujourd’hui"]), "L'<strong>aujourd'hui</strong> d'alors.");
  assert.strictEqual(Note.phraseAvecLeMot("Un clair‑obscur.", ["clair-obscur"]), "Un <strong>clair‑obscur</strong>.");
  assert.strictEqual(Note.phraseAvecLeMot("Un clair-obscur.", ["clair-obscur"]), "Un <strong>clair-obscur</strong>.");
});

test("un mot démesuré ne fait pas échouer la rédaction : il est abrégé, et dit l'être", () => {
  let geant = "ab-".repeat(70000) + "ab";
  let rendue = Note.phraseAvecLeMot("… " + geant + " …", [geant]);
  assert.ok(rendue.length < 1000 && rendue.endsWith("…"), String(rendue.length));
  let note = Note.rediger(resultat([mot(geant, Classement.NON_ATTESTE, { phrase: "… " + geant + " …", source: "", definition: "non trouvé" })]), infos)[0];
  assert.ok(note.length < 5000, String(note.length));
  assert.ok(note.includes("<strong>" + "ab-".repeat(20)) && note.includes("…</strong>"));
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

test("aucune note ne dépasse la longueur permise, quoi que le livre donne de démesuré", () => {
  let geant = "x".repeat(300000), guillemets = '"'.repeat(250000);
  let retenus = [
    // Un mot de trois cent mille lettres, cinq mille formes, soixante mille pages.
    mot(geant, Classement.NON_ATTESTE, { phrase: "… " + geant + " …", source: "", definition: "non trouvé",
      formes: [geant, ...Array.from({ length: 5000 }, (_, rang) => "forme" + rang)], pages: Array.from({ length: 60000 }, (_, rang) => "page" + rang) }),
    // Des guillemets partout : chacun tient six caractères dans la note.
    mot("guillemets", Classement.RARE, { phrase: guillemets, pages: [guillemets, "chapitre " + guillemets], chapitres: ["chapitre " + guillemets],
      formes: ["guillemets", guillemets], definition: guillemets, mentions: guillemets }),
    ...Array.from({ length: 300 }, (_, rang) => mot("mot" + rang, Classement.RARE)),
  ];
  // Soixante mille noms propres : un seul paragraphe ferait plusieurs notes.
  let ecartes = Array.from({ length: 60000 }, (_, rang) => ecarte("Nom" + rang, Classement.MOTIF_NOM_PROPRE));
  ecartes.push(ecarte(geant, Classement.MOTIF_COQUILLE, { correction: geant }), ecarte(guillemets, Classement.MOTIF_DERIVE, { base: guillemets }));
  let avertissements = Array.from({ length: 5000 }, (_, rang) => `Fichier annoncé mais absent du livre : f${rang}.xhtml.`);
  avertissements.push("&".repeat(400000));
  let notes = Note.rediger(resultat(retenus, ecartes, avertissements), { ...infos, titre: "&".repeat(300000), fichier: guillemets, precision: guillemets });
  assert.ok(notes.length > 1 && notes.length < 12, String(notes.length));
  notes.forEach((note, rang) => {
    assert.ok(note.length <= Note.LONGUEUR_MAXIMALE, `note ${rang + 1} : ${note.length} caractères`);
    assert.strictEqual(note.split("<table>").length, note.split("</table>").length);
    assert.strictEqual(note.split("<tr>").length, note.split("</tr>").length);
    assert.strictEqual(note.split("<p>").length, note.split("</p>").length);
    assert.strictEqual(note.split("<li>").length, note.split("</li>").length);
    // Aucune entité n'est coupée en deux.
    assert.ok(!/&(?!amp;|lt;|gt;|quot;)/.test(note), `note ${rang + 1} : entité coupée`);
  });
  // Aucun mot écarté n'est perdu : tous y sont, une fois chacun, dans l'ordre, sous leur motif repris de note en note.
  let noms = notes.flatMap(note => [...note.matchAll(/Nom\d+/g)].map(trouve => trouve[0]));
  assert.deepStrictEqual(noms, ecartes.slice(0, 60000).map(ligne => ligne.lemme));
  let tout = notes.join("");
  assert.ok(tout.includes("<p><strong>Nom propre (60000)</strong> : Nom0, Nom1, "));
  assert.ok(tout.includes("<p><strong>Nom propre (suite)</strong> : "));
  // Tous les mots retenus aussi.
  assert.strictEqual(tout.split("<tr><td>").length - 1, 302);
  // Ce qui n'est pas reproduit est compté.
  assert.ok(notes[0].includes("<li>Fichier annoncé mais absent du livre : f0.xhtml.</li>"));
  assert.ok(/<li>49\d\d autres remarques ne sont pas reproduites ici\.<\/li><\/ul>/.test(notes[0]), notes[0].slice(0, 3000));
  assert.ok(/page\d+ … \(5\d{4} autres endroits\)<\/p>/.test(tout));
});

test("les mots écartés d'un motif se partagent en paragraphes quand ils sont trop nombreux pour un seul", () => {
  let ecartes = [...Array.from({ length: 400 }, (_, rang) => ecarte("Nom" + rang, Classement.MOTIF_NOM_PROPRE)), ecarte("lontemps", Classement.MOTIF_COQUILLE, { correction: "longtemps" })];
  let limite = 3000;
  let notes = Note.rediger(resultat([], ecartes), infos, limite);
  assert.ok(notes.length > 1);
  notes.forEach(note => assert.ok(note.length <= limite, String(note.length)));
  let paragraphes = notes.flatMap(note => [...note.matchAll(/<p><strong>([^<]*)<\/strong> : ([^<]*)<\/p>/g)].map(trouve => [trouve[1], trouve[2].split(", ")]));
  assert.strictEqual(paragraphes[0][0], "Coquille probable (1)");
  assert.strictEqual(paragraphes[1][0], "Nom propre (400)");
  assert.ok(paragraphes.length > 3 && paragraphes.slice(2).every(([intitule]) => intitule === "Nom propre (suite)"), JSON.stringify(paragraphes.map(([intitule]) => intitule)));
  assert.deepStrictEqual(paragraphes.slice(1).flatMap(([, mots]) => mots), ecartes.slice(0, 400).map(ligne => ligne.lemme));
  // Une liste ordinaire reste en un seul paragraphe.
  let ordinaire = Note.rediger(resultat([], ecartes), infos);
  assert.strictEqual(ordinaire.length, 1);
  assert.strictEqual(ordinaire[0].split("<p><strong>Nom propre").length - 1, 1);
});

test("de l'analyse à la note : la ligne d'un mot dit lesquels de ses endroits sont des chapitres", { skip: !lireDonnees() ? "données absentes (scripts/donnees.py)" : false }, () => {
  const { Lexiques } = require("../moteur/lexiques.js");
  const { Wiktionnaire } = require("../moteur/wiktionnaire.js");
  const { analyserDocument } = require("../moteur/analyse.js");
  let donnees = lireDonnees();
  let bloc = (texte, autres) => ({ texte, titre: false, chapitre: "", source: "a.xhtml", reperes: [], italiques: [], ...autres });
  // Trois paragraphes : une page liminaire, un chapitre numéroté dans un passage sans repère, une page ordinaire.
  let document = { titre: "Le Cabinet des mots", auteurs: [], annexes: [], avertissements: [], blocs: [
    bloc("Il usait de cautèle avec ses créanciers, puis il reprit sa lecture du soir.", { chapitre: "Préface", reperes: [[0, "xii"]] }),
    bloc("Tant de cautèle finit par lasser tout le monde, et chacun rentra chez soi.", { chapitre: "3" }),
    bloc("La cautèle du notaire n'y pouvait rien, et la soirée se termina sans autre incident.", { chapitre: "3", reperes: [[0, "7"]] }),
  ] };
  let resultat = analyserDocument(document, { lexiques: new Lexiques(donnees), wiktionnaire: new Wiktionnaire(donnees.fiches, donnees.bases) });
  let ligne = resultat.retenus.find(retenu => retenu.lemme === "cautèle");
  assert.deepStrictEqual(ligne.pages, ["xii", "3", "7"]);
  assert.deepStrictEqual(ligne.chapitres, ["3"]);
  let note = Note.rediger(resultat, infos)[0];
  assert.ok(note.includes("<p>p. xii ; chapitre 3 ; p. 7</p></td></tr>"), note);
});
