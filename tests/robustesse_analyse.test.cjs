/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* L'analyse devant des textes hostiles, tous inventés, dans un ePub ou dans le texte d'un PDF : mots
 * de cent mille lettres, chaînes sans fin de traits d'union ou d'élisions, lignes de points. Les
 * fonctions récrites pour y résister doivent rendre exactement ce que rendaient les anciennes,
 * gardées ici comme références ; et l'analyse entière doit finir en un temps proportionnel à la
 * taille du texte. */
const test = require("node:test");
const assert = require("node:assert");
const Analyse = require("../moteur/analyse.js");
const Decoupage = require("../moteur/decoupage.js");
const Classement = require("../moteur/classement.js");
const Formation = require("../moteur/formation.js");
const Outils = require("../moteur/outils.js");
const { Lexiques, LONGUEUR_MAXIMALE_D_UN_MOT } = require("../moteur/lexiques.js");
const { lireDonnees, ailleurs } = require("./aides.cjs");

// Presque tout ici interroge les lexiques de l'extension : sans eux, ces tests se sautent.
const donnees = lireDonnees();
const options = { skip: !donnees ? "données absentes (scripts/donnees.py)" : false };
const lexiques = donnees ? new Lexiques(donnees) : null;

// Suite pseudo-aléatoire reproductible.
function hasard(graine) {
  let etat = graine >>> 0;
  return () => {
    etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0;
    return etat / 4294967296;
  };
}

test("lexiques : aucun mot attesté n'approche la longueur au-delà de laquelle on ne cherche plus", options, () => {
  assert.strictEqual(LONGUEUR_MAXIMALE_D_UN_MOT, 100);
  // Lexique : toutes ses formes.
  let plusLongue = 0;
  for (let forme of lexiques.formes.keys()) plusLongue = Math.max(plusLongue, forme.length);
  assert.ok(plusLongue > 15 && plusLongue <= 50, `forme la plus longue de Lexique : ${plusLongue}`);
  // Hunspell : toutes les clés de la table, lues bloc après bloc ; une clé partage son début avec la précédente.
  let table = lexiques.hunspell, vues = 0, octetsMaximum = 0;
  for (let bloc = 0; bloc < table.blocs; bloc++) {
    table.curseur = table._debutDuBloc(bloc);
    let nombre = bloc === table.blocs - 1 ? table.nombre - bloc * table.tailleDeBloc : table.tailleDeBloc;
    for (let rang = 0; rang < nombre; rang++) {
      let commun = table._entier();
      let reste = table._entier();
      octetsMaximum = Math.max(octetsMaximum, commun + reste);
      table.curseur += reste;
      let valeur = table._entier();
      table.curseur += valeur;
      vues++;
    }
  }
  assert.strictEqual(vues, table.nombre);
  assert.ok(octetsMaximum > 15 && octetsMaximum <= 50, `clé la plus longue de Hunspell : ${octetsMaximum} octets`);
  // Au-delà de la limite, la réponse est « non » sans recherche, et rien n'est gardé en mémoire.
  let long = "a".repeat(101);
  assert.strictEqual(lexiques.estAtteste(long), false);
  assert.strictEqual(lexiques.dansLexique(long), false);
  assert.ok(!lexiques._memoire.atteste.has(long));
  assert.strictEqual(lexiques.estAtteste("anticonstitutionnellement"), true);
});

/* L'ancien découpage, gardé comme référence : il se rappelait lui-même à chaque élision et à chaque
 * pronom détaché, et relisait chaque fois la suite du mot. */
const APOSTROPHE = Decoupage.APOSTROPHE;
function estAccroche(segment) {
  segment = segment.toLowerCase();
  if (Decoupage.ACCROCHES.has(segment)) return true;
  let apostrophe = segment.indexOf(APOSTROPHE);
  return apostrophe >= 0 && Decoupage.ELISIONS.has(segment.slice(0, apostrophe)) && Decoupage.ACCROCHES.has(segment.slice(apostrophe + 1));
}
function anciensMorceaux(texte, debut, fin) {
  let mot = texte.slice(debut, fin);
  if (!mot.includes(APOSTROPHE) && !mot.includes("-")) return [[debut, fin]];
  if (mot.endsWith(APOSTROPHE)) {
    if (Decoupage.ELISIONS.has(mot.slice(0, -1).toLowerCase())) return [[debut, fin]];
    return anciensMorceaux(texte, debut, fin - 1);
  }
  let entier = lexiques.dansLexique(mot) && !lexiques.estInversion(mot);
  let apostrophe = mot.indexOf(APOSTROPHE);
  if (apostrophe > 0 && Decoupage.ELISIONS.has(mot.slice(0, apostrophe).toLowerCase())) {
    let reste = mot.slice(apostrophe + 1);
    if (!(entier && (reste.includes("-") || reste.includes(APOSTROPHE)))) {
      let coupe = debut + apostrophe + 1;
      return [[debut, coupe], ...anciensMorceaux(texte, coupe, fin)];
    }
  }
  if (entier) return [[debut, fin]];
  let tiret = texte.lastIndexOf("-", fin - 1);
  if (tiret > debut && estAccroche(texte.slice(tiret + 1, fin))) {
    let finDuReste = tiret;
    if (texte.slice(debut, finDuReste).toLowerCase().endsWith("-t")) finDuReste -= 2;
    return [...anciensMorceaux(texte, debut, finDuReste), ...anciensMorceaux(texte, tiret + 1, fin)];
  }
  return [[debut, fin]];
}
const MOT = new RegExp(`[${Outils.LETTRE}]+(?:[’\\-][${Outils.LETTRE}]+)*’?`, "gu");
function ancienDecoupage(texte) {
  let [normalise, positions] = Decoupage.normaliserAvecPositions(texte);
  let mots = [];
  for (let trouve of normalise.matchAll(MOT)) {
    for (let [debut, fin] of anciensMorceaux(normalise, trouve.index, trouve.index + trouve[0].length)) {
      mots.push({ texte: normalise.slice(debut, fin), debut: positions ? positions[debut] : debut, fin: positions ? positions[fin - 1] + 1 : fin });
    }
  }
  return mots;
}

test("découpage : mêmes mots que l'ancien découpage, sur des chaînes d'élisions et de traits d'union", options, () => {
  for (let texte of ["L’époux d’aujourd’hui dit-il, a-t-il rendez-vous ? Va-t’en, c’est-à-dire : dites-le-moi, cet homme-là.",
    "Qu’est-ce que c’est ? Jusqu’au bout, presqu’île, prud’homme, grand’mère, entr’ouvrir, l’", "Y a-t-il quelqu’un ? Donne-m’en, vas-y, peut-être.",
    "A-T-IL DIT-ELLE L’ÉPOUX", "anti-anti-bien arrière-grand-père l’l’l’ami dit-il-il-il"]) {
    assert.deepStrictEqual(Decoupage.decouper(texte, lexiques), ancienDecoupage(texte), texte);
  }
  let tirer = hasard(404);
  let parties = ["l", "d", "qu", "jusqu", "c", "s", "n", "t", "m", "a", "y", "en", "il", "elle", "on", "ce", "le", "la", "moi", "toi", "là", "vous",
    "dit", "est", "va", "donne", "dites", "aujourd", "hui", "rendez", "prud", "homme", "à", "dire", "peut", "être", "T", "IL", "L", "Dit", "brumelin",
    "ami", "époux", "quelqu", "un", "presqu", "île", "lorsqu", "t'", "\u00ad"];
  let separateurs = ["’", "’", "-", "-", "-", "'", "‑"];
  for (let essai = 0; essai < 40000; essai++) {
    let texte = parties[Math.floor(tirer() * parties.length)];
    for (let reste = Math.floor(tirer() * 7); reste > 0; reste--) {
      texte += separateurs[Math.floor(tirer() * separateurs.length)] + parties[Math.floor(tirer() * parties.length)];
    }
    if (tirer() < 0.15) texte += "’";
    if (tirer() < 0.3) texte += " " + parties[Math.floor(tirer() * parties.length)];
    assert.deepStrictEqual(Decoupage.decouper(texte, lexiques), ancienDecoupage(texte), texte);
  }
});

/* L'ancienne recherche des fins de phrase, gardée comme référence : l'expression régulière repartait
 * de chaque point d'une ligne de points. */
const FIN_DE_PHRASE = new RegExp(`[.!?…]+[»”"’)\\]]*[${Outils.ESPACE}]+`, "g");
const OUVRANTS = "«“\"‘'([—–-\u00a0\u202f ";
const LETTRE_DE_MOT = new RegExp(`^[${Outils.LETTRE}]$`, "u");
const ABREVIATIONS = new Set(["m", "mm", "mme", "mmes", "mlle", "mlles", "dr", "pr", "st", "ste", "cf", "p", "pp",
  "vol", "éd", "chap", "fig", "av", "apr", "env", "op", "cit"]);
function dernierMot(texte, fin) {
  if (fin > 0 && texte[fin - 1] === "\n") fin--;
  let debut = fin;
  while (debut > 0) {
    let caractere = Outils.caractereAvant(texte, debut);
    if (!LETTRE_DE_MOT.test(caractere)) break;
    debut -= caractere.length;
  }
  return texte.slice(debut, fin);
}
function anciennesPhrases(texte) {
  let bornes = [], debut = 0;
  for (let finDePhrase of texte.matchAll(FIN_DE_PHRASE)) {
    let apres = finDePhrase.index + finDePhrase[0].length;
    let suite = apres;
    while (suite < texte.length && OUVRANTS.includes(texte[suite])) suite++;
    if (suite < texte.length) {
      let caractere = Outils.caractereA(texte, suite);
      if (!(Outils.estMajuscule(caractere) || Outils.estChiffre(caractere))) continue;
    }
    if (Outils.rogner(finDePhrase[0]) === ".") {
      let avant = finDePhrase.index > debut ? dernierMot(texte.slice(debut, finDePhrase.index), finDePhrase.index - debut) : "";
      if (avant && (ABREVIATIONS.has(avant.toLowerCase()) || (Outils.longueur(avant) === 1 && Outils.estMajuscule(avant)))) continue;
    }
    bornes.push([debut, apres]);
    debut = apres;
  }
  if (debut < texte.length) bornes.push([debut, texte.length]);
  return bornes;
}

test("phrases : mêmes bornes que l'ancienne expression régulière, sur des textes inventés au hasard", () => {
  for (let texte of ["Il vint. Il vit ! « Vaincre ? » Jamais… Puis M. Dupont et J. Durand, cf. p. 12, sortirent. Fin", "", "Sans point final",
    "Un. deux. Trois.\nQuatre (cinq.) Six.", "A. B. C. Mme. Martin vol. 3. Dr. X."]) {
    assert.deepStrictEqual(Analyse.phrases(texte), anciennesPhrases(texte), texte);
  }
  let tirer = hasard(77);
  let signes = [".", ".", ".", "!", "?", "…", "»", "”", "\"", "’", ")", "]", " ", " ", " ", "\n", "\u00a0", "\u202f", "\t", "«", "(", "—", "-",
    "M", "Mme", "p", "cf", "A", "a", "Il", "mot", "é", "É", "1", "𝐀", "st", "J"];
  for (let essai = 0; essai < 60000; essai++) {
    let texte = "";
    for (let reste = Math.floor(tirer() * 14); reste > 0; reste--) texte += signes[Math.floor(tirer() * signes.length)];
    assert.deepStrictEqual(Analyse.phrases(texte), anciennesPhrases(texte), JSON.stringify(texte));
  }
});

test("mots de formation régulière : mêmes réponses qu'avant pour les préfixes à trait d'union", options, () => {
  // Relevé fait sur la fonction d'avant, qui se rappelait elle-même à chaque préfixe : [mot, écrit (ou rien), attesté, base rendue].
  let releve = [
    ["ultra-droite", "ultra-droite", false, "droite"],
    ["anti-anti-bien", "anti-anti-bien", false, "anti-bien"],
    ["anti-anti-anti-maison", "anti-anti-anti-maison", false, "anti-anti-maison"],
    ["anti-brumelin", "anti-brumelin", false, null],
    ["anti-anti-brumelin", "anti-anti-brumelin", false, null],
    ["néo-zélandais", "néo-Zélandais", false, "Zélandais"],
    ["pro-grande-bretagne", "pro-Grande-Bretagne", false, "Grande-Bretagne"],
    ["anti-grande-bretagne", "anti-grande-Bretagne", false, "grande-Bretagne"],
    ["anti-", "anti-", false, null],
    ["brumelin-maison", "brumelin-maison", false, null],
    ["ultra-antidémocrate", "ultra-antidémocrate", false, "antidémocrate"],
    ["anti-ultra-antidémocrate", "anti-ultra-antidémocrate", false, "ultra-antidémocrate"],
    ["anti-maison", "ANTI-MAISON", false, "MAISON"],
    ["anti-maison", "anti-maison", true, "maison"],
    ["quasi-certitude", "quasi-certitude", true, "certitude"],
    ["quasi-certitude", "quasi-Certitude", false, "Certitude"],
    ["non-être", "non-être", true, "être"],
    ["non-brumelin", "non-brumelin", false, null],
    ["ex-mari", "ex-Mari", false, "Mari"],
    ["ex-mari", "ex-mari", true, "mari"],
    ["super-héros", "super-héros", true, "héros"],
    ["anti-super-héros", "anti-super-héros", false, "super-héros"],
    ["anti-l’ami", "anti-l’ami", false, null],
    ["anti-σοφία", "anti-Σοφία", false, "Σοφία"],
    ["anti-σοφίας", "ANTI-ΣΟΦΊΑΣ", false, "ΣΟΦΊΑΣ"],
    ["anti-anti-οδος", "anti-anti-ΟΔΟΣ", false, "anti-ΟΔΟΣ"],
    ["semi-remorque", "semi-remorque", true, "remorque"],
    ["pseudo-science", "pseudo-science", false, "science"],
    ["pseudo-science-fiction", "pseudo-Science-fiction", false, "Science-fiction"],
    ["anti-pré-bien", "anti-pré-bien", false, "pré-bien"],
    ["arrière-arrière-grand-père", "arrière-arrière-grand-père", true, null],
    ["contre-contre-attaque", "contre-contre-attaque", false, "contre-attaque"],
    ["demi-demi-heure", "demi-demi-heure", false, "demi-heure"],
    ["mi-figue", "mi-figue", false, "figue"],
    ["anti-i̇stanbul", "anti-İstanbul", false, "İstanbul"],
    ["sous-sous-chef", "sous-sous-chef", false, "sous-chef"],
    ["vice-vice-président", "vice-vice-président", false, "vice-président"],
    ["anti-antidémocrate", "anti-antidémocrate", false, "antidémocrate"],
    ["anti-x", "anti-x", false, "x"],
    ["anti--bien", "anti--bien", false, null],
    ["hyper-hyper-hyper-sensible", "hyper-hyper-hyper-sensible", false, "hyper-hyper-sensible"],
    ["archi-connu", "archi-connu", false, "connu"],
    ["extra-terrestre", "extra-terrestre", true, "terrestre"],
    ["anti-brumelin-maison", "anti-Brumelin-Maison", false, "Brumelin-Maison"],
    ["anti-brumelin-maison", "anti-brumelin-Maison", false, "brumelin-Maison"],
    ["anti-maison", "Anti-Maisons", false, "maison"],
    ["anti-anti-bien", "anti-Anti-biens", false, "anti-bien"],
    ["ultra-droite", "", false, "droite"],
    ["ultra-droite", null, false, "droite"],
  ];
  for (let [mot, ecrit, atteste, attendu] of releve) {
    assert.strictEqual(Formation.baseTransparente(mot, lexiques, 2.5, atteste, ecrit), attendu, `${mot} (${ecrit})`);
  }
});

test("coquilles : un mot démesuré n'a pas de correction, et n'en fait chercher aucune", options, () => {
  assert.strictEqual(Classement.correctionProbable("brumelin".repeat(1000), lexiques, 2.5), null);
  assert.ok(lexiques._memoire.zipf.size < 100, `${lexiques._memoire.zipf.size} réponses gardées`);
  // Un mot ordinaire garde sa correction.
  assert.strictEqual(Classement.correctionProbable("mason", lexiques, 2.5), "maison");
});

test("analyse : des paragraphes hostiles sont analysés en un temps proportionnel à leur taille", { ...options, timeout: 120000 }, () => {
  // Chaque motif fait deux cent mille caractères, dans un seul paragraphe. Avant correction : pile
  // d'appels débordée, mémoire épuisée, ou des heures de calcul.
  let temps = ailleurs(`
    const { fabriquerEpub, page, lireDonnees } = aides;
    const { extraireEpub } = moteur("epub.js");
    const { analyserDocument } = moteur("analyse.js");
    const { rediger } = moteur("note.js");
    const { Lexiques } = moteur("lexiques.js"), { Wiktionnaire } = moteur("wiktionnaire.js");
    const donnees = lireDonnees();
    const lexiques = new Lexiques(donnees), wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
    const n = 200000;
    const motifs = {
      "pronoms accrochés": "dit" + "-il".repeat(n / 3),
      "t euphoniques": "a" + "-t-il".repeat(n / 5),
      "élisions": "l’".repeat(n / 2) + "ami",
      "apostrophes droites": "a'".repeat(n / 2) + "b",
      "traits d'union": "ab-".repeat(n / 3) + "ab",
      "préfixes": "anti-".repeat(n / 5) + "bien",
      "une seule lettre": "a".repeat(n),
      "lettres variées": "abcde".repeat(n / 5),
      "syllabes": "brumelin".repeat(n / 7),
      "points de conduite": "Titre" + ".".repeat(n) + "12",
      "points de suspension": "a" + "…".repeat(n) + "b",
      "initiales": "M. A. ".repeat(n / 6),
      "points et parenthèses": "Oui.) ".repeat(n / 6),
      "italiques": "<i>zo</i> mot ".repeat(n / 13),
      "tirets de dialogue": "Zut" + " — ".repeat(n / 3) + "Alors",
    };
    let temps = {};
    for (let [nom, corps] of Object.entries(motifs)) {
      let debut = Date.now();
      let document = extraireEpub(fabriquerEpub([["a.xhtml", page("<p>" + corps + "</p>")]]), donnees.entites);
      let resultat = analyserDocument(document, { lexiques, wiktionnaire });
      let notes = rediger(resultat, { titre: "Livre inventé", seuil: 2.5 });
      temps[nom] = [Date.now() - debut, notes.length, Math.max(...notes.map(note => note.length))];
      lexiques.oublier();
      wiktionnaire.oublier();
    }
    return temps;`, 90000);
  for (let [nom, [duree, notes, longueur]] of Object.entries(temps)) {
    assert.ok(duree < 8000, `${nom} : ${duree} ms`);
    assert.ok(longueur <= 180000, `${nom} : une note de ${longueur} caractères`);
  }
});

test("PDF : un texte hostile est lu et analysé en un temps proportionnel à sa taille", { ...options, timeout: 120000 }, () => {
  // Le texte est celui que Zotero rendrait d'un PDF fait exprès : chaque motif fait deux cent mille
  // caractères, sur une seule ligne ou sur des milliers. Avant correction, un mot de cent mille lettres
  // épuisait la mémoire : chaque place où remettre un trait d'union donnait une copie du mot.
  let temps = ailleurs(`
    const { lireDonnees } = aides;
    const { lireLeTexte } = moteur("pdf.js");
    const { analyserDocument } = moteur("analyse.js");
    const { rediger } = moteur("note.js");
    const { Lexiques } = moteur("lexiques.js"), { Wiktionnaire } = moteur("wiktionnaire.js");
    const donnees = lireDonnees();
    const lexiques = new Lexiques(donnees), wiktionnaire = new Wiktionnaire(donnees.fiches, donnees.bases);
    const n = 200000;
    const tete = "Le jardinier arrosait les fleurs du jardin, puis il rentrait chez lui pour le souper.\\n";
    const motifs = {
      "une seule lettre": "a".repeat(n),
      "syllabes": "brumelin".repeat(n / 8),
      "traits d'union": "ab-".repeat(n / 3) + "ab",
      "élisions": "l’".repeat(n / 2) + "ami",
      "majuscules": "Ab ".repeat(n / 3),
      "noms après virgule": "il vit, Brumelin ".repeat(n / 17),
      "points de conduite": "Titre " + ".".repeat(n) + " 12",
      "mots coupés en fin de ligne": "ab-\\n".repeat(n / 4) + "cd",
      "lignes d'un numéro": "12\\n".repeat(n / 3),
      "pages d'une ligne": (tete + "\\f").repeat(n / tete.length),
      "pages à en-tête": ("Le Livre inventé\\n" + tete + "12\\n\\f").repeat(n / (tete.length + 21)),
      "pages coupées au milieu d'un mot": ("le jardinier arrosait les fleurs du jar-\\fdin et rentrait souper, puis ").repeat(n / 70),
    };
    let temps = {};
    for (let [nom, corps] of Object.entries(motifs)) {
      let debut = Date.now();
      let document = lireLeTexte(tete + corps, lexiques, { premierePage: 1, pages: null, wiktionnaire });
      let resultat = analyserDocument(document, { lexiques, wiktionnaire });
      let notes = rediger(resultat, { titre: "Livre inventé", seuil: 2.5 });
      temps[nom] = [Date.now() - debut, notes.length, Math.max(...notes.map(note => note.length))];
      lexiques.oublier();
      wiktionnaire.oublier();
    }
    return temps;`, 90000);
  for (let [nom, [duree, notes, longueur]] of Object.entries(temps)) {
    assert.ok(duree < 8000, `${nom} : ${duree} ms`);
    assert.ok(longueur <= 180000, `${nom} : une note de ${longueur} caractères`);
  }
});
