#!/usr/bin/env python3
"""Instantiate the static Geist / Geist Mono weights the desktop bundles.

Source: design/fonts/{Geist,GeistMono}-Variable.ttf (SIL OFL 1.1, no Reserved
Font Name; see OFL.txt). Why static files: Qt 6.8 registers an application
*variable* font as a single face on Linux (fontconfig), so `font.weight:
Font.Medium / DemiBold` silently renders Regular. Named static instances make
Qt's normal weight matching work on Linux and Windows alike, so the desktop's
type weights match Android and the web.

    python3 -m pip install fonttools
    python3 desktop/fonts/make_static_fonts.py
"""
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "design" / "fonts"
OUT = Path(__file__).resolve().parent
FAMILIES = {"Geist": "Geist-Variable.ttf", "GeistMono": "GeistMono-Variable.ttf"}
WEIGHTS = {"Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700}


def main() -> None:
    for fam, src in FAMILIES.items():
        for style, wght in WEIGHTS.items():
            font = instancer.instantiateVariableFont(TTFont(SRC / src), {"wght": wght},
                                                     updateFontNames=True)
            dst = OUT / f"{fam}-{style}.ttf"
            font.save(dst)
            print("wrote", dst.relative_to(ROOT))


if __name__ == "__main__":
    main()
