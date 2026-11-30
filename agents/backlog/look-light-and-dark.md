---
stream: look
priority: 2
status: done
done: 2026-11-30, PR #65 — judges prefer the change on all 5 aimed shots (14 of 15 votes) and on 10 of 11 changed targets, none lost; grey range p5–p95 licorne 0.19–0.55 → 0.11–0.69; no slot growth
added: 2026-11-30
needs: []
---
# Give the street the photographs' range of light: bright upper walls, black openings

Why: every target shot is a murky mid-grey, as if seen through fog. Measured on the shots of main (grey, 0 to 1, 5th to 95th percentile): 1836-licorne 0.19 to 0.55, 1836-barillerie 0.19 to 0.54, 1836-marmousets 0.22 to 0.60, 1836-arcole 0.16 to 0.48. Marville's street views run from 0.05–0.16 to 0.78–0.91 (Haut-Moulin 0.05 to 0.85, Saint-Christophe 0.11 to 0.91, Licorne 0.16 to 0.78). In the photos the upper floors take the sky's light and are nearly white, the ground floors and the street sit in deep shade, and every doorway, shop interior and window is close to black. In the renders the top third of the frame is barely brighter than the bottom (licorne 0.37 against 0.29), doors and shopfronts are dark grey panels, and nothing is truly bright but the sky. Shots: 1836-licorne, 1836-barillerie, 1836-marmousets, 1836-arcole, 1790-gervais-laurent, 1836-haut-moulin.

Done when: the judges prefer the change on 1836-licorne, 1836-barillerie, 1836-marmousets, 1836-arcole and 1790-gervais-laurent, it passes the merge rule of the look stream (agents/look/README.md), and the 5th to 95th percentile grey range of those five shots widens toward the photos' (give before and after numbers in the PR; a short script on the PNGs is enough).

Notes: light is free under LOOK.md. Facade light is `0.62 + 0.48 * max(dot(nrm, u_sun), 0.0)` times `streetShade(z)` in `web/src/cityshaders.ts` (around lines 1108 and 1466); `streetShade` only goes from 0.6 at the ground to 1.0 at 7 m in the period look, and the sun term lights a wall at the bottom of a 4 m wide street the same as one on a square. Ideas: in the period look (`u_period`), make the shade depend on height as a share of the eave (`z / eave`), lower at the ground (about 0.35) and higher near the eaves; lower the ambient floor so walls facing away from the sun are darker; make door, shop and window openings much darker (glass and door colours, and the AO in the reveals) so they read as holes, not panels. The albumen print curve in `web/src/periodlook.ts` already maps scene black to 0.11, so the murk comes from the scene's narrow range, not the curve; retune the curve only after the scene. Keep it a few multiplies with no new branches (FXC). The 1900 shots use period scene 0.8 (silver), so watch those guards.
