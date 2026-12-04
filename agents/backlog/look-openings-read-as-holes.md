---
stream: look
priority: 3
status: blocked
blocked: owner — PR #70 wins 5 target shots (licorne, saint-christophe, haut-moulin, 1865-chanoinesse, colombe) and loses none, truth passes, no slot growth; but 1790-chanoinesse, one of the three aimed shots, is a 3-way "same" (an open square where the windows are small and far). Merge #70 as it is, or drop 1790-chanoinesse from the aims?
added: 2026-11-30
needs: [look-light-and-dark]
---
# Make window panes read as dark holes, not grey glass

Why: after PR #65 the doors and shop interiors of the old streets sit near black, as in Marville, but the window panes on the upper floors stay a mid grey: the glass is `mix(vec3(0.10, 0.12, 0.14), vec3(0.50, 0.58, 0.66), 0.25 + 0.5 * fres)` in `web/src/cityshaders.ts` (facade and detail shaders), which reflects a pale sky at every angle. In the photographs of the 1850s and 1860s, windows on a shaded street are black rectangles with a faint glint at most, framed by light shutters. Shots: 1836-licorne (upper left), 1790-chanoinesse (the square's block), 1836-saint-christophe, 1865-colombe.

Done when: the judges prefer the change on 1836-licorne, 1790-chanoinesse and 1836-saint-christophe, it passes the merge rule of the look stream, and the 1900 and today guards keep their glass (the change is in the period look only).
Notes: keep it slot-neutral: fold `u_period` into a constant already computed rather than adding a branch (PR #65 rewrote `streetShade` as base + rise * ramp for the same reason). The bright white window frames (critic item 10) are a separate, cheaper fix that could ride along.
