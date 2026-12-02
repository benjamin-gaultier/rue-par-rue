---
stream: cite1836
priority: 3
status: done
done: 2026-12-02, PR #NN — none of these sheets draws its neighbours: each draws one house whose walls windows and doors break into clusters, and the largest was one strip (the facade written on each matches the whole drawing). Read whole, all nine are traced and rue de Perpignan n°1 too: 134 → 144 traced, none lost or changed, median IoU 0.83 → 0.85; yards of ink sheets in cite1836-ink-yards
added: 2026-11-29
needs: [cite1836-ink-read-in-part]
---
# Ink sheets that draw the neighbours' walls too

Why: some ink sheets draw the house with its neighbours on either side, all in the same thick ink (rue de la Pelleterie n°5, 7, 9, 11 and 13, plans 8263 to 8267; rue de Perpignan n°9, plan 8270; rue Chanoinesse n°14 and n°20, plans 8089 and 8086; rue de la Licorne n°16, plan 8205). The reader keeps the largest group of walls, which may be the house, part of it or a neighbour, and the thin lines that close it can run on to the next house. Read whole, rue de la Pelleterie n°5, 11 and 13 (plans 8263, 8266, 8267) look right by eye yet are still rejected, so either the reading or the parcel is wrong for them. They stay on the block atlas's built part.

Done when: each of these sheets is sorted by eye (reading right but sheet and parcel disagree, reading wrong, other) with the reason in the PR, and the ones whose reading is right but rejected are traced or explained; nothing traced today lost.

Notes: `segment(path, thin=True)`, `thin_lines()` and `walled_area()` in `pipeline/rpr/sources/vasserot_plans.py`; PR #48 added the thin-line reading as a second try. The house's walls are usually the group the sheet's title or number sits under; the parcel's width at the street (from ALPAGE) could pick the right strip among the drawn ones.
