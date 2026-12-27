/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Lecture des petits fichiers XML d'un ePub (container.xml, OPF, NCX, page-map.xml).
 *
 * Ni Node ni un « worker » de Zotero n'ont de lecteur XML : celui-ci est réduit à ce qu'il
 * faut ici. Il ne valide rien et ne lit pas les espaces de noms : le nom d'un élément est
 * rendu sans son préfixe (« dc:title » se lit « title »), comme le fait l'outil Python. */
var MotsXml = (function () {
  const BALISE = /<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>|<\?[^]*?\?>|<!DOCTYPE[^[>]*(?:\[[^]*?\][^>]*)?>|<\/([^\s>]+)\s*>|<([^\s/>!?][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g;
  const ATTRIBUT = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const PREDEFINIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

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

  function local(nom) {
    return nom.slice(nom.lastIndexOf(":") + 1);
  }

  // Le texte d'un fichier XML, d'après sa marque d'ordre d'octets ou le codage qu'il déclare.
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

  /* L'élément racine, ou null si le texte n'en contient pas.
   * Un élément : { nom, attributs (Map), enfants, contenu (textes et éléments, dans l'ordre) }. */
  function lire(source) {
    if (typeof source !== "string") source = decoder(source);
    source = source.replace(/\r\n?/g, "\n");
    let racine = null, pile = [], position = 0;
    const texte = morceau => {
      if (morceau && pile.length) pile[pile.length - 1].contenu.push(morceau);
    };
    BALISE.lastIndex = 0;
    let trouve;
    while ((trouve = BALISE.exec(source))) {
      texte(desechapper(source.slice(position, trouve.index)));
      position = trouve.index + trouve[0].length;
      let [, cdata, fermante, ouvrante, attributs, vide] = trouve;
      if (cdata !== undefined) texte(cdata);
      else if (fermante !== undefined) {
        // On remonte jusqu'à l'élément de ce nom ; une fermeture sans ouverture est ignorée.
        for (let rang = pile.length - 1; rang >= 0; rang--) {
          if (pile[rang].nomEcrit === fermante) {
            pile.length = rang;
            break;
          }
        }
      }
      else if (ouvrante !== undefined) {
        let element = { nom: local(ouvrante), nomEcrit: ouvrante, attributs: new Map(), enfants: [], contenu: [] };
        for (let attribut of attributs.matchAll(ATTRIBUT)) {
          let valeur = attribut[2] !== undefined ? attribut[2] : attribut[3];
          element.attributs.set(attribut[1], desechapper(valeur.replace(/[\t\n]/g, " ")));
        }
        if (pile.length) {
          let parent = pile[pile.length - 1];
          parent.enfants.push(element);
          parent.contenu.push(element);
        }
        else if (!racine) racine = element;
        if (!vide) pile.push(element);
      }
    }
    return racine;
  }

  // Tous les éléments, dans l'ordre du fichier, la racine comprise.
  function* tous(element) {
    yield element;
    for (let enfant of element.enfants) yield* tous(enfant);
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

  // Tout le texte de l'élément et de ses descendants.
  function texteEntier(element) {
    return element.contenu.map(morceau => (typeof morceau === "string" ? morceau : texteEntier(morceau))).join("");
  }

  return { lire, decoder, tous, texteDirect, texteEntier };
})();

if (typeof module !== "undefined") module.exports = MotsXml;
