// Enregistre, pour chaque PDF de --livres, le texte que Zotero en tire : tests/parite_pdf.test.cjs
// le compare ensuite au résultat de l'outil Python. Le dossier .parite n'est pas suivi par git.
let ecrits = {};
for (let [nom, chemin] of Object.entries(LIVRES).filter(([nom]) => nom.toLowerCase().endsWith(".pdf"))) {
  let { piece } = await documentAvec(nom, chemin);
  let lu = await zotmots().texteDuPdf(piece);
  await IOUtils.writeUTF8(PathUtils.join(DEPOT, ".parite", nom.replace(/\.pdf$/i, "") + ".zotero.txt"), lu.texte);
  ecrits[nom] = { pages: lu.pages, premierePage: lu.premierePage, longueur: lu.texte.length };
}
return ecrits;
