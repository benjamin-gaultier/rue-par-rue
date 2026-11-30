---
stream: look
priority: 2
status: done
done: 2026-11-30, PR #67 — ground 550 → 377 slots before 1900 and 321 from 1900 (main's later-years figure 417), 0.14 → 0.10 / 0.06 s; no shot changed
added: 2026-11-30
needs: [look-setts-not-tiles]
---
# Split the ground shader by era, so the old setts cost no instruction slots

Why: the worn setts of PR #62 grew the `ground` fragment shader from 417 to 550 FXC instruction slots (0.09 → 0.14 s on this PC), because one program holds both the old setts and the later setts, macadam and asphalt. The look merge rule allows no slot growth, and every later ground change (puddles, mud, kerb grime) will add more.
Done when: the ground draws with two programs, one for before 1900 (old setts, wet patches) and one for 1900 on (granite setts, macadam, asphalt), swapped when the year slider crosses 1900; each has fewer instruction slots than the 550 of PR #62 and the after-1900 one no more than main's 417; the shots of every year are unchanged (`shots.mjs ab` lists no changed shot); `tools/fxc/harness.js` compiles both.
Notes: the wall families already use `S.shaderVariant(fragment, families)` with `#define`s (`web/src/cityshaders.ts`, `material()` in `web/src/city3d.ts`); the ground needs the same, plus a material swap on the year (the uniform `u_year` is set in `city3d.ts`). Compile both programs up front so crossing 1900 does not stall.
