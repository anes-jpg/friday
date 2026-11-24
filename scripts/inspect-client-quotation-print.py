"""Render actual A4 QA output and check paper bounds; no application writes."""
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import pdfplumber
from PIL import Image, ImageDraw
from pypdf import PdfReader

folder = Path(sys.argv[1]).resolve()
renderer = Path(sys.argv[2]).resolve()
browser_report = json.loads((folder / "browser-report.json").read_text(encoding="utf8"))
records = []
checks = []
fixtures = {value["name"]: value["quote"] for value in json.loads((folder / "fixtures.json").read_text(encoding="utf8"))}
for result in browser_report["results"]:
    name = result["name"]
    pdf = folder / result["pdf"]
    pages = []
    page_texts = []
    with pdfplumber.open(pdf) as document:
        for index, page in enumerate(document.pages):
            text = page.extract_text() or ""
            page_texts.append(text)
            (folder / f"{name}-page-{index + 1}.txt").write_text(text, encoding="utf8")
            outside = [character for character in page.chars if character["x0"] < 44 or character["x1"] > page.width - 44 or character["top"] < 44 or character["bottom"] > page.height - 44]
            assert not outside, f"{name} page {index + 1}: text crosses A4 margins"
            assert abs(page.width - 595) < 1 and abs(page.height - 842) < 1, f"{name}: expected A4"
            checks.append(f"{name} page {index + 1}: A4 and complete paper margins")
            pages.append({"number": index + 1, "width": float(page.width), "height": float(page.height), "characters": len(page.chars), "outsideMargins": len(outside), "tail": text[-160:]})
    if name.endswith("actual-download"):
        assert "[Texte fourni](https://example.com) <b>original</b>" in "\n".join(page_texts), f"{name}: bracketed Latin terms glyphs changed direction"
        checks.append(f"{name}: bracketed Latin terms preserved after Arabic")
    if name.endswith("long"):
        quote = fixtures[name]
        end = "نهاية الشروط المحفوظة." if quote["language"] == "ar" else "FIN DES CONDITIONS CONSERVÉES."
        normalized = " ".join(unicodedata.normalize("NFKC", page_texts[-1]).split())
        assert end in normalized or end[::-1] in normalized, f"{name}: final terms missing from final paper page"
        checks.append(f"{name}: complete last terms on final page")
        all_text = "\n".join(page_texts)
        assert ("Poste 40" in all_text if quote["language"] == "fr" else "40:" in all_text or ":40" in all_text), f"{name}: last line item missing from paper"
        checks.append(f"{name}: last line item remains in paper output")
        header = "دنبلا" if quote["language"] == "ar" else "Désignation"
        for index, text in enumerate(page_texts):
            normalized = unicodedata.normalize("NFKC", text)
            has_item = "Poste " in text if quote["language"] == "fr" else bool(re.search(r"\d+:|:\d+", text))
            if has_item:
                assert header in normalized, f"{name} page {index + 1}: table header not repeated"
                checks.append(f"{name} page {index + 1}: repeated table heading")
    subprocess.run([str(renderer), "-r", "110", "-png", str(pdf), str(folder / name)], check=True)
    images = sorted(folder.glob(f"{name}-[0-9]*.png"), key=lambda item: int(item.stem.rsplit("-", 1)[1]))
    thumbs = []
    for image in images:
        with Image.open(image) as original:
            thumb = original.convert("RGB")
            thumb.thumbnail((397, 562))
            thumbs.append((image.name, thumb))
    columns = min(3, len(thumbs))
    rows = (len(thumbs) + columns - 1) // columns
    contact = Image.new("RGB", (columns * 417, rows * 590), "#dce2e5")
    draw = ImageDraw.Draw(contact)
    for index, (label, thumb) in enumerate(thumbs):
        x, y = (index % columns) * 417 + 10, (index // columns) * 590 + 20
        draw.text((x, y - 15), label, fill="#111")
        contact.paste(thumb, (x, y))
    contact.save(folder / f"{name}-all-pages.png")
    records.append({"name": name, "pages": pages, "pageCount": len(PdfReader(pdf).pages), "images": [image.name for image in images]})
(folder / "pdf-report.json").write_text(json.dumps({"result": "passed", "checks": checks, "documents": records}, indent=2, ensure_ascii=False), encoding="utf8")
print(json.dumps({"result": "passed", "checks": len(checks), "documents": len(records), "pages": sum(record["pageCount"] for record in records), "counts": {record["name"]: record["pageCount"] for record in records}}, indent=2))
