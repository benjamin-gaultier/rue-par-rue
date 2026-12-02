---
stream: look
priority: 3
status: open
added: 2026-12-02
needs: [look-exposed-party-walls]
---
# Give the blind walls that wait for a neighbour their toothing and render

Why: in 1865-chanoinesse the right half of the picture is one huge blind wall, plain grey with round stains. It is the north wall of a building of 1851 whose neighbour only comes in 1866; by the sources nothing stood against it before, so it has no scar of a lost house (look-exposed-party-walls leaves it alone on purpose). It reads as a model's empty box. Walls built to wait for a neighbour were real: rough render, toothing stones (pierres d'attente) left at the edges for the next house to bond into, the line of the future floors sometimes marked, a darker plinth splashed from the street.

Done when: the judges prefer the change on 1865-chanoinesse, it passes the merge rule of the look stream, and party walls with a lost neighbour (1865-colombe) or a standing one do not change.

Notes: the party wall shader is `partyFragment` in `web/src/cityshaders.ts`, in its own mesh since look-exposed-party-walls. Such a wall has no first neighbour (h1 = 0) and a later one (from2 > year). Only ordinary buildings that are not old (or old and corbelled) keep these walls blind: `openUntil` in `web/src/citygen.ts` gives old houses windows instead. Keep the street frame time: the first try of the scar cost 0.4 ms until its noise and hashes were cut.
