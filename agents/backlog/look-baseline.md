# Look baseline: main on 2026-11-30

The scores of main before any `look` change, for the `look` stream to measure against ([../LOOK.md](../LOOK.md), [../look/README.md](../look/README.md)). This is not a backlog item.

## How it was made

- Build: `origin/main` at 93e4ec8 (the merge of #59).
- Shots: `node tools/shots/shots.mjs shoot --measure`, `--gl gpu` on an RTX 3070 (ANGLE, Direct3D 11), 1280 × 720, the 16 shots and 12 walk steps of `tools/shots/shots.json`.
- Judges: `node agents/look/kit.mjs packets` on that single set (seed 399543452), three fresh subagents with `agents/look/judge.md`, then `kit.mjs tally`. Each judge scored every target and guard shot alone, beside the three `judge` references of `agents/look/references.json`.
- Critic: one fresh subagent with `agents/look/critic.md` on the same shots. It wrote the four `look-*` items listed below.

## Scores

Mean of three judges, each aspect 0–5, total out of 25. Defects are those two judges or more saw.

| Shot | Role | Canyon / walls / ground / signs / light = total (of 25) | Year guessed | Defects (majority) |
| --- | --- | --- | --- | --- |
| 1790-chanoinesse | target | 1 / 1.7 / 1 / 1 / 2 = 6.7 | 1873 | blank walls, tiling |
| 1790-gervais-laurent | target | 3.7 / 2 / 2 / 2.7 / 2.7 = 13.1 | 1863 | tiling |
| 1790-harlay | target | 2 / 1.3 / 2 / 2 / 2 = 9.3 | 1870 | blank walls, tiling |
| 1836-arcole | target | 3.7 / 2 / 2 / 2.7 / 2.7 = 13.1 | 1863 | tiling |
| 1836-barillerie | target | 3.7 / 1.7 / 2 / 1.7 / 3 = 12.1 | 1862 | blank walls, tiling |
| 1836-haut-moulin | target | 3 / 1.3 / 1.7 / 2 / 2.3 = 10.3 | 1862 | tiling, blank walls |
| 1836-licorne | target | 3.3 / 1.7 / 2 / 2.3 / 2.7 = 12 | 1863 | tiling, blank walls |
| 1836-marmousets | target | 3 / 2 / 2 / 2 / 2.7 = 11.7 | 1862 | tiling, floating objects |
| 1836-saint-christophe | target | 3 / 2 / 2 / 2.3 / 3 = 12.3 | 1863 | tiling |
| 1865-chanoinesse | target | 2 / 1.7 / 1.7 / 2 / 2 = 9.4 | 1870 | blank walls, tiling |
| 1865-cloitre | target | 2 / 4.3 / 4 / 4 / 3.3 = 17.6 | 1866 | none |
| 1865-colombe | target | 2 / 1 / 1 / 1 / 2 = 7 | 1880 | tiling, blank walls, pop-in |
| 1900-arcole | guard | 1 / 1 / 1 / 2 / 1.7 = 6.7 | 1903 | blank walls, floating objects |
| 1900-cite | guard | 1 / 1 / 1 / 1 / 2 = 6 | 1900 | blank walls, floating objects |
| today-arcole | guard | 1 / 1 / 1 / 2 / 1 = 6 | 1998 | blank walls, floating objects |
| today-cite | guard | 1 / 1 / 1 / 1 / 1 = 5 | 2013 | blank walls, floating objects |

Means over the 12 target shots: canyon 2.7, walls 1.9, ground 1.9, signs 2.1, light 2.5; total 11.2 of 25. The guard shots average 5.9.

What to keep in mind when reading these:

- **1865-cloitre is not a render.** Its view looks straight at one of the photos the app places in the street, so the judges scored the photograph (17.6). Its score says little about the model; a change that hides or covers that photo will lose it.
- **The judges flag the placed photos as `floating objects`** on the 1900 and today guards (the photo panels standing in the boulevard). That is how the app shows photos, not a defect to fix in the look stream.
- **Canyon is the strongest aspect, walls and ground the weakest.** The narrow 1836 streets already close in (3 to 3.7); every judge called the walls flat and blotched and the paving a regular grid.
- **1790-chanoinesse and 1865-colombe score lowest of the targets** (6.7 and 7): an open square with a plain block, and blind walls.
- **Year guesses** for the 1790 and 1836 shots all land in 1862–1873: the judges read them as Marville's time, which is what the references show.

## Performance and size

| Measure | Main |
| --- | --- |
| Street draw time, median / p95 (`rpr.measure()`, 180 frames) | 2.4 ms / 3.5 ms |
| Orbit draw time, median | 1.9 ms |
| Bundle, JS / CSS | 3,021,574 B / 100,109 B |

## What the critic saw, worst first

1. The setts read as floor tiles: small, even, light, dry, a perfect grid; the gutter is two thin lines.
2. The whole picture is a murky mid-grey: grey range about 0.19–0.55 against 0.05–0.90 in Marville.
3. Long street walls have no windows from ground to eaves.
4. Wall stains are round blotches of one size, like camouflage, with no direction.
5. Ground floors are identical dark boxes, one fascia and one door per bay.
6. The hanging signs are copies, evenly spaced.
7. The same lamp on a cable spans almost every street.
8. Walls carry nothing: no downpipes, sills, cornices or setbacks.
9. The roofline is a clean edge; few chimneys or dormers.
10. Window frames are bright white.
11. Bollards, the cart and the cab glare white or look like blocks.
12. Walls and streets are ruler-straight.
13. The far end of the street dissolves in grey haze.
14. No grime or contact shadow where walls meet the ground.
15. 1790-chanoinesse is a clean symmetrical block behind a modern-looking railing.

## Items seeded

| Item | Priority | Aims at |
| --- | --- | --- |
| [look-setts-not-tiles](look-setts-not-tiles.md) | 1 | 1836-licorne, haut-moulin, marmousets, barillerie, arcole |
| [look-light-and-dark](look-light-and-dark.md) | 2 | 1836-licorne, barillerie, marmousets, arcole, 1790-gervais-laurent |
| [look-blind-street-walls](look-blind-street-walls.md) | 3 | 1836-licorne, haut-moulin, 1865-colombe |
| [look-wear-runs-down-and-up](look-wear-runs-down-and-up.md) | 4 | 1836-haut-moulin, licorne, 1865-colombe, 1836-marmousets |

Re-run the baseline only when the shots or the references change; the scores of different sets do not compare.
