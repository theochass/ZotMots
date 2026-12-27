/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture d'une archive zip (un ePub en est une), sans rien y écrire.
 *
 * Deux méthodes de stockage sont lues : sans compression, et « deflate ». La décompression
 * est écrite ici pour que l'extension fonctionne de la même façon dans Zotero et dans les tests. */
var MotsZip = (function () {
  const BASES_DES_LONGUEURS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const BITS_DES_LONGUEURS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const BASES_DES_DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
    6145, 8193, 12289, 16385, 24577];
  const BITS_DES_DISTANCES = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const ORDRE_DES_LONGUEURS_DE_CODE = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  class ErreurZip extends Error {}

  // Table de décodage d'un code de Huffman, d'après la longueur du code de chaque symbole.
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

  let tablesFixes = null;
  function fixes() {
    if (!tablesFixes) {
      let longueurs = new Array(288);
      for (let symbole = 0; symbole < 288; symbole++) longueurs[symbole] = symbole < 144 ? 8 : symbole < 256 ? 9 : symbole < 280 ? 7 : 8;
      tablesFixes = [tableDe(longueurs), tableDe(new Array(30).fill(5))];
    }
    return tablesFixes;
  }

  /* Décompresse des données « deflate » brutes. « taille » : la taille attendue, si elle est connue. */
  function decompresser(source, taille = 0) {
    let sortie = new Uint8Array(taille || Math.max(1024, source.length * 4));
    let ecrits = 0, position = 0, tampon = 0, bits = 0;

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
    const reserver = nombre => {
      if (ecrits + nombre <= sortie.length) return;
      let plusGrande = new Uint8Array(Math.max(sortie.length * 2, ecrits + nombre));
      plusGrande.set(sortie.subarray(0, ecrits));
      sortie = plusGrande;
    };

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
        let nombreDeLitteraux = lireBits(5) + 257, nombreDeDistances = lireBits(5) + 1, nombreDeCodes = lireBits(4) + 4;
        let longueursDeCode = new Array(19).fill(0);
        for (let rang = 0; rang < nombreDeCodes; rang++) longueursDeCode[ORDRE_DES_LONGUEURS_DE_CODE[rang]] = lireBits(3);
        let tableDesLongueurs = tableDe(longueursDeCode);
        let longueurs = [];
        while (longueurs.length < nombreDeLitteraux + nombreDeDistances) {
          let symbole = lireSymbole(tableDesLongueurs);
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
   * « octets » : le contenu du fichier zip (Uint8Array). */
  class Archive {
    constructor(octets) {
      this.octets = octets;
      this.vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
      // Nom -> { methode, tailleCompressee, taille, depart, chiffre }.
      this.entrees = new Map();
      this._lireLeRepertoire();
    }

    _lireLeRepertoire() {
      let { vue, octets } = this;
      // La fin du répertoire central se cherche depuis la fin du fichier.
      let fin = -1;
      for (let position = octets.length - 22; position >= Math.max(0, octets.length - 65557); position--) {
        if (vue.getUint32(position, true) === 0x06054b50) {
          fin = position;
          break;
        }
      }
      if (fin < 0) throw new ErreurZip("ce fichier n'est pas une archive zip");
      let nombre = vue.getUint16(fin + 10, true), position = vue.getUint32(fin + 16, true);
      if (position === 0xffffffff || nombre === 0xffff) throw new ErreurZip("archive zip de très grande taille (zip64), non prise en charge");
      let decodeur = new TextDecoder("utf-8");
      for (let rang = 0; rang < nombre; rang++) {
        if (position + 46 > octets.length || vue.getUint32(position, true) !== 0x02014b50) throw new ErreurZip("répertoire de l'archive illisible");
        let drapeaux = vue.getUint16(position + 8, true);
        let longueurDuNom = vue.getUint16(position + 28, true);
        let nom = decodeur.decode(octets.subarray(position + 46, position + 46 + longueurDuNom));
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

    noms() {
      return [...this.entrees.keys()];
    }

    // Le contenu d'un fichier de l'archive, ou null s'il n'y est pas.
    lire(nom) {
      let entree = this.entrees.get(nom);
      if (!entree) return null;
      let { vue, octets } = this;
      if (entree.chiffre) throw new ErreurZip(`fichier chiffré dans l'archive : ${nom}`);
      if (entree.depart + 30 > octets.length || vue.getUint32(entree.depart, true) !== 0x04034b50) {
        throw new ErreurZip(`fichier illisible dans l'archive : ${nom}`);
      }
      let debut = entree.depart + 30 + vue.getUint16(entree.depart + 26, true) + vue.getUint16(entree.depart + 28, true);
      let donnees = octets.subarray(debut, debut + entree.tailleCompressee);
      if (entree.methode === 0) return donnees;
      if (entree.methode === 8) return decompresser(donnees, entree.taille);
      throw new ErreurZip(`méthode de compression non prise en charge (${entree.methode}) : ${nom}`);
    }
  }

  return { Archive, ErreurZip, decompresser };
})();

if (typeof module !== "undefined") module.exports = MotsZip;
