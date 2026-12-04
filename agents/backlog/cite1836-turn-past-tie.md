---
stream: cite1836
priority: 4
status: open
added: 2026-12-04
needs: [cite1836-street-label-side]
---
# Two houses that face a party wall but overlap worse turned

Why: rue Basse-des-Ursins n°17 (plan 8078) and quai des Orfèvres n°18 (plan 186) write their street under the drawing, yet their fits face their address point 93° and 81° away, the shop front on a party wall. Turned a quarter, 8078 faces its point but its overlap falls from 0.776 to 0.735 once straightened (0.041, past HALF_TURN_TIE); 186 falls from 0.789 to 0.656.

Done when: each is sorted by eye, drawing against parcel and against the block atlas: is the reading wrong (part of the drawing missing, a neighbour's wall taken in), the parcel drawn differently in 1836, or the address point on the wrong side? Then each is fixed by a rule from a source or left with the reason in the README; IoU and `written_off` before and after.

Notes:
- `label_turn` in `pipeline/rpr/sources/vasserot_plans.py` tries the turns; `written_off` in the traced GeoJSON gives how far the written side faces from the point.
- Do not widen HALF_TURN_TIE for one sheet: the 32 half turns lost at most 0.036.
- Rue de Perpignan n°11 (8271) loses 0.22 turned a quarter; its sheet writes the rue des Trois-Canettes on the right, and corner_turn could not turn it either.
