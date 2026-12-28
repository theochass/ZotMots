/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture des tables de donnees/ (fichiers .mrt), écrites par scripts/donnees.py.
 *
 * Une table associe une clé (un mot) à une valeur (des octets). Les clés sont
 * triées par leurs octets UTF-8 et rangées par blocs : la première clé d'un
 * bloc est écrite en entier, les suivantes par leur seule différence avec la
 * précédente. La table se lit telle quelle, sans être décompressée ni copiée :
 * on cherche le bloc par dichotomie, puis la clé dans le bloc.
 *
 *   "MRT1", nombre d'entrées, taille d'un bloc, nombre de blocs    (4 + 3 × 4 octets)
 *   position de chaque bloc dans la zone des entrées              (4 octets par bloc)
 *   entrées : longueur commune, longueur du reste, reste, longueur de la valeur, valeur
 *
 * Les longueurs sont des entiers à taille variable (7 bits par octet, le bit
 * de poids fort annonce une suite).
 *
 * Les lexiques (lexiques.js) et le Wiktionnaire (wiktionnaire.js) lisent leurs données par
 * ces tables. Les fichiers viennent du paquet de l'extension : leur contenu n'est pas
 * vérifié au-delà de la signature. */
var MotsTables = (function () {
  // Les clés et les valeurs sont en UTF-8.
  const encodeur = new TextEncoder();
  const decodeur = new TextDecoder("utf-8");

  // Une table ouverte sur les octets d'un fichier .mrt.
  class Table {
    /* « donnees » : les octets du fichier (Uint8Array ou ArrayBuffer). Vérifie la signature
     * « MRT1 » et lit l'en-tête ; les octets ne sont pas copiés. */
    constructor(donnees) {
      let octets = donnees instanceof Uint8Array ? donnees : new Uint8Array(donnees);
      if (octets.length < 16 || octets[0] !== 0x4d || octets[1] !== 0x52 || octets[2] !== 0x54 || octets[3] !== 0x31) {
        throw new Error("Table de données illisible.");
      }
      let vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
      this.octets = octets;
      this.vue = vue;
      this.nombre = vue.getUint32(4, true);
      this.tailleDeBloc = vue.getUint32(8, true);
      this.blocs = vue.getUint32(12, true);
      // Début de la zone des entrées : après l'en-tête et la position de chaque bloc.
      this.zone = 16 + 4 * this.blocs;
      // Position de lecture, clé en cours de reconstitution, et clé cherchée en UTF-8. Ces
      // tampons servent à toutes les recherches : une recherche doit finir avant la suivante.
      this.curseur = 0;
      this.cle = new Uint8Array(256);
      this.requete = new Uint8Array(256);
    }

    // Lit l'entier à taille variable placé au curseur, et avance le curseur après lui.
    _entier() {
      let octets = this.octets, valeur = 0, decalage = 0, octet;
      do {
        octet = octets[this.curseur++];
        valeur |= (octet & 0x7f) << decalage;
        decalage += 7;
      } while (octet & 0x80);
      return valeur;
    }

    // Position, dans le fichier, de la première entrée d'un bloc.
    _debutDuBloc(bloc) {
      return this.zone + this.vue.getUint32(16 + 4 * bloc, true);
    }

    // Compare la requête (« longueur » octets de « requete ») à la première clé d'un bloc, octet
    // par octet : négatif si la requête vient avant, nul si elles sont égales.
    _comparerAuBloc(requete, longueur, bloc) {
      let octets = this.octets;
      this.curseur = this._debutDuBloc(bloc) + 1; // la longueur commune y vaut toujours 0
      let taille = this._entier(), debut = this.curseur;
      let limite = Math.min(longueur, taille);
      for (let rang = 0; rang < limite; rang++) {
        let ecart = requete[rang] - octets[debut + rang];
        if (ecart) return ecart;
      }
      return longueur - taille;
    }

    /* La valeur de cette clé (une vue sur les octets de la table, à ne pas modifier),
     * ou null si la clé est absente. */
    chercher(cle) {
      if (!this.blocs) return null;
      let requete = this.requete;
      // La clé est convertie en UTF-8 dans le tampon réutilisé ; si elle n'y tient pas, à part.
      let { read, written } = encodeur.encodeInto(cle, requete);
      if (read < cle.length) {
        requete = encodeur.encode(cle);
        written = requete.length;
      }
      // Dernier bloc dont la première clé ne dépasse pas la requête.
      let bas = 0, haut = this.blocs - 1;
      // Avant la toute première clé : absente. Sinon, recherche par dichotomie parmi les blocs.
      if (this._comparerAuBloc(requete, written, 0) < 0) return null;
      while (bas < haut) {
        let milieu = (bas + haut + 1) >> 1;
        if (this._comparerAuBloc(requete, written, milieu) < 0) haut = milieu - 1;
        else bas = milieu;
      }
      let octets = this.octets;
      this.curseur = this._debutDuBloc(bas);
      // Le bloc trouvé est parcouru entrée par entrée ; le dernier bloc peut être incomplet.
      let fin = bas === this.blocs - 1 ? this.nombre - bas * this.tailleDeBloc : this.tailleDeBloc;
      for (let rang = 0; rang < fin; rang++) {
        let commun = this._entier(), reste = this._entier();
        let taille = commun + reste;
        // La clé est reconstituée dans le tampon : son début, commun avec la clé précédente, y est
        // déjà ; seul le reste est copié. Le tampon grandit pour une clé plus longue que lui.
        if (taille > this.cle.length) {
          let plusGrande = new Uint8Array(taille * 2);
          plusGrande.set(this.cle);
          this.cle = plusGrande;
        }
        let courante = this.cle;
        for (let i = 0; i < reste; i++) courante[commun + i] = octets[this.curseur + i];
        this.curseur += reste;
        let longueur = this._entier(), valeur = this.curseur;
        this.curseur += longueur;
        // Les clés sont triées : dès qu'une clé dépasse la requête, celle-ci est absente.
        let ecart = 0, limite = Math.min(written, taille);
        for (let i = 0; i < limite && !ecart; i++) ecart = requete[i] - courante[i];
        if (!ecart) ecart = written - taille;
        if (!ecart) return octets.subarray(valeur, valeur + longueur);
        if (ecart < 0) return null;
      }
      return null;
    }

    // La table a-t-elle cette clé ?
    contient(cle) {
      return this.chercher(cle) !== null;
    }

    // La valeur de la clé, lue comme du texte ; null si la clé est absente.
    texte(cle) {
      let valeur = this.chercher(cle);
      return valeur === null ? null : decodeur.decode(valeur);
    }

    /* Un mot écrit par sa différence avec la clé : valeur vide s'ils sont égaux, sinon
     * le nombre d'octets communs au début, puis la suite. null si la clé est absente. */
    relatif(cle) {
      let valeur = this.chercher(cle);
      if (valeur === null) return null;
      if (!valeur.length) return cle;
      // Le début commun peut s'arrêter au milieu d'un caractère accentué : on recolle les octets avant de les lire.
      let debut = encodeur.encode(cle).subarray(0, valeur[0]);
      let octets = new Uint8Array(debut.length + valeur.length - 1);
      octets.set(debut);
      octets.set(valeur.subarray(1), debut.length);
      return decodeur.decode(octets);
    }
  }

  // « texte » : le texte d'une valeur rendue par chercher.
  return { Table, texte: octets => decodeur.decode(octets) };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsTables;
