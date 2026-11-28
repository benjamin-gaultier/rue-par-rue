"""Photo scenes: posed photographs made ready to dress the 3D model.

When a photo's camera is placed (pipeline/poses, rpr/cameras.py), the app
throws the photograph from that camera onto the model's walls, roofs and
ground. A photo with `dress` settings (pipeline/scenes.json) dresses the
whole model in the years around it: what it shows is the photo, the far side
of a symmetric building is the photo of its near side mirrored, and every
other surface is laid with patches (swatches) cut from it. This step prepares
what the app needs, from the photograph alone. It uses no generative model
and makes no new pixels: it cuts the picture out, marks where it must not be
painted, and cuts the swatches.

Output in web/public/data/3d/scenes/:
  <stem>.jpg       the picture, cut out by the camera's crop. A same-origin
                   copy: a WebGL texture needs one, and Paris Musées sends no
                   CORS headers.
  <stem>-mask.png  where the photo must not paint. Red: sky. Green: leaves
                   (colour photos only). Blue: boxes covered by hand, such as
                   a museum's label printed on the plate.
  <stem>-sw-<name>.jpg  a swatch, mirrored into a tile that repeats without seams
  index.json       photo id -> files, size, crop, the share of each mask, and
                   the dressing (years, sun, swatch sizes in metres, mirror)

The sky is the light, smooth part of the picture that touches its top edge.
Leaves are the green of an autochrome. Both are found by colour and texture
only, so they are approximate; the app shows the model there instead.

Only photos cleared for reuse get a scene (depth.derivable: the copy is a
derived work), and only when their camera is placed with a confidence of at
least MIN_CONFIDENCE: a badly placed camera paints walls with the wrong
houses. Boxes to cover are set by hand in pipeline/scenes.json.
"""

from __future__ import annotations

import io
import json
import math
from collections import deque
from pathlib import Path
from typing import Any, Callable

from rpr import net, paths
from rpr.sources.depth import derivable, stem_of

MIN_CONFIDENCE = 0.5
MAX_SIDE = 1600
WORK_SIDE = 480  # the masks are found at this size, then scaled up
SETTINGS_FILE = paths.REPO_ROOT / "pipeline" / "scenes.json"
COLOUR_MEDIA = {"autochrome"}


def crop_of(p: dict) -> list[float] | None:
    """The camera's crop as four shares, or None when the photo has no full camera."""
    c = p.get("camera_crop")
    if not c or p.get("camera_hfov") is None:
        return None
    vals = [float(v) for v in str(c).split(",")]
    return vals if len(vals) == 4 else None


def chosen(photos: list[dict]) -> list[dict]:
    """Photos that get a scene: a full camera placed well enough, and cleared for reuse."""
    out = []
    for f in photos:
        p = f["properties"]
        if crop_of(p) is None or (p.get("camera_confidence") or 0) < MIN_CONFIDENCE:
            continue
        if derivable(p):
            out.append(f)
    return out


def crop_box(w: int, h: int, crop: list[float]) -> tuple[int, int, int, int]:
    """The crop in pixels (left, top, right, bottom), inside the image."""
    x0, y0, x1, y1 = crop
    box = (round(x0 * w), round(y0 * h), round(x1 * w), round(y1 * h))
    left, top = max(0, box[0]), max(0, box[1])
    return left, top, max(left + 1, min(w, box[2])), max(top + 1, min(h, box[3]))


def load_settings(path: Path = SETTINGS_FILE) -> dict[str, dict]:
    """Per-photo settings set by hand: {"covers": [[x0, y0, x1, y1], ...]} in shares of the picture."""
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8")).get("photos", {})


# ------------------------------------------------------------------ masks


def _box_mean(a, r: int):
    """Mean over a (2r+1)² square, edges repeated (numpy only)."""
    import numpy as np

    p = np.pad(a, r, mode="edge")
    c = np.cumsum(np.cumsum(p, 0), 1)
    c = np.pad(c, ((1, 0), (1, 0)))
    n = 2 * r + 1
    return (c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]) / (n * n)


def _flood(allowed, seed):
    """The pixels of `allowed` connected (4-neighbours) to a pixel of `seed`."""
    import numpy as np

    h, w = allowed.shape
    out = seed & allowed
    q = deque(zip(*np.nonzero(out)))
    while q:
        y, x = q.popleft()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < h and 0 <= nx < w and allowed[ny, nx] and not out[ny, nx]:
                out[ny, nx] = True
                q.append((ny, nx))
    return out


def _fill_from_top(allowed):
    """The pixels of `allowed` connected to the top row."""
    import numpy as np

    seed = np.zeros_like(allowed)
    seed[0] = True
    return _flood(allowed, seed)


def _drop_small(mask, min_px: int):
    """Mask without its connected pieces smaller than min_px."""
    import numpy as np

    h, w = mask.shape
    seen = np.zeros_like(mask)
    keep = np.zeros_like(mask)
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        piece = [(y0, x0)]
        seen[y0, x0] = True
        q = deque(piece)
        while q:
            y, x = q.popleft()
            for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
                    piece.append((ny, nx))
        if len(piece) >= min_px:
            ys, xs = zip(*piece)
            keep[list(ys), list(xs)] = True
    return keep


def _grow(mask, r: int):
    import numpy as np

    return _box_mean(mask.astype(np.float32), r) > 1e-6


def sky_mask(rgb, colour: bool):
    """Sky: light and smooth, touching the top edge (rgb: float 0..1, H×W×3).

    A paper print's sky is nearly blank (texture about 0.005 here), so a pale
    wall beside it (0.05) is kept out. An autochrome's sky has the plate's
    grain (about 0.04) and is told from stone by its blue.
    """
    grey = rgb.mean(2)
    std = (_box_mean(grey**2, 2) - _box_mean(grey, 2) ** 2).clip(0, None) ** 0.5
    if colour:
        allowed = (grey > max(0.45, float(grey.max()) * 0.6)) & (std < 0.06) & (rgb[..., 2] - rgb[..., 0] > -0.02)
    else:
        allowed = (grey > max(0.45, float(grey.max()) * 0.65)) & (std < 0.025)
    sky = _fill_from_top(allowed)
    return ~_grow(~_grow(sky, 1), 1)  # close the grain left inside the sky


def leaves_mask(rgb):
    """Leaves of a colour photo: green, or dark beside green.

    Pieces that lie wholly in the bottom fifth are left out: there the dark
    green of an autochrome is shade on the ground, not trees.
    """
    import numpy as np

    mx, mn = rgb.max(2), rgb.min(2)
    val, sat = mx, (mx - mn) / np.maximum(mx, 1e-6)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    green = (g >= r - 0.01) & (g - b > 0.025) & (sat > 0.1) & (val > 0.08) & (val < 0.85)
    dark = (val < 0.22) & _grow(green, 3)
    m = green | dark
    m = ~_grow(~m, 1)  # drop single grains
    m = ~_grow(~_grow(m, 2), 2)  # close small holes
    m = _drop_small(m, max(30, m.size // 1000))
    high = np.zeros_like(m)
    high[: int(m.shape[0] * 0.8)] = True
    m = _flood(m, high)  # keep the pieces that reach above the bottom fifth
    # Take in the gaps between leaves (sky, trunks, dark shade), which would
    # otherwise be painted onto the wall behind as specks: dark pixels at a
    # tree's edge, and small holes inside it.
    m |= _grow(m, 4) & (val < 0.35)
    m |= ~m & ~_drop_small(~m, m.size // 400)
    return _grow(m, 1)


def covers_mask(h: int, w: int, covers: list[list[float]]):
    import numpy as np

    m = np.zeros((h, w), bool)
    for x0, y0, x1, y1 in covers:
        m[round(y0 * h) : round(y1 * h), round(x0 * w) : round(x1 * w)] = True
    return m


def masks(img, colour: bool, covers: list[list[float]]):
    """The mask image (RGB: sky, leaves, covered) at the picture's size, and the share of each."""
    import numpy as np
    from PIL import Image

    w, h = img.size
    s = min(1.0, WORK_SIDE / max(w, h))
    small = img.resize((max(1, round(w * s)), max(1, round(h * s))), Image.BILINEAR) if s < 1 else img
    rgb = np.asarray(small.convert("RGB"), dtype=np.float32) / 255
    sky = sky_mask(rgb, colour)
    leaves = leaves_mask(rgb) & ~sky if colour else np.zeros_like(sky)
    planes = [sky, leaves, covers_mask(*sky.shape, covers)]
    out = np.stack([p.astype(np.uint8) * 255 for p in planes], 2)
    full = Image.fromarray(out, "RGB").resize((w, h), Image.NEAREST)
    shares = {k: round(float(p.mean()), 4) for k, p in zip(("sky", "leaves", "covered"), planes)}
    return full, shares


# ------------------------------------------------------------------ dressing


def sun_vector(bearing: float, height: float) -> list[float]:
    """The direction towards the sun (x east, y north, z up)."""
    b, e = math.radians(bearing), math.radians(height)
    return [math.sin(b) * math.cos(e), math.cos(b) * math.cos(e), math.sin(e)]


def facing(s: dict) -> list[float]:
    """The normal of the surface a swatch was cut from: `faces` a bearing, `up` its upward part."""
    up = float(s.get("up", 0.0))
    side = math.sqrt(max(0.0, 1 - up * up))
    b = math.radians(float(s.get("faces", 0.0)))
    return [math.sin(b) * side, math.cos(b) * side, up]


def shade(n: list[float], sun: list[float]) -> float:
    """How lit a surface is under the photo's sun, from 0.42 in shade to 1 facing it. The app relights with the same rule."""
    return 0.42 + 0.58 * max(0.0, sum(a * b for a, b in zip(n, sun)))


def focal(hfov: float) -> float:
    """The focal length as a share of the picture's width."""
    return 0.5 / math.tan(math.radians(hfov) / 2)


def box_px(w: int, h: int, box: list[float]) -> tuple[int, int, int, int]:
    x0, y0 = round(box[0] * w), round(box[1] * h)
    return x0, y0, max(x0 + 1, round(box[2] * w)), max(y0 + 1, round(box[3] * h))


def swatch_tile(rgb, box: tuple[int, int, int, int], once_up: bool):
    """A patch of the photo made into a tile that repeats without seams.

    Dark specks smaller than a few pixels (people, posts, a lamp) are filled
    from around them. The patch is mirrored sideways, and also upside down
    unless it reads from the street up (a house front, a tower).
    """
    import numpy as np
    from PIL import Image, ImageFilter

    x0, y0, x1, y1 = box
    p = rgb[y0:y1, x0:x1].copy()
    med = np.asarray(Image.fromarray((p * 255).round().astype(np.uint8)).filter(ImageFilter.MedianFilter(7)), np.float32) / 255
    spot = _grow(p.mean(2) < med.mean(2) - 0.12, 1)
    p[spot] = med[spot]
    row = np.concatenate([p, p[:, ::-1]], 1)
    return row if once_up else np.concatenate([row, row[::-1]], 0)


def horizon_haze(rgb, sky) -> list[float] | None:
    """The colour of the sky near the horizon: the lowest quarter of the rows the sky reaches."""
    import numpy as np

    rows = np.nonzero(sky.any(1))[0]
    if not len(rows):
        return None
    low = rows.min() + 0.75 * (rows.max() - rows.min())
    pick = sky.copy()
    pick[: int(low)] = False
    return [round(float(v), 3) for v in rgb[pick].mean(0)]


def dress(pic, mask_img, camera: dict, d: dict, stem: str, out_dir: Path) -> dict:
    """Swatches and settings for dressing the whole model from one photo (see the app's photoscene.ts).

    Each swatch is cut from the photo, made into a tile and sized in metres
    from its distance to the camera. Nothing is drawn that the photo does not hold.
    """
    import numpy as np
    from PIL import Image

    w, h = pic.size
    rgb = np.asarray(pic.convert("RGB"), np.float32) / 255
    m = np.asarray(mask_img.convert("RGB").resize((w, h), Image.NEAREST)) > 127
    sun = sun_vector(float(d["sun"]["bearing"]), float(d["sun"]["height"]))
    fx = focal(float(camera["hfov"]))
    fy = fx * w / h
    out: dict[str, Any] = {"years": list(d["years"]), "sun": [round(v, 4) for v in sun], "swatches": {}}
    for name, s in d["swatches"].items():
        px = box_px(w, h, s["box"])
        once = bool(s.get("once_up"))
        tile = swatch_tile(rgb, px, once)
        file = f"{stem}-sw-{name}.jpg"
        Image.fromarray((tile * 255).round().astype(np.uint8), "RGB").save(out_dir / file, "JPEG", quality=90, optimize=True)
        if "tile_m" in s:
            tw = th = float(s["tile_m"])
        else:
            mpp = float(s["depth_m"]) / (fx * w)  # metres per pixel at that distance
            tw, th = tile.shape[1] * mpp, tile.shape[0] * mpp
        z0 = 0.0
        if s.get("z0") == "box":  # the height of the box's bottom edge on the wall
            z0 = float(camera.get("height") or 1.6) + float(s["depth_m"]) * (1 - px[3] / h - 0.5 + float(camera.get("shift") or 0)) / fy
        out["swatches"][name] = {
            "image": file,
            "tile_w": round(tw, 2),
            "tile_h": round(th, 2),
            "z0": round(z0, 1),
            "once_up": once,
            "shade": round(shade(facing(s), sun), 3),
        }
    haze = horizon_haze(rgb, m[..., 0])
    if haze:
        out["haze"] = haze
    if m[..., 1].any():  # lawns: the leaves' green, darker, as the prototype's garden
        out["lawn"] = [round(float(v) * 0.75, 3) for v in rgb[m[..., 1]].mean(0)]
    if "mirror" in d:
        out["mirror"] = {k: d["mirror"][k] for k in ("through", "bearing", "along", "across")}
    return out


def dress_files(entry: dict) -> list[str]:
    return [s["image"] for s in entry.get("dress", {}).get("swatches", {}).values()]


# ------------------------------------------------------------------ build


def prune(index: dict[str, dict], keep: set[str], out_dir: Path) -> list[str]:
    """Remove scenes of photos no longer chosen (camera moved below the bar, licence changed)."""
    gone = sorted(i for i in index if i not in keep)
    for i in gone:
        entry = index.pop(i)
        for name in [entry.get("image"), entry.get("mask"), *dress_files(entry)]:
            if name:
                (out_dir / name).unlink(missing_ok=True)
    return gone


def build(log: Callable[[str], Any] = print, rebuild: bool = False) -> dict:
    from PIL import Image

    photos = json.loads((paths.DATA_DIR / "photos.geojson").read_text(encoding="utf-8"))["features"]
    out_dir = paths.DATA_DIR / "3d" / "scenes"
    out_dir.mkdir(parents=True, exist_ok=True)
    index_path = out_dir / "index.json"
    index: dict[str, dict] = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else {}
    settings = load_settings()
    picked = chosen(photos)
    removed = prune(index, {f["properties"]["id"] for f in picked}, out_dir)
    if removed:
        log(f"scenes: removed {len(removed)}: {', '.join(removed)}")
    made = failed = 0
    for f in picked:
        p = f["properties"]
        crop = crop_of(p)
        covers = settings.get(p["id"], {}).get("covers", [])
        old = index.get(p["id"])
        if old and not rebuild and old.get("crop") == crop and old.get("covers", []) == covers and (out_dir / old["image"]).exists():
            continue
        stem = stem_of(p)
        try:
            raw = net.fetch_bytes(p.get("image") or p["thumb"], timeout=90, retries=5)
            img = Image.open(io.BytesIO(raw)).convert("RGB")
        except Exception as err:
            failed += 1
            log(f"scenes: {p['id']} image failed ({err})")
            continue
        pic = img.crop(crop_box(*img.size, crop))
        pic.thumbnail((MAX_SIDE, MAX_SIDE))
        mask, shares = masks(pic, p.get("media") in COLOUR_MEDIA, covers)
        pic.save(out_dir / f"{stem}.jpg", "JPEG", quality=88, optimize=True, progressive=True)
        mask.save(out_dir / f"{stem}-mask.png", optimize=True)
        index[p["id"]] = {
            "image": f"{stem}.jpg",
            "mask": f"{stem}-mask.png",
            "width": pic.size[0],
            "height": pic.size[1],
            "crop": crop,
            **({"covers": covers} if covers else {}),
            **shares,
        }
        made += 1
        log(f"scenes: {p['id']} {pic.size[0]}x{pic.size[1]}, sky {shares['sky']:.0%}, leaves {shares['leaves']:.0%}")
    # Dressing: worked out again on every run, from the saved picture and mask (no download).
    for f in picked:
        p = f["properties"]
        entry = index.get(p["id"])
        if not entry:
            continue
        d = settings.get(p["id"], {}).get("dress")
        old_files = set(dress_files(entry))
        entry.pop("dress", None)
        if d:
            camera = {"hfov": p["camera_hfov"], "shift": p.get("camera_shift"), "height": p.get("camera_height")}
            with Image.open(out_dir / entry["image"]) as pic, Image.open(out_dir / entry["mask"]) as mask:
                entry["dress"] = dress(pic, mask, camera, d, stem_of(p), out_dir)
            log(f"scenes: {p['id']} dresses the model in {d['years'][0]}-{d['years'][1]}, {len(d['swatches'])} swatches")
        for name in old_files - set(dress_files(entry)):
            (out_dir / name).unlink(missing_ok=True)
    index_path.write_text(json.dumps(index, sort_keys=True, indent=1) + "\n", encoding="utf-8")
    size = sum(q.stat().st_size for q in out_dir.glob("*") if q.suffix in (".png", ".jpg"))
    dressed = sum(1 for e in index.values() if "dress" in e)
    log(f"scenes: {made} new, {failed} failed, {len(index)} total, {dressed} dressing the model, {size / 1e6:.2f} MB")
    return {"count": len(index), "dressed": dressed, "failed": failed, "bytes": size, "min_confidence": MIN_CONFIDENCE}
