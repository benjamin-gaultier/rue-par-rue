# Fixed shots of the 3D view

The look stream ([agents/LOOK.md](../../agents/LOOK.md)) judges a change by pictures: the same eye-level views, taken from the build before and the build after. This tool takes them, the same way every time, and lists which ones changed.

```sh
cd web
npm run build
node ../tools/shots/shots.mjs shoot --out ../shots/after
```

Like the smoke test ([../smoke/README.md](../smoke/README.md)) it needs Node 22 or later and Chrome, Chromium or Edge, and installs nothing from npm.

## Commands

| Command | Does |
| --- | --- |
| `shoot --out DIR [--dist DIR]` | Opens the built site, takes every shot of `shots.json`, writes `DIR/<id>.png`, `DIR/meta.json` and a contact sheet `DIR/sheet.png` |
| `compare --before DIR --after DIR --out DIR` | Diffs two sets of shots: `changes.json` lists which shots changed, `diff/<id>.png` marks the changed pixels in red, `sheet.png` puts before, after and diff side by side |
| `ab --before-dist DIR --after-dist DIR --out DIR` | Shoots two builds (`OUT/before`, `OUT/after`), then compares them |
| `sheet --dir DIR` | A contact sheet of one set |

Options: `--gl gpu` (the default: this computer's GPU, Direct3D on Windows) or `--gl software` (SwiftShader); `--only 1836,today` to take only shots whose id starts with one of these; `--measure` to also run `rpr.measure()` and save the frame times in `measure.json`; `--chrome PATH`; `--timeout SECONDS`.

To compare against main, build main in a worktree of its own (`git worktree add ../rpr-main origin/main`, then `npm ci && npm run build` in its `web/`) and pass its `web/dist` as `--before-dist`.

## The shots

`shots.json` has about twelve target shots at eye height (1.7 m) in the streets of the old Cité at 1790, 1836 and 1865, four guard shots at 1900 and today on Haussmann's streets, and one walk of twelve steps down a street of 1836. Each shot has a position on a street centre line of the 1836 network, a compass heading, and `near`, the closest Marville caption, for orientation only. Change a shot only for a reason given in the PR: pictures from before the change stop comparing.

## The same picture every time

- The page opens with `?debug`, so `web/src/main.ts` puts `window.rpr` on the page. The tool uses `rpr.setCamera({ pos, heading, lookUp, height, year })`, which walks to the spot, steps out of any building of that year as the walk would, and holds the camera still; and `rpr.freeze(seconds)`, which stops the clock the animations see (vehicles, water) and the period grain.
- The light does not depend on the time of day: the sun in `web/src/city3d.ts` is fixed.
- The viewport is 1280 × 720 at a pixel ratio of 1, with reduced motion. The interface is hidden: the shots show the street, not the buttons. The period look (the print tint, grain and vignette a walker sees) stays on.
- Before each picture the tool waits for three frames of the detailed island, for the site's own files to stop loading, and for the map tiles (up to 4 s), then for three more frames.

Two runs of the same build on the same computer give the same pictures within the diff's tolerance: a pixel has changed when a channel moved by more than 12 of 255, and a shot when more than 0.2 % of its pixels did (`PIXEL_TOLERANCE` and `SHOT_TOLERANCE` in `lib.mjs`). Pictures from different GPUs are not comparable: shoot both builds on the same computer.

## The parts

| File | Does |
| --- | --- |
| `shots.mjs` | Serves the build, drives the browser, writes the pictures, the diff and the sheets |
| `lib.mjs` | The shot list, PNG reading and writing, the pixel diff and the contact sheet. Tested by `web/test/shots.test.mjs` |
| `shots.json` | The shots |
| `../smoke/browser.mjs` | Starts headless Chrome and talks to it over the DevTools protocol (shared with the smoke test) |
