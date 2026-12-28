zotmots-menu-extraire =
    .label = Extraire les mots rares

zotmots-titre = ZotMots
zotmots-lecture = { $titre } : lecture du fichier…
zotmots-preparation = { $titre } : chargement des lexiques…
zotmots-analyse = { $titre } : recherche des mots rares…
zotmots-ecriture = { $titre } : écriture de la note…
zotmots-fini =
    { $titre } : { $mots ->
        [one] { $mots } mot retenu
       *[other] { $mots } mots retenus
    }, { $notes ->
        [one] note créée
       *[other] { $notes } notes créées
    }
zotmots-fini-avec-avertissements = Des remarques sur le fichier figurent en tête de la note.

zotmots-erreur = { $titre } : { $message }
zotmots-erreur-fichier-absent = le fichier n'est pas sur cet ordinateur.
zotmots-erreur-fichier-trop-gros = le fichier est trop volumineux pour être analysé (plus de { $taille } Mo).
zotmots-erreur-lecture-seule = cette bibliothèque ne peut pas être modifiée.
zotmots-erreur-pdf = le texte de ce PDF n'a pas pu être lu.
zotmots-erreur-imprevue = l'analyse a échoué. Le détail est dans Aide > Rapporter les erreurs.
