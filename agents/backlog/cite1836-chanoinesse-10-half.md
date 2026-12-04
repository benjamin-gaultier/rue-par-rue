---
stream: cite1836
priority: 4
status: open
added: 2026-12-04
needs: [cite1836-ink-yards]
---
# Rue Chanoinesse n°10 is traced from half its drawing

Why: the sheet of rue Chanoinesse n°10 (plan 8091, IoU 0.73) draws two strips side by side: on the left the rooms and the 2e cour, on the right a "magasin", a "passage couvert" and the 1re cour, closed by a thinner wall. The reading keeps the left strip only, and its fit is stretched to fill the parcel, so its 2e cour lands where the block atlas marks half of it as built (0.48 yard) and is not left out as a yard.

Done when: the drawing is read whole, both strips, and fitted again; its yards left out when the atlas agrees; IoU and built share before and after.

Notes: `segment(whole=True)` and `drawing_walls` read clusters joined by ink; the right strip's outer wall is drawn thin and may need `thin_lines` too. Check the result against the scan with `ink_rooms`.
