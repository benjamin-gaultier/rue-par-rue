---
stream: cite1836
priority: 2
status: done
done: 2026-12-01, PR #PRNUM: an overlap fit facing away from its address point by more than 90° is turned half round when it then overlaps within 0.04 and faces its point within 45°: 32 turned (all 32 scans write their street under the drawing), fits facing away by more than 90° 44 → 11, 134 traced, none lost, 30 buildings of the 3D model reshaped; the quarter turns left are in cite1836-quarter-turned-fits
added: 2026-11-30
needs: [cite1836-yard-way-round]
---
# Traced houses that face away from their street

Why: about a third of the houses traced on overlap stand half turned on their parcel: the shop front on the yard, the yard on the street. A near-rectangular drawing overlaps a near-rectangular parcel almost as well either way round, and `register()` keeps whichever overlaps a little more. The 3D model and the shopfronts follow the footprint, so the error shows.

Done when: an overlap fit whose half-turned twin overlaps nearly as well is turned to face its address point (the rule `way_by_address` uses for the inside fits), the turned fits checked by eye against their scans (10 at least), and the count before → after in the PR.

Notes:
- Each traced footprint now records `front_off`: the degrees between the way its drawing's bottom faces (the sheets write the street under the drawing) and the house's address point. On 2026-11-30, of 131 traced on main, 81 face their point within 45°, 6 are off by 45° to 90°, and 44 by more than 90°, 35 of those by 165° to 180°: all placed on overlap.
- Checked by eye, all six of these draw the street at the bottom of the sheet, so their footprint is half turned: quai des Orfèvres n°60 (plan 190, the yard on the quai), rue des Marmousets n°14 (8224), rue de la Barillerie n°24 (35), rue de la Lanterne n°5 (8100), rue de la Juiverie n°23 (8114), rue du Cloître-Notre-Dame n°26 (8121).
- The address points of ALPAGE (layer Num_Voies_Vasserot) stand on the street side of their parcel.
- The 6 off by 45° to 90° may be corner houses, or points on the other street of a house with two fronts (quai des Orfèvres n°18, place Dauphine n°12 and n°27, rue de Constantine n°2): check them before turning anything.
- Start in `straighten()` or right after `register()` in `trace()` (`pipeline/rpr/sources/vasserot_plans.py`): try the fit at `angle + 180`, keep it when its IoU is within a few hundredths and `front_off` agrees.
