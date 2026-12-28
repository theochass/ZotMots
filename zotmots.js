/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* L'extension dans Zotero : entrée du menu des documents, lecture du fichier, lancement de
 * l'analyse dans un fil de travail, création de la note.
 *
 * Le livre est seulement lu. Rien ne sort de l'ordinateur : les lexiques sont dans
 * l'extension, et l'analyse ne fait aucun appel au réseau.
 *
 * Ce fichier est chargé par bootstrap.js, qui appelle demarrer, arreter, ouvrirFenetre et
 * fermerFenetre. Il est le seul à toucher à Zotero : le moteur (dossier moteur/) ne connaît que
 * des octets et du texte, et tourne dans un fil de travail (moteur/travail.js) avec lequel on
 * n'échange que des messages. Les textes montrés à l'utilisateur sont dans locale/fr/zotmots.ftl. */
var ZotMots = {
  // L'identifiant, l'adresse du paquet et la version de l'extension, donnés par Zotero au démarrage.
  id: null,
  rootURI: null,
  version: null,
  // Ce qui rend les fichiers de l'extension accessibles sous chrome://zotmots/content/ : un fil de
  // travail ne peut être lancé que depuis une telle adresse.
  paquet: null,
  // Les textes de zotmots.ftl, pour les messages de la fenêtre de progression.
  textes: null,
  // Le fil de travail : créé à la première demande, arrêté dès que plus aucune extraction n'attend.
  fil: null,
  // Demandes envoyées au fil de travail et restées sans réponse : numéro → { resoudre, rejeter, suivi,
  // silences }, où « silences » compte les contrôles de la veille passés sans message du fil.
  attentes: new Map(),
  // La minuterie qui veille sur le fil de travail tant qu'une demande attend ; null sinon.
  veille: null,
  // Numéro de la dernière demande envoyée au fil de travail.
  numero: 0,
  // Les extractions se suivent, une à la fois : « file » est la promesse qui se réalise à la fin de
  // la dernière extraction demandée, « enAttente » le nombre d'extractions demandées et non finies.
  file: Promise.resolve(),
  enAttente: 0,
  // Vrai dès que l'extension s'arrête : plus aucune extraction ne commence.
  arrete: false,
  // Les fenêtres de progression dont l'extraction n'est pas finie, pour les fermer à l'arrêt.
  progressions: new Set(),

  // Seuil de rareté quand la préférence est illisible : le même que dans prefs.js et moteur/score.js.
  SEUIL_PAR_DEFAUT: 2.5,
  // Les fichiers lus, reconnus au type que Zotero a noté pour la pièce jointe, et le nom du lecteur
  // qui leur correspond dans le fil de travail.
  GENRES: { "application/epub+zip": "epub", "application/pdf": "pdf" },
  // Délai, en millisecondes, avant que la fenêtre de progression se ferme d'elle-même.
  FERMETURE: 8000,
  /* Taille au-delà de laquelle un ePub n'est pas lu, en octets. Le fichier est lu d'un bloc en
   * mémoire, images comprises : les plus lourds des livres illustrés pèsent quelques centaines de
   * mégaoctets, et 500 Mo laissent passer tous les livres ordinaires sans risquer d'épuiser la mémoire
   * de Zotero. Le texte lui-même est borné de plus près, dans moteur/zip.js. */
  TAILLE_MAXIMALE: 500 * 1024 * 1024,
  /* La veille du fil de travail : un contrôle toutes les VEILLE millisecondes ; au contrôle qui suit
   * SILENCES contrôles sans aucun message, l'analyse est arrêtée, soit entre deux et trois minutes
   * de silence. Le fil donne des nouvelles à chaque fichier du livre qu'il lit, à chaque paragraphe
   * dont il lit les mots, puis à chaque mot qu'il classe, cinq fois par seconde au plus : un tel
   * silence ne se produit que s'il s'enlise dans un seul fichier, un seul paragraphe ou un seul mot
   * d'un livre mal fait.
   * Compter des contrôles, plutôt que mesurer le temps écoulé, évite d'arrêter une analyse parce
   * que l'ordinateur a dormi : au réveil, un seul contrôle a lieu. */
  VEILLE: 60000,
  SILENCES: 2,
  // Le nombre de pages d'un PDF demandées une à une pour trouver la première qui a du texte (voir texteDuPdf).
  SONDES: 20,
  // Longueur au-delà de laquelle le message d'un refus est abrégé dans la fenêtre de progression : il
  // peut citer un nom de fichier de l'archive, que le format zip laisse aller à 65 535 octets.
  MESSAGE: 300,

  /* Démarrage : rend les fichiers de l'extension accessibles par une adresse chrome://, charge ses
   * textes et inscrit l'entrée « Extraire les mots rares » dans le menu des documents. */
  demarrer({ id, rootURI, version }) {
    this.id = id;
    this.rootURI = rootURI;
    this.version = version;
    // Ce service de Firefox inscrit le dossier du paquet sous chrome://zotmots/content/. Ce qu'il rend
    // sert à défaire l'inscription à l'arrêt (voir arreter).
    let demarrage = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
      .getService(Components.interfaces.amIAddonManagerStartup);
    this.paquet = demarrage.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [["content", "zotmots", "./"]]);
    // Zotero a déjà déclaré le dossier locale/ de l'extension parmi ses sources de textes. Le second
    // argument demande une lecture immédiate, sans laquelle formatValueSync ne peut pas servir.
    this.textes = new Localization(["zotmots.ftl"], true);
    // Pour qui veut lancer une extraction depuis un script, et pour les contrôles.
    Zotero.ZotMots = this;
    // Zotero ajoute lui-même l'entrée au menu contextuel des documents, dans chaque fenêtre, et lui
    // donne le libellé « l10nID » de zotmots.ftl. « onShowing » est appelé à chaque ouverture du menu :
    // l'entrée n'est montrée que si la sélection (« contexte.items ») contient un ePub ou un PDF.
    // « onCommand » reçoit la même sélection, et la fenêtre où le menu a été ouvert.
    Zotero.MenuManager.registerMenu({
      menuID: "zotmots-extraire",
      pluginID: id,
      target: "main/library/item",
      menus: [{
        menuType: "menuitem",
        l10nID: "zotmots-menu-extraire",
        onShowing: (evenement, contexte) => contexte.setVisible(this.cibles(contexte.items || []).length > 0),
        onCommand: (evenement, contexte) => this.extraire(contexte.items || [], contexte.menuElem?.ownerDocument?.defaultView),
      }],
    });
  },

  /* Arrêt de l'extension (désactivation, mise à jour, désinstallation) : plus rien ne commence,
   * l'extraction en cours est abandonnée, les fenêtres de progression sont fermées, et ce que
   * demarrer et ouvrirFenetre ont inscrit dans Zotero est défait. */
  arreter() {
    this.arrete = true;
    if (Zotero.ZotMots === this) delete Zotero.ZotMots;
    // L'entrée du menu est retirée par Zotero lui-même, qui la sait venir de cette extension.
    // Une extraction en cours s'arrête là : c'est dit, sans être consigné comme une erreur.
    this.abandonner(this.interruption());
    for (let progression of this.progressions) {
      try { progression.close(); }
      catch (erreur) { Zotero.logError(erreur); }
    }
    this.progressions.clear();
    for (let fenetre of Zotero.getMainWindows()) this.fermerFenetre(fenetre);
    // Après « destruct », les adresses chrome://zotmots/ n'existent plus : un fil de travail ne
    // pourrait plus être lancé.
    this.paquet?.destruct();
    this.paquet = null;
  },

  // L'erreur que reçoit une extraction interrompue par l'arrêt de l'extension : prévue, elle porte
  // sa phrase et n'est pas consignée.
  interruption() {
    let erreur = new Error("L'extension a été arrêtée avant la fin de l'analyse.");
    erreur.attendue = true;
    return erreur;
  },

  /* À appeler après chaque attente (await) d'une extraction : pendant qu'elle attendait, l'extension
   * a pu être arrêtée. Rien ne doit alors continuer : ni lecture, ni fil de travail, ni note. */
  continuer() {
    if (this.arrete) throw this.interruption();
  },

  /* Prépare une fenêtre principale. L'entrée du menu prend son libellé dans le fichier de textes
   * de l'extension : il faut pour cela lier ce fichier au document de la fenêtre, ce que fait
   * insertFTLIfNeeded en y ajoutant un élément <link>, une seule fois. */
  ouvrirFenetre(fenetre) {
    fenetre.MozXULElement.insertFTLIfNeeded("zotmots.ftl");
  },

  // Retire d'une fenêtre le lien vers le fichier de textes, posé par ouvrirFenetre.
  fermerFenetre(fenetre) {
    fenetre.document.querySelector('link[href="zotmots.ftl"]')?.remove();
  },

  /* Le texte de zotmots.ftl qui porte cette clé, composé avec ces valeurs ({ titre, mots… }).
   * Si le texte manque ou ne peut pas être composé, la clé elle-même est rendue. */
  texte(cle, valeurs) {
    try { return this.textes.formatValueSync(cle, valeurs) ?? cle; }
    catch (erreur) {
      Zotero.logError(erreur);
      return cle;
    }
  },

  /* Le seuil de rareté réglé par l'utilisateur ; la valeur par défaut s'il n'est pas un nombre entre 0 et 7.
   * La préférence est un texte (voir prefs.js), écrit avec un point ou une virgule. Le second
   * argument de Zotero.Prefs.get dit que le nom de la préférence est donné en entier. */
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

  /* Ce que l'on peut analyser dans une sélection : { piece, parent } pour chaque fichier, sans doublon.
   * Un document donne le fichier choisi par pieceDe ; un fichier ePub ou PDF sélectionné lui-même est
   * pris tel quel ; tout le reste (notes, liens, autres fichiers) est ignoré. « parent » est null
   * pour un fichier sans document parent. Appelé à chaque ouverture du menu : rien n'est lu sur le disque. */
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
   * { piece, notes } ou { piece, erreur }.
   *
   * « fenetre » : la fenêtre d'où vient la commande ; elle peut manquer. La promesse rendue est celle
   * de cette demande ; « file » avance, elle, même si la demande échoue, pour que les suivantes passent. */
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

  /* Traite les cibles l'une après l'autre et montre l'avancement dans une fenêtre de progression de
   * Zotero, une ligne par document. Rend la liste des bilans de traiter ; elle est vide, ou
   * incomplète, si l'extension s'arrête entre-temps. */
  async extraireLesCibles(cibles, fenetre) {
    if (this.arrete) return [];
    // La fenêtre de progression s'affiche au bas de la fenêtre donnée ; sans fenêtre, Zotero choisit.
    // Un clic la ferme, sans arrêter l'extraction.
    let progression = new Zotero.ProgressWindow({ window: fenetre && !fenetre.closed ? fenetre : null, closeOnClick: true });
    this.progressions.add(progression);
    progression.changeHeadline(this.texte("zotmots-titre"));
    progression.show();
    let bilans = [];
    try {
      for (let cible of cibles) {
        if (this.arrete) break;
        // Une ligne par document, avec l'icône que Zotero donne à ce type de fichier.
        let ligne = new progression.ItemProgress(cible.piece.getItemTypeIconName(), "");
        bilans.push(await this.traiter(cible, ligne, progression));
      }
      // Une seule note créée : la montrer.
      let notes = bilans.flatMap(bilan => bilan.notes || []);
      if (notes.length === 1 && fenetre && !fenetre.closed && !this.arrete) {
        try { await fenetre.ZoteroPane.selectItem(notes[0].id); }
        catch (erreur) { Zotero.logError(erreur); }
      }
    }
    // Finie ou non, l'extraction laisse la fenêtre de progression se fermer d'elle-même. À l'arrêt
    // de l'extension, la fenêtre est déjà fermée.
    finally {
      if (!this.arrete) progression.startCloseTimer(this.FERMETURE);
      this.progressions.delete(progression);
    }
    return bilans;
  },

  /* L'extraction d'un fichier : le lire, le faire analyser par le fil de travail, créer les notes.
   * « ligne » : la ligne de ce document dans la fenêtre de progression.
   * Ne lève pas d'erreur : rend { piece, notes, retenus, ecartes, avertissements }, ou
   * { piece, erreur } avec le message montré à l'utilisateur.
   *
   * Après chaque attente, « continuer » vérifie que l'extension n'a pas été arrêtée entre-temps ;
   * une fois arrêtée, plus rien n'est écrit dans la fenêtre de progression, qui est fermée. */
  async traiter({ piece, parent }, ligne, progression) {
    let titre = (parent || piece).getDisplayTitle() || piece.attachmentFilename || "";
    // Montre l'étape en cours (une clé de zotmots.ftl) et la part du travail faite, de 0 à 1.
    let etape = (cle, part) => {
      if (this.arrete) return;
      ligne.setText(this.texte(cle, { titre }));
      ligne.setProgress(Math.round(part * 100));
    };
    try {
      // Une bibliothèque de groupe en lecture seule ne peut pas recevoir de note : autant le dire
      // avant de lire le fichier.
      if (!Zotero.Libraries.get(piece.libraryID).editable) throw new this.Refus("zotmots-erreur-lecture-seule");
      etape("zotmots-lecture", 0.02);
      let chemin = await piece.getFilePathAsync();
      this.continuer();
      // getFilePathAsync rend false quand le fichier n'est pas sur l'ordinateur : pas encore
      // téléchargé, ou lien rompu.
      if (!chemin) throw new this.Refus("zotmots-erreur-fichier-absent");
      let genre = this.GENRES[piece.attachmentContentType];
      let demande = {
        genre,
        seuil: this.seuil(),
        infos: { titre, fichier: PathUtils.filename(chemin), version: this.version, date: new Date().toLocaleDateString("fr-FR") },
      };
      // Un ePub est lu ici en entier, et ses octets sont cédés au fil de travail sans être copiés.
      // Un PDF est lu par Zotero : le fil de travail ne reçoit que son texte.
      let transferts = [];
      if (genre === "epub") {
        // La taille se lit sur le disque avant le fichier lui-même : un fichier démesuré n'est pas chargé.
        let taille = (await IOUtils.stat(chemin)).size;
        this.continuer();
        if (taille > this.TAILLE_MAXIMALE) {
          throw new this.Refus("zotmots-erreur-fichier-trop-gros", { taille: Math.round(this.TAILLE_MAXIMALE / (1024 * 1024)) });
        }
        demande.octets = (await IOUtils.read(chemin)).buffer;
        this.continuer();
        transferts.push(demande.octets);
      }
      else {
        Object.assign(demande, await this.texteDuPdf(piece));
        this.continuer();
        demande.infos.precision = "les pages indiquées sont les rangs des pages dans le fichier";
      }
      // La barre avance de 5 à 40 % pendant le chargement des lexiques, puis de 40 à 90 % pendant l'analyse.
      let resultat = await this.demander(demande, transferts, (nom, part) => {
        if (nom === "preparation") etape("zotmots-preparation", 0.05 + 0.35 * part);
        else etape("zotmots-analyse", 0.4 + 0.5 * part);
      });
      this.continuer();
      etape("zotmots-ecriture", 0.95);
      let notes = await this.creerLesNotes(piece, parent, resultat.notes);
      // Les notes sont créées : le bilan les rend même si l'extension s'est arrêtée pendant leur écriture.
      if (!this.arrete) {
        ligne.setText(this.texte("zotmots-fini", { titre, mots: resultat.retenus, notes: notes.length }));
        ligne.setProgress(100);
        if (resultat.avertissements.length) progression.addDescription(this.texte("zotmots-fini-avec-avertissements"));
      }
      return { piece, notes, retenus: resultat.retenus, ecartes: resultat.ecartes, avertissements: resultat.avertissements };
    }
    catch (erreur) {
      // Une erreur prévue porte son message en français ; une autre est consignée, et l'on dit où la lire.
      let message;
      if (erreur instanceof this.Refus) message = this.texte(erreur.cle, erreur.valeurs);
      // Le message du lecteur d'ePub ou de PDF est une phrase : ici il suit le titre du document.
      else if (erreur?.attendue) {
        message = erreur.message.charAt(0).toLowerCase() + erreur.message.slice(1);
        if (message.length > this.MESSAGE) message = message.slice(0, this.MESSAGE) + "…";
      }
      else {
        Zotero.logError(erreur);
        message = this.texte("zotmots-erreur-imprevue");
      }
      if (!this.arrete) {
        ligne.setText(this.texte("zotmots-erreur", { titre, message }));
        ligne.setError();
      }
      return { piece, erreur: message };
    }
  },

  /* Le texte d'un PDF : { texte, pages, premierePage, debutIncertain }. « texte » sépare les pages
   * par un saut de page (\f) ; « pages » est le nombre de pages du fichier, ou null s'il est inconnu ;
   * « premierePage » est le rang, à partir de 1, de la première page présente dans le texte ;
   * « debutIncertain » n'est donné que si ce rang n'a pas pu être établi : il porte alors le nombre
   * de pages vides comptées avant de renoncer.
   *
   * L'index de Zotero ne couvre que les cent premières pages d'un PDF : le fichier est relu ici en entier.
   * Zotero rend le texte page par page, mais sans les pages vides du début ni celles de la fin :
   * celles du début sont comptées, pour que le rang de chaque page reste juste.
   *
   * Zotero.PDFWorker.getFullText(identifiant, pages, prioritaire) est le lecteur de PDF de Zotero.
   * Tel que Zotero 10 le fait, sans que ce soit documenté : « pages » à null lit tout le fichier,
   * une liste de rangs à partir de 0 ne lit que ces pages ; la réponse porte « text » et « totalPages ». */
  async texteDuPdf(piece) {
    let lu;
    // Un PDF abîmé ou protégé par un mot de passe : Zotero lève une erreur, consignée ici.
    try { lu = await Zotero.PDFWorker.getFullText(piece.id, null, true); }
    catch (erreur) {
      Zotero.logError(erreur);
      throw new this.Refus("zotmots-erreur-pdf");
    }
    this.continuer();
    let texte = String(lu?.text ?? "");
    let pages = Number.isInteger(lu?.totalPages) ? lu.totalPages : null;
    let videsAuDebut = 0, debutIncertain = 0;
    if (texte && pages !== null) {
      // Des pages manquent, au début ou à la fin : le texte ne dit pas où. Des pages du début sont
      // donc demandées, une à la fois, pour trouver la première qui a du texte. Chaque demande fait
      // relire le fichier entier à Zotero : leur nombre est borné.
      let pagesDuTexte = texte.split("\f");
      let manquantes = pages - pagesDuTexte.length;
      let estVide = async rang => {
        let page = await Zotero.PDFWorker.getFullText(piece.id, [rang], true);
        this.continuer();
        return !String(page?.text ?? "").trim();
      };
      try {
        if (manquantes > 0 && pagesDuTexte.length > manquantes && pagesDuTexte.every(page => page.trim())) {
          // Le texte n'a aucune page blanche en son milieu, et il est plus long que ce qui manque :
          // parmi les « manquantes » premières pages du fichier, une page vide est alors forcément avant le
          // texte, et une page pleine dedans. La première page pleine se cherche par moitiés, en une
          // dizaine de demandes pour mille pages vides.
          let bas = 0, haut = manquantes;
          while (bas < haut) {
            let milieu = Math.floor((bas + haut) / 2);
            if (await estVide(milieu)) bas = milieu + 1;
            else haut = milieu;
          }
          videsAuDebut = bas;
        }
        else {
          // Sinon une page vide ne dit pas où elle est, avant le texte ou dedans : les pages sont
          // demandées dans l'ordre, jusqu'à la première qui a du texte, et pas plus de SONDES fois.
          while (videsAuDebut < manquantes && videsAuDebut < this.SONDES && await estVide(videsAuDebut)) videsAuDebut++;
          // Au-delà, on renonce : la note dira que le rang des pages n'est pas sûr.
          if (videsAuDebut === this.SONDES && videsAuDebut < manquantes) debutIncertain = this.SONDES;
        }
      }
      catch (erreur) {
        if (this.arrete) throw erreur;
        Zotero.logError(erreur);
        // Faute de mieux, les pages sont comptées comme si aucune ne manquait au début.
        videsAuDebut = 0;
        debutIncertain = 0;
      }
    }
    let lecture = { texte, pages, premierePage: videsAuDebut + 1 };
    if (debutIncertain) lecture.debutIncertain = debutIncertain;
    return lecture;
  },

  /* Crée les notes : sous le document, ou, pour un fichier sans document parent, à côté de lui
   * (mêmes collections) et liées à lui, car une note ne peut pas être rangée sous un fichier.
   * « textes » : le HTML de chaque note. Rend les notes créées.
   * Tout se fait dans une seule transaction : toutes les notes sont créées, ou aucune. */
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
        // Le lien se note des deux côtés. La date de modification du fichier, elle, ne change pas :
        // le livre n'a pas été touché.
        for (let note of notes) piece.addRelatedItem(note);
        await piece.save({ skipDateModifiedUpdate: true });
      }
    });
    return notes;
  },

  // ---- Le fil de travail ----

  /* Envoie une demande au fil de travail, créé s'il ne l'est pas, et rend la promesse de sa réponse
   * (le message « resultat » de moteur/travail.js) ; la promesse est rejetée si l'analyse échoue,
   * si le fil s'arrête, ou s'il reste trop longtemps sans donner de nouvelles (voir surveiller).
   * « transferts » : les tampons d'octets cédés au fil de travail ;
   * « suivi(etape, part) » : appelé à chaque message d'avancement. */
  demander(demande, transferts, suivi) {
    if (!this.fil) {
      // Un ChromeWorker a les droits de l'extension, mais ne voit ni Zotero ni la bibliothèque.
      // Son script doit être donné par une adresse chrome:// (voir « paquet »).
      this.fil = new ChromeWorker("chrome://zotmots/content/moteur/travail.js");
      this.fil.onmessage = evenement => this.recevoir(evenement.data);
      // Une erreur que le fil de travail n'a pas rattrapée lui-même (script introuvable, mémoire
      // épuisée) : aucune réponse ne viendra plus.
      this.fil.onerror = evenement => {
        evenement.preventDefault?.();
        this.abandonner(new Error(`${evenement.message} (${evenement.filename}:${evenement.lineno})`));
      };
    }
    return new Promise((resoudre, rejeter) => {
      let numero = ++this.numero;
      this.attentes.set(numero, { resoudre, rejeter, suivi, silences: 0 });
      try {
        this.fil.postMessage({ ...demande, numero }, transferts);
      }
      catch (erreur) {
        // La demande n'est pas partie : elle n'attend plus rien.
        this.attentes.delete(numero);
        throw erreur;
      }
      this.surveiller();
    });
  },

  /* Lance la veille du fil de travail, si elle ne tourne pas déjà. Un livre mal fait peut faire
   * tourner l'analyse sans fin : rien ne l'arrêterait, et les extractions suivantes attendraient
   * pour toujours. La minuterie est celle de Firefox (nsITimer) : ce fichier n'a pas de fenêtre à
   * qui demander un setInterval. Elle doit rester tenue par « veille », sans quoi elle serait
   * ramassée avant de sonner. Sans minuterie, l'analyse a lieu tout de même, sans veille. */
  surveiller() {
    if (this.veille) return;
    try {
      this.veille = Components.classes["@mozilla.org/timer;1"].createInstance(Components.interfaces.nsITimer);
      this.veille.initWithCallback({ notify: () => this.controler() }, this.VEILLE, Components.interfaces.nsITimer.TYPE_REPEATING_SLACK);
    }
    catch (erreur) {
      Zotero.logError(erreur);
      this.veille = null;
    }
  },

  // Arrête la veille : plus aucune demande n'attend.
  finDeVeille() {
    try { this.veille?.cancel(); }
    catch (erreur) { Zotero.logError(erreur); }
    this.veille = null;
  },

  /* Un contrôle de la veille. Chaque message du fil remet « silences » à zéro (voir recevoir) : une
   * demande qui en est à plus de SILENCES contrôles sans message est tenue pour perdue. Le fil est
   * alors arrêté, la demande échoue avec une phrase pour l'utilisateur, et la file continue : la
   * demande suivante lancera un nouveau fil. */
  controler() {
    for (let attente of this.attentes.values()) {
      if (++attente.silences <= this.SILENCES) continue;
      let erreur = new Error("L'analyse ne donnait plus de nouvelles depuis plus de deux minutes et a été arrêtée.");
      erreur.attendue = true;
      this.abandonner(erreur);
      return;
    }
  },

  /* Reçoit un message du fil de travail : avancement, résultat ou erreur de la demande dont il
   * porte le numéro. Un message pour une demande déjà abandonnée est ignoré. */
  recevoir(message) {
    let attente = this.attentes.get(message.numero);
    if (!attente) return;
    // Le fil donne des nouvelles : la veille repart de zéro.
    attente.silences = 0;
    if (message.type === "suivi") {
      attente.suivi?.(message.etape, message.part);
      return;
    }
    this.attentes.delete(message.numero);
    if (!this.attentes.size) this.finDeVeille();
    if (message.type === "resultat") attente.resoudre(message);
    else {
      // L'erreur est refaite de ce côté-ci, avec la pile d'appels du fil de travail ; « attendue »
      // dit que son message est une phrase à montrer telle quelle.
      let erreur = new Error(message.message);
      erreur.attendue = !!message.attendue;
      if (message.pile) erreur.stack = message.pile;
      attente.rejeter(erreur);
    }
  },

  // Arrête le fil de travail, ce qui libère les lexiques ; la prochaine demande en créera un autre.
  fermerLeFil() {
    this.fil?.terminate();
    this.fil = null;
  },

  /* Le fil de travail ne répondra plus : les demandes en cours échouent. */
  abandonner(erreur) {
    this.fermerLeFil();
    this.finDeVeille();
    for (let attente of this.attentes.values()) attente.rejeter(erreur);
    this.attentes.clear();
  },

  /* Une erreur prévue, dite à l'utilisateur par le texte dont elle porte la clé ; « valeurs » : ce
   * que ce texte attend ({ taille }, par exemple). */
  Refus: class extends Error {
    constructor(cle, valeurs) {
      super(cle);
      this.cle = cle;
      this.valeurs = valeurs;
    }
  },
};
