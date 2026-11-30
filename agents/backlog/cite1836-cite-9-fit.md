---
stream: cite1836
priority: 4
status: open
added: 2026-11-28
needs: []
---
# Why rue de la Cité n°9 does not fit its parcel

Why: the sheet of rue de la Cité n°9 (plan 8103, 1849) draws a long narrow house, and the concordance puts it on the long narrow parcel of rue de la Lanterne n°11 (PA7824), but the fit is rejected. If the reading is wrong, other pale sheets of 1849 drawn on the same printed form ("Ville de Paris, Cadastre") may fail the same way.

Done when: the cause is known (segmentation, scale or a real disagreement) and fixed if it is the reader's, with the sheet traced or the reason written in the README.

Notes:
- The parcel is already traced from rue de la Lanterne n°11 (plan 8102, IoU 0.75), so the model would not change; this is about the reader.
- The wash is faint and the back of the drawing is in ink only: compare `segment()` on 8103 with its scan.

Update 2026-11-30 (PR #66): read from its grey or mixed wash and fitted inside its parcel at its own scale, the sheet now fits PA7824 (covering 0.80, walls along 0.89 of its sides), turned to face its address point since the block atlas marks the whole parcel built. The model is unchanged: rue de la Lanterne n°11 (plan 8102), found by its 1836 address, still comes first on that parcel. What is left: why the pink-wash reading fails on these pale 1849 sheets.
