---
stream: look
priority: 3
status: blocked
added: 2026-11-30
needs: []
---
# Find why long street walls have no windows, and give them their windows

Why: in many target shots whole stretches of wall along the street are blind: grey render with stains, no window and no door from the ground to the eaves. Shots: 1836-licorne (most of the left side), 1836-haut-moulin (left side), 1865-colombe (the left block and the right wall), 1836-barillerie (left foreground), 1790-gervais-laurent. In Marville a wall facing a street of the old Cité is pierced on every floor: rows of tall windows with shutters, doors and shopfronts at the bottom. Blind walls show only where a house stands above its neighbour (the gable on the left of Saint-Christophe). A street lined with blind walls reads at once as a model.

Done when: the cause is found and written in the PR; on the named shots the street-facing walls show windows; the judges prefer the change on 1836-licorne, 1836-haut-moulin and 1865-colombe; and it passes the merge rule of the look stream (agents/look/README.md). Positions, footprints and heights do not change.

Notes: a wall is drawn blind when its party flag is set (`flags > 0.5`, the "party walls: blind" branch in `web/src/cityshaders.ts` around line 733). The flag comes from `probe` in `addBuilding` and `neighbours.covers` in `buildCity`, `web/src/citygen.ts`, which marks an edge as party if any building whose life overlaps this one's covers a point just outside it. That test is not by year: a house standing 1700–1866 and a neighbour built in 1850 (or a later building on a widened street) "coexist", so the wall stays blind in 1836, before the neighbour stands. The shader already knows the neighbours' years (`h1`, `until1`, `from2`, `nbH`); when no neighbour stands in `u_year` the wall could fall through to the facade branch instead of staying blind. This is only a guess: check first with a count of party edges that face a street, and with the 3D view at the shot positions in `tools/shots/shots.json`. Windows and their variety are free under LOOK.md; whether a wall touches a neighbour is geometry from sources, so explain any change of rule in the PR. Check the 1900 and today guard shots too, where some of these walls may be real party walls with painted adverts.

Blocked (2026-12-01, PR #68, two tries): the causes are found and fixed in the PR, and the judges now prefer it on both aims (licorne 2/3, haut-moulin 3/3) and on barillerie, marmousets and gervais-laurent, with no new defect and the truth reviewer passing. It still loses 1790-harlay (2/0/1) and 1836-saint-christophe (3/0/0): there a hanging sign and a shop board disappear. Likely cause: the new open walls and joined runs take shop runs and directory names in a different order (`takeShopName`), so names move off walls that had them. Next try: keep the shops and names of walls that were already facades exactly as on main (give the new walls their shops after the old ones, or from their own counter), then review again. 1865-colombe cannot be won here: its blind walls are real party walls, see look-exposed-party-walls.
