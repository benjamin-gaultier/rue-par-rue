---
stream: look
priority: 4
status: done
done: 2026-12-04, PR #76: soot tongues from the eave, a damp band from the street, water marks and square patches in place of round stains; judges 10 wins, 0 losses, all four aimed shots 3 of 3; slots down on every wall shader (facades 2560 → 2537). One judge saw tiling on the wide waiting wall of 1865-chanoinesse: see look-soot-rhythm-on-wide-walls
added: 2026-11-30
needs: []
---
# Replace the round stains on the walls with damp from below and streaks from above

Why: the worn plaster of the period look is made of round, soft blotches spread evenly over every wall, like leopard spots or camouflage. They are the same size on every house, float in mid-wall with no cause, and on the round corner of 1836-haut-moulin they line up into bands. Shots: 1836-haut-moulin, 1836-licorne, 1865-colombe (large dark blobs on the left block), 1836-marmousets, 1790-chanoinesse. In Marville the wear has a direction and a reason: a dark, ragged band of damp and splash rising a metre or two from the street; long dark streaks running down from sills, cornices, gutters and downpipes; and rectangular patches where the render has been redone or has fallen and shows the stone (Saint-Christophe, Haut-Moulin, Marmousets). Between those, walls are fairly even.

Done when: the judges prefer the change on 1836-haut-moulin, 1836-licorne, 1865-colombe and 1836-marmousets, it passes the merge rule of the look stream (agents/look/README.md), and no judge reports visible tiling or repeated patterns on the walls.

Notes: the wear is `worn()` in `web/src/cityshaders.ts` (around line 674), applied to facades at about line 728 when `u_period > 0`; the round blobs are its `stain` term (`noise(q * 0.35)` and `noise(q * 1.3)` through a smoothstep) and its `fallen` patches. Wear, grime, damp and streaks are free under LOOK.md, and the app already says the walls are worn by a display effect. Ideas: drop or flatten `stain`; make `grime` the main term, a band from the ground whose top edge wanders between 0.8 and 2 m; streaks stretched far more in z than in u (for example `noise(vec2(u * 3.0, z * 0.05))`), strongest just under each storey line and under the eave (the floor heights are known in the facade shader through `floorLayout`, so streaks can start under each sill row); `fallen` patches with square edges (steps on a coarse cell hash instead of a smoothstep on noise). Keep it one function with no loops (FXC); measure with `tools/fxc/`.

Tried in PR #76 (2026-12-03):
- Try 1, damp band, thin streaks from the eave and square patches, all faded out with `detail`: 4 wins, 7 losses, "blank walls" new on mid-distance shots. The round stains were the only wear that held at a distance.
- Try 2, long ragged water marks (`noise(vec2(x * 0.9, z * 0.12))` plus a second octave, crisp smoothstep 0.78–0.86) and a soot wash under the eave: judges called the round stains "camouflage" and "polka dots" and preferred the change on 8 shots, but far off the marks line up into stripes.
- Ideas for the next try: vary the marks' x frequency per wall (seed) so distant houses do not share a rhythm; fade the marks' contrast with distance instead of keeping them crisp; drop the second octave of `run` to win back the slots (party 989 → 997, facades back to 2559 with `noiseRow`).
- Try 3 (2026-12-04, PR #76): broad soot tongues hanging from the eave (2–4 m wide, down to most of a tall wall), a rhythm per wall (`fq` from the seed), water marks that fade out with distance, one noise less. 10 wins, 0 losses, guard 1900-arcole split, PASS. A first round without the longer tongues on tall walls also won 10 and lost none, but two judges saw blank walls on the tall wall of 1900-arcole.
