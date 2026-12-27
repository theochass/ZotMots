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
 * - Composé absent des dictionnaires : zipf_livres seul, donc 0. C'est une création. */
var MotsScore = (function () {
  const SEUIL_PAR_DEFAUT = 2.5;

  function estCompose(mot) {
    return mot.includes("-");
  }

  function calculerScore(lemme, forme, lexiques) {
    let zipfLivres = lexiques.zipfLivres(lemme);
    if (estCompose(lemme) || estCompose(forme)) {
      if (lexiques.dansLexique(lemme) || lexiques.dansLexique(forme)) return Math.max(zipfLivres, lexiques.zipfFilms(lemme));
      if (lexiques.estAtteste(lemme) || lexiques.estAtteste(forme)) return lexiques.zipfRecent(lemme, forme);
      return zipfLivres;
    }
    return Math.max(zipfLivres, lexiques.zipfRecent(lemme, forme));
  }

  return { SEUIL_PAR_DEFAUT, estCompose, calculerScore };
})();

if (typeof module !== "undefined") module.exports = MotsScore;
