// « Extraire les mots rares » sur un PDF : Zotero donne le texte, l'extension retire en-têtes et numéros
// de page, rétablit les traits d'union et suit les pages. Les PDF sont inventés.
errors();
let source = await empreinte(ESSAIS.pdf);
let { item, piece } = await documentAvec("Le Cabinet en PDF", ESSAIS.pdf);
same("le texte du PDF est lu en entier, avec son nombre de pages", await zotmots().texteDuPdf(piece).then(lu => [lu.pages, lu.premierePage, lu.texte.split("\f").length]), [3, 1, 3]);
let [bilan] = await zotmots().extraire([item], win);
let notes = Zotero.Items.get(item.getNotes());
same("une note est créée sous le document", [notes.length, bilan?.notes?.length, bilan?.erreur], [1, 1, undefined]);
let html = notes[0]?.getNote() ?? "";
let note = lireNote(html);
same("son résumé", note.paragraphes[0], "5 mots retenus (4 érudits, 1 rare) sous le seuil de rareté 2,5, sur 148 mots lus. 2 mots écartés, avec le motif, à la fin.");
check("elle précise que les pages sont des rangs dans le fichier",
  note.paragraphes[1].startsWith("Fichier analysé : cabinet-des-mots.pdf (les pages indiquées sont les rangs des pages dans le fichier), le "), note.paragraphes[1]);
// La même liste, aux mêmes pages, que l'outil Python, qui lit le PDF avec ses coordonnées.
same("chaque mot est dans sa catégorie, avec sa page",
  Object.fromEntries(note.lignes.map(ligne => [ligne.mot, [ligne.section, ligne.pages]])), {
    "prosopopée": ["Érudit", "p. 3"], "sycophante": ["Érudit", "p. 3"], "amphigouri": ["Érudit", "p. 2"], "cautèle": ["Érudit", "p. 1"], "nitescence": ["Rare", "p. 2"],
  });
same("les mots écartés", note.sections["Écarté (2)"], [["Coquille probable (1)", "lontemps → longtemps"], ["Nom propre (1)", "Vasselin"]]);
// « poursuivait » finit la page 2, « jusqu’à » commence la page 3 : c'est une seule phrase.
same("un paragraphe coupé par le changement de page est continu", ligneDe(note, "amphigouri")?.phrase,
  "Tout cela n’est qu’amphigouri, répétait-il en riant, quand on lui demandait le sens d’un grimoire, et la soirée se poursuivait jusqu’à ce que la lampe s’éteigne.");
// Zotero rend « demanda-telle », « entrouverte » et « infolio » pour les mots coupés en fin de ligne.
same("ni l'en-tête, ni les numéros de page, ni les mots recollés à tort ne donnent de mots",
  ["Cabinet", "telle", "demanda", "infolio", "entrouverte", "–"].filter(mot => html.includes(mot + "</strong>") || note.sections["Écarté (2)"].some(cases => cases[1].includes(mot))), []);
same("le PDF est intact", await empreinte(ESSAIS.pdf), source);

// Des pages blanches : Zotero ne rend pas celles du début ni de la fin.
let decale = await documentAvec("Pages blanches autour", ESSAIS.pdf_decale);
same("les pages vides du début sont comptées", await zotmots().texteDuPdf(decale.piece).then(lu => [lu.pages, lu.premierePage]), [5, 2]);
let [bilanDecale] = await zotmots().extraire([decale.item], win);
let noteDecalee = lireNote(notesDe(decale.item)[0] ?? "");
same("le rang des pages reste juste après une page vide", Object.fromEntries(noteDecalee.lignes.map(ligne => [ligne.mot, ligne.pages])),
  { "prosopopée": "p. 4", "sycophante": "p. 4", "cautèle": "p. 2" });
let remarque = "3 pages n'ont aucun texte (1, 3, 5) : si elles sont numérisées, elles doivent passer par une reconnaissance de caractères (OCR) "
  + "pour être analysées ; aucune reconnaissance n'a été lancée.";
same("les pages sans texte sont signalées dans la note, sous « À savoir »", [bilanDecale?.avertissements, noteDecalee.paragraphes.slice(2, 4)],
  [[remarque], ["À savoir :", remarque]]);
check("la fenêtre de progression renvoie à ces remarques", texteDesProgressions().includes("Des remarques sur le fichier figurent en tête de la note."));

// Un PDF sans texte, comme un livre numérisé : rien n'est créé, et le message parle de reconnaissance de caractères.
let vide = await documentAvec("Livre numérisé", ESSAIS.pdf_vide);
let avant = await nombreDElements();
let [bilanVide] = await zotmots().extraire([vide.item], win);
same("un PDF sans texte ne donne pas de note", [vide.item.getNotes().length, await nombreDElements() - avant, bilanVide?.notes], [0, 0, undefined]);
same("le message dit pourquoi, et qu'aucune reconnaissance de caractères n'a été lancée", [bilanVide?.erreur, progression().at(-1)],
  ["ce PDF ne contient presque pas de texte. S'il s'agit d'un livre numérisé, il doit d'abord passer par une reconnaissance de caractères (OCR) ; aucune reconnaissance n'a été lancée.",
    "Livre numérisé : ce PDF ne contient presque pas de texte. S'il s'agit d'un livre numérisé, il doit d'abord passer par une reconnaissance de caractères (OCR) ; aucune reconnaissance n'a été lancée."]);
check("le fil de travail est arrêté", zotmots().fil === null);
same("aucune erreur n'est consignée", errors(), []);
return results;
