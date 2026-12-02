---
stream: look
priority: 4
status: open
added: 2026-12-02
needs: []
---
# Make bare rubble read as rough stone, not brick

Why: where the render has fallen from a blind wall, the party shader's waiting variant shows coursed blocks with straight joints. In 1865-chanoinesse the judges call it "brick" and "cartoonish brick patches", and a first try was seen as tiling. Paris walls were rubble limestone (moellons): uneven lumps of grey-buff stone in thick mortar, courses that wander, no clean joints.

Done when: the judges prefer the change on 1865-chanoinesse, no judge names brick or tiling there, and it passes the merge rule of the look stream.

Notes: `waiting` in `web/src/cityshaders.ts` (the `WALL_WAITING` variant, only before 1870). Try rounded stones from a cheap cell pattern (one hash per jittered cell, distance to its centre for the mortar), lower contrast, buff tones. Keep the bundle within the 2 KB rule (GLSL text ships as is) and the variant's slots near 1307.
