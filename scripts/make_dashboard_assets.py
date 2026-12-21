"""Sediakan aset dashboard: model.png (chassis) + boom_left/right.png (sayap).

Sumber diambil dari render simulasi supaya tampilan identik dengan sim.js:
  - E:/GGF SmartMachinery/PROJECT/model.png            (tampak belakang unit)
  - E:/GGF SmartMachinery/PROJECT/simulasi/assets/boom_*.png

Anchor hinge (rx,ry) berasal dari konstanta ASSET di sim.js dan ikut
di-hitung ulang setelah crop margin transparan — dipakai untuk
`transform-origin` di public/dashboard.html.
"""
import os

from PIL import Image

SRC_SIM = r"E:\GGF SmartMachinery\PROJECT\simulasi\assets"
SRC_MODEL = r"E:\GGF SmartMachinery\PROJECT\model.png"
OUT = "public"
BOOM_SCALE = 0.5  # faktor skala sama untuk kedua sayap (mPerPx identik di sim.js)


def prep(src, dst, scale, anchor=None):
    im = Image.open(src).convert("RGBA")
    box = im.getchannel("A").getbbox()
    im = im.crop(box)  # buang margin transparan
    w, h = im.size
    if anchor:  # rx,ry koordinat gambar ASLI → sesuaikan setelah crop
        rx, ry = anchor[0] - box[0], anchor[1] - box[1]
        print(
            f"  hinge -> transform-origin: {rx / w * 100:.4f}% {ry / h * 100:.4f}%"
        )
    im = im.resize((round(w * scale), round(h * scale)), Image.LANCZOS)
    im.save(dst, optimize=True)
    print(f"{dst:26s} {w}x{h} -> {im.size}  aspect {w / h:.3f}")


os.makedirs(OUT, exist_ok=True)
prep(SRC_MODEL, os.path.join(OUT, "model.png"), 480 / 1005)
# anchor hinge dari sim.js ASSET: L rx=875 ry=56 · R rx=2 ry=56
prep(os.path.join(SRC_SIM, "boom_left.png"), os.path.join(OUT, "boom_left.png"), BOOM_SCALE, (875, 56))
prep(os.path.join(SRC_SIM, "boom_right.png"), os.path.join(OUT, "boom_right.png"), BOOM_SCALE, (2, 56))
