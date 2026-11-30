// The browser-free parts of the shots tool (tools/shots): the shot list, PNG files, the pixel diff, the contact sheet.
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { along, compareSets, decodePng, diffImages, encodePng, lengthOf, offset, pick, plan, sheetHtml, walkView } from '../../tools/shots/lib.mjs'

const picture = (width, height, fill) => {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set(fill(i % width, Math.floor(i / width)), i * 4)
  return { width, height, data }
}

describe('plan', () => {
  const doc = {
    height: 1.7,
    lookUp: 4,
    shots: [
      { id: '1836-a', year: 1836, role: 'target', pos: [2.35, 48.85], heading: 90 },
      { id: 'today-a', year: 'today', role: 'guard', pos: [2.35, 48.85], heading: 90, lookUp: 0 }
    ],
    walks: [{ id: 'walk', year: 1836, path: [[2.35, 48.85], [2.351, 48.85]], start: 2, step: 10, frames: 3 }]
  }
  it('lists every shot, then each step of each walk', () => {
    const list = plan(doc, 2026)
    expect(list.map((s) => s.id)).toEqual(['1836-a', 'today-a', 'walk-00', 'walk-01', 'walk-02'])
    expect(list[1].year).toBe(2026)
    expect(list[0].lookUp).toBe(4)
    expect(list[1].lookUp).toBe(0)
    expect(list[0].height).toBe(1.7)
    expect(list[2].role).toBe('walk')
    expect(list[3].heading).toBeCloseTo(90, 0)
  })
  it('refuses a broken list', () => {
    expect(() => plan({ shots: [{ id: 'A', year: 1836, role: 'target', pos: [0, 0], heading: 0 }] })).toThrow(/lower case/)
    expect(() => plan({ shots: [{ id: 'a', year: 1836, role: 'target', pos: [0, 0], heading: 0 }, { id: 'a', year: 1836, role: 'target', pos: [0, 0], heading: 0 }] })).toThrow(/Two shots/)
    expect(() => plan({ shots: [{ id: 'a', year: 1836, role: 'hero', pos: [0, 0], heading: 0 }] })).toThrow(/role/)
    expect(() => plan({ shots: [{ id: 'a', year: 1836, role: 'target', pos: [0], heading: 0 }] })).toThrow(/pos/)
    expect(() => plan({ walks: [{ id: 'w', year: 1836, path: [[0, 0]] }] })).toThrow(/path/)
  })
  it('keeps the shots of tools/shots/shots.json valid, on the island and at eye height', () => {
    const real = JSON.parse(readFileSync(new URL('../../tools/shots/shots.json', import.meta.url), 'utf8'))
    const list = plan(real, 2026)
    const targets = list.filter((s) => s.role === 'target')
    expect(targets.length).toBeGreaterThanOrEqual(10)
    expect(new Set(targets.map((s) => s.year))).toEqual(new Set([1790, 1836, 1865]))
    expect(new Set(list.filter((s) => s.role === 'guard').map((s) => s.year))).toEqual(new Set([1900, 2026]))
    expect(list.some((s) => s.role === 'walk')).toBe(true)
    for (const s of list) {
      expect(s.pos[0]).toBeGreaterThan(2.341)
      expect(s.pos[0]).toBeLessThan(2.354)
      expect(s.pos[1]).toBeGreaterThan(48.851)
      expect(s.pos[1]).toBeLessThan(48.858)
      expect(s.height).toBe(1.7)
    }
  })
})

describe('pick', () => {
  const shots = [{ id: '1836-a' }, { id: '1836-b' }, { id: 'today-a' }]
  it('keeps shots by id prefix', () => {
    expect(pick(shots, '1836').map((s) => s.id)).toEqual(['1836-a', '1836-b'])
    expect(pick(shots, 'today, 1836-b').map((s) => s.id)).toEqual(['1836-b', 'today-a'])
    expect(pick(shots, undefined)).toBe(shots)
  })
})

describe('walking a line', () => {
  const path = [[2.35, 48.85], [2.351, 48.85], [2.351, 48.851]]
  it('measures and follows the line', () => {
    expect(lengthOf(path)).toBeCloseTo(73.3 + 110.6, 0)
    expect(along(path, 0)).toEqual(path[0])
    expect(along(path, 1000)).toEqual(path[2])
    expect(along(path, lengthOf(path.slice(0, 2)))[0]).toBeCloseTo(2.351, 6)
  })
  it('faces along the line, round the corner', () => {
    expect(walkView(path, 10).heading).toBeCloseTo(90, 0)
    expect(walkView(path, 100).heading).toBeCloseTo(0, 0)
    expect(walkView(path, 1000).heading).toBeCloseTo(0, 0) // at the end, still the way the line went
  })
  it('offset moves along a bearing', () => {
    const [lon, lat] = offset([2.35, 48.85], 0, 110.574)
    expect(lon).toBeCloseTo(2.35, 9)
    expect(lat).toBeCloseTo(48.851, 6)
  })
})

describe('PNG', () => {
  it('reads back what it writes', () => {
    const p = picture(7, 5, (x, y) => [x * 30, y * 50, (x + y) * 10, 255])
    const back = decodePng(encodePng(p))
    expect(back.width).toBe(7)
    expect(back.height).toBe(5)
    expect(back.data.equals(p.data)).toBe(true)
  })
  it('reads RGB pictures with every row filter', () => {
    const width = 4
    const rows = []
    const want = []
    // Rows with filters 0 (none) and 1 (sub), 2 (up), 3 (average), 4 (Paeth) of a flat grey: each filter is undone.
    for (let y = 0; y < 5; y++) {
      const raw = [y]
      for (let x = 0; x < width; x++) {
        const v = 100
        const a = x ? 100 : 0
        const b = y ? 100 : 0
        const c = x && y ? 100 : 0
        let enc = v
        if (y === 1) enc = v - a
        if (y === 2) enc = v - b
        if (y === 3) enc = v - ((a + b) >> 1)
        if (y === 4) {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          enc = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
        }
        raw.push(...[enc, enc, enc].map((e) => (e + 256) & 255))
        want.push(100, 100, 100, 255)
      }
      rows.push(...raw)
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(width, 0)
    ihdr.writeUInt32BE(5, 4)
    ihdr[8] = 8
    ihdr[9] = 2
    const chunk = (kind, body) => {
      const head = Buffer.alloc(8)
      head.writeUInt32BE(body.length, 0)
      head.write(kind, 4, 'latin1')
      return Buffer.concat([head, body, Buffer.alloc(4)]) // the reader does not check CRCs
    }
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))])
    expect([...decodePng(png).data]).toEqual(want)
  })
  it('refuses what is not a PNG', () => {
    expect(() => decodePng(Buffer.from('hello world'))).toThrow(/PNG/)
  })
})

describe('the pixel diff', () => {
  const grey = picture(10, 10, () => [100, 100, 100, 255])
  it('finds no change between equal pictures, or under the tolerance', () => {
    expect(diffImages(grey, grey).changed).toBe(0)
    expect(diffImages(grey, picture(10, 10, () => [110, 100, 92, 255])).changed).toBe(0)
  })
  it('counts the share of changed pixels and marks them red', () => {
    const spot = picture(10, 10, (x, y) => (x < 2 && y < 5 ? [200, 100, 100, 255] : [100, 100, 100, 255]))
    const d = diffImages(grey, spot)
    expect(d.changed).toBeCloseTo(0.1)
    expect([...d.image.data.subarray(0, 4)]).toEqual([255, 0, 0, 255])
    expect(d.image.data[(9 * 10 + 9) * 4 + 1]).toBeGreaterThan(0) // unchanged pixels stay grey
  })
  it('counts a change of size as a full change', () => {
    expect(diffImages(grey, picture(5, 5, () => [0, 0, 0, 255]))).toMatchObject({ changed: 1, sizeChanged: true })
  })
  it('lists which shots changed, changed first', () => {
    const spot = picture(10, 10, (x) => (x === 0 ? [255, 0, 0, 255] : [100, 100, 100, 255]))
    const rows = compareSets({ same: grey, moved: grey, gone: grey }, { same: grey, moved: spot, new: grey })
    expect(rows.map((r) => [r.id, r.changed])).toEqual([
      ['gone', true],
      ['new', true],
      ['moved', true],
      ['same', false]
    ])
    expect(rows.find((r) => r.id === 'moved').share).toBeCloseTo(0.1)
    expect(rows.find((r) => r.id === 'new').note).toBe('only after')
  })
})

describe('the contact sheet', () => {
  it('shows each row and column, escaped', () => {
    const html = sheetHtml({ title: 'A & B', columns: [{ title: 'Before', dir: 'before' }, { title: 'After', dir: 'after' }], rows: [{ id: '1836-a', caption: '<target>', files: ['1836-a.png', null] }] })
    expect(html).toContain('<title>A &amp; B</title>')
    expect(html).toContain('src="before/1836-a.png"')
    expect(html).toContain('&lt;target&gt;')
    expect(html).toContain('class="none"')
  })
})
