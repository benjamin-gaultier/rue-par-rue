# The look

What the `look` stream aims for, how a change is judged, and what it may and may not change. Read [CLAUDE.md](../CLAUDE.md) and [PROGRAM.md](PROGRAM.md) first: their standing rules apply.

## The goal

> Dropped at eye level in a street of the old Cité, you feel you have landed in old Paris.

- **Where and when.** Eye height (1.7 m), in the streets of the Île de la Cité, between 1790 and 1865. 1836 is the main year. 1900 and today are not targets, but no change may make them worse.
- **Reference.** Charles Marville's photos of the old streets, taken 1852–1866 just before Haussmann cleared most of the island. About 130 sit on and around the island in `web/public/data/photos.geojson` (CC0, Paris Musées). Their positions are only geocoded from the caption (pose `geocoded`, no heading, median confidence 0.34), so they show *this kind of street*, not *this exact view*. Never use them as overlays or textures.
- **Likeness and mood over historical accuracy.** A narrow, dark, worn street that feels right beats a correct one that looks like a model.
- **Out of scope for now:** ambient life (people, carts, smoke, weather) and the fly-over view.

## The four tests

Every look change is judged on fixed shots (`tools/shots/shots.json`), taken from the build before and after the change, the same way each time.

1. **The judges prefer it.** Three judges, each a fresh session, see the before and after shots of each target shot as an unlabelled pair, in shuffled order, beside three Marville photos. Each says which feels more like standing in old Paris. A change wins a shot when at least two of three pick it. It must win the target shots it aims at and lose none.
2. **Nothing else gets worse.** The guard shots (1900, today) may change only where the change meant to touch them, and must not lose a judge majority. Frame time (`rpr.measure()`), FXC compile time (`tools/fxc/`) and the bundle size must not get worse beyond noise; give the numbers.
3. **No new defects.** Judges list z-fighting, floating objects, visible tiling, blank walls and pop-in. A change adds none.
4. **The standing rules hold.** A truth reviewer reads only the diff and checks it against CLAUDE.md and the list below. It has a veto.

## Free and fixed

| Free to invent | Fixed (from a source, never moved or made up) |
| --- | --- |
| Surface: plaster, stone, timber, render, its colour | Positions of buildings, streets, trees and objects |
| Wear, grime, damp, streaks, soot, patched render | Dates: when a building, street or object stands |
| Light, shadow, haze, fog, sky | Footprints |
| Wet or dry ground, puddles, gutters, paving pattern | Heights (estimated ones stay flagged as estimated) |
| Variety of signs, shutters, doors and windows | Names on signs that come from a directory (they keep their source) |
| Crooked lines, sagging eaves, leaning walls (within the footprint) | |

What is invented is atmosphere, not a claim: the app keeps saying it shows a reconstruction, and nothing invented is labelled as sourced. Generated facades follow CLAUDE.md (pipeline only, from dated photos, labelled).

## Colour and mood

*Draft, owner to edit.* Marville's photos are monochrome, so colour is a matter of taste, not evidence.

- **Palette.** Warm greys and dirty ochres: limestone gone grey-brown with soot, plaster in faded cream, buff and dull pink, shutters in faded green, oxblood or grey. No clean white, no saturated colour.
- **Ground.** Dark, damp and uneven: worn setts with a central gutter, mud and wet patches, brighter where the sky reflects.
- **Light.** The sky is bright and the street is dark. Light falls on the upper floors; the lower floors sit in soft shadow. A little haze down the length of a street.
- **Wear.** Walls are stained from the ground up and streaked from the eaves down. Shopfronts are cluttered and painted over many times.
- **Shape.** Nothing perfectly straight: eaves sag, windows sit unevenly, walls lean a little.
