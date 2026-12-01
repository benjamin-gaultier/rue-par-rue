---
stream: cite1836
priority: 4
status: open
added: 2026-12-01
needs: [cite1836-built-reading]
---
# Grey-washed sheets whose footprint leaves out what they write as built

Why: `pale_rooms` (PR #71) reads the pale rooms, stairs and walls of the pink-washed sheets, but the sheets read from a grey or mixed wash keep the washed patches alone. Rue de la Cité n°9 (plan 8103, 1849) writes "Bâtiments 55,80, cour couverte 16,20, total 72,00": the covered yard, drawn as paving, is roofed, yet the footprint is the pink room alone (`built_share` 0.33). Quai de la Cité n°1 (plan 8252, 1850) writes "en corps de bâtiment avec petite cour 159,00; en constructions, hangars, sous-hangars 156,00; total 315,00": the left half, sheds left unwashed, is out of the footprint, and the property outline read is a hull cutting a diagonal (`built_share` 0.42).

Done when: the 8 grey or mixed readings are checked by eye against the areas written on them, and those whose footprint is far smaller than the built area written are read whole, or the reason they cannot be is written here; nothing traced today lost.

Notes: `segment(path, grey=True)` and `pale_rooms()` in `pipeline/rpr/sources/vasserot_plans.py`. A "cour couverte" is built in the 3D sense (roofed) but may be lower than the house; the sheet does not give heights.
