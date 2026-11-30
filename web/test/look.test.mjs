// The look review (agents/look): blind packets, reading the judges' answers, the tally and the merge rule.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ASPECTS, packet, parseAnswer, random, shuffle, tally, tallyMarkdown, unblind, verdict } from '../../agents/look/lib.mjs'

const scores = (v) => Object.fromEntries(ASPECTS.map((a) => [a, v]))

describe('shuffles', () => {
  it('repeat with the same seed and differ with another', () => {
    const list = Array.from({ length: 12 }, (_, i) => `s${i}`)
    expect(shuffle(list, 7)).toEqual(shuffle(list, 7))
    expect(shuffle(list, 7)).not.toEqual(shuffle(list, 8))
    expect([...shuffle(list, 7)].sort()).toEqual([...list].sort())
    const r = random(1)
    for (let i = 0; i < 100; i++) {
      const v = r()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})

describe('packet', () => {
  const shots = Array.from({ length: 20 }, (_, i) => `1836-s${i}`)
  it('hides the shot and the build behind item names and A/B', () => {
    const p = packet(shots, 42)
    expect(p.items.map((i) => i.item)).toEqual(shots.map((_, i) => `item-${String(i + 1).padStart(2, '0')}`))
    expect(p.items.map((i) => i.shot).sort()).toEqual([...shots].sort())
    for (const it of p.items) expect([it.A, it.B].sort()).toEqual(['after', 'before'])
    // Both orders occur: the after picture is not always on the same side.
    const firstIsAfter = p.items.filter((i) => i.A === 'after').length
    expect(firstIsAfter).toBeGreaterThan(3)
    expect(firstIsAfter).toBeLessThan(17)
  })
  it('gives single shots for a baseline', () => {
    const p = packet(shots.slice(0, 3), 1, false)
    expect(p.items.every((i) => i.A === 'before' && !i.B)).toBe(true)
  })
})

describe('parseAnswer', () => {
  it('finds the JSON in a fenced block or in prose', () => {
    expect(parseAnswer('Here you are:\n```json\n{"items": []}\n```\nDone.')).toEqual({ items: [] })
    expect(parseAnswer('My answer {"items": [{"item": "item-01"}]} thanks')).toEqual({ items: [{ item: 'item-01' }] })
  })
})

describe('unblind', () => {
  const key = { items: [{ item: 'item-01', shot: 'x', A: 'after', B: 'before' }, { item: 'item-02', shot: 'y', A: 'before', B: 'after' }] }
  it('maps A and B back to before and after, and cleans the answer', () => {
    const answer = {
      items: [
        { item: 'item-01', prefer: 'a', A: { scores: { ...scores(4), light: 9 }, year: '1840', defects: ['Tiling', 'made up'] }, B: { scores: scores(2), year: 1900, defects: [] } },
        { item: 'item-02', prefer: 'same' }
      ]
    }
    const [x, y] = unblind(answer, key)
    expect(x.prefer).toBe('after')
    expect(x.after.scores.light).toBe(5)
    expect(x.after.year).toBe(1840)
    expect(x.after.defects).toEqual(['tiling'])
    expect(x.before.scores.canyon).toBe(2)
    expect(y.prefer).toBe('same')
    expect(y.before.scores.canyon).toBeNull()
  })
})

describe('tally and verdict', () => {
  const key = { items: [{ item: 'item-01', shot: 't1', A: 'before', B: 'after' }, { item: 'item-02', shot: 'g1', A: 'after', B: 'before' }] }
  const judge = (p1, p2, defectsAfter = []) =>
    unblind(
      {
        items: [
          { item: 'item-01', prefer: p1, A: { scores: scores(2), year: 1900 }, B: { scores: scores(3), year: 1850, defects: defectsAfter } },
          { item: 'item-02', prefer: p2, A: { scores: scores(3) }, B: { scores: scores(3) } }
        ]
      },
      key
    )
  const roles = { t1: 'target', g1: 'guard' }

  it('gives a shot to the side two of three judges prefer', () => {
    const rows = tally([judge('B', 'same'), judge('B', 'A'), judge('A', 'same')], roles)
    const t1 = rows.find((r) => r.shot === 't1')
    expect(t1.votes).toEqual({ before: 1, after: 2, same: 0 })
    expect(t1.winner).toBe('after')
    expect(t1.after.scores.canyon).toBe(3)
    expect(t1.after.total).toBe(15)
    expect(t1.before.year).toBe(1900)
    expect(rows.find((r) => r.shot === 'g1').winner).toBe('same')
    expect(verdict(rows)).toMatchObject({ pass: true, wins: ['t1'], losses: [] })
  })
  it('fails on a lost shot, a target not won, or a new defect most judges see', () => {
    expect(verdict(tally([judge('B', 'B'), judge('B', 'B'), judge('B', 'A')], roles))).toMatchObject({ pass: false, losses: ['g1'] })
    expect(verdict(tally([judge('A', 'same'), judge('same', 'same'), judge('B', 'same')], roles))).toMatchObject({ pass: false, missed: ['t1'] })
    const v = verdict(tally([judge('B', 'same', ['pop-in']), judge('B', 'same', ['pop-in']), judge('B', 'same')], roles))
    expect(v).toMatchObject({ pass: false, newDefects: ['t1: pop-in'] })
    // One judge alone does not make a defect.
    expect(verdict(tally([judge('B', 'same', ['pop-in']), judge('B', 'same'), judge('B', 'same')], roles)).pass).toBe(true)
  })
  it('only asks to win the target shots the change aims at', () => {
    const rows = tally([judge('same', 'same'), judge('same', 'same'), judge('same', 'same')], roles)
    expect(verdict(rows).pass).toBe(false)
    expect(verdict(rows, ['t1']).missed).toEqual(['t1'])
  })
  it('writes a table', () => {
    const md = tallyMarkdown(tally([judge('B', 'same'), judge('B', 'A'), judge('A', 'same')], roles))
    expect(md).toContain('| t1 | target | 1 / 2 / 0 | after |')
  })
})

describe('the reference photos', () => {
  const refs = JSON.parse(readFileSync(new URL('../../agents/look/references.json', import.meta.url), 'utf8')).references
  it('are CC0 Marville photos with a credit, three of them for the judges', () => {
    expect(refs.length).toBeGreaterThanOrEqual(6)
    expect(refs.filter((r) => r.judge)).toHaveLength(3)
    for (const r of refs) {
      expect(r.license).toBe('CC0-1.0')
      expect(r.creator).toBe('Charles Marville')
      expect(r.credit).toMatch(/Carnavalet/)
      expect(r.image).toMatch(/^https:\/\//)
    }
  })
})
