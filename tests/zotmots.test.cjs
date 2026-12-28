/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* zotmots.js, chargé hors de Zotero avec un Zotero factice : ce que l'extension fait d'un fichier
 * trop gros, d'une analyse qui ne donne plus de nouvelles, d'un arrêt en cours d'extraction et
 * d'un PDF qui commence par des pages sans texte. Aucun livre n'est lu : le fil de travail est
 * factice lui aussi, et répond ce que chaque test lui fait répondre. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { RACINE } = require("./aides.cjs");

// Les textes de zotmots.ftl qui tiennent sur une ligne : « clé = texte », où « { $nom } » est une valeur.
const TEXTES = new Map();
for (let ligne of fs.readFileSync(path.join(RACINE, "locale", "fr", "zotmots.ftl"), "utf8").split("\n")) {
  let trouve = /^([a-z-]+) = (.+)$/.exec(ligne);
  if (trouve) TEXTES.set(trouve[1], trouve[2]);
}

// Laisse passer ce qui attend : promesses réalisées et rappels en file.
const souffler = async (fois = 20) => {
  for (let rang = 0; rang < fois; rang++) await new Promise(suite => setImmediate(suite));
};

/* Monte l'extension dans un Zotero factice. « options » : { taille (celle que le disque annonce
 * pour le fichier), lire (ce qui se passe à la lecture du fichier), pagesDuPdf (le texte de chaque
 * page du PDF), sonde (appelé à chaque lecture du PDF) }.
 * Rend { ZotMots, journal } : le journal note ce que l'extension a fait. */
function monter(options = {}) {
  let journal = { lignes: [], fenetres: [], fils: [], minuteries: [], notes: [], erreurs: [], lectures: [], sondes: [] };
  // Une fenêtre de progression, et ses lignes : une ligne refuse d'être touchée une fois la fenêtre fermée.
  class Fenetre {
    constructor() {
      let fenetre = this;
      this.fermee = false;
      this.descriptions = [];
      this.ItemProgress = class {
        constructor(icone, texte) {
          this.texte = texte;
          this.part = 0;
          this.enErreur = false;
          journal.lignes.push(this);
        }
        _verifier() {
          if (fenetre.fermee) throw new Error("fenêtre de progression fermée");
        }
        setText(texte) {
          this._verifier();
          this.texte = texte;
        }
        setProgress(part) {
          this._verifier();
          this.part = part;
        }
        setError() {
          this._verifier();
          this.enErreur = true;
        }
      };
      journal.fenetres.push(this);
    }
    changeHeadline() {}
    show() {}
    addDescription(texte) {
      this.descriptions.push(texte);
    }
    startCloseTimer() {}
    close() {
      this.fermee = true;
    }
  }
  // Le fil de travail : il note les demandes, et ne répond que si le test le fait répondre.
  class Fil {
    constructor(adresse) {
      this.adresse = adresse;
      this.demandes = [];
      this.arrete = false;
      journal.fils.push(this);
    }
    postMessage(demande) {
      this.demandes.push(demande);
    }
    terminate() {
      this.arrete = true;
    }
    repondre(message) {
      if (!this.arrete) this.onmessage({ data: { numero: this.demandes[this.demandes.length - 1].numero, ...message } });
    }
    reussir() {
      this.repondre({ type: "resultat", notes: ["<p>note</p>"], retenus: 3, ecartes: 1, avertissements: [], statistiques: {}, titre: "" });
    }
  }
  // Une minuterie de Firefox : elle ne sonne que si le test la fait sonner.
  class Minuterie {
    constructor() {
      this.active = false;
      journal.minuteries.push(this);
    }
    initWithCallback(rappel, delai, type) {
      Object.assign(this, { rappel, delai, type, active: true });
    }
    cancel() {
      this.active = false;
    }
    sonner() {
      if (this.active) this.rappel.notify(this);
    }
  }
  let Zotero = {
    logError: erreur => journal.erreurs.push(erreur),
    debug: () => {},
    Prefs: { get: () => "2.5" },
    Libraries: { get: () => ({ editable: true }) },
    Items: { get: identifiants => identifiants },
    ProgressWindow: Fenetre,
    MenuManager: { registerMenu: () => true },
    getMainWindows: () => [],
    DB: { executeTransaction: action => action() },
    Item: class {
      setNote(texte) {
        this.texte = texte;
      }
      setCollections() {}
      addRelatedItem() {}
      async save() {
        journal.notes.push(this);
      }
    },
    PDFWorker: {
      // Comme Zotero : tout le texte sans les pages vides du début ni de la fin, ou les seules pages demandées.
      async getFullText(identifiant, pages) {
        journal.sondes.push(pages);
        await options.sonde?.(pages);
        let textes = options.pagesDuPdf;
        if (pages) return { text: pages.map(rang => textes[rang] ?? "").join("\f"), totalPages: textes.length };
        let premiere = textes.findIndex(texte => texte.trim()), derniere = textes.findLastIndex(texte => texte.trim());
        return { text: premiere < 0 ? "" : textes.slice(premiere, derniere + 1).join("\f"), totalPages: textes.length };
      },
    },
  };
  let contexte = vm.createContext({
    Zotero,
    console,
    Services: { io: { newURI: adresse => adresse } },
    Components: {
      classes: {
        "@mozilla.org/addons/addon-manager-startup;1": { getService: () => ({ registerChrome: () => ({ destruct() {} }) }) },
        "@mozilla.org/timer;1": { createInstance: () => new Minuterie() },
      },
      interfaces: { amIAddonManagerStartup: {}, nsITimer: { TYPE_ONE_SHOT: 0, TYPE_REPEATING_SLACK: 1 } },
    },
    ChromeWorker: Fil,
    IOUtils: {
      stat: async chemin => ({ size: options.taille ?? 1000 }),
      read: async chemin => {
        journal.lectures.push(chemin);
        await options.lire?.();
        return new Uint8Array(8);
      },
    },
    PathUtils: { filename: chemin => chemin.slice(chemin.lastIndexOf("/") + 1) },
    Localization: class {
      formatValueSync(cle, valeurs = {}) {
        return TEXTES.has(cle) ? TEXTES.get(cle).replace(/\{ \$(\w+) \}/g, (_, nom) => String(valeurs[nom])) : null;
      }
    },
  });
  vm.runInContext(fs.readFileSync(path.join(RACINE, "zotmots.js"), "utf8"), contexte, { filename: "zotmots.js" });
  let ZotMots = contexte.ZotMots;
  ZotMots.demarrer({ id: "zotmots@essai", rootURI: "jar:file:///zotmots.xpi!/", version: "0.0.0" });
  return { ZotMots, journal };
}

// Un fichier joint factice, sans document parent.
function piece(identifiant, genre = "epub") {
  return {
    id: identifiant, libraryID: 1, parentItem: null,
    attachmentContentType: genre === "epub" ? "application/epub+zip" : "application/pdf",
    attachmentFilename: `livre${identifiant}.${genre}`,
    isRegularItem: () => false, isFileAttachment: () => true,
    getDisplayTitle: () => `Livre ${identifiant}`, getItemTypeIconName: () => "attachmentEPUB",
    getFilePathAsync: async () => `/livres/livre${identifiant}.${genre}`,
    getCollections: () => [], addRelatedItem() {}, save: async () => {},
  };
}

// La minuterie en marche, s'il y en a une.
const veille = journal => journal.minuteries.find(minuterie => minuterie.active);

test("Zotero : un ePub de taille ordinaire est lu, analysé, et donne sa note", async () => {
  let { ZotMots, journal } = monter();
  let tache = ZotMots.extraire([piece(1)]);
  await souffler();
  assert.strictEqual(journal.fils.length, 1);
  journal.fils[0].repondre({ type: "suivi", etape: "analyse", part: 0.5 });
  assert.strictEqual(journal.lignes[0].texte, "Livre 1 : recherche des mots rares…");
  journal.fils[0].reussir();
  let bilans = await tache;
  assert.strictEqual(bilans.length, 1);
  assert.strictEqual(bilans[0].retenus, 3);
  assert.strictEqual(journal.notes.length, 1);
  assert.deepStrictEqual(journal.erreurs, []);
  await souffler();
  // Plus rien n'attend : le fil est arrêté, et plus aucune minuterie ne tourne.
  assert.ok(journal.fils[0].arrete);
  assert.strictEqual(veille(journal), undefined);
});

test("Zotero : un ePub de plus de 500 Mo est refusé avant d'être lu", { timeout: 10000 }, async () => {
  let { ZotMots, journal } = monter({ taille: 500 * 1024 * 1024 + 1 });
  let bilans = await ZotMots.extraire([piece(1)]);
  assert.deepStrictEqual(journal.lectures, []);
  assert.strictEqual(journal.fils.length, 0);
  assert.strictEqual(bilans[0].erreur, "le fichier est trop volumineux pour être analysé (plus de 500 Mo).");
  assert.strictEqual(journal.lignes[0].texte, "Livre 1 : le fichier est trop volumineux pour être analysé (plus de 500 Mo).");
  assert.ok(journal.lignes[0].enErreur);
  assert.deepStrictEqual(journal.erreurs, []);
  // À la limite juste, le fichier est lu.
  ({ ZotMots, journal } = monter({ taille: 500 * 1024 * 1024 }));
  let tache = ZotMots.extraire([piece(1)]);
  await souffler();
  assert.deepStrictEqual(journal.lectures, ["/livres/livre1.epub"]);
  journal.fils[0].reussir();
  await tache;
});

test("Zotero : une analyse sans nouvelles est arrêtée, c'est dit, et la suite de la file passe", { timeout: 10000 }, async () => {
  let { ZotMots, journal } = monter();
  let tache = ZotMots.extraire([piece(1), piece(2)]);
  await souffler();
  let premier = journal.fils[0];
  assert.strictEqual(premier.demandes.length, 1);
  // Une minuterie veille, à raison d'un contrôle par minute.
  let minuterie = veille(journal);
  assert.ok(minuterie, "une minuterie veille pendant l'analyse");
  assert.strictEqual(minuterie.delai, 60000);
  // Deux contrôles sans nouvelles : rien encore. Des nouvelles, et le compte repart.
  minuterie.sonner();
  minuterie.sonner();
  premier.repondre({ type: "suivi", etape: "analyse", part: 0.1 });
  minuterie.sonner();
  minuterie.sonner();
  await souffler();
  assert.ok(!premier.arrete, "deux contrôles sans nouvelles ne suffisent pas");
  // Le troisième contrôle de suite sans nouvelles arrête le fil.
  minuterie.sonner();
  await souffler();
  assert.ok(premier.arrete, "le fil qui ne répond plus est arrêté");
  assert.strictEqual(journal.lignes[0].texte, "Livre 1 : l'analyse ne donnait plus de nouvelles depuis plus de deux minutes et a été arrêtée.");
  assert.ok(journal.lignes[0].enErreur);
  // Le livre suivant passe, dans un nouveau fil.
  assert.strictEqual(journal.fils.length, 2);
  assert.strictEqual(journal.fils[1].demandes.length, 1);
  // Un message tardif du fil arrêté ne compte plus.
  premier.onmessage({ data: { numero: premier.demandes[0].numero, type: "resultat", notes: ["<p>trop tard</p>"], retenus: 1, ecartes: 0, avertissements: [] } });
  journal.fils[1].reussir();
  let bilans = await tache;
  assert.strictEqual(bilans[0].erreur, "l'analyse ne donnait plus de nouvelles depuis plus de deux minutes et a été arrêtée.");
  assert.strictEqual(bilans[1].retenus, 3);
  assert.strictEqual(journal.notes.length, 1);
  assert.strictEqual(journal.notes[0].texte, "<p>note</p>");
  await souffler();
  assert.strictEqual(veille(journal), undefined, "plus de minuterie quand plus rien n'attend");
});

test("Zotero : après l'arrêt de l'extension, rien ne continue ni ne touche aux fenêtres fermées", { timeout: 10000 }, async () => {
  // Arrêt pendant la lecture du fichier : aucun fil de travail n'est lancé ensuite.
  let monte = monter({ lire: () => monte.ZotMots.arreter() });
  let bilans = await monte.ZotMots.extraire([piece(1), piece(2)]);
  assert.strictEqual(monte.journal.fils.length, 0, "aucun fil de travail après l'arrêt");
  assert.strictEqual(monte.journal.notes.length, 0);
  assert.strictEqual(bilans.length, 1);
  assert.ok(bilans[0].erreur);
  assert.deepStrictEqual(monte.journal.erreurs, []);

  // Arrêt pendant l'analyse : la demande est abandonnée, sans erreur consignée.
  monte = monter();
  let tache = monte.ZotMots.extraire([piece(1)]);
  await souffler();
  assert.strictEqual(monte.journal.fils[0].demandes.length, 1);
  monte.ZotMots.arreter();
  bilans = await tache;
  await souffler();
  assert.ok(monte.journal.fils[0].arrete);
  assert.strictEqual(veille(monte.journal), undefined);
  assert.strictEqual(monte.journal.notes.length, 0);
  assert.deepStrictEqual(monte.journal.erreurs, []);

  // Arrêt pendant la lecture d'un PDF : les pages suivantes ne sont pas demandées.
  monte = monter({
    pagesDuPdf: ["", "", "", "", "Texte.", ""],
    sonde: pages => {
      if (pages) monte.ZotMots.arreter();
    },
  });
  await monte.ZotMots.extraire([piece(1, "pdf")]);
  assert.strictEqual(monte.journal.sondes.length, 2, "une seule page demandée après le texte entier");
  assert.strictEqual(monte.journal.fils.length, 0);
  assert.deepStrictEqual(monte.journal.erreurs, []);
});

test("Zotero : les pages vides du début d'un PDF se comptent en peu de lectures", { timeout: 10000 }, async () => {
  // Trois pages vides, puis du texte coupé de pages blanches : les pages sont demandées une à une.
  let monte = monter({ pagesDuPdf: ["", "", "", "Un.", "", "Deux.", ""] });
  let tache = monte.ZotMots.extraire([piece(1, "pdf")]);
  await souffler();
  let demande = monte.journal.fils[0].demandes[0];
  assert.strictEqual(demande.premierePage, 4);
  assert.strictEqual(demande.pages, 7);
  assert.strictEqual(demande.debutIncertain, undefined);
  assert.strictEqual(JSON.stringify(monte.journal.sondes), "[null,[0],[1],[2],[3]]");
  monte.journal.fils[0].reussir();
  await tache;

  // Quatre cents pages vides devant un texte sans page blanche : une recherche par moitiés.
  monte = monter({ pagesDuPdf: [...new Array(400).fill(""), ...new Array(2600).fill("Du texte.")] });
  tache = monte.ZotMots.extraire([piece(1, "pdf")]);
  await souffler(60);
  demande = monte.journal.fils[0].demandes[0];
  assert.strictEqual(demande.premierePage, 401);
  assert.ok(monte.journal.sondes.length <= 12, `${monte.journal.sondes.length} lectures du PDF`);
  assert.ok(monte.journal.sondes.slice(1).every(pages => pages.length === 1), "une page à la fois");
  monte.journal.fils[0].reussir();
  await tache;

  // Cinq cents pages vides devant un texte coupé de pages blanches : on s'arrête à vingt, et on le dit.
  monte = monter({ pagesDuPdf: [...new Array(500).fill(""), "Un.", "", "Deux."] });
  tache = monte.ZotMots.extraire([piece(1, "pdf")]);
  await souffler(60);
  demande = monte.journal.fils[0].demandes[0];
  assert.strictEqual(monte.journal.sondes.length, 21);
  assert.strictEqual(demande.premierePage, 21);
  assert.strictEqual(demande.debutIncertain, 20);
  monte.journal.fils[0].reussir();
  await tache;
});

test("Zotero : le refus d'un livre reste une phrase courte, même s'il cite un nom de fichier démesuré", { timeout: 10000 }, async () => {
  let { ZotMots, journal } = monter();
  let tache = ZotMots.extraire([piece(1)]);
  await souffler();
  // Dans une archive, un nom de fichier peut tenir soixante-cinq mille octets.
  journal.fils[0].repondre({ type: "erreur", attendue: true, message: "Fichier tronqué dans l'archive : " + "a".repeat(65000), pile: "" });
  let bilans = await tache;
  assert.ok(bilans[0].erreur.startsWith("fichier tronqué dans l'archive : aaaa"), bilans[0].erreur.slice(0, 80));
  assert.ok(bilans[0].erreur.length <= 301 && bilans[0].erreur.endsWith("a…"), String(bilans[0].erreur.length));
  assert.strictEqual(journal.lignes[0].texte, "Livre 1 : " + bilans[0].erreur);
  assert.ok(journal.lignes[0].enErreur);
  // Un refus ordinaire est montré en entier.
  ({ ZotMots, journal } = monter());
  tache = ZotMots.extraire([piece(1)]);
  await souffler();
  journal.fils[0].repondre({ type: "erreur", attendue: true, message: "Archive trop volumineuse : plus de 200 Mo à lire une fois décompressée", pile: "" });
  assert.strictEqual((await tache)[0].erreur, "archive trop volumineuse : plus de 200 Mo à lire une fois décompressée");
});
