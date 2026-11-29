---
stream: cite1836
priority: 4
status: open
added: 2026-11-29
needs: [cite1836-atlas-house-lots]
---
# The last 57 parcels cut into lots by rule

Why: 57 parcels of the model area have no 1836 house number and no buildings the block atlas draws apart, so `house_lots` in `pipeline/rpr/sources/model3d.py` still cuts them into lots of about 9 m (property `lots: "rule"`), and the card says the party walls are guessed.

Done when: each of the 57 is sorted by why it has no number (a gap in the numbering, a back parcel reached through another, a parcel of the Palais or the Hôtel-Dieu), the ones a source settles follow it, and the README count drops.

Notes:
- List them from `web/public/data/3d/cite-1836.geojson` (`lots == "rule"`), with their `quartier`; most lie off the Cité.
- The directories (`directories-cite.json`) or the traced sheets of the neighbours may give a number the address points lack (see `cite1836-numbers-without-points`).
