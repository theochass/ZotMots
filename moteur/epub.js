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
 * Ce fichier suit pas à pas « extraction_epub.py » de l'outil Python Mots rares.
 *
 * L'archive est ouverte par zip.js, ses fichiers XML sont lus par xml.js et ses pages par
 * html.js. Le résultat est le « document » que décrit analyse.js. Les pages ne sont jamais
 * affichées : leurs images, leurs scripts et leurs liens vers l'extérieur ne sont pas suivis. */
var MotsEpub = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Outils = charger ? require("./outils.js") : MotsOutils;
  const Zip = charger ? require("./zip.js") : MotsZip;
  const Xml = charger ? require("./xml.js") : MotsXml;
  const Html = charger ? require("./html.js") : MotsHtml;

  // Les espaces au sens de Python, pour les expressions ci-dessous.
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

  // Une suite d'espaces du HTML : elle vaut une seule espace dans le texte.
  const ESPACES = /[ \t\r\n\f]+/g;
  // Un appel de note : rien que des chiffres, des espaces, des astérisques, des virgules, des
  // crochets ou des parenthèses (« 12 », « [3] », « * »).
  const APPEL_DE_NOTE = new RegExp(`^[\\p{Nd}${E}*,\\[\\]()]+$`, "u");
  // Un identifiant qui a la forme d'un repère de page : « page_371 », « pg-12 », « pagebreak.xiv ».
  // Puis un chiffre arabe, et un chiffre romain : ce dont est fait le numéro qui termine un
  // identifiant quelconque (voir numeroFinal).
  const ID_DE_PAGE = /^(?:page|pg|pagebreak)[_\-.]?(\p{Nd}+|[ivxlcdm]+)\n?$/iu;
  const CHIFFRE_ARABE = /^\p{Nd}$/iu;
  const CHIFFRE_ROMAIN = /^[ivxlcdm]$/iu;
  // Ce qui fait reconnaître une page annexe à ses premiers mots ou à ses mentions. Ces expressions
  // s'appliquent à un texte simplifié : en minuscules et sans accents (voir simplifier).
  const MEME_AUTEUR = /^(ouvrages |oeuvres |livres )?(du|de la|des) memes? aut(eur|rice|eure)s?\b/;
  const CREDITS = /^credits?\b/;
  const TABLE = /^(table( des matieres)?|sommaire)\n?$/;
  const COPYRIGHT = /©|\bisbn\b|tous droits (de|reserves)|depot legal|\bcopyright\b/;
  // Une déclaration « font-style » : la valeur lue dit s'il s'agit d'italique (italic, oblique) ou
  // d'un retour au romain (normal). Puis la propriété abrégée « font », quand elle porte l'italique.
  const STYLE_ITALIQUE = new RegExp(`font-style[${E}]*:[${E}]*(italic|oblique|normal)`, "i");
  const POLICE_ITALIQUE = new RegExp(`(^|;)[${E}]*font[${E}]*:[^;]*\\b(italic|oblique)\\b`, "i");
  // Des espaces entre deux mots ; un protocole en tête d'une référence (« http: », « mailto: »), qui
  // la fait sortir du livre.
  const SEPARATEUR = new RegExp(`[${E}]+`);
  const PROTOCOLE = /^[a-z][a-z0-9+.-]*:/;
  // Ce qui est ôté des deux bouts d'un intitulé simplifié : espaces, points, deux-points, tirets.
  const BORDS_D_INTITULE = " .:–—-";
  // Une accolade d'une feuille de style ; une pseudo-classe d'un sélecteur (« :hover », « ::before »,
  // « :nth-child(2) »), avec puis sans sa parenthèse.
  const ACCOLADE = /[{}]/g;
  const PSEUDO_CLASSE = /::?[\p{L}\p{N}_-]+(\([^)]*\))?/gu;
  const PSEUDO_CLASSE_SANS_PARENTHESE = /::?[\p{L}\p{N}_-]+/gu;

  // L'ePub ne peut pas être lu ; le message, en français, dit pourquoi.
  class ErreurEpub extends Error {}

  // Les mots d'un texte, séparés par des espaces (str.split de Python).
  const mots = texte => texte.split(SEPARATEUR).filter(Boolean);

  // Minuscules, sans accents ni ligatures, espaces réduits : pour comparer des intitulés.
  function simplifier(texte) {
    texte = texte.replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae");
    texte = texte.toLowerCase().replace(/’/g, "'").normalize("NFKD");
    // Les accents s'en vont ; la cédille reste le temps de rendre « c » pour « ç ».
    texte = texte.replace(/(?!\u0327)\p{Mn}/gu, "").replace(/c\u0327/g, "c");
    texte = texte.replace(/[\u00a0\u202f]/g, " ").replace(ESPACES, " ");
    // Les deux bouts sont parcourus à la main, et non par une expression régulière, pour la raison
    // dite à Outils.rogner : une ligne de cent mille points de conduite ne doit rien coûter.
    let debut = 0, fin = texte.length;
    while (debut < fin && BORDS_D_INTITULE.includes(texte[debut])) debut++;
    while (fin > debut && BORDS_D_INTITULE.includes(texte[fin - 1])) fin--;
    return texte.slice(debut, fin);
  }

  /* Le numéro, en chiffres arabes ou en chiffres romains, qui termine un identifiant (« p-xiv »
   * donne « xiv », « a12 » donne « 12 ») ; null s'il ne finit pas par un chiffre. Un saut de ligne
   * final ne compte pas. C'est ce que trouve l'expression /(\p{Nd}+|[ivxlcdm]+)\n?$/iu, mais en
   * partant de la fin : l'expression, elle, repart de chaque chiffre de l'identifiant. */
  function numeroFinal(identifiant) {
    let fin = identifiant.endsWith("\n") ? identifiant.length - 1 : identifiant.length;
    let dernier = Outils.caractereAvant(identifiant, fin);
    let chiffre = CHIFFRE_ARABE.test(dernier) ? CHIFFRE_ARABE : CHIFFRE_ROMAIN.test(dernier) ? CHIFFRE_ROMAIN : null;
    if (!chiffre) return null;
    let debut = fin;
    while (debut > 0) {
      let caractere = Outils.caractereAvant(identifiant, debut);
      if (!chiffre.test(caractere)) break;
      debut -= caractere.length;
    }
    return identifiant.slice(debut, fin);
  }

  // Le codage qu'une page déclare, dans sa déclaration XML ou dans une balise <meta> de son en-tête
  // (« charset="…" », ou « content="text/html; charset=…" »), cherché dans ses premiers octets.
  const DEBUT_D_UNE_PAGE = 1024;
  const CODAGE_DECLARE = /^<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._-]+)["']|<meta[^>]*charset\s*=\s*["']?([A-Za-z0-9._-]+)/i;

  /* Le texte d'une page ou d'une feuille de style, à partir de ses octets. Le codage est, dans l'ordre :
   * - l'UTF-16, s'il s'annonce par sa marque d'ordre d'octets ou, sans marque, par l'octet nul qui
   *   accompagne le premier « < » ;
   * - l'UTF-8, si tous les octets en sont : c'est le codage de presque tous les livres, et une page
   *   qui en déclare un autre par erreur reste ainsi lisible ;
   * - le codage que la page déclare, comme le fait le lecteur XML, si TextDecoder le connaît
   *   (« iso-8859-1 » s'y lit en Windows-1252, comme dans un navigateur) ;
   * - à défaut de déclaration, ou sous une déclaration d'UTF-8 que les octets démentent : l'UTF-8
   *   si la page en est pour l'essentiel (un octet perdu ne doit pas la rendre illisible : il devient
   *   le caractère de remplacement), sinon Windows-1252, le codage des anciens fichiers français,
   *   où chaque lettre accentuée est un octet que l'UTF-8 refuse.
   * L'UTF-16 n'est pas deviné autrement : presque toute suite d'octets de longueur paire en est
   * une valide, et une page en Windows-1252 se lirait ainsi en idéogrammes. */
  function decoder(octets) {
    if ((octets[0] === 0xff && octets[1] === 0xfe) || (octets[0] === 0x3c && octets[1] === 0)) return new TextDecoder("utf-16le").decode(octets);
    if ((octets[0] === 0xfe && octets[1] === 0xff) || (octets[0] === 0 && octets[1] === 0x3c)) return new TextDecoder("utf-16be").decode(octets);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(octets);
    }
    catch (erreur) {
      // Pas de l'UTF-8 : la suite le dira.
    }
    let declare = CODAGE_DECLARE.exec(String.fromCharCode(...octets.subarray(0, DEBUT_D_UNE_PAGE)));
    let codage = declare ? declare[1] || declare[2] : "";
    if (codage && !/^utf-?8$/i.test(codage)) {
      try {
        return new TextDecoder(codage).decode(octets);
      }
      catch (erreur) {
        // Codage inconnu de TextDecoder : les octets décident.
      }
    }
    // Les caractères hors de l'ASCII que l'UTF-8 a su lire, contre ceux qu'il a dû remplacer.
    let texte = new TextDecoder("utf-8").decode(octets);
    let lus = 0, remplaces = 0;
    for (let rang = 0; rang < texte.length; rang++) {
      let code = texte.charCodeAt(rang);
      if (code === 0xfffd) remplaces++;
      else if (code > 0x7f) lus++;
    }
    return remplaces > lus ? new TextDecoder("windows-1252").decode(octets) : texte;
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
    if (dossier && !/^\/+$/.test(dossier)) {
      let fin = dossier.length;
      while (dossier[fin - 1] === "/") fin--;
      dossier = dossier.slice(0, fin) + "/";
    }
    return normaliserChemin(dossier + reference);
  }

  // Le nom du fichier, sans ses dossiers.
  function nomDeFichier(chemin) {
    return chemin.slice(chemin.lastIndexOf("/") + 1);
  }

  /* Ce qu'une feuille de style compose en italique.
   * Rend trois ensembles : classes en italique, balises en italique, classes qui reviennent au romain.
   *
   * La lecture est sommaire, et suffit ici : chaque règle « sélecteurs { déclarations } » est lue,
   * y compris à l'intérieur d'un bloc @media. D'un sélecteur, seul compte le dernier élément
   * (« div p.cit » vise « p.cit »), sans ses pseudo-classes : s'il porte des classes, ce sont
   * elles qui sont notées ; sinon, c'est le nom de la balise.
   *
   * Une feuille mal faite (commentaire jamais fermé, accolades jamais refermées) est lue en un temps
   * proportionnel à sa taille : c'est pourquoi les commentaires et les règles sont cherchés pas à
   * pas, avec indexOf, plutôt que par deux expressions régulières qui trouveraient les mêmes. */
  function reglesItalique(css) {
    let classes = new Set(), balises = new Set(), classesRomaines = new Set();
    // Les commentaires s'en vont : de chaque « /* » au premier « */ » qui le suit. Un commentaire
    // jamais fermé n'en est pas un, et rien ne peut plus en être un après lui.
    let morceaux = [], position = 0;
    for (;;) {
      let debut = css.indexOf("/*", position);
      let fin = debut < 0 ? -1 : css.indexOf("*/", debut + 2);
      if (fin < 0) break;
      morceaux.push(css.slice(position, debut));
      position = fin + 2;
    }
    morceaux.push(css.slice(position));
    css = morceaux.join("");
    // L'accolade qui suit cette position, ou -1.
    const accolade = depuis => {
      ACCOLADE.lastIndex = depuis;
      let trouvee = ACCOLADE.exec(css);
      return trouvee ? trouvee.index : -1;
    };
    /* Les règles : du texte sans accolade, « { », du texte sans accolade, « } ». « depart » est
     * l'endroit d'où le texte des sélecteurs peut commencer : après la règle précédente, ou après une
     * accolade qui n'a pas fait de règle (celle d'un bloc @media, dont le contenu est ainsi lu). */
    let regles = [];
    for (let depart = 0; ;) {
      let ouvrante = accolade(depart);
      if (ouvrante < 0) break;
      if (ouvrante === depart || css[ouvrante] !== "{") {
        depart = ouvrante + 1;
        continue;
      }
      let fermante = accolade(ouvrante + 1);
      if (fermante < 0) break;
      if (css[fermante] !== "}") {
        depart = ouvrante + 1;
        continue;
      }
      regles.push([css.slice(depart, ouvrante), css.slice(ouvrante + 1, fermante)]);
      depart = fermante + 1;
    }
    for (let [selecteurs, declarations] of regles) {
      let style = STYLE_ITALIQUE.exec(declarations);
      let italique;
      if (style) italique = style[1].toLowerCase() !== "normal";
      else if (POLICE_ITALIQUE.test(declarations)) italique = true;
      else continue;
      for (let selecteur of selecteurs.split(",")) {
        let parties = mots(selecteur);
        if (!parties.length) continue;
        // Les pseudo-classes s'en vont. Après la dernière parenthèse fermante, aucune ne peut plus avoir
        // de parenthèse : la chercher ferait relire la fin du sélecteur à chaque « :x( » jamais refermé.
        let dernier = parties[parties.length - 1];
        let coupe = dernier.lastIndexOf(")") + 1;
        dernier = dernier.slice(0, coupe).replace(PSEUDO_CLASSE, "") + dernier.slice(coupe).replace(PSEUDO_CLASSE_SANS_PARENTHESE, "");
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

  // L'état du texte quand aucune balise n'est ouverte.
  const ETAT_VIDE = { balise: "", italique: false, ignore: false, titre: false, exposant: false, lien: false };

  /* Lit un fichier XHTML du livre et le découpe en blocs. Il reçoit les balises et le texte du
   * lecteur HTML (debut, fin, texte), dans l'ordre du fichier, et laisse ses blocs dans « blocs ».
   * « extraction » : l'Extraction en cours, dont il lit et met à jour la page et le chapitre
   * courants ; « chemin » : le fichier lu, dans l'archive. */
  class LecteurTexte {
    constructor(extraction, chemin) {
      this.extraction = extraction;
      this.chemin = chemin;
      this.nom = nomDeFichier(chemin);
      // Ce que les tables du livre disent de ce fichier : ancre -> page, ancre -> titre de chapitre.
      this.cibles = extraction.cibles.get(chemin) || new Map();
      this.chapitres = extraction.chapitres.get(chemin) || new Map();
      // Les balises ouvertes, chacune avec ce qu'elle impose au texte qu'elle contient ; et, pour
      // chaque nom, le nombre de balises ouvertes qui le portent (voir fin).
      this.pile = [];
      this.ouvertes = new Map();
      this.blocs = [];
      // Pour chaque bloc, les liens qu'il contient [fichier, ancre] : renvois des notes.
      this.renvoisDesBlocs = [];
      // Longueur du texte placé dans des liens, et nombre de liens internes : une page faite
      // surtout de liens est une table.
      this.longueurDesLiens = 0;
      this.nombreDeLiens = 0;
      this.vider();
    }

    // L'état imposé par la balise ouverte la plus intérieure.
    get etat() {
      return this.pile.length ? this.pile[this.pile.length - 1] : ETAT_VIDE;
    }

    /* Prépare un nouveau bloc : son texte par morceaux et sa longueur, l'espace due avant le prochain
     * morceau, ses repères de page, ses passages en italique, ses liens, et s'il est un titre. */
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

    /* Une balise ouvrante : elle termine le bloc en cours si c'est une balise de bloc, apporte
     * peut-être une ancre ou un saut de page, puis s'ajoute aux balises ouvertes. */
    debut(balise, attributs) {
      if (BLOCS.has(balise)) this.cloreBloc();
      // Un saut de page d'un ePub 3 se signale par son type ou par son rôle.
      let sautDePage = (attributs.get("epub:type") || "").includes("pagebreak") || attributs.get("role") === "doc-pagebreak";
      let ancre = attributs.get("id") || (balise === "a" ? attributs.get("name") : null);
      if (ancre || sautDePage) this.noterAncre(ancre, attributs, sautDePage);
      // Un retour à la ligne compte dans le texte, sauf en tête de bloc.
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
      this.ouvertes.set(balise, (this.ouvertes.get(balise) || 0) + 1);
      // Un lien vers l'intérieur du livre : il sert à donner à une note la page de son appel, et à
      // reconnaître une table.
      if (balise === "a" && lien) {
        let [fichier, cible] = couper(lien);
        if (!PROTOCOLE.test(fichier)) {
          this.renvois.push([rejoindre(this.chemin, fichier), cible]);
          this.nombreDeLiens += 1;
        }
      }
    }

    /* Une balise fermante : les balises ouvertes sont refermées jusqu'à celle de ce nom (une
     * fermeture sans ouverture est ignorée), et le bloc en cours finit si c'est une balise de bloc.
     * Le compte des balises ouvertes de chaque nom dit d'emblée si la fermeture a son ouverture : la
     * pile, qui peut porter des centaines de milliers de balises jamais fermées, n'est parcourue
     * que pour refermer ce qu'elle parcourt. */
    fin(balise) {
      if (VIDES.has(balise)) return;
      if (this.ouvertes.get(balise)) {
        let rang = this.pile.length - 1;
        while (this.pile[rang].balise !== balise) rang--;
        for (let fermee = rang; fermee < this.pile.length; fermee++) {
          let nom = this.pile[fermee].balise;
          this.ouvertes.set(nom, this.ouvertes.get(nom) - 1);
        }
        this.pile.length = rang;
      }
      if (BLOCS.has(balise)) this.cloreBloc();
    }

    /* Le texte de cette balise est-il en italique ? Dans l'ordre : son attribut « style », ses
     * classes d'après les feuilles de style, la balise elle-même, et sinon ce dont elle hérite. */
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

    /* Ce qu'apprend une ancre (attribut id, ou name d'un lien) ou un saut de page : la page qui
     * commence ici, et le chapitre si la table des matières renvoie à cette ancre.
     * La page vient, dans l'ordre : de la table des pages du livre ; pour un saut de page, de son
     * titre ou de son libellé, sinon du numéro qui termine son identifiant ; enfin, pour un livre
     * sans table des pages, de la forme de l'identifiant (« page_12 »). */
    noterAncre(ancre, attributs, sautDePage) {
      let extraction = this.extraction;
      let page = ancre && this.cibles.has(ancre) ? this.cibles.get(ancre) : null;
      if (page === null && sautDePage) {
        let titre = attributs.get("title");
        page = titre || (attributs.has("aria-label") ? attributs.get("aria-label") : null);
        if (!page && ancre) {
          let numero = numeroFinal(ancre);
          if (numero) page = numero;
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
        // Au milieu d'un bloc, le repère s'ajoute à sa position ; en tête, il remplace la page héritée.
        if (this.longueur) this.reperes.push([this.longueur, page]);
        else this.reperes = [[0, page]];
      }
      if (ancre) {
        // Chaque ancre garde la page où elle se trouve : une note de fin recevra celle de son appel.
        extraction.ancres.set(this.chemin + "\n" + ancre, extraction.page);
        if (this.chapitres.has(ancre)) extraction.chapitre = this.chapitres.get(ancre);
      }
    }

    // ---- Texte ----

    /* Du texte : il rejoint le bloc en cours, ses suites d'espaces réduites à une seule, et étend
     * les passages en italique s'il y a lieu. */
    texte(donnees) {
      let etat = this.etat;
      if (etat.ignore) return;
      // Un appel de note en exposant (« 1 ») n'est pas du texte.
      if (etat.exposant && APPEL_DE_NOTE.test(donnees)) return;
      // Les espaces du début et de la fin du morceau ne sont pas écrites tout de suite : une seule
      // espace le séparera de ses voisins, et aucune ne commencera ni ne finira le bloc.
      donnees = donnees.replace(ESPACES, " ");
      if (donnees.startsWith(" ")) {
        this.espace = true;
        donnees = donnees.replace(/^ +/, "");
      }
      if (!donnees) return;
      // Le premier texte du bloc dit s'il est un titre, et lui donne la page courante.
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
        // Deux passages en italique qui se touchent, ou qu'une seule espace sépare, n'en font qu'un.
        let derniere = this.italiques[this.italiques.length - 1];
        if (derniere && derniere[1] >= debut - 1) derniere[1] = this.longueur;
        else this.italiques.push([debut, this.longueur]);
      }
      if (etat.lien) this.longueurDesLiens += donnees.length;
    }

    // Termine le bloc en cours : s'il a du texte, il rejoint les blocs du fichier, avec ses liens à part.
    cloreBloc() {
      let texte = Outils.rognerLaFin(this.morceaux.join(""));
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

  /* Lit la structure du livre (OPF, tables, feuilles de style), puis son texte. La structure est
   * lue dès la création ; « extraire » lit ensuite le texte. */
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
      // « fichier\nancre » -> la page où se trouve cette ancre. Puis la page et le chapitre courants
      // pendant la lecture, et le nombre de repères de page rencontrés dans le texte.
      this.ancres = new Map();
      this.page = null;
      this.chapitre = "";
      this.pagesTrouvees = 0;
      // Le titre et les auteurs que donne le fichier OPF, et les fichiers du livre dans l'ordre de lecture.
      this.titre = "";
      this.auteurs = [];
      this.epine = [];
      // Vrai si l'ordre de lecture cite plusieurs fois un même fichier (il n'est lu qu'une fois).
      this.repetitions = false;
      this.lireOpf();
    }

    // ---- Lecture de l'archive ----

    // Le texte d'un fichier de l'archive (page, feuille de style), ou null s'il n'y est pas.
    texteDe(chemin) {
      let octets = this.archive.lire(chemin);
      return octets === null ? null : decoder(octets);
    }

    // L'élément racine d'un fichier XML de l'archive, ou null si le fichier manque ou n'a pas d'élément.
    xmlDe(chemin) {
      let octets = this.archive.lire(chemin);
      return octets === null ? null : Xml.lire(octets);
    }

    // ---- Structure ----

    /* Lit la description du livre. container.xml donne le chemin du fichier OPF ; celui-ci donne
     * le manifeste (tous les fichiers du livre), le « spine » (l'ordre de lecture), le guide, le
     * titre et les auteurs. Viennent ensuite les tables de pages et de chapitres, puis les feuilles
     * de style. Lève ErreurEpub si la description est introuvable, ou si le livre est protégé. */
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

      // Identifiant -> { chemin dans l'archive, type, propriétés } ; l'élément « spine » ; les
      // références du guide, [type, adresse].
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
      // L'ordre de lecture est celui du spine, pas celui des noms de fichiers. Le format veut qu'un
      // fichier n'y figure qu'une fois : celui qui y revient n'est pas relu, sans quoi un livre de
      // quelques kilo-octets ferait lire mille fois la même page.
      let dejaCites = new Set();
      for (let element of epine.enfants) {
        if (element.nom === "itemref" && manifeste.has(element.attributs.get("idref"))) {
          let chemin = manifeste.get(element.attributs.get("idref")).chemin;
          if (dejaCites.has(chemin)) this.repetitions = true;
          else {
            dejaCites.add(chemin);
            this.epine.push(chemin);
          }
        }
      }

      this.verifierProtection();
      for (let [typeDePage, href] of guide) this.noterType(rejoindre(cheminOpf, couper(href)[0]), typeDePage);

      // L'identifiant que le spine déclare pour une table, s'il est au manifeste ; sinon celui du
      // premier fichier du manifeste qui a le type de cette table.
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

    /* Refuse un livre dont le texte est chiffré. encryption.xml liste les fichiers chiffrés : il
     * suffit que l'un d'eux soit dans l'ordre de lecture. Des polices chiffrées seules ne gênent pas. */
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

    // Note qu'un fichier est une page annexe, d'après le guide ou les « landmarks » ; la première
    // mention l'emporte.
    noterType(chemin, typeDePage) {
      if (Object.prototype.hasOwnProperty.call(TYPES_ANNEXES, typeDePage) && !this.types.has(chemin)) {
        this.types.set(chemin, TYPES_ANNEXES[typeDePage]);
      }
    }

    /* Note une page ou un chapitre pour l'endroit que vise une référence.
     * « table » : this.cibles ou this.chapitres ; « depart » : le fichier où se lit la référence,
     * à laquelle elle est relative ; « valeur » : la page ou le titre de chapitre.
     * La première valeur notée pour un fichier et une ancre est gardée. */
    noterCible(table, depart, reference, valeur) {
      let [fichier, ancre] = couper(reference);
      if (!valeur) return;
      let chemin = rejoindre(depart, fichier);
      if (!table.has(chemin)) table.set(chemin, new Map());
      if (!table.get(chemin).has(ancre)) table.get(chemin).set(ancre, valeur);
    }

    // La table des pages d'Adobe : des éléments « page », avec le numéro (name) et l'endroit (href).
    lirePageMap(chemin) {
      let racine = this.xmlDe(chemin);
      if (!racine) return;
      for (let element of Xml.tous(racine)) {
        if (element.nom === "page" && element.attributs.get("href") && element.attributs.get("name")) {
          this.noterCible(this.cibles, chemin, element.attributs.get("href"), Outils.rogner(element.attributs.get("name")));
        }
      }
    }

    /* La table NCX d'un ePub 2. Chaque « navPoint » est un chapitre, chaque « pageTarget » une
     * page : l'un et l'autre ont un intitulé (navLabel) et un endroit (content, attribut src). */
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

    /* Document de navigation d'un ePub 3 : pour chaque <nav>, ses liens. Le type du <nav> dit ce
     * qu'ils sont : « page-list » donne les pages, « landmarks » les pages annexes, « toc » les
     * chapitres. C'est une page HTML : elle est lue par le lecteur HTML, non par le lecteur XML. */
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

    /* Lit le texte du livre, fichier après fichier, dans l'ordre de lecture. Rend le document
     * { blocs, annexes, avertissements, titre } qu'attend l'analyse. Les pages annexes sont lues,
     * puis écartées : « annexes » dit lesquelles et pourquoi.
     * « suivi », s'il est donné, reçoit avant chaque fichier la part de la lecture déjà faite, de 0 à 1. */
    extraire(suivi = null) {
      let document = { blocs: [], annexes: [], avertissements: [], titre: this.titre };
      if (this.repetitions) document.avertissements.push("L'ordre de lecture du livre cite plusieurs fois un même fichier : il n'est lu qu'une fois.");
      let renvois = [];
      // La dernière page connue à la fin d'un fichier qui a des repères : le fichier suivant qui en a
      // aussi commence sur elle.
      let pagePortee = null;
      for (let [rang, chemin] of this.epine.entries()) {
        if (suivi) suivi(rang / this.epine.length);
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
        // Un par un : étalés en arguments d'un seul appel, les blocs d'un très gros fichier
        // dépasseraient ce qu'un appel de fonction peut recevoir.
        for (let bloc of lecteur.blocs) document.blocs.push(bloc);
        for (let renvoisDuBloc of lecteur.renvoisDesBlocs) renvois.push(renvoisDuBloc);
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
      // Longueur du texte du fichier, en caractères.
      let longueur = blocs.reduce((somme, bloc) => somme + Outils.longueur(bloc.texte), 0);
      // Le guide du livre peut se tromper : on ne le suit que pour une page courte
      // ou, pour la table, pour une page faite surtout de liens.
      let typeDeclare = this.types.get(chemin);
      if (typeDeclare && (longueur <= LONGUEUR_MAX_PAGE_ANNEXE
          || (typeDeclare === "table" && lecteur.longueurDesLiens >= 0.3 * longueur))) {
        return typeDeclare;
      }
      if (!blocs.length) return null;
      // Sans indication du livre, la page se reconnaît à ses premiers mots, à ses liens, à ses mentions.
      let premiers = blocs.slice(0, 2).map(bloc => simplifier(bloc.texte));
      if (premiers.some(texte => MEME_AUTEUR.test(texte))) return "« Du même auteur »";
      if (CREDITS.test(premiers[0])) return "crédits";
      if (TABLE.test(premiers[0])) return "table";
      if (lecteur.nombreDeLiens >= 5 && lecteur.longueurDesLiens >= 0.7 * longueur) return "table";
      let tout = () => simplifier(blocs.map(bloc => bloc.texte).join(" "));
      if (longueur <= LONGUEUR_MAX_PAGE_ANNEXE && COPYRIGHT.test(tout())) return "copyright";
      // Une page très courte qui porte le titre du livre et le nom d'un auteur est une page de titre.
      if (longueur <= 600 && this.titre && this.auteurs.length) {
        let texte = tout();
        if (texte.includes(simplifier(this.titre)) && this.auteurs.some(auteur => texte.includes(simplifier(auteur)))) return "page de titre";
      }
      return null;
    }
  }

  /* Le texte d'un ePub, en blocs, dans l'ordre de lecture.
   * « octets » : le contenu du fichier ; « entites » : donnees/entites.json ; « suivi » : voir extraire.
   * Lève ErreurEpub si le fichier n'est pas un ePub lisible, ou ErreurZip si l'un des fichiers
   * de l'archive est abîmé ou trop volumineux : leur message est montré à l'utilisateur. */
  function extraireEpub(octets, entites, suivi = null) {
    let archive;
    try {
      archive = new Zip.Archive(octets);
    }
    catch (erreur) {
      throw new ErreurEpub("Ce fichier n'est pas un ePub lisible.");
    }
    return new Extraction(archive, entites).extraire(suivi);
  }

  return { extraireEpub, ErreurEpub, reglesItalique, simplifier, rejoindre, couper, numeroFinal };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsEpub;
