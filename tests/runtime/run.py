#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Lance les contrôles de tests/runtime/checks dans un vrai Zotero.

Zotero est démarré sans fenêtre, sur un profil et un dossier de données créés pour
l'occasion dans un dossier temporaire : aucune bibliothèque existante n'est lue ni
modifiée, et aucune requête ne sort de l'ordinateur. L'extension fabriquée y est
installée, chaque fichier de contrôle est évalué dans Zotero par son port de
débogage, puis Zotero est fermé.

    python3 tests/runtime/run.py                  # tous les contrôles
    python3 tests/runtime/run.py 02 05            # ceux dont le nom commence ainsi
    python3 tests/runtime/run.py --locale en-US --keep
    python3 tests/runtime/run.py --livres ../MotsRares/livres   # avec de vrais livres
    python3 tests/runtime/run.py --script essai.js              # un script à soi, après l'installation
    python3 tests/runtime/run.py --captures docs/images         # les images du README

Les livres d'essai (un ePub et un PDF) sont inventés et fabriqués ici. Les contrôles
qui lisent de vrais livres ne tournent que si --livres désigne un dossier qui les contient.
"""
# Les contrôles sont dans checks/, et ce qui leur sert à tous dans lib.js ; essais.py fabrique les
# livres inventés. Ce script pilote Zotero par son port de débogage, comme le ferait l'outil de
# développement de Firefox : c'est la partie la plus exposée à un changement de Zotero.
import argparse, glob, json, os, platform, shutil, socket, subprocess, sys, tempfile, time, uuid

# Ce dossier, et celui du dépôt.
ICI = os.path.dirname(os.path.abspath(__file__))
DEPOT = os.path.dirname(os.path.dirname(ICI))
sys.path.insert(0, ICI)
import essais  # noqa: E402

# L'identifiant de l'extension : celui de manifest.json.
IDENTIFIANT = "mots-rares@local.zotero.plugins"

# Les préférences du profil jetable : un dossier de données à lui, pas d'assistant de premier
# lancement ni d'installation dans un traitement de texte, le port de débogage permis.
PREFS = """
user_pref("extensions.zotero.dataDir", %(data)s);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zotero.automaticScraperUpdates", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zotero.streaming.enabled", false);
user_pref("extensions.zotero.retractions.enabled", false);
user_pref("extensions.zotero.showPostUpgradeBanner", false);
user_pref("extensions.zotero.sync.reminder.setUp.enabled", false);
user_pref("extensions.zotero.sync.reminder.autoSync.enabled", false);
user_pref("extensions.zoteroMacWordIntegration.skipInstallation", true);
user_pref("extensions.zoteroOpenOfficeIntegration.skipInstallation", true);
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.prompt-connection", false);
user_pref("devtools.chrome.enabled", true);
user_pref("app.update.enabled", false);
user_pref("browser.shell.checkDefaultBrowser", false);
// Aucune requête ne sort de l'ordinateur : tout part vers un port où personne ne répond, Zotero
// n'a pas le droit de le contourner pour ses propres requêtes, et il ne cherche pas de mises à jour.
user_pref("network.proxy.failover_direct", false);
user_pref("extensions.update.enabled", false);
user_pref("extensions.update.autoUpdateDefault", false);
user_pref("network.proxy.type", 1);
user_pref("network.proxy.http", "127.0.0.1");
user_pref("network.proxy.http_port", 9);
user_pref("network.proxy.ssl", "127.0.0.1");
user_pref("network.proxy.ssl_port", 9);
user_pref("network.proxy.no_proxies_on", "");
"""

# Ce qui entoure chaque contrôle évalué dans Zotero : attendre que Zotero soit prêt, refuser de
# tourner ailleurs que dans le profil d'essai, donner au contrôle ses constantes, puis écrire ce
# qu'il rend, ou son erreur, dans un fichier que ce script relit.
ENVELOPPE = """(async () => {
  let payload;
  try {
    const { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
    const ROOT = %(root)s, XPI = %(xpi)s, VERSION = %(version)s, PLUGIN_ID = %(id)s, CAPTURES = %(captures)s,
      ESSAIS = %(essais)s, LIVRES = %(livres)s, DEPOT = %(depot)s;
    await Zotero.initializationPromise;
    // Jamais ailleurs que dans le profil fait pour ces contrôles.
    if (!Zotero.DataDirectory.dir.startsWith(ROOT) || !PathUtils.profileDir.startsWith(ROOT)) throw new Error("not the test profile");
    for (let i = 0; i < 300 && !Zotero.getMainWindow()?.ZoteroPane; i++) await new Promise(resolve => setTimeout(resolve, 100));
    const win = Zotero.getMainWindow();
    let value = await (async () => {
%(body)s
    })();
    payload = { ok: true, value: value === undefined ? null : value };
  }
  catch (error) {
    payload = { ok: false, error: String(error), stack: String(error && error.stack || "") };
  }
  await IOUtils.writeUTF8(%(out)s, JSON.stringify(payload));
})();"""


class Debogueur:
    """Les quelques messages du protocole de débogage à distance de Firefox dont on a besoin."""

    # Ouvre la connexion ; Zotero salue le premier.
    def __init__(self, port, delai):
        self.prise = socket.create_connection(("127.0.0.1", port), timeout=delai)
        self.tampon = b""
        self.recevoir()  # salutation

    # Un paquet s'écrit : sa longueur en octets, deux-points, puis son contenu en JSON.
    def envoyer(self, paquet):
        donnees = json.dumps(paquet).encode()
        self.prise.sendall(str(len(donnees)).encode() + b":" + donnees)

    # Rend le paquet suivant, en entier, quel que soit le découpage de la connexion.
    def recevoir(self):
        while b":" not in self.tampon:
            self.tampon += self.lire()
        tete, reste = self.tampon.split(b":", 1)
        taille = int(tete)
        while len(reste) < taille:
            reste += self.lire()
        self.tampon = reste[taille:]
        return json.loads(reste[:taille])

    # Lit ce qui est arrivé ; une connexion fermée est une erreur.
    def lire(self):
        morceau = self.prise.recv(65536)
        if not morceau:
            raise EOFError("Zotero a fermé la connexion")
        return morceau

    # Envoie un paquet et rend la première réponse qui convient, les autres messages étant ignorés.
    def demander(self, paquet, voulu):
        self.envoyer(paquet)
        while True:
            reponse = self.recevoir()
            if voulu(reponse):
                return reponse

    # Fait évaluer du code dans le processus principal de Zotero : on demande ce processus, puis sa
    # console, à laquelle le code est envoyé. Rend le message qui annonce la fin de l'évaluation.
    def evaluer(self, code):
        processus = self.demander({"to": "root", "type": "getProcess", "id": 0}, lambda r: "processDescriptor" in r or "error" in r)
        cible = self.demander({"to": processus["processDescriptor"]["actor"], "type": "getTarget"}, lambda r: "process" in r or "error" in r)
        self.envoyer({"to": cible["process"]["consoleActor"], "type": "evaluateJSAsync", "text": code})
        resultat = None
        while True:
            reponse = self.recevoir()
            if "resultID" in reponse and reponse.get("type") != "evaluationResult":
                resultat = reponse["resultID"]
            elif reponse.get("type") == "evaluationResult" and (resultat is None or reponse.get("resultID") == resultat):
                return reponse


# Évalue le corps d'un contrôle dans Zotero. Rend ce qu'il a écrit : {"ok": True, "value": …}, ou
# {"ok": False, "error": …}, y compris quand rien n'est venu dans le délai. Le résultat passe par
# un fichier, parce que le contrôle est asynchrone et finit après la réponse du débogueur.
def evaluer(port, racine, constantes, corps, delai):
    sortie = os.path.join(racine, "out", "result-%s.json" % uuid.uuid4().hex)
    code = ENVELOPPE % dict(constantes, body=corps, out=json.dumps(sortie))
    reponse = Debogueur(port, delai).evaluer(code)
    if reponse.get("exceptionMessage"):
        return {"ok": False, "error": reponse["exceptionMessage"]}
    echeance = time.time() + delai
    while time.time() < echeance:
        if os.path.exists(sortie):
            try:
                with open(sortie, encoding="utf-8") as fichier:
                    donnees = json.load(fichier)
                os.remove(sortie)
                return donnees
            except json.JSONDecodeError:
                pass
        time.sleep(0.1)
    return {"ok": False, "error": "pas de résultat après %d s" % delai}


# L'endroit où Zotero est installé d'ordinaire, selon le système.
def zotero_par_defaut():
    systeme = platform.system()
    if systeme == "Darwin":
        return "/Applications/Zotero.app/Contents/MacOS/zotero"
    if systeme == "Windows":
        return os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Zotero", "zotero.exe")
    return shutil.which("zotero") or "zotero"


# Supprime le dossier temporaire, en s'y reprenant : Zotero peut tarder à lâcher ses fichiers.
def supprimer(racine):
    # macOS interdit de supprimer les dossiers qu'il crée dans un dossier personnel (Library, Downloads) : lever d'abord cela.
    if platform.system() == "Darwin":
        subprocess.run(["chmod", "-R", "-N", racine], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(10):
        shutil.rmtree(racine, ignore_errors=True)
        if not os.path.exists(racine):
            return
        time.sleep(0.5)
    print("Impossible de supprimer %s" % racine)


# Un port libre de cet ordinateur, choisi par le système.
def port_libre():
    with socket.socket() as sonde:
        sonde.bind(("127.0.0.1", 0))
        return sonde.getsockname()[1]


# Fabrique l'extension, prépare le profil jetable, lance Zotero, joue les contrôles et affiche
# leur résultat. Le code de sortie est 1 si un contrôle échoue.
def main():
    lecteur = argparse.ArgumentParser(description="Lance les contrôles de l'extension dans un vrai Zotero sans fenêtre, sur un profil jetable.")
    lecteur.add_argument("only", nargs="*", help="ne lancer que les contrôles dont le nom de fichier commence par l'un de ces textes")
    lecteur.add_argument("--zotero", default=zotero_par_defaut(), help="le programme Zotero (par défaut : %(default)s)")
    lecteur.add_argument("--locale", help="langue de Zotero, par exemple fr ou en-US (par défaut : celle du système)")
    lecteur.add_argument("--keep", action="store_true", help="garder le profil temporaire après les contrôles")
    lecteur.add_argument("--timeout", type=int, default=240, help="secondes accordées à chaque contrôle (par défaut : %(default)s)")
    lecteur.add_argument("--livres", metavar="DOSSIER", help="dossier de vrais livres (ePub, PDF) pour les contrôles qui en lisent")
    lecteur.add_argument("--script", metavar="FICHIER", action="append", default=[], help="après l'installation, évaluer ce fichier et afficher ce qu'il rend, à la place des contrôles")
    lecteur.add_argument("--captures", metavar="DOSSIER", help="à la place des contrôles, écrire les images du README dans ce dossier")
    options = lecteur.parse_args()

    with open(os.path.join(DEPOT, "manifest.json"), encoding="utf-8") as fichier:
        version = json.load(fichier)["version"]
    xpi = os.path.join(DEPOT, "dist", "ZotMots-%s.xpi" % version)
    subprocess.run([sys.executable, os.path.join(DEPOT, "scripts", "build.py")], check=True, stdout=subprocess.DEVNULL)
    if not os.path.exists(options.zotero) and not shutil.which(options.zotero):
        sys.exit("Zotero est introuvable à %s : donner son chemin avec --zotero" % options.zotero)

    # Une espace et un accent dans le chemin, comme en ont les vrais profils (« Application Support »).
    racine = os.path.realpath(tempfile.mkdtemp(prefix="zotmots essai é-"))
    for nom in ("profile", "data", "home", "out", "essais"):
        os.makedirs(os.path.join(racine, nom))
    with open(os.path.join(racine, "profile", "user.js"), "w", encoding="utf-8") as fichier:
        fichier.write(PREFS % {"data": json.dumps(os.path.join(racine, "data"))})
        if options.locale:
            fichier.write('user_pref("intl.locale.requested", %s);\n' % json.dumps(options.locale))
    # L'extension est installée depuis une copie : une fabrication ultérieure ne dérange pas des contrôles en cours.
    installee = os.path.join(racine, "out", os.path.basename(xpi))
    shutil.copy(xpi, installee)
    # Les livres inventés, et les vrais s'il y en a : lus sur place, jamais modifiés.
    fichiers_d_essai = essais.fabriquer(os.path.join(racine, "essais"))
    livres = {}
    if options.livres:
        dossier = os.path.abspath(options.livres)
        livres = {nom: os.path.join(dossier, nom) for nom in sorted(os.listdir(dossier)) if nom.lower().endswith((".epub", ".pdf"))}

    port = port_libre()
    # Zotero reçoit un dossier personnel vide, pour ne rien lire de celui de l'utilisateur, et
    # tourne sans fenêtre.
    environnement = dict(os.environ, HOME=os.path.join(racine, "home"), CFFIXED_USER_HOME=os.path.join(racine, "home"), MOZ_HEADLESS="1")
    journal = open(os.path.join(racine, "out", "zotero.log"), "w")
    zotero = subprocess.Popen([options.zotero, "-profile", os.path.join(racine, "profile"), "-datadir", os.path.join(racine, "data"),
                               "-no-remote", "-start-debugger-server", str(port)], env=environnement, stdout=journal, stderr=subprocess.STDOUT)
    captures = os.path.abspath(options.captures) if options.captures else None
    if captures:
        os.makedirs(captures, exist_ok=True)
    constantes = {"root": json.dumps(racine), "xpi": json.dumps(installee), "version": json.dumps(version), "id": json.dumps(IDENTIFIANT),
                  "captures": json.dumps(captures), "essais": json.dumps(fichiers_d_essai), "livres": json.dumps(livres), "depot": json.dumps(DEPOT)}
    echecs = 0
    try:
        # Attendre que Zotero ouvre son port de débogage.
        echeance = time.time() + 90
        while True:
            try:
                socket.create_connection(("127.0.0.1", port), timeout=2).close()
                break
            except OSError:
                if zotero.poll() is not None:
                    sys.exit("Zotero s'est arrêté avant de pouvoir être joint ; voir %s" % journal.name)
                if time.time() > echeance:
                    sys.exit("Zotero n'a pas ouvert son port de débogage ; voir %s" % journal.name)
                time.sleep(0.5)
        with open(os.path.join(ICI, "lib.js"), encoding="utf-8") as fichier:
            bibliotheque = fichier.read()
        pret = evaluer(port, racine, constantes, "await Zotero.uiReadyPromise; return [Zotero.version, Zotero.locale, Services.appinfo.OS];", 120)
        if not pret.get("ok"):
            sys.exit("Zotero n'a pas pu être piloté : %s" % pret.get("error"))
        print("Zotero %s, %s, %s ; ZotMots %s" % (*pret["value"], version))
        chemins = sorted(glob.glob(os.path.join(ICI, "checks", "*.js")))
        if captures:
            # Les images sont prises une fois l'extension installée, et rien d'autre.
            chemins = [chemin for chemin in chemins if os.path.basename(chemin).startswith("01")] + [os.path.join(ICI, "captures.js")]
        elif options.script:
            chemins = [chemin for chemin in chemins if os.path.basename(chemin).startswith("01")] + [os.path.abspath(chemin) for chemin in options.script]
        for chemin in chemins:
            nom = os.path.basename(chemin)
            libre = os.path.abspath(chemin) in [os.path.abspath(script) for script in options.script]
            # Le premier contrôle installe l'extension : il tourne toujours.
            if options.only and not captures and not libre and not nom.startswith("01") and not any(nom.startswith(prefixe) for prefixe in options.only):
                continue
            with open(chemin, encoding="utf-8") as fichier:
                resultat = evaluer(port, racine, constantes, bibliotheque + "\n" + fichier.read(), options.timeout)
            print("\n" + nom)
            if not resultat.get("ok"):
                echecs += 1
                print("  N'A PAS TOURNÉ  %s\n%s" % (resultat.get("error"), resultat.get("stack", "")))
                continue
            if libre:
                print(json.dumps(resultat["value"], ensure_ascii=False, indent=1))
                continue
            for libelle, reussi, detail in resultat["value"]:
                echecs += not reussi
                print("  %s  %s%s" % ("ok  " if reussi else "FAIL", libelle, "" if reussi else "\n        " + detail))
        print("\n%s" % ("Tous les contrôles passent." if not echecs else "%d contrôle(s) en échec." % echecs))
    finally:
        # Demander à Zotero de se fermer ; à défaut, l'arrêter.
        try:
            evaluer(port, racine, constantes, "setTimeout(() => Services.startup.quit(Services.startup.eForceQuit), 200); return true;", 10)
            zotero.wait(timeout=30)
        except Exception:
            zotero.terminate()
        journal.close()
        if options.keep:
            print("Profil gardé dans %s" % racine)
        else:
            supprimer(racine)
    sys.exit(1 if echecs else 0)


if __name__ == "__main__":
    main()
