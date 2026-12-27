// « Extraire les mots rares » sur un ePub : une note sous le document, un tableau par catégorie,
// la page exacte de chaque mot. Le livre est inventé ; l'outil Python donne pour lui la même liste.
errors();
let source = await empreinte(ESSAIS.epub);
let { item, piece } = await documentAvec("Le Cabinet des mots", ESSAIS.epub);
let copie = await piece.getFilePathAsync();
let empreinteDeLaCopie = await empreinte(copie);
let avant = await nombreDElements();
let entree = await entreeDuMenu([item]);
await choisir(entree);
let notes = Zotero.Items.get(item.getNotes());
same("une note est créée sous le document", [notes.length, notes[0]?.parentID], [1, item.id]);
same("c'est le seul élément ajouté à la bibliothèque", await nombreDElements() - avant, 1);
let html = notes[0]?.getNote() ?? "";
let note = lireNote(html);
same("son titre nomme le livre", [note.titre, notes[0]?.getNoteTitle()], ["Mots rares : Le Cabinet des mots", "Mots rares : Le Cabinet des mots"]);
same("son résumé compte les mots par catégorie et rappelle le seuil", note.paragraphes[0],
  "8 mots retenus (6 érudits, 1 rare, 1 inventé ou non attesté) sous le seuil de rareté 2,5, sur 183 mots lus. 2 mots écartés, avec le motif, à la fin.");
check("elle dit quel fichier a été analysé, quand et par quelle version",
  new RegExp(`^Fichier analysé : cabinet-des-mots\\.epub, le \\d{2}/\\d{2}/\\d{4}, ZotMots ${VERSION.replace(/\./g, "\\.")}\\.$`).test(note.paragraphes[1]), note.paragraphes[1]);
same("un tableau par catégorie, dans l'ordre, puis les mots écartés", Object.keys(note.sections),
  ["Érudit (6)", "Rare (1)", "Inventé ou non attesté (1)", "Écarté (2)"]);
// Zotero coupe les mots n'importe où dans les cases étroites d'un tableau : deux colonnes larges seulement.
same("chaque tableau a deux colonnes : le mot et sa définition, puis ce qu'en dit le livre",
  [note.entetes, [...new Set(note.lignes.map(ligne => ligne.colonnes))]], [Array(3).fill(["Mot et définition", "Dans le livre"]), [2]]);
same("chaque mot est dans sa catégorie, avec sa page",
  Object.fromEntries(note.lignes.map(ligne => [ligne.mot, [ligne.section, ligne.pages]])), {
    "apocope": ["Érudit", "p. 10"], "prosopopée": ["Érudit", "p. 9"], "sycophante": ["Érudit", "II. Les sycophantes ; p. 9"], "aphérèse": ["Érudit", "p. 10"],
    "amphigouri": ["Érudit", "p. 8"], "cautèle": ["Érudit", "p. 7"], "nitescence": ["Rare", "p. 8"], "grimoirer": ["Inventé ou non attesté", "p. 10"],
  });
// « nitescence » est page 8 dans un paragraphe qui commence page 7 : la page se lit à l'endroit du mot.
check("un repère de page au milieu d'un paragraphe est suivi", ligneDe(note, "nitescence")?.phrase.startsWith("Dans la pénombre du cabinet"), ligneDe(note, "nitescence"));
same("les formes d'une même famille font une seule ligne, avec le nombre de passages",
  ligneDe(note, "sycophante")?.entete, "sycophante (sycophantes) ×3");
same("un mot vu d'abord dans un titre en capitales y est reconnu", [ligneDe(note, "sycophante")?.phrase, ligneDe(note, "sycophante")?.gras],
  ["LES SYCOPHANTES", "SYCOPHANTES"]);
check("chaque mot retenu a une définition, précédée de ses mentions, ou « non trouvé »",
  note.lignes.every(ligne => ligne.definition.length > 0) && / — \S/.test(ligneDe(note, "cautèle")?.definition) && ligneDe(note, "grimoirer")?.definition === "non trouvé",
  note.lignes.map(ligne => ligne.definition.slice(0, 40)));
same("un mot connu du Wiktionnaire renvoie à sa page, un mot inventé à rien", [ligneDe(note, "cautèle")?.lien, ligneDe(note, "grimoirer")?.lien],
  ["https://fr.wiktionary.org/wiki/caut%C3%A8le", null]);
same("le mot est en gras dans sa phrase", note.lignes.filter(ligne => ligne.mot !== "sycophante").map(ligne => ligne.gras),
  ["apocope", "prosopopée", "aphérèse", "amphigouri", "cautèle", "nitescence", "grimoirer"]);
same("les mots écartés sont nommés avec leur motif, la coquille avec sa correction", note.sections["Écarté (2)"],
  [["Coquille probable (1)", "lontemps → longtemps"], ["Nom propre (1)", "Vasselin"]]);
// Mots courants à ligature, page de crédits (« reprographique » serait rare), citation latine.
same("les mots courants, la page de crédits et la citation latine n'y sont pas",
  ["cœur", "œuvre", "reprographique", "imprimeur", "gloria", "mundi"].filter(mot => html.includes(mot + "</strong>") || note.sections["Écarté (2)"].some(cases => cases[1].includes(mot))), []);
check("la note cite le Wiktionnaire et sa licence", note.paragraphes.at(-1).startsWith("Définitions et mentions : Wiktionnaire (CC BY-SA 4.0)."), note.paragraphes.at(-1));
check("elle est bien plus courte que ce que la synchronisation de Zotero accepte", html.length < 20000, html.length);

same("la note créée est sélectionnée", win.ZoteroPane.getSelectedItems().map(element => element.id), [notes[0]?.id]);
same("la fenêtre de progression annonce le résultat", progression().at(-1), "Le Cabinet des mots : 8 mots retenus, note créée");
same("le livre et sa copie dans Zotero sont intacts", [await empreinte(ESSAIS.epub), await empreinte(copie)], [source, empreinteDeLaCopie]);
check("le fil de travail est arrêté une fois l'extraction finie", zotmots().fil === null && zotmots().attentes.size === 0);

// Une seconde extraction ajoute une note sans toucher à la première.
let premiere = html;
await zotmots().extraire([item], win);
let apres = Zotero.Items.get(item.getNotes()).sort((a, b) => a.id - b.id);
same("une seconde extraction ajoute une note et laisse la première telle quelle", [apres.length, apres[0].getNote() === premiere, apres[1]?.getNote() === premiere],
  [2, true, true]);
same("aucune erreur n'est consignée", errors(), []);
return results;
