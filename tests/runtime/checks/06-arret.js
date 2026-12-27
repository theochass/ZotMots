// L'extension désactivée ne laisse rien derrière elle, et repart quand on la réactive.
errors();
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
let addon = await AddonManager.getAddonByID(PLUGIN_ID);
let livre = await documentAvec("Avant l'arrêt", ESSAIS.epub);
const accessible = async () => {
  try { return (await fetch("chrome://zotmots/content/manifest.json")).ok; }
  catch { return false; }
};
check("avant l'arrêt : l'entrée de menu, les textes et les fichiers de l'extension sont là",
  montree(await entreeDuMenu([livre.item])) && !!doc.querySelector('link[href="zotmots.ftl"]') && await accessible());
await fermerLeMenu();

// Une extraction en cours quand l'extension s'arrête : elle finit, ou elle est abandonnée sans erreur consignée.
let enCours = zotmots().extraire([livre.item], win);
await addon.disable();
await until(() => !Zotero.ZotMots, 10000);
let bilans = await enCours.catch(erreur => [{ erreur: String(erreur) }]);
check("une extraction en cours à l'arrêt se termine sans erreur imprévue",
  bilans.length === 0 || bilans[0].notes?.length === 1 || bilans[0].erreur === "l'extension a été arrêtée avant la fin de l'analyse.", bilans.map(bilan => bilan.erreur));
check("l'extension est arrêtée", !Zotero.ZotMots && !addon.isActive);
let entree = await entreeDuMenu([livre.item]);
check("l'entrée de menu a disparu", !entree);
check("le fichier de textes n'est plus lié à la fenêtre", !doc.querySelector('link[href="zotmots.ftl"]'));
await fermerLeMenu();
same("l'arrêt ne consigne aucune erreur", errors(), []);
check("les fichiers de l'extension ne sont plus accessibles", !(await accessible()));
// La question elle-même fait dire à Zotero que l'adresse n'existe plus : ce n'est pas une erreur de l'extension.
errors();

await addon.enable();
await until(() => Zotero.ZotMots, 15000);
check("réactivée, l'extension redémarre", !!Zotero.ZotMots && addon.isActive);
let autre = await documentAvec("Après la reprise", ESSAIS.epub);
let revenue = await entreeDuMenu([autre.item]);
same("l'entrée de menu est revenue, avec son libellé", [montree(revenue), revenue?.getAttribute("label")], [true, "Extraire les mots rares"]);
await choisir(revenue);
same("et l'extraction fonctionne de nouveau", [autre.item.getNotes().length, lireNote(notesDe(autre.item)[0] ?? "").lignes.length], [1, 8]);
same("aucune erreur n'est consignée", errors(), []);
return results;
