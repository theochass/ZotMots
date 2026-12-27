/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture d'un fichier HTML ou XHTML, balise après balise.
 *
 * L'outil Python lit les fichiers d'un ePub avec html.parser.HTMLParser ; pour découper
 * le texte aux mêmes endroits, ce fichier en suit l'algorithme (Python 3.14, option
 * convert_charrefs) : mêmes règles pour les balises mal formées, les commentaires, les
 * sections CDATA et les caractères écrits « &eacute; » ou « &#233; ».
 *
 * La table des caractères nommés vient de Python (donnees/entites.json). */
var MotsHtml = (function () {
  // Balises dont le contenu est du texte brut jusqu'à leur fermeture.
  const CONTENU_BRUT = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);
  // … du texte où seuls les caractères nommés sont lus.
  const CONTENU_TEXTE = new Set(["textarea", "title"]);

  const OUVERTURE = /<[a-zA-Z]/y;
  const FERMETURE = /<\/[a-zA-Z]/y;
  const FIN_DE_COMMENTAIRE = /--!?>/g;
  const COMMENTAIRE_VIDE = /-?>/y;
  const NOM_DE_BALISE = /([a-zA-Z][^\t\n\r\f />]*)(?:[\t\n\r\f ]|\/(?!>))*/y;
  const ATTRIBUT = /((?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*)([\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?(?:[\t\n\r\f ]|\/(?!>))*/y;
  const FIN_DE_BALISE = /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*)*>?/y;
  const CARACTERE_NOMME = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;
  const CARACTERE_D_ATTRIBUT = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)[;=]?/g;
  const BORDS = /^[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;

  function chercherA(expression, texte, position) {
    expression.lastIndex = position;
    return expression.exec(texte);
  }

  class LecteurHtml {
    /* « entites » : { noms, corriges, interdits } de donnees/entites.json.
     * « recepteur » : { debut(balise, attributs), fin(balise), texte(donnees) } ; les attributs
     * sont une Map (nom en minuscules -> valeur, ou null pour un attribut sans valeur). */
    constructor(entites, recepteur) {
      this.noms = entites.noms;
      this.corriges = entites.corriges;
      this.interdits = new Set(entites.interdits);
      this.recepteur = recepteur;
    }

    // ---- Caractères nommés ----

    // html.unescape de Python : « &eacute; », « &#233; », « &#xE9; », et les écritures fautives courantes.
    desechapper(texte) {
      if (!texte.includes("&")) return texte;
      return texte.replace(CARACTERE_NOMME, (entier, nom) => {
        if (nom[0] === "#") {
          let chiffres = nom.replace(/;+$/, "");
          let nombre = chiffres[1] === "x" || chiffres[1] === "X" ? parseInt(chiffres.slice(2), 16) : parseInt(chiffres.slice(1), 10);
          if (Object.prototype.hasOwnProperty.call(this.corriges, nombre)) return this.corriges[nombre];
          if ((nombre >= 0xd800 && nombre <= 0xdfff) || nombre > 0x10ffff) return "\ufffd";
          if (this.interdits.has(nombre)) return "";
          return String.fromCodePoint(nombre);
        }
        if (Object.prototype.hasOwnProperty.call(this.noms, nom)) return this.noms[nom];
        // Le plus long nom connu qui commence ce texte (« &notit; » se lit « ¬it; »).
        let lettres = [...nom];
        for (let longueur = lettres.length - 1; longueur > 1; longueur--) {
          let debut = lettres.slice(0, longueur).join("");
          if (Object.prototype.hasOwnProperty.call(this.noms, debut)) return this.noms[debut] + lettres.slice(longueur).join("");
        }
        return "&" + nom;
      });
    }

    // Dans une valeur d'attribut, un nom n'est lu que s'il est exact et n'est pas suivi d'un signe égal.
    desechapperAttribut(valeur) {
      return valeur.replace(CARACTERE_D_ATTRIBUT, entier => {
        if (entier.startsWith("&#")) return this.desechapper(entier);
        if (!entier.endsWith("=") && Object.prototype.hasOwnProperty.call(this.noms, entier.slice(1))) return this.desechapper(entier);
        return entier;
      });
    }

    // ---- Lecture ----

    // Lit tout le texte d'un fichier (feed puis close, en Python).
    lire(source) {
      let recepteur = this.recepteur;
      let position = 0, longueur = source.length;
      // Balise dont on lit le contenu brut, expression qui en trouve la fermeture, et lecture des caractères nommés.
      this.brut = null;
      this.finDuBrut = null;
      this.lisible = true;
      while (position < longueur) {
        let suivant;
        if (!this.brut) {
          suivant = source.indexOf("<", position);
          if (suivant < 0) suivant = longueur;
        }
        else {
          // Sans fermeture, tout le reste du fichier est le contenu de la balise.
          let fermeture = this.finDuBrut ? chercherA(this.finDuBrut, source, position) : null;
          suivant = fermeture ? fermeture.index : longueur;
        }
        if (position < suivant) {
          let texte = source.slice(position, suivant);
          recepteur.texte(this.lisible ? this.desechapper(texte) : texte);
        }
        position = suivant;
        if (position === longueur) break;

        let fin;
        if (chercherA(OUVERTURE, source, position)) fin = this.lireOuverture(source, position);
        else if (source.startsWith("</", position)) fin = this.lireFermeture(source, position);
        else if (source.startsWith("<!--", position)) fin = this.lireCommentaire(source, position);
        else if (source.startsWith("<?", position)) {
          let chevron = source.indexOf(">", position + 2);
          fin = chevron < 0 ? -1 : chevron + 1;
        }
        else if (source.startsWith("<!", position)) fin = this.lireDeclaration(source, position);
        else {
          recepteur.texte("<");
          fin = position + 1;
        }
        if (fin < 0) {
          // Construction inachevée en fin de fichier : elle est abandonnée, sauf « </ » seul.
          if (source.startsWith("</", position) && position + 2 === longueur) recepteur.texte("</");
          break;
        }
        position = fin;
      }
    }

    // Lit une balise ouvrante ; rend la position qui la suit, ou -1 si elle est inachevée.
    lireOuverture(source, position) {
      let entiere = chercherA(FIN_DE_BALISE, source, position + 1);
      let finDeBalise = position + 1 + entiere[0].length;
      if (source[finDeBalise - 1] !== ">") return -1;
      let nom = chercherA(NOM_DE_BALISE, source, position + 1);
      let curseur = position + 1 + nom[0].length;
      let balise = nom[1].toLowerCase();
      let attributs = new Map();
      while (curseur < finDeBalise) {
        let attribut = chercherA(ATTRIBUT, source, curseur);
        if (!attribut) break;
        let [entier, nomDAttribut, reste, valeur] = attribut;
        if (!reste) valeur = null;
        else if ((valeur.startsWith("'") && valeur.endsWith("'")) || (valeur.startsWith('"') && valeur.endsWith('"'))) {
          valeur = valeur.slice(1, -1);
        }
        if (valeur) valeur = this.desechapperAttribut(valeur);
        attributs.set(nomDAttribut.toLowerCase(), valeur);
        curseur += entier.length;
      }
      let fin = source.slice(curseur, finDeBalise).replace(BORDS, "");
      if (fin !== ">" && fin !== "/>") {
        // Balise mal formée : elle est rendue comme du texte.
        this.recepteur.texte(source.slice(position, finDeBalise));
        return finDeBalise;
      }
      this.recepteur.debut(balise, attributs);
      if (fin === "/>") {
        this.recepteur.fin(balise);
      }
      else if (CONTENU_BRUT.has(balise) || balise === "plaintext" || CONTENU_TEXTE.has(balise)) {
        // Le contenu de cette balise est du texte, jusqu'à sa fermeture.
        this.brut = balise;
        this.lisible = CONTENU_TEXTE.has(balise);
        this.finDuBrut = balise === "plaintext" ? null : new RegExp(`</${balise}(?=[\\t\\n\\r\\f />])`, "gi");
      }
      return finDeBalise;
    }

    lireFermeture(source, position) {
      if (source.indexOf(">", position + 2) < 0) return -1;
      if (!chercherA(FERMETURE, source, position)) {
        // « </> » est ignoré ; « </ » suivi d'autre chose est un commentaire, jusqu'au prochain « > ».
        if (source[position + 2] === ">") return position + 3;
        return source.indexOf(">", position + 2) + 1;
      }
      let entiere = chercherA(FIN_DE_BALISE, source, position + 2);
      let fin = position + 2 + entiere[0].length;
      if (source[fin - 1] !== ">") return -1;
      let nom = chercherA(NOM_DE_BALISE, source, position + 2);
      this.recepteur.fin(nom[1].toLowerCase());
      // Une balise fermante ramène au texte ordinaire.
      this.brut = null;
      this.finDuBrut = null;
      this.lisible = true;
      return fin;
    }

    lireCommentaire(source, position) {
      let vide = chercherA(COMMENTAIRE_VIDE, source, position + 4);
      if (vide) return position + 4 + vide[0].length;
      let fin = chercherA(FIN_DE_COMMENTAIRE, source, position + 4);
      return fin ? fin.index + fin[0].length : -1;
    }

    // « <!DOCTYPE … > », section CDATA (son contenu n'est pas du texte), ou commentaire mal formé.
    lireDeclaration(source, position) {
      if (source.startsWith("<![CDATA[", position)) {
        let fin = source.indexOf("]]>", position + 9);
        return fin < 0 ? -1 : fin + 3;
      }
      let chevron = source.indexOf(">", source.slice(position, position + 9).toLowerCase() === "<!doctype" ? position + 9 : position + 2);
      return chevron < 0 ? -1 : chevron + 1;
    }
  }

  return { LecteurHtml };
})();

if (typeof module !== "undefined") module.exports = MotsHtml;
