/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* L'extension dans Zotero : entrée du menu des documents, lecture du fichier, lancement de
 * l'analyse dans un fil de travail, création de la note.
 *
 * Le livre est seulement lu. Rien ne sort de l'ordinateur : les lexiques sont dans
 * l'extension, et l'analyse ne fait aucun appel au réseau. */
var ZotMots = {
  id: null,
  rootURI: null,
  version: null,
  // Ce qui rend les fichiers de l'extension accessibles sous chrome://zotmots/content/ : un fil de
  // travail ne peut être lancé que depuis une telle adresse.
  paquet: null,
  textes: null,
  fil: null,
  // Demandes envoyées au fil de travail et restées sans réponse : numéro → { resoudre, rejeter, suivi }.
  attentes: new Map(),
  numero: 0,
  // Les extractions se suivent, une à la fois.
  file: Promise.resolve(),
  enAttente: 0,
  arrete: false,
  progressions: new Set(),

  SEUIL_PAR_DEFAUT: 2.5,
  GENRES: { "application/epub+zip": "epub", "application/pdf": "pdf" },
  // Délai, en millisecondes, avant que la fenêtre de progression se ferme d'elle-même.
  FERMETURE: 8000,

  demarrer({ id, rootURI, version }) {
    this.id = id;
    this.rootURI = rootURI;
    this.version = version;
    let demarrage = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Components.interfaces.amIAddonManagerStartup);
    this.paquet = demarrage.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [["content", "zotmots", "./"]]);
    this.textes = new Localization(["zotmots.ftl"], true);
    // Pour qui veut lancer une extraction depuis un script, et pour les contrôles.
    Zotero.ZotMots = this;
    Zotero.MenuManager.registerMenu({
      menuID: "zotmots-extraire",
      pluginID: id,
      target: "main/library/item",
      menus: [{
        menuType: "menuitem",
        l10nID: "zotmots-menu-extraire",
        onShowing: (evenement, contexte) => contexte.setVisible(this.cibles(contexte.items || []).length > 0),
        onCommand: (evenement, contexte) => this.extraire(contexte.items || [], contexte.menuElem?.ownerGlobal),
      }],
    });
  },

  arreter() {
    this.arrete = true;
    if (Zotero.ZotMots === this) delete Zotero.ZotMots;
    // L'entrée du menu est retirée par Zotero lui-même, qui la sait venir de cette extension.
    // Une extraction en cours s'arrête là : c'est dit, sans être consigné comme une erreur.
    let arret = new Error("L'extension a été arrêtée avant la fin de l'analyse.");
    arret.attendue = true;
    this.abandonner(arret);
    for (let progression of this.progressions) {
      try { progression.close(); }
      catch (erreur) { Zotero.logError(erreur); }
    }
    this.progressions.clear();
    for (let fenetre of Zotero.getMainWindows()) this.fermerFenetre(fenetre);
    this.paquet?.destruct();
    this.paquet = null;
  },

  // L'entrée du menu prend son libellé dans le fichier de textes de l'extension.
  ouvrirFenetre(fenetre) {
    fenetre.MozXULElement.insertFTLIfNeeded("zotmots.ftl");
  },

  fermerFenetre(fenetre) {
    fenetre.document.querySelector('link[href="zotmots.ftl"]')?.remove();
  },

  texte(cle, valeurs) {
    try { return this.textes.formatValueSync(cle, valeurs) ?? cle; }
    catch (erreur) {
      Zotero.logError(erreur);
      return cle;
    }
  },

  /* Le seuil de rareté réglé par l'utilisateur ; la valeur par défaut s'il n'est pas un nombre entre 0 et 7. */
  seuil() {
    let valeur = Number(String(Zotero.Prefs.get("extensions.zotmots.seuil", true) ?? "").replace(",", "."));
    return Number.isFinite(valeur) && valeur > 0 && valeur <= 7 ? valeur : this.SEUIL_PAR_DEFAUT;
  },

  /* Le fichier à lire pour un document : l'ePub d'abord, dont les repères de page et les italiques
   * sont plus sûrs que le texte tiré d'un PDF, sinon le premier PDF. */
  pieceDe(item) {
    let pieces = Zotero.Items.get(item.getAttachments()).filter(piece => piece.isFileAttachment() && this.GENRES[piece.attachmentContentType]);
    return pieces.find(piece => this.GENRES[piece.attachmentContentType] === "epub") || pieces[0] || null;
  },

  /* Ce que l'on peut analyser dans une sélection : { piece, parent } pour chaque fichier, sans doublon. */
  cibles(items) {
    let cibles = new Map();
    for (let item of items) {
      let piece = null;
      if (item.isRegularItem()) piece = this.pieceDe(item);
      else if (item.isFileAttachment() && this.GENRES[item.attachmentContentType]) piece = item;
      if (piece && !cibles.has(piece.id)) cibles.set(piece.id, { piece, parent: piece.parentItem || null });
    }
    return [...cibles.values()];
  },

  /* « Extraire les mots rares » : une note par document de la sélection. Rend, pour chaque document,
   * { piece, notes } ou { piece, erreur }. */
  extraire(items, fenetre) {
    let cibles = this.cibles(items);
    if (!cibles.length) return Promise.resolve([]);
    this.enAttente++;
    let tache = this.file.then(() => this.extraireLesCibles(cibles, fenetre));
    this.file = tache.catch(erreur => Zotero.logError(erreur)).then(() => {
      // Les lexiques occupent une centaine de mégaoctets : le fil de travail s'arrête quand plus rien n'attend.
      if (--this.enAttente === 0) this.fermerLeFil();
    });
    return tache;
  },

  async extraireLesCibles(cibles, fenetre) {
    if (this.arrete) return [];
    let progression = new Zotero.ProgressWindow({ window: fenetre && !fenetre.closed ? fenetre : null, closeOnClick: true });
    this.progressions.add(progression);
    progression.changeHeadline(this.texte("zotmots-titre"));
    progression.show();
    let bilans = [];
    try {
      for (let cible of cibles) {
        if (this.arrete) break;
        let ligne = new progression.ItemProgress(cible.piece.getItemTypeIconName(), "");
        bilans.push(await this.traiter(cible, ligne, progression));
      }
      // Une seule note créée : la montrer.
      let notes = bilans.flatMap(bilan => bilan.notes || []);
      if (notes.length === 1 && fenetre && !fenetre.closed) {
        try { await fenetre.ZoteroPane.selectItem(notes[0].id); }
        catch (erreur) { Zotero.logError(erreur); }
      }
    }
    finally {
      progression.startCloseTimer(this.FERMETURE);
      this.progressions.delete(progression);
    }
    return bilans;
  },

  async traiter({ piece, parent }, ligne, progression) {
    let titre = (parent || piece).getDisplayTitle() || piece.attachmentFilename || "";
    let etape = (cle, part) => {
      ligne.setText(this.texte(cle, { titre }));
      ligne.setProgress(Math.round(part * 100));
    };
    try {
      if (!Zotero.Libraries.get(piece.libraryID).editable) throw new this.Refus("zotmots-erreur-lecture-seule");
      etape("zotmots-lecture", 0.02);
      let chemin = await piece.getFilePathAsync();
      if (!chemin) throw new this.Refus("zotmots-erreur-fichier-absent");
      let genre = this.GENRES[piece.attachmentContentType];
      let demande = {
        genre,
        seuil: this.seuil(),
        infos: { titre, fichier: PathUtils.filename(chemin), version: this.version, date: new Date().toLocaleDateString("fr-FR") },
      };
      let transferts = [];
      if (genre === "epub") {
        demande.octets = (await IOUtils.read(chemin)).buffer;
        transferts.push(demande.octets);
      }
      else {
        Object.assign(demande, await this.texteDuPdf(piece));
        demande.infos.precision = "les pages indiquées sont les rangs des pages dans le fichier";
      }
      let resultat = await this.demander(demande, transferts, (nom, part) => {
        if (nom === "preparation") etape("zotmots-preparation", 0.05 + 0.35 * part);
        else etape("zotmots-analyse", 0.4 + 0.5 * part);
      });
      etape("zotmots-ecriture", 0.95);
      let notes = await this.creerLesNotes(piece, parent, resultat.notes);
      ligne.setText(this.texte("zotmots-fini", { titre, mots: resultat.retenus, notes: notes.length }));
      ligne.setProgress(100);
      if (resultat.avertissements.length) progression.addDescription(this.texte("zotmots-fini-avec-avertissements"));
      return { piece, notes, retenus: resultat.retenus, ecartes: resultat.ecartes, avertissements: resultat.avertissements };
    }
    catch (erreur) {
      // Une erreur prévue porte son message en français ; une autre est consignée, et l'on dit où la lire.
      let message;
      if (erreur instanceof this.Refus) message = this.texte(erreur.cle);
      // Le message du lecteur d'ePub ou de PDF est une phrase : ici il suit le titre du document.
      else if (erreur?.attendue) message = erreur.message.charAt(0).toLowerCase() + erreur.message.slice(1);
      else {
        Zotero.logError(erreur);
        message = this.texte("zotmots-erreur-imprevue");
      }
      ligne.setText(this.texte("zotmots-erreur", { titre, message }));
      ligne.setError();
      return { piece, erreur: message };
    }
  },

  /* Le texte d'un PDF : { texte, pages, premierePage }.
   *
   * L'index de Zotero ne couvre que les cent premières pages d'un PDF : le fichier est relu ici en entier.
   * Zotero rend le texte page par page, mais sans les pages vides du début ni celles de la fin :
   * celles du début sont comptées, pour que le rang de chaque page reste juste. */
  async texteDuPdf(piece) {
    let lu;
    try { lu = await Zotero.PDFWorker.getFullText(piece.id, null, true); }
    catch (erreur) {
      Zotero.logError(erreur);
      throw new this.Refus("zotmots-erreur-pdf");
    }
    let texte = String(lu?.text ?? "");
    let pages = Number.isInteger(lu?.totalPages) ? lu.totalPages : null;
    let videsAuDebut = 0;
    if (texte && pages !== null) {
      let manquantes = pages - texte.split("\f").length;
      try {
        for (; videsAuDebut < manquantes; videsAuDebut++) {
          let page = await Zotero.PDFWorker.getFullText(piece.id, [videsAuDebut], true);
          if (String(page?.text ?? "").trim()) break;
        }
      }
      catch (erreur) {
        Zotero.logError(erreur);
        videsAuDebut = 0;
      }
    }
    return { texte, pages, premierePage: videsAuDebut + 1 };
  },

  /* Crée les notes : sous le document, ou, pour un fichier sans document parent, à côté de lui
   * (mêmes collections) et liées à lui, car une note ne peut pas être rangée sous un fichier. */
  async creerLesNotes(piece, parent, textes) {
    let notes = [];
    await Zotero.DB.executeTransaction(async () => {
      for (let texte of textes) {
        let note = new Zotero.Item("note");
        note.libraryID = piece.libraryID;
        if (parent) note.parentID = parent.id;
        else {
          note.setCollections(piece.getCollections());
          note.addRelatedItem(piece);
        }
        note.setNote(texte);
        await note.save();
        notes.push(note);
      }
      if (!parent) {
        for (let note of notes) piece.addRelatedItem(note);
        await piece.save({ skipDateModifiedUpdate: true });
      }
    });
    return notes;
  },

  // ---- Le fil de travail ----

  demander(demande, transferts, suivi) {
    if (!this.fil) {
      this.fil = new ChromeWorker("chrome://zotmots/content/moteur/travail.js");
      this.fil.onmessage = evenement => this.recevoir(evenement.data);
      this.fil.onerror = evenement => {
        evenement.preventDefault?.();
        this.abandonner(new Error(`${evenement.message} (${evenement.filename}:${evenement.lineno})`));
      };
    }
    return new Promise((resoudre, rejeter) => {
      let numero = ++this.numero;
      this.attentes.set(numero, { resoudre, rejeter, suivi });
      this.fil.postMessage({ ...demande, numero }, transferts);
    });
  },

  recevoir(message) {
    let attente = this.attentes.get(message.numero);
    if (!attente) return;
    if (message.type === "suivi") {
      attente.suivi?.(message.etape, message.part);
      return;
    }
    this.attentes.delete(message.numero);
    if (message.type === "resultat") attente.resoudre(message);
    else {
      let erreur = new Error(message.message);
      erreur.attendue = !!message.attendue;
      if (message.pile) erreur.stack = message.pile;
      attente.rejeter(erreur);
    }
  },

  fermerLeFil() {
    this.fil?.terminate();
    this.fil = null;
  },

  /* Le fil de travail ne répondra plus : les demandes en cours échouent. */
  abandonner(erreur) {
    this.fermerLeFil();
    for (let attente of this.attentes.values()) attente.rejeter(erreur);
    this.attentes.clear();
  },

  /* Une erreur prévue, dite à l'utilisateur par le texte dont elle porte la clé. */
  Refus: class extends Error {
    constructor(cle) {
      super(cle);
      this.cle = cle;
    }
  },
};
