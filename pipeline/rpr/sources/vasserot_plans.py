"""Trace building footprints from Vasserot's ground-floor plans (1809-1854).

The Archives nationales publish one coloured sheet per building (Licence
Ouverte 2.0, dataset "Plans cadastraux des immeubles de Paris 1809-1856").
Built rooms carry a pink wash, walls are darker, courtyards are left white.

For each sheet we:
  1. find its parcel through the ALPAGE address points (street, number, quarter);
  2. segment the drawing into the whole property and its pink built part;
  3. register the drawing onto the ALPAGE parcel polygon: scale from the
     areas, rotation by search, scored by intersection over union (IoU);
  4. keep the built part, mapped into real coordinates, when the fit is good.

Everything uncertain is recorded on the output so the 3D model can say how
each footprint was obtained.
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable

from rpr import net, paths
from rpr.areas import AREAS, area_file

DATASET_API = "https://www.data.gouv.fr/api/1/datasets/plans-cadastraux-des-immeubles-de-paris-1809-1856/"
ADDRESS_DRUID = "pn650tp5621"
ADDRESS_STEM = "Num_Voies_Vasserot"
PARCEL_STEM = "Vasserots_parcelles2_v"
STACKS = "https://stacks.stanford.edu/file/druid:{druid}/{name}"
VASSEROT_EPSG = 27561

MIN_IOU = 0.72
# The ground a sheet's long side covers once fitted. On the Cité, 73 of the 77
# sheets traced from their wash cover 37-92 m (median 67 m). A reading of the
# ink walls that covers more has caught only part of the drawing, scaled up to
# fill the parcel (8240 and 8243, checked by eye, came out at 208 and 134 m).
MAX_INK_SHEET_M = 100.0
CACHE = paths.REPO_ROOT / "pipeline" / "cache" / "vasserot"

# An address point with no street name takes the name of a street still
# called the same today when it lies this close to that street's outline.
# On the place Dauphine, points 2 to 27 lie within 0.1 m; 28 to 31 lie 8 to
# 11 m off, on the stub renamed rue Henri-Robert in 1948, and stay unnamed.
NAME_FROM_OUTLINE_M = 2.0
OUTLINES_URL = (
    "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/denominations-emprises-voies-actuelles/"
    "exports/geojson?select=typo_min,ouverture,denomination,geo_shape&where="
)
OUTLINES_CREDIT = "Ville de Paris, Dénominations des emprises des voies actuelles (ODbL)"

# The plans' index adds a qualifier to some names to tell homonyms apart
# ("Sainte-Anne-en-la-Cité", "Harlay-au-Palais"); the address points do not.
QUALIFIER = re.compile(r" (?:en la cite|au palais)$")
MATCH_ADDRESS = "address"
MATCH_QUALIFIER = "street name without the index's qualifier"
MATCH_SPELLING = "street name spelled differently"
MATCH_OUTLINE = "unnamed address point on today's outline of the street"
MATCH_SECOND = "second address of the house in the plans' index"
MATCH_LATER = "later address noted on the house's sheet under its old street"

# Sheets whose scan in the index shows another house, read by eye. They are
# not traced: the drawing would land on the wrong parcel.
OTHER_HOUSE = {
    # Rue de Constantine n°11 (owner Regnard): the scan linked is a second
    # sheet of rue de Perpignan n°8 (owner Didier, "rue Constantine n°9").
    "8142": "rue de Perpignan n°8",
}

# The index corrects some numbers in brackets: "n°22 [en fait : 20]". The
# number written on the sheet is the cadastre's, and the correction is a later
# numbering: see the README for the count on the Cité. The correction is dropped.
CORRECTION = re.compile(r"\[\s*en fait[^\]]*\]", re.I)

STREET_KINDS = "rue|ruelle|quai|place|cour|impasse|passage|pont"

# The sheets are drawn at 1:200: of the 11,200 scale bars the index records,
# 8,400 are within a tenth of "15 cm / 30 m" (most of the others are 1:400).
USUAL_SCALE = 200.0
# A fit is kept when the scale it implies is 0.7 to 1.5 times the sheet's own.
# Because the fit takes its scale from the areas, a drawing of part of a
# parcel is blown up to fill it, and one of two parcels is shrunk to fit one.
# Measured from the paper sizes in the index, 87 of the 93 Cité sheets traced
# before this check came out at 1:152 to 1:284 (median 1:209: the scans keep a
# margin around the paper). The other six were at 1:119, 1:328 and 1:440 to 1:949.
SCALE_RATIO = (0.7, 1.5)
# The best overlap is not always the right way round: a near-square drawing
# overlaps a near-square parcel almost as well when turned. So the walls are
# also compared with the parcel's sides (`turn_between`). A wall counts when it
# runs straight for 2.5 m once kinks under 0.6 m are smoothed away.
TURN_SIMPLIFY_M = 0.6
TURN_MIN_SIDE_M = 2.5
# Of the 114 Cité fits made on overlap alone, half were turned under 2.7° and
# 94 were turned 6° or less. The 20 beyond were looked at one by one: all sat
# visibly askew. Such a fit is turned back (`straighten`), up to 20° either
# way, to the best overlap whose walls are within 3° of the parcel's sides, or
# failing that to the least turned. It is rejected when the overlap falls
# under MIN_IOU before the walls come within 6°.
MAX_TURN = 6.0
GOOD_TURN = 3.0
STRAIGHTEN_WITHIN = 20.0
# Some sheets draw only the built part and leave an open yard out: no boundary
# line closes it, so the property read is smaller than the parcel, and a fit
# that takes its size from the areas blows it up and falls under MIN_IOU. Such
# a sheet is fitted again at its own scale (`fit_inside`), the paper's long side
# over its length in the scan: of the 109 Cité fits that held on overlap, half
# came out 0.98 to 1.12 times that scale, nine in ten 0.9 to 1.27. The sizes
# tried are those; a best fit at either end is refused. The drawing is then
# placed where most of it falls inside the parcel, and kept when nearly all of
# it does, it covers most of the parcel, its walls run along most of the
# parcel's sides and those walls are turned no more than MAX_TURN. On the Cité,
# 31 sheets under MIN_IOU were tried and each fit looked at: the 10 kept sit on
# their parcel; of those just short, rue Haute-des-Ursins n°2 (covering 0.62)
# was misread, impasse Sainte-Marine n°2 sits askew (9.5°), rue Chanoinesse
# n°11 (a wing round a garden, covering 0.65) and rue des Marmousets n°3 (walls
# along 0.64: the parcel holds wings the sheet does not draw) look right but
# are left out.
# A fit rejected for its turn is tried the same way, since a drawing a little
# different from its parcel can settle askew when the fit takes its size from
# the areas. Of the 7 Cité sheets rejected so, rue Saint-Landry n°4 sits on its
# parcel at its own scale. The others were looked at: place Dauphine n°14, rue
# Cocatrix n°16 and rue des Marmousets n°17 draw another shape than the parcel
# (a rectangle on a slanted parcel, a long one on a squarish one); rue
# Chanoinesse n°6 and n°22 are read as the hull of a thin wash; rue du
# Milieu-des-Ursins n°1 falls just short (walls along 0.695 of the sides).
INSIDE_SCALES = (0.9, 0.95, 1.0, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3)
INSIDE_RES_M = 0.1
MIN_INSIDE = 0.9
MIN_COVERED = 0.7
MIN_ALONG = 0.7
INSIDE_TIE = 0.95
INSIDE_ATLAS_MARGIN = 0.05
INSIDE_ATLAS_OPEN = 0.1
ALONG_WITHIN_M = 0.75
# When the block atlas cannot tell which way round a drawing goes, its address
# point can: the house fronts the street its point stands on, and the sheets
# draw the street front at the bottom of the paper. A way is chosen when the
# drawing's bottom faces the point within FRONT_WITHIN degrees and every other
# way is off by more than FRONT_OTHERS. A point under FRONT_MIN_M from the
# drawing's centre says nothing.
FRONT_WITHIN = 45.0
FRONT_OTHERS = 90.0
FRONT_MIN_M = 1.0
# A fit placed on overlap whose bottom faces away from its address point is
# turned half round (`half_turn`) when the turned fit overlaps nearly as well.
# On the Cité, of 131 sheets traced before this check, 44 placed on overlap
# faced away by more than 90°, 35 of them by 165° to 180°: a near-rectangular
# drawing on a near-rectangular parcel, the street front on the yard. Turned
# half round, 32 face their point within 14° and lose at most 0.036 of their
# overlap; all 32 scans write the street they were matched by under the drawing.
HALF_TURN_TIE = 0.04
# A corner house's sheet writes one street under the drawing and the other
# beside it. A fit placed on overlap whose bottom faces none of its parcel's
# streets is turned by a quarter or half turn (`corner_turn`) when the turned
# fit overlaps within HALF_TURN_TIE and its bottom faces one street and its
# left or right side another, each within FRONT_WITHIN. On the Cité, of 18
# traced houses facing away from their point after `half_turn`, the scans of
# three write two streets so (rue de la Cité n°8, rue de Perpignan n°1 and
# n°11); the others write their street beside or above the drawing, or front
# one street (see the README).
# The side of the scan on which each traced sheet writes the street it was
# matched by, read by eye on 2026-12-04 from the 150 Cité sheets traced then.
# Most write it under the drawing. Some write it beside or above, and some
# scans are turned sideways, so the side is that of the scan, not of the
# writing. Plan 193 (quai des Orfèvres n°68) writes only its number, on the
# right. A sheet not read here is taken to write its street at the bottom.
# A fit whose written side faces away from its address point by more than
# FRONT_WITHIN is turned by a quarter or half turn (`label_turn`) when the
# turned fit overlaps within HALF_TURN_TIE and that side then faces the point
# within FRONT_WITHIN. `half_turn` and `corner_turn` assume the bottom, so they
# are tried only on sheets that write their street there.
WRITTEN_SIDES = {
    "bottom": (
        "35 36 38 39 40 58 59 61 94 95 104 108 109 111 113 139 140 141 142 177 178 181 182 183 185 186 187 "
        "188 189 190 191 192 248 8076 8077 8078 8079 8082 8086 8087 8088 8089 8090 8091 8092 8094 8100 8101 "
        "8102 8103 8105 8106 8109 8110 8112 8113 8114 8115 8117 8118 8120 8121 8122 8124 8129 8134 8136 8137 "
        "8145 8148 8149 8150 8156 8159 8161 8163 8166 8171 8172 8173 8174 8176 8177 8180 8181 8182 8183 8184 "
        "8198 8201 8202 8204 8205 8206 8207 8208 8209 8210 8211 8219 8221 8224 8225 8226 8227 8228 8229 8230 "
        "8231 8232 8234 8235 8237 8250 8251 8252 8262 8263 8264 8265 8266 8267 8269 8270 8271 8272 8273 8291 "
        "8292 8365 8366 8367 8372 8373"
    ),
    # Place Dauphine n°27 and n°24 (scans turned sideways), quai des Orfèvres
    # n°68 (sideways, its number only), rue Sainte-Croix n°2, 4 and 6 (the
    # Galley sheets), rue du Haut-Moulin n°10 (along its slanted side), rue de
    # Perpignan n°1 (rue des Marmousets, struck out, under the drawing).
    "right": "102 112 193 8167 8178 8268 8287 8288",
    # Place Dauphine n°12 (the quai des Lunettes on the right), quai de
    # l'Horloge n°81 (the Pont-Neuf under), rue de Constantine n°2 (matched by
    # its door on the ruelle des Deux-Ermites, written on the left), rue du
    # Haut-Moulin n°13 (the rue de la Lanterne under) and n°8/6.
    "left": "105 143 8162 8175 8179",
    # Written upside down above the drawing: quai des Orfèvres n°74 and n°76
    # (the place Dauphine under), rue de Harlay n°2.
    "top": "103 137 196",
}
WRITTEN_SIDE = {plan: side for side, plans in WRITTEN_SIDES.items() for plan in plans.split()}
# Degrees from the bottom of the sheet to each side, the way `front_off` turns.
SIDE_ANGLE = {"bottom": 0.0, "right": 90.0, "top": 180.0, "left": 270.0}
# Slides within 1% of the drawing's area of the best count as tied (`best_shift`).
SLIDE_TIE = 0.01


# ----------------------------------------------------------- addresses

def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def plan_street(adresse: str) -> tuple[str, str] | None:
    """'Paris - Marmousets (rue des) n°17' -> ('rue des marmousets', '17')."""
    m = re.match(r"Paris\s*-\s*(.+?)\s*\((.+?)\)\s*(?:n°\s*([\w\s\-]+))?$", written(adresse))
    if not m:
        return None
    name, kind, number = m.group(1), m.group(2), (m.group(3) or "").strip()
    number = re.split(r"[\s\-]", number)[0] if number else ""
    return norm(f"{kind} {name}"), number


def written(adresse: str) -> str:
    """The address as written on the sheet: 'n°22 [en fait : 20]' -> 'n°22', 'n°4 [BIS]' -> 'n°4 BIS'."""
    return re.sub(r"[\[\]]", "", CORRECTION.sub("", adresse)).strip()


def second_addresses(detail: str) -> list[tuple[str, list[str]]]:
    """Other addresses of the same house in the index's notes, as (street, numbers).

    'quartier : Cité ; et 3 rue des Deux-Ermites ; propriétaire : Aune'
    -> [('rue des deux ermites', ['3'])]. A corner house has a door on each
    street, so a house on a street opened or renumbered after the cadastre
    can still be found by its address on the side street. Notes with no
    number ("et rue Chanoinesse") and corrections ("en fait : 13 quai
    Napoléon") are not addresses to try.
    """
    out = []
    for note in detail.replace("\xa0", " ").split(";"):
        note = re.sub(r"\[.*?\]", "", note).strip()
        m = re.match(rf"et\s+(\d[\w\s]*?),?\s+((?:{STREET_KINDS})\b.+)$", note, re.I)
        if m:
            numbers = plan_numbers("n°" + m.group(1))
            if numbers:
                out.append((norm(m.group(2)), numbers))
    return out


def corrected_numbers(adresse: str) -> list[str]:
    """The numbers in the index's correction: 'n°22 [en fait : 28 bis]' -> ['28bis'], else []."""
    m = CORRECTION.search(adresse.replace("\xa0", " "))
    return plan_numbers("n°" + re.sub(r"^\[\s*en fait\s*:?", "", m.group(0)).rstrip("]")) if m else []


def later_addresses(detail: str) -> list[tuple[str, str]]:
    """The addresses a house took after 1836, from the index's notes on its sheet, as (street, number).

    The sheets drawn under a street's old name sometimes note the house's
    address once the street was renamed or renumbered: 'en fait : 27 rue de
    la Cité' on rue de la Juiverie n°17, 'et 8 rue de Constantine' on rue des
    Marmousets n°17. Read the other way, they give the 1836 address of a
    sheet drawn under the new name. A note with no number ('en fait : rue de
    la Cité') gives nothing.
    """
    out = []
    for note in detail.replace("\xa0", " ").split(";"):
        note = re.sub(r"\[.*?\]", "", note).strip()
        m = re.match(rf"(?:en fait\s*:?|et)\s+(\d[\w\s]*?),?\s+((?:{STREET_KINDS})\b.+)$", note, re.I)
        if m:
            for n in plan_numbers("n°" + m.group(1)):
                out.append((norm(m.group(2)), n))
    return out


def bare_street(street: str) -> str:
    """A street key without its articles: the notes write 'rue Constantine' and 'rue de Constantine'."""
    return re.sub(r"\s+", " ", re.sub(r"\b(?:de la|de l|du|des|de|d)\b", " ", norm(street))).strip()


def later_key(street: str, number: str) -> str:
    return f"{bare_street(street)}|{number.lower()}"


def concordance(plans: list["Plan"], known: set[str]) -> dict[str, tuple[str, tuple[str, ...]]]:
    """Later address -> the house's 1836 street and numbers, from the sheets' notes.

    Only addresses on streets the 1836 address points do not know count: on a
    street they know, 'et 4 rue des Trois-Canettes' is the house's other door
    in 1836, not a later address. An address two houses claim is left out.
    """
    seen: dict[str, set[tuple[str, tuple[str, ...]]]] = {}
    for p in plans:
        for street, n in p.later:
            if resolve_street(street, known)[0] is not None:
                continue
            seen.setdefault(later_key(street, n), set()).add((p.street, p.numbers))
    return {k: next(iter(v)) for k, v in seen.items() if len(v) == 1}


def concordance_match(p: "Plan", table: dict, index: dict[str, str], known: set[str]) -> list[str] | None:
    """Parcels for a sheet drawn under a later address, through the concordance.

    When the index corrects the sheet's number, only the corrected number is
    looked up: the notes on the old streets' sheets use that later numbering.
    Rue de la Cité n°33, corrected to 27, is drawn for the owner of rue de la
    Juiverie n°17 ('en fait : 27 rue de la Cité'); rue de Constantine n°22
    and n°26, corrected to 28 bis and 28, for the owner of rue de la
    Vieille-Draperie n°14 and n°12 ('en fait : 28 bis rue Constantine').
    """
    old = [table.get(later_key(p.street, n)) for n in (p.corrected or p.numbers)]
    if not old or any(o is None for o in old):
        return None
    pids: list[str] = []
    for street, olds in old:
        resolved, _ = resolve_street(street, known)
        found = match_parcels(resolved, list(olds), index) if resolved else None
        if not found:
            return None
        pids += [pid for pid in found if pid not in pids]
    return pids


def sheet_year(dates: str) -> int | None:
    """'1846' -> 1846; 'sans date' -> None."""
    m = re.search(r"\b(1[78]\d\d)\b", dates or "")
    return int(m.group(1)) if m else None


def sheet_long_cm(dimensions: str) -> float | None:
    """'35,7 x 22 cm' -> 35.7: the long side of the paper."""
    sizes = [float(v.replace(",", ".")) for v in re.findall(r"\d+(?:[.,]\d+)?", dimensions)]
    return max(sizes) if sizes else None


def sheet_scale(echelle: str) -> float:
    """The scale a sheet is drawn at, from its scale bar ('14.8 cm / 30 m' -> 203), else 1:200."""
    m = re.match(r"\s*([\d.,]+)\s*cm\s*/\s*([\d.,]+)\s*m\b", echelle or "")
    if not m:
        return USUAL_SCALE
    try:
        cm, metres = (float(v.replace(",", ".")) for v in m.groups())
    except ValueError:
        return USUAL_SCALE
    return metres * 100 / cm if cm > 0 and metres > 0 else USUAL_SCALE


def fitted_scale(sheet_m: float, long_cm: float | None) -> float | None:
    """The scale a fit implies: the ground the sheet's long side covers, over its length on paper."""
    return sheet_m * 100 / long_cm if long_cm else None


def scale_holds(fitted: float | None, drawn: float) -> bool:
    """True when the fitted scale agrees with the sheet's own, or the paper size is unknown."""
    return fitted is None or SCALE_RATIO[0] <= fitted / drawn <= SCALE_RATIO[1]


def address_key(street: str, number: str) -> str:
    return f"{norm(street)}|{number.lower()}"


def plan_numbers(adresse: str) -> list[str]:
    """The house numbers a sheet covers: 'n°6 et 8' -> ['6', '8'], 'n°9 BIS' -> ['9bis']."""
    m = re.search(r"n°\s*(.+)$", written(adresse))
    if not m:
        return []
    return [n + suffix for n, suffix in re.findall(r"(\d+)\s*(bis|ter)?\b", m.group(1).lower())]


def loose(key: str) -> str:
    """A spelling-free form of a street key: Deux-Ermites = Deux-Hermites."""
    from rpr.sources.streetnames import sound

    return " ".join(re.sub(r"^h(?=[aeiouy])", "", w) for w in sound(key).split())


def resolve_street(street: str, known: set[str]) -> tuple[str | None, str]:
    """The address points' name for a sheet's street, and how it was found."""
    key = norm(street)
    if key in known:
        return key, MATCH_ADDRESS
    bare = QUALIFIER.sub("", key)
    if bare in known:
        return bare, MATCH_QUALIFIER
    same = {k for k in known if loose(k) == loose(bare)}
    if len(same) == 1:
        return same.pop(), MATCH_SPELLING
    return None, ""


def match_parcels(street: str, numbers: list[str], index: dict[str, str]) -> list[str] | None:
    """Parcel ids for every number a sheet covers, or None if one is missing.

    A bis or ter house with no point of its own takes the parcel of its plain
    number, as before; the fit then checks the shape.
    """
    pids: list[str] = []
    for n in numbers:
        pid = index.get(address_key(street, n)) or index.get(address_key(street, re.sub(r"(bis|ter)$", "", n)))
        if pid is None:
            return None
        if pid not in pids:
            pids.append(pid)
    return pids or None


def name_unnamed_points(points: list[tuple[str, str, float, float]], outline, max_m: float = NAME_FROM_OUTLINE_M) -> dict[str, str]:
    """Number -> parcel, for the address points with no street name that lie on a street's outline."""
    from shapely.geometry import Point

    out: dict[str, str] = {}
    for number, pid, x, y in points:
        if outline.distance(Point(x, y)) <= max_m:
            out.setdefault(number.lower(), pid)
    return out


def display_name(adresse: str) -> str | None:
    """'Paris - Dauphine (place) n°27' -> 'place Dauphine'."""
    m = re.match(r"Paris\s*-\s*(.+?)\s*\((.+?)\)", adresse.strip())
    if not m:
        return None
    kind = m.group(2).strip()
    return f"{kind}{'' if kind.endswith(chr(39)) else ' '}{m.group(1).strip()}"


def named_by_1836(record: dict) -> bool:
    """False when the City's record dates the street's opening or naming after 1836.

    The rue d'Arcole, named by a decision of 13 February 1837, is not the
    street its 1836 address points belonged to.
    """
    text = f"{record.get('ouverture') or ''} {record.get('denomination') or ''}"
    return all(int(y) <= 1836 for y in re.findall(r"\b(1[5-9]\d\d|20\d\d)\b", text))


def today_outline(name: str, log: Callable[[str], Any]):
    """Today's outline of a street still called `name`, in Vasserot's projection, or None.

    From the City of Paris street outlines (ODbL), cached in today-outlines.json.
    """
    import urllib.parse

    import numpy as np
    import shapely
    from pyproj import Transformer
    from shapely.geometry import shape
    from shapely.ops import unary_union

    cache = CACHE / "today-outlines.json"
    known = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    if name not in known:
        word = max(norm(name).split(), key=len)
        feats = net.fetch_json(OUTLINES_URL + urllib.parse.quote(f'search(typo_min, "{word}")'), timeout=120)["features"]
        known[name] = [
            f["geometry"]
            for f in feats
            if norm(f["properties"].get("typo_min") or "") == norm(name) and named_by_1836(f["properties"])
        ]
        CACHE.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(known), encoding="utf-8")
        log(f"plans: today's outline of {name}: {len(known[name])} piece(s)")
    if not known[name]:
        return None
    to_vasserot = Transformer.from_crs(4326, VASSEROT_EPSG, always_xy=True)
    return shapely.transform(
        unary_union([shape(g) for g in known[name]]),
        lambda c: np.column_stack(to_vasserot.transform(c[:, 0], c[:, 1])),
    )


@dataclass
class Plan:
    id: str
    adresse: str
    quartier: str
    image: str
    url: str
    cote: str
    street: str
    number: str
    numbers: tuple[str, ...] = ()
    second: tuple[tuple[str, tuple[str, ...]], ...] = ()
    long_cm: float | None = None
    scale: float = USUAL_SCALE
    corrected: tuple[str, ...] = ()
    later: tuple[tuple[str, str], ...] = ()
    year: int | None = None


def quarters_of(area: str) -> dict:
    """The area's quarters as written in the plans' index (`plans`) and in the ALPAGE layers (`alpage`)."""
    quarters = AREAS[area].get("vasserot")
    if not quarters:
        raise ValueError(f"no Vasserot quarters for the area {area!r}: name them under 'vasserot' in AREAS (rpr/areas.py)")
    return quarters


def load_plans(area: str, log: Callable[[str], Any], unplaced: list[Plan] | None = None) -> list[Plan]:
    """The area's sheets. Sheets whose index entry names no quarter go to `unplaced`.

    Their notes still count for the concordance: rue de la Juiverie n°9 et 11
    ('et 11 rue Constantine') and rue du Chevet-Saint-Landry n°22 ('en fait :
    2 rue d'Arcole') name no quarter. Only the area's own addresses are looked
    up, so a note about a homonym elsewhere in Paris finds nothing.
    """
    meta = net.fetch_json(DATASET_API)
    csv_url = next(r["url"] for r in meta["resources"] if r["format"].lower() == "csv")
    text = net.fetch_bytes(csv_url, timeout=120).decode("utf-8-sig")
    wanted = quarters_of(area)["plans"]
    plans = []
    for r in csv.DictReader(io.StringIO(text), delimiter=";"):
        m = re.search(r"quartier\s*:\s*([^;]+)", r["detail"])
        q = m.group(1).strip() if m else ""
        if q not in wanted and (q or unplaced is None):
            continue
        parsed = plan_street(r["adresse"])
        if not parsed or not parsed[1]:
            continue
        numbers = tuple(plan_numbers(r["adresse"])) or (parsed[1],)
        second = tuple((street, tuple(ns)) for street, ns in second_addresses(r["detail"]))
        long_cm, scale = sheet_long_cm(r.get("dimensions") or ""), sheet_scale(r.get("echelle") or "")
        (plans if q else unplaced).append(
            Plan(
                r["id"], r["adresse"], q, r["image"], r["url_siv"], r["cote"], parsed[0], parsed[1], numbers, second, long_cm, scale,
                tuple(corrected_numbers(r["adresse"])), tuple(later_addresses(r["detail"])), sheet_year(r.get("dates") or ""),
            )
        )
    log(f"plans: {len(plans)} sheets with a street number in {', '.join(wanted)}")
    return plans


def download_layer(druid: str, stem: str, log: Callable[[str], Any]) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    for ext in ("shp", "shx", "dbf", "prj"):
        dest = CACHE / f"{stem}.{ext}"
        if not dest.exists():
            net.download(STACKS.format(druid=druid, name=dest.name), dest, timeout=300)
            log(f"plans: downloaded {dest.name}")
    return CACHE / f"{stem}.shp"


# ---------------------------------------------------------- segmentation

INK_SHARE = 0.15
# A wall drawing whose closed outline covers less than this share of its hull is
# open on a side (`walled_area`).
OPEN_SHARE = 0.6
# The thin lines that may close it are looked for in the drawing's box grown by
# this share of its size (`thin_lines`).
THIN_BOX_GROW = 0.03
# The hull of an open drawing takes in the blank paper beside it: the
# triangle below a wing that steps in (rue Chanoinesse n°16, plan 8088), and
# the strips that the street's and the neighbours' lines, ruled on past the
# drawing's corners, add on its sides (n°12 and n°8, plans 8090 and 8092).
# `drawn_hull` first drops the lines that end free within SPUR_PX px (they
# run 40 to 90 px past the corners on these sheets), once dashes DASH_JOIN px
# apart are joined, then keeps the part of the hull with the drawing's ink on
# at least HULL_SIDES of its four sides: a yard left open on one side keeps
# its three walls, paper beside a wing has ink on two sides at most.
SPUR_PX = 150
DASH_JOIN = 7
SPUR_NEAR = 15
# A piece joined to nothing whose ink is this many px wide on average (its
# pixels over its skeleton's) is a pier and is kept; the ruled lines are 2 to
# 3 px wide, the walls 9 or more.
PIER_WIDTH = 5
HULL_SIDES = 3
# When that keeps less than this share of the hull, the drawing is open on
# two sides, a corner house drawn open onto both its streets (quai des
# Orfèvres n°76 onto the place Dauphine and the Pont-Neuf, plan 196, keeps
# 0.47 of the hull its ruled lines included), and that hull is taken whole.
# The sheets cut only by paper keep 0.63 to 0.98 of it.
HULL_KEEP = 0.55
# A drawing's walls are often broken into several clusters by its windows,
# doors and shop fronts, joined only by thin lines. `drawing_walls` joins the
# clusters that the sheet's dark ink, grown by WHOLE_JOIN px, links to the
# largest one, and keeps those with at least WHOLE_MIN_SHARE of its wall ink:
# the pieces of handwriting written over a drawing that survive `ink_walls`
# are 0.5 % of it or less (rue Chanoinesse n°20), the walls' own pieces 1 % or
# more.
WHOLE_JOIN = 7
WHOLE_MIN_SHARE = 0.01
"""A pink cluster inside an ink drawing whose box covers less than this share
of the drawing's box is a stray mark or a single washed room, not the
building: the sheet is read from its walls. (On the Cité the fragments cover
1-14%; the smallest whole washed drawing found inside ink walls covers 16%.)"""

SEGMENT_PINK = "pink wash"
SEGMENT_INK = "ink walls"
SEGMENT_GREY = "grey or mixed wash"

GREY_BELOW = (15, 100)
"""A grey wash is this much darker than the sheet's paper in L* (0-255): the
rue du Cloître-Notre-Dame sheets of 1851 (plans 8123, 8127, 8128, 8129) wash
their rooms 30 to 75 below the paper; ink is 60 to 140 below, but in strokes
too thin to survive the opening in `grey_wash`."""
GREY_A = 4
"""A grey wash keeps the paper's a* within this (pink is 5 or more above it)."""
GREY_B = 2
"""A grey wash is no yellower than the paper by more than this in b* (the
Cloître sheets' wash is 4 to 10 less yellow than their paper)."""


GREY_JOIN = 61
"""Grey rooms this many px apart (at 2,000 px a sheet) are one drawing: the
Cloître houses are cut by stair halls and passages left white."""
GREY_NEAR = 31
GREY_CLOSE = 41
GREY_FILL = 25
"""A pale grey wash is patchy (quai des Orfèvres n°4 bis is 6 to 23 below its
paper): the washed patches are closed over gaps this wide (px)."""

WALLED_INK = 40
"""For `walled_property`, lines this much darker than the paper in L* are ink.
The thin walls of the Cloître sheets' white stair halls and yards are drawn
one pixel wide and 45 to 80 below the paper."""
WALLED_TOUCH = 9
"""Ink lines within this many px of the wash belong to the drawing."""
WALLED_JOIN = 31
"""The lines are closed over door gaps this wide (px), as in `closed_shape`."""
WALLED_SPUR = 21
"""Lines that run out of the drawing (a neighbour's wall, the street's edge)
are spurs thinner than this (px), opened away."""
WALLED_MOUTH = 101
"""A yard open to the street through a gateway this wide or narrower (px) is
closed across its mouth: rue du Cloître-Notre-Dame n°6 draws its yard
(116 m² written) between two front buildings, its gateway 90 px wide."""
WALLED_YARD = 0.05
"""Only a yard so closed of this share of the property or more is taken in;
the closing's slivers along the walls stay out."""
WALLED_DARK = 8
"""With `pale_rooms(grey=True)`, a room this much darker than the paper in L*
(averaged) is washed too. The yards left white are 0 to 3 below their paper."""
WALLED_LIGHT = 90
"""With `pale_rooms(grey=True)`, pixels this much darker than the paper are
ink, left out of the average: a grey wash is 15 to 75 below the paper."""

YARD_INK = 60
"""For `ink_rooms`, pixels this much darker than the paper in L* are the walls
and lines that part the rooms (as in `ink_walls`)."""
YARD_GAP = 9
"""The lines are grown by this many px before the rooms are told apart, which
closes the gaps of a dotted line and of a narrow door."""
YARD_MIN_SHARE = 0.04
"""Only the parts of a walled area that cover this share of it or more are
weighed as yards: a room or a stair is smaller."""
YARD_ATLAS = 0.6
"""A part of an ink drawing is a yard when the block atlas marks this share of
it, once placed, as a yard (`ink_yards`)."""
YARD_MIN_M2 = 12.0
"""…and when it covers this many m² or more once placed."""

PALE_WINDOW = 21
"""`pale_rooms` averages redness over a square this wide (px, at 2,000 px a
sheet): wider than a wall, narrower than a room."""
PALE_RED = 2.0
"""A room this much redder than the paper in a* (averaged) is washed pink. The
pale rooms the pink threshold of `segment` (5) misses are 3 to 4 above their
paper (median, rue Saint-Landry n°4 and n°6, rue de Perpignan n°10 and n°12,
place Dauphine); the yards left white, 0 to 1."""
PALE_INK = 40
"""Pixels this much darker than the paper in L* are ink, left out of the average."""
PALE_GAIN = 1.1
"""The whole reading replaces the pink found when it is this much larger."""


def grey_wash(L, da, db, paper_l: int):
    """Rooms washed grey: darker than the paper, neither pink nor yellower.

    The opening drops handwriting, ink lines and the edges of the walls.
    """
    import cv2
    import numpy as np

    grey = (L < paper_l - GREY_BELOW[0]) & (L > paper_l - GREY_BELOW[1]) & (np.abs(da) <= GREY_A) & (db <= GREY_B)
    return cv2.morphologyEx(grey.astype(np.uint8) * 255, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))


def walled_property(L, paper_l: int, built):
    """The property a grey-washed drawing's walls close, or None.

    The grey wash covers the rooms alone: the stair halls, passages and yards
    are left white, so the wash is smaller than the property and its shape
    differs from the parcel's (rue du Cloître-Notre-Dame n°20 writes 391 m²
    built and 192 m² of yard). The walls close them all: the ink lines that
    touch the wash, with the thin lines joined to them, are closed over door
    gaps and filled, and the lines that run on beyond the drawing are opened
    away. Handwriting does not touch the wash and stays out.
    """
    import cv2
    import numpy as np

    dark = (L < paper_l - WALLED_INK).astype(np.uint8) * 255
    near = cv2.dilate(built, np.ones((WALLED_TOUCH, WALLED_TOUCH), np.uint8)) > 0
    _, labels = cv2.connectedComponents(cv2.dilate(dark, np.ones((5, 5), np.uint8)), 8)
    ids = [k for k in np.unique(labels[near & (dark > 0)]) if k]
    lines = (np.isin(labels, ids) & (dark > 0)).astype(np.uint8) * 255
    closed = cv2.morphologyEx(cv2.bitwise_or(lines, built), cv2.MORPH_CLOSE, np.ones((WALLED_JOIN, WALLED_JOIN), np.uint8))

    def largest_filled(mask):
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            return None
        out = np.zeros_like(mask)
        cv2.drawContours(out, [max(contours, key=cv2.contourArea)], -1, 255, thickness=-1)
        return out

    filled = largest_filled(closed)
    if filled is None:
        return None
    spur = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (WALLED_SPUR, WALLED_SPUR))
    prop = largest_filled(cv2.morphologyEx(filled, cv2.MORPH_OPEN, spur))
    if prop is None:
        return None
    # A yard whose gateway opens onto the street, closed across its mouth.
    mouth = largest_filled(cv2.morphologyEx(prop, cv2.MORPH_CLOSE, np.ones((WALLED_MOUTH, WALLED_MOUTH), np.uint8)))
    added = cv2.bitwise_and(mouth, cv2.bitwise_not(prop))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(added, 8)
    area = int((prop > 0).sum())
    for k in range(1, n):
        if stats[k, cv2.CC_STAT_AREA] >= WALLED_YARD * area:
            prop[labels == k] = 255
    return prop


def biggest_cluster(mask, grow: int):
    """The cluster of `mask` with the most pixels once marks `grow` px apart are
    joined, as (cluster_mask, (x, y, w, h), pixels), or None."""
    import cv2
    import numpy as np

    n, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(mask, np.ones((grow, grow), np.uint8)), 8)
    if n <= 1:
        return None
    weights = [int(((labels == i) & (mask > 0)).sum()) for i in range(1, n)]
    k = 1 + int(np.argmax(weights))
    return (labels == k).astype(np.uint8) * 255, tuple(int(v) for v in stats[k, :4]), weights[k - 1]


def touches_edge(box, shape, edge: float = 0.03) -> bool:
    """True for a cluster that runs into the sheet's margin: a strip of the
    scanner's background or a frame, not a drawing."""
    x, y, w, h = box
    H, W = shape[:2]
    return x < edge * W or y < edge * H or x + w > (1 - edge) * W or y + h > (1 - edge) * H


def box_share(inner, outer) -> float:
    """The share of box `outer` that box `inner` covers (boxes as x, y, w, h)."""
    x0, y0 = max(inner[0], outer[0]), max(inner[1], outer[1])
    x1, y1 = min(inner[0] + inner[2], outer[0] + outer[2]), min(inner[1] + inner[3], outer[1] + outer[3])
    return max(0, x1 - x0) * max(0, y1 - y0) / float(outer[2] * outer[3])


def stray_mark(pink_box, ink_box) -> bool:
    """True when the pink found is not the building but a mark beside an ink drawing.

    Inside the drawing, a fragment whose box covers less than INK_SHARE of the
    drawing's box. Outside it, anything that small: a house number or a note in
    red ink. The sheets whose number the index corrects often carry the new
    number in red under the drawing (rue de Perpignan n°7, rue de la Licorne
    n°12), which was taken for the wash and blown up to fill the parcel.
    """
    share = box_share(pink_box, ink_box)
    if share > 0:
        return share < INK_SHARE
    return pink_box[2] * pink_box[3] < INK_SHARE * ink_box[2] * ink_box[3]


def ink_walls(L, paper_l: int):
    """Thick dark strokes away from the margins: the walls of a drawing in ink.

    Handwriting and thin lines are narrower than the 5 px opening and go.
    """
    import cv2
    import numpy as np

    dark = (L < paper_l - 60).astype(np.uint8) * 255
    H, W = dark.shape
    m = int(0.02 * max(H, W))
    dark[:m], dark[-m:], dark[:, :m], dark[:, -m:] = 0, 0, 0, 0
    return cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))


def closed_shape(walls):
    """The walls closed over door gaps: (main outline, its hull, area share)."""
    import cv2
    import numpy as np

    closed = cv2.morphologyEx(walls, cv2.MORPH_CLOSE, np.ones((31, 31), np.uint8))
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    main = max(contours, key=cv2.contourArea)
    hull = cv2.convexHull(main)
    return main, hull, cv2.contourArea(main) / max(cv2.contourArea(hull), 1.0)


def thin_lines(walls, dark, box):
    """The walls with the thin lines drawn inside the drawing's box that join them.

    A side drawn as a thin double line (a shop front, a wall onto the yard) is
    narrower than the walls `ink_walls` keeps, so the walls alone stay open on
    that side. The lines are kept only inside the drawing's box, grown by
    THIN_BOX_GROW of its size, so that the neighbours' walls and the margin's
    notes stay out.
    """
    import cv2
    import numpy as np

    x, y, w, h = box
    g = int(THIN_BOX_GROW * max(w, h))
    inside = np.zeros_like(dark)
    inside[max(0, y - g) : y + h + g, max(0, x - g) : x + w + g] = 255
    both = cv2.bitwise_or(walls, cv2.bitwise_and(dark, inside))
    _, labels = cv2.connectedComponents(cv2.dilate(both, np.ones((3, 3), np.uint8)), 8)
    joined = np.isin(labels, np.unique(labels[walls > 0]))
    return (joined & (both > 0)).astype(np.uint8) * 255


def drawing_walls(walls, dark, seed):
    """All the wall clusters of the drawing whose largest cluster is `seed`.

    `seed` is `biggest_cluster(walls, 25)`. Returns (mask, (x, y, w, h)) of the
    walls kept. On rue de la Pelleterie n°5 to n°13 the windows and doors cut
    each house's walls into three to five clusters, and the largest is one
    strip of the house; the façade width written on each sheet is that of
    the drawing read whole (n°5: 6.80 m written, 6.9 m drawn).
    """
    import cv2
    import numpy as np

    linked = cv2.dilate(cv2.bitwise_or(walls, dark), np.ones((WHOLE_JOIN, WHOLE_JOIN), np.uint8))
    _, labels = cv2.connectedComponents(linked, 8)
    ids = [i for i in np.unique(labels[seed[0] > 0]) if i]
    joined = (np.isin(labels, ids) & (walls > 0)).astype(np.uint8) * 255
    n, parts = cv2.connectedComponents(cv2.dilate(joined, np.ones((25, 25), np.uint8)), 8)
    keep = np.zeros_like(joined)
    for i in range(1, n):
        part = (parts == i) & (joined > 0)
        if part.sum() >= WHOLE_MIN_SHARE * seed[2]:
            keep[part] = 255
    return keep, tuple(int(v) for v in cv2.boundingRect(keep))


def line_ends(s):
    """The pixels of a 1 px skeleton where a line ends: their neighbours form one arc of three or fewer."""
    import numpy as np

    p = np.pad(s, 1)
    h, w = s.shape
    ring = [p[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w] for dy, dx in ((-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1))]
    b = sum(ring)
    a = sum(((ring[i] == 0) & (ring[(i + 1) % 8] == 1)).astype(np.uint8) for i in range(8))
    return (s == 1) & (b <= 3) & (a <= 1)


def skeleton(mask):
    """The 1 px skeleton of a mask (Zhang and Suen's thinning), as a 0/1 array."""
    import numpy as np

    img = np.pad((mask > 0).astype(np.uint8), 1)
    while True:
        changed = False
        for step in (0, 1):
            p2, p3, p4 = img[:-2, 1:-1], img[:-2, 2:], img[1:-1, 2:]
            p5, p6, p7 = img[2:, 2:], img[2:, 1:-1], img[2:, :-2]
            p8, p9 = img[1:-1, :-2], img[:-2, :-2]
            ring = [p2, p3, p4, p5, p6, p7, p8, p9, p2]
            b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            a = sum(((ring[i] == 0) & (ring[i + 1] == 1)).astype(np.uint8) for i in range(8))
            if step == 0:
                c = (p2 * p4 * p6 == 0) & (p4 * p6 * p8 == 0)
            else:
                c = (p2 * p4 * p8 == 0) & (p2 * p6 * p8 == 0)
            drop = (img[1:-1, 1:-1] == 1) & (b >= 2) & (b <= 6) & (a == 1) & c
            if drop.any():
                img[1:-1, 1:-1][drop] = 0
                changed = True
        if not changed:
            return img[1:-1, 1:-1]


def drop_spurs(lines, length: int = SPUR_PX):
    """`lines` without the lines that end free within `length` px.

    The skeleton's free ends are eaten `length` px back, the lines still
    longer grown back from where they were cut, and the ink more than
    SPUR_NEAR px from what is left of the skeleton dropped. Walls joined at
    both ends stay whole, and so do pieces joined to nothing.
    """
    import cv2
    import numpy as np

    ys, xs = np.nonzero(lines)
    if len(xs) == 0:
        return lines
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    skel = skeleton(lines[y0:y1, x0:x1])
    s = skel.copy()
    for _ in range(length):
        ends = line_ends(s)
        if not ends.any():
            break
        s[ends] = 0
    grow = line_ends(s).astype(np.uint8)
    k = np.ones((3, 3), np.uint8)
    for _ in range(length):
        more = (cv2.dilate(grow, k) & skel & (1 - s)) | grow
        if (more == grow).all():
            break
        grow = more
    kept = s | grow
    # A thick piece eaten whole is a pier between two windows, joined to
    # nothing: it stays. A thin one is a dash of a ruled line, or a word.
    crop = lines[y0:y1, x0:x1] > 0
    n, labels = cv2.connectedComponents(crop.astype(np.uint8), connectivity=8)
    eaten = np.setdiff1d(np.arange(1, n), np.unique(labels[kept > 0]))
    if len(eaten):
        ink_px = np.bincount(labels[crop], minlength=n)
        skel_px = np.bincount(labels[skel > 0], minlength=n)
        piers = [i for i in eaten if ink_px[i] >= PIER_WIDTH * max(skel_px[i], 1)]
        kept = kept | (np.isin(labels, piers) & (skel > 0)).astype(np.uint8)
    cut = (skel & (1 - kept)).astype(np.uint8)
    near = cv2.dilate(kept.astype(np.uint8), np.ones((2 * SPUR_NEAR + 1,) * 2, np.uint8))
    spur = cv2.dilate(cut, np.ones((5, 5), np.uint8)) & (1 - near)
    out = lines.copy()
    out[y0:y1, x0:x1][spur > 0] = 0
    return out


def drawn_hull(lines, sides_ink=None):
    """The area an open wall drawing encloses: its hull, less the blank paper.

    The free-ending lines are dropped first (`drop_spurs`), then the hull is
    kept where the drawing's ink lies on HULL_SIDES or more of a pixel's four
    sides (left, right, above, below), unless that leaves less than HULL_KEEP
    of the plain hull. `sides_ink`, when given, is more ink
    that counts for the sides but not for the hull: the thin lines, when the
    hull is the thick walls'. Returns a filled mask, or None.
    """
    import cv2
    import numpy as np

    def core(mask):
        dashes = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((DASH_JOIN, DASH_JOIN), np.uint8))
        return cv2.morphologyEx(drop_spurs(dashes), cv2.MORPH_CLOSE, np.ones((31, 31), np.uint8))

    closed = core(lines)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    hull = np.zeros_like(lines)
    cv2.drawContours(hull, [cv2.convexHull(max(contours, key=cv2.contourArea))], -1, 255, thickness=-1)
    if sides_ink is not None:
        closed = core(cv2.bitwise_or(lines, sides_ink))
    ink = closed > 0
    left = np.maximum.accumulate(ink, axis=1)
    right = np.maximum.accumulate(ink[:, ::-1], axis=1)[:, ::-1]
    above = np.maximum.accumulate(ink, axis=0)
    below = np.maximum.accumulate(ink[::-1], axis=0)[::-1]
    sides = left.astype(np.uint8) + right + above + below
    keep = ((hull > 0) & (ink | (sides >= HULL_SIDES))).astype(np.uint8) * 255
    contours, _ = cv2.findContours(keep, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    filled = np.zeros_like(lines)
    cv2.drawContours(filled, [max(contours, key=cv2.contourArea)], -1, 255, thickness=-1)
    whole = closed_shape(lines)
    if whole is not None:
        plain = np.zeros_like(lines)
        cv2.drawContours(plain, [whole[1]], -1, 255, thickness=-1)
        if (filled > 0).sum() < HULL_KEEP * (plain > 0).sum():
            return plain
    return filled


def walled_area(walls, dark=None, box=None, thin: bool = True):
    """The area a wall drawing encloses: walls closed over door gaps, filled.

    When the walls leave the shape open (its outline covers less than
    OPEN_SHARE of its hull), the thin lines that join them inside the
    drawing's box are added (`thin_lines`, when `dark` and `box` are given
    and `thin`), and failing that the convex hull is taken, less the blank paper it takes
    in (`drawn_hull`). The hull of an open drawing cuts a diagonal through the
    rooms whose side was drawn thin: rue des Marmousets n°15, rue de la
    Pelleterie n°9 and rue de Perpignan n°11 were read so.
    """
    import cv2
    import numpy as np

    shape = closed_shape(walls)
    if shape is None:
        return None
    lines, joined = walls, None
    if shape[2] < OPEN_SHARE and dark is not None and box is not None:
        joined = thin_lines(walls, dark, box)
        again = closed_shape(joined) if thin else None
        if again is not None:
            lines, shape = joined, again
    main, _, share = shape
    if share < OPEN_SHARE:
        # A room whose outer side is drawn thin has the walls' ink on two
        # sides only: the thin lines count as ink for the sides even when the
        # hull is the walls' (rue Chanoinesse n°8, plan 8092).
        return drawn_hull(lines, joined if lines is walls else None)
    filled = np.zeros_like(walls)
    cv2.drawContours(filled, [main], -1, 255, thickness=-1)
    return filled


def segment(path: Path, thin: bool = False, grey: bool = False, whole: bool = False, walled: bool = False):
    """Return (property_mask, built_mask, bbox, walls_only, how) for a sheet, or None.

    Colour is measured against the sheet's own paper (Lab a* and b* minus
    their medians), so yellowed and pale sheets behave alike. Pink wash and
    pink walls are redder than the paper without being yellower.

    Some sheets have no wash: the walls are drawn in ink only. When the pink
    found is missing, runs into the margin, or is a small fragment inside the
    ink drawing (INK_SHARE), the walled area is the building (`how` is
    SEGMENT_INK and `walls_only` is True). With `thin`, walls left open on a
    side are closed by the thin lines that join them (`walled_area`). With
    `whole`, the walls are all the clusters the drawing's ink joins to the
    largest (`drawing_walls`), closed by their thin lines too.

    With `grey`, the wash looked for is grey, not pink (`grey_wash`), and the
    walls are not read: some sheets of about 1851 wash their rooms in grey
    (`how` is SEGMENT_GREY). With `grey` and `walled`, the property is the
    area the drawing's walls close (`walled_property`), white stair halls and
    yards included.
    """
    import cv2
    import numpy as np

    img = cv2.imread(str(path))
    if img is None:
        return None
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.int16)
    L, A, B = lab[..., 0], lab[..., 1], lab[..., 2]
    da = A - int(np.median(A))
    db = B - int(np.median(B))
    paper_l = int(np.median(L))
    pink = ((da >= 5) & (da - np.maximum(db, 0) // 2 >= 4) & (L > 60)).astype(np.uint8) * 255
    pink = cv2.morphologyEx(pink, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    if grey:
        # A room washed pink on a grey sheet is built too (quai des Orfèvres
        # n°4 bis: a lean-to "built by a tenant"). The same opening as the
        # grey's drops the brown handwriting beside the drawing.
        rooms = cv2.morphologyEx(pink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
        pink = cv2.bitwise_or(grey_wash(L, da, db, paper_l), rooms)

    # The drawing is the largest cluster once rooms are merged.
    found = biggest_cluster(pink, GREY_JOIN if grey else 25) if int((pink > 0).sum()) >= 800 else None
    H, W = pink.shape
    # A frame or a strip of the scanner's background is not a building.
    if found is not None and touches_edge(found[1], pink.shape):
        found = None
    walls = ink_walls(L, paper_l)
    ink = biggest_cluster(walls, 25)
    if not grey and ink is not None and whole:
        dark = (L < paper_l - 60).astype(np.uint8) * 255
        ink_mask, (x, y, w, h) = drawing_walls(walls, dark, ink)
        # The street fronts are often drawn as dashed lines (shop fronts),
        # which leave the rooms behind them open: all the ink inside the
        # drawing's box goes in, and the closing of `closed_shape` bridges the
        # dashes. Room names written inside stay inside.
        inside = np.zeros_like(dark)
        inside[y : y + h, x : x + w] = 255
        walls = cv2.bitwise_or(ink_mask, cv2.bitwise_and(dark, inside))
        ink = (walls, (x, y, w, h), ink[2])
    if not grey and ink is not None and not touches_edge(ink[1], pink.shape):
        dark = (L < paper_l - 60).astype(np.uint8) * 255
        enclosed = walled_area(cv2.bitwise_and(walls, ink[0]), dark, ink[1], thin=thin)
        if enclosed is not None and (found is None or stray_mark(found[1], ink[1])):
            x, y, w, h = ink[1]
            pad = 10
            bbox = (max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad))
            return enclosed, enclosed.copy(), bbox, True, SEGMENT_INK
    if found is None:
        return None
    cluster, (x, y, w, h), _ = found
    built = cv2.bitwise_and(pink, cluster)
    k = GREY_FILL if grey else 9
    built = cv2.morphologyEx(built, cv2.MORPH_CLOSE, np.ones((k, k), np.uint8))

    # Fill small holes (gaps along walls); keep large ones (courtyards).
    contours, hierarchy = cv2.findContours(built, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    total = float(sum(cv2.contourArea(c) for i, c in enumerate(contours) if hierarchy[0][i][3] == -1))
    for i, c in enumerate(contours):
        if hierarchy[0][i][3] != -1 and cv2.contourArea(c) < 0.015 * total:
            cv2.drawContours(built, [c], -1, 255, thickness=-1)

    if grey and walled:
        prop_filled = walled_property(L, paper_l, built)
        if prop_filled is None:
            return None
        built = cv2.bitwise_and(built, prop_filled)
        if (built > 0).sum() < 0.35 * (prop_filled > 0).sum():
            return None  # grey walls around unwashed rooms, as above
        pad = 10
        x, y, w, h = cv2.boundingRect(prop_filled)
        bbox = (max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad))
        return prop_filled, built, bbox, False, SEGMENT_GREY

    # Property: built part plus courtyards closed by dark boundary lines.
    dark = (L < paper_l - 70).astype(np.uint8) * 255
    near = cv2.dilate(cluster, np.ones((GREY_NEAR, GREY_NEAR) if grey else (15, 15), np.uint8))
    lines = cv2.bitwise_and(dark, near)
    k = GREY_CLOSE if grey else 21
    prop = cv2.morphologyEx(cv2.bitwise_or(built, lines), cv2.MORPH_CLOSE, np.ones((k, k), np.uint8))
    contours, _ = cv2.findContours(prop, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    main = max(contours, key=cv2.contourArea)
    prop_filled = np.zeros_like(prop)
    hull = cv2.convexHull(main)
    if cv2.contourArea(main) < 0.6 * cv2.contourArea(hull):
        # A thin outline: walls drawn around unwashed rooms, often open on the
        # street side. The hull is the property.
        cv2.drawContours(prop_filled, [hull], -1, 255, thickness=-1)
    else:
        cv2.drawContours(prop_filled, [main], -1, 255, thickness=-1)
    built = cv2.bitwise_and(built, prop_filled)

    # Sheets that colour only the walls: the walled area is the building.
    walls_only = (built > 0).sum() < 0.35 * (prop_filled > 0).sum()
    if walls_only and grey:
        # Grey found only along the walls is the walls' own ink (rue de la
        # Licorne n°7, rue du Haut-Moulin n°3), not a wash: the hull of it
        # cut shapes the drawings do not have.
        return None
    if walls_only:
        built = prop_filled.copy()
    pad = 10
    bbox = (max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad))
    return prop_filled, built, bbox, bool(walls_only), SEGMENT_GREY if grey else SEGMENT_PINK


def pale_rooms(path: Path, prop_mask, built_mask, grey: bool = False):
    """The built part of a pink-washed sheet read whole, or None.

    `segment` keeps the pixels plainly pink. Many sheets of about 1825 wash
    their rooms so pale, and leave the stairs, passages and the walls' black
    ink out of the wash, that the pink found covers half the house or less
    (rue Saint-Landry n°4 writes "en bâtiment 38,29" and "en cour 6,08"; the
    pink found covers 21 m²). Here redness is averaged over PALE_WINDOW px of
    the property's light pixels, so a pale room reads as a whole. A room
    PALE_RED or more above the paper in a* is built, and so are the walls
    that touch the built part. A yard left white or washed grey or green
    stays out: it is no redder than the paper.

    With `grey`, for a walled grey reading (`walled_property`), a room
    WALLED_DARK or more darker than the paper is built too, and only pixels
    darker than WALLED_LIGHT are left out as ink. The grey wash alone leaves
    out the stairs, the walls and the rooms washed pale: rue du
    Cloître-Notre-Dame n°4 writes 215.25 m² built of 262, its wash covers
    56% of the property.
    """
    import cv2
    import numpy as np

    img = cv2.imread(str(path))
    if img is None:
        return None
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.int16)
    L, A = lab[..., 0], lab[..., 1]
    paper_l = int(np.median(L))
    da = (A - int(np.median(A))).astype(np.float32)
    inside = prop_mask > 0
    light = (inside & (L >= paper_l - (WALLED_LIGHT if grey else PALE_INK))).astype(np.float32)
    k = (PALE_WINDOW, PALE_WINDOW)
    weight = cv2.blur(light, k)
    red = cv2.blur(da * light, k) / np.maximum(weight, 1e-3)
    rooms = inside & (weight > 0.2) & (red >= PALE_RED)
    if grey:
        dark = cv2.blur((paper_l - L).astype(np.float32) * light, k) / np.maximum(weight, 1e-3)
        rooms |= inside & (weight > 0.2) & (dark >= WALLED_DARK)
    built = (rooms | (built_mask > 0)).astype(np.uint8) * 255
    walls = inside & (L < paper_l - PALE_INK)
    near = cv2.dilate(built, np.ones((15, 15), np.uint8)) > 0
    built = ((built > 0) | (walls & near)).astype(np.uint8) * 255
    built = cv2.morphologyEx(built, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    built[~inside] = 0
    # Fill pinholes (a room left unwashed, a stain); keep the yards.
    contours, hierarchy = cv2.findContours(built, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is None:
        return None
    total = float(sum(cv2.contourArea(c) for i, c in enumerate(contours) if hierarchy[0][i][3] == -1))
    for i, c in enumerate(contours):
        if hierarchy[0][i][3] != -1 and cv2.contourArea(c) < 0.015 * total:
            cv2.drawContours(built, [c], -1, 255, thickness=-1)
    return built


def ink_rooms(path: Path, prop_mask) -> list:
    """The large parts an ink drawing's walls and lines divide its walled area into.

    An ink sheet is read from its walls, and the area they close is the
    footprint, yards included: rue Chanoinesse n°16 (plan 8088) writes
    "jardin", "1re cour" and "2e cour" inside its walls. Each part is the
    light area left between the ink grown by YARD_GAP px, grown back, as a
    mask; only the parts of YARD_MIN_SHARE of the walled area or more are
    returned. Which of them are yards is for `ink_yards`.
    """
    import cv2
    import numpy as np

    img = cv2.imread(str(path))
    if img is None:
        return []
    L = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)[..., 0].astype(np.int16)
    ink = (L < int(np.median(L)) - YARD_INK).astype(np.uint8) * 255
    grown = cv2.dilate(ink, np.ones((YARD_GAP, YARD_GAP), np.uint8))
    light = ((grown == 0) & (prop_mask > 0)).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(light, 4)
    area = int((prop_mask > 0).sum())
    back = np.ones((YARD_GAP, YARD_GAP), np.uint8)
    parts = []
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= YARD_MIN_SHARE * area:
            part = cv2.dilate((labels == i).astype(np.uint8) * 255, back)
            part[prop_mask == 0] = 0
            parts.append(part)
    return parts


def ink_yards(parts, atlas_yards) -> list:
    """The placed parts of an ink drawing (`ink_rooms`) that are yards.

    A part is a yard when it covers YARD_MIN_M2 or more and the block atlas
    marks YARD_ATLAS of it or more as a yard. The sheet gives the shape; the
    atlas only tells a yard from a large room, which the ink alone cannot:
    the yards are closed by the same walls and dotted lines as the rooms.
    """
    if atlas_yards is None or atlas_yards.is_empty:
        return []
    yards = []
    for part in parts:
        if part.is_empty or part.area < YARD_MIN_M2:
            continue
        if part.intersection(atlas_yards).area >= YARD_ATLAS * part.area:
            yards.append(part)
    return yards


def mask_polygons(mask, simplify_px: float = 2.0):
    """Polygons (with holes) from a binary mask, in pixel coordinates (y down)."""
    import cv2
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    contours, hierarchy = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is None:
        return None
    polys = []
    for i, c in enumerate(contours):
        if hierarchy[0][i][3] != -1 or len(c) < 3:
            continue  # holes are handled with their parent
        shell = [(float(p[0][0]), float(p[0][1])) for p in c]
        holes = []
        child = hierarchy[0][i][2]
        while child != -1:
            hc = contours[child]
            if len(hc) >= 3:
                holes.append([(float(p[0][0]), float(p[0][1])) for p in hc])
            child = hierarchy[0][child][0]
        poly = Polygon(shell, holes).buffer(0)
        if poly.area > 50:
            polys.append(poly.simplify(simplify_px))
    return unary_union(polys) if polys else None


# ------------------------------------------------------------ registration

@dataclass
class Fit:
    scale: float
    angle: float
    dx: float
    dy: float
    iou: float
    turn: float | None = None
    """Degrees between the placed walls and the parcel's sides (`turn_between`)."""
    turned_back: float = 0.0
    """Degrees `straighten` turned the fit away from the best overlap."""
    inside: float | None = None
    """For a fit placed by `fit_inside`: the share of the drawing that falls inside the parcel."""
    covered: float | None = None
    """For a fit placed by `fit_inside`: the share of the parcel the drawing covers."""
    along: float | None = None
    """For a fit placed by `fit_inside`: the share of the parcel's sides the drawing's walls run along."""
    ways: int = 1
    """For a fit placed by `fit_inside`: how many ways round it fitted as well."""
    way_by: str | None = None
    """When `ways` > 1, what chose the way round: "atlas" or "address"."""


def to_math(geom):
    """Image coordinates (y down) to a right-handed plane (y up) without mirroring."""
    from shapely.affinity import scale

    return scale(geom, xfact=1, yfact=-1, origin=(0, 0))


def place(geom, fit: Fit):
    from shapely.affinity import rotate, scale, translate

    g = scale(geom, xfact=fit.scale, yfact=fit.scale, origin=(0, 0))
    g = rotate(g, fit.angle, origin=(0, 0))
    return translate(g, fit.dx, fit.dy)


def register(outline_px, parcel_m) -> Fit | None:
    """Fit a pixel outline onto a metric parcel polygon.

    Scale comes from the ratio of areas. Rotation is searched every 3°, then
    refined to 0.25°. Translation matches centroids. Scored by IoU.
    """
    from shapely.affinity import rotate, scale, translate

    if outline_px is None or outline_px.is_empty or parcel_m.area <= 0:
        return None
    base = to_math(outline_px)
    s = math.sqrt(parcel_m.area / base.area)
    o = scale(base, xfact=s, yfact=s, origin=(0, 0))
    pc = parcel_m.centroid

    def candidate(angle: float) -> tuple[float, float, float]:
        g = rotate(o, angle, origin=(0, 0))
        c = g.centroid
        g = translate(g, pc.x - c.x, pc.y - c.y)
        union = g.union(parcel_m).area
        return (g.intersection(parcel_m).area / union if union else 0.0), pc.x - c.x, pc.y - c.y

    coarse = max((candidate(a)[0], a) for a in range(0, 360, 3))[1]
    best_iou, best_angle, dx, dy = -1.0, coarse, 0.0, 0.0
    for q in range(int((coarse - 3) * 4), int((coarse + 3) * 4) + 1):
        iou, tx, ty = candidate(q / 4)
        if iou > best_iou:
            best_iou, best_angle, dx, dy = iou, q / 4, tx, ty
    return Fit(scale=s, angle=best_angle, dx=dx, dy=dy, iou=round(best_iou, 3))


def sides(geom, simplify_m: float, min_m: float) -> list[tuple[float, float, float, float, float]]:
    """The straight sides of a polygon's outer ring, at least `min_m` long, once
    kinks under `simplify_m` are smoothed away: (x0, y0, x1, y1, length)."""
    polys = getattr(geom, "geoms", [geom])
    out = []
    for poly in polys:
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        ring = list(poly.simplify(simplify_m).exterior.coords)
        for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
            length = math.hypot(x1 - x0, y1 - y0)
            if length >= min_m:
                out.append((x0, y0, x1, y1, length))
    return out


def turn_between(placed, parcel_m, simplify_m: float = TURN_SIMPLIFY_M, min_m: float = TURN_MIN_SIDE_M) -> float | None:
    """How far, in degrees, the sides of a placed outline are turned from the
    sides of the parcel they run along.

    Each side of the outline is compared with the parcel side nearest to its
    middle. The answer is the median of those angles, each side counting for its
    length: 0 when the walls run along the parcel's sides, up to 90. None when
    either shape has no side long enough to compare.
    """
    from shapely.geometry import LineString, Point

    theirs = [(LineString([(a, b), (c, d)]), math.atan2(d - b, c - a)) for a, b, c, d, _ in sides(parcel_m, simplify_m, min_m)]
    ours = sides(placed, simplify_m, min_m)
    if not theirs or not ours:
        return None
    turns = []
    for x0, y0, x1, y1, length in ours:
        mid = Point((x0 + x1) / 2, (y0 + y1) / 2)
        _, bearing = min(theirs, key=lambda t: t[0].distance(mid))
        d = abs(math.degrees(math.atan2(y1 - y0, x1 - x0) - bearing)) % 180
        turns.append((min(d, 180 - d), length))
    turns.sort()
    half, run = sum(w for _, w in turns) / 2, 0.0
    for d, w in turns:
        run += w
        if run >= half:
            return round(d, 1)
    return None


def straighten(outline_px, parcel_m, fit: Fit) -> Fit | None:
    """Check a fit's walls against the parcel's sides, and turn it back if askew.

    A fit turned MAX_TURN or less is returned as it is, with its turn. Beyond,
    the angles within STRAIGHTEN_WITHIN of it are tried every half degree,
    keeping those that still overlap the parcel by MIN_IOU: the best overlap
    among those within GOOD_TURN of the parcel's sides, or else the least
    turned. None when even that one is turned more than MAX_TURN: the drawing
    and the parcel disagree.
    """
    from shapely.affinity import rotate, scale, translate

    o = scale(to_math(outline_px), xfact=fit.scale, yfact=fit.scale, origin=(0, 0))
    pc = parcel_m.centroid

    def at(angle: float):
        g = rotate(o, angle, origin=(0, 0))
        c = g.centroid
        dx, dy = pc.x - c.x, pc.y - c.y
        g = translate(g, dx, dy)
        union = g.union(parcel_m).area
        return g, (g.intersection(parcel_m).area / union if union else 0.0), dx, dy

    turn = turn_between(at(fit.angle)[0], parcel_m)
    if turn is None or turn <= MAX_TURN:
        return replace(fit, turn=turn)
    tried = []
    steps = int(STRAIGHTEN_WITHIN * 2)
    for q in range(-steps, steps + 1):
        g, iou, dx, dy = at(fit.angle + q / 2)
        t = turn_between(g, parcel_m) if iou >= MIN_IOU else None
        if t is not None:
            tried.append((t, iou, q / 2, dx, dy))
    good = [c for c in tried if c[0] <= GOOD_TURN]
    best = max(good, key=lambda c: c[1]) if good else min(tried, key=lambda c: (c[0], -c[1]), default=None)
    if best is None or best[0] > MAX_TURN:
        return None
    t, iou, by, dx, dy = best
    return Fit(scale=fit.scale, angle=(fit.angle + by) % 360, dx=dx, dy=dy, iou=round(iou, 3), turn=t, turned_back=by)


def half_turn(outline_px, parcel_m, fit: Fit, front_at) -> Fit | None:
    """The fit turned half round, when the overlap alone chose the wrong way.

    A near-rectangular drawing overlaps a near-rectangular parcel almost as well
    either way round, and `register` keeps whichever overlaps a little more,
    sometimes with the street front on the yard. When the fit's bottom faces
    away from the house's address point (`front_at`, metres) by more than
    FRONT_OTHERS, the fit turned by 180° (refined within 3°, then checked by
    `straighten`) is returned if it overlaps the parcel within HALF_TURN_TIE of
    the fit and its bottom faces the point within FRONT_WITHIN. None otherwise.
    """
    from shapely.affinity import rotate, scale, translate

    if front_at is None or front_at.is_empty:
        return None
    o = scale(to_math(outline_px), xfact=fit.scale, yfact=fit.scale, origin=(0, 0))
    pc = parcel_m.centroid

    def at(angle: float):
        g = rotate(o, angle, origin=(0, 0))
        c = g.centroid
        g = translate(g, pc.x - c.x, pc.y - c.y)
        union = g.union(parcel_m).area
        return (g.intersection(parcel_m).area / union if union else 0.0), pc.x - c.x, pc.y - c.y

    off = front_off(fit.angle, place(to_math(outline_px), fit).centroid, front_at)
    if off is None or off <= FRONT_OTHERS:
        return None
    tried = []
    for q in range(-12, 13):
        angle = (fit.angle + 180 + q / 4) % 360
        tried.append((*at(angle), angle))
    iou, dx, dy, angle = max(tried)
    if iou < fit.iou - HALF_TURN_TIE:
        return None
    twin = straighten(outline_px, parcel_m, Fit(scale=fit.scale, angle=angle, dx=dx, dy=dy, iou=round(iou, 3)))
    if twin is None or twin.iou < fit.iou - HALF_TURN_TIE:
        return None
    off = front_off(twin.angle, place(to_math(outline_px), twin).centroid, front_at)
    if off is None or off > FRONT_WITHIN:
        return None
    return twin


def faces_corner(angle: float, centre, streets: dict) -> bool:
    """Whether a placed drawing's bottom faces one of `streets` (name -> point,
    metres) and its left or right side another, each within FRONT_WITHIN."""

    def faced(a: float) -> set:
        return {s for s, pt in streets.items() if (o := front_off(a, centre, pt)) is not None and o <= FRONT_WITHIN}

    bottom, sides = faced(angle), faced(angle + 90) | faced(angle - 90)
    return any(b != s for b in bottom for s in sides)


def corner_turn(outline_px, parcel_m, fit: Fit, streets: dict) -> Fit | None:
    """The fit turned by a quarter or half turn, for a corner house whose
    bottom faces none of its streets.

    `streets` maps each street the parcel has an address point on to the middle
    of its points (metres). With two streets or more, and the fit's bottom
    facing none of them within FRONT_WITHIN, each other quarter turn (refined
    within 3°, then checked by `straighten`) that overlaps the parcel within
    HALF_TURN_TIE of the fit and `faces_corner` is tried; the one that overlaps
    most is returned. None otherwise.
    """
    from shapely.affinity import rotate, scale, translate

    if len(streets) < 2:
        return None
    base = to_math(outline_px)
    centre = place(base, fit).centroid
    if any((o := front_off(fit.angle, centre, pt)) is not None and o <= FRONT_WITHIN for pt in streets.values()):
        return None
    o = scale(base, xfact=fit.scale, yfact=fit.scale, origin=(0, 0))
    pc = parcel_m.centroid

    def at(angle: float):
        g = rotate(o, angle, origin=(0, 0))
        c = g.centroid
        g = translate(g, pc.x - c.x, pc.y - c.y)
        union = g.union(parcel_m).area
        return (g.intersection(parcel_m).area / union if union else 0.0), pc.x - c.x, pc.y - c.y, angle

    best = None
    for q in (90, 180, 270):
        iou, dx, dy, angle = max(at((fit.angle + q + k / 4) % 360) for k in range(-12, 13))
        if iou < fit.iou - HALF_TURN_TIE:
            continue
        twin = straighten(outline_px, parcel_m, Fit(scale=fit.scale, angle=angle, dx=dx, dy=dy, iou=round(iou, 3)))
        if twin is None or twin.iou < fit.iou - HALF_TURN_TIE:
            continue
        if faces_corner(twin.angle, place(base, twin).centroid, streets) and (best is None or twin.iou > best.iou):
            best = twin
    return best


def label_turn(outline_px, parcel_m, fit: Fit, front_at, side: str | None) -> Fit | None:
    """The fit turned by a quarter or half turn, so that the side of the sheet
    its street is written on (`side`, see WRITTEN_SIDES) faces its address
    point (`front_at`, metres).

    When that side faces away from the point by more than FRONT_WITHIN, each
    other quarter turn (refined within 3°, then checked by `straighten`) that
    overlaps the parcel within HALF_TURN_TIE of the fit and brings the side
    within FRONT_WITHIN of the point is tried; the one that overlaps most is
    returned. None otherwise.
    """
    from shapely.affinity import rotate, scale, translate

    if side not in SIDE_ANGLE or front_at is None or front_at.is_empty:
        return None
    base = to_math(outline_px)
    off = front_off(fit.angle + SIDE_ANGLE[side], place(base, fit).centroid, front_at)
    if off is None or off <= FRONT_WITHIN:
        return None
    o = scale(base, xfact=fit.scale, yfact=fit.scale, origin=(0, 0))
    pc = parcel_m.centroid

    def at(angle: float):
        g = rotate(o, angle, origin=(0, 0))
        c = g.centroid
        g = translate(g, pc.x - c.x, pc.y - c.y)
        union = g.union(parcel_m).area
        return (g.intersection(parcel_m).area / union if union else 0.0), pc.x - c.x, pc.y - c.y, angle

    best = None
    for q in (90, 180, 270):
        iou, dx, dy, angle = max(at((fit.angle + q + k / 4) % 360) for k in range(-12, 13))
        if iou < fit.iou - HALF_TURN_TIE:
            continue
        twin = straighten(outline_px, parcel_m, Fit(scale=fit.scale, angle=angle, dx=dx, dy=dy, iou=round(iou, 3)))
        if twin is None or twin.iou < fit.iou - HALF_TURN_TIE:
            continue
        off = front_off(twin.angle + SIDE_ANGLE[side], place(base, twin).centroid, front_at)
        if off is not None and off <= FRONT_WITHIN and (best is None or twin.iou > best.iou):
            best = twin
    return best


def sheet_m_per_px(long_cm: float | None, scale: float, long_px: int) -> float | None:
    """Metres on the ground per pixel of the scan, from the paper's long side and the sheet's scale."""
    return long_cm / 100 * scale / long_px if long_cm and long_px else None


def rasterize(geom, x0: float, y1: float, w: int, h: int, res: float):
    """A 0/1 float raster of a metric polygon, `res` metres a cell, top-left corner at (x0, y1)."""
    import cv2
    import numpy as np

    img = np.zeros((h, w), np.uint8)
    for poly in getattr(geom, "geoms", [geom]):
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        ring = lambda coords: np.array([[(x - x0) / res, (y1 - y) / res] for x, y in coords], np.int32)  # noqa: E731
        cv2.fillPoly(img, [ring(poly.exterior.coords)], 1)
        for hole in poly.interiors:
            cv2.fillPoly(img, [ring(hole.coords)], 0)
    return img.astype(np.float32)


def best_shift(g, parcel_img, x0: float, y1: float, res: float, toward=None) -> tuple[float, float, float]:
    """Slide a placed shape over the parcel's raster to where most of it falls
    inside: (cells inside, dx, dy). Every offset is tried at once, as a
    correlation of the two rasters.

    A drawing narrower than its parcel falls as far inside at several offsets.
    Given `toward` (a point, metres), the offset among those within SLIDE_TIE
    of the best that brings the shape's centre nearest to it is taken: the
    house's front onto its street. Otherwise the first best."""
    import math

    import cv2
    import numpy as np

    minx, miny, maxx, maxy = g.bounds
    tw, th = int(math.ceil((maxx - minx) / res)) + 1, int(math.ceil((maxy - miny) / res)) + 1
    t = rasterize(g, minx, maxy, tw, th, res)
    H, W = parcel_img.shape
    pad = np.zeros((H + 2 * th, W + 2 * tw), np.float32)
    pad[th : th + H, tw : tw + W] = parcel_img
    scores = cv2.matchTemplate(pad, t, cv2.TM_CCORR)
    _, inside, _, (cx, cy) = cv2.minMaxLoc(scores)
    if toward is not None:
        cys, cxs = np.nonzero(scores >= inside - SLIDE_TIE * t.sum())
        c = g.centroid
        dxs, dys = x0 + (cxs - tw) * res - minx, y1 - (cys - th) * res - maxy
        i = int(np.argmin((c.x + dxs - toward.x) ** 2 + (c.y + dys - toward.y) ** 2))
        return float(scores[cys[i], cxs[i]]), float(dxs[i]), float(dys[i])
    return inside, x0 + (cx - tw) * res - minx, y1 - (cy - th) * res - maxy


def way_by_atlas(rivals, outline_px, built_px, m_per_px: float, parcel_m, atlas_built):
    """Of the ways round that fit as well, the one whose built part overlaps the
    block atlas's built part of the parcel most, if by INSIDE_ATLAS_MARGIN; None
    when the atlas leaves under INSIDE_ATLAS_OPEN of the parcel open (it cannot
    say where the yard is) or no way wins by the margin."""
    from shapely.affinity import rotate, scale, translate

    if atlas_built is None or atlas_built.is_empty or atlas_built.area > (1 - INSIDE_ATLAS_OPEN) * parcel_m.area:
        return None
    drawn = to_math(built_px if built_px is not None and not built_px.is_empty else outline_px)

    def agreement(w):
        _, k, angle, dx, dy = w
        g = translate(rotate(scale(drawn, xfact=m_per_px * k, yfact=m_per_px * k, origin=(0, 0)), angle, origin=(0, 0)), dx, dy)
        union = g.union(atlas_built).area
        return g.intersection(atlas_built).area / union if union else 0.0

    rated = sorted(((agreement(w), w) for w in rivals), key=lambda r: -r[0])
    return rated[0][1] if rated[0][0] - rated[1][0] >= INSIDE_ATLAS_MARGIN else None


def front_off(angle: float, centre, point) -> float | None:
    """Degrees between the way a placed drawing's bottom faces (the bottom of the
    sheet, turned by `angle`) and the way from its `centre` to `point`. None
    when the point is under FRONT_MIN_M from the centre."""
    import math

    vx, vy = point.x - centre.x, point.y - centre.y
    if math.hypot(vx, vy) < FRONT_MIN_M:
        return None
    a = math.radians(angle)
    # Down the sheet is (0, -1) once `to_math` flips it; turned by `angle`.
    d = math.degrees(math.atan2(vy, vx) - math.atan2(-math.cos(a), math.sin(a))) % 360
    return min(d, 360 - d)


def way_by_address(rivals, base, m_per_px: float, front_at):
    """Of the ways round that fit as well, the one whose bottom faces the
    house's address point (`front_at`, metres): within FRONT_WITHIN degrees,
    every other way off by more than FRONT_OTHERS. None otherwise."""
    from shapely.affinity import rotate, scale, translate

    if front_at is None or front_at.is_empty:
        return None
    offs = []
    for w in rivals:
        _, k, angle, dx, dy = w
        g = translate(rotate(scale(base, xfact=m_per_px * k, yfact=m_per_px * k, origin=(0, 0)), angle, origin=(0, 0)), dx, dy)
        off = front_off(angle, g.centroid, front_at)
        if off is None:
            return None
        offs.append((off, w))
    offs.sort(key=lambda o: o[0])
    if offs[0][0] <= FRONT_WITHIN and all(o > FRONT_OTHERS for o, _ in offs[1:]):
        return offs[0][1]
    return None


def fit_inside(outline_px, parcel_m, m_per_px: float | None, built_px=None, atlas_built=None, front_at=None) -> Fit | None:
    """Fit a drawing that leaves part of its parcel out (an open yard) at the sheet's own scale.

    Each size in INSIDE_SCALES and each angle (every 3°, then every half
    degree near the best of each quarter turn) is slid to where the most of it
    falls inside the parcel, scored by the area inside less the area outside.

    A house that leaves a yard out of a near-rectangular parcel often fits as
    well turned half round, the yard at the other end. When another quarter
    turn scores within INSIDE_TIE of the best, the block atlas's built part of
    the parcel (`atlas_built`, metres) chooses: the way whose built part
    (`built_px`, else the outline) overlaps it most, if by INSIDE_ATLAS_MARGIN,
    and only when the atlas leaves at least INSIDE_ATLAS_OPEN of the parcel
    open. Failing that, the house's address point (`front_at`, metres) chooses
    (`way_by_address`): the sheets draw the street front at the bottom. When
    neither can tell, None is returned.

    Returns the fit with its `inside`, `covered`, `along`, `turn` and `ways`,
    or None when there is no scale to fit at, the best size is at either end
    of INSIDE_SCALES, or the way round cannot be told.
    """
    import math

    from shapely.affinity import rotate, scale, translate

    if outline_px is None or outline_px.is_empty or not m_per_px or parcel_m.area <= 0:
        return None
    base = to_math(outline_px)
    res = INSIDE_RES_M
    x0, y0, x1, y1 = parcel_m.bounds
    pimg = rasterize(parcel_m, x0, y1, int(math.ceil((x1 - x0) / res)) + 1, int(math.ceil((y1 - y0) / res)) + 1, res)
    cell = res * res

    def at(k: float, angle: float):
        g = rotate(scale(base, xfact=m_per_px * k, yfact=m_per_px * k, origin=(0, 0)), angle, origin=(0, 0))
        inside, dx, dy = best_shift(g, pimg, x0, y1, res)
        return 2 * inside * cell - g.area, dx, dy

    coarse = {a: at(1.0, a)[0] for a in range(0, 360, 3)}
    top = max(coarse, key=coarse.get)
    # The best angle of each quarter turn from the best, refined.
    ways = []
    for quarter in range(4):
        near = [a % 360 for a in range(top + 90 * quarter - 12, top + 90 * quarter + 13, 3)]
        start = max(near, key=coarse.get)
        best = None
        for k in INSIDE_SCALES:
            for q in range(-6, 7):
                score, dx, dy = at(k, start + q / 2)
                if best is None or score > best[0]:
                    best = (score, k, (start + q / 2) % 360, dx, dy)
        ways.append(best)
    ways.sort(key=lambda w: -w[0])
    if ways[0][0] <= 0:
        return None
    rivals = [w for w in ways if w[0] >= INSIDE_TIE * ways[0][0]]
    chosen, way_by = ways[0], None
    if len(rivals) > 1:
        chosen, way_by = way_by_atlas(rivals, outline_px, built_px, m_per_px, parcel_m, atlas_built), "atlas"
        if chosen is None:
            chosen, way_by = way_by_address(rivals, base, m_per_px, front_at), "address"
            if chosen is not None:
                # The address told the way round: bring the front onto the street too.
                score, k, angle, _, _ = chosen
                g = rotate(scale(base, xfact=m_per_px * k, yfact=m_per_px * k, origin=(0, 0)), angle, origin=(0, 0))
                _, dx, dy = best_shift(g, pimg, x0, y1, res, toward=front_at)
                chosen = (score, k, angle, dx, dy)
        if chosen is None:
            return None
    _, k, angle, dx, dy = chosen
    if k in (INSIDE_SCALES[0], INSIDE_SCALES[-1]):
        return None
    s = m_per_px * k
    g = translate(rotate(scale(base, xfact=s, yfact=s, origin=(0, 0)), angle, origin=(0, 0)), dx, dy)
    inter = g.intersection(parcel_m).area
    sides_ = parcel_m.boundary
    return Fit(
        scale=s,
        angle=angle,
        dx=dx,
        dy=dy,
        iou=round(inter / g.union(parcel_m).area, 3),
        turn=turn_between(g, parcel_m),
        inside=round(inter / g.area, 3),
        covered=round(inter / parcel_m.area, 3),
        along=round(sides_.intersection(g.boundary.buffer(ALONG_WITHIN_M)).length / sides_.length, 3),
        ways=len(rivals),
        way_by=way_by,
    )


def inside_holds(fit: Fit | None) -> bool:
    """True when a `fit_inside` fit lies inside its parcel, fills most of it and follows its sides."""
    return (
        fit is not None
        and fit.inside is not None
        and fit.inside >= MIN_INSIDE
        and (fit.covered or 0) >= MIN_COVERED
        and (fit.along or 0) >= MIN_ALONG
        and fit.turn is not None
        and fit.turn <= MAX_TURN
    )


def fit_at_own_scale(outline_px, parcel_m, m_per_px: float | None, built_px=None, atlas_built=None, front_at=None) -> Fit | None:
    """`fit_inside`, kept only when it `inside_holds`."""
    fit = fit_inside(outline_px, parcel_m, m_per_px, built_px, atlas_built, front_at)
    return fit if inside_holds(fit) else None


# ------------------------------------------------------------------ run

def trace(area: str = "cite", log: Callable[[str], Any] = print, limit: int | None = None) -> dict:
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import mapping, shape
    from shapely.ops import transform, unary_union

    unplaced: list[Plan] = []
    plans = load_plans(area, log, unplaced)
    if limit:
        plans = plans[:limit]

    to_l93 = Transformer.from_crs(VASSEROT_EPSG, 2154, always_xy=True).transform
    l93_to_wgs = Transformer.from_crs(2154, 4326, always_xy=True).transform
    alpage_q = quarters_of(area)["alpage"]

    # Addresses -> parcel ids.
    addr = shapefile.Reader(str(download_layer(ADDRESS_DRUID, ADDRESS_STEM, log)), encoding="latin-1")
    afields = [f[0] for f in addr.fields[1:]]
    address_index: dict[str, str] = {}
    unnamed: list[tuple[str, str, float, float]] = []
    # Each parcel's address points (street, Lambert 93 metres), to tell which
    # way round a drawing goes when the block atlas cannot (`way_by_address`).
    parcel_points: dict[str, list[tuple[str, tuple[float, float]]]] = {}
    for sr in addr.iterShapeRecords():
        d = dict(zip(afields, sr.record))
        if d.get("QUARTIER") not in alpage_q:
            continue
        x, y = sr.shape.points[0]
        parcel_points.setdefault(str(d["ID_PARC"]), []).append((norm(str(d.get("NOM_ENTIER") or "")), to_l93(x, y)))
        if not str(d.get("NOM_ENTIER") or "").strip():
            unnamed.append((str(d["NUM_VOIES"]), str(d["ID_PARC"]), x, y))
            continue
        address_index[address_key(str(d["NOM_ENTIER"]), str(d["NUM_VOIES"]))] = str(d["ID_PARC"])
    named_streets = {k.split("|")[0] for k in address_index}

    # Each sheet -> its parcels, and how they were found.
    matches: dict[str, tuple[list[str], str]] = {}
    matched_street: dict[str, str] = {}
    later = concordance(plans + unplaced, named_streets)
    for p in plans:
        street, how = resolve_street(p.street, named_streets)
        if street is None:
            # No point carries the name: try the unnamed points that lie on
            # the outline of a street still called the same today.
            name = display_name(p.adresse)
            outline = today_outline(name, log) if name else None
            if outline is not None:
                street, how = norm(name), MATCH_OUTLINE
                for number, pid in name_unnamed_points(unnamed, outline).items():
                    address_index.setdefault(address_key(street, number), pid)
        pids = match_parcels(street, list(p.numbers), address_index) if street else None
        if not pids:
            # A street opened or renumbered after the cadastre was drawn, or a
            # number it lacks: try the house's other address.
            for other, numbers in p.second:
                other_street, _ = resolve_street(other, named_streets)
                pids = match_parcels(other_street, list(numbers), address_index) if other_street else None
                if pids:
                    how, street = MATCH_SECOND, other_street
                    break
        if not pids:
            # A sheet drawn under a later address: the notes on the old
            # street's sheets give the house's 1836 address.
            pids = concordance_match(p, later, address_index, named_streets)
            if pids:
                how, street = MATCH_LATER, None
        if pids:
            matches[p.id] = (pids, how)
            matched_street[p.id] = street or ""

    # Parcel polygons by id (Lambert 93 metres).
    parc = shapefile.Reader(str(download_layer("qr091wq2775", PARCEL_STEM, log)), encoding="latin-1")
    pfields = [f[0] for f in parc.fields[1:]]
    wanted_ids = {pid for pids, _ in matches.values() for pid in pids}
    parcels = {}
    for sr in parc.iterShapeRecords():
        d = dict(zip(pfields, sr.record))
        pid = str(d.get("ID_ALPAGE") or d.get("NUM_PARC"))  # addresses use ID_ALPAGE
        if pid in wanted_ids:
            g = shape(sr.shape.__geo_interface__)
            parcels[pid] = transform(to_l93, g if g.is_valid else g.buffer(0))

    # The block atlas's built parts, to tell which way round a drawing that
    # leaves its yard out goes (`fit_inside`).
    from rpr.sources.model3d import load_atlas
    from shapely.strtree import STRtree

    wgs_to_l93 = Transformer.from_crs(4326, 2154, always_xy=True).transform
    atlas, atlas_yards = load_atlas(CACHE, AREAS[area]["bbox"], wgs_to_l93, log)
    atlas_tree = STRtree(atlas)
    yards_tree = STRtree(atlas_yards)

    def atlas_part(parcel):
        near = [atlas[i] for i in atlas_tree.query(parcel)]
        return unary_union(near).intersection(parcel) if near else None

    def atlas_yard(parcel):
        near = [atlas_yards[i] for i in yards_tree.query(parcel)]
        return unary_union(near).intersection(parcel) if near else None

    def front_point(plan_id: str):
        """Where the house's front is: the middle of its parcels' address points
        on the street the sheet was matched by, else of all their points."""
        from shapely.geometry import MultiPoint

        points = [pt for pid in matches[plan_id][0] for pt in parcel_points.get(pid, [])]
        on_street = [xy for street, xy in points if street and street == matched_street[plan_id]]
        chosen = on_street or [xy for _, xy in points]
        return MultiPoint(chosen).centroid if chosen else None

    def street_points(plan_id: str) -> dict:
        """The middle of its parcels' address points on each named street."""
        from shapely.geometry import MultiPoint

        by: dict[str, list] = {}
        for pid in matches[plan_id][0]:
            for street, xy in parcel_points.get(pid, []):
                if street:
                    by.setdefault(street, []).append(xy)
        return {s: MultiPoint(xys).centroid for s, xys in by.items()}

    out_dir = CACHE / "plans"
    out_dir.mkdir(parents=True, exist_ok=True)
    features, stats = [], {"no parcel match": 0, "no drawing found": 0, "poor fit": 0, "traced": 0, "image missing": 0, "wrong scale": 0, "turned": 0, "turned back": 0, "ink read in part": 0, "open yard": 0, "own scale": 0, "scan of another house": 0, "thin lines": 0, "grey wash": 0, "grey walls": 0, "half turned": 0, "corner turned": 0, "label turned": 0, "pale rooms": 0, "whole drawing": 0, "ink yards": 0}
    for p in plans:
        if p.id not in matches or any(pid not in parcels for pid in matches[p.id][0]):
            stats["no parcel match"] += 1
            continue
        if p.id in OTHER_HOUSE:
            stats["scan of another house"] += 1
            continue
        pids, how = matches[p.id]
        pid = "+".join(pids)
        if len(pids) > 1:  # one sheet for two houses ("n°6 et 8"): fit it to both parcels
            parcels[pid] = unary_union([parcels[i] for i in pids]).buffer(0.05).buffer(-0.05)
        img = out_dir / f"{p.id}.jpg"
        if not img.exists():
            try:
                net.download(p.image, img, timeout=120)
            except Exception:
                stats["image missing"] += 1
                continue

        def front_of(fit: Fit, outline, side: str = "bottom") -> float | None:
            """Degrees between the way one side of the fitted drawing faces (its bottom unless said) and its address point."""
            pt = front_point(p.id)
            off = front_off(fit.angle + SIDE_ANGLE[side], place(to_math(outline), fit).centroid, pt) if pt is not None else None
            return round(off) if off is not None else None

        def try_reading(seg, counts: Counter, walled: bool = False) -> dict | None:
            """Fit one reading of the sheet; the footprint as a feature, or None."""
            prop_mask, built_mask, _, walls_only, drawing = seg
            outline = mask_polygons(prop_mask, 3.0)
            built = mask_polygons(built_mask, 2.0)

            def at_own_scale() -> Fit | None:
                return fit_at_own_scale(
                    outline,
                    parcels[pid],
                    sheet_m_per_px(p.long_cm, p.scale, max(prop_mask.shape[:2])),
                    built,
                    atlas_part(parcels[pid]),
                    front_point(p.id),
                )

            fit = register(outline, parcels[pid])
            placed, half_turned, corner_turned, label_turned = "overlap", False, False, False
            side = WRITTEN_SIDE.get(p.id)
            if drawing == SEGMENT_GREY:
                # A grey reading is the washed rooms alone: the stairs and
                # passages left white are not in it, so fitting it by areas
                # blows it up to fill the parcel (rue du Cloître-Notre-Dame n°8
                # fitted at 1:260 so). It is fitted at the sheet's own scale only.
                fit = None
            if built is not None and drawing != SEGMENT_INK and (fit is None or fit.iou < MIN_IOU):
                # Perhaps an open yard left out of the drawing: try it at the sheet's own scale.
                yard = at_own_scale()
                if yard:
                    fit, placed = yard, "inside"
                    counts["open yard"] += 1
            if fit is None or built is None or (fit.iou < MIN_IOU and placed == "overlap"):
                counts["poor fit"] += 1
                return None
            sheet_m = fit.scale * max(prop_mask.shape[:2])
            if drawing == SEGMENT_INK and sheet_m > MAX_INK_SHEET_M:
                counts["poor fit"] += 1
                return None
            scale = fitted_scale(sheet_m, p.long_cm)
            if not scale_holds(scale, p.scale):
                # Fitting these at the sheet's own scale does not help: of the 11
                # Cité sheets rejected so, 10 fitted at 1.6 to 4.7 times the
                # sheet's scale, a drawing read in part (a pink patch in a sheet
                # washed grey, ink walls read as a hull) far too small to cover
                # its parcel, and one (rue des Marmousets n°20) at 0.6 times, a
                # drawing larger than its parcel. None holds inside its parcel.
                counts["poor fit"] += 1
                counts["wrong scale"] += 1
                return None
            if placed == "overlap":
                straight = straighten(outline, parcels[pid], fit)
                if straight is None:
                    # The overlap is best only askew: the drawing differs a little
                    # from the parcel, and taking the size from the areas lets it
                    # settle turned. Try it again at the sheet's own scale.
                    straight = at_own_scale()
                    if straight is None:
                        counts["poor fit"] += 1
                        counts["turned"] += 1
                        return None
                    placed = "own scale"
                    counts["own scale"] += 1
                    sheet_m = straight.scale * max(prop_mask.shape[:2])
                    scale = fitted_scale(sheet_m, p.long_cm)
                fit = straight
                if placed == "overlap" and side in (None, "bottom"):
                    turned = half_turn(outline, parcels[pid], fit, front_point(p.id))
                    if turned is not None:
                        fit, half_turned = turned, True
                        counts["half turned"] += 1
                    else:
                        turned = corner_turn(outline, parcels[pid], fit, street_points(p.id))
                        if turned is not None:
                            fit, corner_turned = turned, True
                            counts["corner turned"] += 1
                if placed == "overlap" and not (half_turned or corner_turned):
                    turned = label_turn(outline, parcels[pid], fit, front_point(p.id), side)
                    if turned is not None:
                        fit, label_turned = turned, True
                        counts["label turned"] += 1
            if fit.turned_back and drawing == SEGMENT_INK:
                # A reading of the ink walls that fits only once turned back is
                # rejected. When the walls on one side are too pale or broken to
                # read, the walled area falls back on a hull whose diagonal cuts
                # through the rooms, and the best overlap comes out askew. On the
                # Cité all four such fits were read in part, checked by eye: rue des
                # Marmousets n°15 and rue Chanoinesse n°8 (traced before this
                # check), rue de la Pelleterie n°9 and rue de Perpignan n°11.
                # Read again closed by their thin lines, three of them fit
                # without a turn; rue de la Pelleterie n°9 still does not.
                counts["poor fit"] += 1
                counts["ink read in part"] += 1
                return None
            if fit.turned_back:
                counts["turned back"] += 1
            footprint = place(to_math(built), fit).intersection(parcels[pid].buffer(0.5))
            if footprint.is_empty:
                counts["poor fit"] += 1
                return None
            ink_share, yards = None, 0
            if drawing == SEGMENT_INK:
                # The walls close the yards too: leave out the parts of the
                # walled area that the block atlas marks as yards (`ink_yards`).
                parts = [mask_polygons(m, 2.0) for m in ink_rooms(img, prop_mask)]
                placed_parts = [place(to_math(g), fit).intersection(parcels[pid].buffer(0.5)) for g in parts if g is not None]
                found = ink_yards(placed_parts, atlas_yard(parcels[pid]))
                if found:
                    ink_share = round(footprint.area / parcels[pid].area, 2)
                    footprint = footprint.difference(unary_union(found))
                    yards = len(found)
                    counts["ink yards"] += 1
            wash_share = None
            if (drawing == SEGMENT_PINK and not walls_only) or walled:
                # The fit is made with the plainly pink rooms; the footprint
                # takes the pale rooms, stairs and walls too (`pale_rooms`).
                # A walled grey reading takes its rooms washed pale grey too.
                whole_mask = pale_rooms(img, prop_mask, built_mask, grey=walled)
                whole = mask_polygons(whole_mask, 2.0) if whole_mask is not None else None
                if whole is not None:
                    read = place(to_math(whole), fit).intersection(parcels[pid].buffer(0.5))
                    if read.area > PALE_GAIN * footprint.area:
                        wash_share = round(footprint.area / parcels[pid].area, 2)
                        footprint = read.union(footprint)
                        counts["pale rooms"] += 1
            return (
                {
                    "type": "Feature",
                    "properties": {
                        "parcel": pid,
                        "plan": p.id,
                        "address": p.adresse.replace("Paris - ", ""),
                        "cote": p.cote,
                        "url": p.url,
                        "iou": fit.iou,
                        "match": how,
                        "year": p.year,
                        "walls_only": walls_only,
                        "drawing": drawing,
                        "sheet_m": round(sheet_m),
                        "scale": round(scale) if scale else None,
                        "turn": fit.turn,
                        "turned_back": fit.turned_back or None,
                        "half_turned": half_turned or None,
                        "corner_turned": corner_turned or None,
                        "label_turned": label_turned or None,
                        "placed": placed,
                        "inside": fit.inside,
                        "covered": fit.covered,
                        "along": fit.along,
                        "ways": fit.ways if placed != "overlap" else None,
                        "way_by": fit.way_by,
                        "front_off": front_of(fit, outline),
                        # The side the sheet writes its street on, and how far it faces from the point.
                        "written_side": side,
                        "written_off": front_of(fit, outline, side) if side else None,
                        "built_share": round(footprint.area / parcels[pid].area, 2),
                        "wash_share": wash_share,
                    }
                    # The share the walled area covered, and the yards left out of it.
                    | ({"ink_share": ink_share, "yards": yards} if yards else {}),
                    "geometry": mapping(transform(l93_to_wgs, footprint)),
                }
            )
        seg = segment(img)
        if seg is None:
            stats["no drawing found"] += 1
            continue
        counts: Counter = Counter()
        feature = try_reading(seg, counts)
        if feature is None and seg[4] == SEGMENT_INK:
            # The walls may be open on a side drawn thin: read them again
            # closed by the thin lines (`walled_area`). Tried only when the
            # walls alone fail, since the hull of an open street front is the
            # better reading on 7 of the 24 sheets traced so (quai des Orfèvres
            # n°74 and 76, rue de la Lanterne n°15 among them).
            again = segment(img, thin=True)
            if again is not None and (again[0] != seg[0]).any():
                retry: Counter = Counter()
                feature = try_reading(again, retry)
                if feature is not None:
                    counts = retry
                    counts["thin lines"] += 1
                    feature["properties"]["thin_lines"] = True
        if feature is None and seg[4] == SEGMENT_INK:
            # The walls may be broken into clusters by windows and doors, and
            # the largest one is only a strip of the house: read the drawing
            # whole (`drawing_walls`). Tried after the others, so that no sheet
            # they trace changes.
            again = segment(img, whole=True)
            if again is not None and again[4] == SEGMENT_INK and (again[0] != seg[0]).any():
                retry = Counter()
                feature = try_reading(again, retry)
                if feature is not None:
                    counts = retry
                    counts["whole drawing"] += 1
                    feature["properties"]["whole_drawing"] = True
        if feature is None:
            # Some sheets wash their rooms in grey, not pink: read the grey
            # wash. Tried last, so that no sheet the other readings trace
            # changes.
            again = segment(img, grey=True)
            if again is not None:
                retry = Counter()
                feature = try_reading(again, retry)
                if feature is not None:
                    counts = retry
                    counts["grey wash"] += 1
        if feature is None:
            # A grey wash leaves the stair halls, passages and yards white:
            # read the property from the walls that close them
            # (`walled_property`). Tried last, so that no sheet the other
            # readings trace changes.
            again = segment(img, grey=True, walled=True)
            if again is not None:
                retry = Counter()
                feature = try_reading(again, retry, walled=True)
                if feature is not None:
                    counts = retry
                    counts["grey walls"] += 1
                    feature["properties"]["walled"] = True
        for k, v in counts.items():
            stats[k] += v
        if feature is not None:
            stats["traced"] += 1
            features.append(feature)
    out = traced_path(area)
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(
        {
            "type": "FeatureCollection",
            "metadata": {
                "area": area,
                "source": "Archives nationales, Plans cadastraux des immeubles de Paris 1809-1856 (Licence Ouverte 2.0); parcels: ALPAGE (ODbL)",
                "min_iou": MIN_IOU,
                **stats,
            },
            "features": features,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    out.write_text(re.sub(r"(-?\d+\.\d{7})\d+", r"\1", text), encoding="utf-8")
    log(f"plans: {stats}")
    return {"area": area, **stats, "file": out.relative_to(paths.DATA_DIR).as_posix()}


def traced_path(area: str) -> Path:
    return area_file(area, "traced")
