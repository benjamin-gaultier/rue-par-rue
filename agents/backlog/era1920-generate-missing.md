---
stream: era1920
priority: 3
status: open
added: 2026-11-21
needs: [era1920-photo-walls, era1920-kahn-licence]
---
# Dress the walls no photo shows, from patches of the photos of the same street

Why: Photos cover some walls of a street and miss others, and a street with holes cannot be walked. The missing walls take patches cut from what the photos show next door, as the model of 1909–1919 already does from Kahn's autochrome of Notre-Dame (README, "The model dressed from a photograph").

The owner decided on 2026-11-28: no generative image model. Walls no photo shows are built from the photos themselves: patches cut from them and tiled, a symmetric building's far side mirrored from its near side, cut-outs (trees, people) taken from them. Atmosphere over accuracy, and nothing new is painted.

Done when:
- On the pilot street, each wall without a photo, and each hidden part of a photographed wall, takes a patch from the nearest photographed wall of the same street and period, sized in metres from the photo's camera and relit by the photo's sun (`pipeline/rpr/sources/scenes.py` `dress`, `web/src/dressshaders.ts`).
- Patches are chosen by the wall's period and storeys (APUR), so a house of 1830 does not take the face of a Haussmann block.
- The data records, for each patch, the photo it was cut from and the box. The app says which walls are a photo and which take patches.
- The PR shows photo walls and patched walls side by side, and says what looks wrong.

Notes:
- Patches are cut in the pipeline, never in the browser.
- Atget's prints are black and white. Colouring a wall from the autochromes of the street mixes two photos: say so on the wall, or leave it grey. Decide in the PR, with examples of both.
- Footprints, heights, positions and dates keep coming from their sources.
