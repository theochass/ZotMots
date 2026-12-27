// L'extension fabriquée s'installe et démarre.
errors();
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
let install = await AddonManager.getInstallForFile(Zotero.File.pathToFile(XPI));
await install.install();
await until(() => Zotero.ZotMots, 15000);
let addon = await AddonManager.getAddonByID(PLUGIN_ID);
check("l'extension est installée et active", addon?.isActive);
same("sa version est celle du manifeste", addon?.version, VERSION);
same("son nom est ZotMots", addon?.name, "ZotMots");
let icon = await new Promise(resolve => {
  let image = new win.Image();
  image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
  image.onerror = () => resolve(null);
  image.src = addon?.icons?.[48] || "";
});
same("son icône est dans le paquet et se dessine", [/icons\/icon-48\.png$/.test(addon?.icons?.[48] || ""), icon], [true, [48, 48]]);
check("l'extension a démarré", !!zotmots() && zotmots().version === VERSION);
same("le seuil par défaut est 2,5", [Zotero.Prefs.get("extensions.zotmots.seuil", true), zotmots().seuil()], ["2.5", 2.5]);
check("aucun fil de travail ne tourne avant qu'on le demande", zotmots().fil === null);
same("aucune erreur n'est consignée", errors(), []);
return results;
