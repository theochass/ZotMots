/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Extraction du texte d'un ePub.
 *
 * - suivre l'ordre du « spine » du fichier OPF, pas l'ordre alphabétique des fichiers ;
 * - exclure les pages annexes : couverture, titre, crédits, « Du même auteur », copyright, table ;
 * - page : utiliser les repères d'édition (page-map.xml, pageList, page-list, id="page_371").
 *   Un repère peut se trouver au milieu d'un paragraphe : la page se lit à la position
 *   exacte du mot. Sans repère, donner le chapitre ;
 * - italiques : souvent codées par une classe CSS : lire la feuille de style.
 *
 * Le livre est seulement lu : rien n'y est écrit.
 * Ce fichier suit pas à pas « extraction_epub.py » de l'outil Python Mots rares. */
var MotsEpub = (function () {
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Outils = charger ? require("./outils.js") : MotsOutils;
  const Zip = charger ? require("./zip.js") : MotsZip;
  const Xml = charger ? require("./xml.js") : MotsXml;
  const Html = charger ? require("./html.js") : MotsHtml;

  const E = Outils.ESPACE;
  // Balises qui ouvrent et ferment un bloc de texte.
  const BLOCS = new Set([
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "div", "td", "th", "dt", "dd",
    "pre", "figcaption", "caption", "section", "article", "aside", "header", "footer", "nav",
    "ul", "ol", "dl", "table", "tr", "body", "hr", "figure", "address", "center"]);
  const TITRES = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
  // Balises dont le contenu n'est pas du texte du livre.
  const IGNOREES = new Set(["head", "script", "style", "title", "svg", "math", "rt", "rp"]);
  // Balises sans contenu ni fermeture.
  const VIDES = new Set(["br", "img", "hr", "meta", "link", "input", "area", "base", "col", "embed", "source", "track", "wbr"]);
  // Balises que les navigateurs composent en italique sans feuille de style.
  const ITALIQUES_PAR_DEFAUT = ["i", "em", "cite", "dfn", "var"];

  // Types du guide (ePub 2) ou des « landmarks » (ePub 3) qui désignent une page annexe.
  const TYPES_ANNEXES = {
    "cover": "couverture",
    "title-page": "page de titre", "titlepage": "page de titre",
    "halftitlepage": "page de titre", "half-title-page": "page de titre",
    "toc": "table",
    "copyright-page": "copyright", "copyright": "copyright",
    "colophon": "crédits",
  };
  // Au-delà de cette longueur, un fichier n'est pas une simple page de couverture, de titre,
  // de copyright ou de table, quoi qu'en dise le guide du livre.
  const LONGUEUR_MAX_PAGE_ANNEXE = 3000;

  const ESPACES = /[ \t\r\n\f]+/g;
  const APPEL_DE_NOTE = new RegExp(`^[\\p{Nd}${E}*,\\[\\]()]+$`, "u");
  const ID_DE_PAGE = /^(?:page|pg|pagebreak)[_\-.]?(\p{Nd}+|[ivxlcdm]+)\n?$/iu;
  const NUMERO_FINAL = /(\p{Nd}+|[ivxlcdm]+)\n?$/iu;
  const MEME_AUTEUR = /^(ouvrages |oeuvres |livres )?(du|de la|des) memes? aut(eur|rice|eure)s?\b/;
  const CREDITS = /^credits?\b/;
  const TABLE = /^(table( des matieres)?|sommaire)\n?$/;
  const COPYRIGHT = /©|\bisbn\b|tous droits (de|reserves)|depot legal|\bcopyright\b/;
  const STYLE_ITALIQUE = new RegExp(`font-style[${E}]*:[${E}]*(italic|oblique|normal)`, "i");
  const POLICE_ITALIQUE = new RegExp(`(^|;)[${E}]*font[${E}]*:[^;]*\\b(italic|oblique)\\b`, "i");
  const SEPARATEUR = new RegExp(`[${E}]+`);
  const FIN_BLANCHE = new RegExp(`[${E}]+$`);
  const PROTOCOLE = /^[a-z][a-z0-9+.-]*:/;

  // L'ePub ne peut pas être lu ; le message, en français, dit pourquoi.
  class ErreurEpub extends Error {}

  const mots = texte => texte.split(SEPARATEUR).filter(Boolean);

  // Minuscules, sans accents ni ligatures, espaces réduits : pour comparer des intitulés.
  function simplifier(texte) {
    texte = texte.replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae");
    texte = texte.toLowerCase().replace(/’/g, "'").normalize("NFKD");
    // Les accents s'en vont ; la cédille reste le temps de rendre « c » pour « ç ».
    texte = texte.replace(/(?!\u0327)\p{Mn}/gu, "").replace(/c\u0327/g, "c");
    return texte.replace(/[\u00a0\u202f]/g, " ").replace(ESPACES, " ").replace(/^[ .:–—-]+|[ .:–—-]+$/g, "");
  }

  // « %C3%A9 » se lit « é » (urllib.parse.unquote) ; une suite invalide reste telle quelle.
  function declarer(reference) {
    if (!reference.includes("%")) return reference;
    let decodeur = new TextDecoder("utf-8");
    return reference.replace(/(?:%[0-9a-fA-F]{2})+/g, suite => {
      let octets = new Uint8Array(suite.length / 3);
      for (let rang = 0; rang < octets.length; rang++) octets[rang] = parseInt(suite.slice(rang * 3 + 1, rang * 3 + 3), 16);
      return decodeur.decode(octets);
    });
  }

  // Sépare « fichier#ancre » en [fichier, ancre].
  function couper(reference) {
    let diese = reference.indexOf("#");
    return diese < 0 ? [declarer(reference), ""] : [declarer(reference.slice(0, diese)), declarer(reference.slice(diese + 1))];
  }

  // posixpath.normpath : « a/./b/../c » se lit « a/c ».
  function normaliserChemin(chemin) {
    if (!chemin) return ".";
    let racine = chemin.startsWith("/") ? (chemin.startsWith("//") && !chemin.startsWith("///") ? "//" : "/") : "";
    let parties = [];
    for (let partie of chemin.split("/")) {
      if (!partie || partie === ".") continue;
      if (partie !== ".." || (!racine && !parties.length) || (parties.length && parties[parties.length - 1] === "..")) parties.push(partie);
      else if (parties.length) parties.pop();
    }
    return racine + parties.join("/") || ".";
  }

  // Chemin, dans l'archive, d'une référence relative à un fichier de l'archive.
  function rejoindre(fichierDeDepart, reference) {
    if (!reference) return fichierDeDepart;
    if (reference.startsWith("/")) return normaliserChemin(reference);
    let dossier = fichierDeDepart.slice(0, fichierDeDepart.lastIndexOf("/") + 1);
    // posixpath.dirname retire les barres finales, sauf pour la racine.
    if (dossier && !/^\/+$/.test(dossier)) dossier = dossier.replace(/\/+$/, "") + "/";
    return normaliserChemin(dossier + reference);
  }

  function nomDeFichier(chemin) {
    return chemin.slice(chemin.lastIndexOf("/") + 1);
  }

  /* Ce qu'une feuille de style compose en italique.
   * Rend trois ensembles : classes en italique, balises en italique, classes qui reviennent au romain. */
  function reglesItalique(css) {
    let classes = new Set(), balises = new Set(), classesRomaines = new Set();
    css = css.replace(/\/\*[^]*?\*\//g, "");
    for (let [, selecteurs, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      let style = STYLE_ITALIQUE.exec(declarations);
      let italique;
      if (style) italique = style[1].toLowerCase() !== "normal";
      else if (POLICE_ITALIQUE.test(declarations)) italique = true;
      else continue;
      for (let selecteur of selecteurs.split(",")) {
        let parties = mots(selecteur);
        if (!parties.length) continue;
        let dernier = parties[parties.length - 1].replace(/::?[\p{L}\p{N}_-]+(\([^)]*\))?/gu, "");
        let classesDuSelecteur = [...dernier.matchAll(/\.([\p{L}\p{N}_-]+)/gu)].map(trouve => trouve[1]);
        let balise = /^[a-zA-Z][\p{L}\p{N}_-]*/u.exec(dernier);
        if (classesDuSelecteur.length) {
          for (let classe of classesDuSelecteur) (italique ? classes : classesRomaines).add(classe);
        }
        else if (balise && italique) balises.add(balise[0].toLowerCase());
      }
    }
    return [classes, balises, classesRomaines];
  }

  const ETAT_VIDE = { balise: "", italique: false, ignore: false, titre: false, exposant: false, lien: false };

  // Lit un fichier XHTML du livre et le découpe en blocs.
  class LecteurTexte {
    constructor(extraction, chemin) {
      this.extraction = extraction;
      this.chemin = chemin;
      this.nom = nomDeFichier(chemin);
      this.cibles = extraction.cibles.get(chemin) || new Map();
      this.chapitres = extraction.chapitres.get(chemin) || new Map();
      this.pile = [];
      this.blocs = [];
      // Pour chaque bloc, les liens qu'il contient [fichier, ancre] : renvois des notes.
      this.renvoisDesBlocs = [];
      this.longueurDesLiens = 0;
      this.nombreDeLiens = 0;
      this.vider();
    }

    get etat() {
      return this.pile.length ? this.pile[this.pile.length - 1] : ETAT_VIDE;
    }

    vider() {
      this.morceaux = [];
      this.longueur = 0;
      this.espace = false;
      this.reperes = [];
      this.italiques = [];
      this.renvois = [];
      this.blocTitre = false;
    }

    // ---- Balises ----

    debut(balise, attributs) {
      if (BLOCS.has(balise)) this.cloreBloc();
      let sautDePage = (attributs.get("epub:type") || "").includes("pagebreak") || attributs.get("role") === "doc-pagebreak";
      let ancre = attributs.get("id") || (balise === "a" ? attributs.get("name") : null);
      if (ancre || sautDePage) this.noterAncre(ancre, attributs, sautDePage);
      if (balise === "br") {
        if (this.longueur) {
          this.morceaux.push("\n");
          this.longueur += 1;
          this.espace = false;
        }
        return;
      }
      if (VIDES.has(balise)) return;
      let parent = this.etat;
      let lien = attributs.get("href");
      this.pile.push({
        balise,
        italique: this.italique(balise, attributs, parent.italique),
        // Le numéro imprimé dans un saut de page n'est pas du texte du livre.
        ignore: parent.ignore || IGNOREES.has(balise) || sautDePage,
        titre: parent.titre || TITRES.has(balise),
        exposant: parent.exposant || balise === "sup",
        lien: parent.lien || (balise === "a" && Boolean(lien)),
      });
      if (balise === "a" && lien) {
        let [fichier, cible] = couper(lien);
        if (!PROTOCOLE.test(fichier)) {
          this.renvois.push([rejoindre(this.chemin, fichier), cible]);
          this.nombreDeLiens += 1;
        }
      }
    }

    fin(balise) {
      if (VIDES.has(balise)) return;
      for (let rang = this.pile.length - 1; rang >= 0; rang--) {
        if (this.pile[rang].balise === balise) {
          this.pile.length = rang;
          break;
        }
      }
      if (BLOCS.has(balise)) this.cloreBloc();
    }

    italique(balise, attributs, herite) {
      let extraction = this.extraction;
      let style = STYLE_ITALIQUE.exec(attributs.get("style") || "");
      if (style) return style[1].toLowerCase() !== "normal";
      let classes = mots(attributs.get("class") || "");
      if (classes.some(classe => extraction.classesItaliques.has(classe))) return true;
      if (classes.some(classe => extraction.classesRomaines.has(classe))) return false;
      if (extraction.balisesItaliques.has(balise)) {
        // Une emphase dans un passage déjà en italique revient au romain.
        return balise === "i" || balise === "em" ? !herite : true;
      }
      return herite;
    }

    noterAncre(ancre, attributs, sautDePage) {
      let extraction = this.extraction;
      let page = ancre && this.cibles.has(ancre) ? this.cibles.get(ancre) : null;
      if (page === null && sautDePage) {
        let titre = attributs.get("title");
        page = titre || (attributs.has("aria-label") ? attributs.get("aria-label") : null);
        if (!page && ancre) {
          let numero = NUMERO_FINAL.exec(ancre);
          if (numero) page = numero[1];
        }
      }
      if (page === null && ancre && !extraction.cibles.size) {
        // Livre sans table des pages : on se fie à la forme des identifiants.
        let reconnu = ID_DE_PAGE.exec(ancre);
        page = reconnu ? reconnu[1] : null;
      }
      if (page !== null) {
        page = Outils.rogner(String(page));
        extraction.page = page;
        extraction.pagesTrouvees += 1;
        if (this.longueur) this.reperes.push([this.longueur, page]);
        else this.reperes = [[0, page]];
      }
      if (ancre) {
        extraction.ancres.set(this.chemin + "\n" + ancre, extraction.page);
        if (this.chapitres.has(ancre)) extraction.chapitre = this.chapitres.get(ancre);
      }
    }

    // ---- Texte ----

    texte(donnees) {
      let etat = this.etat;
      if (etat.ignore) return;
      // Un appel de note en exposant (« 1 ») n'est pas du texte.
      if (etat.exposant && APPEL_DE_NOTE.test(donnees)) return;
      donnees = donnees.replace(ESPACES, " ");
      if (donnees.startsWith(" ")) {
        this.espace = true;
        donnees = donnees.replace(/^ +/, "");
      }
      if (!donnees) return;
      if (!this.longueur) {
        this.blocTitre = etat.titre;
        if (!this.reperes.length) this.reperes = [[0, this.extraction.page]];
      }
      else if (this.espace) {
        this.morceaux.push(" ");
        this.longueur += 1;
      }
      this.espace = donnees.endsWith(" ");
      donnees = donnees.replace(/ +$/, "");
      let debut = this.longueur;
      this.morceaux.push(donnees);
      this.longueur += donnees.length;
      if (etat.italique) {
        let derniere = this.italiques[this.italiques.length - 1];
        if (derniere && derniere[1] >= debut - 1) derniere[1] = this.longueur;
        else this.italiques.push([debut, this.longueur]);
      }
      if (etat.lien) this.longueurDesLiens += donnees.length;
    }

    cloreBloc() {
      let texte = this.morceaux.join("").replace(FIN_BLANCHE, "");
      if (texte) {
        let extraction = this.extraction;
        // Livre sans table : le dernier titre rencontré tient lieu de chapitre.
        if (this.blocTitre && !extraction.chapitres.size) extraction.chapitre = texte.replace(/\n/g, " ").replace(ESPACES, " ");
        this.blocs.push({
          texte, titre: this.blocTitre, chapitre: extraction.chapitre, source: this.nom,
          reperes: this.reperes.map(repere => [...repere]), italiques: this.italiques.map(italique => [...italique]),
        });
        this.renvoisDesBlocs.push([...this.renvois]);
      }
      this.vider();
    }
  }

  // Lit la structure du livre (OPF, tables, feuilles de style), puis son texte.
  class Extraction {
    // « archive » : une archive zip ouverte ; « entites » : la table des caractères nommés du HTML.
    constructor(archive, entites) {
      this.archive = archive;
      this.entites = entites;
      // Fichier -> Map(ancre ou "" -> page). L'ancre vide désigne le début du fichier.
      this.cibles = new Map();
      // Fichier -> Map(ancre ou "" -> titre de chapitre).
      this.chapitres = new Map();
      // Fichier -> type de page annexe, d'après le guide ou les « landmarks ».
      this.types = new Map();
      this.classesItaliques = new Set();
      this.balisesItaliques = new Set(ITALIQUES_PAR_DEFAUT);
      this.classesRomaines = new Set();
      this.ancres = new Map();
      this.page = null;
      this.chapitre = "";
      this.pagesTrouvees = 0;
      this.titre = "";
      this.auteurs = [];
      this.epine = [];
      this.lireOpf();
    }

    // ---- Lecture de l'archive ----

    texteDe(chemin) {
      let octets = this.archive.lire(chemin);
      if (octets === null) return null;
      for (let codage of ["utf-8", "utf-16"]) {
        try {
          if (codage === "utf-16") {
            let gros = octets[0] === 0xfe && octets[1] === 0xff;
            if (octets.length % 2) throw new Error("longueur impaire");
            return new TextDecoder(gros ? "utf-16be" : "utf-16le", { fatal: true }).decode(octets);
          }
          return new TextDecoder(codage, { fatal: true }).decode(octets);
        }
        catch (erreur) {
          continue;
        }
      }
      return new TextDecoder("utf-8").decode(octets);
    }

    xmlDe(chemin) {
      let octets = this.archive.lire(chemin);
      return octets === null ? null : Xml.lire(octets);
    }

    // ---- Structure ----

    lireOpf() {
      let conteneur = this.xmlDe("META-INF/container.xml");
      let cheminOpf = null;
      if (conteneur) {
        for (let element of Xml.tous(conteneur)) {
          if (element.nom === "rootfile" && element.attributs.get("full-path")) {
            cheminOpf = declarer(element.attributs.get("full-path"));
            break;
          }
        }
      }
      let opf = cheminOpf ? this.xmlDe(cheminOpf) : null;
      if (!opf) throw new ErreurEpub("Ce fichier n'est pas un ePub lisible : sa description (fichier OPF) est introuvable.");
      this.cheminOpf = cheminOpf;

      let manifeste = new Map(), epine = null, guide = [];
      for (let element of Xml.tous(opf)) {
        let attributs = element.attributs;
        if (element.nom === "item" && attributs.get("id") && attributs.get("href")) {
          manifeste.set(attributs.get("id"), {
            chemin: rejoindre(cheminOpf, couper(attributs.get("href"))[0]),
            type: (attributs.get("media-type") || "").toLowerCase(),
            proprietes: mots(attributs.get("properties") || ""),
          });
        }
        else if (element.nom === "spine") epine = element;
        else if (element.nom === "reference" && attributs.get("href")) {
          guide.push([(attributs.get("type") || "").toLowerCase(), attributs.get("href")]);
        }
        else if (element.nom === "title" && !this.titre && Xml.texteDirect(element)) this.titre = Outils.rogner(Xml.texteDirect(element));
        else if (element.nom === "creator" && Xml.texteDirect(element)) this.auteurs.push(Outils.rogner(Xml.texteDirect(element)));
      }
      if (!epine) throw new ErreurEpub("Ce fichier n'est pas un ePub lisible : il n'indique pas l'ordre de lecture (spine).");
      this.manifeste = manifeste;
      // L'ordre de lecture est celui du spine, pas celui des noms de fichiers.
      for (let element of epine.enfants) {
        if (element.nom === "itemref" && manifeste.has(element.attributs.get("idref"))) {
          this.epine.push(manifeste.get(element.attributs.get("idref")).chemin);
        }
      }

      this.verifierProtection();
      for (let [typeDePage, href] of guide) this.noterType(rejoindre(cheminOpf, couper(href)[0]), typeDePage);

      const premierConnu = (declare, type) => [declare, ...[...manifeste].filter(([, item]) => item.type === type).map(([ident]) => ident)]
        .find(ident => manifeste.has(ident));
      // Table des pages d'Adobe (page-map.xml).
      let ident = premierConnu(epine.attributs.get("page-map"), "application/oebps-page-map+xml");
      if (ident !== undefined) this.lirePageMap(manifeste.get(ident).chemin);
      // Table NCX (ePub 2) : chapitres et, parfois, liste des pages.
      ident = premierConnu(epine.attributs.get("toc"), "application/x-dtbncx+xml");
      if (ident !== undefined) this.lireNcx(manifeste.get(ident).chemin);
      // Document de navigation (ePub 3).
      for (let item of manifeste.values()) {
        if (item.proprietes.includes("nav")) {
          this.lireNav(item.chemin);
          this.noterType(item.chemin, "toc");
        }
      }
      // Feuilles de style : c'est là que se décide l'italique.
      for (let item of manifeste.values()) {
        if (item.type === "text/css" || item.chemin.toLowerCase().endsWith(".css")) {
          let css = this.texteDe(item.chemin);
          if (css) {
            let [classes, balises, romaines] = reglesItalique(css);
            for (let classe of classes) this.classesItaliques.add(classe);
            for (let balise of balises) this.balisesItaliques.add(balise);
            for (let classe of romaines) this.classesRomaines.add(classe);
          }
        }
      }
    }

    verifierProtection() {
      let chiffrement = this.xmlDe("META-INF/encryption.xml");
      if (!chiffrement) return;
      let chiffres = new Set();
      for (let element of Xml.tous(chiffrement)) {
        if (element.nom === "CipherReference" && element.attributs.get("URI")) {
          chiffres.add(rejoindre("", declarer(element.attributs.get("URI"))));
        }
      }
      if (this.epine.some(chemin => chiffres.has(chemin))) {
        throw new ErreurEpub("Ce livre est protégé (DRM) : son texte ne peut pas être lu.");
      }
    }

    noterType(chemin, typeDePage) {
      if (Object.prototype.hasOwnProperty.call(TYPES_ANNEXES, typeDePage) && !this.types.has(chemin)) {
        this.types.set(chemin, TYPES_ANNEXES[typeDePage]);
      }
    }

    // La première valeur notée pour un fichier et une ancre est gardée.
    noterCible(table, depart, reference, valeur) {
      let [fichier, ancre] = couper(reference);
      if (!valeur) return;
      let chemin = rejoindre(depart, fichier);
      if (!table.has(chemin)) table.set(chemin, new Map());
      if (!table.get(chemin).has(ancre)) table.get(chemin).set(ancre, valeur);
    }

    lirePageMap(chemin) {
      let racine = this.xmlDe(chemin);
      if (!racine) return;
      for (let element of Xml.tous(racine)) {
        if (element.nom === "page" && element.attributs.get("href") && element.attributs.get("name")) {
          this.noterCible(this.cibles, chemin, element.attributs.get("href"), Outils.rogner(element.attributs.get("name")));
        }
      }
    }

    lireNcx(chemin) {
      let racine = this.xmlDe(chemin);
      if (!racine) return;
      for (let element of Xml.tous(racine)) {
        if (element.nom !== "navPoint" && element.nom !== "pageTarget") continue;
        let intitule = "", source = null;
        for (let enfant of element.enfants) {
          if (enfant.nom === "navLabel") intitule = Outils.rogner(Xml.texteEntier(enfant).replace(ESPACES, " "));
          else if (enfant.nom === "content") source = enfant.attributs.has("src") ? enfant.attributs.get("src") : null;
        }
        if (!source) continue;
        if (element.nom === "navPoint") this.noterCible(this.chapitres, chemin, source, intitule);
        else this.noterCible(this.cibles, chemin, source, intitule || Outils.rogner(element.attributs.get("value") || ""));
      }
    }

    // Document de navigation d'un ePub 3 : pour chaque <nav>, ses liens.
    lireNav(chemin) {
      let texte = this.texteDe(chemin);
      if (!texte) return;
      let sections = new Map(), type = null, lien = null;
      new Html.LecteurHtml(this.entites, {
        debut: (balise, attributs) => {
          if (balise === "nav") type = Outils.rogner(attributs.get("epub:type") || attributs.get("role") || "").toLowerCase();
          else if (balise === "a" && type !== null && attributs.get("href")) {
            lien = [attributs.get("href"), "", Outils.rogner(attributs.get("epub:type") || "").toLowerCase()];
          }
        },
        texte: donnees => {
          if (lien) lien[1] += donnees;
        },
        fin: balise => {
          if (balise === "a" && lien) {
            if (!sections.has(type)) sections.set(type, []);
            sections.get(type).push([lien[0], Outils.rogner(lien[1].replace(ESPACES, " ")), lien[2]]);
            lien = null;
          }
          else if (balise === "nav") type = null;
        },
      }).lire(texte);
      for (let [typeDeSection, liens] of sections) {
        for (let [href, intitule, typeDuLien] of liens) {
          if (typeDeSection.includes("page-list")) this.noterCible(this.cibles, chemin, href, intitule);
          else if (typeDeSection.includes("landmarks")) this.noterType(rejoindre(chemin, couper(href)[0]), typeDuLien);
          else if (typeDeSection.includes("toc")) this.noterCible(this.chapitres, chemin, href, intitule);
        }
      }
    }

    // ---- Texte ----

    extraire() {
      let document = { blocs: [], annexes: [], avertissements: [], titre: this.titre };
      let renvois = [];
      let pagePortee = null;
      for (let chemin of this.epine) {
        let texte = this.texteDe(chemin);
        if (texte === null) {
          document.avertissements.push(`Fichier annoncé mais absent du livre : ${nomDeFichier(chemin)}.`);
          continue;
        }
        let cibles = this.cibles.get(chemin);
        // Un fichier sans aucun repère de page (notes rejetées en fin de chapitre, par exemple)
        // ne reprend pas la page du fichier précédent : elle serait fausse.
        this.page = cibles && cibles.size ? (cibles.has("") ? cibles.get("") : pagePortee) : null;
        let chapitres = this.chapitres.get(chemin);
        if (chapitres && chapitres.has("")) this.chapitre = chapitres.get("");
        let lecteur = new LecteurTexte(this, chemin);
        new Html.LecteurHtml(this.entites, {
          debut: (balise, attributs) => lecteur.debut(balise, attributs),
          fin: balise => lecteur.fin(balise),
          texte: donnees => lecteur.texte(donnees),
        }).lire(texte);
        lecteur.cloreBloc();
        if (cibles && cibles.size) pagePortee = this.page;
        let motif = this.motifAnnexe(chemin, lecteur);
        if (motif) {
          document.annexes.push(`${nomDeFichier(chemin)} : ${motif}`);
          continue;
        }
        document.blocs.push(...lecteur.blocs);
        renvois.push(...lecteur.renvoisDesBlocs);
      }

      // Notes sans page : on leur donne la page de l'appel de note auquel elles renvoient.
      document.blocs.forEach((bloc, rang) => {
        if (bloc.reperes.some(([, page]) => page !== null)) return;
        for (let [fichier, ancre] of renvois[rang]) {
          let page = this.ancres.get(fichier + "\n" + ancre);
          if (page !== null && page !== undefined) {
            bloc.reperes = [[0, page]];
            break;
          }
        }
      });
      if (!this.pagesTrouvees && !this.cibles.size) {
        document.avertissements.push("Ce livre n'a pas de repères de page : le chapitre est indiqué à la place de la page.");
      }
      return document;
    }

    // Si ce fichier est une page annexe, dit laquelle ; sinon null.
    motifAnnexe(chemin, lecteur) {
      let blocs = lecteur.blocs;
      let longueur = blocs.reduce((somme, bloc) => somme + Outils.longueur(bloc.texte), 0);
      // Le guide du livre peut se tromper : on ne le suit que pour une page courte
      // ou, pour la table, pour une page faite surtout de liens.
      let typeDeclare = this.types.get(chemin);
      if (typeDeclare && (longueur <= LONGUEUR_MAX_PAGE_ANNEXE
          || (typeDeclare === "table" && lecteur.longueurDesLiens >= 0.3 * longueur))) {
        return typeDeclare;
      }
      if (!blocs.length) return null;
      let premiers = blocs.slice(0, 2).map(bloc => simplifier(bloc.texte));
      if (premiers.some(texte => MEME_AUTEUR.test(texte))) return "« Du même auteur »";
      if (CREDITS.test(premiers[0])) return "crédits";
      if (TABLE.test(premiers[0])) return "table";
      if (lecteur.nombreDeLiens >= 5 && lecteur.longueurDesLiens >= 0.7 * longueur) return "table";
      let tout = () => simplifier(blocs.map(bloc => bloc.texte).join(" "));
      if (longueur <= LONGUEUR_MAX_PAGE_ANNEXE && COPYRIGHT.test(tout())) return "copyright";
      if (longueur <= 600 && this.titre && this.auteurs.length) {
        let texte = tout();
        if (texte.includes(simplifier(this.titre)) && this.auteurs.some(auteur => texte.includes(simplifier(auteur)))) return "page de titre";
      }
      return null;
    }
  }

  /* Le texte d'un ePub, en blocs, dans l'ordre de lecture.
   * « octets » : le contenu du fichier ; « entites » : donnees/entites.json. */
  function extraireEpub(octets, entites) {
    let archive;
    try {
      archive = new Zip.Archive(octets);
    }
    catch (erreur) {
      throw new ErreurEpub("Ce fichier n'est pas un ePub lisible.");
    }
    return new Extraction(archive, entites).extraire();
  }

  return { extraireEpub, ErreurEpub, reglesItalique, simplifier, rejoindre, couper };
})();

if (typeof module !== "undefined") module.exports = MotsEpub;
