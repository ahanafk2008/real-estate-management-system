import json
import os
import sys

import pymupdf

PDF = r"C:\Users\User\Downloads\CamScanner 10-27-2026 00.12.pdf"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pages")
os.makedirs(OUT, exist_ok=True)

doc = pymupdf.open(PDF)
meta = {
    "source_pdf": PDF,
    "page_count": doc.page_count,
    "metadata": {k: v for k, v in (doc.metadata or {}).items() if v},
    "pages": [],
}
for i, page in enumerate(doc):
    text = page.get_text().strip()
    images = page.get_images(full=True)
    entry = {
        "page": i + 1,
        "width_pt": round(page.rect.width, 2),
        "height_pt": round(page.rect.height, 2),
        "text_length": len(text),
        "text": text,
        "image_count": len(images),
    }
    meta["pages"].append(entry)
    pix = page.get_pixmap(dpi=220, colorspace=pymupdf.csRGB)
    path = os.path.join(OUT, f"page-{i + 1:02d}.png")
    pix.save(path)
    entry["rendered"] = path

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pdf-structure.json"), "w", encoding="utf-8") as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=2)

print(json.dumps({
    "page_count": doc.page_count,
    "pages_with_text": sum(1 for p in meta["pages"] if p["text_length"] > 0),
    "pages": [{"page": p["page"], "text_length": p["text_length"], "image_count": p["image_count"]} for p in meta["pages"]],
}, ensure_ascii=False, indent=2))
