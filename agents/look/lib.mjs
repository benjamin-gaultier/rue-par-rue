// The parts of the look review that need no files: blind pairs, reading the judges' answers, the tally.
// Tested by web/test/look.test.mjs. See README.md.

/** The five things a judge scores, 0 to 5 each. */
export const ASPECTS = ['canyon', 'walls', 'ground', 'signs', 'light']
/** The defects a judge looks for. */
export const DEFECTS = ['z-fighting', 'floating objects', 'tiling', 'blank walls', 'pop-in']

/** A small seeded random generator (mulberry32): the same seed gives the same shuffle. */
export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A seeded shuffle of a copy of `list`. */
export function shuffle(list, seed) {
  const r = random(seed)
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * What one judge sees: the shots in a shuffled order, each as item-01, item-02 …, and in pair mode
 * before and after as A and B in a shuffled order. The key says which is which; the judge never sees it.
 * shots: ids. Returns { items: [{ item, shot, A, B? }] } with A and B 'before' or 'after'.
 */
export function packet(shots, seed, pairs = true) {
  const r = random(seed ^ 0x9e3779b9)
  return {
    items: shuffle(shots, seed).map((shot, i) => {
      const item = `item-${String(i + 1).padStart(2, '0')}`
      if (!pairs) return { item, shot, A: 'before' }
      const swap = r() < 0.5
      return { item, shot, A: swap ? 'after' : 'before', B: swap ? 'before' : 'after' }
    })
  }
}

const clampScore = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(5, v)) : null)

/** Pull the JSON object out of a judge's answer, even with prose or a code fence around it. */
export function parseAnswer(text) {
  const t = String(text)
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(t)
  const body = fenced ? fenced[1] : t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)
  return JSON.parse(body)
}

/** One side of one item of an answer, cleaned: scores clamped to 0–5, known defects only, a year or null. */
function side(s) {
  const scores = {}
  for (const a of ASPECTS) scores[a] = clampScore(Number(s?.scores?.[a]))
  const defects = (Array.isArray(s?.defects) ? s.defects : []).map((d) => String(d).toLowerCase().trim()).filter((d) => DEFECTS.includes(d))
  const year = Number.isInteger(Number(s?.year)) ? Number(s.year) : null
  return { scores, defects: [...new Set(defects)], year }
}

/**
 * Turn one judge's answer back into shots, before and after, with the key.
 * Returns [{ shot, prefer: 'before' | 'after' | 'same' | null, before, after }].
 */
export function unblind(answer, key) {
  const byItem = Object.fromEntries((answer.items ?? []).map((it) => [it.item, it]))
  return key.items.map((k) => {
    const it = byItem[k.item] ?? {}
    const out = { shot: k.shot, prefer: null, why: String(it.why ?? '') }
    for (const label of ['A', 'B']) if (k[label]) out[k[label]] = side(it[label])
    const p = String(it.prefer ?? '').trim().toUpperCase()
    if (k.B) out.prefer = p === 'A' || p === 'B' ? k[p] : p === 'SAME' ? 'same' : null
    return out
  })
}

const mean = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined)
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null
}

function sideSummary(list) {
  const scores = {}
  for (const a of ASPECTS) scores[a] = mean(list.map((s) => s?.scores?.[a]))
  const all = ASPECTS.map((a) => scores[a]).filter((x) => x !== null)
  const defects = {}
  for (const s of list) for (const d of s?.defects ?? []) defects[d] = (defects[d] ?? 0) + 1
  const years = list.map((s) => s?.year).filter((y) => y !== null && y !== undefined)
  return { scores, total: all.length ? Math.round(all.reduce((a, b) => a + b, 0) * 10) / 10 : null, defects, year: years.length ? Math.round(mean(years)) : null }
}

/**
 * Put the judges together. `judged` is one unblinded answer per judge; `roles` maps a shot to
 * target or guard. A side wins a shot when a majority of judges (2 of 3) prefer it. A defect counts
 * when a majority of judges see it.
 */
export function tally(judged, roles = {}) {
  const n = judged.length
  const need = Math.floor(n / 2) + 1
  const shots = [...new Set(judged.flat().map((r) => r.shot))]
  const rows = shots.map((shot) => {
    const answers = judged.map((j) => j.find((r) => r.shot === shot)).filter(Boolean)
    const votes = { before: 0, after: 0, same: 0 }
    for (const a of answers) if (a.prefer) votes[a.prefer]++
    const winner = votes.after >= need ? 'after' : votes.before >= need ? 'before' : votes.same >= need ? 'same' : 'split'
    const before = sideSummary(answers.map((a) => a.before))
    const after = answers.some((a) => a.after) ? sideSummary(answers.map((a) => a.after)) : null
    const majority = (s) => Object.keys(s?.defects ?? {}).filter((d) => s.defects[d] >= need)
    return { shot, role: roles[shot] ?? '', votes, winner, before, after, defects: { before: majority(before), after: majority(after) } }
  })
  return rows.sort((a, b) => a.shot.localeCompare(b.shot))
}

/**
 * The judges' part of the merge rule (agents/PROGRAM.md, the look stream): the change wins every
 * target shot in `aims` (all changed target shots when empty), loses none, and adds no defect a
 * majority sees. Returns { pass, wins, losses, missed, newDefects }.
 */
export function verdict(rows, aims = []) {
  const targets = rows.filter((r) => r.role === 'target')
  const aimed = aims.length ? targets.filter((r) => aims.includes(r.shot)) : targets
  const wins = rows.filter((r) => r.winner === 'after').map((r) => r.shot)
  const losses = rows.filter((r) => r.winner === 'before').map((r) => r.shot)
  const missed = aimed.filter((r) => r.winner !== 'after').map((r) => r.shot)
  const newDefects = rows.flatMap((r) => r.defects.after.filter((d) => !r.defects.before.includes(d)).map((d) => `${r.shot}: ${d}`))
  return { pass: aimed.length > 0 && !missed.length && !losses.length && !newDefects.length, wins, losses, missed, newDefects }
}

/** The tally as a Markdown table. */
export function tallyMarkdown(rows) {
  const pairs = rows.some((r) => r.after)
  const fmt = (s) => (s ? `${ASPECTS.map((a) => s.scores[a] ?? '–').join(' / ')} = ${s.total ?? '–'}` : '')
  const head = pairs
    ? '| Shot | Role | Votes before / after / same | Winner | Before: canyon / walls / ground / signs / light = total | After | Year guessed (before → after) | New defects |\n| --- | --- | --- | --- | --- | --- | --- | --- |'
    : '| Shot | Role | Canyon / walls / ground / signs / light = total (of 25) | Year guessed | Defects (majority) |\n| --- | --- | --- | --- | --- |'
  const lines = rows.map((r) =>
    pairs
      ? `| ${r.shot} | ${r.role} | ${r.votes.before} / ${r.votes.after} / ${r.votes.same} | ${r.winner} | ${fmt(r.before)} | ${fmt(r.after)} | ${r.before.year ?? '–'} → ${r.after?.year ?? '–'} | ${r.defects.after.filter((d) => !r.defects.before.includes(d)).join(', ') || 'none'} |`
      : `| ${r.shot} | ${r.role} | ${fmt(r.before)} | ${r.before.year ?? '–'} | ${r.defects.before.join(', ') || 'none'} |`
  )
  return [head, ...lines].join('\n') + '\n'
}
