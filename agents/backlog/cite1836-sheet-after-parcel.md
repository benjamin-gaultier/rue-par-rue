---
stream: cite1836
priority: 4
status: open
added: 2026-12-02
needs: [cite1836-cloitre-fits]
---
# Sheets drawn after a change their 1836 parcel does not show

Why: three canons' houses of the rue du Cloître-Notre-Dame (n°20, plan 8123; n°8, 8127; n°6, 8128, drawn 1851) are read whole from the walls around their grey wash and lie inside their parcel (90% to 98% of each drawing inside, 85% to 90% of the parcel covered), but each disagrees with the parcel on one side, so their walls run along only 53%, 69% and 59% of the parcel's sides (70% needed) and the houses are still drawn from the block atlas. The sheets match their own written areas (n°20: 518 m² drawn, 523.30 written; n°6: 425 and 448.35), so the reading is right: the house changed between 1836 and 1851, or the parcel was cut differently.

Done when: the fits that fail only on `along`, with inside ≥ 0.9, covered ≥ 0.8 and turn ≤ 6°, are each checked by eye against the block atlas and the sheet's own notes, and a rule is written for when such a sheet may stand for its house in 1836 (for example: only the parts of the drawing inside the parcel, flagged as drawn after 1836), or the reason not to is written in the README. No sheet traced today lost or changed.

Notes: `inside_holds` and `fit_inside` in `pipeline/rpr/sources/vasserot_plans.py`. n°20's parcel takes in a strip east of the sheet's yard A and a south-west corner the sheet does not have; n°8's passage runs past the parcel's east side and two of the parcel's corners are not on the sheet; n°6's front stands about 4 m forward of the parcel's (an alignment?) and the parcel's west wing is not on the sheet. Other streams' sheets may fail the same way: count the poor fits that fail only on `along`.
