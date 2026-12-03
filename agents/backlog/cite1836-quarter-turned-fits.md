---
stream: cite1836
priority: 3
status: done
done: 2026-12-03, PR #77 — the 18 fits facing away by more than 45° sorted by eye: 11 right as they are (street written beside or above the drawing, scan turned sideways, or a front on another street), 3 corner houses turned wrong, 3 one-street houses a quarter turn wrong, 1 doubtful match (rue Cocatrix n°8). A corner fit whose bottom faces none of its streets is turned so its bottom faces one and a side another: rue de la Cité n°8 and rue de Perpignan n°1 turned, none lost, 150 traced; the rest in cite1836-street-label-side
added: 2026-12-01
needs: [cite1836-half-turned-fits]
---
# Traced houses whose front is a quarter turn from their address point

Why: after the half-turn check, 9 traced houses still face 91° to 108° away from their address point, and 6 more 45° to 90°. Some are corner houses or houses with two fronts, whose point stands on the other street; others may sit a quarter turn wrong on a squarish parcel, their shop front on a party wall.

Done when: each of the 15 is sorted by eye against its scan (corner, two fronts, or turned wrong), the ones turned wrong are turned by a rule from a source (for example: a corner sheet writes both streets, on the bottom and on one side, and its parcel has a point on each), and the count before → after is in the PR.

Notes:
- On 2026-12-01: place Dauphine n°12 (plan 105, off 108°), rue de la Cité n°8 (8163, 105°), rue du Haut-Moulin n°13 (8175, 104°), quai des Orfèvres n°68 (193, 96°), rue Sainte-Croix n°6 (8287, 94°), rue Basse-des-Ursins n°17 (8078, 93°), rue Cocatrix n°2 (8134, 92°), place Dauphine n°27 (102, 91°), rue de Perpignan n°11 (8271, 91°).
- Two still face away by 167° and 180°: quai des Orfèvres n°74 (plan 103, an ink reading) and rue de Harlay n°2 (137). Turned half round they overlap worse by more than 0.04 (`HALF_TURN_TIE`). Look at whether the drawing or the parcel is at fault.
- `front_point()` in `trace()` takes the middle of the parcel's points on the street the sheet was matched by. For a corner house, the points on the other street tell which side of the drawing (left or right of the bottom) goes there: rue du Milieu-des-Ursins n°6 (8237) and rue des Deux-Ermites n°1 (8161) check out this way.
