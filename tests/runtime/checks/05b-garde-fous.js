// Les garde-fous d'un livre démesuré ou mal fait : le refus d'un fichier trop gros avant sa lecture, et la
// veille qui arrête une analyse restée sans nouvelles puis laisse passer la suite.
errors();
const taillePermise = zotmots().TAILLE_MAXIMALE, veille = zotmots().VEILLE, silences = zotmots().SILENCES;

// ---- La veille ne tourne que pendant une analyse ----
check("au repos, aucune minuterie ne veille", zotmots().veille === null);
let ordinaire = await documentAvec("Livre ordinaire", ESSAIS.epub);
let vue = false;
let enCours = zotmots().extraire([ordinaire.item], win);
await until(() => { vue = vue || zotmots().veille !== null; return vue; }, 15000);
let [bilanOrdinaire] = await enCours;
check("pendant l'analyse, une minuterie veille sur le fil de travail", vue);
same("l'analyse aboutit, et la minuterie est rendue ensuite", [bilanOrdinaire?.erreur ?? null, ordinaire.item.getNotes().length, zotmots().veille], [null, 1, null]);

// ---- Un fichier trop gros est refusé avant d'être lu ----
// La limite est abaissée le temps du contrôle : le livre d'essai ne pèse que quelques kilo-octets.
let gros = await documentAvec("Livre trop gros", ESSAIS.epub);
let source = await empreinte(await gros.piece.getFilePathAsync());
let avant = await nombreDElements();
zotmots().TAILLE_MAXIMALE = 1024;
let bilanGros;
try { [bilanGros] = await zotmots().extraire([gros.item], win); }
finally { zotmots().TAILLE_MAXIMALE = taillePermise; }
// Le refus arrive avant que la fenêtre de progression ait fini de s'ouvrir : sa ligne s'y écrit un instant après.
await until(() => progression().includes("Livre trop gros : " + bilanGros?.erreur), 5000);
same("au-delà de la taille permise, aucune note, et le message dit pourquoi avec la taille", [gros.item.getNotes().length, await nombreDElements() - avant,
  /^le fichier est trop volumineux pour être analysé \(plus de \d+ Mo\)\.$/.test(bilanGros?.erreur ?? ""),
  progression().includes("Livre trop gros : " + bilanGros?.erreur)], [0, 0, true, true]);
same("le livre refusé est intact", await empreinte(await gros.piece.getFilePathAsync()), source);

// ---- Une analyse sans nouvelles est arrêtée, et la suite de la file passe ----
// La veille est réglée au plus court : la première vérification tient l'analyse pour perdue.
let premier = await documentAvec("Sans nouvelles, un", ESSAIS.epub), second = await documentAvec("Sans nouvelles, deux", ESSAIS.epub);
zotmots().VEILLE = 5;
zotmots().SILENCES = 0;
let bilansPerdus;
try { bilansPerdus = await zotmots().extraire([premier.item, second.item], win); }
finally { zotmots().VEILLE = veille; zotmots().SILENCES = silences; }
same("chacune des deux analyses est arrêtée, et c'est dit", bilansPerdus.map(bilan => bilan.erreur),
  Array(2).fill("l'analyse ne donnait plus de nouvelles depuis plus de deux minutes et a été arrêtée."));
same("aucune note n'est créée pour elles, et la minuterie est rendue", [premier.item.getNotes().length, second.item.getNotes().length, zotmots().veille], [0, 0, null]);
let suivant = await documentAvec("Après la veille", ESSAIS.epub);
let [bilanSuivant] = await zotmots().extraire([suivant.item], win);
same("l'analyse suivante aboutit, sur un nouveau fil de travail", [bilanSuivant?.erreur ?? null, lireNote(notesDe(suivant.item)[0] ?? "").lignes.length], [null, 8]);
same("aucune erreur n'est consignée", errors(), []);
return results;
