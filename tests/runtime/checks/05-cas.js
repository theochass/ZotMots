// Les autres cas : fichier sans document parent, fichier illisible ou absent, bibliothèque en lecture seule,
// plusieurs documents, seuil réglé par l'utilisateur.
errors();

// Un fichier sans document parent : une note ne peut pas être rangée sous un fichier.
let collection = new Zotero.Collection();
collection.libraryID = userLibrary;
collection.name = "Livres d'essai";
await collection.saveTx();
let seul = await fichierSeul(ESSAIS.epub, [collection.id]);
let [bilanSeul] = await zotmots().extraire([seul], win);
let noteSeule = bilanSeul?.notes?.[0];
same("la note d'un fichier seul est créée à côté de lui, dans la même collection", [noteSeule?.parentID ?? false, noteSeule?.getCollections()],
  [false, [collection.id]]);
same("elle est liée au fichier, dans les deux sens", [noteSeule?.relatedItems, (await Zotero.Items.getAsync(seul.id)).relatedItems], [[seul.key], [noteSeule?.key]]);
same("elle porte le nom du fichier", lireNote(noteSeule?.getNote() ?? "").titre, "Mots rares : " + seul.getDisplayTitle());

// Un fichier qui n'est pas un ePub malgré son nom.
let faux = await documentAvec("Faux livre", ESSAIS.faux_epub);
let avant = await nombreDElements();
let [bilanFaux] = await zotmots().extraire([faux.item], win);
same("un faux ePub ne donne pas de note, et le message dit pourquoi", [faux.item.getNotes().length, await nombreDElements() - avant, bilanFaux?.erreur, progression().at(-1)],
  [0, 0, "ce fichier n'est pas un ePub lisible.", "Faux livre : ce fichier n'est pas un ePub lisible."]);

// Un fichier qui n'est plus sur l'ordinateur.
let perdu = await documentAvec("Fichier perdu", ESSAIS.epub);
await IOUtils.remove(await perdu.piece.getFilePathAsync());
let [bilanPerdu] = await zotmots().extraire([perdu.item], win);
same("un fichier absent est signalé", [perdu.item.getNotes().length, bilanPerdu?.erreur], [0, "le fichier n'est pas sur cet ordinateur."]);

// Une bibliothèque en lecture seule : rien n'est tenté.
let protege = await documentAvec("Bibliothèque protégée", ESSAIS.epub);
let lire = Zotero.Libraries.get;
let bilanProtege;
try {
  Zotero.Libraries.get = function (id) {
    let bibliotheque = lire.apply(this, arguments);
    return id === userLibrary ? new Proxy(bibliotheque, { get: (cible, nom) => nom === "editable" ? false : Reflect.get(cible, nom) }) : bibliotheque;
  };
  [bilanProtege] = await zotmots().extraire([protege.item], win);
}
finally { Zotero.Libraries.get = lire; }
same("une bibliothèque qui ne peut pas être modifiée est signalée", [protege.item.getNotes().length, bilanProtege?.erreur],
  [0, "cette bibliothèque ne peut pas être modifiée."]);
same("ces refus prévus ne sont pas consignés comme des erreurs", errors(), []);

// Plusieurs documents à la fois, dont un sans fichier.
let un = await documentAvec("Premier livre", ESSAIS.epub);
let deux = await documentAvec("Second livre", ESSAIS.pdf);
let nu = await documentAvec("Sans fichier", null);
await win.ZoteroPane.selectItems([un.item.id]);
let bilans = await zotmots().extraire([un.item, nu.item, deux.item], win);
same("chaque document qui a un fichier reçoit sa note", [bilans.length, un.item.getNotes().length, deux.item.getNotes().length, nu.item.getNotes().length], [2, 1, 1, 0]);
same("chacun a sa ligne dans la fenêtre de progression", progression().slice(-2),
  ["Premier livre : 8 mots retenus, note créée", "Second livre : 5 mots retenus, note créée"]);
same("avec plusieurs notes créées, la sélection ne change pas", win.ZoteroPane.getSelectedItems().map(element => element.id), [un.item.id]);

// Deux demandes en même temps : elles se suivent, et le fil de travail s'arrête après la dernière.
let a = await documentAvec("Demande A", ESSAIS.epub), b = await documentAvec("Demande B", ESSAIS.epub);
let ensemble = await Promise.all([zotmots().extraire([a.item], win), zotmots().extraire([b.item], win)]);
await zotmots().file;
same("deux demandes simultanées aboutissent toutes les deux", [ensemble.map(liste => liste[0]?.retenus), a.item.getNotes().length, b.item.getNotes().length, zotmots().fil], [[8, 8], 1, 1, null]);

// Le seuil de rareté, réglable dans l'éditeur de configuration.
let seuils = {};
for (let valeur of ["1.5", "3,2", "abc", "0", "9", ""]) {
  Zotero.Prefs.set("extensions.zotmots.seuil", valeur, true);
  seuils[valeur] = zotmots().seuil();
}
same("le seuil se lit avec un point ou une virgule ; une valeur hors de 0 à 7 rend le seuil par défaut", seuils, { "1.5": 1.5, "3,2": 3.2, "abc": 2.5, "0": 2.5, "9": 2.5, "": 2.5 });
Zotero.Prefs.set("extensions.zotmots.seuil", "1,9", true);
let bas = await documentAvec("Seuil bas", ESSAIS.epub);
let [bilanBas] = await zotmots().extraire([bas.item], win);
let noteBasse = lireNote(notesDe(bas.item)[0] ?? "");
Zotero.Prefs.clear("extensions.zotmots.seuil", true);
check("un seuil plus bas retient moins de mots, et la note le rappelle", bilanBas?.retenus < 8 && bilanBas?.retenus > 0 && noteBasse.paragraphes[0].includes("sous le seuil de rareté 1,9,"),
  [bilanBas?.retenus, noteBasse.paragraphes[0]]);
same("le seuil par défaut revient", [Zotero.Prefs.get("extensions.zotmots.seuil", true), zotmots().seuil()], ["2.5", 2.5]);
same("aucune erreur n'est consignée", errors(), []);
return results;
