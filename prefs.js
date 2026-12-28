/* Les préférences de l'extension et leur valeur par défaut. Zotero lit ce fichier lui-même, au
 * démarrage de l'extension ; zotmots.js relit la valeur à chaque extraction (fonction seuil). */

/* Seuil de rareté, sur l'échelle Zipf (0 = jamais vu, 7 = très courant) : un mot est retenu
 * si son score est en dessous. Se change dans Réglages > Avancé > Éditeur de configuration.
 * La valeur est un texte : une préférence numérique ne peut être qu'un nombre entier. */
pref("extensions.zotmots.seuil", "2.5");
