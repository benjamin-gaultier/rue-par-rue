"""A 3D massing model of a small area as it stood in 1836 (prototype).

Two kinds of buildings go into the model:

* Buildings that were already standing in 1836 and still stand today. APUR
  publishes every Paris building with its construction period and median
  height, measured from aerial surveys. Periods "before 1800" and "1801-1850"
  give us real footprints and real heights.
* Buildings that have since disappeared. We extrude the Vasserot cadastre
  parcels (1810-1836) that no surviving building covers. Vasserot's block
  atlas colours the built part of each parcel apart from its yards; ALPAGE
  vectorised it (layer BATI), and a house stands on that built part. A
  footprint traced from the house's own sheet (rpr trace) is finer and comes
  first. Where the atlas says nothing, the whole parcel is used, with a ring
  around a courtyard on the big ones. Heights are estimated, so these are
  labelled as a reconstruction. The year each house came down comes from the
  works that removed it (rpr.sources.clearances).

Output: web/public/data/3d/<area>-1836.geojson
"""

from __future__ import annotations

import hashlib
import json
import urllib.parse
from pathlib import Path
from typing import Any, Callable

from rpr import net, paths
from rpr.areas import AREAS, area_file, manifest_file  # AREAS: other modules import it from here
from rpr.sources import arcole1837


# APUR roof codes (c_forme_toit): 1 flat, 2 two-pitch tile, 3 two-pitch small-scale,
# 4 brisis-terrasson (the Paris mansard). Materials (c_toiture_mat): T tile,
# M mineral, V planted, A other (mostly zinc).
ROOF_SHAPES = {1: "flat", 2: "gable", 3: "gable", 4: "mansard"}
ROOF_MATERIALS = {"T": "tile", "M": "mineral", "V": "planted", "A": "zinc"}

VASSEROT_DRUID = "qr091wq2775"
VASSEROT_STEM = "Vasserots_parcelles2_v"
VASSEROT_EPSG = 27561  # NTF (Paris) / Lambert Nord France, as in the .prj
STACKS = "https://stacks.stanford.edu/file/druid:{druid}/{name}"
# The block atlas as vectors: one polygon per built or open part of a parcel.
ATLAS_DRUID = "kk239hv5615"
ATLAS_STEM = "BATI"
ATLAS_BUILT = 1  # field BATI: 1 built, 2 yard or garden, 3 not sorted (the Palais)
ATLAS_YARD = 2
# The atlas speaks for a parcel when its built and open parts cover this share of it.
ATLAS_COVERAGE = 0.9
# Built scraps smaller than this are drawing slivers, not buildings.
ATLAS_MIN_PART_M2 = 4.0

APUR_QUERY = "https://carto2.apur.org/apur/rest/services/OPENDATA/EMPRISE_BATIE_PARIS/MapServer/0/query"
APUR_PERIODS = {
    1: "before 1800",
    2: "1801–1850",
    3: "1851–1914",
    5: "1915–1939",
    6: "1940–1967",
    7: "1968–1975",
    8: "1976–1981",
    9: "1982–1989",
    10: "1990–1999",
    11: "2000 and later",
    12: "2008 and later",
    99: "undated",
}
STANDING_IN_1836 = {1, 2}
# First year each APUR period class can appear on the 3D time slider.
PERIOD_FROM = {1: 1700, 2: 1801, 3: 1851, 5: 1915, 6: 1940, 7: 1968, 8: 1976, 9: 1982, 10: 1990, 11: 2000, 12: 2008}
# Most of the medieval Cité was cleared in the 1860s. Streets, vehicles and
# greenery still switch from the old to the modern network in this year; each
# house has its own year from rpr.sources.clearances.
DEMOLISHED_BY = 1860
# A tall, compact building is a tower: flat top, landmark style.
TOWER_M = 40.0
TOWER_MAX_M2 = 600.0

# A parcel counts as still built if surviving buildings cover this share of it.
SURVIVOR_COVERAGE = 0.35
# Typical Cité house in the 1830s: four to six storeys.
EST_HEIGHT = (12.0, 19.0)
MIN_PARCEL_M2 = 12
# Parcels larger than this held courtyards and gardens: build a ring of
# street-facing buildings this deep instead of a solid block.
RING_ABOVE_M2 = 400
RING_DEPTH_M = 9
HOUSE_M = 9.0  # typical frontage and depth of an old Paris house lot
SPLIT_ABOVE_M2 = 160.0
# How the houses of a parcel are told apart (property "lots" of each house).
LOTS_ATLAS = "atlas"  # the block atlas draws the parcel's buildings apart
LOTS_DOORS = "doors"  # cut square to the street between the 1836 house numbers: reasoned
LOTS_ONE_DOOR = "one door"  # one street number in 1836, so one house
LOTS_RULE = "rule"  # no source: lots of about HOUSE_M
# Two numbers closer than this are one door ("12" and "12 bis" drawn together).
DOOR_MIN_GAP_M = 2.0
# A parcel with one number is one house only up to this length: the longest
# house traced from its own sheet on the Cité is 47 m long. Past it, one
# number more likely stands for a works or an institution of several buildings.
ONE_HOUSE_MAX_M = 50.0
# Shrink every footprint a little so neighbouring buildings read separately.
INSET_M = 0.3
OPEN_SPACE_CODES = ("2P", "2M")  # Vasserot reliability codes used for squares and markets
OPEN_SPACE_WORDS = ("place", "parvis", "marché", "marche", "champ", "cour ", "jardin", "square", "quai", "pont")


def fix_text(value: object) -> str:
    """The shapefile's names are UTF-8 read as Latin-1."""
    text = str(value or "")
    try:
        return text.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text


def is_open_space(rec: dict) -> bool:
    code = str(rec.get("CODE_FIAB") or "")
    name = fix_text(rec.get("NOM_CODE2")).lower()
    if code.startswith(OPEN_SPACE_CODES):
        return True
    return bool(name) and not rec.get("NUM_ILOT") and any(w in name + " " for w in OPEN_SPACE_WORDS)


def estimated_height(key: str) -> float:
    """Deterministic pseudo-random height, so the model is stable between runs."""
    h = int(hashlib.sha1(key.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    lo, hi = EST_HEIGHT
    return round(lo + h * (hi - lo), 1)


from rpr.sources.vasserot_plans import MATCH_LATER as LATER_MATCH  # noqa: E402


def load_traced(area: str, to_metric) -> dict[str, dict]:
    """Traced footprints by parcel id (see rpr.sources.vasserot_plans), cleaned up."""
    from shapely.geometry import Polygon, MultiPolygon, shape
    from shapely.ops import transform

    path = area_file(area, "traced")
    if not path.exists():
        return {}
    out = {}
    for f in json.loads(path.read_text(encoding="utf-8"))["features"]:
        g = transform(to_metric, shape(f["geometry"]))
        # Close hairline gaps, drop specks and pinholes left by unwashed patches.
        g = g.buffer(0.4, join_style="mitre").buffer(-0.4, join_style="mitre")
        parts = []
        for p in getattr(g, "geoms", [g]):
            if p.area < 4:
                continue
            holes = [h for h in p.interiors if Polygon(h).area >= 6]
            parts.append(Polygon(p.exterior, holes))
        if not parts:
            continue
        geom = MultiPolygon(parts) if len(parts) > 1 else parts[0]
        # One sheet can cover two parcels ("PA7559+PA7558"): each parcel gets
        # the footprint, and the model clips it to the parcel.
        # Several sheets for one parcel: a sheet found by its 1836 address comes
        # before one found through a later address (drawn after the street was
        # renamed, perhaps after the house changed), then the best fit.
        rank = (f["properties"].get("match") != LATER_MATCH, f["properties"]["iou"])
        for parcel in f["properties"]["parcel"].split("+"):
            prev = out.get(parcel)
            if prev and prev["rank"] >= rank:
                continue
            out[parcel] = {
                "geometry": geom.simplify(0.15, preserve_topology=True),
                "address": f["properties"]["address"],
                "plan_url": f["properties"]["url"],
                "iou": f["properties"]["iou"],
                "rank": rank,
            }
    return out


def _cut(footprint, angle: float, origin, cells, min_area: float) -> list:
    """Cut a footprint turned by -angle into `cells` (boxes), and turn the lots back.

    Slivers smaller than `min_area` join the neighbouring lot they touch most.
    """
    from shapely import affinity
    from shapely.geometry import Polygon

    flat = affinity.rotate(footprint, -angle, origin=origin)
    lots, slivers = [], []
    for cell in cells:
        piece = flat.intersection(cell)
        for part in getattr(piece, "geoms", [piece]):
            if isinstance(part, Polygon) and not part.is_empty:
                (lots if part.area >= min_area else slivers).append(part)
    for s in slivers:
        best = max(range(len(lots)), key=lambda k: lots[k].buffer(0.01).intersection(s).area, default=None)
        if best is not None and lots[best].buffer(0.01).intersects(s):
            merged = lots[best].union(s.buffer(0.01)).buffer(-0.01)
            if merged.geom_type == "Polygon":
                lots[best] = merged
    return inset_lots([affinity.rotate(lot, angle, origin=origin) for lot in lots], min_area)


def inset_lots(lots: list, min_area: float = 8.0) -> list:
    """Shrink each lot by 10 cm so neighbouring houses read apart; drop those left too small."""
    out = []
    for lot in lots:
        lot = lot.buffer(-0.1, join_style="mitre").simplify(0.1, preserve_topology=True)
        if lot.geom_type == "Polygon" and lot.area >= min_area:
            out.append(lot)
    return out


def long_side(geom) -> float:
    """Length of the long side of a geometry's smallest enclosing rectangle."""
    import math

    xy = list(geom.minimum_rotated_rectangle.exterior.coords)
    return max((math.dist(xy[i], xy[i + 1]) for i in range(len(xy) - 1)), default=0.0)


def split_houses(footprint, size: float = HOUSE_M, min_area: float = 8.0) -> list:
    """Cut a metric footprint into lots of about `size` metres along its own axes.

    This is a rule, not a source: house_lots uses it only where nothing
    tells the houses apart. Footprints under SPLIT_ABOVE_M2 stay whole.
    """
    import math

    from shapely import affinity
    from shapely.geometry import box

    if footprint.area < SPLIT_ABOVE_M2:
        return [footprint]
    rect = footprint.minimum_rotated_rectangle
    xy = list(rect.exterior.coords)
    edges = [(xy[i], xy[i + 1]) for i in range(4)]
    (ax, ay), (bx, by) = max(edges, key=lambda e: math.dist(*e))
    angle = math.degrees(math.atan2(by - ay, bx - ax))
    c = footprint.centroid
    x0, y0, x1, y1 = affinity.rotate(footprint, -angle, origin=c).bounds
    nx = max(1, round((x1 - x0) / size))
    ny = max(1, round((y1 - y0) / size))
    sx, sy = (x1 - x0) / nx, (y1 - y0) / ny
    cells = [box(x0 + i * sx, y0 + j * sy, x0 + (i + 1) * sx, y0 + (j + 1) * sy) for i in range(nx) for j in range(ny)]
    return _cut(footprint, angle, c, cells, min_area) or [footprint]


def street_doors(doors: list) -> list:
    """The doors of the parcel's busiest street, one point per door.

    `doors` is a list of (street name, metric point): the parcel's 1836
    numbers. A corner house numbered on two streets is still one house, so
    only the street with the most numbers counts.
    """
    by_street: dict[str, list] = {}
    for street, pt in doors:
        kept = by_street.setdefault(street, [])
        if all(pt.distance(q) >= DOOR_MIN_GAP_M for q in kept):
            kept.append(pt)
    return max(by_street.values(), key=len, default=[])


def split_between_doors(footprint, doors: list, min_area: float = 8.0) -> list:
    """Cut a metric footprint square to the street, halfway between its doors.

    `doors` are points along one street, one per house; the street runs
    through the two doors farthest apart. No source says where the party
    walls fall between two doors: halfway is a rule.
    """
    import math
    from itertools import combinations

    from shapely import affinity
    from shapely.geometry import box

    if len(doors) < 2:
        return [footprint]
    p, q = max(combinations(doors, 2), key=lambda e: e[0].distance(e[1]))
    angle = math.degrees(math.atan2(q.y - p.y, q.x - p.x))
    c = footprint.centroid
    xs = sorted(affinity.rotate(d, -angle, origin=c).x for d in doors)
    x0, y0, x1, y1 = affinity.rotate(footprint, -angle, origin=c).bounds
    cuts = [min(x0, xs[0]) - 1] + [(u + v) / 2 for u, v in zip(xs, xs[1:])] + [max(x1, xs[-1]) + 1]
    cells = [box(u, y0 - 1, v, y1 + 1) for u, v in zip(cuts, cuts[1:])]
    return _cut(footprint, angle, c, cells, min_area) or [footprint]


def house_lots(footprint, atlas: list | None, doors: list) -> tuple[list, str | None]:
    """The houses of one parcel's footprint, and how they were told apart.

    In order: the buildings the block atlas draws apart (`atlas`, from
    atlas_parts); a cut between the parcel's 1836 house numbers on one
    street (`doors`, see street_doors); one house where the parcel had one
    number; lots of HOUSE_M by rule. Returns the lots and a LOTS_* value, or
    None when a small footprint simply stays whole.
    """
    from shapely.geometry import Polygon

    if atlas and len(atlas) >= 2:
        pieces = []
        for part in atlas:
            clipped = part.intersection(footprint)
            pieces += [g for g in getattr(clipped, "geoms", [clipped]) if isinstance(g, Polygon)]
        pieces = inset_lots(pieces)
        if len(pieces) >= 2:
            return pieces, LOTS_ATLAS
    on_street = street_doors(doors)
    if len(on_street) >= 2:
        pieces = split_between_doors(footprint, on_street)
        if len(pieces) >= 2:
            return pieces, LOTS_DOORS
    if footprint.area < SPLIT_ABOVE_M2:
        return [footprint], None
    if doors and long_side(footprint) <= ONE_HOUSE_MAX_M:
        return [footprint], LOTS_ONE_DOOR
    pieces = split_houses(footprint)
    return pieces, (LOTS_RULE if len(pieces) >= 2 else None)


def atlas_parts(parcel, built: list, yards: list) -> list | None:
    """The buildings of a metric parcel as the block atlas draws them.

    `built` and `yards` are the atlas polygons near the parcel. Each built
    polygon stays a building of its own, even where it touches another: the
    atlas draws a line between them. Returns None when the atlas does not
    cover the parcel (the caller falls back on the parcel itself), and an
    empty list when it shows the parcel as all yard.
    """
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    near = [g for g in built if g.intersects(parcel)]
    inside = unary_union(near).intersection(parcel) if near else Polygon()
    open_part = unary_union([y for y in yards if y.intersects(parcel)]).intersection(parcel)
    if not parcel.area or (inside.area + open_part.area) / parcel.area < ATLAS_COVERAGE:
        return None
    parts, taken = [], Polygon()
    for g in sorted(near, key=lambda g: -g.intersection(parcel).area):
        piece = g.intersection(parcel).difference(taken)
        taken = taken.union(piece)
        parts += [p for p in getattr(piece, "geoms", [piece]) if isinstance(p, Polygon) and p.area >= ATLAS_MIN_PART_M2]
    return parts


def atlas_footprint(parcel, built: list, yards: list):
    """The built part of a metric parcel as the block atlas draws it, in one geometry (see atlas_parts)."""
    from shapely.geometry import MultiPolygon

    parts = atlas_parts(parcel, built, yards)
    if parts is None:
        return None
    return MultiPolygon(parts) if len(parts) != 1 else parts[0]


def load_atlas(cache: Path, bbox, to_metric, log: Callable[[str], Any]) -> tuple[list, list]:
    """Built and open polygons of the block atlas that touch the bbox, in metres."""
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import shape
    from shapely.ops import transform

    cache.mkdir(parents=True, exist_ok=True)
    for ext in ("shp", "shx", "dbf", "prj"):
        dest = cache / f"{ATLAS_STEM}.{ext}"
        if not dest.exists():
            size = net.download(STACKS.format(druid=ATLAS_DRUID, name=dest.name), dest, timeout=300)
            log(f"model3d: downloaded {dest.name} ({size / 1e6:.1f} MB)")
    to_wgs = Transformer.from_crs(VASSEROT_EPSG, 4326, always_xy=True).transform
    x0, y0, x1, y1 = bbox
    reader = shapefile.Reader(str(cache / f"{ATLAS_STEM}.shp"), encoding="latin-1")
    kind_at = [f[0] for f in reader.fields[1:]].index("BATI")
    built, yards = [], []
    for sr in reader.iterShapeRecords():
        if sr.shape.shapeType == 0 or not sr.shape.points:
            continue
        kind = int(sr.record[kind_at] or 0)
        if kind not in (ATLAS_BUILT, ATLAS_YARD):
            continue
        bx0, by0, bx1, by1 = sr.shape.bbox
        lon0, lat0 = to_wgs(bx0, by0)
        lon1, lat1 = to_wgs(bx1, by1)
        if lon1 < x0 or lon0 > x1 or lat1 < y0 or lat0 > y1:
            continue
        geom = transform(to_metric, transform(to_wgs, shape(sr.shape.__geo_interface__)))
        if not geom.is_valid:
            geom = geom.buffer(0)
        (built if kind == ATLAS_BUILT else yards).append(geom)
    return built, yards


def load_doors(bbox, to_metric, log: Callable[[str], Any]) -> dict[str, list]:
    """Vasserot's 1836 house numbers in the bbox, by parcel: {ID_ALPAGE: [(street, metric point)]}.

    ALPAGE links each number to its parcel (field ID_PARC).
    """
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import Point

    from rpr.sources import vasserot_plans  # imported here: it imports AREAS through this module's package

    to_wgs = Transformer.from_crs(VASSEROT_EPSG, 4326, always_xy=True).transform
    reader = shapefile.Reader(
        str(vasserot_plans.download_layer(vasserot_plans.ADDRESS_DRUID, vasserot_plans.ADDRESS_STEM, log)), encoding="latin-1"
    )
    fields = [f[0] for f in reader.fields[1:]]
    out: dict[str, list] = {}
    for sr in reader.iterShapeRecords():
        if sr.shape.shapeType == 0 or not sr.shape.points:
            continue
        rec = dict(zip(fields, sr.record))
        parcel = str(rec.get("ID_PARC") or "").strip()
        if not parcel:
            continue
        lon, lat = to_wgs(*sr.shape.points[0])
        if not (bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3]):
            continue
        out.setdefault(parcel, []).append((fix_text(rec.get("NOM_ENTIER")).strip().lower(), Point(*to_metric(lon, lat))))
    return out


def load_institutions(area: str) -> tuple[list[dict], set[str]]:
    """Traced institutions (python -m rpr institutions) and the parcels they replace."""
    from rpr.sources.institutions import INSTITUTIONS

    path = area_file(area, "institutions")
    if not path.exists():
        return [], set()
    features = json.loads(path.read_text())["features"]
    parcels = {p for cfg in INSTITUTIONS.values() for p in cfg["parcels"]}
    return features, parcels


def download_vasserot(cache: Path, log: Callable[[str], Any]) -> Path:
    cache.mkdir(parents=True, exist_ok=True)
    for ext in ("shp", "shx", "dbf", "prj"):
        dest = cache / f"{VASSEROT_STEM}.{ext}"
        if not dest.exists():
            size = net.download(STACKS.format(druid=VASSEROT_DRUID, name=dest.name), dest, timeout=300)
            log(f"model3d: downloaded {dest.name} ({size / 1e6:.1f} MB)")
    return cache / f"{VASSEROT_STEM}.shp"


def fetch_apur(bbox: tuple[float, float, float, float]) -> list[dict]:
    params = {
        "where": "1=1",
        "geometry": ",".join(str(v) for v in bbox),
        "geometryType": "esriGeometryEnvelope",
        "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "n_sq_eb,c_perconst,an_const,h_med,h_max,c_forme_toit,c_toiture_mat,c_tissu",
        "outSR": "4326",
        "f": "geojson",
        "resultRecordCount": "3000",
    }
    data = net.fetch_json(f"{APUR_QUERY}?{urllib.parse.urlencode(params)}", timeout=120)
    feats = data.get("features", [])
    if len(feats) >= 3000:
        raise RuntimeError("APUR query hit its 3000 record limit; use a smaller area")
    return feats


def make_dater(reader, fields: list[str], bbox, from_vasserot, to_l93, today: list, log: Callable[[str], Any]):
    """The year each house of the Cité came down (rpr.sources.clearances)."""
    from shapely.geometry import shape
    from shapely.ops import transform

    from rpr.sources import clearances

    parcels = {}
    for sr in reader.iterShapeRecords():
        rec = dict(zip(fields, sr.record))
        if rec.get("QUARTIER") not in clearances.CITE_QUARTERS or sr.shape.shapeType == 0 or not sr.shape.points:
            continue
        g = transform(to_l93, transform(from_vasserot, shape(sr.shape.__geo_interface__)))
        key = str(rec.get("ID_ALPAGE") or rec.get("IDENTIF") or sr.record.oid)
        parcels[key] = g if g.is_valid else g.buffer(0)
    return clearances.Dater(parcels, clearances.load_facilities(bbox, to_l93, log), clearances.load_addresses(bbox, to_l93), today)


def clearance_summary(counts: dict[str, int]) -> list[dict]:
    from rpr.sources import clearances

    return clearances.summary(counts)


def build(area: str, log: Callable[[str], Any] = print) -> dict:
    # Imported here so the rest of the pipeline keeps working without these extras.
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import MultiPolygon, box, mapping, shape
    from shapely.ops import transform, unary_union

    cfg = AREAS[area]
    bbox = cfg["bbox"]
    area_box = box(*bbox)
    focus_box = None
    if cfg.get("focus"):
        from rpr.sources.site import focus_area  # imported here: site imports AREAS from this module

        focus_box = focus_area(area)

    # Equal-area metres for coverage maths: Lambert 93.
    to_l93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
    from_vasserot = Transformer.from_crs(VASSEROT_EPSG, 4326, always_xy=True).transform

    # 1. Today's buildings (APUR). Those built before 1851 were standing in 1836.
    survivors, later, survivor_shapes, later_shapes = [], [], [], []
    for f in fetch_apur(bbox):
        p = f["properties"]
        if not f.get("geometry"):
            continue
        geom = shape(f["geometry"])
        if not geom.is_valid:
            geom = geom.buffer(0)
        metric_geom = transform(to_l93, geom)
        inset = metric_geom.buffer(-INSET_M * 0.6, join_style="mitre", mitre_limit=3.0).simplify(0.15, preserve_topology=True)
        if not inset.is_empty:
            geom = transform(Transformer.from_crs(2154, 4326, always_xy=True).transform, inset)
        height = p.get("h_med") or p.get("h_max")
        if not height:
            continue
        period = p.get("c_perconst")
        standing = period in STANDING_IN_1836
        built = p.get("an_const") or None
        start = built or PERIOD_FROM.get(period)
        feature = {
            "type": "Feature",
            "properties": {
                "kind": "standing" if standing else ("later" if start else "undated"),
                "height": round(float(height), 1),
                "height_max": round(float(p.get("h_max") or height), 1),
                "period": APUR_PERIODS.get(period, "unknown"),
                "built": built,
                "from": start if start else 1851,
                "source": "APUR building footprint and median height",
                "id": f"apur:{p.get('n_sq_eb')}",
                "roof": ROOF_SHAPES.get(p.get("c_forme_toit"), "flat"),
                "roof_material": ROOF_MATERIALS.get(p.get("c_toiture_mat"), "zinc"),
                # Remarkable buildings, and towers (Notre-Dame's are not tagged ER).
                "landmark": p.get("c_tissu") == "ER" or float(height) >= TOWER_M,
                "focus": bool(focus_box is not None and geom.intersects(focus_box)),
            },
            "geometry": mapping(geom),
        }
        if float(height) >= TOWER_M and metric_geom.area < TOWER_MAX_M2:
            feature["properties"]["roof"] = "flat"  # tower tops: terraces behind a balustrade
        if standing:
            survivors.append(feature)
            survivor_shapes.append(metric_geom)
        else:
            later.append(feature)
            later_shapes.append(metric_geom)
    survivor_union = unary_union(survivor_shapes) if survivor_shapes else None
    log(f"model3d: {len(survivors)} buildings standing in 1836 survive; {len(later)} were built later (APUR)")

    # 2. Vasserot parcels not covered by survivors: reconstructed.
    shp = download_vasserot(paths.REPO_ROOT / "pipeline" / "cache" / "vasserot", log)
    reader = shapefile.Reader(str(shp), encoding="latin-1")
    fields = [f[0] for f in reader.fields[1:]]
    reconstructed_shapes: list = []  # (metric footprint, last year standing)
    reconstructed, skipped = [], {"covered by a surviving building": 0, "too small": 0, "open space": 0, "institution": 0, "all yard in the block atlas": 0}
    from shapely.strtree import STRtree

    atlas_built, atlas_yards = load_atlas(paths.REPO_ROOT / "pipeline" / "cache" / "vasserot", bbox, to_l93, log)
    dater = make_dater(reader, fields, bbox, from_vasserot, to_l93, survivor_shapes + later_shapes, log)
    built_tree, yard_tree = STRtree(atlas_built), STRtree(atlas_yards)
    used_atlas = 0
    doors = load_doors(bbox, to_l93, log)
    lots_count: dict[str, int] = {}  # parcels by how their houses were told apart
    # Institutions traced from Verniquet's atlas replace the house lots of their parcels.
    institutions, institution_parcels = load_institutions(area)
    traced = load_traced(area, to_l93)
    used_traced = 0
    from_l93 = Transformer.from_crs(2154, 4326, always_xy=True).transform
    arcole, cut_back = arcole1837.band(), 0

    def feature(props: dict, metric_geom) -> dict:
        geom = transform(from_l93, metric_geom)
        focus = bool(focus_box is not None and geom.intersects(focus_box))
        return {"type": "Feature", "properties": props | {"focus": focus}, "geometry": mapping(geom)}

    for sr in reader.iterShapeRecords():
        if sr.shape.shapeType == 0 or not sr.shape.points:
            continue
        x0, y0, x1, y1 = sr.shape.bbox
        lon0, lat0 = from_vasserot(x0, y0)
        lon1, lat1 = from_vasserot(x1, y1)
        if lon1 < bbox[0] or lon0 > bbox[2] or lat1 < bbox[1] or lat0 > bbox[3]:
            continue
        geom = transform(from_vasserot, shape(sr.shape.__geo_interface__))
        if not geom.is_valid:
            geom = geom.buffer(0)
        if not geom.intersects(area_box):
            continue
        if institutions and sr.record[fields.index("ID_ALPAGE")] in institution_parcels:
            skipped["institution"] += 1
            continue
        metric = transform(to_l93, geom)
        if metric.area < MIN_PARCEL_M2:
            skipped["too small"] += 1
            continue
        if survivor_union is not None and metric.intersection(survivor_union).area / metric.area >= SURVIVOR_COVERAGE:
            skipped["covered by a surviving building"] += 1
            continue
        rec = dict(zip(fields, sr.record))
        if is_open_space(rec):
            skipped["open space"] += 1
            continue
        key = str(rec.get("ID_ALPAGE") or rec.get("IDENTIF") or sr.record.oid)
        trace = traced.get(key)
        footprint = metric.buffer(-INSET_M, join_style="mitre", mitre_limit=3.0)
        ring = False
        from_atlas = parts = None
        if trace is None:
            parts = atlas_parts(
                metric, [atlas_built[i] for i in built_tree.query(metric)], [atlas_yards[i] for i in yard_tree.query(metric)]
            )
            if parts is not None:
                from_atlas = parts[0] if len(parts) == 1 else MultiPolygon(parts)
        if trace is not None:
            footprint = trace["geometry"].intersection(footprint)
            used_traced += 1
        elif from_atlas is not None:
            footprint = from_atlas.intersection(footprint)
            if footprint.area < ATLAS_MIN_PART_M2:
                skipped["all yard in the block atlas"] += 1
                continue
            used_atlas += 1
        elif metric.area > RING_ABOVE_M2:
            inner = metric.buffer(-RING_DEPTH_M, join_style="mitre", mitre_limit=3.0)
            if not inner.is_empty and inner.area > 0.15 * metric.area:
                footprint = footprint.difference(inner)
                ring = True
        # Leave room for the surviving buildings that share the parcel.
        if survivor_union is not None:
            footprint = footprint.difference(survivor_union.buffer(INSET_M))
        footprint = footprint.simplify(0.15, preserve_topology=True)
        if footprint.is_empty:
            continue
        # A parcel may hold several houses, each with its own height: told
        # apart by the atlas or the 1836 numbers where they can, by rule where not.
        lots = None
        if trace is not None:
            pieces = [footprint]
        else:
            pieces, lots = house_lots(footprint, parts, doors.get(key, []))
            if lots:
                lots_count[lots] = lots_count.get(lots, 0) + 1
        last = 0  # the year the parcel's last house came down
        for n, piece in enumerate(pieces):
            house = key if len(pieces) == 1 else f"{key}:{n}"
            life = dater.date(key, piece, rec.get("QUARTIER"))
            props = {
                "kind": "reconstructed",
                "height": estimated_height(house),
                "period": "standing in 1836, since demolished",
                **life,
                "source": (
                    "Footprint traced from Vasserot's plan of the building; height estimated"
                    if trace is not None
                    else "Built part of the parcel in Vasserot's block atlas (1810–1836); height estimated"
                    if from_atlas is not None
                    else "Vasserot cadastre parcel (1810–1836); height estimated"
                ),
                "id": f"vasserot:{house}",
                "quartier": rec.get("QUARTIER") or None,
                "name": fix_text(rec.get("NOM_CODE2")) or None,
                "ring": ring,
                "traced": trace is not None,
                "atlas": from_atlas is not None,
                **({"lots": lots} if lots else {}),
                # Pre-Haussmann houses: pitched roofs, mostly tile.
                "roof": "gable",
                "roof_material": "tile",
                "landmark": False,
                **({k: trace[k] for k in ("address", "plan_url", "iou")} if trace else {}),
            }
            # The rue d'Arcole's widening of 1837 cut some houses back: the
            # whole house stands until then, its back part after.
            back = arcole1837.cut(key, piece, arcole)
            if back is not None:
                cut_back += 1
                note = arcole1837.TAKEN_NOTE if back.is_empty else arcole1837.FRONT_NOTE
                props |= {"until": arcole1837.YEAR, "until_basis": "reasoned", "until_note": note}
            elif arcole1837.crosses_kept(key, piece, arcole):
                props["until_note"] = f"{life.get('until_note', '')} {arcole1837.KEPT_NOTE}".strip()
            reconstructed.append(feature(props, piece))
            if back is not None and not back.is_empty:
                after = props | life | {"from": arcole1837.YEAR, "id": f"vasserot:{house}:{arcole1837.YEAR}", "part_of": f"vasserot:{house}"}
                after["until_note"] = f"{life.get('until_note', '')} {arcole1837.BACK_NOTE}".strip()
                reconstructed.append(feature(after, back))
            last = max(last, arcole1837.YEAR if back is not None and back.is_empty else life["until"])
        # A later building on the parcel appears only once its last house is gone.
        reconstructed_shapes.append((footprint, last))
    for f in institutions:
        p = f["properties"]
        metric = transform(to_l93, shape(f["geometry"])).buffer(-INSET_M, join_style="mitre", mitre_limit=3.0)
        if survivor_union is not None:
            metric = metric.difference(survivor_union.buffer(INSET_M))
        if metric.is_empty or metric.area < 20:
            continue
        geom = transform(from_l93, metric)
        reconstructed.append(
            {
                "type": "Feature",
                "properties": {
                    "kind": "reconstructed",
                    "height": p["height"],
                    "period": "standing in 1836, since demolished",
                    **({"from": p["from"]} if "from" in p else {}),
                    "until": p["until"],
                    "source": p["source"],
                    "id": p["id"],
                    "name": p["name"] + (" (sacked in 1831)" if p.get("ruin") else ""),
                    "institution": p["institution"],
                    "institution_style": p["style"],
                    "ruin": bool(p.get("ruin")),
                    "note": p["note"],
                    "traced": True,
                    "roof": "flat" if p.get("ruin") else "mansard",
                    "roof_material": "mineral" if p.get("ruin") else "zinc",
                    "landmark": False,
                    "focus": bool(focus_box is not None and geom.intersects(focus_box)),
                },
                "geometry": mapping(geom),
            }
        )
        reconstructed_shapes.append((metric, p["until"]))
    # A later building on the site of one that stood until year U would
    # overlap it for a few years: start it when the old one goes.
    if reconstructed_shapes:
        from shapely.strtree import STRtree

        tree = STRtree([g for g, _ in reconstructed_shapes])
        for f, g in zip(later, later_shapes):
            if not g.area:
                continue
            for i in tree.query(g):
                old, until = reconstructed_shapes[i]
                if f["properties"]["from"] < until and g.intersection(old).area / g.area > 0.2:
                    f["properties"]["from"] = until
    log(f"model3d: years of demolition: {dict(sorted(dater.counts.items()))}")
    log(f"model3d: {cut_back} houses cut back by the rue d'Arcole's widening of 1837")
    for (works, photo), n in sorted(dater.conflicts.items()):
        log(f"model3d: {n} houses that {works} removes earlier lie on a street {photo} shows; the works' date is kept")
    log(
        f"model3d: {len(reconstructed)} demolished buildings reconstructed "
        f"({used_traced} parcels with a traced footprint, {used_atlas} on the block atlas's built part); skipped {skipped}"
    )
    log(f"model3d: parcels by how their houses are told apart: {dict(sorted(lots_count.items()))}")

    features = survivors + later + reconstructed
    out = area_file(area, "model")
    out.parent.mkdir(parents=True, exist_ok=True)
    coll = {
        "type": "FeatureCollection",
        "metadata": {
            "area": cfg["name"],
            "bbox": bbox,
            "year": 1836,
            "standing": len(survivors),
            "later": len(later),
            "reconstructed": len(reconstructed),
            "traced": used_traced,
            "atlas": used_atlas,
            "lots": dict(sorted(lots_count.items())),
            "focus": cfg.get("focus"),
            "notes": "Reconstructed buildings stand on the built part of their parcel as Vasserot's block atlas draws it (a traced sheet first, the whole parcel where the atlas says nothing) and have estimated heights. On the Cité each disappears in the year of the works that removed it (until, with until_basis and until_note; see clearances); elsewhere, and where no source dates a house, in 1860 (until_basis: default). Houses the rue d'Arcole's widening of 1837 cut back stand whole until 1837, and their backs (from: 1837, part_of) after; see arcole1837. Later buildings appear from their APUR construction period.",
            "clearances": clearance_summary(dater.counts) + arcole1837.summary(cut_back),
        },
        "features": features,
    }
    text = json.dumps(coll, ensure_ascii=False, separators=(",", ":"))
    # Trim coordinate precision to about 1 cm.
    import re

    text = re.sub(r"(-?\d+\.\d{7})\d+", r"\1", text)
    out.write_text(text, encoding="utf-8")
    log(f"model3d: wrote {out.relative_to(paths.REPO_ROOT)} ({len(text) / 1e6:.1f} MB)")
    return {
        "file": manifest_file(area, "model"),
        "area": cfg["name"],
        "standing": len(survivors),
        "later": len(later),
        "reconstructed": len(reconstructed),
        "traced": used_traced,
        "atlas": used_atlas,
        "lots": dict(sorted(lots_count.items())),
        "license": "Vasserot parcels and block atlas buildings: ODbL (ALPAGE). APUR buildings: ODbL.",
    }
