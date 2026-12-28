/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Démarrage et arrêt de l'extension dans Zotero.
 *
 * Zotero charge ce fichier pour toute extension de ce genre (« bootstrap ») et y appelle les
 * fonctions startup, shutdown, install, uninstall, onMainWindowLoad et onMainWindowUnload.
 * Rien d'autre ne se décide ici : le fichier charge zotmots.js, où se trouve toute l'extension
 * côté Zotero, et lui transmet ces appels. Le moteur d'analyse (dossier moteur/) n'est pas
 * chargé ici : il tourne dans un fil de travail, que zotmots.js lance au besoin. */

// L'objet dans lequel zotmots.js est chargé ; null quand l'extension est arrêtée.
var scope;

/* Appelé par Zotero quand l'extension démarre : au lancement de Zotero, à l'installation, à
 * l'activation. « rootURI » est l'adresse du paquet de l'extension, barre finale comprise. */
function startup({ id, rootURI, version }) {
  // zotmots.js est chargé dans un objet à part : sa déclaration « var ZotMots » y devient
  // scope.ZotMots, et les globales dont il se sert (celles que Zotero donne à ce fichier-ci)
  // lui sont passées par leur nom.
  scope = { Zotero, Services, IOUtils, PathUtils, ChromeWorker, Localization, Components };
  Services.scriptloader.loadSubScript(rootURI + "zotmots.js", scope);
  scope.ZotMots.demarrer({ id, rootURI, version });
  // Zotero n'annonce que les fenêtres qui s'ouvriront plus tard : celles qui sont déjà
  // ouvertes sont préparées tout de suite.
  for (let window of Zotero.getMainWindows()) onMainWindowLoad({ window });
}

/* Appelé par Zotero pour chaque fenêtre principale qui s'ouvre. « scope » peut être vide :
 * la fenêtre s'ouvre alors que l'extension est arrêtée. */
function onMainWindowLoad({ window }) {
  scope?.ZotMots.ouvrirFenetre(window);
}

// Appelé par Zotero quand une fenêtre principale se ferme.
function onMainWindowUnload({ window }) {
  scope?.ZotMots.fermerFenetre(window);
}

/* Appelé par Zotero quand l'extension s'arrête : désactivation, désinstallation, mise à jour,
 * et fermeture de Zotero. « reason » est un des codes du gestionnaire d'extensions de Firefox. */
function shutdown(data, reason) {
  // Zotero se ferme : il n'y a rien à défaire.
  if (reason === 2 /* APP_SHUTDOWN */) return;
  scope?.ZotMots.arreter();
  scope = null;
}

// Appelées par Zotero à l'installation et à la désinstallation : l'extension n'a rien à y faire.
function install() {}
function uninstall() {}
