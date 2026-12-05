#!/usr/bin/env python3
"""
Asset preprocessing for the Socrates avatar.  Re-runnable:

    python3 tools/preprocess_assets.py            # writes public/assets/
    python3 tools/preprocess_assets.py --debug    # also writes assets/work/debug_*.png

Input : assets/mapped/*.jpg   (verified names, see DECISIONS.md D1)
Output: public/assets/
          bust.webp          base bust, RGBA (alpha = cut-out)
          layers/<name>.webp  face-crop layers, RGB + soft mask in alpha
          flow.png           optical-flow fields (RG16 in two 8-bit PNG halves) for mouth layers
          depth.webp         synthetic depth/normal data for the 2.5D head turn
          backdrop.webp      16:9 pre-blurred backdrop
          manifest.json      crop box, layer list, sizes
Every JPEG is decoded exactly once into float32 and never re-encoded
(DECISIONS.md D6).  Originals are never copied to public/.
"""
import argparse, json, sys
from pathlib import Path
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "mapped"
WORK = ROOT / "assets" / "work"
OUT = ROOT / "public" / "assets"

MOUTH = ["mouth_eh", "mouth_ah", "mouth_fv", "mouth_ee", "mouth_oo", "mouth_rest_open", "mouth_mid", "mouth_o_soft"]
EYES = ["eyes_half", "eyes_closed", "eyes_look_left", "eyes_look_right", "eyes_look_up", "eyes_look_down"]
BROWS = ["brows_raised", "brows_furrowed", "brow_raise_left", "brow_raise_right"]
MOODS = ["talk_stern", "talk_smile", "stern", "smile_wry"]
EXPR = MOUTH + EYES + BROWS + MOODS          # images that register to base
TURNS = ["turn_left", "turn_right"]          # do not register; not used for compositing


def load(name):
    img = cv2.imread(str(SRC / f"{name}.jpg"), cv2.IMREAD_COLOR)
    if img is None:
        sys.exit(f"missing {name}.jpg")
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0


def to_gray(img):
    return cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)


def register(base, img):
    """ECC affine alignment of img onto base (sub-pixel; measured shifts <= 0.6 px)."""
    g0, g1 = to_gray(base), to_gray(img)
    g0 = cv2.GaussianBlur(g0, (0, 0), 1.2)
    g1 = cv2.GaussianBlur(g1, (0, 0), 1.2)
    warp = np.eye(2, 3, dtype=np.float32)
    crit = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-7)
    try:
        cc, warp = cv2.findTransformECC(g0, g1, warp, cv2.MOTION_AFFINE, crit, None, 5)
    except cv2.error:
        cc = 0.0
    h, w = base.shape[:2]
    out = cv2.warpAffine(img, warp, (w, h), flags=cv2.INTER_CUBIC + cv2.WARP_INVERSE_MAP,
                         borderMode=cv2.BORDER_REPLICATE)
    return out, float(cc), warp


def guided_filter(I, p, r, eps):
    """Single-channel guided filter (He et al.), box-filter implementation."""
    k = (2 * r + 1, 2 * r + 1)
    mI, mp = cv2.boxFilter(I, -1, k), cv2.boxFilter(p, -1, k)
    cov = cv2.boxFilter(I * p, -1, k) - mI * mp
    var = cv2.boxFilter(I * I, -1, k) - mI * mI
    a = cov / (var + eps)
    b = mp - a * mI
    return cv2.boxFilter(a, -1, k) * I + cv2.boxFilter(b, -1, k)


def cutout_alpha(base):
    """Bust alpha from a fitted smooth background model (the backdrop is a soft charcoal gradient)."""
    h, w = base.shape[:2]
    lab = cv2.cvtColor(base, cv2.COLOR_RGB2Lab)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn, yn = xx / w * 2 - 1, yy / h * 2 - 1
    feats = np.stack([np.ones_like(xn), xn, yn, xn * yn, xn * xn, yn * yn, xn ** 3, yn ** 3,
                      xn * xn * yn, xn * yn * yn, xn ** 4, yn ** 4], -1).reshape(-1, 12)
    # seed background: outer frame band
    bg = np.zeros((h, w), bool)
    bg[:40, :] = bg[:, :30] = bg[:, -30:] = True
    bg[-40:, :] = True
    resid = None
    for _ in range(6):
        idx = bg.reshape(-1)
        coef = np.linalg.lstsq(feats[idx], lab.reshape(-1, 3)[idx], rcond=None)[0]
        model = (feats @ coef).reshape(h, w, 3)
        d = lab - model
        # Marble is lighter and warm-tinted; the backdrop and its cast shadow are
        # neutral grey. Darkening alone therefore does not count as "bust".
        dl = np.maximum(d[..., 0], 0) + 0.35 * np.maximum(-d[..., 0], 0) * (np.hypot(d[..., 1], d[..., 2]) > 4.0)
        resid = np.sqrt(dl ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)
        bg = resid < 6.0
    soft = np.clip((resid - 4.0) / 10.0, 0, 1)            # soft ramp
    hard = (resid > 9.0).astype(np.uint8)
    hard = cv2.morphologyEx(hard, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    hard = cv2.morphologyEx(hard, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    n, lbl, stats, _ = cv2.connectedComponentsWithStats(hard)
    biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    hard = (lbl == biggest).astype(np.uint8)
    # fill interior holes
    inv = (1 - hard).astype(np.uint8)
    n, lbl, stats, _ = cv2.connectedComponentsWithStats(inv)
    for i in range(1, n):
        x, y, ww, hh, area = stats[i]
        if x > 0 and y > 0 and x + ww < w and y + hh < h:      # not touching the border
            hard[lbl == i] = 1
    # edge band: soft ramp inside a narrow band around the hard edge, guided by luminance
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))
    inner = cv2.erode(hard, k)
    outer = cv2.dilate(hard, k)
    band = (outer - inner).astype(bool)
    alpha = hard.astype(np.float32)
    alpha[band] = soft[band] * outer[band]
    alpha = np.where(inner > 0, 1.0, alpha)
    g = to_gray(base)
    alpha = np.clip(guided_filter(g, alpha.astype(np.float32), 4, 1e-3), 0, 1)
    alpha = np.where(inner > 0, 1.0, alpha)
    alpha = np.where(outer > 0, alpha, 0.0)
    # tiny contraction so no dark background halo survives
    alpha = np.clip((alpha - 0.12) / 0.80, 0, 1).astype(np.float32)
    return alpha, model


def defringe(base, alpha, bg_model_rgb=None):
    """Replace edge-pixel colour by nearby interior colour so no background halo remains."""
    h, w = alpha.shape
    solid = (alpha > 0.98).astype(np.uint8)
    interior = cv2.erode(solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    # push interior colours outward by repeated blurred normalised convolution
    col = base.copy()
    wgt = interior.astype(np.float32)
    acc = col * wgt[..., None]
    for sigma in (2, 4, 8, 16):
        num = cv2.GaussianBlur(acc, (0, 0), sigma)
        den = cv2.GaussianBlur(wgt, (0, 0), sigma)
        fill = num / np.maximum(den[..., None], 1e-4)
        use = (den > 1e-3)[..., None]
        edge = ((alpha < 0.98) & (alpha > 0.0))[..., None]
        col = np.where(edge & use, fill, col)
    return col



# ───────────────────────────── region masks ─────────────────────────────
# Region priors (in 1024-px source coordinates) were measured from the data at
# build time (see DECISIONS.md D23): where each group of images actually differs
# from the base.  They only *constrain* each layer's own measured difference.
CROP = dict(x=360, y=250, w=320, h=420)          # face crop that holds every layer
PRIOR_MOUTH = dict(cx=512, cy=562, hx=104, hy=92)
PRIOR_UPPER = dict(cx=522, cy=340, hx=142, hy=76)
# Measured from the second image set (DECISIONS.md D46).  Those edits re-drew the eyes in every
# image, so each layer is limited to the one feature it was made for.
PRIOR_EYES = [dict(cx=431, cy=346, hx=40, hy=28), dict(cx=592, cy=346, hx=38, hy=28)]
PRIOR_BROW_L = dict(cx=440, cy=292, hx=62, hy=32)     # viewer's left brow
PRIOR_BROW_R = dict(cx=595, cy=290, hx=58, hy=34)     # viewer's right brow
PRIORS = {"mouth": PRIOR_MOUTH, "upper": PRIOR_UPPER, "eyes": PRIOR_EYES, "brow_l": PRIOR_BROW_L, "brow_r": PRIOR_BROW_R}

# (output name, source image, region, dilate px, feather sigma, has flow)
# Layers with flow are morphed (warped as well as blended) and must come first.
LAYERS = [
    ("mouth_eh",   "mouth_eh",   "mouth", 12, 9, True),
    ("mouth_ah",   "mouth_ah",   "mouth", 12, 9, True),
    ("mouth_fv",   "mouth_fv",   "mouth", 12, 9, True),
    ("mouth_ee",   "mouth_ee",   "mouth", 12, 9, True),
    ("mouth_oo",   "mouth_oo",   "mouth", 12, 9, True),
    ("mouth_smile", "talk_smile", "mouth", 12, 9, True),
    ("mouth_stern", "talk_stern", "mouth", 12, 9, True),
    ("mouth_wry",  "smile_wry",  "mouth", 12, 9, True),
    ("mouth_rest", "mouth_rest_open", "mouth", 12, 9, True),
    ("mouth_mid",  "mouth_mid",  "mouth", 12, 9, True),
    ("mouth_osoft", "mouth_o_soft", "mouth", 12, 9, True),
    ("gaze_left",  "eyes_look_left",  "eyes", 6, 4, True),
    ("gaze_right", "eyes_look_right", "eyes", 6, 4, True),
    ("gaze_up",    "eyes_look_up",    "eyes", 6, 4, True),
    ("gaze_down",  "eyes_look_down",  "eyes", 6, 4, True),
    ("brows_raised",    "brows_raised",    "upper", 14, 10, False),
    ("brows_furrowed",  "brows_furrowed",  "upper", 14, 10, False),
    ("brow_left",   "brow_raise_left",  "brow_l", 10, 8, False),
    ("brow_right",  "brow_raise_right", "brow_r", 10, 8, False),
    ("eyes_half",   "eyes_half",   "upper", 10, 7, False),
    ("eyes_closed", "eyes_closed", "upper", 10, 7, False),
    ("stern_up",    "stern",       "upper", 14, 10, False),
    ("wry_up",      "smile_wry",   "upper", 14, 10, False),
]


def prior_mask(shape, pr, power=4.0):
    h, w = shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = (np.abs((xx - pr["cx"]) / pr["hx"]) ** power + np.abs((yy - pr["cy"]) / pr["hy"]) ** power)
    return np.clip(1.6 - 1.2 * r, 0, 1).astype(np.float32) ** 1.0   # 1 inside, soft edge


def hysteresis(d, hi, lo):
    seed = (d > hi).astype(np.uint8)
    grow = (d > lo).astype(np.uint8)
    n, lbl = cv2.connectedComponents(grow)
    keep = np.unique(lbl[seed > 0])
    keep = keep[keep > 0]
    return np.isin(lbl, keep)


def region_prior(shape, region):
    pr = PRIORS[region]
    if isinstance(pr, list):
        return np.maximum.reduce([prior_mask(shape, p) for p in pr])
    return prior_mask(shape, pr)


def layer_mask(diff, region, dil, sigma):
    shape = diff.shape
    prior = region_prior(shape, region)
    m = hysteresis(diff, 11.0, 4.5) & (prior > 0.5)
    m = m.astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    # fill small holes
    inv = 1 - m
    n, lbl, st, _ = cv2.connectedComponentsWithStats(inv)
    for i in range(1, n):
        if st[i, cv2.CC_STAT_AREA] < 400:
            m[lbl == i] = 1
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * dil + 1, 2 * dil + 1)))
    m = cv2.GaussianBlur(m.astype(np.float32), (0, 0), sigma)
    return np.clip(m * 1.15, 0, 1) * prior


def colour_match(base, layer, mask):
    """Remove the low-frequency tone step between a layer and the base around its mask."""
    inner = (mask > 0.02).astype(np.uint8)
    ring = cv2.dilate(inner, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (121, 121))).astype(np.float32) \
        - cv2.dilate(inner, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (29, 29))).astype(np.float32)
    ring = np.clip(ring, 0, 1)
    diff = (layer - base) * ring[..., None]
    num = cv2.GaussianBlur(diff, (0, 0), 18)
    den = cv2.GaussianBlur(ring, (0, 0), 18)[..., None]
    corr = np.where(den > 1e-3, num / np.maximum(den, 1e-3), 0.0)
    corr = np.clip(corr, -0.06, 0.06)
    return np.clip(layer - corr, 0, 1)


# Iris centres in the base and how far the iris slides in the sideways-look images, measured by
# hand on a 5-px grid.  DIS cannot follow a smooth stone iris that far (it gave a double pupil
# half-way), so these two layers get an analytic flow: the iris slides inside the eye opening.
IRIS = [(434, 353), (592, 353)]
GAZE_SHIFT = {"gaze_left": (-9.5, 0.0), "gaze_right": (13.0, 0.0)}


def iris_flow(shape, d, x0, y0):
    """Flow fields (base->layer, layer->base) for an iris translated by d inside each eye opening."""
    h, w = shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    wgt = np.zeros((h, w), np.float32)
    for cx, cy in IRIS:
        mx, my = cx - x0 + d[0] / 2, cy - y0 + d[1] / 2           # half-way point of the slide
        rx, ry = 19 + abs(d[0]) / 2, 12 + abs(d[1]) / 2
        r = np.sqrt(((xx - mx) / rx) ** 2 + ((yy - my) / ry) ** 2)
        wgt = np.maximum(wgt, 1 - np.clip((r - 1.0) / 0.6, 0, 1) ** 2 * (3 - 2 * np.clip((r - 1.0) / 0.6, 0, 1)))
    f = np.dstack([wgt * d[0], wgt * d[1]]).astype(np.float32)
    return f, -f


# Open-mouth layers: deepen the shadow inside the opening so it reads as open from the back of a
# classroom (DECISIONS.md D50).  Only pixels that are dark in the layer *and* much darker than the
# base at the same place (the gap between the lips) are touched; teeth and lips are unchanged.
DEEPEN = {"mouth_mid": 0.55, "mouth_ah": 0.6, "mouth_eh": 0.6, "mouth_rest": 0.55, "mouth_osoft": 0.55,
          "mouth_ee": 0.6, "mouth_oo": 0.6, "mouth_smile": 0.7}


def deepen_opening(base, layer, mask, factor):
    lb, ll = to_gray(base), to_gray(layer)
    gap = np.clip((lb - ll - 0.10) / 0.15, 0, 1) * np.clip((0.42 - ll) / 0.15, 0, 1) * (mask > 0.3)
    gap = cv2.GaussianBlur(gap.astype(np.float32), (0, 0), 1.2)
    return layer * (1 - (1 - factor) * gap[..., None])


def dis_flow(a_rgb, b_rgb):
    """Dense flow a -> b with DIS (a(p) ~ b(p + flow))."""
    ga = (np.clip(to_gray(a_rgb), 0, 1) * 255).astype(np.uint8)
    gb = (np.clip(to_gray(b_rgb), 0, 1) * 255).astype(np.uint8)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    dis.setFinestScale(0)
    dis.setPatchSize(12)
    dis.setPatchStride(4)
    return dis.calc(ga, gb, None)



def save_webp(path, arr, quality=92, lossless=False):
    from PIL import Image
    arr8 = (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
    mode = "RGBA" if arr8.shape[-1] == 4 else ("RGB" if arr8.ndim == 3 else "L")
    Image.fromarray(arr8, mode).save(path, "WEBP", quality=quality, method=6, lossless=lossless,
                                     alpha_quality=100, exact=True)


def save_png(path, arr8):
    from PIL import Image
    Image.fromarray(arr8, "RGBA").save(path, optimize=True)


def encode_flow(f, g, fade):
    """Two flow fields (pixels) -> one RGBA8: RG = base->layer, BA = layer->base. 0 px = 128."""
    out = np.zeros(f.shape[:2] + (4,), np.uint8)
    lim = 31.0
    for k, fld in enumerate((f, g)):
        fld = np.clip(fld * fade[..., None], -lim, lim)
        out[..., 2 * k:2 * k + 2] = np.round((fld / lim * 0.5 + 0.5) * 255).astype(np.uint8)
    out = np.clip(out, 1, 255)
    return out


def make_depth(alpha, base):
    """Synthetic depth for the 2.5D head turn: dome from the cut-out, relief from luminance."""
    h, w = alpha.shape
    dt = cv2.distanceTransform((alpha > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
    dome = np.clip(dt / 170.0, 0, 1)
    dome = np.sqrt(1 - (1 - dome) ** 2)
    lum = cv2.GaussianBlur(to_gray(base), (0, 0), 7)
    lum = (lum - lum[alpha > 0.5].mean()) / (lum[alpha > 0.5].std() + 1e-6)
    relief = np.clip(0.5 + 0.12 * lum, 0, 1)
    depth = np.clip(0.8 * dome + 0.2 * relief * dome, 0, 1)
    yy = np.arange(h, dtype=np.float32)[:, None]
    head = np.clip(1.0 - 0.65 * np.clip((yy - 700) / 180, 0, 1), 0, 1)   # shoulders turn less
    depth = depth * head
    return cv2.GaussianBlur(depth, (0, 0), 2.0) * (alpha > 0.02)


def make_backdrop(bd):
    """16:9 crop, upscaled and softly blurred (depth-of-field), exported at 1600x900."""
    h, w = bd.shape[:2]
    ch = int(w * 9 / 16)
    y0 = int(h * 0.22)
    crop = bd[y0:y0 + ch, :]
    big = cv2.resize(crop, (1600, 900), interpolation=cv2.INTER_LANCZOS4)
    return cv2.GaussianBlur(big, (0, 0), 5.5)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--debug", action="store_true")
    args = ap.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    (OUT / "layers").mkdir(parents=True, exist_ok=True)
    base = load("base")
    alpha, _ = cutout_alpha(base)
    lab0 = cv2.cvtColor(base, cv2.COLOR_RGB2Lab)

    # bust: defringed base colour + cut-out alpha
    col = defringe(base, alpha)
    bust = np.dstack([col, alpha])
    save_webp(OUT / "bust.webp", bust, quality=93)
    save_webp(OUT / "depth.webp", make_depth(alpha, base), lossless=True)
    save_webp(OUT / "backdrop.webp", make_backdrop(load("backdrop_court")), quality=86)

    C = CROP
    sl = (slice(C["y"], C["y"] + C["h"]), slice(C["x"], C["x"] + C["w"]))
    manifest_layers = []
    report = []
    for name, src, region, dil, sig, has_flow in LAYERS:
        aligned, cc, _ = register(base, load(src))
        lab = cv2.cvtColor(aligned, cv2.COLOR_RGB2Lab)
        d = cv2.GaussianBlur(np.sqrt(((lab - lab0) ** 2).sum(-1)).astype(np.float32), (0, 0), 2)
        m = layer_mask(d, region, dil, sig)
        lay = colour_match(base, aligned, m)
        lay_for_flow = lay
        if name in DEEPEN:
            lay = deepen_opening(base, lay, m, DEEPEN[name])
        save_webp(OUT / "layers" / f"{name}.webp", np.dstack([lay[sl], m[sl]]), quality=92)
        entry = {"name": name, "region": "upper" if region.startswith("brow") else region, "file": f"layers/{name}.webp"}
        if has_flow:
            if name in GAZE_SHIFT:
                f, g = iris_flow(m[sl].shape, GAZE_SHIFT[name], C["x"], C["y"])
            else:
                f = dis_flow(base[sl], lay_for_flow[sl])        # base -> layer
                g = dis_flow(lay_for_flow[sl], base[sl])        # layer -> base
                f = cv2.GaussianBlur(f, (0, 0), 2.0)
                g = cv2.GaussianBlur(g, (0, 0), 2.0)
            fade = np.clip(m[sl] * 2.5, 0, 1)
            save_png(OUT / "layers" / f"{name}.flow.png", encode_flow(f, g, fade))
            entry["flow"] = f"layers/{name}.flow.png"
            report.append(f"{name}: flow max {np.abs(f * fade[..., None]).max():.1f}px")
        manifest_layers.append(entry)
        report.append(f"{name}: ecc {cc:.4f}, mask coverage {100 * (m[sl] > 0.5).mean():.1f}% of crop")
        if args.debug:
            np.save(WORK / f"layer_{name}.npy", np.dstack([lay[sl], m[sl]]).astype(np.float32))
    flowed = [i for i, l in enumerate(manifest_layers) if "flow" in l]
    assert flowed == list(range(len(flowed))), "layers with flow must come first"
    ys, xs = np.where(alpha > 0.5)
    manifest = {
        "version": 1,
        "bust": {"file": "bust.webp", "depth": "depth.webp", "size": [1024, 1024],
                 "bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
                 "pivot": [512, 960]},
        "crop": CROP,
        "flowLimit": 31.0,
        "backdrop": {"file": "backdrop.webp", "size": [1600, 900]},
        "layers": manifest_layers,
        "anchors": {"mouth": [512, 562], "eyeL": [455, 348], "eyeR": [570, 348], "brow": [522, 320]},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print("\n".join(report))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
