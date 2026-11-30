---
stream: look
priority: 1
status: done
done: 2026-11-30, PR #62 — judges prefer the change on all 11 changed target shots (33 of 33 votes), ground 1.0 → 2.0–3.0; ground shader +133 instruction slots, left to the owner
added: 2026-11-30
needs: []
---
# Make the old roadway read as worn, wet setts, not floor tiles

Why: the first thing anyone dropped in the street sees is the ground, and it looks like a tiled floor. The setts are small, all the same size, light (about the same grey as the walls), dry, and laid in a perfectly regular staggered grid with thin even joints, so from 5 m on they turn into a fine bathroom-tile pattern that runs unbroken to the end of the street. The central gutter reads as two thin parallel lines, like tram rails. Shots: 1836-licorne, 1836-haut-moulin, 1836-marmousets, 1836-barillerie, 1836-arcole, 1836-saint-christophe, 1790-harlay, and every walk-1836-barillerie step. In Marville (Haut-Moulin, Marmousets, Licorne, Saint-Christophe) the setts are bigger and rounded, each a slightly different size and tilt, with wide, dark, muddy joints; the roadway is darker than the walls; it is wet in patches and along the gutter, where it shines with the sky; and the gutter is a dark, wet trough in a dished street, not two lines.

Done when: the judges prefer the change on 1836-licorne, 1836-haut-moulin, 1836-marmousets, 1836-barillerie and 1836-arcole, and it passes the merge rule of the look stream (agents/look/README.md). The 1900 and today guard shots must not lose a judge majority.

Notes: the roadway is `settsAt` in `roadSurface` in `web/src/streetshaders.ts` (24 x 16 cm cells, joints 8%, colours around 0.5); the central gutter is the `part < 11.5` branch of `pavementFragment`. Ideas, all free under LOOK.md (wet or dry ground, paving pattern): larger, nearly square cells for the old setts (about 0.20 x 0.18 m, as in the photos); jitter each stone's size and centre by its hash so the rows wobble; wider, darker joints whose darkening survives into the far average (so the far ground stays dark instead of turning flat grey); a darker base colour before 1900; wet patches from a low-frequency noise, and a wider, darker wet band along the gutter that picks up the sky at grazing angles (the gutter already does this, too thinly); a dished section toward the gutter by shading, not geometry. Keep it inside `settsAt` with no new loops and no deeper call chain (FXC, CLAUDE.md); measure with `tools/fxc/`. Only the old setts (before 1900, `granite == 0`) need to change, which keeps the guard shots safe.
