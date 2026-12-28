/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture des petits fichiers XML d'un ePub (container.xml, OPF, NCX, page-map.xml).
 *
 * Ni Node ni un « worker » de Zotero n'ont de lecteur XML : celui-ci est réduit à ce qu'il
 * faut ici. Il ne valide rien et ne lit pas les espaces de noms : le nom d'un élément est
 * rendu sans son préfixe (« dc:title » se lit « title »), comme le fait l'outil Python.
 *
 * Il ne va rien chercher hors du texte qu'on lui donne : une déclaration DOCTYPE est sautée, et
 * les entités qu'elle définirait ne sont pas développées. Seul epub.js s'en sert ; le texte des
 * chapitres, lui, est lu par html.js.
 *
 * Un fichier mal formé, ou fait pour nuire, est lu en un temps proportionnel à sa taille et sans
 * récursion : c'est ce qui commande la façon dont les balises sont reconnues (voir Balises). */
var MotsXml = (function () {
  /* Ce que le lecteur reconnaît à un « < », dans cet ordre : un commentaire ; une section CDATA ;
   * une instruction (« <?xml … ?> ») ; une déclaration DOCTYPE, avec sa partie entre crochets ; une
   * balise fermante ; une balise ouvrante, avec ses attributs et la barre finale d'un élément vide.
   * Tout le reste est du texte. Ce sont exactement les textes que reconnaît l'expression régulière
   *
   *   <!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>|<\?[^]*?\?>|<!DOCTYPE[^[>]*(?:\[[^]*?\][^>]*)?>
   *     |<\/([^\s>]+)\s*>|<([^\s/>!?][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>
   *
   * qui servait ici auparavant (les tests comparent les deux). Mais une expression régulière
   * reprend sa recherche depuis chaque « < » d'une balise jamais fermée, et relit chaque fois la
   * suite du fichier : pour mille fois plus de texte, un million de fois plus de temps. La
   * classe Balises reconnaît les mêmes textes en ne lisant chaque caractère qu'un nombre borné de fois. */

  // Les états de la lecture d'une balise ouvrante ou fermante. Dans un état donné, à une position
  // donnée, la suite ne dépend plus de l'endroit où la balise a commencé.
  // Dans le nom d'une balise ouvrante ; dans un nom d'attribut ; après « = », avant la valeur ; dans
  // une valeur entre guillemets doubles, puis simples ; dans le nom d'une balise fermante, puis
  // dans les espaces qui le suivent.
  const NOM = 0, ATTRIBUT = 5, EGAL = 6, DOUBLES = 7, SIMPLES = 8, NOM_FERMANT = 9, ESPACES_FERMANTES = 10;
  // Entre deux attributs : 1 + 2 × « après un nom d'attribut » + « au moins une espace est passée ».
  // Après un nom d'attribut, un « = » peut suivre ; un nouvel attribut exige qu'une espace soit passée.
  const ENTRE = 1;
  // Longueur à partir de laquelle une balise inachevée fait tenir le registre des états déjà vus.
  const LONGUE_LECTURE = 256;

  // Une espace au sens des expressions régulières (« \s »), d'après le code du caractère.
  function estBlanc(code) {
    return code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a)
      || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff;
  }

  /* Reconnaît ce qui commence à un « < » du texte « source ».
   *
   * Deux précautions tiennent le temps de lecture proportionnel à la taille du fichier.
   * Pour un commentaire, une section CDATA, une instruction ou un DOCTYPE, la fin se cherche avec
   * indexOf ; la dernière recherche de chaque sorte est gardée, et sert tant qu'elle répond à la
   * question suivante (les questions d'une même sorte se posent de plus en plus loin dans le texte).
   * Pour une balise, la lecture avance caractère par caractère. Si une lecture longue échoue, un
   * registre est tenu : pour chaque position, les états par lesquels une lecture est déjà passée.
   * Une lecture qui retombe sur un état déjà vu à la même position finirait comme la précédente,
   * par un échec (une lecture réussie n'est jamais suivie d'une autre sur le même texte) : elle
   * s'arrête là. */
  class Balises {
    constructor(source) {
      this.source = source;
      // Pour chaque sorte de recherche : [d'où elle est partie, ce qu'elle a trouvé].
      this.recherches = [];
      // Le registre des états vus : pour chaque position, un bit par état ; null tant qu'il ne sert pas.
      this.vus = null;
    }

    // La première position de « motif » à partir de « depuis », ou -1. « sorte » : le numéro de cette
    // sorte de recherche, dont la dernière réponse est gardée.
    prochain(sorte, motif, depuis) {
      let derniere = this.recherches[sorte];
      if (derniere && depuis >= derniere[0] && (derniere[1] < 0 || derniere[1] >= depuis)) return derniere[1];
      let trouve = this.source.indexOf(motif, depuis);
      this.recherches[sorte] = [depuis, trouve];
      return trouve;
    }

    // Note le passage par cet état à cette position ; rend vrai s'il a déjà été vu.
    dejaVu(etat, position) {
      let vus = this.vus;
      if (!vus) return false;
      let bit = 1 << etat;
      if (vus[position] & bit) return true;
      vus[position] |= bit;
      return false;
    }

    // Une lecture commencée à « debut » échoue à « position » : si elle a été longue, le registre est
    // ouvert pour les suivantes. Rend null, ce que rend une lecture qui échoue.
    echec(debut, position) {
      if (!this.vus && position - debut > LONGUE_LECTURE) this.vus = new Uint16Array(this.source.length + 1);
      return null;
    }

    /* Ce qui commence au « < » placé à « debut » : { fin } (la position qui suit), avec « cdata » (le
     * contenu d'une section CDATA), « fermante » (le nom d'une balise fermante) ou « ouvrante » (le
     * nom d'une balise ouvrante), « attributs » ([nom, valeur] pour chaque attribut qui a une
     * valeur) et « vide » (vrai pour « <a/> »). Rend null si ce « < » n'ouvre rien de tel : il est du texte. */
    lire(debut) {
      let source = this.source;
      let suivant = source.charCodeAt(debut + 1);
      if (suivant === 33) {
        // « <!-- » : jusqu'au premier « --> ».
        if (source.startsWith("<!--", debut)) {
          let fin = this.prochain(0, "-->", debut + 4);
          return fin < 0 ? null : { fin: fin + 3 };
        }
        if (source.startsWith("<![CDATA[", debut)) {
          let fin = this.prochain(1, "]]>", debut + 9);
          return fin < 0 ? null : { fin: fin + 3, cdata: source.slice(debut + 9, fin) };
        }
        if (source.startsWith("<!DOCTYPE", debut)) {
          // Sans crochet avant le premier « > », la déclaration finit là. Sinon elle va jusqu'au premier
          // « > » qui suit le premier crochet fermant.
          let chevron = this.prochain(2, ">", debut + 9), crochet = this.prochain(3, "[", debut + 9);
          if (chevron < 0) return null;
          if (crochet < 0 || chevron < crochet) return { fin: chevron + 1 };
          let fermant = this.prochain(4, "]", crochet + 1);
          if (fermant < 0) return null;
          let fin = this.prochain(5, ">", fermant + 1);
          return fin < 0 ? null : { fin: fin + 1 };
        }
        return null;
      }
      // « <? » : jusqu'au premier « ?> ».
      if (suivant === 63) {
        let fin = this.prochain(6, "?>", debut + 2);
        return fin < 0 ? null : { fin: fin + 2 };
      }
      return suivant === 47 ? this.fermante(debut) : this.ouvrante(debut);
    }

    // Une balise fermante : « </ », un nom (tout sauf une espace et « > »), des espaces, « > ».
    fermante(debut) {
      let source = this.source, longueur = source.length, position = debut + 2;
      for (; position < longueur; position++) {
        let code = source.charCodeAt(position);
        if (code === 62 || estBlanc(code)) break;
        if (position > debut + 2 && this.dejaVu(NOM_FERMANT, position)) return null;
      }
      let finDuNom = position;
      if (finDuNom === debut + 2) return null;
      for (; position < longueur && estBlanc(source.charCodeAt(position)); position++) {
        if (this.dejaVu(ESPACES_FERMANTES, position)) return null;
      }
      if (position < longueur && source.charCodeAt(position) === 62) return { fin: position + 1, fermante: source.slice(debut + 2, finDuNom) };
      return this.echec(debut, position);
    }

    /* Une balise ouvrante : « < », un nom (qui ne commence ni par « / », « ! » ou « ? », et va
     * jusqu'à une espace, « / » ou « > »), puis des attributs, chacun précédé d'une espace : un nom
     * (jusqu'à une espace, « = », « / » ou « > »), suivi ou non de « = » et d'une valeur entre
     * guillemets ; enfin des espaces, « / » ou non, et « > ». */
    ouvrante(debut) {
      let source = this.source, longueur = source.length, position = debut + 1;
      if (position >= longueur) return null;
      let code = source.charCodeAt(position);
      if (code === 47 || code === 62 || code === 33 || code === 63 || estBlanc(code)) return null;
      for (position++; ; position++) {
        if (position >= longueur) return this.echec(debut, position);
        code = source.charCodeAt(position);
        if (code === 47 || code === 62 || estBlanc(code)) break;
        if (this.dejaVu(NOM, position)) return null;
      }
      let nom = source.slice(debut + 1, position);
      let attributs = [];
      // « attribut » : le nom d'attribut qui vient d'être lu, s'il peut encore recevoir une valeur.
      let attribut = null;
      for (;;) {
        // Entre deux attributs : des espaces, puis ce qui décide de la suite.
        let espaces = 0;
        for (; ; position++, espaces = 1) {
          if (position >= longueur) return this.echec(debut, position);
          if (this.dejaVu(ENTRE + (attribut === null ? 0 : 2) + espaces, position)) return null;
          code = source.charCodeAt(position);
          if (!estBlanc(code)) break;
        }
        if (code === 62) return { fin: position + 1, ouvrante: nom, attributs, vide: false };
        if (code === 47) {
          if (source.charCodeAt(position + 1) === 62) return { fin: position + 2, ouvrante: nom, attributs, vide: true };
          return this.echec(debut, position);
        }
        if (code === 61) {
          // « = » : il lui faut un nom d'attribut juste avant, et une valeur entre guillemets après.
          if (attribut === null) return this.echec(debut, position);
          for (position++; ; position++) {
            if (position >= longueur) return this.echec(debut, position);
            if (this.dejaVu(EGAL, position)) return null;
            code = source.charCodeAt(position);
            if (!estBlanc(code)) break;
          }
          if (code !== 34 && code !== 39) return this.echec(debut, position);
          let etat = code === 34 ? DOUBLES : SIMPLES;
          let debutDeValeur = position + 1;
          for (position++; ; position++) {
            if (position >= longueur) return this.echec(debut, position);
            if (source.charCodeAt(position) === code) break;
            if (this.dejaVu(etat, position)) return null;
          }
          attributs.push([attribut, source.slice(debutDeValeur, position)]);
          attribut = null;
          position++;
          continue;
        }
        // Un nom d'attribut : une espace au moins doit le séparer de ce qui précède.
        if (!espaces) return this.echec(debut, position);
        let debutDuNom = position;
        for (position++; ; position++) {
          if (position >= longueur) return this.echec(debut, position);
          code = source.charCodeAt(position);
          if (code === 61 || code === 47 || code === 62 || estBlanc(code)) break;
          if (this.dejaVu(ATTRIBUT, position)) return null;
        }
        attribut = source.slice(debutDuNom, position);
      }
    }
  }

  // Les cinq entités que XML définit lui-même.
  const PREDEFINIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

  /* Le texte avec ses entités prédéfinies et ses caractères écrits par leur numéro (« &#233; »,
   * « &#xE9; ») remplacés. Un numéro invalide et un nom inconnu restent écrits tels quels. */
  function desechapper(texte) {
    if (!texte.includes("&")) return texte;
    return texte.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (entier, nom) => {
      if (nom[0] === "#") {
        let nombre = nom[1] === "x" ? parseInt(nom.slice(2), 16) : parseInt(nom.slice(1), 10);
        return nombre > 0 && nombre <= 0x10ffff && !(nombre >= 0xd800 && nombre <= 0xdfff) ? String.fromCodePoint(nombre) : entier;
      }
      return Object.prototype.hasOwnProperty.call(PREDEFINIES, nom) ? PREDEFINIES[nom] : entier;
    });
  }

  // Le nom sans son préfixe d'espace de noms : « dc:title » donne « title ».
  function local(nom) {
    return nom.slice(nom.lastIndexOf(":") + 1);
  }

  /* Le texte d'un fichier XML, d'après sa marque d'ordre d'octets ou le codage qu'il déclare
   * dans ses 200 premiers octets ; UTF-8 à défaut, et quand le codage déclaré est inconnu.
   * Un octet invalide dans le codage choisi devient le caractère de remplacement (U+FFFD). */
  function decoder(octets) {
    let codage = "utf-8";
    if (octets[0] === 0xff && octets[1] === 0xfe) codage = "utf-16le";
    else if (octets[0] === 0xfe && octets[1] === 0xff) codage = "utf-16be";
    else if (!(octets[0] === 0xef && octets[1] === 0xbb && octets[2] === 0xbf)) {
      let debut = String.fromCharCode(...octets.subarray(0, 200));
      let declare = /^<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(debut);
      if (declare) codage = declare[1];
    }
    try {
      return new TextDecoder(codage).decode(octets);
    }
    catch (erreur) {
      return new TextDecoder("utf-8").decode(octets);
    }
  }

  /* L'élément racine, ou null si le texte n'en contient pas. « source » : le texte, ou ses octets.
   * Un élément : { nom, attributs (Map), enfants, contenu (textes et éléments, dans l'ordre) } ;
   * « nomEcrit » garde le nom avec son préfixe, pour reconnaître sa balise fermante.
   * Un fichier mal formé n'est pas refusé : il est lu au mieux. */
  function lire(source) {
    if (typeof source !== "string") source = decoder(source);
    // Les fins de ligne sont unifiées, comme XML le demande.
    source = source.replace(/\r\n?/g, "\n");
    // « pile » : les éléments ouverts, du plus extérieur au plus intérieur.
    let racine = null, pile = [], position = 0;
    // Pour chaque nom, le nombre d'éléments ouverts qui le portent : une fermeture sans ouverture se
    // reconnaît ainsi sans parcourir la pile, qui peut être très haute.
    let ouverts = new Map();
    // Le texte va à l'élément ouvert le plus intérieur ; hors de tout élément, il est perdu.
    const texte = morceau => {
      if (morceau && pile.length) pile[pile.length - 1].contenu.push(morceau);
    };
    let balises = new Balises(source);
    for (let debut = source.indexOf("<"); debut >= 0;) {
      let trouve = balises.lire(debut);
      // Ce « < » n'ouvre rien : il est du texte, et la recherche reprend au suivant.
      if (!trouve) {
        debut = source.indexOf("<", debut + 1);
        continue;
      }
      texte(desechapper(source.slice(position, debut)));
      position = trouve.fin;
      debut = source.indexOf("<", position);
      if (trouve.cdata !== undefined) texte(trouve.cdata);
      else if (trouve.fermante !== undefined) {
        // On remonte jusqu'à l'élément de ce nom ; une fermeture sans ouverture est ignorée.
        if (!ouverts.get(trouve.fermante)) continue;
        let rang = pile.length - 1;
        while (pile[rang].nomEcrit !== trouve.fermante) rang--;
        for (let ferme = rang; ferme < pile.length; ferme++) ouverts.set(pile[ferme].nomEcrit, ouverts.get(pile[ferme].nomEcrit) - 1);
        pile.length = rang;
      }
      else if (trouve.ouvrante !== undefined) {
        let element = { nom: local(trouve.ouvrante), nomEcrit: trouve.ouvrante, attributs: new Map(), enfants: [], contenu: [] };
        // Dans une valeur d'attribut, une tabulation ou un saut de ligne vaut une espace.
        for (let [nom, valeur] of trouve.attributs) element.attributs.set(nom, desechapper(valeur.replace(/[\t\n]/g, " ")));
        if (pile.length) {
          let parent = pile[pile.length - 1];
          parent.enfants.push(element);
          parent.contenu.push(element);
        }
        // Le premier élément sans parent est la racine ; un autre, après elle, ne serait rattaché à rien.
        else if (!racine) racine = element;
        if (!trouve.vide) {
          pile.push(element);
          ouverts.set(element.nomEcrit, (ouverts.get(element.nomEcrit) || 0) + 1);
        }
      }
    }
    return racine;
  }

  // Tous les éléments, dans l'ordre du fichier, la racine comprise. Une pile tient lieu de
  // récursion : un fichier peut emboîter des centaines de milliers d'éléments.
  function* tous(element) {
    let pile = [element];
    while (pile.length) {
      let courant = pile.pop();
      yield courant;
      for (let rang = courant.enfants.length - 1; rang >= 0; rang--) pile.push(courant.enfants[rang]);
    }
  }

  // Le texte placé avant le premier élément enfant (vide s'il n'y en a pas).
  function texteDirect(element) {
    let texte = "";
    for (let morceau of element.contenu) {
      if (typeof morceau !== "string") break;
      texte += morceau;
    }
    return texte;
  }

  // Tout le texte de l'élément et de ses descendants, dans l'ordre du fichier ; sans récursion, là aussi.
  function texteEntier(element) {
    let textes = [], pile = [element];
    while (pile.length) {
      let courant = pile.pop();
      if (typeof courant === "string") textes.push(courant);
      else for (let rang = courant.contenu.length - 1; rang >= 0; rang--) pile.push(courant.contenu[rang]);
    }
    return textes.join("");
  }

  return { lire, decoder, tous, texteDirect, texteEntier };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsXml;
