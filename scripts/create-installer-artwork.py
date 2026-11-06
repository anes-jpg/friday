"""Create native setup bitmaps with FRIDAY's bundled fonts; no new dependencies."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src-tauri/windows/artwork"
FONTS = ROOT / "src/assets/fonts"
BG, PLATE, INK, MUTED, LINE = "#0A0A0A", "#151716", "#F4F3EF", "#A2A7A4", "#343736"


def face(size, display=False):
    return ImageFont.truetype(str(FONTS / ("ArchivoBlack-Regular.ttf" if display else "Manrope-Variable.ttf")), size)


def label(draw, xy, text, size, color=INK, display=False):
    draw.text(xy, text, font=face(size, display), fill=color)


def halftone(draw, width, height, left):
    for x in range(left, width - 8, 8):
        for y in range(96, height - 48, 8):
            if (x // 8 + y // 8) % 3 == 0:
                draw.ellipse((x, y, x + 1, y + 1), fill=LINE)


def save(image, name):
    image.convert("RGB").save(OUTPUT / f"{name}.bmp")
    image.save(OUTPUT / f"{name}.png")


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    sidebar = Image.new("RGB", (164, 314), BG)
    draw = ImageDraw.Draw(sidebar)
    draw.rounded_rectangle((8, 8, 155, 305), radius=16, fill=PLATE)
    label(draw, (16, 32), "FRIDAY.", 24, display=True)
    label(draw, (16, 72), "Windows operator", 11, MUTED)
    halftone(draw, 164, 314, 128)
    draw.line((16, 244, 144, 244), fill=LINE)
    label(draw, (16, 260), "WINDOWS 10 / 11", 10, MUTED)
    label(draw, (16, 280), "x64 · Preview", 11)
    save(sidebar, "nsis-sidebar")

    header = Image.new("RGB", (150, 57), BG)
    label(ImageDraw.Draw(header), (8, 16), "FRIDAY.", 24, display=True)
    save(header, "nsis-header")

    # Stock WiX dialogs draw black text over this bitmap. Keep its text region light.
    banner = Image.new("RGB", (493, 58), "#F4F3EF")
    draw = ImageDraw.Draw(banner)
    draw.rectangle((336, 0, 493, 58), fill=BG)
    label(draw, (350, 16), "FRIDAY.", 24, display=True)
    draw.line((0, 57, 493, 57), fill=LINE)
    save(banner, "wix-banner")

    background = Image.new("RGB", (493, 360), BG)
    draw = ImageDraw.Draw(background)
    draw.rounded_rectangle((12, 12, 480, 347), radius=16, fill=PLATE)
    label(draw, (32, 24), "FRIDAY.", 30, display=True)
    label(draw, (326, 40), "WINDOWS · x64", 12, MUTED)
    draw.line((32, 80, 461, 80), fill=LINE)
    draw.line((32, 312, 461, 312), fill=LINE)
    halftone(draw, 493, 312, 448)
    save(background, "wix-background")
    # Tauri's stock wizard dimensions, retained for consumers using the default UI.
    stock = Image.new("RGB", (493, 312), "#F4F3EF")
    stock.paste(sidebar.resize((164, 312)), (0, 0))
    save(stock, "wix-dialog")


if __name__ == "__main__":
    main()
