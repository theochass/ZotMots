// SPDX-License-Identifier: AGPL-3.0-or-later
// Ce qui sert à tous les contrôles. Chaque fichier de contrôle est le corps d'une fonction
// asynchrone qui finit par « return results; ». Donnés par le lanceur : Zotero, win (la fenêtre
// principale), ROOT (le dossier temporaire), XPI, VERSION, PLUGIN_ID, ESSAIS (les livres
// inventés, par nom), LIVRES (de vrais livres, par nom de fichier, s'il y en a) et CAPTURES.
// run.py place ce fichier devant chaque contrôle de checks/ et évalue le tout dans Zotero, sur un
// profil jetable. Plusieurs aides s'appuient sur l'intérieur de Zotero (identifiants d'éléments,
// classes de style, fenêtres) : ce sont elles qu'il faut revoir quand Zotero change.
// Le document de la fenêtre principale, et les résultats du contrôle : [libellé, réussi, détail].
const doc = win.document;
const results = [];
// Note un résultat ; « detail » n'est gardé que pour un échec.
const check = (label, passed, detail) => {
  let text = "";
  if (!passed) {
    try { text = typeof detail === "string" ? detail : JSON.stringify(detail) ?? ""; }
    catch { text = String(detail); }
  }
  results.push([label, !!passed, text]);
};
// Réussi si les deux valeurs s'écrivent de la même façon en JSON.
const same = (label, actual, expected) => check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
// Attendre un délai ; attendre qu'une condition devienne vraie, reposée toutes les 25 ms : rend
// vrai dès qu'elle l'est, et ce qu'elle vaut à la fin du délai sinon.
const sleep = ms => new Promise(resolve => win.setTimeout(resolve, ms));
const until = async (test, ms = 5000) => {
  for (let end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await test()) return true;
  return !!(await test());
};
// La bibliothèque personnelle du profil d'essai.
const userLibrary = Zotero.Libraries.userLibraryID;
// L'extension, une fois installée.
const zotmots = () => Zotero.ZotMots;

// Les erreurs consignées depuis l'appel précédent, moins celles que Zotero consigne de lui-même
// ici : son message pour une requête qui n'a pas pu partir (le profil n'a pas de réseau) ; celle
// de son code de fichiers quand un texte à lui n'existe pas dans sa langue ; le
// « uncaught exception: undefined » que Zotero 10.0 en anglais consigne quand une extension est
// ajoutée ou retirée ; et le lien avec le traitement de texte qui ne peut pas écouter sur un
// port qu'un autre Zotero, ouvert sur le même ordinateur, occupe.
// Elles sont lues dans la console elle-même, d'après l'heure de leur consignation, et non dans
// Zotero.getErrors() : cette liste ne garde que les 25 dernières erreurs.
// Le message de Zotero pour une requête qui n'a pas pu partir, dans la langue du profil.
const offline = Zotero.getString("sync.error.checkConnection");
const errors = () => {
  let last = Zotero.__zotmotsSeen || 0, newest = last, found = [];
  let messages = Services.console.getMessageArray();
  for (let message of messages) {
    let stamp = message.microSecondTimeStamp;
    if (stamp <= last) continue;
    newest = Math.max(newest, stamp);
    // Ce que Zotero lui-même laisse hors de sa liste d'erreurs : les avertissements, et ce que les pages consignent.
    try {
      let script = message.QueryInterface(Ci.nsIScriptError);
      if (["CSS Parser", "content javascript"].includes(script.category) || script.flags & script.warningFlag) continue;
    }
    catch {}
    found.push(String(message.message).slice(0, 400));
  }
  // La console garde ses 250 derniers messages : s'il en venait plus entre deux regards, le contrôle ne doit pas passer.
  if (last && messages.length >= 250 && messages[0].microSecondTimeStamp > last) found.push("la console a débordé : des erreurs ont pu être manquées");
  Zotero.__zotmotsSeen = newest;
  return found.filter(error => !error.includes(offline) && !/proxy|NS_ERROR_(PROXY|NET|UNKNOWN_HOST|CONNECTION)/i.test(error)
    && !/uncaught exception: Object.*xpcom\/file\.js/.test(error) && error !== '[JavaScript Error: "uncaught exception: undefined"]'
    && !/NS_ERROR_SOCKET_ADDRESS_IN_USE.*Integration/.test(error)
    // Zotero indexe de lui-même, quand il veut, le fichier d'essai qui porte le nom d'un ePub sans en être un,
    // et le consigne ; l'extension, elle, lit les ePub sans passer par là.
    && !/nsIZipReader\.open.*chrome:\/\/zotero\/content\/EPUB\.mjs/.test(error) && !/Error indexing .*faux\.epub/.test(error));
};
// ---- La bibliothèque ----
// Un document (un livre, par défaut) avec un fichier joint, copié dans le dossier de Zotero.
const documentAvec = async (title, path, { type = "book", collections = [] } = {}) => {
  let item = new Zotero.Item(type);
  item.libraryID = userLibrary;
  item.setField("title", title);
  if (collections.length) item.setCollections(collections);
  await item.saveTx();
  let piece = path ? await Zotero.Attachments.importFromFile({ file: path, parentItemID: item.id }) : null;
  return { item, piece };
};
// Un fichier sans document parent.
const fichierSeul = (path, collections = []) => Zotero.Attachments.importFromFile({ file: path, libraryID: userLibrary, collections });
// Les notes d'un document, en HTML, de la plus ancienne à la plus récente.
const notesDe = item => Zotero.Items.get(item.getNotes()).sort((a, b) => a.id - b.id).map(note => note.getNote());
// Une note lue comme un lecteur la voit : son titre, ses paragraphes hors tableaux, et ses sections par titre :
// pour une catégorie, les lignes du tableau (chacune étant la liste de ses cases) ; pour les mots écartés,
// les couples [motif, mots]. Et la liste de ses mots retenus :
// { section, mot, entete, definition, phrase, pages, lien, gras }.
const lireNote = html => {
  let page = new win.DOMParser().parseFromString(html, "text/html");
  let texte = node => String(node?.textContent ?? "").replace(/\s+/g, " ").trim();
  let sections = {}, lignes = [];
  for (let titre of page.querySelectorAll("h2")) {
    let section = texte(titre).replace(/ \(\d+\)( \(suite\))?$/, "");
    let suivant = titre.nextElementSibling;
    if (suivant?.localName !== "table") {
      // Les mots écartés : un paragraphe par motif, le motif en gras.
      let couples = [];
      for (; suivant?.localName === "p" && suivant.firstElementChild?.localName === "strong"; suivant = suivant.nextElementSibling) {
        let motif = texte(suivant.firstElementChild);
        couples.push([motif, texte(suivant).slice(motif.length).replace(/^ : /, "")]);
      }
      sections[texte(titre)] = couples;
      continue;
    }
    let rangees = [...suivant.querySelectorAll("tr")].slice(1);
    sections[texte(titre)] = rangees.map(rangee => [...rangee.children].map(texte));
    for (let rangee of rangees) {
      let [mot, livre] = [...rangee.children].map(cellule => [...cellule.querySelectorAll("p")]);
      lignes.push({ section, mot: texte(mot[0].querySelector("strong")), entete: texte(mot[0]), definition: texte(mot[1]), phrase: texte(livre[0]), pages: texte(livre[1]),
        lien: mot[0].querySelector("a")?.getAttribute("href") ?? null, gras: texte(livre[0].querySelector("strong")), colonnes: rangee.children.length });
    }
  }
  return { titre: texte(page.querySelector("h1")), paragraphes: [...page.querySelectorAll("p, li")].filter(node => !node.closest("table")).map(texte), sections, lignes,
    entetes: [...page.querySelectorAll("table")].map(tableau => [...tableau.querySelectorAll("th")].map(texte)) };
};
// La ligne d'un mot dans une note lue, ou null.
const ligneDe = (note, mot) => note.lignes.find(ligne => ligne.mot === mot) ?? null;
// Tout ce que l'extension pourrait écrire dans la base, en un texte : chaque élément avec sa
// version et ses dates, et le nombre de lignes des tables.
const snapshot = async () => {
  let items = await Zotero.DB.queryAsync("SELECT itemID, key, version, synced, dateAdded, dateModified, clientDateModified FROM items ORDER BY itemID");
  let lines = items.map(row => [row.itemID, row.key, row.version, row.synced, row.dateAdded, row.dateModified, row.clientDateModified].join("|"));
  for (let table of ["items", "itemData", "itemDataValues", "itemTags", "tags", "itemNotes", "itemCreators", "collections", "collectionItems",
    "deletedItems", "itemRelations", "syncedSettings", "savedSearches"]) {
    lines.push(table + "=" + await Zotero.DB.valueQueryAsync(`SELECT COUNT(*) FROM ${table}`));
  }
  return lines.join("\n");
};
// L'empreinte d'un fichier : le livre est seulement lu.
const empreinte = async path => {
  let digest = await win.crypto.subtle.digest("SHA-256", await IOUtils.read(path));
  return [...new Uint8Array(digest)].map(octet => octet.toString(16).padStart(2, "0")).join("");
};

// ---- Le menu des documents ----
// Le menu contextuel des documents, que Zotero désigne par cet identifiant.
const menuDesDocuments = () => doc.getElementById("zotero-itemmenu");
// Ferme le menu s'il est ouvert, et laisse Zotero défaire ce qu'il y avait accroché.
const fermerLeMenu = async () => {
  let menu = menuDesDocuments();
  if (menu.state === "open" || menu.state === "showing") {
    let ferme = new Promise(resolve => menu.addEventListener("popuphidden", resolve, { once: true }));
    menu.hidePopup();
    await ferme;
  }
  await new Promise(resolve => win.requestIdleCallback(resolve, { timeout: 500 }));
};
// Sélectionne les éléments et ouvre leur menu comme le fait un clic droit : Zotero construit le menu, puis
// l'ouvre. Rend l'entrée de l'extension, ou null. Le menu reste ouvert.
const entreeDuMenu = async items => {
  await fermerLeMenu();
  await win.ZoteroPane.selectItems(items.map(item => item.id));
  await until(() => win.ZoteroPane.getSelectedItems().length === items.length, 5000);
  await win.ZoteroPane.buildItemContextMenu();
  let menu = menuDesDocuments();
  let ouvert = new Promise(resolve => menu.addEventListener("popupshown", resolve, { once: true }));
  menu.openPopupAtScreen(200, 200, true);
  await ouvert;
  let entree = menu.querySelector('[data-l10n-id="zotmots-menu-extraire"]');
  if (entree) await doc.l10n.translateElements([entree]);
  return entree;
};
// L'entrée est-elle montrée dans le menu ouvert ?
// (Sans écran, un menu ouvert n'a pas de dimensions : on se fie à ce que la feuille de style en fait.)
const montree = entree => !!entree && !entree.hidden && win.getComputedStyle(entree).display !== "none";
// Choisit l'entrée dans le menu ouvert, comme un clic, et attend la fin de l'extraction.
const choisir = async entree => {
  menuDesDocuments().activateItem(entree);
  await sleep(50);
  await zotmots().file;
  await fermerLeMenu();
};
// Les lignes affichées dans les fenêtres de progression, et tout leur texte.
// Zotero ouvre ses fenêtres de progression sous le type « alert:alert », et donne cette classe
// de style au texte de chaque ligne.
const fenetresDeProgression = () => [...Services.wm.getEnumerator("alert:alert")];
const progression = () => fenetresDeProgression()
  .flatMap(fenetre => [...fenetre.document.querySelectorAll(".zotero-progress-item-label")].map(ligne => String(ligne.textContent)));
const texteDesProgressions = () => fenetresDeProgression().map(fenetre => String(fenetre.document.documentElement.textContent)).join("\n");
// Le nombre d'éléments de la bibliothèque.
const nombreDElements = () => Zotero.DB.valueQueryAsync("SELECT COUNT(*) FROM items");

// ---- Les images ----
// Écrit l'image de la fenêtre principale dans le dossier des captures, sous ce nom, au double de
// sa taille ; ne fait rien sans l'option --captures.
const shot = async name => {
  if (!CAPTURES) return;
  await sleep(250);
  let rect = new win.DOMRect(0, 0, win.innerWidth, win.innerHeight);
  let bitmap = await win.browsingContext.currentWindowGlobal.drawSnapshot(rect, 2, "white");
  let canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  await IOUtils.write(PathUtils.join(CAPTURES, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
};
