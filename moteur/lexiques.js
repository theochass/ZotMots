/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Les ressources linguistiques, lues dans les fichiers de donnees/.
 *
 * - Lexique 3.83 : lemmes, fréquence des lemmes dans les livres et les films.
 * - wordfreq : fréquence dans la langue récente.
 * - simplemma : lemmes des mots absents de Lexique, et lexiques d'autres langues.
 * - Hunspell français : dire si un mot est attesté.
 *
 * Ce fichier suit pas à pas « lexiques.py » de l'outil Python : mêmes noms,
 * mêmes règles, pour donner les mêmes réponses.
 *
 * Les fichiers sont fabriqués par scripts/donnees.py et lus par tables.js. Tout le reste du
 * moteur interroge l'objet Lexiques : le découpage, le score, le classement, la formation des
 * mots, l'analyse et le lecteur de PDF. */
var MotsLexiques = (function () {
  // Sous Node (les tests), les autres fichiers du moteur se chargent avec require ; dans le fil de
  // travail, ce sont des globales que importScripts a déjà posées.
  const Tables = typeof require === "function" && typeof module !== "undefined" ? require("./tables.js") : MotsTables;

  // Langues où l'on cherche un mot inconnu du français : celles des citations les plus
  // courantes dans un livre français. L'ancien français n'a pas de lexique ici.
  const LANGUES_ETRANGERES = ["la", "it", "en", "es", "de"];
  // Fréquence (échelle Zipf) à partir de laquelle wordfreq fait foi pour dire qu'un mot existe dans une langue.
  const FREQUENCE_MINIMALE_ETRANGERE = 3.0;
  // Un fragment de 3 à 5 lettres est un affixe s'il termine ou commence au moins ce nombre de lemmes de Lexique.
  const LEMMES_POUR_UN_AFFIXE = 400;
  // Mots dont sont faits les nombres écrits en toutes lettres.
  const MOTS_DES_NOMBRES = new Set([
    "un", "une", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize",
    "quatorze", "quinze", "seize", "vingt", "vingts", "trente", "quarante", "cinquante", "soixante", "septante",
    "octante", "huitante", "nonante", "cent", "cents", "mille", "et"]);
  // Dans une inscription latine, V note la voyelle U : « PAVLVS ». Il n'est alors pas suivi d'une voyelle.
  const V_VOYELLE = /v(?![aeiouy])/;
  // Pronoms sujets qui suivent le verbe dans une inversion.
  const PRONOMS_SUJETS = new Set(["je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ce"]);
  /* Longueur, en unités de code, au-delà de laquelle une suite de lettres n'est cherchée dans aucun
   * lexique : la réponse est « inconnu ». La plus longue forme de Lexique a 25 lettres
   * (« anticonstitutionnellement »), la plus longue entrée de Hunspell moins de 40 : avec 100, la
   * marge est large, et les tests vérifient qu'elle tient sur les données livrées. Sans cette borne,
   * une « lettre » de dix mille caractères (il s'en trouve dans des livres mal faits) serait mise en
   * minuscules, cherchée et gardée en mémoire des milliers de fois. */
  const LONGUEUR_MAXIMALE_D_UN_MOT = 100;

  // Rang de chaque langue dans les octets de la table « langues ».
  // Premier octet : un bit par lexique étranger de simplemma qui connaît le mot. Deuxième octet :
  // un bit par langue où wordfreq donne une fréquence au mot, « RANG_WORDFREQ » étant le rang du bit.
  const BIT_SIMPLEMMA = { la: 1, it: 2, en: 4, es: 8, de: 16 };
  const RANG_WORDFREQ = { fr: 0, en: 1, it: 2, es: 3, de: 4 };
  // wordfreq détache une élision d'une ou deux lettres devant une voyelle ou un h (« d'abord »).
  const ELISION_WORDFREQ = /^[\p{L}\p{N}_]{1,2}'(?=[aehiouyáéíóúàèìòùâêîôûåïöœ])/u;

  // Lexique écrit « oe » et « ae » là où le livre écrit « œ » et « æ ».
  function sansLigatures(mot) {
    return mot.replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/Œ/g, "Oe").replace(/Æ/g, "Ae");
  }

  // Forme sous laquelle un mot est cherché dans Lexique.
  function cle(mot) {
    return sansLigatures(mot).toLowerCase().replace(/’/g, "'");
  }

  // Le mot sans ses accents ni sa cédille : « pèlerin » donne « pelerin », « façon » donne « facon ».
  function sansAccents(mot) {
    return mot.normalize("NFD").replace(/\p{Mn}/gu, "");
  }

  /* Les écritures d'un mot composé avec une ou plusieurs parties ramenées au singulier,
   * toutes les parties d'abord : « décrets-lois » donne « décret-loi », « décret-lois », « décrets-loi ». */
  function singuliers(compose) {
    let parties = compose.split("-");
    if (parties.length > 4) return [];
    let choix = parties.map(partie => (partie.length > 2 && "sx".includes(partie[partie.length - 1])
      ? [partie.slice(0, -1), partie] : [partie]));
    let combinaisons = [[]];
    for (let possibles of choix) {
      combinaisons = combinaisons.flatMap(debut => possibles.map(partie => [...debut, partie]));
    }
    return combinaisons.map(parties => parties.join("-")).filter(ecriture => ecriture !== compose);
  }

  // Tout en minuscules, puis tout en capitales, avec au moins une lettre qui a une casse
  // (str.islower et str.isupper de Python).
  function estMinuscule(mot) {
    return mot === mot.toLowerCase() && mot !== mot.toUpperCase();
  }

  function estMajuscule(mot) {
    return mot === mot.toUpperCase() && mot !== mot.toLowerCase();
  }

  // Le mot en minuscules, comme le fait la lecture du dictionnaire Hunspell (rien pour un « İ » initial).
  function enMinuscules(mot) {
    return !mot || mot[0] === "İ" ? [] : [mot.toLowerCase().replace(/i̇/g, "i")];
  }

  /* Les écritures sous lesquelles Hunspell cherche un mot, d'après ses majuscules :
   * « Mot » se cherche aussi en « mot », « MOT » en « mot » et en « Mot ». */
  function ecrituresHunspell(mot) {
    if (estMinuscule(mot)) return [mot];
    if (estMajuscule(mot)) {
      let capitalise = mot.length === 1 ? [mot.toUpperCase()] : enMinuscules(mot.slice(1)).map(reste => mot[0].toUpperCase() + reste);
      return [mot, ...enMinuscules(mot), ...capitalise];
    }
    let premiere = mot.slice(0, 1);
    if (estMajuscule(premiere)) {
      if (estMinuscule(mot.slice(1))) return [mot, ...enMinuscules(mot)];
      return [mot, ...enMinuscules(premiere).map(lettre => lettre + mot.slice(1))];
    }
    return [mot];
  }

  // Les quatre ressources réunies, et les questions que l'analyse leur pose.
  class Lexiques {
    /* « donnees » : le texte de lexique.tsv, et les octets de hunspell.mrt, lemmes.mrt et langues.mrt. */
    constructor(donnees) {
      this._lireLexique(donnees.lexique);
      this.hunspell = new Tables.Table(donnees.hunspell);
      this.simplemma = new Tables.Table(donnees.lemmes);
      this.langues = new Tables.Table(donnees.langues);
      // Pour les règles qui fabriquent des mots à essayer : au-delà, aucun ne peut être attesté.
      this.longueurMaximale = LONGUEUR_MAXIMALE_D_UN_MOT;
      // Les réponses déjà données, par question : un livre repose des milliers de fois les mêmes.
      // Elles sont gardées jusqu'à l'appel de « oublier ».
      this._memoire = {
        zipf: new Map(), hunspell: new Map(), atteste: new Map(), lemme: new Map(), etrangeres: new Map(),
        affixe: new Map(), connu: new Map(),
      };
      // Les formes de Lexique rangées par leur écriture sans accents ; construit à la première demande.
      this._indexSansAccents = null;
    }

    /* Oublie les réponses gardées. Le fil de travail l'appelle après chaque livre : les mots d'un
     * livre servent peu au suivant, et sans cela la mémoire grandirait de livre en livre tout au long
     * d'une suite d'extractions. Les réponses elles-mêmes n'en dépendent pas. */
    oublier() {
      for (let memoire of Object.values(this._memoire)) memoire.clear();
    }

    // ---- Lexique 3.83 ----

    /* Lit lexique.tsv, écrit par scripts/donnees.py : la section des lemmes, une ligne vide, puis la
     * section des formes. Les colonnes sont séparées par des tabulations. */
    _lireLexique(texte) {
      // Lemme -> [fréquence dans les livres, fréquence dans les sous-titres de films].
      this.lemmes = new Map();
      // Forme -> [lemme retenu, natures, peut être un verbe conjugué, peut être un nom].
      this.formes = new Map();
      let lignes = texte.split("\n");
      let rang = 0;
      for (; rang < lignes.length && lignes[rang]; rang++) {
        let [lemme, livres, films] = lignes[rang].split("\t");
        this.lemmes.set(lemme, [Number(livres), Number(films)]);
      }
      for (rang++; rang < lignes.length; rang++) {
        if (!lignes[rang]) continue;
        let [forme, lemme, natures, marques] = lignes[rang].split("\t");
        this.formes.set(forme, [lemme || forme, natures ? natures.split(",") : [], marques.includes("V"), marques.includes("N")]);
      }
    }

    // Lexique connaît-il cette forme ? (Non, sans chercher, pour une suite de lettres démesurée.)
    dansLexique(mot) {
      return mot.length <= LONGUEUR_MAXIMALE_D_UN_MOT && this.formes.has(cle(mot));
    }

    /* « est-ce », « dit-il » : un verbe suivi de son pronom sujet. Lexique en liste
     * quelques-uns comme des mots ; ce n'en sont pas, sauf les noms (« rendez-vous »). */
    estInversion(mot) {
      let entier = cle(mot);
      let tiret = entier.lastIndexOf("-");
      if (tiret < 0) return false;
      let verbe = entier.slice(0, tiret), pronom = entier.slice(tiret + 1);
      if (!PRONOMS_SUJETS.has(pronom) || this.formes.get(entier)?.[3]) return false;
      if (verbe.endsWith("-t")) verbe = verbe.slice(0, -2);
      return Boolean(this.formes.get(verbe)?.[2]);
    }

    /* Le lemme de Lexique pour cette forme, ou null. Quand une forme en a plusieurs
     * (« suis » : être, suivre), c'est le plus fréquent : un mot n'est rare que si sa
     * lecture la plus probable l'est. Le choix est fait à la fabrication des données. */
    lemmeLexique(forme) {
      let entree = this.formes.get(cle(forme));
      return entree ? entree[0] : null;
    }

    /* La fréquence d'un lemme sur l'échelle Zipf ; 0 s'il est inconnu. « colonne » : 0 pour les
     * livres, 1 pour les films. Lexique compte les occurrences par million de mots, l'échelle Zipf
     * est le logarithme du nombre par milliard : d'où le « + 3 ». */
    _frequence(lemme, colonne) {
      let entier = cle(lemme);
      let frequences = this.lemmes.get(entier);
      if (!frequences) {
        // Ce n'est pas un lemme de Lexique : peut-être une de ses formes.
        let connu = this.lemmeLexique(entier);
        frequences = connu ? this.lemmes.get(connu) : null;
      }
      let frequence = frequences ? frequences[colonne] : 0;
      return frequence > 0 ? Math.log10(frequence) + 3 : 0;
    }

    // log10(fréquence du lemme dans les livres) + 3 ; 0 si le lemme est absent de Lexique.
    zipfLivres(lemme) {
      return this._frequence(lemme, 0);
    }

    // Même échelle, pour la fréquence du lemme dans les sous-titres de films.
    zipfFilms(lemme) {
      return this._frequence(lemme, 1);
    }

    // Les natures que Lexique donne à cette forme (NOM, ADJ, VER…) ; vide s'il l'ignore.
    natures(forme) {
      let entree = this.formes.get(cle(forme));
      return entree ? entree[1] : [];
    }

    /* Le mot attesté qui ne diffère de ce mot inconnu que par ses accents (« pélerin »
     * pour « pèlerin »), ou null. Entre plusieurs, le plus fréquent. */
    varianteDAccents(mot) {
      if (!this._indexSansAccents) {
        this._indexSansAccents = new Map();
        for (let forme of this.formes.keys()) {
          let nue = sansAccents(forme);
          let liste = this._indexSansAccents.get(nue);
          if (liste) liste.push(forme);
          else this._indexSansAccents.set(nue, [forme]);
        }
      }
      let entier = cle(mot);
      let nu = sansAccents(entier);
      let candidats = (this._indexSansAccents.get(nu) || []).filter(forme => forme !== entier);
      if (nu !== entier && !candidats.includes(nu) && this.dansHunspell(nu)) candidats.push(nu);
      let meilleur = null, meilleureFrequence = -1;
      for (let forme of candidats) {
        let frequence = this.zipf(forme, "fr");
        if (frequence > meilleureFrequence || (frequence === meilleureFrequence && forme > meilleur)) {
          meilleur = forme;
          meilleureFrequence = frequence;
        }
      }
      return meilleur;
    }

    /* Ce fragment inconnu est-il un suffixe ou un préfixe cité seul ? Oui s'il a
     * 3 à 5 lettres et termine, ou commence, un très grand nombre de mots. */
    estUnAffixe(mot) {
      let fragment = cle(mot);
      let memoire = this._memoire.affixe;
      if (memoire.has(fragment)) return memoire.get(fragment);
      let reponse = false;
      let longueur = [...fragment].length;
      if (longueur >= 3 && longueur <= 5 && !this.estAtteste(fragment)) {
        // Seuls comptent les lemmes plus longs que le fragment d'au moins trois lettres.
        let fins = 0, debuts = 0;
        for (let lemme of this.lemmes.keys()) {
          if ([...lemme].length < longueur + 3) continue;
          if (lemme.endsWith(fragment)) fins++;
          if (lemme.startsWith(fragment)) debuts++;
        }
        reponse = Math.max(fins, debuts) >= LEMMES_POUR_UN_AFFIXE;
      }
      memoire.set(fragment, reponse);
      return reponse;
    }

    // Un nombre en toutes lettres : « quatre-vingt-deux », « vingt-et-unième ».
    estUnNombre(mot) {
      let parties = mot.toLowerCase().split("-");
      if (parties.length < 2) return false;
      let dernier = parties[parties.length - 1];
      // Un ordinal perd « -ième » et retrouve son cardinal : « deuxième » → « deux », « cinquième » →
      // « cinq », « neuvième » → « neuf », « quatrième » → « quatre », « unième » → « un ».
      if (dernier.endsWith("ième")) {
        dernier = dernier.slice(0, -4);
        let irreguliers = { un: "un", cinqu: "cinq", neuv: "neuf" };
        parties[parties.length - 1] = MOTS_DES_NOMBRES.has(dernier) ? dernier
          : (irreguliers[dernier] ?? (MOTS_DES_NOMBRES.has(dernier + "e") ? dernier + "e" : dernier));
      }
      return parties.every(partie => MOTS_DES_NOMBRES.has(partie));
    }

    // ---- wordfreq ----

    // Fréquence Zipf d'un mot simple (sans trait d'union) multipliée par 100 ; 0 s'il est inconnu.
    _centizipf(mot, langue) {
      let valeur = this.langues.chercher(mot);
      if (!valeur) return 0;
      let rang = RANG_WORDFREQ[langue], masque = valeur[1];
      if (!(masque & (1 << rang))) return 0;
      // Les fréquences des langues présentes se suivent, chacune sur un ou deux octets.
      let position = 2;
      for (let autre = 0; ; autre++) {
        if (!(masque & (1 << autre))) continue;
        let nombre = valeur[position++];
        if (nombre & 0x80) nombre = (nombre & 0x7f) | (valeur[position++] << 7);
        if (autre === rang) return nombre;
      }
    }

    /* Fréquence d'un mot dans une langue, sur l'échelle Zipf, comme la calcule wordfreq :
     * le mot est découpé à ses traits d'union, et un mot composé reçoit une fréquence
     * tirée de celles de ses parties (c'est pourquoi elle est trompeuse pour eux). */
    zipf(mot, langue) {
      let memoire = this._memoire.zipf;
      let repere = langue + ":" + mot;
      let connue = memoire.get(repere);
      if (connue !== undefined) return connue;
      // La même préparation que wordfreq : forme normalisée, minuscules, puis découpage en jetons,
      // les élisions (« l' », « qu' ») étant détachées du mot qui les suit.
      let texte = mot.normalize("NFKC").toLowerCase().replace(/ß/g, "ss").replace(/ſ/g, "s");
      let jetons = [];
      for (let morceau of texte.split(/[^\p{L}\p{N}_'’‘]+/u)) {
        let elision;
        while ((elision = ELISION_WORDFREQ.exec(morceau))) {
          jetons.push(morceau.slice(0, elision[0].length - 1));
          morceau = morceau.slice(elision[0].length);
        }
        morceau = morceau.replace(/^'+|'+$/g, "").replace(/[‘’]/g, "'");
        if (morceau) jetons.push(morceau);
      }
      let reponse = 0;
      if (jetons.length === 1) {
        reponse = this._centizipf(jetons[0], langue) / 100;
      }
      // Plusieurs jetons : wordfreq combine leurs fréquences comme s'ils étaient indépendants (l'inverse
      // de la somme des inverses). Un seul jeton inconnu, et le tout est inconnu.
      else if (jetons.length > 1) {
        let inverse = 0;
        for (let jeton of jetons) {
          let centizipf = this._centizipf(jeton, langue);
          if (!centizipf) {
            inverse = Infinity;
            break;
          }
          inverse += 1 / Math.pow(10, (centizipf - 900) / 100);
        }
        if (inverse !== Infinity) {
          // wordfreq arrondit la fréquence à trois chiffres significatifs, puis le Zipf à deux décimales.
          let frequence = Math.max(Number((1 / inverse).toPrecision(3)), 1e-9);
          reponse = Math.round((Math.log10(frequence) + 9) * 100) / 100;
        }
      }
      memoire.set(repere, reponse);
      return reponse;
    }

    // Fréquence dans la langue récente : le maximum de celles du lemme et de la forme.
    zipfRecent(lemme, forme) {
      return Math.max(
        this.zipf(lemme.toLowerCase(), "fr"), this.zipf(forme.toLowerCase(), "fr"),
        this.zipf(sansLigatures(lemme).toLowerCase(), "fr"), this.zipf(sansLigatures(forme).toLowerCase(), "fr"));
    }

    // ---- Hunspell ----

    // L'écriture sous laquelle le dictionnaire connaît ce mot, ou null.
    _formeHunspell(mot) {
      let memoire = this._memoire.hunspell;
      let connue = memoire.get(mot);
      if (connue !== undefined) return connue;
      let reponse = null;
      for (let ecriture of ecrituresHunspell(mot.replace(/’/g, "'"))) {
        if (this.hunspell.contient(ecriture)) {
          reponse = ecriture;
          break;
        }
      }
      memoire.set(mot, reponse);
      return reponse;
    }

    /* Le dictionnaire contient-il ce mot, écrit exactement ainsi ? La table ne contient
     * que les formes reconnues : un mot à trait d'union dont chaque partie existe
     * (« truc-machin ») n'y est pas pour autant. */
    dansHunspell(mot) {
      return this._formeHunspell(mot) !== null;
    }

    // Le mot du dictionnaire dont cette forme est fléchie, ou null.
    radicalHunspell(mot) {
      let forme = this._formeHunspell(mot);
      return forme === null ? null : this.hunspell.relatif(forme);
    }

    // ---- Ce que les lexiques disent ensemble ----

    // Mot commun attesté : présent dans Lexique, ou accepté en minuscules par Hunspell.
    // Une suite de lettres démesurée ne l'est pas : elle n'est ni cherchée ni gardée en mémoire.
    estAtteste(mot) {
      if (mot.length > LONGUEUR_MAXIMALE_D_UN_MOT) return false;
      let memoire = this._memoire.atteste;
      let connue = memoire.get(mot);
      if (connue !== undefined) return connue;
      let minuscules = mot.toLowerCase();
      let reponse = this.dansLexique(minuscules) || this.dansHunspell(minuscules);
      memoire.set(mot, reponse);
      return reponse;
    }

    // Hunspell contient aussi des noms propres : accepté avec la majuscule, refusé sans.
    estNomPropreConnu(mot) {
      if (this.estAtteste(mot)) return false;
      let capitalise = mot.split("-").map(partie => partie.slice(0, 1).toUpperCase() + partie.slice(1).toLowerCase()).join("-");
      return this.dansHunspell(capitalise) || this.dansHunspell(mot.slice(0, 1).toUpperCase() + mot.slice(1).toLowerCase());
    }

    // Fréquence de cette forme exacte dans la langue récente (échelle Zipf).
    frequenceDeLaForme(forme) {
      return this.zipf(forme.toLowerCase(), "fr");
    }

    // Un lexique étranger de simplemma connaît-il ce mot (en minuscules) ?
    _connu(minuscules, langue) {
      let valeur = this.langues.chercher(minuscules.replace(/[’ʼ]/g, "'"));
      return Boolean(valeur && (valeur[0] & BIT_SIMPLEMMA[langue]));
    }

    /* Ce mot français plaide-t-il pour le français face à cette langue ?
     * Non s'il existe aussi dans l'autre langue (« de » en latin, « table » en anglais). */
    plutotFrancais(mot, langue) {
      let minuscules = mot.toLowerCase();
      if (langue === "la") return !this._connu(minuscules, "la");
      return this.zipf(minuscules, "fr") >= this.zipf(minuscules, langue) + 0.5;
    }

    /* Le lemme d'une forme : Lexique d'abord, simplemma pour les mots qu'il ignore,
     * puis le radical de Hunspell, car simplemma rate souvent les pluriels et féminins
     * rares. À défaut, la forme elle-même. */
    lemmatiser(forme) {
      let memoire = this._memoire.lemme;
      let connu = memoire.get(forme);
      if (connu !== undefined) return connu;
      let reponse = this._lemmatiser(forme.toLowerCase());
      memoire.set(forme, reponse);
      return reponse;
    }

    // Le travail de lemmatiser, sans la mémoire ; le mot est déjà en minuscules.
    _lemmatiser(minuscules) {
      let lemme = this.lemmeLexique(minuscules);
      if (minuscules.includes("-")) {
        // Pluriel d'un mot composé : Lexique ne le rattache pas toujours à son singulier
        // (« ponts-levis » y est son propre lemme). On retient le lemme le plus fréquent.
        let candidats = [lemme, ...singuliers(minuscules).map(singulier => this.lemmeLexique(singulier))].filter(Boolean);
        if (candidats.length) {
          let meilleur = null, meilleureNote = null;
          for (let candidat of candidats) {
            // À fréquence égale, le lemme de la forme elle-même passe avant celui d'un singulier.
            let note = [Math.max(this.zipfLivres(candidat), this.zipfFilms(candidat)), candidat === lemme ? 1 : 0];
            if (meilleureNote === null || note[0] > meilleureNote[0] || (note[0] === meilleureNote[0] && note[1] > meilleureNote[1])) {
              meilleur = candidat;
              meilleureNote = note;
            }
          }
          return meilleur;
        }
      }
      if (lemme) return lemme;
      if (!minuscules.includes("-")) {
        // La table ne contient que les lemmes que l'outil suit : un autre mot, attesté.
        let propose = this.simplemma.relatif(minuscules);
        if (propose !== null) return propose;
      }
      // Dernier recours : le mot du dictionnaire Hunspell dont cette forme est fléchie.
      let radical = this.radicalHunspell(minuscules);
      if (radical && radical.toLowerCase() !== minuscules) return radical.toLowerCase();
      return minuscules;
    }

    /* Les langues, parmi LANGUES_ETRANGERES, dont un lexique connaît ce mot, chacune
     * avec la fréquence du mot dans cette langue (échelle Zipf). Un objet vide si aucune. */
    languesEtrangeres(mot) {
      let memoire = this._memoire.etrangeres;
      let connues = memoire.get(mot);
      if (connues !== undefined) return connues;
      let minuscules = mot.toLowerCase();
      let langues = {};
      for (let langue of LANGUES_ETRANGERES) {
        // wordfreq n'a pas de latin ; pour les autres langues, il complète simplemma.
        // Il est trompeur pour les mots composés, dont il additionne les parties.
        let frequence = langue === "la" || minuscules.includes("-") ? 0 : this.zipf(minuscules, langue);
        let connu = this._connu(minuscules, langue);
        if (!connu && langue === "la" && V_VOYELLE.test(minuscules)) connu = this._connu(minuscules.replace(/v/g, "u"), "la");
        // Un mot connu du seul lexique reçoit la fréquence minimale : il pèse autant qu'un mot peu courant.
        if (connu || frequence >= FREQUENCE_MINIMALE_ETRANGERE) langues[langue] = Math.max(frequence, FREQUENCE_MINIMALE_ETRANGERE);
      }
      memoire.set(mot, langues);
      return langues;
    }
  }

  return { Lexiques, LANGUES_ETRANGERES, LONGUEUR_MAXIMALE_D_UN_MOT, cle, sansLigatures, sansAccents, singuliers, ecrituresHunspell };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsLexiques;
