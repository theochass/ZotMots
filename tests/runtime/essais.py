# SPDX-License-Identifier: AGPL-3.0-or-later
"""Les livres d'essai des contrôles : un ePub et deux PDF, inventés et fabriqués ici.

Leur texte est écrit pour l'occasion : il réunit, sur quelques pages, ce que l'extension doit
savoir traiter (mots rares, coquille, citation latine, nom propre, page de crédits, repère de
page au milieu d'un paragraphe, mot coupé en fin de ligne, en-tête et numéro de page).
Seule la bibliothèque standard de Python sert ici.
"""
# tests/runtime/run.py appelle « fabriquer » avant de lancer Zotero ; les contrôles de checks/
# comptent sur ce texte, mot pour mot : le changer, c'est changer leurs résultats attendus.
import os
import zipfile

# Le titre du livre inventé.
TITRE = "Le Cabinet des mots"

# Les chapitres de l'ePub : nom du fichier, titre, paragraphes. Les ancres « page_7 » et suivantes
# sont les repères de page ; certaines tombent au milieu d'un paragraphe.
CHAPITRES = [
    ("chapitre1.xhtml", "I. LE CABINET", [
        '<a id="page_7"></a>Le vieil archiviste recevait ses visiteurs avec une cautèle de chanoine. Il parlait bas, '
        "pesait chaque phrase, et laissait toujours la porte entrouverte derrière lui. On le disait savant ; il était "
        'surtout patient. <a id="page_8"></a>Dans la pénombre du cabinet, les reliures avaient une nitescence de vieux '
        "cuivre, et le cœur du visiteur se serrait devant tant d’œuvres oubliées.",
        "« Tout cela n’est qu’amphigouri », répétait-il en riant, quand on lui demandait le sens d’un grimoire. Madame "
        "Vasselin, sa voisine, l’écoutait lontemps sans rien dire. Elle aimait surtout qu’il cite les Anciens : "
        '<span class="ital">sic transit gloria mundi</span>, disait-il alors, et il refermait le volume.',
    ]),
    ("chapitre2.xhtml", "II. LES SYCOPHANTES", [
        '<a id="page_9"></a>Il se méfiait des sycophantes, qui venaient lui vendre de fausses chartes. Un sycophante, '
        "expliquait-il, se reconnaît à sa hâte. Lui préférait la prosopopée : il faisait parler les morts, les villes, "
        "les fleuves, et les enfants du quartier l’écoutaient bouche bée.",
        '<a id="page_10"></a>Un soir, il inventa pour eux le verbe « grimoirer », et toute la rue grimoira avec lui '
        "jusqu’à la nuit. Personne ne sut jamais ce que le mot voulait dire ; l’aphérèse et l’apocope n’y étaient "
        "pour rien.",
    ]),
]

# Une page de crédits : l'extension doit la laisser de côté.
CREDITS = ("© 2026, Éditions d’essai. Achevé d’imprimer sur les presses d’un imprimeur imaginaire. "
           "Toute reproduction par un procédé reprographique est interdite.")

# Les gabarits des fichiers de l'ePub : une page, la description du livre (OPF), sa table (NCX) et
# le fichier qui dit où est la description. Dans le manifeste, les identifiants des chapitres
# sont à rebours de l'ordre alphabétique : l'ordre de lecture ne peut venir que du spine.
PAGE = """<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="fr">
<head><title>%(titre)s</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
%(corps)s
</body>
</html>
"""

OPF = """<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>%(titre)s</dc:title>
    <dc:creator>Autrice d’essai</dc:creator>
    <dc:language>fr</dc:language>
    <dc:identifier id="id">urn:uuid:00000000-0000-4000-8000-000000000001</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="couverture" href="couverture.xhtml" media-type="application/xhtml+xml"/>
    <item id="titre" href="titre.xhtml" media-type="application/xhtml+xml"/>
    <item id="zz-chapitre1" href="chapitre1.xhtml" media-type="application/xhtml+xml"/>
    <item id="aa-chapitre2" href="chapitre2.xhtml" media-type="application/xhtml+xml"/>
    <item id="credits" href="credits.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="couverture"/>
    <itemref idref="titre"/>
    <itemref idref="zz-chapitre1"/>
    <itemref idref="aa-chapitre2"/>
    <itemref idref="credits"/>
  </spine>
  <guide>
    <reference type="cover" title="Couverture" href="couverture.xhtml"/>
    <reference type="title-page" title="Titre" href="titre.xhtml"/>
    <reference type="copyright-page" title="Crédits" href="credits.xhtml"/>
  </guide>
</package>
"""

NCX = """<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:00000000-0000-4000-8000-000000000001"/></head>
  <docTitle><text>%(titre)s</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1"><navLabel><text>I. Le cabinet</text></navLabel><content src="chapitre1.xhtml"/></navPoint>
    <navPoint id="n2" playOrder="2"><navLabel><text>II. Les sycophantes</text></navLabel><content src="chapitre2.xhtml"/></navPoint>
  </navMap>
</ncx>
"""

CONTENEUR = """<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/contenu.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
"""


def fabriquer_epub(chemin):
    """Un petit ePub : couverture, page de titre, deux chapitres avec repères de page, page de crédits."""
    # Ajoute un fichier à l'archive, à date fixe ; « mimetype » doit y être stocké sans compression.
    def ecrire(archive, nom, texte, compression=zipfile.ZIP_DEFLATED):
        entree = zipfile.ZipInfo(nom, (2026, 12, 27, 0, 0, 0))
        entree.compress_type = compression
        archive.writestr(entree, texte.encode("utf-8"))

    with zipfile.ZipFile(chemin, "w") as archive:
        ecrire(archive, "mimetype", "application/epub+zip", zipfile.ZIP_STORED)
        ecrire(archive, "META-INF/container.xml", CONTENEUR)
        ecrire(archive, "OEBPS/contenu.opf", OPF % {"titre": TITRE})
        ecrire(archive, "OEBPS/toc.ncx", NCX % {"titre": TITRE})
        ecrire(archive, "OEBPS/style.css", "p { text-indent: 1em; }\n.ital { font-style: italic; }\n")
        ecrire(archive, "OEBPS/couverture.xhtml", PAGE % {"titre": TITRE, "corps": "<h1>%s</h1>" % TITRE})
        ecrire(archive, "OEBPS/titre.xhtml", PAGE % {"titre": TITRE, "corps": "<h1>%s</h1>\n<p>Autrice d’essai</p>" % TITRE})
        for nom, titre, paragraphes in CHAPITRES:
            corps = "<h1>%s</h1>\n" % titre + "\n".join("<p>%s</p>" % paragraphe for paragraphe in paragraphes)
            ecrire(archive, "OEBPS/" + nom, PAGE % {"titre": titre, "corps": corps})
        ecrire(archive, "OEBPS/credits.xhtml", PAGE % {"titre": "Crédits", "corps": "<p>%s</p>" % CREDITS})


# Les pages du PDF, ligne par ligne. Une ligne vide sépare deux paragraphes.
PAGES_DU_PDF = [
    [
        "Le vieil archiviste recevait ses visiteurs avec une cautèle de chanoine.",
        "Il parlait bas, pesait chaque phrase, et laissait toujours la porte en-",
        "trouverte derrière lui. On le disait savant ; il était surtout patient,",
        "et son cœur ne battait que pour les œuvres oubliées.",
        "",
        "Que cherchez-vous ? demanda-t-",
        "elle un matin, en posant sa lampe sur le pupitre. Il ne répondit pas",
        "tout de suite : il rangeait un in-",
        "folio, et rien ne pressait.",
    ],
    [
        "Dans la pénombre du cabinet, les reliures avaient une nitescence de",
        "vieux cuivre. Madame Vasselin, sa voisine, l’écoutait lontemps sans",
        "rien dire. Tout cela n’est qu’amphigouri, répétait-il en riant, quand",
        "on lui demandait le sens d’un grimoire, et la soirée se poursuivait",
    ],
    [
        "jusqu’à ce que la lampe s’éteigne.",
        "",
        "Il se méfiait des sycophantes, qui venaient lui vendre de fausses",
        "chartes. Lui préférait la prosopopée : il faisait parler les morts, les",
        "villes et les fleuves.",
    ],
]
# Le titre courant, répété en haut de chaque page : l'extension doit le retirer.
ENTETE_DU_PDF = "Le Cabinet des mots"


def _chaine(texte):
    """Une chaîne de PDF, dans le codage WinAnsi."""
    octets = texte.encode("cp1252")
    return b"(" + octets.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)") + b")"


def _assembler(objets):
    """Les octets d'un PDF fait des objets donnés ; le premier est le catalogue."""
    sortie = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    positions = []
    for rang, objet in enumerate(objets, start=1):
        positions.append(len(sortie))
        sortie += b"%d 0 obj\n" % rang + objet + b"\nendobj\n"
    table = len(sortie)
    sortie += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objets) + 1)
    for position in positions:
        sortie += b"%010d 00000 n \n" % position
    sortie += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objets) + 1, table)
    return bytes(sortie)


def fabriquer_pdf(chemin, pages=PAGES_DU_PDF, entete=ENTETE_DU_PDF):
    """Un PDF à une colonne : en-tête répété, texte, numéro de page en bas."""
    # Objets : 1 catalogue, 2 arbre des pages, 3 police, puis pour chaque page sa description et son contenu.
    objets = [b"<< /Type /Catalog /Pages 2 0 R >>", None,
              b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    numeros = []
    for rang, lignes in enumerate(pages, start=1):
        contenu = bytearray()

        # Écrit une ligne de texte à cet endroit de la page, dans ce corps.
        def ecrire(texte, x, y, taille):
            contenu.extend(b"BT /F1 %d Tf %d %d Td " % (taille, x, y) + _chaine(texte) + b" Tj ET\n")

        # L'en-tête, puis les lignes : la première d'un paragraphe est en retrait, et une ligne vide
        # laisse un blanc. Le numéro de page vient en bas.
        if entete:
            ecrire(entete, 240, 800, 9)
        y = 740
        debut = True
        for ligne in lignes:
            if not ligne:
                y -= 10
                debut = True
                continue
            ecrire(ligne, 90 if debut else 72, y, 12)
            debut = False
            y -= 16
        if entete:
            ecrire("– %d –" % rang, 285, 40, 9)
        numeros.append(len(objets) + 1)
        objets.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>"
                      % (len(objets) + 2))
        objets.append(b"<< /Length %d >>\nstream\n" % len(contenu) + bytes(contenu) + b"endstream")
    objets[1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % numero for numero in numeros), len(numeros))
    with open(chemin, "wb") as fichier:
        fichier.write(_assembler(objets))


def fabriquer(dossier):
    """Écrit les livres d'essai dans le dossier ; rend leurs chemins par nom."""
    chemins = {
        "epub": os.path.join(dossier, "cabinet-des-mots.epub"),
        "pdf": os.path.join(dossier, "cabinet-des-mots.pdf"),
        # Un PDF sans texte, comme l'est un livre numérisé : rien à lire.
        "pdf_vide": os.path.join(dossier, "pages-blanches.pdf"),
        # Le même texte entre deux pages blanches : Zotero ne rend pas les pages vides du début ni de la fin.
        "pdf_decale": os.path.join(dossier, "cabinet-decale.pdf"),
        # Un fichier qui porte le nom d'un ePub sans en être un.
        "faux_epub": os.path.join(dossier, "faux.epub"),
    }
    fabriquer_epub(chemins["epub"])
    fabriquer_pdf(chemins["pdf"])
    fabriquer_pdf(chemins["pdf_vide"], pages=[[], [], []], entete="")
    fabriquer_pdf(chemins["pdf_decale"], pages=[[], PAGES_DU_PDF[0], [], PAGES_DU_PDF[2], []], entete="")
    with open(chemins["faux_epub"], "wb") as fichier:
        fichier.write(b"Ceci n'est pas un ePub.\n")
    return chemins


if __name__ == "__main__":
    import sys

    cible = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(cible, exist_ok=True)
    for nom, chemin in fabriquer(cible).items():
        print(nom, chemin)
