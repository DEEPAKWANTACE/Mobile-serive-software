"""Render src/<name>.html to ../<out>.png (3x, cropped to the content) and ../<out>.pdf (vector, one page).

Usage (from docs/diagrams):  python src/render.py
Needs Chrome and Pillow.
"""
import pathlib
import subprocess
from PIL import Image

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SCALE = 3
WIDTH = 1720  # CSS px, as set on <body>
src = pathlib.Path(__file__).parent
out = src.parent
DIAGRAMS = {
    "how-things-connect": "how-things-connect",
    "1-job": "flow-1-job",
    "2-purchase": "flow-2-purchase",
    "3-stock": "flow-3-stock",
    "4-money": "flow-4-money",
    "question-part-linking": "question-part-linking",
}


def chrome(*args):
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", *args], capture_output=True, check=False)


for name, target in DIAGRAMS.items():
    html = src / f"{name}.html"
    tmp = src / f"_{name}.png"
    chrome(f"--force-device-scale-factor={SCALE}", f"--window-size={WIDTH},3000", f"--screenshot={tmp}", html.as_uri())
    img = Image.open(tmp).convert("RGB")
    tmp.unlink()
    bg = img.getpixel((5, img.height - 5))
    px = img.load()
    bottom = img.height - 1
    while bottom > 0 and all(px[x, bottom] == bg for x in range(0, img.width, 9)):
        bottom -= 1
    height = min(img.height, bottom + 30 * SCALE)
    img.crop((0, 0, img.width, height)).save(out / f"{target}.png", optimize=True)

    # PDF: same page, one sheet exactly the size of the content, text kept as vectors.
    css_h = -(-height // SCALE) + 120  # print lays out a little taller than the screenshot
    page = src / f"_{name}.html"
    page.write_text(
        html.read_text(encoding="utf-8").replace(
            "</head>",
            f"<style>@page{{size:{WIDTH}px {css_h}px;margin:0}}html,body{{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head>",
            1,
        ),
        encoding="utf-8",
    )
    chrome("--no-pdf-header-footer", f"--print-to-pdf={out / f'{target}.pdf'}", page.as_uri())
    page.unlink()
    print(f"{target}: {img.width}x{height} png + pdf")
