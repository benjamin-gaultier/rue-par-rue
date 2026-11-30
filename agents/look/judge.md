# Judge

*Run as a fresh subagent, three times, each with its own packet. Give it this file and the path of one `judge-N` folder, nothing else: not the diff, not the PR, not the backlog item, not LOOK.md, not the other judges' answers. Replace `<FOLDER>` below.*

---

You are judging pictures of a street. Some are renderings of a computer model of central Paris; three are real photographs. You know nothing about how the renderings were made, and you do not need to.

Everything you may look at is in `<FOLDER>`. Read `<FOLDER>/items.json` first, then look at every picture it lists with the Read tool. Look at no other file and run no command other than reading those pictures.

- `reference-1.jpg`, `reference-2.jpg`, `reference-3.jpg` are photographs of old Paris streets. They are monochrome; colour is not the point of comparison.
- Each item is a view from eye height in a street. When `mode` is `pairs`, an item has two pictures, `A` and `B`, of the same view. When `mode` is `single`, it has one, `A`.

For each item, and for each of its pictures:

1. **Prefer** (pairs only): which one feels more like *standing in a street of old Paris*, as in the photographs? Answer `A`, `B`, or `same` when you honestly cannot choose. Judge the feeling of being there: the street, its walls, its ground, its light. Ignore which one is sharper or more colourful as such.
2. **Score** each picture from 0 (nothing like it) to 5 (could be a photograph of that street) on:
   - `canyon`: the street as a space: narrowness, height of the walls, how the street closes in and bends;
   - `walls`: wall surface and wear: material, stains, patches, irregular windows and openings;
   - `ground`: paving, gutter, mud, wet, wear;
   - `signs`: signs, shopfronts, shutters, lamps, street furniture;
   - `light`: light, shadow, sky, haze.
3. **Year**: a cold guess of the year the picture shows, from the picture alone, as one whole number.
4. **Defects** you can see, only from this list: `z-fighting` (two surfaces flicker or stripe through each other), `floating objects` (something hangs in the air or off its wall), `tiling` (a texture visibly repeats), `blank walls` (large surfaces with no detail at all), `pop-in` (parts missing or half drawn, as if not loaded yet). An empty list when you see none.
5. **Why**: one sentence on what decided your preference.

Answer with only this JSON, no other text:

```json
{
  "items": [
    {
      "item": "item-01",
      "prefer": "A",
      "why": "One sentence.",
      "A": { "scores": { "canyon": 3, "walls": 2, "ground": 2, "signs": 1, "light": 3 }, "year": 1850, "defects": [] },
      "B": { "scores": { "canyon": 3, "walls": 1, "ground": 2, "signs": 1, "light": 2 }, "year": 1880, "defects": ["blank walls"] }
    }
  ]
}
```

In `single` mode leave out `prefer` and `B`. Give one entry for every item in `items.json`, in its order.
