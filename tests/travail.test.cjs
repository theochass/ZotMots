/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Le fil de travail (moteur/travail.js), chargé hors de Zotero : les messages qu'il envoie pendant
 * la lecture et l'analyse d'un livre inventé, ce qu'il répond à un livre refusé, et ce qu'il garde
 * en mémoire d'un livre au suivant. Les scripts et les données sont lus dans le dossier du projet. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { RACINE, lireDonnees, fabriquerEpub, page } = require("./aides.cjs");

// Le fil charge les lexiques de l'extension : sans eux, ces tests se sautent.
const donnees = lireDonnees();
const options = { skip: !donnees ? "données absentes (scripts/donnees.py)" : false };

/* Monte le fil de travail dans un contexte à part, avec ce que Zotero lui fournit : importScripts,
 * XMLHttpRequest pour les données, postMessage. L'horloge avance d'une seconde à chaque lecture de
 * l'heure : aucun message d'avancement n'est donc retenu parce qu'il suivrait de trop près le précédent.
 * Rend { demander, contexte } ; « demander » rend les messages envoyés en réponse à une demande. */
function monterLeFil() {
  let messages = [];
  let contexte = vm.createContext({
    console, TextDecoder, TextEncoder,
    postMessage: message => messages.push(message),
    importScripts: (...noms) => {
      for (let nom of noms) vm.runInContext(fs.readFileSync(path.join(RACINE, "moteur", nom), "utf8"), contexte, { filename: nom });
    },
    XMLHttpRequest: class {
      open(methode, adresse) {
        this.adresse = adresse;
      }
      send() {
        let octets = fs.readFileSync(path.join(RACINE, "moteur", this.adresse));
        this.response = octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength);
      }
    },
  });
  vm.runInContext("var horloge = 0; Date.now = () => (horloge += 1000);", contexte);
  vm.runInContext(fs.readFileSync(path.join(RACINE, "moteur", "travail.js"), "utf8"), contexte, { filename: "travail.js" });
  let numero = 0;
  let demander = demande => {
    messages.length = 0;
    contexte.onmessage({ data: { numero: ++numero, seuil: 2.5, infos: { titre: "Livre inventé", fichier: "livre", version: "0", date: "1er janvier" }, ...demande } });
    return [...messages];
  };
  return { demander, contexte };
}

// Un seul fil pour tous les tests : les lexiques ne sont chargés qu'une fois.
const fil = donnees ? monterLeFil() : null;
const tampon = octets => octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength);
const paragraphes = Array.from({ length: 12 }, (_, rang) => `<p>Le jardinier numéro ${rang} arrosait les zinzolins et la bourrache, puis il rentrait.</p>`).join("");
const livre = () => fabriquerEpub(Array.from({ length: 30 }, (_, rang) => [`chapitre${rang}.xhtml`, page(`<h1>Chapitre ${rang}</h1>${paragraphes}`)]));

test("fil de travail : des nouvelles pendant la lecture de l'ePub, puis pendant l'analyse", options, () => {
  let messages = fil.demander({ genre: "epub", octets: tampon(livre()) });
  let dernier = messages[messages.length - 1];
  assert.strictEqual(dernier.type, "resultat", dernier.message);
  assert.ok(dernier.retenus >= 1);
  let parts = messages.filter(message => message.type === "suivi" && message.etape === "analyse").map(message => message.part);
  // La lecture de l'ePub occupe le premier cinquième de l'analyse : un message par fichier lu.
  let pendantLaLecture = parts.filter(part => part > 0 && part < 0.2);
  assert.ok(pendantLaLecture.length >= 25, `${pendantLaLecture.length} messages pendant la lecture de 30 fichiers`);
  // Puis la lecture des mots, paragraphe par paragraphe, et le classement, mot par mot.
  assert.ok(parts.filter(part => part > 0.2 && part < 0.44).length >= 100, "des nouvelles pendant la lecture des mots");
  assert.ok(parts.filter(part => part > 0.6 && part < 1).length >= 10, "des nouvelles pendant le classement");
  // L'avancement ne recule jamais.
  assert.deepStrictEqual(parts, [...parts].sort((un, autre) => un - autre));
});

test("fil de travail : au rythme de l'horloge, cinq messages d'avancement par seconde au plus", options, () => {
  // L'horloge n'avance plus que d'un millième de seconde par lecture de l'heure.
  vm.runInContext("Date.now = () => (horloge += 1);", fil.contexte);
  try {
    let messages = fil.demander({ genre: "epub", octets: tampon(livre()) });
    assert.strictEqual(messages[messages.length - 1].type, "resultat");
    let suivis = messages.filter(message => message.type === "suivi");
    let duree = vm.runInContext("horloge", fil.contexte);
    assert.ok(suivis.length <= 30, `${suivis.length} messages d'avancement pour une analyse brève`);
    assert.ok(duree > 0);
  }
  finally {
    vm.runInContext("Date.now = () => (horloge += 1000);", fil.contexte);
  }
});

test("fil de travail : rien n'est gardé en mémoire d'un livre au suivant, et la réponse reste la même", options, () => {
  let gardes = () => vm.runInContext(
    "Object.values(donnees.lexiques._memoire).reduce((somme, memoire) => somme + memoire.size, 0) + donnees.wiktionnaire._memoire.size", fil.contexte);
  let premiere = fil.demander({ genre: "epub", octets: tampon(livre()) }).pop();
  assert.strictEqual(gardes(), 0, "les réponses gardées pendant l'analyse sont oubliées après elle");
  let seconde = fil.demander({ genre: "epub", octets: tampon(livre()) }).pop();
  assert.deepStrictEqual(seconde.notes, premiere.notes);
  // Un livre refusé ne laisse rien non plus.
  let refus = fil.demander({ genre: "epub", octets: tampon(new Uint8Array([1, 2, 3])) }).pop();
  assert.strictEqual(refus.type, "erreur");
  assert.strictEqual(gardes(), 0);
});

test("fil de travail : un livre refusé reçoit une phrase, non une erreur imprévue", options, () => {
  let cas = [
    [new Uint8Array(Buffer.from("ceci n'est pas une archive")), "Ce fichier n'est pas un ePub lisible."],
    [fabriquerEpub([["a.xhtml", page("<p>" + " ".repeat(50 * 1024 * 1024) + "</p>")]]),
      "fichier trop volumineux dans l'archive (plus de 50 Mo une fois décompressé) : OEBPS/a.xhtml"],
  ];
  for (let [octets, attendu] of cas) {
    let reponse = fil.demander({ genre: "epub", octets: tampon(octets) }).pop();
    assert.strictEqual(reponse.type, "erreur");
    assert.strictEqual(reponse.attendue, true);
    assert.strictEqual(reponse.message, attendu);
  }
});

test("fil de travail : un PDF dont le début n'a pas pu être compté le dit dans ses remarques", options, () => {
  let texte = Array.from({ length: 6 }, (_, rang) => `Le jardinier numéro ${rang} arrosait les zinzolins et la bourrache, puis il rentrait chez lui pour la nuit.`).join("\f");
  let reponse = fil.demander({ genre: "pdf", texte, pages: 600, premierePage: 21, debutIncertain: 20 }).pop();
  assert.strictEqual(reponse.type, "resultat", reponse.message);
  assert.ok(reponse.avertissements.includes(
    "Ce PDF commence par plus de 20 pages sans texte, qui n'ont pas toutes été comptées : les pages indiquées peuvent être décalées."));
  // Sans ce doute, la remarque n'y est pas.
  reponse = fil.demander({ genre: "pdf", texte, pages: 6, premierePage: 1 }).pop();
  assert.ok(!reponse.avertissements.some(avertissement => avertissement.includes("peuvent être décalées")));
});
