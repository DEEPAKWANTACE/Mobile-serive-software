"""Render src/<name>.html to ../flow-<name>.png, cropped to the content height.

Usage (from docs/diagrams):  python src/render.py . 1-job 2-purchase 3-stock 4-money
"""
import subprocess, sys, pathlib
from PIL import Image

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
here = pathlib.Path(__file__).parent
out_dir = pathlib.Path(sys.argv[1])
for name in sys.argv[2:]:
    html = here / f"{name}.html"
    tmp = here / f"{name}.png"
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                    "--window-size=1720,3000", f"--screenshot={tmp}", html.as_uri()], capture_output=True)
    img = Image.open(tmp).convert("RGB")
    bg = img.getpixel((5, img.height - 5))
    px = img.load()
    bottom = img.height - 1
    while bottom > 0 and all(px[x, bottom] == bg for x in range(0, img.width, 7)):
        bottom -= 1
    img.crop((0, 0, img.width, min(img.height, bottom + 60))).save(out_dir / f"flow-{name}.png")
    tmp.unlink()
    print(name, img.width, bottom + 60)
