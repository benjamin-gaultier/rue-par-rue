---
stream: cite1836
priority: 3
status: done
done: 2026-12-02, PR #PRNUM — a grey sheet whose grey reading fails is read again from the walls around its wash (white stair halls, passages and yards closed by them, a yard open through its gateway closed across its mouth), its footprint the rooms read whole: 144 → 150 traced, none lost or changed; n°4 (8129) traced (IoU 0.98, 205 m² against 215.25 written), with five other sheets; n°20, n°8 and n°6 lie inside their parcel but disagree with it on one side (README; follow-up in cite1836-sheet-after-parcel); yards read as built in cite1836-walled-yards-read-as-wash
added: 2026-11-30
needs: [cite1836-grey-wash]
---
# The four grey sheets of the rue du Cloître-Notre-Dame

Why: the canons' houses of the cloister, among the oldest on the island, are still drawn from the block atlas. Their sheets (plans 8123, 8127, 8128, 8129, drawn 1851) are now read from their grey wash, but none fits: n°20 (8123) covers only 62% of its parcel at its own scale; n°8 (8127) settles turned 36°; n°6 (8128) fits only turned 21°; n°4 (8129) finds no fit inside. The grey reading is the washed rooms alone: the stairs, passages and yards left white are not in the outline, so the outline is smaller than the property, and its shape differs from the parcel's.

Done when: the property outline of a grey sheet takes in the white rooms its walls close (the thin and thick lines around the stairs and yards, as `thin_lines` does for ink), each of the four is fitted or the reason it does not fit is written in the README (a sheet of 1851 may draw the house after a change the 1836 parcel does not show; n°4's sheet notes its yard "A" was built over later), and no sheet traced today lost or changed.

Notes: `segment(grey=True)` in `pipeline/rpr/sources/vasserot_plans.py`; the sheets write their built and yard areas beside the drawing (n°4: 215.25 m² built, 48.80 m² yard), which a check could compare with the fitted outline.
