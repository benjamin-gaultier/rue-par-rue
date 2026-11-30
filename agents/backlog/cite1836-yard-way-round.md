---
stream: cite1836
priority: 3
status: done
done: 2026-11-30, PR #66: where the block atlas marks the whole parcel built, the way whose bottom (the street front on the sheets) faces the house's address point is taken, and the drawing slid toward that point: 131 → 134 traced (rue Basse-des-Ursins n°15, rue Haute-des-Ursins n°3 et 5, rue de la Cité n°9), none lost or changed, 104 → 105 parcels on a traced footprint in the model; the same check shows 35 overlap fits half turned (follow-up in cite1836-half-turned-fits)
added: 2026-11-28
needs: [cite1836-open-yards]
---
# Which end of the parcel faces the street

Why: two sheets that leave an open yard out fit their parcel well, but as well turned half round, and the block atlas marks the whole parcel built, so it cannot say where the yard is: rue Basse-des-Ursins n°15 (plan 8077) and rue Haute-des-Ursins n°3 et 5 (plan 8181). They are not traced. Other near-rectangular sheets will meet the same tie.

Done when: the way round is chosen from a source when the atlas cannot (for example: the house fronts the street its ALPAGE address point lies on, so the side of the parcel nearest that point is the front, and the drawing's front, the side with the street name or the door to the street, goes there), these two sheets traced if the fit holds, and no accepted fit visibly wrong in a check by eye.

Notes: `fit_inside()` in `pipeline/rpr/sources/vasserot_plans.py` returns None when `ways` > 1 and the atlas cannot tell. The address points are already read in `trace()` (`addr`, layer Num_Voies_Vasserot): keep their positions. Most sheets write the street's name along the front ("Rue des Marmousets" under the drawing), which OCR need not read: the side of the drawing nearest the bottom of the sheet is usually the front.
