// L'image du README : la note créée pour le livre d'essai, qui est inventé (aucun vrai livre n'y figure).
// Ce fichier est le corps d'une fonction que run.py évalue dans Zotero, après lib.js, avec
// l'option --captures ; l'extension est déjà installée.
win.resizeTo(1320, 860);
// Les bandeaux que Zotero montre à un profil neuf n'ont rien à faire sur l'image.
// (ni le signal d'erreur de synchronisation : le profil d'essai est coupé du réseau)
for (let id of ["post-upgrade-container", "sync-reminder-container", "file-renaming-banner-container", "zotero-tb-sync-error"]) {
  let bandeau = doc.getElementById(id);
  if (bandeau) bandeau.hidden = true;
}
await sleep(500);
// Un livre avec son autrice et sa date, comme dans une vraie bibliothèque, puis l'extraction par le menu.
let { item } = await documentAvec("Le Cabinet des mots", ESSAIS.epub);
item.setCreators([{ creatorType: "author", firstName: "Auteur", lastName: "D'essai" }]);
item.setField("date", "2026");
await item.saveTx();
let entree = await entreeDuMenu([item]);
await choisir(entree);
let [note] = Zotero.Items.get(item.getNotes());
// La note à côté de la liste, assez large pour que le tableau se lise.
let volet = doc.getElementById("zotero-item-pane");
volet.setAttribute("width", "820");
volet.style.width = "820px";
await win.ZoteroPane.selectItems([note.id]);
// L'éditeur de notes de Zotero s'affiche dans un cadre à lui : on attend que le tableau y soit.
await until(() => doc.querySelector("#zotero-note-editor, note-editor")?.getCurrentInstance?.()?._iframeWindow?.document?.querySelector("table"), 15000).catch(() => {});
await sleep(1500);
// La fenêtre de progression n'a pas à figurer sur l'image.
for (let fenetre of fenetresDeProgression()) fenetre.close();
await shot("note");
check("l'image note.png est écrite", await IOUtils.exists(PathUtils.join(CAPTURES, "note.png")));
return results;
