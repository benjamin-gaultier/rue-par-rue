---
stream: cite1836
priority: 3
status: open
added: 2026-12-04
needs: [cite1836-ink-yards]
---
# Ink outlines that take in the blank paper beside the drawing

Why: on some ink sheets of the rue Chanoinesse the walled area runs past the house onto blank paper, so the outline that is fitted to the parcel is not the house's. Rue Chanoinesse n°12 (plan 8090, `thin_lines`) takes in a strip of paper as wide as its yard along its right side; n°16 (8088) is closed by its hull, which cuts a triangle of paper below its right wing; n°8 (8092, `thin_lines`) takes in strips on both sides. The footprint is clipped to the parcel, but the fit itself is shaped by the wrong outline, and on n°12 it moves the 1re cour so that the block atlas's yard covers only a third of it (0.33), and the yard stays built.

Done when: these three outlines follow the drawing's walls (no part of the walled area lies on blank paper with no ink around it), checked against their scans, with IoU and built share before and after; no traced sheet lost.

Notes: `walled_area`, `thin_lines` and `closed_shape` in `pipeline/rpr/sources/vasserot_plans.py`; the hull is taken when the closed outline covers under OPEN_SHARE of it. The thin lines kept inside the box grown by THIN_BOX_GROW may include the grey wash the sheets paint along the neighbours' side, or the margin's ruled line. `ink_rooms` shows the parts of each outline (a part with no ink around it is paper).
