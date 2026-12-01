---
stream: cite1836
priority: 3
status: done
done: 2026-12-01, PR #71: pink-washed footprints read with their pale rooms, stairs and walls; median built share 0.74 → 0.94, median IoU with the block atlas 0.75 → 0.87, 134 sheets still traced
added: 2026-11-29
needs: []
---
# Traced houses smaller than the built area their sheet writes

Why: the footprint of a traced house is the pink wash the segmenter finds. Where the wash is pale, or the stairs, passages and thick walls are left unwashed, the footprint comes out ragged and much smaller than the house, and the 3D model draws it so. Rue Saint-Landry n°4 (plan 8292, traced in PR #45) writes "Superficie en bâtiment 38,29" and "en cour 6,08" beside its drawing; the traced footprint covers 21 m², where the block atlas gave 40 m². It has the second lowest `built_share` (0.37) of the 120 traced sheets; plans 8291 (0.33), 8149 (0.38), 111, 8273 (0.42) and 113 (0.44) are next (median 0.745).

Done when: the built part of a traced sheet is read whole (the walls and unwashed rooms inside the property, less the yards the sheet leaves white or grey), or compared with the block atlas's built part of the parcel and the atlas kept where the reading is far smaller; the 10 lowest `built_share` sheets checked by eye against their scans, with the areas written on them, and the numbers in the PR.

Notes: `segment()` and the `built` polygons in `pipeline/rpr/sources/vasserot_plans.py`; `load_traced()` in `pipeline/rpr/sources/model3d.py` closes only 0.4 m gaps. The written areas are in the sheet's margin (about 1830 sheets: "Superficie en bâtiment", "en cour", "total").
