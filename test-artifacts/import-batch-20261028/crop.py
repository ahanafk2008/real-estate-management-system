import os
import sys

import pymupdf

PDF = r"C:\Users\User\Downloads\CamScanner 10-27-2026 00.12.pdf"
BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "crops")
os.makedirs(OUT, exist_ok=True)

# usage: python crop.py PAGE x0 y0 x1 y1 NAME [dpi]
page_no = int(sys.argv[1])
x0, y0, x1, y1 = (float(v) for v in sys.argv[2:6])
name = sys.argv[6]
dpi = int(sys.argv[7]) if len(sys.argv) > 7 else 500

doc = pymupdf.open(PDF)
page = doc[page_no - 1]
rect = page.rect
clip = pymupdf.Rect(rect.x0 + x0 * rect.width, rect.y0 + y0 * rect.height,
                    rect.x0 + x1 * rect.width, rect.y0 + y1 * rect.height)
pix = page.get_pixmap(dpi=dpi, clip=clip, colorspace=pymupdf.csRGB)
path = os.path.join(OUT, name + ".png")
pix.save(path)
print(path, pix.width, pix.height)
