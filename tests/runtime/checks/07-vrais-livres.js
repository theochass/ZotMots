// De vrais livres, quand --livres en désigne : la note créée dans Zotero porte la liste de l'outil Python,
// mot pour mot pour un ePub, à quelques mots près pour un PDF (Zotero en donne le texte sans italiques).
// Les listes de l'outil Python sont celles de .parite (tests/exporter_parite.py).
errors();
let noms = Object.keys(LIVRES);
if (!noms.length) {
  check("aucun vrai livre n'est donné (option --livres) : rien à contrôler ici", true);
  return results;
}
const SECTIONS = { "érudit": "Érudit", "rare": "Rare", "spécialisé ou récent": "Spécialisé ou récent", "attesté": "Attesté",
  "inventé ou non attesté": "Inventé ou non attesté", "composé": "Composé" };
const propre = texte => String(texte).replace(/\s+/g, " ").trim();
// L'endroit du livre tel que la note doit l'écrire : « p. 211, 249 », ou le chapitre là où le livre n'a pas de repère de page.
const lieu = pages => {
  let morceaux = [];
  for (let page of pages) {
    let numero = /^\d+$/.test(page);
    if (numero && morceaux.at(-1)?.numeros) morceaux.at(-1).numeros.push(page);
    else morceaux.push(numero ? { numeros: [page] } : { nom: page });
  }
  return morceaux.map(morceau => morceau.numeros ? "p. " + morceau.numeros.join(", ") : morceau.nom).join(" ; ");
};
for (let nom of noms) {
  let titre = nom.replace(/\.(epub|pdf)$/i, "");
  let estPdf = /\.pdf$/i.test(nom);
  let attendu = null;
  try { attendu = JSON.parse(await IOUtils.readUTF8(PathUtils.join(DEPOT, ".parite", titre + ".resultat.json"))); }
  catch {}
  let source = await empreinte(LIVRES[nom]);
  let { item } = await documentAvec(titre, LIVRES[nom]);
  let debut = Date.now();
  let [bilan] = await zotmots().extraire([item], win);
  let duree = Date.now() - debut;
  let notes = notesDe(item);
  check(`${nom} : l'extraction aboutit`, !bilan?.erreur && notes.length >= 1, bilan?.erreur);
  check(`${nom} : chaque note tient dans la longueur que la synchronisation accepte`, notes.every(note => note.length <= 180000), notes.map(note => note.length));
  check(`${nom} : elle prend moins de vingt secondes`, duree < 20000, duree);
  same(`${nom} : le livre est intact`, await empreinte(LIVRES[nom]), source);
  if (!attendu) continue;
  let lues = notes.map(lireNote);
  let lignes = lues.flatMap(note => note.lignes);
  // La note écrit « p. » devant toute page, chiffres romains compris, et « chapitre » devant un chapitre dont
  // le titre n'est qu'un numéro ; les listes de l'outil Python ne disent pas lequel des deux est un endroit.
  // La comparaison porte donc sur la suite des endroits, sans ces deux mots ni leur ponctuation.
  let nu = texte => propre(String(texte).replace(/(^|[;,] )(?:p\. |chapitre )/g, "$1").replace(/ ; /g, ", "));
  let cle = ligne => `${ligne.mot} | ${ligne.section} | ${nu(ligne.pages)}`;
  let ici = lignes.map(cle);
  let la = attendu.retenus.map(ligne => `${ligne.lemme} | ${SECTIONS[ligne.categorie]} | ${nu(lieu(ligne.pages))}`);
  let ecartes = lues.flatMap(note => Object.entries(note.sections).filter(([section]) => section.startsWith("Écarté")))
    .flatMap(([, rangees]) => rangees).reduce((somme, cases) => somme + Number(/\((\d+)\)$/.exec(cases[0])[1]), 0);
  if (!estPdf) {
    same(`${nom} : mêmes mots, mêmes catégories, mêmes pages que l'outil Python, dans le même ordre (${la.length} mots)`,
      ici.filter((ligne, rang) => ligne !== la[rang]).slice(0, 8), []);
    same(`${nom} : même nombre de mots retenus et écartés`, [ici.length, ecartes], [attendu.retenus.length, attendu.ecartes.length]);
    let definitions = attendu.retenus.map(ligne => propre((ligne.mentions ? ligne.mentions + " — " : "") + ligne.definition));
    same(`${nom} : mêmes définitions et mentions`, lignes.map(ligne => ligne.definition).filter((definition, rang) => definition !== definitions[rang]).slice(0, 5), []);
    same(`${nom} : mêmes phrases`, lignes.map(ligne => ligne.phrase).filter((phrase, rang) => phrase !== propre(attendu.retenus[rang].phrase)).slice(0, 5), []);
  }
  else {
    let manquants = la.filter(ligne => !ici.includes(ligne)), enPlus = ici.filter(ligne => !la.includes(ligne));
    same(`${nom} : aucun mot de l'outil Python ne manque (${la.length} mots)`, manquants.slice(0, 8), []);
    check(`${nom} : au plus 3 % de mots en plus (${enPlus.length})`, enPlus.length <= 0.03 * la.length, enPlus);
  }
}
check("le fil de travail est arrêté", zotmots().fil === null);
same("aucune erreur n'est consignée", errors(), []);
return results;
