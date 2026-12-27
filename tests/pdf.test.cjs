/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture du texte d'un PDF tel que Zotero le rend : un saut de page entre deux pages, un
 * paragraphe par ligne, les mots coupés en fin de ligne déjà recollés sans leur tiret.
 * Les textes sont inventés. */
const test = require("node:test");
const assert = require("node:assert");
const { lireDonnees } = require("./aides.cjs");
const { Lexiques } = require("../moteur/lexiques.js");
const { Wiktionnaire } = require("../moteur/wiktionnaire.js");
const Pdf = require("../moteur/pdf.js");

const donnees = lireDonnees();
const options = { skip: !donnees ? "données absentes (scripts/donnees.py)" : false };
const lexiques = donnees && new Lexiques(donnees);
const wiktionnaire = donnees && new Wiktionnaire(donnees.fiches, donnees.bases);
// Le texte de Zotero pour des pages données : chaque page est une liste de paragraphes.
const texteDe = pages => pages.map(paragraphes => paragraphes.join("\n") + "\n\n").join("\f").trim();

test("un trait d'union est remis quand la forme collée est inconnue et l'autre connue", options, () => {
  let attendus = {
    "audelà": "au-delà", "qu’audelà": "qu’au-delà", "malleposte": "malle-poste", "grandmère": "grand-mère", "peutêtre": "peut-être", "làbas": "là-bas",
    "arc-enciel": "arc-en-ciel", "celuici": "celui-ci", "demanda-telle": "demanda-t-elle", "a-til": "a-t-il", "voyezvous": "voyez-vous",
    "ditil": "dit-il", "dites-lemoi": "dites-le-moi", "allezvous": "allez-vous", "parlezen": "parlez-en", "hommelà": "homme-là",
  };
  for (let [colle, repare] of Object.entries(attendus)) assert.strictEqual(Pdf.avecTraitDUnion(colle, lexiques, { wiktionnaire }), repare, colle);
});

test("aucun mot n'est fabriqué : coquille, mot inventé, suffixe et nom inconnu restent tels quels", options, () => {
  for (let mot of ["lontemps", "fascistement", "horripilade", "tion", "milon", "Vasselin", "grimoira"]) {
    assert.strictEqual(Pdf.avecTraitDUnion(mot, lexiques, { wiktionnaire }), null, mot);
  }
});

test("un nom propre du livre n'est pas pris pour un verbe et son pronom", options, () => {
  let paragraphes = ["Il partit pour Argueil au matin.", "Argueil était loin."];
  let indices = { ...Pdf.indicesDuLivre(paragraphes), wiktionnaire };
  assert.ok(indices.nomsPropres.has("Argueil"));
  assert.strictEqual(Pdf.retablirLesTraitsDUnion(paragraphes[1], lexiques, indices), "Argueil était loin.");
  // Sans cet indice, « argue » est un verbe et « il » son pronom.
  assert.strictEqual(Pdf.avecTraitDUnion("Argueil", lexiques, {}), "Argue-il");
});

test("ce que le livre écrit ailleurs avec un trait d'union l'emporte", options, () => {
  let paragraphes = ["Des habits-vestes pendaient au mur.", "Il compta les habitsvestes, pêlemêle.", "Tout gisait pêle-mêle."];
  let indices = { ...Pdf.indicesDuLivre(paragraphes), wiktionnaire };
  assert.strictEqual(Pdf.retablirLesTraitsDUnion(paragraphes[1], lexiques, indices), "Il compta les habits-vestes, pêle-mêle.");
  // Sans le livre pour témoin, un mot que le Wiktionnaire connaît tel quel est laissé comme il est :
  // l'analyse sait que « infolio » est une variante de « in-folio ».
  assert.strictEqual(Pdf.retablirLesTraitsDUnion("un porteballe, qu’infolio", lexiques, { wiktionnaire }), "un porteballe, qu’infolio");
  assert.strictEqual(wiktionnaire.varianteDe("infolio"), "in-folio");
});

test("en-tête répété et numéros de page sont retirés ; un paragraphe continue d'une page à l'autre", options, () => {
  let texte = texteDe([
    ["Le Cabinet des mots", "Le vieil archiviste parlait bas. Il regardait audelà du mur.", "Que cherchez-vous ? demanda-telle un matin.", "– 1 –"],
    ["Le Cabinet des mots", "Les reliures avaient une nitescence de vieux cuivre, et la soirée se poursuivait", "– 2 –"],
    ["Le Cabinet des mots", "jusqu’à ce que la lampe s’éteigne.", "Il se méfiait des sycophantes.", "– 3 –"],
  ]);
  let document = Pdf.lireLeTexte(texte, lexiques, { pages: 3, wiktionnaire });
  assert.deepStrictEqual(document.blocs.map(bloc => bloc.texte), [
    "Le vieil archiviste parlait bas. Il regardait au-delà du mur.",
    "Que cherchez-vous ? demanda-t-elle un matin.",
    "Les reliures avaient une nitescence de vieux cuivre, et la soirée se poursuivait jusqu’à ce que la lampe s’éteigne.",
    "Il se méfiait des sycophantes.",
  ]);
  assert.deepStrictEqual(document.blocs.map(bloc => bloc.reperes), [[[0, "1"]], [[0, "1"]], [[0, "2"], [81, "3"]], [[0, "3"]]]);
  assert.strictEqual(document.blocs[2].texte.slice(81, 88), "jusqu’à");
  assert.deepStrictEqual(document.blocs.map(bloc => bloc.source), ["page 1", "page 1", "page 2", "page 3"]);
  assert.deepStrictEqual(document.avertissements, []);
  assert.ok(document.blocs.every(bloc => bloc.italiques.length === 0 && bloc.titre === false));
});

test("un en-tête vu sur deux pages seulement reste : il en faut trois", options, () => {
  let texte = texteDe([["Titre courant", "Un premier paragraphe assez long pour compter."], ["Titre courant", "Un second paragraphe assez long aussi."]]);
  let document = Pdf.lireLeTexte(texte, lexiques, { pages: 2 });
  assert.strictEqual(document.blocs.filter(bloc => bloc.texte === "Titre courant").length, 2);
});

test("un mot coupé par le changement de page est recollé quand l'ensemble est connu", options, () => {
  let indices = { wiktionnaire, composes: new Set(), nomsPropres: new Set() };
  let lier = (avant, apres) => {
    let [fin, liaison] = Pdf.lier(avant, apres, lexiques, indices);
    return fin + liaison + apres;
  };
  assert.strictEqual(lier("c’était invrai", "semblable, pensa-t-il"), "c’était invraisemblable, pensa-t-il");
  assert.strictEqual(lier("de l’eau-de", "vie ; le bois flambait"), "de l’eau-de-vie ; le bois flambait");
  assert.strictEqual(lier("que voulez-vous ? demanda-t", "elle"), "que voulez-vous ? demanda-t-elle");
  // Deux mots connus restent deux mots, même si leur réunion en est un troisième.
  assert.strictEqual(lier("dans la mai", "son de campagne"), "dans la mai son de campagne");
  assert.strictEqual(lier("un mot inconnu xyzzy", "quux et la suite"), "un mot inconnu xyzzy quux et la suite");
  // Quand le tiret est resté : recollé si la forme recollée est connue, gardé sinon.
  assert.strictEqual(lier("un biblio-", "thécaire"), "un bibliothécaire");
  assert.strictEqual(lier("il rangeait un in-", "folio"), "il rangeait un in-folio");
  assert.strictEqual(lier("demanda-t-", "elle"), "demanda-t-elle");
});

test("les pages sans texte sont signalées, avec leur rang dans le fichier", options, () => {
  let pages = [["Une première page de texte, assez longue pour compter."], [], ["Une troisième page de texte."], []];
  // Zotero retire les pages vides du début et de la fin : ici deux au début, et la dernière.
  let texte = texteDe(pages);
  let document = Pdf.lireLeTexte(texte, lexiques, { premierePage: 3, pages: 6 });
  assert.deepStrictEqual(document.blocs.map(bloc => bloc.reperes[0][1]), ["3", "5"]);
  assert.strictEqual(document.avertissements.length, 1);
  assert.match(document.avertissements[0], /^4 pages n'ont aucun texte \(1, 2, 4, 6\)/);
  assert.match(document.avertissements[0], /aucune reconnaissance n'a été lancée/);
  let une = Pdf.lireLeTexte(texteDe([["Une page de texte, assez longue pour compter."], [], ["Et une autre page."]]), lexiques, { pages: 3 });
  assert.match(une.avertissements[0], /^La page 2 n'a aucun texte/);
});

test("un PDF sans texte est refusé, avec un message qui parle de reconnaissance de caractères", options, () => {
  for (let texte of ["", "12\n\n\f13", "abc"]) {
    assert.throws(() => Pdf.lireLeTexte(texte, lexiques, { pages: 3 }), erreur => erreur instanceof Pdf.ErreurPdf && /OCR/.test(erreur.message));
  }
});

test("les ligatures typographiques sont développées", options, () => {
  let document = Pdf.lireLeTexte("Il était ﬁer de son œuvre, et diﬃcile à satisfaire.", lexiques, { pages: 1 });
  assert.strictEqual(document.blocs[0].texte, "Il était fier de son œuvre, et difficile à satisfaire.");
});
