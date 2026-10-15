"""Renders Oyinca's sculptural backdrops (matte felt forms on a sage relief wall).
Static images, lit once here, so the site never pays for live filters.
Usage: python3 render.py <outdir>     (writes landing-*, app-* .webp and the foreground form .png)
Needs numpy, scipy, Pillow."""
import sys, numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, distance_transform_edt
from scipy.interpolate import splprep, splev

OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
rng = np.random.default_rng(7)
LIGHT = np.array([-0.55, -0.62, 0.56]); LIGHT /= np.linalg.norm(LIGHT)  # from the upper left

def hexc(h): h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], float) / 255

def smooth_path(pts, W, H, n=900):
    p = np.array(pts, float) * [W, H]
    p = np.vstack([p, p[:1]])
    tck, _ = splprep([p[:, 0], p[:, 1]], s=0, per=True)
    x, y = splev(np.linspace(0, 1, n), tck)
    return list(zip(x, y))

def mask_of(path, W, H):
    im = Image.new('L', (W, H), 0); ImageDraw.Draw(im).polygon(path, fill=255)
    return np.asarray(im, float) / 255

def shade(mask, base, W, H, dome=0.11, ambient=0.5, grain=0.035, rim=0.18):
    # height: rounded dome from distance to the edge, so forms bulge like stuffed felt
    d = distance_transform_edt(mask > 0.5)
    r = dome * min(W, H)
    h = np.sqrt(np.clip(1 - (1 - np.clip(d / r, 0, 1)) ** 2, 0, 1)) * r
    h = gaussian_filter(h, 2 + r * 0.04)
    gy, gx = np.gradient(h)
    n = np.dstack([-gx, -gy, np.ones_like(h) * 1.0]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    lam = np.clip(n @ LIGHT, 0, 1)
    ao = 1 - 0.28 * np.exp(-d / (r * 0.35))           # contact darkening at the rim
    lum = (ambient + (1 - ambient) * lam) * ao
    lum += rim * np.clip(-n[..., 0] * 0.6 - n[..., 1] * 0.8, 0, 1) ** 3  # soft sheen on lit edges
    g = rng.normal(0, 1, (H, W)); g = gaussian_filter(g, 0.8) * grain + gaussian_filter(rng.normal(0, 1, (H, W)), 6) * grain * 1.6
    col = base[None, None, :] * (lum + g)[..., None]
    return np.clip(col, 0, 1)

def wall(W, H, base, lines=14, relief=0.9, seed=0, xr=(-0.1, 1.2), sway=0.18, bright=1.0):
    r = np.random.default_rng(seed)
    y, x = np.mgrid[0:H, 0:W] / max(W, H)
    # flowing incised contour lines (the reference's carved wall), lit as a shallow relief
    h = np.zeros((H, W))
    for i in range(lines):
        a, f, ph = r.uniform(0.02, 0.07), r.uniform(2, 5), r.uniform(0, 6)
        c = r.uniform(*xr)
        curve = c + a * np.sin(f * y * 6.28 + ph) + sway * np.sin(1.3 * y * 6.28 + ph * 0.3)
        h += np.exp(-((x - curve) / 0.004) ** 2) * -1 + np.exp(-((x - curve - 0.012) / 0.03) ** 2) * 0.6
    h = gaussian_filter(h, 2) * relief * W * 0.004
    gy, gx = np.gradient(h)
    n = np.dstack([-gx, -gy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    lam = np.clip(n @ LIGHT, 0, 1)
    vign = 1 - 0.16 * ((x * max(W, H) / W - 0.5) ** 2 + (y * max(W, H) / H - 0.45) ** 2) * 2.2
    lum = (0.62 + 0.38 * lam / max(LIGHT[2], 1e-3) * LIGHT[2]) * vign * bright
    g = gaussian_filter(rng.normal(0, 1, (H, W)), 1) * 0.012
    return np.clip(base[None, None, :] * (lum + g)[..., None], 0, 1)

def composite(canvas, layers, W, H):
    for path, base, kw in layers:
        m = mask_of(path, W, H)
        ma = gaussian_filter(m, 1.1)  # anti-aliased edge
        # contact shadow (tight) + cast shadow (soft, offset down-right)
        for blur, off, k in ((W * 0.004, (W * 0.002, W * 0.004), 0.38), (W * 0.022, (W * 0.012, W * 0.026), 0.30)):
            s = gaussian_filter(np.roll(np.roll(m, int(off[1]), 0), int(off[0]), 1), blur)
            canvas *= (1 - k * s * (1 - m))[..., None]
        col = shade(m, base, W, H, **kw)
        canvas = canvas * (1 - ma[..., None]) + col * ma[..., None]
    return canvas

def save(arr, name, alpha=None):
    im = Image.fromarray((arr * 255).astype('uint8'))
    if alpha is not None:
        im.putalpha(Image.fromarray((alpha * 255).astype('uint8')))
        im.save(f'{OUT}/{name}.webp', quality=86, method=6)
    else:
        im.save(f'{OUT}/{name}.webp', quality=84, method=6)
    print(name, im.size)

# the wall base is lit to about 83% brightness, so it starts light enough for ink text
SAGE_WALL = hexc('#D9E1DC'); FORM_DEEP = hexc('#8FA39A'); FORM_MID = hexc('#A7B7AF'); FORM_PALE = hexc('#C9D3CD'); FORM_DARK = hexc('#6F837A')

# ---- landing, desktop 1440×900 @2x ----
W, H = 2880, 1800
c = wall(W, H, SAGE_WALL, lines=8, seed=3, xr=(0.66, 1.15), sway=0.08)
P = lambda pts: smooth_path(pts, W, H)
layers = [
    (P([(0.56, -0.05), (0.72, 0.10), (0.70, 0.30), (0.84, 0.36), (1.08, 0.22), (1.08, -0.08)]), FORM_DEEP, dict(dome=0.10)),
    (P([(0.80, 0.30), (0.92, 0.42), (1.06, 0.60), (1.06, 0.18), (0.94, 0.16)]), FORM_MID, dict(dome=0.08)),
    (P([(-0.08, 0.94), (0.18, 0.86), (0.40, 0.90), (0.62, 0.76), (0.86, 0.80), (1.08, 0.68), (1.08, 1.08), (-0.08, 1.08)]), FORM_DEEP, dict(dome=0.07)),
]
c = composite(c, layers, W, H)
save(c, 'landing-desktop')

# foreground form: pale textured felt that overlaps the base of the panels (separate layer, alpha)
FW, FH = 1600, 700
fg_path = smooth_path([(0.02, 0.995), (0.05, 0.66), (0.22, 0.40), (0.36, 0.52), (0.52, 0.30), (0.70, 0.56), (0.86, 0.66), (0.96, 0.86), (0.985, 0.995)], FW, FH)
m = mask_of(fg_path, FW, FH)
col = shade(m, FORM_PALE, FW, FH, dome=0.16, ambient=0.48, grain=0.06)
save(col, 'form-foreground', alpha=gaussian_filter(m, 1.1))

# ---- landing, mobile 390×844 @3x ----
W, H = 1170, 2532
c = wall(W, H, SAGE_WALL, lines=4, seed=5, xr=(0.85, 1.2), sway=0.04, bright=1.1)
P = lambda pts: smooth_path(pts, W, H)
layers = [
    (P([(-0.1, 0.70), (0.25, 0.62), (0.55, 0.68), (0.85, 0.60), (1.1, 0.66), (1.1, 1.05), (-0.1, 1.05)]), FORM_DEEP, dict(dome=0.08)),
    (P([(-0.1, 0.86), (0.30, 0.80), (0.62, 0.88), (1.1, 0.82), (1.1, 1.05), (-0.1, 1.05)]), FORM_MID, dict(dome=0.07)),
]
c = composite(c, layers, W, H)
save(c, 'landing-mobile')

# ---- app (dashboard) backdrop: calm centre, forms at the edges ----
W, H = 2880, 1800
c = wall(W, H, SAGE_WALL, lines=4, relief=0.4, seed=9, xr=(0.86, 1.2), sway=0.05, bright=1.3)
P = lambda pts: smooth_path(pts, W, H)
layers = [
    (P([(0.80, -0.06), (0.90, 0.08), (0.96, 0.24), (1.08, 0.30), (1.08, -0.06)]), FORM_DEEP, dict(dome=0.09)),
    (P([(-0.08, 0.90), (0.20, 0.84), (0.46, 0.92), (0.74, 0.86), (1.08, 0.90), (1.08, 1.08), (-0.08, 1.08)]), FORM_MID, dict(dome=0.06)),
    (P([(-0.06, 0.20), (0.03, 0.26), (0.04, 0.44), (-0.06, 0.50)]), FORM_MID, dict(dome=0.05)),
]
c = composite(c, layers, W, H)
save(c, 'app')

# dark variant of the app backdrop: same forms, deep grey-green
W, H = 2880, 1800
c = wall(W, H, hexc('#2A3430'), lines=4, relief=0.4, seed=9, xr=(0.86, 1.2), sway=0.05)
c = composite(c, [(l[0], b, l[2]) for l, b in zip(layers, [hexc('#33403A'), hexc('#2F3A35'), hexc('#2F3A35')])], W, H)
save(c, 'app-dark')

# ---- section bands (landing, below the hero) ----
# Bright wall so body text holds 4.5:1; forms gather on one side, the copy side stays calm.
W, H = 2880, 1500
P = lambda pts: smooth_path(pts, W, H)
c = wall(W, H, SAGE_WALL, lines=5, relief=0.5, seed=21, xr=(0.80, 1.2), sway=0.05, bright=1.3)
c = composite(c, [
    (P([(0.86, -0.06), (0.93, 0.18), (0.90, 0.40), (1.08, 0.52), (1.08, -0.06)]), FORM_MID, dict(dome=0.10)),
    (P([(0.70, 1.08), (0.80, 0.86), (0.94, 0.80), (1.08, 0.74), (1.08, 1.08)]), FORM_DEEP, dict(dome=0.08)),
], W, H)
save(c, 'band-right')

c = wall(W, H, SAGE_WALL, lines=5, relief=0.5, seed=23, xr=(-0.2, 0.18), sway=0.05, bright=1.3)
c = composite(c, [
    (P([(-0.08, 0.10), (0.05, 0.16), (0.08, 0.40), (0.02, 0.62), (-0.08, 0.66)]), FORM_MID, dict(dome=0.09)),
    (P([(-0.08, 0.86), (0.12, 0.80), (0.30, 0.90), (0.44, 1.08), (-0.08, 1.08)]), FORM_DEEP, dict(dome=0.08)),
], W, H)
save(c, 'band-left')

# the closing band: the same room at dusk, light text on it
c = wall(W, H, hexc('#3A4A43'), lines=6, relief=0.5, seed=25, xr=(0.62, 1.2), sway=0.06)
c = composite(c, [
    (P([(0.66, 1.08), (0.74, 0.70), (0.86, 0.56), (0.98, 0.62), (1.08, 0.50), (1.08, 1.08)]), hexc('#4A5C54'), dict(dome=0.10)),
    (P([(0.84, -0.06), (0.92, 0.20), (1.08, 0.30), (1.08, -0.06)]), hexc('#44564E'), dict(dome=0.08)),
], W, H)
save(c, 'band-close')
