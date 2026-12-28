/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture d'une archive zip (un ePub en est une), sans rien y écrire.
 *
 * Deux méthodes de stockage sont lues : sans compression, et « deflate ». La décompression
 * est écrite ici pour que l'extension fonctionne de la même façon dans Zotero et dans les tests.
 *
 * Seul epub.js s'en sert. Un fichier de l'archive n'est jamais écrit sur le disque : son nom
 * n'est qu'une clé dans la liste des fichiers, et rien n'est lu hors des octets de l'archive.
 *
 * Une archive peut mentir sur ses tailles, ou enfler démesurément une fois décompressée : ce qui
 * en est lu est borné (voir LIMITE_PAR_FICHIER et LIMITE_TOTALE). */
var MotsZip = (function () {
  // Tables du format « deflate » (RFC 1951). Une copie se décrit par un code de longueur (257 à 285)
  // et un code de distance (0 à 29) : chaque code donne une valeur de base, à laquelle s'ajoute un
  // nombre lu sur quelques bits supplémentaires.
  const BASES_DES_LONGUEURS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const BITS_DES_LONGUEURS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const BASES_DES_DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
    6145, 8193, 12289, 16385, 24577];
  const BITS_DES_DISTANCES = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  // L'ordre dans lequel un bloc à tables dynamiques donne les longueurs du code qui sert à décrire
  // ses deux autres codes.
  const ORDRE_DES_LONGUEURS_DE_CODE = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  /* Ce qu'on accepte de lire d'une archive, en octets une fois décompressés.
   *
   * Par fichier, 50 Mo : le texte d'une très longue œuvre entière tient en une dizaine de mégaoctets,
   * et aucun fichier de texte d'un livre ordinaire n'approche cette taille ; en revanche, quelques
   * dizaines de kilo-octets compressés suffisent à en produire des gigaoctets (« deflate » rend jusqu'à
   * 1 032 octets pour un seul), et une page de 50 Mo occupe déjà plusieurs centaines de mégaoctets
   * le temps de sa lecture.
   *
   * En tout, 200 Mo, chaque lecture comptée, même répétée : c'est plusieurs fois le texte des plus
   * gros recueils d'œuvres complètes (les images, les polices et les sons ne sont jamais lus), et
   * cela borne aussi le travail que peut demander un livre qui cite mille fois le même fichier. */
  const LIMITE_PAR_FICHIER = 50 * 1024 * 1024;
  const LIMITE_TOTALE = 200 * 1024 * 1024;
  // Ce que « deflate » peut rendre au plus pour un octet compressé : 258 octets par code de deux bits.
  const ENFLURE_MAXIMALE = 1032;
  // Les 128 caractères du haut du codage CP437, celui des noms de fichiers d'une archive zip qui ne
  // s'annonce pas en UTF-8 : l'octet 128 est « Ç », l'octet 130 « é », l'octet 255 une espace insécable.
  const CP437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀"
    + "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

  // L'archive ne peut pas être lue ; le message, en français, dit en quoi.
  class ErreurZip extends Error {}
  // Les données décompressées dépassent la limite donnée à « decompresser ».
  class Depassement extends ErreurZip {}

  // Une taille en mégaoctets entiers, pour un message : « 50 Mo ».
  const enMo = octets => `${Math.round(octets / (1024 * 1024))} Mo`;

  /* Table de décodage d'un code de Huffman, d'après la longueur du code de chaque symbole
   * (0 : symbole absent). Rend { comptes, symboles } : le nombre de symboles pour chaque longueur
   * de code, et les symboles rangés par longueur de code puis par valeur. C'est tout ce qu'il
   * faut pour un code « canonique », où les codes d'une même longueur se suivent. */
  function tableDe(longueurs) {
    let comptes = new Uint16Array(16), symboles = new Uint16Array(longueurs.length);
    for (let longueur of longueurs) comptes[longueur]++;
    comptes[0] = 0;
    let departs = new Uint16Array(16);
    for (let longueur = 1; longueur < 16; longueur++) departs[longueur] = departs[longueur - 1] + comptes[longueur - 1];
    longueurs.forEach((longueur, symbole) => {
      if (longueur) symboles[departs[longueur]++] = symbole;
    });
    return { comptes, symboles };
  }

  // Les deux tables qu'impose le format pour un bloc à tables fixes : [littéraux et longueurs,
  // distances]. Elles sont construites à la première demande.
  let tablesFixes = null;
  function fixes() {
    if (!tablesFixes) {
      let longueurs = new Array(288);
      for (let symbole = 0; symbole < 288; symbole++) longueurs[symbole] = symbole < 144 ? 8 : symbole < 256 ? 9 : symbole < 280 ? 7 : 8;
      tablesFixes = [tableDe(longueurs), tableDe(new Array(30).fill(5))];
    }
    return tablesFixes;
  }

  /* Décompresse des données « deflate » brutes. « taille » : la taille attendue, si elle est connue ;
   * la sortie grandit d'elle-même si les données en donnent davantage. « limite » : le nombre
   * d'octets à ne pas dépasser en sortie.
   * Rend une vue sur les octets décompressés. Lève ErreurZip pour des données tronquées ou invalides,
   * ou qui rendraient plus d'octets que la limite. */
  function decompresser(source, taille = 0, limite = Infinity) {
    // La taille attendue n'est qu'une indication, que l'archive peut avoir écrite fausse : on ne
    // réserve jamais plus que ce que ces données peuvent rendre, ni plus que la limite.
    let sortie = new Uint8Array(Math.min(taille || Math.max(1024, source.length * 4), source.length * ENFLURE_MAXIMALE + 1024, limite));
    // « ecrits » : octets déjà dans la sortie ; « position » : prochain octet à lire ; « tampon » et
    // « bits » : les bits lus dans la source et pas encore consommés, et leur nombre.
    let ecrits = 0, position = 0, tampon = 0, bits = 0;

    // Lit « nombre » bits (13 au plus, ici) : les premiers lus sont les bits de poids faible.
    const lireBits = nombre => {
      while (bits < nombre) {
        if (position >= source.length) throw new ErreurZip("données compressées tronquées");
        tampon |= source[position++] << bits;
        bits += 8;
      }
      let valeur = tampon & ((1 << nombre) - 1);
      tampon >>>= nombre;
      bits -= nombre;
      return valeur;
    };
    // Lit un symbole, bit à bit. Pour chaque longueur de code, « premier » est le premier code de
    // cette longueur et « rang » la place de son symbole dans la table : le code lu désigne un
    // symbole dès qu'il tombe parmi les « compte » codes de sa longueur.
    const lireSymbole = table => {
      let code = 0, premier = 0, rang = 0;
      for (let longueur = 1; longueur < 16; longueur++) {
        code |= lireBits(1);
        let compte = table.comptes[longueur];
        if (code - compte < premier) return table.symboles[rang + (code - premier)];
        rang += compte;
        premier = (premier + compte) << 1;
        code <<= 1;
      }
      throw new ErreurZip("code de compression invalide");
    };
    // Fait de la place pour « nombre » octets de plus, en doublant au moins la taille de la sortie,
    // sans jamais passer la limite.
    const reserver = nombre => {
      if (ecrits + nombre <= sortie.length) return;
      if (ecrits + nombre > limite) throw new Depassement("données décompressées trop volumineuses");
      let plusGrande = new Uint8Array(Math.min(Math.max(sortie.length * 2, ecrits + nombre), limite));
      plusGrande.set(sortie.subarray(0, ecrits));
      sortie = plusGrande;
    };

    // Les données sont une suite de blocs. Chacun commence par un bit qui dit s'il est le dernier,
    // puis deux bits qui donnent son type : 0 non compressé, 1 tables fixes, 2 tables dynamiques.
    let dernier = false;
    while (!dernier) {
      dernier = lireBits(1) === 1;
      let type = lireBits(2);
      if (type === 0) {
        // Bloc non compressé : on se recale sur un octet, puis longueur et contrôle.
        tampon = 0;
        bits = 0;
        if (position + 4 > source.length) throw new ErreurZip("données compressées tronquées");
        let longueur = source[position] | (source[position + 1] << 8);
        let controle = source[position + 2] | (source[position + 3] << 8);
        position += 4;
        if ((longueur ^ 0xffff) !== controle || position + longueur > source.length) throw new ErreurZip("bloc non compressé invalide");
        reserver(longueur);
        sortie.set(source.subarray(position, position + longueur), ecrits);
        ecrits += longueur;
        position += longueur;
        continue;
      }
      if (type === 3) throw new ErreurZip("type de bloc inconnu");
      let litteraux, distances;
      if (type === 1) [litteraux, distances] = fixes();
      else {
        // Tables dynamiques : le bloc décrit d'abord ses deux codes, par la longueur du code de chaque
        // symbole. Ces longueurs sont elles-mêmes écrites avec un troisième code, donné en premier.
        let nombreDeLitteraux = lireBits(5) + 257, nombreDeDistances = lireBits(5) + 1, nombreDeCodes = lireBits(4) + 4;
        let longueursDeCode = new Array(19).fill(0);
        for (let rang = 0; rang < nombreDeCodes; rang++) longueursDeCode[ORDRE_DES_LONGUEURS_DE_CODE[rang]] = lireBits(3);
        let tableDesLongueurs = tableDe(longueursDeCode);
        let longueurs = [];
        while (longueurs.length < nombreDeLitteraux + nombreDeDistances) {
          let symbole = lireSymbole(tableDesLongueurs);
          // 0 à 15 : une longueur. 16 : la longueur précédente, répétée 3 à 6 fois. 17 et 18 : des
          // zéros, 3 à 10 fois ou 11 à 138 fois.
          if (symbole < 16) longueurs.push(symbole);
          else {
            let valeur = 0, repetitions;
            if (symbole === 16) {
              if (!longueurs.length) throw new ErreurZip("répétition sans longueur précédente");
              valeur = longueurs[longueurs.length - 1];
              repetitions = 3 + lireBits(2);
            }
            else if (symbole === 17) repetitions = 3 + lireBits(3);
            else repetitions = 11 + lireBits(7);
            while (repetitions--) longueurs.push(valeur);
          }
        }
        if (longueurs.length > nombreDeLitteraux + nombreDeDistances) throw new ErreurZip("trop de longueurs de code");
        litteraux = tableDe(longueurs.slice(0, nombreDeLitteraux));
        distances = tableDe(longueurs.slice(nombreDeLitteraux));
      }
      // Le contenu du bloc : un octet tel quel (symbole inférieur à 256), la fin du bloc (256), ou la
      // copie de « longueur » octets déjà écrits, pris « distance » octets en arrière.
      for (;;) {
        let symbole = lireSymbole(litteraux);
        if (symbole < 256) {
          reserver(1);
          sortie[ecrits++] = symbole;
        }
        else if (symbole === 256) break;
        else {
          symbole -= 257;
          if (symbole >= 29) throw new ErreurZip("longueur de copie invalide");
          let longueur = BASES_DES_LONGUEURS[symbole] + lireBits(BITS_DES_LONGUEURS[symbole]);
          let codeDeDistance = lireSymbole(distances);
          if (codeDeDistance >= 30) throw new ErreurZip("distance de copie invalide");
          let distance = BASES_DES_DISTANCES[codeDeDistance] + lireBits(BITS_DES_DISTANCES[codeDeDistance]);
          if (distance > ecrits) throw new ErreurZip("copie avant le début des données");
          reserver(longueur);
          // La copie peut se recouvrir elle-même : octet par octet.
          for (let depart = ecrits - distance; longueur > 0; longueur--) sortie[ecrits++] = sortie[depart++];
        }
      }
    }
    return sortie.subarray(0, ecrits);
  }

  /* Une archive : la liste de ses fichiers, lus à la demande.
   * « octets » : le contenu du fichier zip (Uint8Array). « limites » : { parFichier, total }, en
   * octets ; elles ne sont données que par les tests. Lève ErreurZip si ce n'est pas une archive. */
  class Archive {
    constructor(octets, limites = {}) {
      this.octets = octets;
      this.vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
      this.limiteParFichier = limites.parFichier ?? LIMITE_PAR_FICHIER;
      this.limiteTotale = limites.total ?? LIMITE_TOTALE;
      // Le nombre d'octets déjà rendus par « lire », toutes lectures confondues.
      this.lus = 0;
      // Nom -> { methode, tailleCompressee, taille, depart, chiffre }.
      this.entrees = new Map();
      this._lireLeRepertoire();
    }

    /* Lit le répertoire central, placé à la fin de l'archive : pour chaque fichier, son nom, sa
     * méthode de compression, ses tailles et la position de ses données. Les dossiers (noms qui
     * finissent par une barre) sont laissés de côté ; de deux fichiers de même nom, le dernier reste. */
    _lireLeRepertoire() {
      let { vue, octets } = this;
      // La fin du répertoire central se cherche depuis la fin du fichier : c'est un enregistrement
      // de 22 octets, que peut suivre un commentaire de 65 535 octets au plus.
      let fin = -1;
      for (let position = octets.length - 22; position >= Math.max(0, octets.length - 65557); position--) {
        if (vue.getUint32(position, true) === 0x06054b50) {
          fin = position;
          break;
        }
      }
      if (fin < 0) throw new ErreurZip("ce fichier n'est pas une archive zip");
      // Nombre de fichiers, et position du répertoire. Des valeurs au maximum annoncent le format
      // zip64, pour les archives de plus de 4 Go ou de 65 535 fichiers.
      let nombre = vue.getUint16(fin + 10, true), position = vue.getUint32(fin + 16, true);
      if (position === 0xffffffff || nombre === 0xffff) throw new ErreurZip("archive zip de très grande taille (zip64), non prise en charge");
      // Chaque entrée du répertoire : 46 octets à place fixe, puis le nom, un champ supplémentaire et
      // un commentaire, dont les longueurs sont données.
      for (let rang = 0; rang < nombre; rang++) {
        if (position + 46 > octets.length || vue.getUint32(position, true) !== 0x02014b50) throw new ErreurZip("répertoire de l'archive illisible");
        let drapeaux = vue.getUint16(position + 8, true);
        let longueurDuNom = vue.getUint16(position + 28, true);
        let nom = this._nom(octets.subarray(position + 46, position + 46 + longueurDuNom), (drapeaux & 0x0800) !== 0);
        if (!nom.endsWith("/")) {
          this.entrees.set(nom, {
            methode: vue.getUint16(position + 10, true),
            tailleCompressee: vue.getUint32(position + 20, true),
            taille: vue.getUint32(position + 24, true),
            depart: vue.getUint32(position + 42, true),
            chiffre: (drapeaux & 1) === 1,
          });
        }
        position += 46 + longueurDuNom + vue.getUint16(position + 30, true) + vue.getUint16(position + 32, true);
      }
    }

    /* Le nom d'un fichier, d'après ses octets. Le format zip veut de l'UTF-8 quand l'archive
     * l'annonce (« annonce »), et sinon le codage CP437. Beaucoup d'outils écrivent pourtant de
     * l'UTF-8 sans l'annoncer : des octets qui en sont se lisent donc toujours ainsi, et CP437 ne
     * sert qu'aux autres (« ‚t‚ », lu tel quel, est « été »). */
    _nom(octets, annonce) {
      if (annonce) return new TextDecoder("utf-8").decode(octets);
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(octets);
      }
      catch (erreur) {
        let nom = "";
        for (let octet of octets) nom += octet < 128 ? String.fromCharCode(octet) : CP437[octet - 128];
        return nom;
      }
    }

    // Les noms des fichiers de l'archive, dans l'ordre du répertoire.
    noms() {
      return [...this.entrees.keys()];
    }

    /* Le contenu d'un fichier de l'archive, ou null s'il n'y est pas. Pour un fichier stocké sans
     * compression, c'est une vue sur les octets de l'archive, à ne pas modifier.
     * Lève ErreurZip si le fichier est chiffré, abîmé, tronqué, compressé par une méthode inconnue,
     * ou s'il fait dépasser l'une des deux limites de taille. */
    lire(nom) {
      let entree = this.entrees.get(nom);
      if (!entree) return null;
      let { vue, octets } = this;
      if (entree.chiffre) throw new ErreurZip(`fichier chiffré dans l'archive : ${nom}`);
      if (entree.depart + 30 > octets.length || vue.getUint32(entree.depart, true) !== 0x04034b50) {
        throw new ErreurZip(`fichier illisible dans l'archive : ${nom}`);
      }
      // Les données suivent un en-tête local : 30 octets, le nom et un champ supplémentaire, dont les
      // longueurs se lisent ici (elles peuvent différer de celles du répertoire). Les tailles, elles,
      // viennent du répertoire : l'en-tête local peut les laisser à zéro.
      let debut = entree.depart + 30 + vue.getUint16(entree.depart + 26, true) + vue.getUint16(entree.depart + 28, true);
      // Le répertoire annonce des données que l'archive n'a pas : les rendre écourtées ferait passer
      // un morceau de fichier pour le fichier.
      if (debut + entree.tailleCompressee > octets.length) throw new ErreurZip(`fichier tronqué dans l'archive : ${nom}`);
      let donnees = octets.subarray(debut, debut + entree.tailleCompressee);
      if (entree.methode !== 0 && entree.methode !== 8) {
        throw new ErreurZip(`méthode de compression non prise en charge (${entree.methode}) : ${nom}`);
      }
      // Ce que ce fichier peut encore donner : sa propre limite, ou ce qui reste de la limite d'ensemble.
      let reste = this.limiteTotale - this.lus;
      let limite = Math.min(this.limiteParFichier, reste);
      let contenu;
      // Méthode 0 : sans compression ; méthode 8 : « deflate ».
      if (entree.methode === 0) contenu = donnees.length > limite ? null : donnees;
      else {
        try {
          contenu = decompresser(donnees, entree.taille, limite);
        }
        catch (erreur) {
          if (!(erreur instanceof Depassement)) throw erreur;
          contenu = null;
        }
      }
      if (contenu === null) {
        if (reste < this.limiteParFichier) {
          // Plus rien ne sera lu de cette archive : les lectures suivantes sont refusées de même.
          this.lus = this.limiteTotale;
          throw new ErreurZip(`archive trop volumineuse : plus de ${enMo(this.limiteTotale)} à lire une fois décompressée`);
        }
        throw new ErreurZip(`fichier trop volumineux dans l'archive (plus de ${enMo(this.limiteParFichier)} une fois décompressé) : ${nom}`);
      }
      this.lus += contenu.length;
      return contenu;
    }
  }

  return { Archive, ErreurZip, decompresser, LIMITE_PAR_FICHIER, LIMITE_TOTALE };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsZip;
