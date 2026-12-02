---
stream: cite1836
priority: 3
status: open
added: 2026-12-02
needs: [cite1836-ink-neighbours]
---
# Ink sheets build over their yards

Why: a sheet drawn in ink is read from its walls, and the whole walled area becomes the footprint, yards included. In the 3D model a traced footprint replaces the block atlas's built part, so the yards of these houses are built over. Rue Chanoinesse n°16 (plan 8088) covers 0.96 of its parcel where the atlas marks 0.45 as built; n°14, 18 and 20 (plans 8089, 8087, 8086) cover 0.95 to 0.99 against 0.57 to 0.72. The sheets name their yards ("cour", "1re cour", "cour ou terrasse").

Done when: the yards of the ink sheets on the rue Chanoinesse are left out of their footprints, read from the sheet (for instance a closed room with no wall ink of its own, larger than any room, or the block atlas's yard where it falls inside a large unwalled room), and the footprints of the ink sheets with no yard (rue de la Pelleterie, rue de la Juiverie) do not change. Give for each ink sheet the share of its parcel built before and after, beside the atlas's.

Notes: `segment` and `walled_area` in `pipeline/rpr/sources/vasserot_plans.py` fill the walls' outer outline; `drawing_walls` (PR for cite1836-ink-neighbours) reads the whole drawing. `load_traced` and the parcel loop in `pipeline/rpr/sources/model3d.py` take the traced footprint over the atlas. The atlas yards come from `load_atlas`.
