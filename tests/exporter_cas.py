#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Écrit, pour des textes fabriqués, ce que Python en lit : tests/cas/*.json.

Ces fichiers ne contiennent le texte d'aucun livre ; ils sont suivis par Git et servent
de référence aux tests du lecteur HTML de l'extension.

    python3 tests/exporter_cas.py
"""
import json
from html.parser import HTMLParser
from pathlib import Path

CAS = Path(__file__).resolve().parent / "cas"

HTML = [
    "<p>Bonjour</p>",
    "<p class='a b' id=\"x\">Un <i>mot</i> &eacute;t&#233; &#xE9; &amp; &nbsp;fin</p>",
    "<p>a < b et c > d</p><p>1<2</p>",
    "<p>&notit; &amp &ampx; &#150; &#0; &#x110000; &#55357; &unknown; &lt;b&gt; &#12 &#xg;</p>",
    "<a href='a.xhtml?x=1&amp;y=2&z=3&copy=4&copy;'>lien</a>",
    "<br/><br /><BR><hr/><img src=x alt='y'/>",
    "<p>avant<!-- commentaire -->après<!---->x<!--->y<!-- a --!>z</p>",
    "<?xml version='1.0'?><!DOCTYPE html><html><head><title>Titre &amp; <b>pas gras</b></title></head><body>x</body></html>",
    "<style>p > i { color: red } /* </p> */</style><p>t</p>",
    "<script>if (a < b && c) { x = '</p>'; }</script><p>u</p>",
    "<script src='x.js'/><p>v</p>",
    "<p>x<![CDATA[ caché <b> ]]>y</p>",
    "<p>non fermé <i>italique",
    "<p>fin tronquée <a href='x",
    "<p>fin tronquée </",
    "<p>fin tronquée <",
    "<p>fin &eacute",
    "<p>fin &amp",
    "<p attr sans=valeur vide='' x = 'y' z= w>attributs</p>",
    "<p\nclass='a'\n\tid='b'\n>lignes</p>",
    "<p class=\"a\"id=\"b\">collés</p>",
    "<p class='a' class='b'>double</p>",
    "<p a='1'b='2' c=\"3\"\"d>bizarre</p>",
    "<p/>vide<span/>vide</p>",
    "</>x</ 12>y</p >z</P>",
    "<P CLASS='Maj'>MAJ</P><DiV>d</dIv>",
    "<p>é<i>t</i>é — « guillemets » ’apostrophe’ \u00a0insécable\u202ffine</p>",
    "<textarea>brut &amp; <b>pas balise</b></textarea><p>w</p>",
    "<p title='a &lt; b &amp; c &eacute; &eacute=d &eacutex &#233;'>attribut</p>",
    "<svg><text>dessin</text></svg><math><mi>x</mi></math><ruby>漢<rt>kan</rt></ruby>",
    "<p>Appel<sup>1</sup> et <sup><a href='#n1'>(2)</a></sup> puis x<sup>e</sup></p>",
    "<p>a<b>c</p></b>d",
    "<p>tab\tet\nsaut\r\nde\fligne   espaces</p>",
    "<!-- jamais fermé <p>x</p>",
    "<![CDATA[ jamais fermé <p>x</p>",
    "<!doctype html jamais fermé",
    "<? pi jamais fermée",
    "<p>ok</p><plaintext>tout <b>le reste</b> &amp; </plaintext><p>x</p>",
    "<iframe><p>dedans</p></iframe><noembed>&amp;</noembed><xmp><i></xmp>",
    "<a/b='c'>slash</a><p / >espace</p><p/ >x</p>",
    "<p>texte &#x1F600; émoticône &#128512;</p>",
    "<title>a</title ><p>b</p>",
    "<style>jamais fermé <p>x</p>",
    "<p>'<'</p><p>x<=y</p><p><3</p>",
]


class Lecteur(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.evenements = []

    def handle_starttag(self, balise, attributs):
        self.evenements.append(["debut", balise, [list(paire) for paire in dict(attributs).items()]])

    def handle_endtag(self, balise):
        self.evenements.append(["fin", balise])

    def handle_data(self, donnees):
        self.evenements.append(["texte", donnees])


def lire(source):
    lecteur = Lecteur()
    lecteur.feed(source)
    lecteur.close()
    return lecteur.evenements


if __name__ == "__main__":
    CAS.mkdir(exist_ok=True)
    cas = [{"source": source, "evenements": lire(source)} for source in HTML]
    (CAS / "html.json").write_text(json.dumps(cas, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(cas)} cas HTML écrits dans {CAS / 'html.json'}")
