# 產生測試用的影片（畫面全部是程式畫的，沒有版權問題）
import colorsys, os, random, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"

def picture(path, title, hue, size):
    w, h = size
    rnd = random.Random(title)
    col = lambda s, v, d=0: tuple(int(c * 255) for c in colorsys.hsv_to_rgb((hue + d) % 1, s, v))
    im = Image.new("RGB", size)
    d = ImageDraw.Draw(im)
    for y in range(h): d.line((0, y, w, y), fill=col(.65 - .4 * y / h, .45 + .5 * y / h, .08 * y / h))
    x, r = rnd.randint(w // 4, w * 3 // 4), h // 7
    d.ellipse((x - r, h // 3 - r, x + r, h // 3 + r), fill=col(.15, 1, .1))
    for layer in range(4):
        y, points = h * (50 + layer * 12) // 100, [(0, h)]
        for i in range(9): points.append((w * i // 8, y + rnd.randint(-h // 14, h // 14)))
        d.polygon(points + [(w, h)], fill=col(.6, .5 - layer * .11))
    d.text((w / 2, h * .8), title, font=ImageFont.truetype(FONT, min(w, h) // 9), fill="white", anchor="mm")
    im.save(path)

def video(root, rel, hue, seconds=8, size=(640, 360), sound=True, codec=("libvpx-vp9", "libopus")):
    full = os.path.join(root, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        still = os.path.join(tmp, "a.png")
        picture(still, os.path.splitext(os.path.basename(rel))[0], hue, size)
        # 前 1 秒是黑畫面，用來確認封面不會截到片頭
        cmd = ["ffmpeg", "-v", "error", "-loop", "1", "-r", "10", "-i", still]
        if sound: cmd += ["-f", "lavfi", "-i", "sine=330"]
        cmd += ["-t", str(seconds), "-vf", "fade=in:st=0.8:d=0.2,format=yuv420p", "-c:v", codec[0], "-g", "20"]
        if codec[0] == "libvpx-vp9": cmd += ["-deadline", "realtime", "-cpu-used", "8"]
        if sound: cmd += ["-c:a", codec[1]]
        subprocess.run(cmd + (["-f", "mp4"] if full.endswith((".mp4", ".mov")) else []) + [full], check=True)

a, b = sys.argv[1:3]
jobs = [(a, f"影集/第{n}集.mp4", .55 + i * .06) for i, n in enumerate((1, 2, 10))]
jobs += [(a, "旅行/海邊日落.mkv", .0, 8, (640, 360), True, ("libvpx-vp9", "libopus")), (a, "旅行/2025/山中小屋.mp4", .3),
         (a, "京都散步.mp4", .9, 90), (a, "直式短片.mov", .75, 8, (360, 640)), (a, "沒有聲音.mp4", .45, 8, (640, 360), False),
         (a, "100% 甜 #1 [完].webm", .1, 8, (640, 360), True, ("libvpx-vp9", "libopus")),
         (a, "舊錄影.avi", .2, 8, (640, 360), True, ("mpeg4", "mp3")), (b, "另一部.mp4", .4)]
with ThreadPoolExecutor(4) as pool: list(pool.map(lambda j: video(*j), jobs))
open(os.path.join(a, "旅行", "壞掉的檔案.mp4"), "wb").write(b"broken" * 1000)
open(os.path.join(a, "說明.txt"), "w").write("x")
os.makedirs(os.path.join(a, "空資料夾"))
