/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Score de rareté, sur l'échelle Zipf (0 = jamais vu, 7 = très courant).
 *
 *     zipf_livres = log10(fréquence du lemme dans les livres) + 3     (0 si absent)
 *     zipf_recent = max(wordfreq(lemme), wordfreq(forme))
 *     score       = max(zipf_livres, zipf_recent)
 *
 * Le maximum des deux est indispensable : le corpus de livres de Lexique ignore des mots
 * récents très courants, qui passeraient sinon pour rarissimes.
 *
 * Pour un mot composé, wordfreq est trompeur : il additionne les parties du mot.
 * - Composé connu de Lexique : score = max(zipf_livres, zipf_films).
 * - Composé d'un dictionnaire mais absent de Lexique (« après-midi ») : à défaut de mieux, wordfreq.
 * - Composé absent des dictionnaires : zipf_livres seul, donc 0. C'est une création.
 *
 * Les fréquences viennent de lexiques.js ; le score sert à l'analyse (analyse.js), et à dire
 * si un mot est « courant » dans classement.js et formation.js. */
var MotsScore = (function () {
  // Un mot est retenu si son score est strictement inférieur au seuil. À 2,5, un mot est vu
  // environ trois fois par dix millions de mots.
  const SEUIL_PAR_DEFAUT = 2.5;

  // Un mot composé, ici : un mot écrit avec un trait d'union.
  function estCompose(mot) {
    return mot.includes("-");
  }

  /* Le score d'une forme et de son lemme, d'après les règles données en tête du fichier.
   * « lexiques » : un objet Lexiques (lexiques.js). Rend un nombre entre 0 et 7 environ. */
  function calculerScore(lemme, forme, lexiques) {
    let zipfLivres = lexiques.zipfLivres(lemme);
    if (estCompose(lemme) || estCompose(forme)) {
      // Composé connu de Lexique : ses deux corpus, livres et films, sans wordfreq.
      if (lexiques.dansLexique(lemme) || lexiques.dansLexique(forme)) return Math.max(zipfLivres, lexiques.zipfFilms(lemme));
      // Composé d'un dictionnaire, absent de Lexique : wordfreq, faute de mieux.
      if (lexiques.estAtteste(lemme) || lexiques.estAtteste(forme)) return lexiques.zipfRecent(lemme, forme);
      // Composé inconnu des dictionnaires : la seule fréquence des livres, qui est alors nulle.
      return zipfLivres;
    }
    return Math.max(zipfLivres, lexiques.zipfRecent(lemme, forme));
  }

  return { SEUIL_PAR_DEFAUT, estCompose, calculerScore };
})();

// Sous Node (les tests), le fichier se charge avec require ; dans le fil de travail, la globale suffit.
if (typeof module !== "undefined") module.exports = MotsScore;
