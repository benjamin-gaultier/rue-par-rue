---
stream: look
priority: 3
status: open
added: 2026-12-01
needs: [look-blind-street-walls]
---
# Show the scars of the demolished houses on exposed party walls

Why: in 1865-colombe the left block and the far walls are party walls laid bare when the houses against them came down for the new Hôtel-Dieu (their neighbours stand until 1860). They are rightly blind, but drawn as flat grey render with faint flues, and read as a model's empty box. Marville photographed exactly these walls in the 1860s: the outline of each lost house in a lighter or darker patch, the floors as bands of old plaster and wallpaper, the stair's diagonal, black chimney flues running up in pairs, and the roof line of the lost house as a sloping scar.

Done when: the judges prefer the change on 1865-colombe and 1865-chanoinesse, it passes the merge rule of the look stream, and walls that never had a neighbour (or whose neighbour stands) do not change.

Notes: the party branch of the facade shader in `web/src/cityshaders.ts` ("party walls: blind") already knows when the first neighbour went (`until1`) and its height (`h1`), and draws a darker patch and flues where `u_year >= until1`. The floors of the lost house can follow `floorLayout` of an old house of height `h1`; its roof scar can rise from `h1` toward the middle of the wall. Keep it slot-neutral or put it in its own variant (CLAUDE.md, FXC). Found in PR for look-blind-street-walls: these walls are real party walls by the sources' dates, so they must stay blind.
