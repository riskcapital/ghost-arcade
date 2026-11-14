#!/usr/bin/env python3
"""App icon of Ghost Arcade Pro for iPad, made from the phone app's icon.

The ghost's eyes get a warm coral rim light (the app's accent) and a lit coral PRO plate sits
under them, so the two apps are told apart at a glance on the Home Screen.

    python3 native-mobile/scripts/ipad-pro-icon.py

Needs Pillow. Reads ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png and the
app's Satoshi font, writes ios/App/GhostArcadePro/ProAssets.xcassets/AppIconPro.appiconset.
"""
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
NATIVE = HERE.parent
ROOT = NATIVE.parent
SOURCE = NATIVE / 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'
FONT = ROOT / 'public/fonts/satoshi.woff2'
OUT = NATIVE / 'ios/App/GhostArcadePro/ProAssets.xcassets'
SIZE = 1024
CORAL = (255, 111, 94)
CORAL_HI = (255, 150, 132)
CORAL_LO = (214, 66, 50)
INK = (43, 13, 8)


def glow(mask: Image.Image, radius: float, colour, strength: float) -> Image.Image:
    """A soft coloured light from a mask, as an RGB layer to screen onto the picture."""
    soft = mask.filter(ImageFilter.GaussianBlur(radius)).point(lambda v: min(255, int(v * strength)))
    layer = Image.new('RGB', mask.size, colour)
    return ImageChops.multiply(layer, Image.merge('RGB', (soft, soft, soft)))


def vertical(size, top, bottom) -> Image.Image:
    w, h = size
    g = Image.new('RGB', (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        g.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return g.resize((w, h))


def main() -> None:
    base = Image.open(SOURCE).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)

    # The eyes: the brightest part of the picture. A coral rim around them, the white cores kept.
    luma = base.convert('L')
    eyes = luma.point(lambda v: 255 if v > 205 else 0)
    rim = ImageChops.screen(glow(eyes, 26, CORAL, 1.6), glow(eyes, 70, CORAL_LO, 1.1))
    lit = ImageChops.screen(base, rim)
    cores = eyes.filter(ImageFilter.GaussianBlur(2))
    picture = Image.composite(base, lit, cores)

    # The PRO plate: a pill of coral light under the eyes, with a highlight and a halo.
    w, h = 452, 156
    x0, y0 = (SIZE - w) // 2, 742
    pill = Image.new('L', (SIZE, SIZE), 0)
    ImageDraw.Draw(pill).rounded_rectangle((x0, y0, x0 + w, y0 + h), radius=h // 2, fill=255)
    picture = ImageChops.screen(picture, glow(pill, 34, CORAL, 0.9))
    fill = Image.new('RGB', (SIZE, SIZE))
    fill.paste(vertical((w, h), CORAL_HI, CORAL_LO), (x0, y0))
    picture = Image.composite(fill, picture, pill.filter(ImageFilter.GaussianBlur(0.8)))
    shine = Image.new('L', (SIZE, SIZE), 0)
    ImageDraw.Draw(shine).rounded_rectangle((x0 + 10, y0 + 7, x0 + w - 10, y0 + h // 2), radius=h // 2 - 8, fill=70)
    picture = ImageChops.screen(picture, Image.merge('RGB', [shine.filter(ImageFilter.GaussianBlur(6))] * 3))
    edge = Image.new('L', (SIZE, SIZE), 0)
    ImageDraw.Draw(edge).rounded_rectangle((x0, y0, x0 + w, y0 + h), radius=h // 2, outline=150, width=3)
    picture = ImageChops.screen(picture, Image.merge('RGB', [edge.filter(ImageFilter.GaussianBlur(0.6))] * 3))

    # The word, in the app's own type, dark ink on the light.
    font = ImageFont.truetype(str(FONT), 104)
    try:
        font.set_variation_by_axes([900])
    except OSError:
        pass
    text = Image.new('L', (SIZE, SIZE), 0)
    draw = ImageDraw.Draw(text)
    letters, gap = 'PRO', 14
    widths = [draw.textlength(c, font=font) for c in letters]
    x = SIZE / 2 - (sum(widths) + gap * (len(letters) - 1)) / 2
    for c, cw in zip(letters, widths):
        draw.text((x, y0 + h / 2), c, font=font, fill=255, anchor='lm')
        x += cw + gap
    picture = Image.composite(Image.new('RGB', (SIZE, SIZE), INK), picture, text)

    target = OUT / 'AppIconPro.appiconset'
    target.mkdir(parents=True, exist_ok=True)
    picture.save(target / 'AppIconPro-1024.png', optimize=True)
    (target / 'Contents.json').write_text(json.dumps({
        'images': [{'filename': 'AppIconPro-1024.png', 'idiom': 'universal', 'platform': 'ios', 'size': '1024x1024'}],
        'info': {'author': 'xcode', 'version': 1},
    }, indent=2) + '\n')
    (OUT / 'Contents.json').write_text(json.dumps({'info': {'author': 'xcode', 'version': 1}}, indent=2) + '\n')
    print(f'Wrote {target / "AppIconPro-1024.png"}')


if __name__ == '__main__':
    main()
