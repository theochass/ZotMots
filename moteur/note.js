/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Rédaction de la note Zotero à partir du résultat de l'analyse.
 *
 * Une note porte un tableau par catégorie de mots retenus, puis les mots écartés, rangés par
 * motif : rien n'est supprimé en silence.
 *
 * Les tableaux n'ont que deux colonnes, larges toutes les deux : le mot et sa définition, puis
 * la phrase du livre et sa page. L'éditeur de notes de Zotero coupe en effet les mots n'importe
 * où dans les cases d'un tableau, et donne à chaque colonne une largeur à la mesure de son
 * texte : une colonne réservée au mot, ou à la page, n'aurait que quelques lettres de large.
 *
 * Le serveur de synchronisation de Zotero refuse les notes trop longues. Un livre riche en
 * mots rares donne donc plusieurs notes, numérotées, coupées entre deux lignes. */
var MotsNote = (function () {
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Classement = charger ? require("./classement.js") : MotsClassement;

  // Longueur d'une note, en caractères, à ne pas dépasser.
  const LONGUEUR_MAXIMALE = 180000;
  // Place gardée pour le titre de la note, hors le titre du livre lui-même.
  const RESERVE_DU_TITRE = 120;

  const NOMS_DES_CATEGORIES = {
    [Classement.ERUDIT]: ["Érudit", "érudit", "érudits"],
    [Classement.RARE]: ["Rare", "rare", "rares"],
    [Classement.SPECIALISE]: ["Spécialisé ou récent", "spécialisé ou récent", "spécialisés ou récents"],
    [Classement.ATTESTE]: ["Attesté", "attesté", "attestés"],
    [Classement.NON_ATTESTE]: ["Inventé ou non attesté", "inventé ou non attesté", "inventés ou non attestés"],
    [Classement.COMPOSE]: ["Composé", "composé", "composés"],
  };

  const ENTETE = "<tr><th><p>Mot et définition</p></th><th><p>Dans le livre</p></th></tr>";

  function echapper(texte) {
    return String(texte).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function nombre(valeur) {
    return String(valeur).replace(".", ",");
  }

  function pluriel(compte, singulier, plusieurs) {
    return `${compte} ${compte > 1 ? plusieurs : singulier}`;
  }

  function majuscule(texte) {
    return texte.charAt(0).toUpperCase() + texte.slice(1);
  }

  /* La phrase, avec la forme du mot en gras à son premier passage. */
  function phraseAvecLeMot(phrase, formes) {
    let trouve = null;
    for (let forme of formes) {
      let motif = new RegExp("(?<![\\p{L}\\p{N}])" + forme.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "iu");
      let passage = motif.exec(phrase);
      if (passage && (trouve === null || passage.index < trouve.index)) trouve = passage;
    }
    if (trouve === null) return echapper(phrase);
    let fin = trouve.index + trouve[0].length;
    return echapper(phrase.slice(0, trouve.index)) + "<strong>" + echapper(trouve[0]) + "</strong>" + echapper(phrase.slice(fin));
  }

  /* L'endroit du livre où se lit le mot : « p. 211, 249 » pour des numéros de page, le nom du
   * chapitre quand le livre n'a pas de repère de page à cet endroit. */
  function lieu(pages) {
    let morceaux = [];
    let numeros = [];
    let vider = () => {
      if (numeros.length) morceaux.push("p. " + numeros.join(", "));
      numeros = [];
    };
    for (let page of pages) {
      if (/^\d+$/.test(page)) numeros.push(page);
      else {
        vider();
        morceaux.push(page);
      }
    }
    vider();
    return morceaux.join(" ; ");
  }

  /* La ligne d'un mot : le mot et sa définition, puis sa phrase et sa page. */
  function ligneDUnMot(ligne) {
    let mot = `<strong>${echapper(ligne.lemme)}</strong>`;
    if (ligne.source) mot = `<a href="${echapper(encodeURI(ligne.source.replace(/ /g, "_")))}">${mot}</a>`;
    let autres = ligne.formes.filter(forme => forme !== ligne.lemme);
    if (autres.length) mot += ` (${echapper(autres.join(", "))})`;
    if (ligne.occurrences > 1) mot += ` ×${ligne.occurrences}`;
    let definition = echapper(ligne.definition);
    if (ligne.mentions) definition = `<em>${echapper(ligne.mentions)}</em> — ${definition}`;
    return `<tr><td><p>${mot}</p><p>${definition}</p></td>`
      + `<td><p>${phraseAvecLeMot(ligne.phrase, ligne.formes)}</p><p>${echapper(lieu(ligne.pages))}</p></td></tr>`;
  }

  /* Un mot écarté, avec ce qui explique l'écart : la correction supposée ou le mot dont il dérive. */
  function motEcarte(ligne) {
    let mot = echapper(ligne.lemme);
    if (ligne.correction) mot += ` → ${echapper(ligne.correction)}`;
    else if (ligne.base) mot += ` (${echapper(ligne.base)})`;
    return mot;
  }

  /* Les sections de la note : { titre, ouverture, fermeture, lignes }. Une catégorie vide n'en a pas.
   * Les mots écartés ne sont pas en tableau : un paragraphe par motif. */
  function sections(resultat) {
    let liste = [];
    for (let categorie of Classement.ORDRE_DES_CATEGORIES) {
      if (categorie === Classement.ECARTE) continue;
      let lignes = resultat.retenus.filter(ligne => ligne.categorie === categorie);
      if (!lignes.length) continue;
      liste.push({
        titre: `${NOMS_DES_CATEGORIES[categorie][0]} (${lignes.length})`,
        ouverture: "<table>" + ENTETE,
        fermeture: "</table>",
        lignes: lignes.map(ligneDUnMot),
      });
    }
    if (resultat.ecartes.length) {
      let motifs = [...new Set(resultat.ecartes.map(ligne => ligne.motif))].sort((un, autre) => {
        let rang = motif => (Classement.ORDRE_DES_MOTIFS.indexOf(motif) + 1) || Classement.ORDRE_DES_MOTIFS.length + 1;
        return rang(un) - rang(autre);
      });
      liste.push({
        titre: `Écarté (${resultat.ecartes.length})`,
        ouverture: "",
        fermeture: "",
        lignes: motifs.map(motif => {
          let mots = resultat.ecartes.filter(ligne => ligne.motif === motif);
          return `<p><strong>${echapper(majuscule(motif))} (${mots.length})</strong> : ${mots.map(motEcarte).join(", ")}</p>`;
        }),
      });
    }
    return liste;
  }

  /* Le résumé en tête de la première note. */
  function resume(resultat, infos) {
    let parCategorie = [];
    for (let categorie of Classement.ORDRE_DES_CATEGORIES) {
      let compte = resultat.retenus.filter(ligne => ligne.categorie === categorie).length;
      if (compte) parCategorie.push(pluriel(compte, NOMS_DES_CATEGORIES[categorie][1], NOMS_DES_CATEGORIES[categorie][2]));
    }
    let texte = `<p>${pluriel(resultat.retenus.length, "mot retenu", "mots retenus")}`;
    if (parCategorie.length) texte += ` (${parCategorie.join(", ")})`;
    texte += ` sous le seuil de rareté ${nombre(infos.seuil)}`;
    if (resultat.statistiques) texte += `, sur ${pluriel(resultat.statistiques.mots, "mot lu", "mots lus")}`;
    texte += `. ${pluriel(resultat.ecartes.length, "mot écarté", "mots écartés")}`;
    texte += resultat.ecartes.length ? ", avec le motif, à la fin.</p>" : ".</p>";
    let origine = [];
    if (infos.fichier) origine.push(`Fichier analysé : ${echapper(infos.fichier)}${infos.precision ? ` (${echapper(infos.precision)})` : ""}`);
    if (infos.date) origine.push(`le ${echapper(infos.date)}`);
    if (infos.version) origine.push(`ZotMots ${echapper(infos.version)}`);
    if (origine.length) texte += `<p>${origine.join(", ")}.</p>`;
    if (resultat.avertissements && resultat.avertissements.length) {
      texte += "<p><strong>À savoir :</strong></p><ul>" + resultat.avertissements.map(avertissement => `<li>${echapper(avertissement)}</li>`).join("") + "</ul>";
    }
    return texte;
  }

  const PIED = "<p>Définitions et mentions : <a href=\"https://fr.wiktionary.org/\">Wiktionnaire</a> (CC BY-SA 4.0). "
    + "Fréquences : Lexique 3.83 et wordfreq.</p>";

  /* Les notes à créer, en HTML : une seule si elle tient dans la longueur permise.
   * « infos » : { titre, fichier, precision, seuil, date, version } ; seul le seuil est obligatoire. */
  function rediger(resultat, infos, limite = LONGUEUR_MAXIMALE) {
    let titre = `Mots rares : ${echapper(infos.titre || resultat.titre || infos.fichier || "")}`;
    let entree = resume(resultat, infos);
    let parties = [];
    let courante = null;
    let ouvrirUnePartie = () => {
      courante = { corps: [], taille: titre.length + RESERVE_DU_TITRE + PIED.length + (parties.length ? 0 : entree.length) };
      parties.push(courante);
    };
    ouvrirUnePartie();
    for (let section of sections(resultat)) {
      let ouvert = false;
      let suite = false;
      let debut = () => `<h2>${section.titre}${suite ? " (suite)" : ""}</h2>${section.ouverture}`;
      for (let ligne of section.lignes) {
        // Une partie ne se ferme que si elle contient déjà quelque chose : une ligne trop longue à elle seule reste entière.
        let pleine = courante.taille + ligne.length + (ouvert ? 0 : debut().length + section.fermeture.length) > limite && courante.corps.length > 0;
        if (pleine) {
          if (ouvert) {
            courante.corps.push(section.fermeture);
            suite = true;
          }
          ouvrirUnePartie();
          ouvert = false;
        }
        if (!ouvert) {
          courante.corps.push(debut());
          courante.taille += debut().length + section.fermeture.length;
          ouvert = true;
        }
        courante.corps.push(ligne);
        courante.taille += ligne.length;
      }
      if (ouvert) courante.corps.push(section.fermeture);
    }
    return parties.map((partie, rang) => {
      let numero = parties.length > 1 ? ` (${rang + 1}/${parties.length})` : "";
      return `<h1>${titre}${numero}</h1>${rang === 0 ? entree : ""}${partie.corps.join("")}${PIED}`;
    });
  }

  return { rediger, sections, phraseAvecLeMot, lieu, LONGUEUR_MAXIMALE };
})();

if (typeof module !== "undefined") module.exports = MotsNote;
