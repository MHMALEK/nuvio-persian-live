#!/usr/bin/env python3
"""Generate 600x900 poster cards (logo + Persian name + category) and a square addon logo."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "img")
FONT = "/usr/share/fonts/truetype/sand-box/google/Noto Sans Arabic/NotoSansArabic-VariableFont_wdth,wght.ttf"

PALETTE = {
    "news": ((24, 38, 84), (196, 38, 54)),
    "sports": ((10, 70, 48), (34, 150, 90)),
    "movies": ((58, 22, 84), (150, 60, 170)),
    "kids": ((170, 90, 10), (240, 170, 40)),
    "general": ((20, 52, 70), (30, 120, 150)),
}

def font(size, weight="Bold"):
    f = ImageFont.truetype(FONT, size)
    try:
        f.set_variation_by_name(weight)
    except Exception:
        pass
    return f

def gradient(w, h, top, bottom):
    img = Image.new("RGB", (w, h), top)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    return img

def rtl(draw, xy, text, fnt, fill, anchor="mm"):
    draw.text(xy, text, font=fnt, fill=fill, anchor=anchor, direction="rtl", language="fa")

def poster(ch, cat_name):
    W, H = 600, 900
    top, bottom = PALETTE.get(ch["category"], PALETTE["general"])
    img = gradient(W, H, top, bottom).convert("RGBA")
    d = ImageDraw.Draw(img)
    # white rounded plate for the logo
    plate = (60, 150, W - 60, 600)
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((plate[0] + 6, plate[1] + 10, plate[2] + 6, plate[3] + 10), 40, fill=(0, 0, 0, 90))
    img = Image.alpha_composite(img, shadow.filter(ImageFilter.GaussianBlur(8)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(plate, 40, fill=(255, 255, 255, 255))
    logo_path = os.path.join(ROOT, "assets", "logos", ch["slug"] + ".png")
    if os.path.exists(logo_path):
        logo = Image.open(logo_path).convert("RGBA")
        # trim fully transparent border
        bbox = logo.getbbox()
        if bbox:
            logo = logo.crop(bbox)
        # white-on-transparent logos would vanish on the white plate -> use a dark plate
        px = [q for q in logo.getdata() if q[3] > 40]
        if px:
            lum = sum(0.299 * q[0] + 0.587 * q[1] + 0.114 * q[2] for q in px) / len(px)
            light = sum(1 for q in px if (0.299 * q[0] + 0.587 * q[1] + 0.114 * q[2]) > 225) / len(px)
            if lum > 215 or light > 0.9:
                d.rounded_rectangle(plate, 40, fill=(28, 30, 38, 255))
        maxw, maxh = (plate[2] - plate[0]) - 70, (plate[3] - plate[1]) - 70
        scale = min(maxw / logo.width, maxh / logo.height)
        # allow modest upscaling for tiny logos
        scale = min(scale, 3.0)
        logo = logo.resize((max(1, int(logo.width * scale)), max(1, int(logo.height * scale))), Image.LANCZOS)
        lx = (W - logo.width) // 2
        ly = (plate[1] + plate[3] - logo.height) // 2
        img.alpha_composite(logo, (lx, ly))
        d = ImageDraw.Draw(img)
    # live badge
    d.rounded_rectangle((W // 2 - 80, 60, W // 2 + 80, 116), 28, fill=(220, 30, 40, 255))
    rtl(d, (W // 2, 88), "● پخش زنده", font(30), (255, 255, 255, 255))
    # names
    size = 64
    f = font(size)
    while d.textlength(ch["name"], font=f, direction="rtl", language="fa") > W - 60 and size > 34:
        size -= 2
        f = font(size)
    rtl(d, (W // 2, 690), ch["name"], f, (255, 255, 255, 255))
    d.text((W // 2, 760), ch["latin"], font=font(34, "Medium"), fill=(230, 230, 230, 255), anchor="mm")
    rtl(d, (W // 2, 830), cat_name, font(32, "Medium"), (255, 255, 255, 210))
    os.makedirs(OUT, exist_ok=True)
    img.convert("RGB").save(os.path.join(OUT, ch["slug"] + ".jpg"), quality=88, optimize=True)

def addon_logo():
    S = 512
    img = gradient(S, S, (20, 30, 70), (170, 30, 50)).convert("RGBA")
    d = ImageDraw.Draw(img)
    rtl(d, (S // 2, 200), "تلویزیون", font(96), (255, 255, 255, 255))
    rtl(d, (S // 2, 320), "زنده فارسی", font(84), (255, 255, 255, 255))
    os.makedirs(OUT, exist_ok=True)
    img.convert("RGB").save(os.path.join(OUT, "logo.png"), optimize=True)

def main():
    data = json.load(open(os.path.join(ROOT, "channels.json"), encoding="utf-8"))
    cats = {c["id"]: c["name"] for c in data["categories"]}
    only = set(sys.argv[1:])
    for ch in data["channels"]:
        if only and ch["slug"] not in only:
            continue
        poster(ch, cats[ch["category"]])
    addon_logo()
    print("posters written to", OUT)

if __name__ == "__main__":
    main()
