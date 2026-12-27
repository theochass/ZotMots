/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Comment un mot est formé.
 *
 * Un mot rare n'est pas toujours un mot à apprendre. Ce module reconnaît :
 * - le dérivé transparent : un préfixe ou un suffixe régulier sur un mot courant
 *   (« antidémocrate », « pernicieusement »), dont le sens se déduit de la base ;
 * - la flexion d'un mot connu que les lexiques ne listent pas (« digérante ») ;
 * - la graphie expressive et l'onomatopée (« trèèèès », « bzzzzzz ») ;
 * - ce qui ressemble à une formation régulière, pour ne pas prendre une création
 *   de l'auteur (« professeuse ») pour une coquille.
 *
 * Les listes d'affixes sont volontairement courtes : seules y figurent les formations
 * dont le sens est la somme des parties. Les suffixes qui nomment une doctrine, un style
 * ou un objet (-isme, -iste, -erie, -ade, -ure…) n'y sont pas. */
var MotsFormation = (function () {
  const charger = typeof require === "function" && typeof module !== "undefined";
  const Outils = charger ? require("./outils.js") : MotsOutils;
  const Score = charger ? require("./score.js") : MotsScore;
  const { longueur, estMajuscule, caractereA } = Outils;
  const { calculerScore } = Score;

  const ADJ = "ADJ", NOM = "NOM", VER = "VER";
  const parLongueur = (un, autre) => autre.length - un.length;

  // ---- Préfixes ----

  // Préfixes de degré, de position ou d'attitude : collés, devant un adjectif ou un verbe.
  // « archi » n'y est pas : collé, il ouvre surtout des mots savants (« architectonique », « archiprêtre »).
  const PREFIXES_DE_DEGRE = [
    "anti", "co", "extra", "hyper", "infra", "inter", "intra", "macro", "micro", "multi", "méga",
    "néo", "para", "pluri", "post", "proto", "pré", "pseudo", "semi", "super", "supra", "ultra"];
  // Préfixe collé -> [natures admises pour la base, longueur minimale de la base].
  // Un préfixe de deux lettres demande une base plus longue : « incube » n'est pas « in » + « cube ».
  const PREFIXES_COLLES = new Map(PREFIXES_DE_DEGRE.map(prefixe => [prefixe, [[ADJ, VER], prefixe.length <= 2 ? 6 : 5]]));
  // Négation devant un adjectif ; répétition ou inversion devant un verbe (« retable » n'est pas « re » + « table »).
  for (let prefixe of ["in", "im", "il", "ir"]) PREFIXES_COLLES.set(prefixe, [[ADJ], 6]);
  for (let prefixe of ["re", "ré", "dé", "dés"]) PREFIXES_COLLES.set(prefixe, [[VER], 6]);
  const PREFIXES_COLLES_DU_PLUS_LONG = [...PREFIXES_COLLES].sort((un, autre) => parLongueur(un[0], autre[0]));

  // Avec un trait d'union, le préfixe se voit : la base peut être un nom, ou un nom propre.
  const PREFIXES_A_TRAIT_D_UNION = new Set([...PREFIXES_DE_DEGRE,
    "anté", "archi", "auto", "bi", "contre", "demi", "ex", "maxi", "mi", "mini", "mono", "non", "outre", "pan", "poly",
    "pro", "quasi", "sous", "sur", "trans", "tri", "télé", "vice"]);

  // ---- Suffixes des dérivations régulières ----

  // [suffixe, ce qui le remplace pour retrouver la base, nature de la base], du plus long au plus court.
  const DERIVATIONS = [
    // Adverbes en -ment sur un adjectif.
    ["amment", ["ant"], [ADJ]], ["emment", ["ent"], [ADJ]], ["ément", ["é", "e"], [ADJ]], ["ment", [""], [ADJ]],
    // Noms de qualité sur un adjectif.
    ["abilité", ["able"], [ADJ]], ["ibilité", ["ible"], [ADJ]], ["alité", ["el", "al"], [ADJ]],
    ["icité", ["ique"], [ADJ]], ["ité", ["", "e"], [ADJ]],
    // Noms d'action et d'agent, adjectifs de possibilité sur un verbe en -er.
    ["isation", ["iser"], [VER]], ["isation", ["", "e"], [ADJ]], ["ation", ["er"], [VER]],
    ["able", ["er"], [VER]], ["age", ["er"], [VER]],
    ["issement", ["ir"], [VER]], ["ement", ["er"], [VER]],
    ["ateur", ["er"], [VER]], ["atrice", ["er"], [VER]], ["eur", ["er"], [VER]], ["euse", ["er"], [VER]],
    // Verbes en -iser sur un nom ou un adjectif.
    ["iser", ["", "e"], [ADJ, NOM]],
  ].sort((un, autre) => parLongueur(un[0], autre[0]));
  // Participes que Lexique range à part de leur verbe (« ravageant »). Ces terminaisons sont courtes :
  // la règle ne vaut que si Lexique dit le mot adjectif ou verbe (« déchant », nom, n'est pas un participe).
  const PARTICIPES = [["issant", ["ir"], [VER]], ["ant", ["er"], [VER]], ["é", ["er"], [VER]]];

  // ---- Ce qui ressemble à une formation (pour ne pas crier à la coquille) ----

  const PREFIXES_LARGES = [...new Set([...PREFIXES_COLLES.keys(), ...PREFIXES_A_TRAIT_D_UNION,
    "a", "r", "mé", "més", "en", "em", "entre"])].sort(parLongueur);
  const SUFFIXES_LARGES = [
    // Terminaisons de verbe.
    "a", "ai", "ait", "aient", "ant", "ante", "antes", "ants", "e", "ent", "er", "era", "èrent", "é", "ée", "ées", "és",
    // Suffixes de nom et d'adjectif, avec leur féminin et leur pluriel.
    "able", "ables", "ade", "ades", "age", "ages", "aison", "al", "ale", "ance", "ard", "arde", "asse", "at",
    "ation", "ations", "el", "elle", "ence", "erie", "eries", "esque", "esques", "et", "ette", "ettes", "eur", "eurs",
    "euse", "euses", "eux", "ie", "ien", "ienne", "iennes", "iens", "ier", "ière", "if", "in", "ine", "ique", "iques",
    "isation", "ise", "iser", "isme", "ismes", "iste", "istes", "isé", "isée", "isées", "isés", "itude", "ité", "ités",
    "ive", "ment", "oir", "oire", "on", "onne", "ure",
  ].sort(parLongueur);

  // Mot attesté dont le score atteint le seuil : un mot que le lecteur connaît.
  function estCourant(mot, lexiques, seuil) {
    return lexiques.estAtteste(mot) && calculerScore(lexiques.lemmatiser(mot), mot, lexiques) >= seuil;
  }

  // Les écritures possibles du radical une fois le suffixe ôté : « effaç- » pour « effac- », « mange- » pour « mang- ».
  function radicaux(radical) {
    let liste = [radical];
    if (radical.endsWith("ç")) liste.push(radical.slice(0, -1) + "c");
    if (radical.endsWith("ge")) liste.push(radical.slice(0, -1));
    return liste;
  }

  /* Le préfixe ne change pas la nature du mot : « interrègne » est un nom, il ne vient pas du verbe « règne ».
   * Quand Lexique connaît le mot, sa nature doit être celle de la base. Sinon, la base doit être
   * un adjectif, ou une forme qui ne peut être qu'un verbe. */
  function memeNature(mot, base, natures, lexiques) {
    let deLaBase = lexiques.natures(base);
    let duMot = lexiques.natures(mot);
    if (duMot.length) return duMot.some(nature => deLaBase.includes(nature) && natures.includes(nature));
    return (natures.includes(ADJ) && deLaBase.includes(ADJ))
      || (natures.includes(VER) && deLaBase.includes(VER) && !deLaBase.includes(NOM));
  }

  function baseParPrefixeColle(mot, lexiques, seuil) {
    for (let [prefixe, [natures, minimum]] of PREFIXES_COLLES_DU_PLUS_LONG) {
      if (!mot.startsWith(prefixe)) continue;
      let base = mot.slice(prefixe.length);
      if (longueur(base) >= minimum && memeNature(mot, base, natures, lexiques) && estCourant(base, lexiques, seuil)) return base;
    }
    return null;
  }

  /* « ultra-droite », « anti-Trump », « anti-anti-bien » : préfixe, trait d'union, puis un mot courant,
   * un nom propre ou une autre formation de ce genre. « ecrit » est le mot avec les majuscules du livre. */
  function baseParTraitDUnion(mot, ecrit, lexiques, seuil) {
    let tiret = mot.indexOf("-");
    if (tiret < 0) return null;
    let prefixe = mot.slice(0, tiret), reste = mot.slice(tiret + 1);
    if (!PREFIXES_A_TRAIT_D_UNION.has(prefixe) || !reste) return null;
    ecrit = ecrit.replace(/’/g, "'");
    let resteEcrit = reste;
    if (ecrit.toLowerCase() === mot) {
      let premier = ecrit.indexOf("-");
      resteEcrit = premier < 0 ? "" : ecrit.slice(premier + 1);
    }
    let dernierePartie = resteEcrit.slice(resteEcrit.lastIndexOf("-") + 1);
    if (estMajuscule(caractereA(resteEcrit, 0)) || estMajuscule(caractereA(dernierePartie, 0))) return resteEcrit;
    if (estCourant(reste, lexiques, seuil)) return reste;
    if (baseParTraitDUnion(reste, resteEcrit, lexiques, seuil) || baseParPrefixeColle(reste, lexiques, seuil)) return reste;
    return null;
  }

  function baseParSuffixe(mot, lexiques, seuil) {
    let regles = DERIVATIONS;
    let duMot = lexiques.natures(mot);
    if (duMot.includes(ADJ) || duMot.includes(VER)) regles = [...regles, ...PARTICIPES];
    for (let [suffixe, remplacements, natures] of regles) {
      if (!mot.endsWith(suffixe)) continue;
      for (let radical of radicaux(mot.slice(0, -suffixe.length))) {
        for (let remplacement of remplacements) {
          let base = radical + remplacement;
          if (longueur(base) >= 4 && base !== mot && lexiques.natures(base).some(nature => natures.includes(nature))
              && estCourant(base, lexiques, seuil)) {
            return base;
          }
        }
      }
    }
    return null;
  }

  /* Le mot courant dont ce mot est un dérivé transparent, ou null.
   *
   * Un mot du dictionnaire est écarté s'il porte un préfixe ou un suffixe régulier.
   * Une création de l'auteur (« atteste » faux) ne l'est que pour un préfixe : forgée
   * par suffixe, elle reste dans la liste, c'est un trait de style. */
  function baseTransparente(mot, lexiques, seuil, atteste, ecrit) {
    mot = mot.toLowerCase().replace(/’/g, "'");
    let base = baseParTraitDUnion(mot, ecrit || mot, lexiques, seuil);
    if (base || mot.includes("-")) return base;
    base = baseParPrefixeColle(mot, lexiques, seuil);
    if (base === null && atteste) base = baseParSuffixe(mot, lexiques, seuil);
    return base;
  }

  // ---- Flexions d'un mot connu ----

  // Le mot attesté dont ce mot inconnu est le féminin, le pluriel ou un participe, ou null.
  function motConnuFlechi(mot, lexiques) {
    for (let terminaison of ["es", "s", "x", "e"]) {
      let base = mot.slice(0, -terminaison.length);
      if (mot.endsWith(terminaison) && longueur(base) >= 4 && lexiques.estAtteste(base)) return base;
    }
    for (let terminaison of ["ées", "és", "ée", "é"]) {
      let radical = mot.slice(0, -terminaison.length);
      if (mot.endsWith(terminaison) && longueur(radical) >= 3 && lexiques.estAtteste(radical + "er")) return radical + "er";
    }
    // Pluriel en -aux d'un mot en -al ou en -ail.
    if (mot.endsWith("aux") && longueur(mot) >= 6) {
      for (let terminaison of ["al", "ail"]) {
        if (lexiques.estAtteste(mot.slice(0, -3) + terminaison)) return mot.slice(0, -3) + terminaison;
      }
    }
    // Singulier d'un mot que les lexiques ne donnent qu'au pluriel (« rillette »).
    for (let marque of ["s", "x"]) {
      if (longueur(mot) >= 5 && lexiques.estAtteste(mot + marque)) return mot + marque;
    }
    return null;
  }

  /* « entr’ouvrir », « contre-coup », « grand’mère » : le mot d'aujourd'hui, quand cette graphie
   * à trait d'union ou à apostrophe en est une forme ancienne ; sinon null.
   *
   * Le mot d'aujourd'hui s'écrit soudé (« entrouvrir », « contrecoup ») ou avec un trait d'union
   * à la place de l'apostrophe (« grand-mère »). Il doit être attesté, et plus courant que la
   * graphie du livre si elle est attestée elle aussi. */
  function graphieSoudee(mot, lexiques) {
    let score = forme => calculerScore(lexiques.lemmatiser(forme), forme, lexiques);
    let candidats = [mot.replace(/[-’']/g, "")];
    if (mot.includes("’") || mot.includes("'")) candidats.push(mot.replace(/[’']/g, "-"));
    for (let candidat of candidats) {
      if (candidat === mot || longueur(candidat) < 5 || !lexiques.estAtteste(candidat)) continue;
      if (!lexiques.estAtteste(mot) || score(candidat) > score(mot)) return candidat;
    }
    return null;
  }

  // Terminaisons des verbes en -er, de la plus longue à la plus courte.
  const TERMINAISONS_VERBALES = [
    "eraient", "assions", "assiez", "erions", "assent", "erais", "erait", "eront", "erons", "eriez", "aient", "èrent",
    "erai", "eras", "erez", "âmes", "âtes", "asse", "ions", "era", "iez", "ais", "ait", "ant", "ons", "ent", "ées",
    "ée", "és", "er", "ez", "es", "as", "ai", "ât", "é", "e", "a"];
  // Une terminaison d'au moins trois lettres, ou l'infinitif, ne laisse guère de doute sur le verbe.
  const TERMINAISON_NETTE = 3;

  // [infinitif en -er, terminaison nette ?] pour un mot qui a l'allure d'une forme conjuguée ; sinon [null, false].
  function infinitifSuppose(mot) {
    if (mot.includes("-")) return [null, false];
    for (let terminaison of TERMINAISONS_VERBALES) {
      let radical = mot.slice(0, -terminaison.length);
      if (mot.endsWith(terminaison) && longueur(radical) >= 4) {
        return [radical + "er", terminaison.length >= TERMINAISON_NETTE || terminaison === "er"];
      }
    }
    return [null, false];
  }

  // ---- Graphies expressives ----

  const LETTRE_REPETEE = /(.)\1{2,}/gu;
  const SYLLABE_REPETEE = /^(.{2,5})\1{2,}$/u;

  /* « trèèèès », « bzzzzzz », « boumboumboum » : rend le mot ordinaire (« très »), une chaîne
   * vide pour une onomatopée, ou null si le mot n'a rien d'une graphie expressive. */
  function graphieExpressive(mot, lexiques) {
    if (mot.includes("-")) return null;
    if (SYLLABE_REPETEE.test(mot)) return "";
    let repetitions = [...mot.matchAll(LETTRE_REPETEE)];
    if (!repetitions.length) return null;
    // Chaque lettre répétée redevient simple ou double : « rrrrrussse » se lit « russe », non « ruse ».
    let nombre = Math.min(repetitions.length, 4);
    let meilleur = null, meilleureFrequence = -1;
    for (let choix = 0; choix < (1 << nombre); choix++) {
      let ordinaire = "", fin = 0;
      for (let rang = 0; rang < nombre; rang++) {
        let repetition = repetitions[rang];
        let lettres = ((choix >> (nombre - 1 - rang)) & 1) + 1;
        ordinaire += mot.slice(fin, repetition.index) + repetition[1].repeat(lettres);
        fin = repetition.index + repetition[0].length;
      }
      ordinaire += mot.slice(fin);
      if (!lexiques.estAtteste(ordinaire)) continue;
      let frequence = lexiques.frequenceDeLaForme(ordinaire);
      if (frequence > meilleureFrequence || (frequence === meilleureFrequence && ordinaire > meilleur)) {
        meilleur = ordinaire;
        meilleureFrequence = frequence;
      }
    }
    if (meilleur !== null) return meilleur;
    // Sans voyelle, ou presque rien une fois les répétitions ôtées : un bruit.
    let reduit = mot.replace(LETTRE_REPETEE, "$1");
    if (longueur(reduit) <= 3 || !/[aeiouyàâäéèêëîïôöùûü]/.test(reduit)) return "";
    return null;
  }

  // ---- Création régulière ou coquille ? ----

  // Les mots dont ce radical peut venir : « gouvern- » de « gouverner », « jésuit- » de « jésuite ».
  function basesPossibles(radical) {
    let liste = radicaux(radical);
    // Consonne doublée devant le suffixe (« imbécill- » pour « imbécile »), mais pas triplée : c'est une coquille.
    let lettres = [...radical];
    let derniere = lettres[lettres.length - 1];
    if (lettres.length >= 3 && derniere === lettres[lettres.length - 2] && derniere !== lettres[lettres.length - 3]
        && !"aeiouy".includes(derniere)) {
      liste.push(radical.slice(0, -1));
    }
    return liste.flatMap(base => [base, base + "e", base + "er", base + "ir", base + "re"]);
  }

  /* Ce mot inconnu se lit-il comme un mot connu muni d'un préfixe ou d'un suffixe,
   * ou comme deux mots courants soudés ? Ce n'est alors pas une coquille. */
  function ressembleAUneFormation(mot, lexiques, seuil) {
    for (let prefixe of PREFIXES_LARGES) {
      let base = mot.slice(prefixe.length);
      if (mot.startsWith(prefixe) && longueur(base) >= 4 && lexiques.estAtteste(base)) return true;
    }
    for (let suffixe of SUFFIXES_LARGES) {
      let radical = mot.slice(0, -suffixe.length);
      if (mot.endsWith(suffixe) && longueur(radical) >= 4 && basesPossibles(radical).some(base => lexiques.estAtteste(base))) {
        return true;
      }
    }
    for (let coupe = 3; coupe < mot.length - 2; coupe++) {
      if (estCourant(mot.slice(0, coupe), lexiques, seuil) && estCourant(mot.slice(coupe), lexiques, seuil)) return true;
    }
    return false;
  }

  return {
    PREFIXES_A_TRAIT_D_UNION, baseTransparente, motConnuFlechi, graphieSoudee, infinitifSuppose, graphieExpressive,
    ressembleAUneFormation,
  };
})();

if (typeof module !== "undefined") module.exports = MotsFormation;
