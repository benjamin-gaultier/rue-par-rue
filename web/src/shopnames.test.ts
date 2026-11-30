import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AREAS } from './areas'
import { specOf, type CityProps } from './city3d'
import { buildCity, normalisePoly, type BuildingSpec, type Poly } from './citygen'
import type { Directories, Listing } from './directories'
import { PART, shopInfo, signInfo } from './facades'
import { assignShopNames, fasciaName, MAX_NAMES, NAME_YEARS, shopNameOf, shopNamesOf, takeShopName } from './shopnames'
import { TRADE } from './signs'

const listing = (name: string, trade?: string, act = ''): Listing => ({ name, act, address: '', years: [1835], page: '', trade })

describe('the names on the fascias', () => {
  it('letters the name in capitals, without bracketed first names, a widow as such', () => {
    expect(fasciaName('Rouderon')).toBe('ROUDERON')
    expect(fasciaName('Jalquin (L)')).toBe('JALQUIN')
    expect(fasciaName('Renard (Mlles)')).toBe('RENARD')
    expect(fasciaName('Voitrin (Ve)')).toBe('VEUVE VOITRIN')
    expect(fasciaName('Chambard jeune')).toBe('CHAMBARD JEUNE')
    expect(fasciaName('Lebrun et Renault')).toBe('LEBRUN ET RENAULT')
  })

  it('adds what the keeper of the listed trade was called', () => {
    expect(shopNameOf(listing('Rouderon', 'grocer'))).toEqual({ text: 'ROUDERON ÉPICIER', trade: TRADE.grocer })
    expect(shopNameOf(listing('Labitte', 'wine'))?.text).toBe('LABITTE MARCHAND DE VINS')
    expect(shopNameOf(listing('Rogat', undefined, 'graveur'))).toBeNull()
  })

  it('keeps each name once, in the directory order', () => {
    const names = shopNamesOf([listing('A', 'books'), listing('B'), listing('A', 'books'), listing('C', 'gold')])
    expect(names.map((n) => n.text)).toEqual(['A LIBRAIRE', 'C ORFÈVRE'])
  })

  it('gives out a cell only when a front takes the name, and none past the last listing', () => {
    const cells: ReturnType<typeof shopNamesOf> = []
    const s = { list: shopNamesOf([listing('A', 'books'), listing('C', 'gold')]), next: 0, cells }
    expect(takeShopName(s)).toEqual({ cell: 0, trade: TRADE.books })
    expect(takeShopName(s)).toEqual({ cell: 1, trade: TRADE.gold })
    expect(takeShopName(s)).toBeNull()
    expect(cells.length).toBe(2)
  })

  it('packs the name cell and the listed trade so that floats keep them exact', () => {
    const v = shopInfo(19, 31, MAX_NAMES - 1)
    expect(v).toBeLessThan(2 ** 24)
    expect(v & 31).toBe(19)
    expect((v >> 5) & 31).toBe(31)
    expect((v >> 10) - 1).toBe(MAX_NAMES - 1)
    expect(shopInfo(3, 2)).toBe(3 + 64)
    expect(signInfo(7, TRADE.wine) >> 5).toBe(TRADE.wine + 1)
    expect(signInfo(7) >> 5).toBe(0)
  })

  it('names only houses that stand in the directories’ years', () => {
    const spec = (life: BuildingSpec['life']): BuildingSpec => ({ polys: [], height: 10, roof: 'gable', roofMaterial: 0, style: 0, seed: 0.5, life })
    const specs = [spec([-1e4, 1e4, 0, 0]), spec([1860, 1e4, 0, 0]), spec([1700, 1830, 0, 0])]
    assignShopNames(specs, ['a', 'b', 'c'], { a: [listing('A', 'books')], b: [listing('B', 'books')], c: [listing('C', 'books')] })
    expect(specs.map((s) => !!s.shops)).toEqual([true, false, false])
    expect(NAME_YEARS[0]).toBeLessThanOrEqual(1835)
    expect(NAME_YEARS[1]).toBeGreaterThan(1837)
  })
})

describe('the Cité’s shopfronts in 1836', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'))
  const model = read(AREAS.cite.files.model) as { features: { properties: CityProps; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] }
  const dirs = read(AREAS.cite.files.directories) as Directories
  const [lon0, lat0] = [2.347, 48.8546]
  const k = Math.cos((lat0 * Math.PI) / 180)
  const project = ([lon, lat]: number[]): [number, number] => [(lon - lon0) * 111320 * k, (lat - lat0) * 111320]

  it('letters the listed names on the fronts, within the atlas', () => {
    const specs: BuildingSpec[] = []
    const ids: string[] = []
    for (const f of model.features) {
      if (!f.properties.focus) continue
      const list = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][]
      const polys = list.map((rings) => normalisePoly(rings.map((r) => r.map(project)))).filter((p): p is Poly => p !== null)
      if (!polys.length) continue
      specs.push(specOf(f.properties, polys))
      ids.push(f.properties.id ?? '')
    }
    const cells = assignShopNames(specs, ids, dirs.buildings)
    const listed = specs.reduce((n, s) => n + (s.shops?.list.length ?? 0), 0)
    const { details } = buildCity(specs)
    // Casings that carry a name: one per lettered front.
    const named = new Set<string>()
    for (let i = 0; i < details.c.length; i += 4) {
      if (details.c[i] !== PART.casing) continue
      const info = details.c[i + 3]
      if (info >= 1024) named.add(`${details.c[i + 1]}:${info}`)
    }
    console.log(`shop names: ${listed} listed in ${specs.filter((s) => s.shops).length} buildings standing in 1836, ${cells.length} lettered on ${named.size} fronts`)
    expect(cells.length).toBeLessThanOrEqual(MAX_NAMES)
    expect(named.size).toBe(cells.length)
    expect(cells.length).toBeGreaterThan(150)
  })
})
