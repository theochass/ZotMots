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
 * mots rares donne donc plusieurs notes, numérotées, coupées entre deux lignes. Pour qu'aucune
 * ligne ne soit à elle seule plus longue qu'une note, ce qui vient du livre est abrégé au-delà
 * de longueurs qu'un livre ordinaire n'atteint pas, et l'abrègement se voit : « … ».
 *
 * Ce fichier ne fait que du texte : il reçoit le résultat de analyse.js et rend le HTML des
 * notes. C'est zotmots.js qui les crée dans Zotero. Le HTML est celui que l'éditeur de notes de
 * Zotero sait lire : titres, paragraphes, listes, tableaux, liens, gras et italique. */
var MotsNote = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Classement = charger ? require("./classement.js") : MotsClassement;

  // Longueur d'une note, en caractères, à ne pas dépasser : une marge est gardée sous la limite
  // du serveur de synchronisation.
  const LONGUEUR_MAXIMALE = 180000;
  // Place gardée pour le titre de la note, hors le titre du livre lui-même.
  const RESERVE_DU_TITRE = 120;

  /* Longueurs, en caractères du livre, au-delà desquelles un texte est abrégé dans la note. Un livre
   * ordinaire ne les atteint pas : un mot attesté a moins de cent lettres, l'analyse ramène la
   * phrase à deux cents caractères autour du mot, la plus longue définition du Wiktionnaire embarqué
   * en a moins de quatre cents. Un fichier malformé ou hostile, lui, peut donner un « mot » de cent
   * mille lettres ou un repère de page de la taille d'un chapitre, et une seule ligne dépasserait
   * alors la note entière.
   *
   * Ces longueurs se comptent avant l'écriture en HTML, où un caractère en occupe jusqu'à six
   * (« " » s'écrit « &quot; »). Dans le pire des cas, une ligne de tableau tient ainsi en moins de
   * soixante mille caractères, le résumé en moins de soixante-dix mille, le titre en trois mille :
   * ensemble, moins que LONGUEUR_MAXIMALE, si bien qu'une note garde toujours la place d'une ligne. */
  const PLACE_DU_TITRE = 500;
  // Un mot, une de ses formes, la correction supposée ou le mot de base ; un numéro de page.
  // La même place que pour la phrase citée : un mot n'est abrégé que là où sa phrase le serait aussi.
  // Un auteur peut forger un mot de plusieurs centaines de lettres, et un tel mot doit rester entier.
  const PLACE_D_UN_MOT = 600;
  // La liste des autres formes d'un mot.
  const PLACE_DES_FORMES = 1000;
  // La définition ; les mentions.
  const PLACE_DE_LA_DEFINITION = 1000;
  // La phrase citée : elle ne dépasse la longueur que lui donne l'analyse que si le mot est démesuré.
  const PLACE_DE_LA_PHRASE = 600;
  // Le titre d'un chapitre, quand il tient lieu de page.
  const PLACE_D_UN_CHAPITRE = 300;
  // La liste des pages d'un mot : au-delà, les endroits suivants sont comptés au lieu d'être nommés.
  const PLACE_DES_PAGES = 5000;
  // Le nom du fichier analysé, et la précision qui le suit.
  const PLACE_DU_FICHIER = 300;
  // Une remarque sur le fichier, et le nombre de remarques reproduites : un livre dont la table
  // annonce des milliers de fichiers absents en donnerait autant.
  const PLACE_D_UNE_REMARQUE = 500;
  const REMARQUES_REPRODUITES = 20;
  // Part de la longueur permise que peut occuper un seul paragraphe de mots écartés.
  const PART_D_UN_PARAGRAPHE = 6;

  // Un chapitre qui n'a pour titre qu'un numéro, en chiffres arabes ou en chiffres romains
  // majuscules, suivi ou non d'un point : « 3 », « IV », « 12. ». Un titre comme « Dix » n'en est pas un.
  const NUMERO_SEUL = /^(\d+|[IVXLCDM]+)\.?$/;
  // Le trait d'union conditionnel : invisible, il dit seulement où un mot peut être coupé en fin de ligne.
  const TRAIT_CONDITIONNEL = /\u00ad/g;

  // Pour chaque catégorie : le titre de sa section, puis son nom au singulier et au pluriel, pour le résumé.
  const NOMS_DES_CATEGORIES = {
    [Classement.ERUDIT]: ["Érudit", "érudit", "érudits"],
    [Classement.RARE]: ["Rare", "rare", "rares"],
    [Classement.SPECIALISE]: ["Spécialisé ou récent", "spécialisé ou récent", "spécialisés ou récents"],
    [Classement.ATTESTE]: ["Attesté", "attesté", "attestés"],
    [Classement.NON_ATTESTE]: ["Inventé ou non attesté", "inventé ou non attesté", "inventés ou non attestés"],
    [Classement.COMPOSE]: ["Composé", "composé", "composés"],
  };

  // La première ligne de chaque tableau.
  const ENTETE = "<tr><th><p>Mot et définition</p></th><th><p>Dans le livre</p></th></tr>";

  // Le texte tel qu'il s'écrit dans du HTML : tout ce qui vient du livre ou du Wiktionnaire passe par ici.
  function echapper(texte) {
    return String(texte).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* Le texte, coupé à « place » caractères et suivi de points de suspension s'il en a davantage.
   * La coupe ne sépare pas les deux moitiés d'un caractère hors du plan de base. */
  function abreger(texte, place) {
    texte = String(texte);
    if (texte.length <= place) return texte;
    let code = texte.charCodeAt(place - 1);
    return texte.slice(0, code >= 0xd800 && code <= 0xdbff ? place - 1 : place) + "…";
  }

  // Un nombre écrit à la française, avec une virgule.
  function nombre(valeur) {
    return String(valeur).replace(".", ",");
  }

  // « 1 mot retenu », « 3 mots retenus ».
  function pluriel(compte, singulier, plusieurs) {
    return `${compte} ${compte > 1 ? plusieurs : singulier}`;
  }

  // Le texte avec une majuscule à sa première lettre.
  function majuscule(texte) {
    return texte.charAt(0).toUpperCase() + texte.slice(1);
  }

  /* La phrase, en HTML, avec la forme du mot en gras à son premier passage. « formes » : les formes
   * de la famille ; la forme cherchée doit être un mot entier, sans égard aux majuscules. Si aucune
   * n'est dans la phrase, celle-ci est rendue sans gras.
   *
   * La phrase est celle du livre, les formes sont celles que l'analyse a lues : sans trait d'union
   * conditionnel, avec l'apostrophe courbe et le trait d'union ordinaire (voir decoupage.js). Les
   * traits d'union conditionnels sont donc retirés de la phrase, où ils ne servent à rien, et la
   * recherche admet toutes les apostrophes et le trait d'union insécable. */
  function phraseAvecLeMot(phrase, formes) {
    phrase = abreger(String(phrase).replace(TRAIT_CONDITIONNEL, ""), PLACE_DE_LA_PHRASE);
    let trouve = null;
    for (let forme of formes) {
      // Une forme plus longue que la phrase ne s'y trouve pas ; d'un mot démesuré, le moteur
      // d'expressions régulières refuserait d'ailleurs de faire un motif.
      if (forme.length > phrase.length) continue;
      let lettres = forme.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/’/g, "['ʼ‘’]").replace(/-/g, "[-‑]");
      let motif = new RegExp("(?<![\\p{L}\\p{N}])" + lettres + "(?![\\p{L}\\p{N}])", "iu");
      let passage = motif.exec(phrase);
      if (passage && (trouve === null || passage.index < trouve.index)) trouve = passage;
    }
    if (trouve === null) return echapper(phrase);
    let fin = trouve.index + trouve[0].length;
    return echapper(phrase.slice(0, trouve.index)) + "<strong>" + echapper(trouve[0]) + "</strong>" + echapper(phrase.slice(fin));
  }

  /* L'endroit du livre où se lit le mot : « p. 211, 249 » pour des pages, le titre du chapitre
   * quand le livre n'a pas de repère de page à cet endroit.
   * « pages » : les endroits, dans l'ordre du livre ; « chapitres » : ceux d'entre eux qui sont des
   * titres de chapitre (voir pagesDe, dans analyse.js). Les autres sont des pages, quelle que soit
   * leur écriture : « 12 », « xii » pour les pages liminaires, « A-3 » pour une annexe. Un chapitre
   * qui n'a qu'un numéro pour titre est annoncé comme tel, pour ne pas être pris pour une page. */
  function lieu(pages, chapitres = []) {
    let titres = new Set(chapitres);
    // Les endroits qui tiennent dans la place permise ; les suivants ne sont que comptés.
    let nommes = 0;
    for (let place = PLACE_DES_PAGES; nommes < pages.length; nommes++) {
      place -= Math.min(pages[nommes].length, PLACE_D_UN_CHAPITRE) + 2;
      if (place < 0 && nommes > 0) break;
    }
    let morceaux = [];
    let numeros = [];
    let vider = () => {
      if (numeros.length) morceaux.push("p. " + numeros.join(", "));
      numeros = [];
    };
    for (let page of pages.slice(0, nommes)) {
      if (!titres.has(page)) numeros.push(abreger(page, PLACE_D_UN_MOT));
      else {
        vider();
        morceaux.push(abreger(NUMERO_SEUL.test(page) ? "chapitre " + page.replace(/\.$/, "") : page, PLACE_D_UN_CHAPITRE));
      }
    }
    vider();
    let reste = pages.length - nommes;
    return morceaux.join(" ; ") + (reste ? ` … (${pluriel(reste, "autre endroit", "autres endroits")})` : "");
  }

  /* La ligne d'un mot : le mot et sa définition, puis sa phrase et sa page. Le mot renvoie à sa page
   * du Wiktionnaire quand il en a une ; il est suivi de ses autres formes et du nombre de ses passages. */
  function ligneDUnMot(ligne) {
    let mot = `<strong>${echapper(abreger(ligne.lemme, PLACE_D_UN_MOT))}</strong>`;
    if (ligne.source) mot = `<a href="${echapper(encodeURI(ligne.source.replace(/ /g, "_")))}">${mot}</a>`;
    let autres = ligne.formes.filter(forme => forme !== ligne.lemme);
    if (autres.length) mot += ` (${echapper(abreger(autres.map(forme => abreger(forme, PLACE_D_UN_MOT)).join(", "), PLACE_DES_FORMES))})`;
    if (ligne.occurrences > 1) mot += ` ×${ligne.occurrences}`;
    let definition = echapper(abreger(ligne.definition, PLACE_DE_LA_DEFINITION));
    if (ligne.mentions) definition = `<em>${echapper(abreger(ligne.mentions, PLACE_DE_LA_DEFINITION))}</em> — ${definition}`;
    return `<tr><td><p>${mot}</p><p>${definition}</p></td>`
      + `<td><p>${phraseAvecLeMot(ligne.phrase, ligne.formes)}</p><p>${echapper(lieu(ligne.pages, ligne.chapitres))}</p></td></tr>`;
  }

  /* Un mot écarté, avec ce qui explique l'écart : la correction supposée ou le mot dont il dérive. */
  function motEcarte(ligne) {
    let mot = echapper(abreger(ligne.lemme, PLACE_D_UN_MOT));
    if (ligne.correction) mot += ` → ${echapper(abreger(ligne.correction, PLACE_D_UN_MOT))}`;
    else if (ligne.base) mot += ` (${echapper(abreger(ligne.base, PLACE_D_UN_MOT))})`;
    return mot;
  }

  /* Les paragraphes des mots écartés pour un motif : un seul d'ordinaire, « Nom propre (212) : … ».
   * Un paragraphe ne se coupe pas entre deux notes ; quand les mots sont trop nombreux pour tenir
   * dans « place » caractères, ils se partagent donc en plusieurs paragraphes, les suivants sous
   * le même intitulé suivi de « (suite) ». « mots » : les mots déjà écrits en HTML. */
  function paragraphesDUnMotif(motif, mots, place) {
    let groupes = [[]];
    let taille = 0;
    for (let mot of mots) {
      let courant = groupes[groupes.length - 1];
      if (courant.length && taille + mot.length + 2 > place) {
        groupes.push(courant = []);
        taille = 0;
      }
      courant.push(mot);
      taille += mot.length + 2;
    }
    let intitule = echapper(majuscule(motif));
    return groupes.map((groupe, rang) => `<p><strong>${intitule} (${rang ? "suite" : mots.length})</strong> : ${groupe.join(", ")}</p>`);
  }

  /* Les sections de la note : { titre, ouverture, fermeture, lignes }. Une catégorie vide n'en a pas.
   * Les mots écartés ne sont pas en tableau : un paragraphe par motif, ou plusieurs s'il en faut
   * pour que chacun tienne dans une part de « limite », la longueur permise à une note. */
  function sections(resultat, limite = LONGUEUR_MAXIMALE) {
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
        lignes: motifs.flatMap(motif => {
          let mots = resultat.ecartes.filter(ligne => ligne.motif === motif);
          return paragraphesDUnMotif(motif, mots.map(motEcarte), Math.floor(limite / PART_D_UN_PARAGRAPHE));
        }),
      });
    }
    return liste;
  }

  /* Le résumé en tête de la première note : les comptes, puis le fichier analysé, la date et la
   * version, puis les remarques sur le fichier. « infos » : voir rediger. Au-delà des premières,
   * les remarques sont comptées au lieu d'être reproduites. */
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
    if (infos.fichier) {
      origine.push(`Fichier analysé : ${echapper(abreger(infos.fichier, PLACE_DU_FICHIER))}`
        + (infos.precision ? ` (${echapper(abreger(infos.precision, PLACE_DU_FICHIER))})` : ""));
    }
    if (infos.date) origine.push(`le ${echapper(infos.date)}`);
    if (infos.version) origine.push(`ZotMots ${echapper(infos.version)}`);
    if (origine.length) texte += `<p>${origine.join(", ")}.</p>`;
    if (resultat.avertissements && resultat.avertissements.length) {
      let remarques = resultat.avertissements.slice(0, REMARQUES_REPRODUITES).map(avertissement => abreger(avertissement, PLACE_D_UNE_REMARQUE));
      let reste = resultat.avertissements.length - remarques.length;
      if (reste) remarques.push(`${pluriel(reste, "autre remarque n'est pas reproduite", "autres remarques ne sont pas reproduites")} ici.`);
      texte += "<p><strong>À savoir :</strong></p><ul>" + remarques.map(remarque => `<li>${echapper(remarque)}</li>`).join("") + "</ul>";
    }
    return texte;
  }

  // Le pied de chaque note : les sources et leur licence, que celle du Wiktionnaire demande de citer.
  const PIED = "<p>Définitions et mentions : <a href=\"https://fr.wiktionary.org/\">Wiktionnaire</a> (CC BY-SA 4.0). "
    + "Fréquences : Lexique 3.83 et wordfreq.</p>";

  /* Les notes à créer, en HTML : une seule si elle tient dans la longueur permise.
   * « infos » : { titre, fichier, precision, seuil, date, version } ; seul le seuil est obligatoire.
   * « limite » : la longueur à ne pas dépasser, que les tests abaissent.
   *
   * Une note ne se coupe qu'entre deux lignes d'une section : une ligne de tableau, ou, pour les
   * mots écartés, un paragraphe. Un tableau coupé est refermé, puis rouvert dans la note suivante
   * sous le même titre, suivi de « (suite) ».
   *
   * Aucune note ne dépasse LONGUEUR_MAXIMALE : ce qui vient du livre est abrégé assez tôt pour
   * qu'une ligne tienne toujours dans une note, même la première, avec son résumé (voir les
   * longueurs en tête du fichier). Une limite abaissée par un test peut, elle, être trop courte
   * pour une ligne ; cette ligne reste alors entière. */
  function rediger(resultat, infos, limite = LONGUEUR_MAXIMALE) {
    let titre = `Mots rares : ${echapper(abreger(infos.titre || resultat.titre || infos.fichier || "", PLACE_DU_TITRE))}`;
    let entree = resume(resultat, infos);
    let parties = [];
    let courante = null;
    // Une partie par note. « taille » compte d'avance le titre, le pied et, pour la première, le résumé.
    let ouvrirUnePartie = () => {
      courante = { corps: [], taille: titre.length + RESERVE_DU_TITRE + PIED.length + (parties.length ? 0 : entree.length) };
      parties.push(courante);
    };
    ouvrirUnePartie();
    for (let section of sections(resultat, limite)) {
      let ouvert = false;
      let suite = false;
      // Le titre de la section et l'ouverture de son tableau, à écrire avant sa première ligne dans
      // chaque note où elle se trouve.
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

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsNote;
