"""The rue d'Arcole's first widening, in 1837, placed from dated house plans.

In 1836 the way from the parvis Notre-Dame to the quai was two lanes about
4.5 m wide: the rue Saint-Pierre-aux-Bœufs and the rue du Chevet-Saint-Landry.
A royal ordinance of 4 March 1834 set them on "une seule ligne droite" 12 m
wide. The works were declared of public use on 13 May 1836, the street was
named rue d'Arcole on 13 February 1837, and the houses were cut back that
year (Lazare, Dictionnaire des rues de Paris, 1844, "Arcole (rue d')"). What
was left of them stood until the street was moved east in 1865-1866 (the
`rue-d-arcole` clearance in clearances.py).

No plan of the new line has been found. It is placed from two of its
corners, read off house plans drawn before and after the works (Archives
nationales, plans cadastraux des immeubles de Paris, CP/F/31/22):

* West side, at the quai. Richard's corner house, 25 quai Napoléon, has an
  11.40 m quai front on the plan drawn before the works (pièce 193) and about
  4.3 m on the plan of 1839, now "2 rue d'Arcole" (pièce 21, measured with its
  30 m scale bar). The new corner is 7.1 m along the quai from the 1836
  corner of parcel PA7858.
* East side, at the parvis. The L-shaped house of rue d'Arcole n°19 (pièce 10,
  1840: 9.0 m on the parvis, a 17.4 m by 7.1 m wing) fits parcel PA7895 with its
  street front 2.5 m behind the 1836 one.

A 12 m strip through those two corners runs at 55.8° from east. Two other
plans check it: n°15 (pièce 8, 1840) is written 16 m deep to the impasse
Sainte-Marine, and the strip leaves 17.2 m; Martinon's corner lot at the quai
lost 1.35 m between 1825 and 1840 (pièces 191 and 192), and the strip takes
1.2 m. So the line is good to about a metre and a half.

The strip runs Lazare's 165 m from the quai toward the parvis. Lazare names
three houses still to be cut back in 1844: nos 6, 10 and 12 (parcels PA7861,
PA7863 and PA7862, from the plans' index). When they were is not known: they
keep their fronts until 1866.

Everything here is in Lambert 93 metres (EPSG:2154).
"""

from __future__ import annotations

import math
from typing import Any

YEAR = 1837  # the first year the cut-back fronts are gone
WIDTH_M = 12.0  # ordinance of 4 March 1834
LENGTH_M = 165.0  # Lazare 1844, from the quai to the parvis

# The new west line at the quai (Richard's corner after the works) and the new
# east line at the parvis (n°19's street front): see the module docstring.
WEST_AT_QUAI = (652307.2, 6861856.5)
EAST_AT_PARVIS = (652233.9, 6861727.3)

# Nos 6, 10 and 12: still to be cut back in 1844 (Lazare).
KEPT = ("PA7861", "PA7863", "PA7862")

MIN_CUT_M2 = 2.0  # smaller overlaps are within the line's error: the house is left whole
MIN_DEPTH_M = 2.0  # a back part thinner than this cannot stand as a house: it goes too

_PLANS = "Archives nationales, plans cadastraux des immeubles de Paris, CP/F/31/22 pièces 8, 10, 21 and 191-193"
SOURCE = (
    "Lazare, Dictionnaire administratif et historique des rues de Paris (1844), \"Arcole (rue d')\"; "
    + _PLANS
    + ", read before and after the works"
)
URL = "https://fr.wikisource.org/wiki/Dictionnaire_administratif_et_historique_des_rues_de_Paris_et_de_ses_monuments/Arcole_(rue_d%E2%80%99)"
LINE_NOTE = (
    "The line, set straight by the royal ordinance of 4 March 1834, is placed from house plans drawn before and after "
    "the works, to about 1.5 m. The year is reasoned: Lazare (1844) says the works of 1837 were pressed on, and that "
    "only nos 6, 10 and 12 were still to be cut back."
)
NOTE = "In 1837 the rue d'Arcole was widened to 12 m and the houses in front of its new line were cut back. " + LINE_NOTE
FRONT_NOTE = "In 1837 the rue d'Arcole was widened to 12 m and this house lost its front; its back is shown from then on. " + LINE_NOTE
TAKEN_NOTE = "In 1837 the rue d'Arcole was widened to 12 m and its new line took this house, or left too little of it to stand. " + LINE_NOTE
BACK_NOTE = "Shown from 1837: the front of the house was cut off that year to widen the rue d'Arcole."
KEPT_NOTE = (
    "Lazare (1844) names it among the three houses still to be cut back to the rue d'Arcole's 1837 line. "
    "When they were is not known, so its front stands until then."
)


def direction() -> tuple[float, float]:
    """Unit vector along the street, from the parvis toward the quai.

    The strip's west line passes through WEST_AT_QUAI and its east line, WIDTH_M
    to the right, through EAST_AT_PARVIS: the street turns away from the line
    joining the two corners by asin(width / their distance)."""
    dx, dy = EAST_AT_PARVIS[0] - WEST_AT_QUAI[0], EAST_AT_PARVIS[1] - WEST_AT_QUAI[1]
    joining = math.atan2(dy, dx) % math.pi  # the corners' line, pointing north-east
    angle = joining - math.asin(WIDTH_M / math.hypot(dx, dy))
    return math.cos(angle), math.sin(angle)


def band():
    """The 1837 street: a WIDTH_M strip, LENGTH_M long from the quai toward the parvis."""
    from shapely.geometry import Polygon

    ux, uy = direction()
    ex, ey = uy, -ux  # across the street, toward the east line
    x, y = WEST_AT_QUAI
    back = (x - LENGTH_M * ux, y - LENGTH_M * uy)
    return Polygon([(x, y), back, (back[0] + WIDTH_M * ex, back[1] + WIDTH_M * ey), (x + WIDTH_M * ex, y + WIDTH_M * ey)])


def cut(parcel: str, piece, street=None):
    """What the 1837 widening left of one 1836 house (metres).

    None when it left the house whole: the house is off the line, the overlap
    is under MIN_CUT_M2, or it is one of the KEPT houses. Otherwise the part
    that stood on, without pieces thinner than MIN_DEPTH_M; empty when the line
    took it all."""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    street = street if street is not None else band()
    if parcel in KEPT or not piece.intersects(street) or piece.intersection(street).area < MIN_CUT_M2:
        return None
    back = piece.difference(street)
    parts = [g for g in getattr(back, "geoms", [back]) if g.geom_type == "Polygon" and not g.buffer(-MIN_DEPTH_M / 2).is_empty]
    return unary_union(parts) if parts else Polygon()


def crosses_kept(parcel: str, piece, street=None) -> bool:
    """True for a KEPT house that the line runs through: it keeps its front."""
    street = street if street is not None else band()
    return parcel in KEPT and piece.intersection(street).area >= MIN_CUT_M2


def summary(houses: int) -> list[dict[str, Any]]:
    """The metadata row for the houses the widening cut back."""
    if not houses:
        return []
    return [{"id": "rue-d-arcole-1837", "until": YEAR, "note": NOTE, "source": SOURCE, "url": URL, "reasoned": True, "houses": houses}]
