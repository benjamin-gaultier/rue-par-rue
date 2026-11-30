# The look review

Three reviewers judge a look change ([../LOOK.md](../LOOK.md)), each a fresh subagent that sees only what its prompt gives it. None of them sees what the others see.

| Reviewer | Prompt | Sees | Says |
| --- | --- | --- | --- |
| Critic | [critic.md](critic.md) | the shots of main, the Marville references, LOOK.md | what gives the render away as a model; writes `agents/backlog/look-*.md` items |
| Judge, three of them | [judge.md](judge.md) | unlabelled before/after pairs in a shuffled order, three Marville photos | JSON: which feels more like old Paris, five scores of 0–5, a year, defects |
| Truth | [truth.md](truth.md) | the diff only, and the rules | JSON: pass or veto |

The judges never see the diff, the PR or the backlog item, and the truth reviewer never sees the pictures: a judge cannot be swayed by what a change claims, and the truth reviewer cannot be swayed by how good it looks.

## Running a review of a change

From the repository root, with main built in a worktree of its own (`tools/shots/README.md`) and the change built in `web/dist`:

```sh
node tools/shots/shots.mjs ab --before-dist <main>/web/dist --after-dist web/dist --out review/shots
node agents/look/kit.mjs refs
node agents/look/kit.mjs packets --shots review/shots --out review/judges
```

`packets` takes the target and guard shots that changed, and makes one folder per judge, `review/judges/judge-1` to `judge-3`. Each holds the pairs as `item-01-A.png`, `item-01-B.png` …, in its own shuffled order and with before and after on shuffled sides, three references, and `items.json`. The key that says which is which stays in `review/judges/keys/`. No changed target or guard shot: nothing to judge.

Then run the reviewers, each as a fresh subagent with no other context:

- three judges, each given `judge.md` and its own `judge-N` folder; save each answer as `review/judges/answer-N.txt`;
- the truth reviewer, given `truth.md` and `git diff origin/main...HEAD > review/diff.txt`.

Count the votes:

```sh
node agents/look/kit.mjs tally --packets review/judges --answers review/judges/answer-1.txt,review/judges/answer-2.txt,review/judges/answer-3.txt --aims 1836-licorne,1836-arcole
```

`--aims` names the target shots the change sets out to improve (from its backlog item); without it, every changed target shot counts. The tally prints a table, writes `tally.json` and `tally.md`, and says PASS when the change wins every aimed shot (two judges of three prefer it), loses none (no shot where two prefer main), and adds no defect that two judges see. The merge rule of the look stream is in [../PROGRAM.md](../PROGRAM.md).

## A baseline

Give `packets` a single set of shots (the folder of `shots.mjs shoot`) instead of an `ab` folder: each judge then scores every target and guard shot alone, with no preference. The tally gives the mean scores per shot. The first run by hand records the baseline of main in `agents/backlog/look-baseline.md`.

## References

[references.json](references.json) is a fixed set of eight Marville photos of the Cité's old streets (CC0, Paris Musées / Musée Carnavalet): the critic sees all eight, the judges the three marked `judge`. `kit.mjs refs` fetches them to `agents/look/cache/` (not committed). Change the set only in a PR of its own: scores against different references do not compare.

## Files

| File | Does |
| --- | --- |
| `kit.mjs` | Fetches the references, makes the judges' packets, tallies their answers |
| `lib.mjs` | The shuffles, reading answers, the tally and the merge rule. Tested by `web/test/look.test.mjs` |
