"""Rebuild the Delusional typeface as a webfont from the specimen sheet.

The original was only ever exported as an image (brand/typeface-specimen.jpg).
This traces every cell of that sheet into outlines and writes
public/fonts/delusional.woff2 (+ .otf). If the real font file turns up,
drop it in public/fonts/ under the same name and delete this script.

    pip install fonttools opencv-python-headless potracer brotli pillow numpy
    python3 tools/build_font.py
"""
import os, sys
import numpy as np, cv2, potrace
from PIL import Image
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'brand', 'typeface-specimen.jpg')
OUT = os.path.join(HERE, '..', 'public', 'fonts')

ROWS = ["abcdefghijklm", "nopqrstuvwxyz", "ABCDEFGHIJKLM", "NOPQRSTUVWXYZ",
        "0123456789.,:", ";!?-'\"/()+%"]
BASE_REF = ["abcde", "norsu", "ABCDE", "NOPRS", "02356", "!?"]
X0, XP, Y0, YP, CW, CH = 41.0, 108.92, 399.0, 139.6, 105, 133
UP = 8            # upscale factor before tracing
CAP = 700.0       # cap height in font units
BEARING = 38

g = np.asarray(Image.open(SRC).convert('L')).astype(np.uint8)

def cell(r, c):
    x = int(round(X0 + XP * c)) + 4; y = int(round(Y0 + YP * r)) + 4
    return g[y:y + CH - 7, x:x + CW - 7], x, y

def ink(a):
    return a < 110   # ink ~20, pink dot ~157, borders ~225

# baseline offset (px from cell top), measured per row then averaged
offs, caps = [], []
for r, row in enumerate(ROWS):
    bs = []
    for c, ch in enumerate(row):
        a, _, _ = cell(r, c); m = ink(a)
        ys = np.where(m.any(1))[0]
        if ch in BASE_REF[r]: bs.append(ys.max() + 1)
        if r == 2 and ch in "BDEFHL": caps.append(ys.max() + 1 - ys.min())
    offs.append(float(np.median(bs)))
print('baseline offsets per row', offs, file=sys.stderr)
cap_px = float(np.median(caps))
S = CAP / cap_px / UP    # font units per upscaled pixel

glyphs, widths, cmap = {}, {}, {}
names = {'.': 'period', ',': 'comma', ':': 'colon', ';': 'semicolon', '!': 'exclam', '?': 'question',
         '-': 'hyphen', "'": 'quotesingle', '"': 'quotedbl', '/': 'slash', '(': 'parenleft',
         ')': 'parenright', '+': 'plus', '%': 'percent'}
digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

def gname(ch):
    if ch.isdigit(): return digits[int(ch)]
    return names.get(ch, ch)

for r, row in enumerate(ROWS):
    base = offs[r]
    for c, ch in enumerate(row):
        a, _, _ = cell(r, c)
        a = np.where(a < 110 + 60, a, 255).astype(np.uint8)  # drop borders / pink dot
        m0 = ink(a); xs = np.where(m0.any(0))[0]
        big = cv2.resize(a, None, fx=UP, fy=UP, interpolation=cv2.INTER_CUBIC)
        big = cv2.GaussianBlur(big, (0, 0), UP * 0.35)
        bm = big < 132
        path = potrace.Bitmap(~bm).trace(turdsize=UP * UP, alphamax=1.0, opttolerance=0.4)
        xmin = xs.min() * UP
        pen = T2CharStringPen(0, None)
        tx = lambda p: (round((p.x - xmin) * S + BEARING), round((base * UP - p.y) * S))
        for curve in path:
            pen.moveTo(tx(curve.start_point))
            for seg in curve.segments:
                if seg.is_corner:
                    pen.lineTo(tx(seg.c)); pen.lineTo(tx(seg.end_point))
                else:
                    pen.curveTo(tx(seg.c1), tx(seg.c2), tx(seg.end_point))
            pen.closePath()
        w = round((xs.max() + 1 - xs.min()) * UP * S + 2 * BEARING)
        n = gname(ch)
        pen._width = w
        glyphs[n] = pen.getCharString(); widths[n] = w; cmap[ord(ch)] = n

def empty(w):
    p = T2CharStringPen(w, None); return p.getCharString()

glyphs['.notdef'] = empty(400); widths['.notdef'] = 400
glyphs['space'] = empty(250); widths['space'] = 250
cmap[0x20] = 'space'; cmap[0xA0] = 'space'
cmap[0x2019] = cmap[0x2018] = 'quotesingle'; cmap[0x201C] = cmap[0x201D] = 'quotedbl'
cmap[0x2013] = cmap[0x2014] = 'hyphen'

order = ['.notdef', 'space'] + [n for n in glyphs if n not in ('.notdef', 'space')]
fb = FontBuilder(1000, isTTF=False)
fb.setupGlyphOrder(order)
fb.setupCharacterMap(cmap)
fam = 'Delusional'
fb.setupCFF(fam, {'FullName': fam}, glyphs, {})
fb.setupHorizontalMetrics({n: (widths[n], 0) for n in order})
fb.setupHorizontalHeader(ascent=950, descent=-300)
fb.setupNameTable({'familyName': fam, 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=950, sTypoDescender=-300, sTypoLineGap=0, usWinAscent=1000, usWinDescent=320,
            sCapHeight=int(CAP), sxHeight=470)
fb.setupPost()
os.makedirs(OUT, exist_ok=True)
otf = os.path.join(OUT, 'delusional.otf')
fb.save(otf)
f = TTFont(otf); f.flavor = 'woff2'; f.save(os.path.join(OUT, 'delusional.woff2'))  # the .otf is kept for making images; only the .woff2 is served
print('wrote', OUT, 'cap px', cap_px, file=sys.stderr)
