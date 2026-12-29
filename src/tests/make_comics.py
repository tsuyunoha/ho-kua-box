# 產生測試用的漫畫圖片（全部是程式畫的，沒有版權問題）
import os, sys, random, colorsys
from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"

def page(path, title, n, hue, cover):
    rnd = random.Random(title + str(n))
    col = lambda s, v, h=0: tuple(int(c * 255) for c in colorsys.hsv_to_rgb((hue + h) % 1, s, v))
    im = Image.new("RGB", (600, 860), col(.55, .75) if cover else (250, 248, 243))
    d = ImageDraw.Draw(im)
    if cover:
        for i in range(6):
            x, y, r = rnd.randint(0, 600), rnd.randint(200, 860), rnd.randint(60, 220)
            d.ellipse((x - r, y - r, x + r, y + r), fill=col(.6, .35 + i * .1, i * .03))
        size = min(96, 520 // max(1, len(title)))
        d.text((300, 110), title, font=ImageFont.truetype(FONT, size), fill="white", anchor="mm")
    else:
        y = 24
        for h in rnd.choice([(250, 280, 250), (380, 400), (200, 360, 220)]):
            split = rnd.randint(200, 400)
            for a, b in ((24, split - 6), (split + 6, 576)):
                d.rectangle((a, y, b, y + h), fill=col(.15, rnd.uniform(.7, .95)), outline="black", width=4)
                r = min(b - a, h) // 3
                cx, cy = (a + b) // 2, y + h // 2
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=col(.5, .6, rnd.random() * .1), outline="black", width=3)
            y += h + 14
        d.text((300, 846), str(n), font=ImageFont.truetype(FONT, 14), fill="black", anchor="mm")
    im.save(path)

def comic(root, rel, title, pages, hue, ext="jpg"):
    folder = os.path.join(root, rel)
    os.makedirs(folder, exist_ok=True)
    for n in range(1, pages + 1):
        page(os.path.join(folder, f"{n}.{ext}"), title, n, hue, n == 1)

a, b = sys.argv[1:3]
for i, c in enumerate((1, 2, 10)): comic(a, f"星海列車/第{c}話", "星海列車", 8, .6 + i * .04)
comic(a, "單行本/花與劍", "花與劍", 4, .95)
comic(a, "山丘上的貓", "山丘上的貓", 6, .1)
comic(a, "雨天咖啡館", "雨天咖啡館", 5, .45)
comic(a, "100% 甜 #1 [完]", "甜", 3, .85, "webp")
open(os.path.join(a, "100% 甜 #1 [完]", "2.webp"), "wb").write(b"broken")
open(os.path.join(a, "山丘上的貓", "說明.txt"), "w").write("x")
os.makedirs(os.path.join(a, "空資料夾"))
comic(b, "另一部", "另一部", 3, .3)
