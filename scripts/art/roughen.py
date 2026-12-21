# Roughens the Canva-made art into a flatter, hand-inked look (README section 7).
# Usage: python3 scripts/art/roughen.py <original.webp> <out.webp>  (needs Pillow and numpy)
# The unprocessed originals are in git history (then in public/art, before the "rougher art" commit).
import sys
from PIL import Image, ImageFilter, ImageOps, ImageChops
import numpy as np
src, dst = sys.argv[1], sys.argv[2]
rng = np.random.default_rng(42)
im = Image.open(src).convert("RGBA")
w, h = im.size
r, g, b, a = im.split()
rgb = Image.merge("RGB", (r, g, b))
# Flatter, screen-print colour: fewer tones, a touch of blotchy ink.
rgb = rgb.filter(ImageFilter.ModeFilter(5))
rgb = ImageOps.posterize(rgb, 4)
# Wobbly displacement of the whole drawing (hand-traced feel).
def displace(img, amp, scale):
    n = rng.standard_normal((h // scale + 2, w // scale + 2, 2)).astype(np.float32)
    dx = np.array(Image.fromarray(n[..., 0]).resize((w, h), Image.BICUBIC)) * amp
    dy = np.array(Image.fromarray(n[..., 1]).resize((w, h), Image.BICUBIC)) * amp
    yy, xx = np.mgrid[0:h, 0:w]
    sx = np.clip((xx + dx).round().astype(int), 0, w - 1)
    sy = np.clip((yy + dy).round().astype(int), 0, h - 1)
    arr = np.array(img)
    return Image.fromarray(arr[sy, sx])
rgba = Image.merge("RGBA", (*rgb.split(), a))
rgba = displace(rgba, 2.2, 24)
a2 = rgba.split()[3].point(lambda v: 255 if v > 140 else 0)
rgba.putalpha(a2)
# Rough ink outline: dilated alpha, jittered, in dark brown, under the art.
ring = a2.point(lambda v: 255 if v > 100 else 0).filter(ImageFilter.MaxFilter(7))
ring = displace(ring, 2.5, 16)
ink = Image.new("RGBA", (w, h), (38, 22, 12, 0)); ink.putalpha(ring)
out = Image.alpha_composite(ink, rgba)
# Grain / paper speckle inside the drawing only.
noise = (rng.random((h, w)) < 0.03)
arr = np.array(out).astype(np.int16)
arr[..., :3][noise] = (arr[..., :3][noise] * 0.72).astype(np.int16)
out = Image.fromarray(arr.clip(0, 255).astype(np.uint8))
out.save(dst, "WEBP", quality=78, method=6)
