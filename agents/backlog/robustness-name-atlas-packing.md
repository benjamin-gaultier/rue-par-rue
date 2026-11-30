---
stream: robustness
priority: 4
status: open
added: 2026-11-30
needs: []
---
# Pack the shop names atlas by width

Why: the atlas of shopkeepers' names (`web/src/shopnames.ts`, PR #55) gives every name a cell of 512 × 32 pixels, four a row: 479 names make a texture of 2048 × 3872, 7.9 MB of GPU memory (10.6 MB with mipmaps), and it needs 4096-pixel textures, which WebGL2 does not promise. Most names fill less than half their cell ("STAHL", "LEDENTU").

Done when: names are packed into rows by their drawn width (a start and a width per name, stored in the atlas's bottom row as the widths are now), the atlas fits in 2048 × 2048 or less, and the README's GPU memory figure is updated; FXC times for details and dress-details are measured before and after with `tools/fxc/`.

Notes: `nameWord` in `web/src/cityshaders.ts` (detail shader) reads the cell from the name's index; it would read the name's start and width from the bottom row instead. The test in `web/src/shopnames.test.ts` prints how many names are drawn.
