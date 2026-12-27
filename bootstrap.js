/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Démarrage et arrêt de l'extension dans Zotero. */
var scope;

function startup({ id, rootURI, version }) {
  scope = { Zotero, Services, IOUtils, PathUtils, ChromeWorker, Localization, Components };
  Services.scriptloader.loadSubScript(rootURI + "zotmots.js", scope);
  scope.ZotMots.demarrer({ id, rootURI, version });
  for (let window of Zotero.getMainWindows()) onMainWindowLoad({ window });
}

function onMainWindowLoad({ window }) {
  scope?.ZotMots.ouvrirFenetre(window);
}

function onMainWindowUnload({ window }) {
  scope?.ZotMots.fermerFenetre(window);
}

function shutdown(data, reason) {
  // Zotero se ferme : il n'y a rien à défaire.
  if (reason === 2 /* APP_SHUTDOWN */) return;
  scope?.ZotMots.arreter();
  scope = null;
}

function install() {}
function uninstall() {}
