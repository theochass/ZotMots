/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Analyse d'un livre : des blocs de texte à la liste des mots rares.
 *
 * Étapes : découpage en mots, lemmes, familles, score, classement.
 * Tout se fait sur l'ordinateur, sans aucun appel à un service en ligne.
 *
 * Ce fichier suit pas à pas « analyse.py » de l'outil Python Mots rares.
 *
 * Un document est { blocs, annexes, avertissements, titre }. Un bloc (paragraphe ou titre) est
 * { texte, titre, chapitre, source, reperes, italiques } : « reperes » liste des [position, page]
 * (à partir de cette position du texte, on est sur cette page), « italiques » des [début, fin].
 *
 * Le document vient de epub.js ou de pdf.js. Les règles sont dans decoupage.js, score.js,
 * classement.js et formation.js ; ce fichier les enchaîne. Son résultat est mis en note par note.js. */
var MotsAnalyse = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Outils = charger ? require("./outils.js") : MotsOutils;
  const Decoupage = charger ? require("./decoupage.js") : MotsDecoupage;
  const Score = charger ? require("./score.js") : MotsScore;
  const Classement = charger ? require("./classement.js") : MotsClassement;
  const Formation = charger ? require("./formation.js") : MotsFormation;
  const Dictionnaire = charger ? require("./wiktionnaire.js") : MotsWiktionnaire;

  const { caractereA, caractereAvant, estLettre, estMajuscule, estChiffre, estEspace, rogner, longueur, nombreDeLettres,
    toutEnCapitales, arrondir } = Outils;
  const { calculerScore, estCompose, SEUIL_PAR_DEFAUT } = Score;
  const { DEBUT, MAJUSCULE, MINUSCULE, TITRE } = Classement;

  // Longueur visée pour la phrase citée.
  const LONGUEUR_DE_PHRASE = 200;

  // Ce qui peut finir une phrase : un ou plusieurs signes de fin, d'éventuels guillemets,
  // parenthèses ou crochets fermants, puis des espaces. La suite doit le confirmer (voir phrases).
  const SIGNES_DE_FIN = ".!?…";
  const UN_SIGNE_DE_FIN = /[.!?…]/g;
  const FERMANTS_DE_FIN = "»”\"’)]";
  // Ce qui peut se trouver juste avant le premier mot d'une phrase (guillemets, parenthèse, tiret
  // de dialogue, espaces), et juste après le dernier mot de la précédente.
  const OUVRANTS = "«“\"‘'([—–-\u00a0\u202f ";
  const FERMANTS = "»”\"’)]\u00a0\u202f ";
  // Ce qui borne un passage à l'intérieur d'une phrase.
  const MURS = [..."()[]«»“”"];
  const UN_MUR = /[()[\]«»“”]/;
  const MURS_OUVRANTS = "([«“", MURS_FERMANTS = ")]»”";
  // Un mot, pour compter ceux d'une citation ; un caractère dont un mot est fait ; un saut de
  // ligne avec les espaces qui l'entourent, qui devient une espace dans la phrase citée.
  const MOT = new RegExp(`[${Outils.LETTRE}]+(?:[-’'][${Outils.LETTRE}]+)*`, "gu");
  const LETTRE_DE_MOT = new RegExp(`^[${Outils.LETTRE}]$`, "u");
  const SAUT_DE_LIGNE = new RegExp(`[${Outils.ESPACE}]*\\n[${Outils.ESPACE}]*`, "g");
  // Abréviations dont le point ne termine pas la phrase.
  const ABREVIATIONS = new Set(["m", "mm", "mme", "mmes", "mlle", "mlles", "dr", "pr", "st", "ste", "cf", "p", "pp",
    "vol", "éd", "chap", "fig", "av", "apr", "env", "op", "cit"]);
  // Marques du féminin et du pluriel.
  const FLEXION = /e?s?$/;
  // Chiffres romains : « XIX », « MCMXC » ; avec une marque d'ordinal : « XIXe », « Ier », « Ve ».
  const CHIFFRES_ROMAINS = "M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})";
  const ROMAIN = new RegExp(`^(?=[MDCLXVI]{2})${CHIFFRES_ROMAINS}$`);
  // Devant une marque d'ordinal, un chiffre d'une seule lettre ne peut être que I, V ou X :
  // « Le », « Ce », « De » sont des mots.
  const ROMAIN_ORDINAL = new RegExp(`^(?=[IVX][a-zè]|[MDCLXVI]{2})${CHIFFRES_ROMAINS}(e|er|re|ème)$`);

  // « XIX », « XIXe », « Ier » : un chiffre romain, avec ou sans marque d'ordinal.
  function estChiffreRomain(forme) {
    return ROMAIN.test(forme) || ROMAIN_ORDINAL.test(forme);
  }

  // ---- Blocs ----

  // La page où se trouve le caractère à cette position, ou null si le livre n'en donne pas.
  function pageA(bloc, position) {
    let reperes = bloc.reperes;
    let bas = 0, haut = reperes.length;
    while (bas < haut) {
      let milieu = (bas + haut) >> 1;
      if (reperes[milieu][0] <= position) bas = milieu + 1;
      else haut = milieu;
    }
    return bas > 0 ? reperes[bas - 1][1] : null;
  }

  // Le caractère à cette position du bloc est-il en italique ?
  function enItalique(bloc, position) {
    return bloc.italiques.some(([debut, fin]) => debut <= position && position < fin);
  }

  /* La même question, posée pour tous les mots d'un bloc : rend la fonction qui y répond. Les
   * passages en italique d'un bloc se suivent sans se chevaucher ; quand c'est bien le cas, la
   * réponse se trouve par dichotomie, et un paragraphe de cent mille mots dont un sur deux est en
   * italique ne coûte pas dix milliards de comparaisons. Sinon, chaque passage est essayé. */
  function italiquesDe(bloc) {
    let italiques = bloc.italiques;
    for (let rang = 0; rang < italiques.length; rang++) {
      let [debut, fin] = italiques[rang];
      if (!(debut <= fin) || (rang > 0 && !(italiques[rang - 1][1] <= debut))) return position => enItalique(bloc, position);
    }
    return position => {
      // Le dernier passage qui commence à cette position ou avant elle.
      let bas = 0, haut = italiques.length;
      while (bas < haut) {
        let milieu = (bas + haut) >> 1;
        if (italiques[milieu][0] <= position) bas = milieu + 1;
        else haut = milieu;
      }
      return bas > 0 && position < italiques[bas - 1][1];
    };
  }

  // ---- Phrases et majuscules ----

  // Le mot (suite de lettres) qui finit à « fin » dans ce texte, sans remonter avant « plancher » ;
  // une chaîne vide s'il n'y en a pas.
  function dernierMot(texte, fin, plancher) {
    // Comme « $ » en Python, la fin s'entend aussi juste avant un saut de ligne final.
    if (fin > plancher && texte[fin - 1] === "\n") fin--;
    let debut = fin;
    while (debut > plancher) {
      let caractere = caractereAvant(texte, debut);
      if (debut - caractere.length < plancher || !LETTRE_DE_MOT.test(caractere)) break;
      debut -= caractere.length;
    }
    return texte.slice(debut, fin);
  }

  /* Les phrases d'un bloc, comme intervalles [début, fin]. Un bloc sans signe de fin fait une
   * seule phrase. Les espaces qui suivent une phrase lui appartiennent.
   *
   * Une fin de phrase possible : des signes de fin, d'éventuels signes fermants, des espaces. Elle
   * se cherche pas à pas, de signe de fin en signe de fin, et chaque caractère n'est lu qu'un nombre
   * borné de fois. L'expression régulière qui dit la même chose (« [.!?…]+[»”"’)\]]*, puis des
   * espaces ») repartirait de chaque point d'une ligne de points de conduite : pour une table de cent
   * mille points, dix milliards de pas. */
  function phrases(texte) {
    let bornes = [], debut = 0;
    for (let position = 0; ;) {
      UN_SIGNE_DE_FIN.lastIndex = position;
      let signe = UN_SIGNE_DE_FIN.exec(texte);
      if (!signe) break;
      // Les signes de fin, puis les signes fermants, puis les espaces.
      let finDesSignes = signe.index + 1;
      while (finDesSignes < texte.length && SIGNES_DE_FIN.includes(texte[finDesSignes])) finDesSignes++;
      let finDesFermants = finDesSignes;
      while (finDesFermants < texte.length && FERMANTS_DE_FIN.includes(texte[finDesFermants])) finDesFermants++;
      let apres = finDesFermants;
      while (apres < texte.length && estEspace(texte[apres])) apres++;
      // Sans espace après eux, ces signes ne finissent rien : la recherche reprend après eux.
      if (apres === finDesFermants) {
        position = finDesSignes;
        continue;
      }
      position = apres;
      let suite = apres;
      while (suite < texte.length && OUVRANTS.includes(texte[suite])) suite++;
      // La phrase ne finit que si ce qui suit commence par une majuscule ou un chiffre.
      if (suite < texte.length) {
        let caractere = caractereA(texte, suite);
        if (!(estMajuscule(caractere) || estChiffre(caractere))) continue;
      }
      // Un point seul après une abréviation ou une initiale (« M. », « J. ») ne finit pas la phrase.
      if (finDesFermants === signe.index + 1 && texte[signe.index] === ".") {
        let avant = dernierMot(texte, signe.index, debut);
        if (avant && (ABREVIATIONS.has(avant.toLowerCase()) || (longueur(avant) === 1 && estMajuscule(avant)))) continue;
      }
      bornes.push([debut, apres]);
      debut = apres;
    }
    if (debut < texte.length) bornes.push([debut, texte.length]);
    return bornes;
  }

  /* Le mot à cette position ouvre-t-il une phrase, une ligne, une citation ou une réplique ?
   * Sa majuscule ne dit alors rien : c'est le cas de doute. */
  function enDebutDePhrase(texte, position) {
    let rang = position - 1;
    // Une élision collée (« L’Italie ») ne fait pas un début de phrase.
    if (rang >= 1 && (texte[rang] === "’" || texte[rang] === "'") && estLettre(caractereAvant(texte, rang))) return false;
    let apresUnOuvrant = false;
    while (rang >= 0 && OUVRANTS.includes(texte[rang])) {
      apresUnOuvrant = apresUnOuvrant || !estEspace(texte[rang]);
      rang--;
    }
    if (apresUnOuvrant) return true;
    while (rang >= 0 && FERMANTS.includes(texte[rang])) rang--;
    return rang < 0 || ".!?…:\n".includes(texte[rang]);
  }

  // ---- Du texte aux occurrences ----

  /* Tous les mots du livre, dans l'ordre, et la liste des phrases : rend [occurrences, phrases].
   *
   * Une occurrence : { forme (le mot comme il est écrit), cle (en minuscules), bloc (le rang de
   * son bloc), debut, fin (ses positions dans le bloc), genre (MINUSCULE, MAJUSCULE, DEBUT ou
   * TITRE), italique, phrase (le rang de sa phrase), rang (le sien, parmi les occurrences) }.
   * Une phrase : [rang du bloc, début, fin].
   * Les mots d'une seule lettre et les chiffres romains ne sont pas gardés.
   * « suivi », s'il est donné, reçoit avant chaque bloc la part des blocs déjà lus, de 0 à 1. */
  function lireLesMots(document, lexiques, suivi = null) {
    let occurrences = [], listeDesPhrases = [];
    document.blocs.forEach((bloc, rangDuBloc) => {
      if (suivi) suivi(rangDuBloc / document.blocs.length);
      let texte = bloc.texte;
      let mots = Decoupage.decouper(texte, lexiques).filter(mot => nombreDeLettres(mot.texte) >= 2);
      let capitales = mots.map(mot => toutEnCapitales(mot.texte));
      let blocEnCapitales = toutEnCapitales(texte);
      let estEnItalique = italiquesDe(bloc);
      let bornes = phrases(texte);
      let rangDePhrase = 0;
      mots.forEach((mot, rang) => {
        while (rangDePhrase < bornes.length - 1 && mot.debut >= bornes[rangDePhrase][1]) rangDePhrase++;
        let forme = mot.texte;
        let enTitre = false;
        // Un mot en capitales est « en titre » si tout le bloc est en capitales, ou si un mot voisin
        // l'est aussi : un sigle isolé dans une phrase ne fait pas un titre.
        if (capitales[rang]) {
          let voisinEnCapitales = (rang > 0 && capitales[rang - 1]) || (rang + 1 < mots.length && capitales[rang + 1]);
          enTitre = blocEnCapitales || voisinEnCapitales;
        }
        // Un chiffre romain n'est pas un mot, sauf dans un titre en capitales où il se lit comme un mot.
        if (estChiffreRomain(forme) && !(enTitre && lexiques.estAtteste(forme.toLowerCase()))) return;
        // Ce que la majuscule du mot apprend : rien en titre ni en début de phrase.
        let genre;
        if (enTitre) genre = TITRE;
        else if (estMajuscule(caractereA(forme, 0))) genre = enDebutDePhrase(texte, mot.debut) ? DEBUT : MAJUSCULE;
        else genre = MINUSCULE;
        // Une élision (« qu’ », « jusqu’ ») est cherchée sous sa forme pleine (« que », « jusque »).
        let cle = forme.toLowerCase();
        if (cle.endsWith("’")) cle = cle.slice(0, -1) + "e";
        occurrences.push({
          forme, cle, bloc: rangDuBloc, debut: mot.debut, fin: mot.fin, genre,
          italique: estEnItalique(mot.debut), phrase: listeDesPhrases.length + rangDePhrase, rang: occurrences.length,
        });
      });
      for (let [debut, fin] of bornes) listeDesPhrases.push([rangDuBloc, debut, fin]);
    });
    return [occurrences, listeDesPhrases];
  }

  /* Le lemme de chaque forme.
   *
   * Les lexiques ne lemmatisent pas les mots qu'ils ignorent : leurs flexions (pluriel, féminin,
   * formes conjuguées) sont réunies ici, pour qu'une famille tienne sur une ligne.
   * « enMinuscules » : les formes que le livre écrit au moins une fois sans majuscule ; seules
   * celles-là peuvent être des verbes.
   * « cles » : les mots du livre, en minuscules. Rend une Map : clé -> lemme. */
  function lemmesDesFormes(cles, lexiques, enMinuscules, wiktionnaire) {
    let lemmes = new Map();
    for (let cle of cles) lemmes.set(cle, lexiques.lemmatiser(cle));
    // Un mot inconnu peut être le féminin, le pluriel ou le participe d'un mot connu (« digérante »),
    // ou sa variante d'accent (« pélerin ») : il rejoint alors la famille de ce mot.
    for (let [cle, lemme] of lemmes) {
      // Graphie ancienne à trait d'union ou à apostrophe d'un mot qui s'écrit aujourd'hui soudé.
      let soude = cle.includes("-") || cle.includes("’") || cle.includes("'") ? Formation.graphieSoudee(cle, lexiques) : null;
      if (soude) {
        lemmes.set(cle, lexiques.lemmatiser(soude));
        continue;
      }
      if (lemme !== cle || longueur(cle) <= 3 || cle.includes("-") || lexiques.estAtteste(cle)) continue;
      let connu = Formation.motConnuFlechi(cle, lexiques) || lexiques.varianteDAccents(cle);
      if (connu) lemmes.set(cle, lexiques.lemmatiser(connu));
    }
    // Les mots de plus de quatre lettres restés leur propre lemme, et inconnus des lexiques :
    // les règles qui suivent cherchent à les réunir entre eux.
    let inconnus = [];
    for (let [cle, lemme] of lemmes) {
      if (lemme === cle && longueur(cle) > 4 && !lexiques.estAtteste(cle)) inconnus.push(cle);
    }
    // Pluriel d'une forme que le livre contient aussi : « napoléonistes » avec « napoléoniste ».
    for (let cle of inconnus) {
      let singulier = cle.slice(0, -1);
      if ("sx".includes(cle[cle.length - 1]) && lemmes.has(singulier)) lemmes.set(cle, lemmes.get(singulier));
    }
    // Féminin et pluriel d'un même participe ou adjectif inconnu : « …isée » avec « …isés ».
    let racines = new Map();
    for (let cle of inconnus) {
      if (lemmes.get(cle) !== cle) continue;
      let racine = cle.replace(FLEXION, "");
      if (racines.has(racine)) racines.get(racine).push(cle);
      else racines.set(racine, [cle]);
    }
    for (let [racine, groupe] of racines) {
      if (groupe.length < 2) continue;
      let lemme = racine;
      if (!groupe.includes(racine) && !racine.endsWith("é")) {
        // La forme la plus courte ; à longueur égale, la première dans l'ordre alphabétique.
        lemme = groupe.reduce((retenue, cle) => (longueur(cle) < longueur(retenue)
          || (longueur(cle) === longueur(retenue) && cle < retenue) ? cle : retenue));
      }
      for (let cle of groupe) lemmes.set(cle, lemme);
    }
    // Formes conjuguées d'un verbe en -er. Verbe connu, conjugué autrement que dans les lexiques
    // (« feuilleterai ») : la forme rejoint sa famille. Verbe inconnu dont le livre donne plusieurs
    // formes (« …aient », « …ée ») : elles tiennent sur une ligne, à l'infinitif.
    let verbes = new Map();
    for (let cle of inconnus) {
      if (enMinuscules && !enMinuscules.has(cle)) continue; // toujours avec une majuscule : un nom propre, pas un verbe
      let [infinitif, nette] = Formation.infinitifSuppose(cle);
      if (!infinitif) continue;
      if (nette && lemmes.get(cle) === cle && lexiques.estAtteste(infinitif)) lemmes.set(cle, lexiques.lemmatiser(infinitif));
      else if (!lexiques.estAtteste(infinitif)) {
        if (verbes.has(infinitif)) verbes.get(infinitif).push([cle, nette]);
        else verbes.set(infinitif, [[cle, nette]]);
      }
    }
    for (let [infinitif, groupe] of verbes) {
      let distincts = new Set(groupe.map(([cle]) => lemmes.get(cle)));
      if (distincts.size > 1 && groupe.some(([, nette]) => nette)) {
        for (let [cle] of groupe) lemmes.set(cle, infinitif);
      }
    }
    // Mot que le Wiktionnaire ne donne que comme variante d'un autre (« effiloquer » pour « effilocher ») :
    // il rejoint la famille de cet autre mot quand les lexiques le connaissent.
    if (wiktionnaire) {
      let cibles = new Map();
      for (let [cle, lemme] of lemmes) {
        if (lemme.includes("-") || lexiques.estAtteste(lemme)) continue;
        if (!cibles.has(lemme)) {
          let variante = wiktionnaire.varianteDe(lemme);
          let connue = variante && !variante.includes(" ") && lexiques.estAtteste(variante);
          cibles.set(lemme, connue ? lexiques.lemmatiser(variante) : null);
        }
        if (cibles.get(lemme)) lemmes.set(cle, cibles.get(lemme));
      }
    }
    return lemmes;
  }

  // Lexique écrit « oe » : on rend au lemme la graphie du livre (« œ », « æ »), d'après la
  // première forme qui en porte une. « formes » : les formes de la famille.
  function avecLigatures(lemme, formes) {
    for (let forme of formes) {
      if (!forme.includes("œ") && !forme.includes("æ")) continue;
      let commun = 0;
      let sans = forme.replace(/œ/g, "oe").replace(/æ/g, "ae");
      while (commun < Math.min(sans.length, lemme.length) && sans[commun] === lemme[commun]) commun++;
      // On réécrit la partie commune au lemme et à la forme, lettre à lettre.
      let rendu = "", rang = 0;
      for (let caractere of forme) {
        let largeur = caractere === "œ" || caractere === "æ" ? 2 : 1;
        if (rang + largeur > commun) break;
        rendu += caractere;
        rang += largeur;
      }
      return rendu + lemme.slice(rang);
    }
    return lemme;
  }

  // ---- Passages ----

  /* Les mots du passage autour d'une occurrence, avant puis après elle, du plus proche au plus
   * lointain. Le passage ne sort ni de la phrase, ni des guillemets ou des parenthèses ; pour
   * un mot en italique, il se limite aux mots en italique.
   * Rend [avant, après] : quatre mots au plus de chaque côté, huit pour un mot en italique. */
  function voisinsDe(occurrence, occurrences, document) {
    let texte = document.blocs[occurrence.bloc].texte;
    let limite = occurrence.italique ? 2 * Classement.VOISINAGE : Classement.VOISINAGE;
    let cotes = [];
    for (let pas of [-1, 1]) {
      let voisins = [], precedent = occurrence, rang = occurrence.rang + pas;
      while (rang >= 0 && rang < occurrences.length && voisins.length < limite) {
        let autre = occurrences[rang];
        if (autre.phrase !== occurrence.phrase || (occurrence.italique && !autre.italique)) break;
        let entre = pas === 1 ? texte.slice(precedent.fin, autre.debut) : texte.slice(autre.fin, precedent.debut);
        if (UN_MUR.test(entre)) break;
        voisins.push(autre);
        precedent = autre;
        rang += pas;
      }
      cotes.push(voisins);
    }
    return cotes;
  }

  // Le mot est-il cité pour lui-même : en italique, ou presque seul entre guillemets ou parenthèses ?
  function citeSeul(occurrence, document) {
    if (occurrence.italique) return true;
    let texte = document.blocs[occurrence.bloc].texte;
    // Le « mur » le plus proche à gauche du mot, puis à droite : ce doit être un signe ouvrant,
    // puis un signe fermant.
    let gauche = -1;
    if (occurrence.debut > 0) {
      for (let mur of MURS) gauche = Math.max(gauche, texte.lastIndexOf(mur, occurrence.debut - 1));
    }
    let droite = -1;
    for (let mur of MURS) {
      let position = texte.indexOf(mur, occurrence.fin);
      if (position >= 0 && (droite < 0 || position < droite)) droite = position;
    }
    if (gauche < 0 || droite < 0) return false;
    if (!MURS_OUVRANTS.includes(texte[gauche]) || !MURS_FERMANTS.includes(texte[droite])) return false;
    let mots = texte.slice(gauche + 1, droite).match(MOT);
    return (mots ? mots.length : 0) <= Classement.MOTS_D_UNE_CITATION_COURTE;
  }

  /* Passage en langue ancienne, ou dans une langue sans lexique ici : autour du mot, plusieurs
   * mots sont inconnus, et parmi eux un petit mot. En français, les petits mots sont tous connus ;
   * une énumération de mots rares (noms de sectes, de doctrines…) n'en contient pas.
   * Un paragraphe (au-delà de quelques mots) doit lui-même compter une bonne part de mots inconnus.
   * « estInconnu » : une fonction qui le dit d'une occurrence ; « inconnusParBloc » : pour chaque
   * bloc, [nombre de mots inconnus, nombre de mots]. */
  function dansUnPassageInconnu(occurrence, occurrences, estInconnu, inconnusParBloc) {
    let [inconnus, mots] = inconnusParBloc.get(occurrence.bloc);
    if (mots > Classement.BLOC_COURT && inconnus < Classement.PART_D_INCONNUS_DU_BLOC * mots) return false;
    let portee = Classement.PORTEE_DU_PASSAGE;
    let voisins = occurrences.slice(Math.max(0, occurrence.rang - portee), occurrence.rang + portee + 1)
      .filter(autre => autre !== occurrence && Math.abs(autre.bloc - occurrence.bloc) <= 2 && estInconnu(autre));
    if (voisins.length < Classement.VOISINS_INCONNUS) return false;
    return [...voisins, occurrence].some(mot => nombreDeLettres(mot.forme) <= Classement.PETIT_MOT);
  }

  // La phrase où se trouve le mot, ramenée à environ 200 caractères autour de lui.
  function phraseDe(occurrence, document, listeDesPhrases) {
    let [rangDuBloc, debut, fin] = listeDesPhrases[occurrence.phrase];
    let texte = document.blocs[rangDuBloc].texte;
    let extrait;
    // Phrase trop longue : on en garde une fenêtre centrée sur le mot, bordée de points de suspension.
    if (fin - debut > LONGUEUR_DE_PHRASE) {
      let marge = Math.floor(Math.max(0, LONGUEUR_DE_PHRASE - (occurrence.fin - occurrence.debut)) / 2);
      let gauche = Math.max(debut, occurrence.debut - marge), droite = Math.min(fin, occurrence.fin + marge);
      // On coupe entre deux mots, jamais au milieu d'un mot.
      while (gauche > debut && !estEspace(texte[gauche - 1])) {
        gauche++;
        if (gauche >= occurrence.debut) {
          gauche = occurrence.debut;
          break;
        }
      }
      while (droite < fin && !estEspace(texte[droite])) {
        droite--;
        if (droite <= occurrence.fin) {
          droite = occurrence.fin;
          break;
        }
      }
      extrait = rogner(texte.slice(gauche, droite));
      extrait = (gauche > debut ? "… " : "") + extrait + (droite < fin ? " …" : "");
    }
    else {
      extrait = rogner(texte.slice(debut, fin));
    }
    return extrait.replace(SAUT_DE_LIGNE, " ");
  }

  /* Les pages des occurrences, dans l'ordre du livre ; le chapitre quand le livre n'a pas de pages.
   * Rend [pages, chapitres] : « chapitres » reprend ceux des endroits qui sont des titres de
   * chapitre. Un titre et un repère de page peuvent s'écrire de la même façon (« 3 », « IV ») :
   * la note ne les distinguerait pas à leur seule écriture. */
  function pagesDe(occurrences, document) {
    // « dejaDites » évite de relire toute la liste à chaque occurrence d'un mot très fréquent.
    let pages = [], chapitres = [], dejaDites = new Set();
    for (let occurrence of occurrences) {
      let bloc = document.blocs[occurrence.bloc];
      let page = pageA(bloc, occurrence.debut);
      let estUnePage = page !== null && page !== undefined;
      let lieu = estUnePage ? String(page) : bloc.chapitre;
      if (lieu && !dejaDites.has(lieu)) {
        dejaDites.add(lieu);
        pages.push(lieu);
        if (!estUnePage) chapitres.push(lieu);
      }
    }
    return [pages, chapitres];
  }

  // Le rang d'un motif d'écart dans l'ordre où la note les présente ; un motif inconnu passe en dernier.
  function rangDuMotif(motif) {
    let rang = Classement.ORDRE_DES_MOTIFS.findIndex(debut => motif.startsWith(debut));
    return rang < 0 ? Classement.ORDRE_DES_MOTIFS.length : rang;
  }

  // Compare deux listes de valeurs, élément par élément (les n-uplets de Python).
  function comparer(un, autre) {
    for (let rang = 0; rang < un.length; rang++) {
      if (un[rang] < autre[rang]) return -1;
      if (un[rang] > autre[rang]) return 1;
    }
    return 0;
  }

  // ---- Analyse ----

  /* Analyse un document et rend les mots retenus, les mots écartés et des statistiques.
   * « options » : { lexiques, wiktionnaire (ou null pour s'en passer), seuil, suivi }.
   * « suivi », s'il est donné, reçoit la part du travail faite, entre 0 et 1 : à chaque bloc lu,
   * puis à chaque mot classé. C'est à lui de ne pas en faire trop de messages (voir travail.js).
   *
   * Rend { retenus, ecartes, statistiques, annexes, avertissements, titre, avecWiktionnaire }.
   * Une ligne de « retenus » ou d'« ecartes » : { lemme (le mot comme il s'affiche), formes,
   * categorie, score, occurrences (leur nombre), pages, phrase, mentions, definition, source,
   * motif, correction, base, chapitres } ; « motif », « correction » et « base » expliquent un
   * écart, « chapitres » dit lesquelles des « pages » sont des titres de chapitre.
   * Un mot dont le score atteint le seuil n'est dans aucune des deux listes. */
  function analyserDocument(document, options) {
    let { lexiques, wiktionnaire = null, seuil = SEUIL_PAR_DEFAUT, suivi = null } = options;
    let [occurrences, listeDesPhrases] = lireLesMots(document, lexiques, suivi ? part => suivi(0.3 * part) : null);
    if (suivi) suivi(0.3);
    // Les mots distincts du livre, et ceux qu'il écrit au moins une fois sans majuscule.
    let cles = new Set(), enMinuscules = new Set();
    for (let occurrence of occurrences) {
      cles.add(occurrence.cle);
      if (occurrence.genre === MINUSCULE) enMinuscules.add(occurrence.cle);
    }
    let lemmes = lemmesDesFormes(cles, lexiques, enMinuscules, wiktionnaire);
    if (suivi) suivi(0.5);

    let fiches = new Map();
    // Ce que le Wiktionnaire dit du mot (null s'il ne le connaît pas, ou s'il n'est pas consulté).
    function ficheDe(famille) {
      if (!wiktionnaire) return null;
      if (!fiches.has(famille.lemme)) fiches.set(famille.lemme, wiktionnaire.fiche(famille.lemme, [...famille.formes.keys()]));
      return fiches.get(famille.lemme);
    }

    // Une famille : toutes les occurrences des formes d'un même lemme.
    let familles = new Map();
    for (let occurrence of occurrences) {
      let lemme = lemmes.get(occurrence.cle);
      let famille = familles.get(lemme);
      if (!famille) {
        famille = { lemme, occurrences: [], formes: new Map(), genres: {}, nomPropre: null, partiePropre: false };
        familles.set(lemme, famille);
      }
      famille.occurrences.push(occurrence);
      famille.formes.set(occurrence.cle, (famille.formes.get(occurrence.cle) || 0) + 1);
      famille.genres[occurrence.genre] = (famille.genres[occurrence.genre] || 0) + 1;
    }
    for (let famille of familles.values()) {
      famille.nomPropre = Classement.nature(famille.genres, [...famille.formes.keys()], lexiques);
      if (famille.nomPropre === null && famille.lemme.includes("-")) {
        // Composé dont la dernière partie porte toujours une majuscule (« anti-Trump », « el-Assad »).
        let ecrits = famille.occurrences.filter(occurrence => occurrence.genre !== TITRE).map(occurrence => occurrence.forme);
        famille.partiePropre = ecrits.length > 0
          && ecrits.every(ecrit => estMajuscule(caractereA(ecrit.slice(ecrit.lastIndexOf("-") + 1), 0)));
        // « el-Assad » : un nom propre à particule. « anti-Trump » : un préfixe devant un nom propre (voir plus bas).
        let prefixe = famille.lemme.slice(0, famille.lemme.indexOf("-"));
        if (famille.partiePropre && !Formation.PREFIXES_A_TRAIT_D_UNION.has(prefixe)) famille.nomPropre = Classement.MOTIF_NOM_PROPRE;
      }
    }

    // Nom propre certain. Un mot vu seulement en tête de phrase peut être le premier mot d'une citation étrangère.
    let estNomPropre = occurrence => familles.get(lemmes.get(occurrence.cle)).nomPropre === Classement.MOTIF_NOM_PROPRE;
    let estInconnu = occurrence => !estNomPropre(occurrence) && !lexiques.estAtteste(occurrence.cle);

    // Par bloc : nombre de mots inconnus, nombre de mots.
    let inconnusParBloc = new Map();
    for (let occurrence of occurrences) {
      let compte = inconnusParBloc.get(occurrence.bloc);
      if (!compte) inconnusParBloc.set(occurrence.bloc, (compte = [0, 0]));
      if (estInconnu(occurrence)) compte[0]++;
      compte[1]++;
    }

    /* Toutes les occurrences du mot sont-elles dans un passage en langue étrangère ?
     *
     * Trois façons de le voir : les mots voisins sont d'une langue étrangère connue ; le mot,
     * inconnu du français et connu d'une autre langue, est cité seul (italique, guillemets,
     * parenthèses) ; le mot, inconnu, est pris dans un passage aux petits mots inconnus. */
    function passageEtranger(famille, atteste) {
      let cite = !atteste && [...famille.formes.keys()].some(forme => Object.keys(lexiques.languesEtrangeres(forme)).length > 0);
      return famille.occurrences.every(occurrence => {
        let [avant, apres] = voisinsDe(occurrence, occurrences, document);
        return Classement.dansUnPassageEtranger(occurrence, avant, apres, estNomPropre, lexiques)
          || (cite && citeSeul(occurrence, document))
          || (!atteste && dansUnPassageInconnu(occurrence, occurrences, estInconnu, inconnusParBloc));
      });
    }

    // Le résultat, et les comptes que la note résume.
    let resultat = {
      retenus: [], ecartes: [], statistiques: {}, annexes: [...document.annexes],
      avertissements: [...document.avertissements], titre: document.titre, avecWiktionnaire: Boolean(wiktionnaire),
    };
    let statistiques = {
      mots: occurrences.length,
      mots_3_lettres_ou_plus: occurrences.filter(occurrence => nombreDeLettres(occurrence.forme) >= 3).length,
      lemmes: 0, formes_noms_propres: 0,
      sous_seuil_attestes: 0, sous_seuil_non_attestes: 0, sous_seuil_composes: 0,
    };
    for (let famille of familles.values()) {
      if (famille.nomPropre) statistiques.formes_noms_propres += famille.formes.size;
      else if ([...famille.formes.keys()].some(forme => nombreDeLettres(forme) >= 3)) statistiques.lemmes++;
    }

    // Le classement, famille par famille.
    let faites = 0;
    for (let famille of familles.values()) {
      if (suivi) suivi(0.5 + 0.5 * faites++ / familles.size);
      let lemme = famille.lemme;
      let formesDeLaFamille = [...famille.formes.keys()];
      // Le score de la famille est celui de sa forme la plus courante.
      let score = Math.max(...formesDeLaFamille.map(forme => calculerScore(lemme, forme, lexiques)));
      let atteste = formesDeLaFamille.some(forme => lexiques.estAtteste(forme)) || lexiques.estAtteste(lemme);
      let motif = "", correction = "", base = "", categorie = Classement.ECARTE;
      let fiche = null;
      // Un affixe cité seul (« les mots en -iste ») n'est pas un mot, quel que soit son score.
      let fragment = !famille.nomPropre && !atteste && lexiques.estUnAffixe(lemme);
      // Un mot courant n'est ni retenu ni écarté.
      if (score >= seuil && !fragment) continue;
      // Un nombre en toutes lettres n'est pas du vocabulaire.
      if (lexiques.estUnNombre(lemme)) continue;
      let compose = estCompose(lemme);
      // Le mot tel que le livre l'écrit, hors des titres en capitales.
      let premiere = famille.occurrences.find(occurrence => occurrence.genre !== TITRE);
      let ecrit = premiere ? premiere.forme : lemme;
      if (fragment) {
        motif = Classement.MOTIF_FRAGMENT;
      }
      else if (famille.nomPropre) {
        motif = famille.nomPropre;
        if (motif === Classement.MOTIF_NOM_PROPRE_PROBABLE && passageEtranger(famille, atteste)) motif = Classement.MOTIF_ETRANGER;
      }
      else {
        statistiques[atteste ? "sous_seuil_attestes" : compose ? "sous_seuil_composes" : "sous_seuil_non_attestes"]++;
        fiche = ficheDe(famille);
        // Catégorie d'un mot connu : celle que donnent les mentions du Wiktionnaire ; sans lui, « attesté ».
        let connu = !wiktionnaire ? Classement.ATTESTE : fiche !== null ? fiche.classe : Classement.RARE;
        let erudit = fiche !== null && fiche.classe === Classement.ERUDIT;
        // Mot étranger : seulement si toutes ses occurrences sont dans un passage étranger.
        if (passageEtranger(famille, atteste || fiche !== null)) {
          motif = Classement.MOTIF_ETRANGER;
        }
        else if (atteste) {
          // Un dérivé régulier d'un mot courant se comprend sans dictionnaire : il n'est pas à apprendre,
          // sauf si le Wiktionnaire le dit littéraire, vieilli ou d'un domaine savant.
          base = erudit ? "" : Formation.baseTransparente(lemme, lexiques, seuil, true, ecrit) || "";
          if (base) motif = Classement.MOTIF_DERIVE;
          else categorie = connu;
        }
        else if (fiche !== null) {
          // Inconnu des lexiques, connu du Wiktionnaire : ce n'est pas une coquille. Une onomatopée
          // aux lettres répétées et un simple préfixe devant un mot courant l'écartent encore.
          let expressif = Formation.graphieExpressive(lemme, lexiques);
          base = erudit || expressif !== null ? "" : Formation.baseTransparente(lemme, lexiques, seuil, false, ecrit) || "";
          if (expressif !== null) {
            motif = Classement.MOTIF_EXPRESSIF;
            correction = expressif;
          }
          else if (base) motif = Classement.MOTIF_DERIVE;
          else categorie = connu;
        }
        else {
          // Coquille probable : non attesté, vu une seule fois, à une lettre d'un mot courant,
          // sans être cité pour lui-même, ni une création régulière, ni un mot d'une autre langue.
          if (famille.occurrences.length === 1 && !compose
              && !citeSeul(famille.occurrences[0], document)
              && !formesDeLaFamille.some(forme => Object.keys(lexiques.languesEtrangeres(forme)).length > 0)
              && !Formation.ressembleAUneFormation(lemme, lexiques, seuil)) {
            correction = Classement.correctionProbable(lemme, lexiques, seuil) || "";
          }
          let expressif = correction ? null : Formation.graphieExpressive(lemme, lexiques);
          if (correction) {
            motif = Classement.MOTIF_COQUILLE;
          }
          else if (expressif !== null) {
            motif = Classement.MOTIF_EXPRESSIF;
            correction = expressif;
          }
          else {
            // Une création de l'auteur reste dans la liste, sauf simple préfixe devant un mot courant.
            base = Formation.baseTransparente(lemme, lexiques, seuil, false, ecrit) || "";
            if (base) motif = Classement.MOTIF_DERIVE;
            else categorie = compose ? Classement.COMPOSE : Classement.NON_ATTESTE;
          }
        }
      }

      // Les formes à montrer, de la plus fréquente à la moins fréquente, et le mot qui les représente.
      let formes, affiche;
      if (famille.nomPropre) {
        // Un nom propre s'affiche comme le livre l'écrit.
        let compter = liste => {
          let comptes = new Map();
          for (let occurrence of liste) comptes.set(occurrence.forme, (comptes.get(occurrence.forme) || 0) + 1);
          return comptes;
        };
        let ecrits = compter(famille.occurrences.filter(occurrence => occurrence.genre !== TITRE));
        if (!ecrits.size) ecrits = compter(famille.occurrences);
        formes = [...ecrits].sort((un, autre) => autre[1] - un[1]).map(([forme]) => forme);
        affiche = formes[0];
      }
      else {
        formes = [...famille.formes].sort((un, autre) => comparer([-un[1], un[0]], [-autre[1], autre[0]])).map(([forme]) => forme);
        // Le lemme s'affiche dans la graphie du livre : « œ », apostrophe courbe.
        affiche = avecLigatures(lemme, formes).replace(/'/g, "’");
      }
      // « chapitres » ne sert qu'à la note (voir lieu, dans note.js) : l'outil Python ne l'a pas.
      let [pages, chapitres] = pagesDe(famille.occurrences, document);
      let ligne = {
        lemme: affiche, formes, categorie, score: arrondir(score),
        occurrences: famille.occurrences.length, pages,
        phrase: phraseDe(famille.occurrences[0], document, listeDesPhrases),
        mentions: "", definition: "", source: "", motif, correction, base, chapitres,
      };
      // Chaque mot retenu a une définition, ou la mention « non trouvé ».
      if (categorie !== Classement.ECARTE && wiktionnaire) {
        if (fiche !== null) {
          ligne.mentions = fiche.mentions;
          ligne.definition = fiche.definition;
          ligne.source = fiche.source;
        }
        else {
          ligne.definition = Dictionnaire.NON_TROUVE;
        }
      }
      (categorie === Classement.ECARTE ? resultat.ecartes : resultat.retenus).push(ligne);
    }

    // Les mots retenus : par catégorie, puis du plus rare au plus courant, puis dans l'ordre des
    // caractères. Les mots écartés : par motif, de la même façon.
    resultat.retenus.sort((un, autre) => comparer(
      [Classement.ORDRE_DES_CATEGORIES.indexOf(un.categorie), un.score, un.lemme],
      [Classement.ORDRE_DES_CATEGORIES.indexOf(autre.categorie), autre.score, autre.lemme]));
    resultat.ecartes.sort((un, autre) => comparer(
      [rangDuMotif(un.motif), un.score, un.lemme.toLowerCase()],
      [rangDuMotif(autre.motif), autre.score, autre.lemme.toLowerCase()]));
    resultat.statistiques = statistiques;
    if (suivi) suivi(1);
    return resultat;
  }

  return { analyserDocument, phrases, lireLesMots, lemmesDesFormes, pageA, enItalique, estChiffreRomain, LONGUEUR_DE_PHRASE };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsAnalyse;
