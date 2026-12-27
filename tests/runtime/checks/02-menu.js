// L'entrée « Extraire les mots rares » du menu des documents : là où il y a un ePub ou un PDF à lire, et seulement là.
errors();
const cachee = entree => !montree(entree);
let livre = await documentAvec("Le Cabinet des mots", ESSAIS.epub);
let entree = await entreeDuMenu([livre.item]);
check("l'entrée est dans le menu d'un document qui a un ePub", montree(entree));
same("son libellé est en français, quelle que soit la langue de Zotero", entree?.getAttribute("label"), "Extraire les mots rares");
check("c'est une entrée de menu ordinaire, active", entree?.localName === "menuitem" && !entree.disabled);
let pdf = await documentAvec("Un PDF", ESSAIS.pdf);
check("elle est là pour un document qui a un PDF", !cachee(await entreeDuMenu([pdf.item])));
check("elle est là quand le fichier lui-même est sélectionné", !cachee(await entreeDuMenu([livre.piece])));
let seul = await fichierSeul(ESSAIS.pdf);
check("elle est là pour un PDF sans document parent", !cachee(await entreeDuMenu([seul])));
let nu = await documentAvec("Sans fichier", null);
check("elle est absente pour un document sans fichier", cachee(await entreeDuMenu([nu.item])));
let chemin = PathUtils.join(ROOT, "essais", "notes.txt");
await IOUtils.writeUTF8(chemin, "Un fichier de texte, ni ePub ni PDF.");
let autre = await documentAvec("Avec un fichier de texte", chemin);
check("elle est absente pour un document dont le seul fichier n'est ni un ePub ni un PDF", cachee(await entreeDuMenu([autre.item])));
let note = new Zotero.Item("note");
note.libraryID = userLibrary;
note.setNote("<p>Une note sans document</p>");
await note.saveTx();
check("elle est absente pour une note", cachee(await entreeDuMenu([note])));
check("elle est là quand un seul des documents sélectionnés a un fichier à lire", !cachee(await entreeDuMenu([nu.item, livre.item])));

// Le fichier retenu pour un document.
let double = await documentAvec("Deux fichiers", ESSAIS.pdf);
let epub = await Zotero.Attachments.importFromFile({ file: ESSAIS.epub, parentItemID: double.item.id });
same("l'ePub est préféré au PDF", zotmots().cibles([double.item]).map(cible => cible.piece.id), [epub.id]);
same("le fichier sélectionné lui-même est celui qui est lu", zotmots().cibles([double.piece]).map(cible => cible.piece.id), [double.piece.id]);
same("un fichier nommé deux fois par la sélection n'est lu qu'une fois", zotmots().cibles([livre.item, livre.piece]).length, 1);
same("le document parent est celui du fichier", zotmots().cibles([livre.piece]).map(cible => cible.parent?.id), [livre.item.id]);
same("un fichier seul n'a pas de document parent", zotmots().cibles([seul]).map(cible => cible.parent), [null]);
await fermerLeMenu();
same("rien n'a été lu ni écrit par le seul affichage du menu", [zotmots().fil, livre.item.getNotes().length], [null, 0]);
same("aucune erreur n'est consignée", errors(), []);
return results;
