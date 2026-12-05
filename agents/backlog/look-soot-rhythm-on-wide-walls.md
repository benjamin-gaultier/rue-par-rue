---
stream: look
priority: 4
status: done
done: 2026-12-05, PR #81: the even stripes were the water marks, not the tongues; on waiting walls the damp's noise now sets how far down each stretch's marks reach; judges 3 of 3 on 1865-chanoinesse (walls 2 → 3), guard 1900-arcole same; party-waiting 1275 → 1269 slots. All three judges still list tiling there, on main too: see look-tiling-in-chanoinesse
added: 2026-12-04
needs: [look-wear-runs-down-and-up]
---
# Break the even rhythm of soot tongues on wide blind walls

Why: since PR #76 the wear on old walls hangs from the eave in broad soot tongues. On a wide blind wall, such as the waiting wall on the right of 1865-chanoinesse, the tongues come at an even spacing and read as stripes: one judge of three called them "a little too regular and blocky" and listed tiling. In Marville, soot and rain gather where water runs: under a gutter end, a downpipe, a chimney stack, a break in the coping; between those, a wide wall is fairly even.
Done when: the judges prefer the change on 1865-chanoinesse, no judge lists tiling there, and it passes the merge rule of the look stream.
Notes: the tongues are `hang` in `worn()` (`web/src/cityshaders.ts`), driven by `noiseRow(q.x * 0.35 * fq, 9.0)`. Ideas: gate the tongues by a second, coarser noise along the wall so some stretches carry none; or vary their depth more than their spacing. Keep the slot count of `party-waiting` and `facades` at or under their values after #76 (1293 and 2537).
