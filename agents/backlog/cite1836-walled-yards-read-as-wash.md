---
stream: cite1836
priority: 4
status: open
added: 2026-12-02
needs: [cite1836-cloitre-fits]
---
# Yards counted as built on walled grey readings

Why: the walled grey reading (`walled: true`) takes as built every room 8 or more darker than the paper. On rue des Marmousets n°3 (plan 8210) part of the two yards and the garden reads so, and the footprint is 210 m² against 162.15 written as built; rue de Glatigny n°9 (8177) gives 134 m² against 112.20, impasse Sainte-Marine n°4 231 against 204.40. The model then builds over part of a yard.

Done when: the six walled footprints come within a tenth of their written built area (or the README says why one cannot), and no other sheet traced today changes.

Notes: `pale_rooms(grey=True)` in `pipeline/rpr/sources/vasserot_plans.py`. The yards are written on the sheet ("1re cour", "2e cour", "Jardin") and are often stained or shaded unevenly; a yard is closed by walls on all sides but has no inner walls, doors or stairs. The written areas are in the README (section 2 of the tracing).
