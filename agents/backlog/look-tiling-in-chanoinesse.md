---
stream: look
priority: 4
status: open
added: 2026-12-05
needs: []
---
# Find what the judges see as tiling in 1865-chanoinesse, and break it up

Why: in the review of PR #81 all three judges listed `tiling` on 1865-chanoinesse, on main and on the change alike, after the even water marks on the waiting wall were gone. So the repeat is something else in the frame. Candidates seen in the shot: the setts of the open roadway in the right half (one even sett pattern over a wide, flat area, lit the same everywhere), the rubble patches on the waiting wall, the rows of putlog holes, and the toothing stones up the wall's left edge.
Done when: no more than one judge lists tiling on 1865-chanoinesse, the judges prefer the change there, and it passes the merge rule of the look stream.
Notes: first find the culprit: shoot 1865-chanoinesse with each candidate turned off in turn (as PR #81 did with `hang` and `mark` in `worn()`) and show the variants to a fresh judge. The roadway is the `ground` shader before 1900 (377 slots); the wall is `party-waiting` (1269 slots after #81). Keep both at or under those counts.
