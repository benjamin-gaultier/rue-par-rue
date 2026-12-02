import { describe, expect, it } from 'vitest'
import {
  addBuilding,
  buildCity,
  coexist,
  FACE,
  insetPoly,
  latinCross,
  MeshData,
  normalisePoly,
  openUntil,
  orientedBox,
  partyNeighbours,
  ROOF_MATERIAL,
  signedArea,
  STYLE,
  type BuildingSpec,
  type Poly,
  type Ring,
  waitsForNeighbour,
  wallRuns
} from './citygen'
import { aliveIn, lifeOf, roofOf, seedOf, styleOf, westFront, type CityProps } from './city3d'

const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1]
]

function spec(polys: Poly[], over: Partial<BuildingSpec> = {}): BuildingSpec {
  return { polys, height: 15, roof: 'flat', roofMaterial: ROOF_MATERIAL.zinc, style: STYLE.old, seed: 0.4, life: [-1e4, 1e4, 0, 0], ...over }
}

/** Highest z of a mesh. */
const top = (m: MeshData) => Math.max(...m.position.filter((_, i) => i % 3 === 2))
/** The first vertex of each triangle of a mesh. */
const corners = (m: MeshData) => m.index.filter((_, i) => i % 3 === 0)
/** Vertices of the plain walls of a mesh (a_c.x = 0), without the relief. */
const plain = (m: MeshData) => {
  const out = new MeshData()
  for (let v = 0; v < m.position.length / 3; v++)
    if (m.c[v * 4] === 0) out.vertex([m.position[v * 3], m.position[v * 3 + 1], m.position[v * 3 + 2]], [0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0])
  return out
}
const plainTriangles = (m: MeshData) => corners(m).filter((v) => m.c[v * 4] === 0).length

describe('polygons', () => {
  it('orients outer rings counter-clockwise and holes clockwise, without the closing point', () => {
    const outer: Ring = [...rect(0, 0, 10, 10)].reverse()
    outer.push(outer[0])
    const poly = normalisePoly([outer, rect(3, 3, 6, 6)])!
    expect(poly[0]).toHaveLength(4)
    expect(signedArea(poly[0])).toBeGreaterThan(0)
    expect(signedArea(poly[1])).toBeLessThan(0)
  })

  it('insets a square and refuses an inset that folds it', () => {
    const sq = normalisePoly([rect(0, 0, 10, 10)])!
    expect(signedArea(insetPoly(sq, 1)![0])).toBeCloseTo(64)
    expect(insetPoly(sq, 6)).toBeNull()
  })

  it('grows a courtyard when insetting a ring', () => {
    const ring = normalisePoly([rect(0, 0, 20, 20), rect(8, 8, 12, 12)])!
    const inset = insetPoly(ring, 1)!
    expect(Math.abs(signedArea(inset[1]))).toBeCloseTo(36)
  })

  it('finds the long axis of a rotated rectangle', () => {
    const a = (30 * Math.PI) / 180
    const r = rect(-10, -3, 10, 3).map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as [number, number])
    const box = orientedBox(r)
    expect(box.halfLen).toBeCloseTo(10)
    expect(box.halfWid).toBeCloseTo(3)
    expect(Math.abs(box.dir[0] * Math.cos(a) + box.dir[1] * Math.sin(a))).toBeCloseTo(1)
  })
})

describe('buildings', () => {
  it('puts a pitched roof on a house: ridge along the long side, gables on the short sides', () => {
    const walls = new MeshData()
    const roofs = new MeshData()
    addBuilding(spec([normalisePoly([rect(0, 0, 12, 6)])!], { roof: 'gable', height: 14 }), 0, walls, roofs)
    // Half-width 3 m at 45°: a 3 m rise, eaves 1.5 m below the median height.
    expect(top(roofs)).toBeCloseTo(15.5)
    expect(top(plain(walls))).toBeCloseTo(15.5) // the gable walls reach the ridge
    // Two crossing points are added to the rectangle: six walls of two triangles.
    expect(plainTriangles(walls)).toBe(12)
  })

  it('puts a mansard with dormer faces on a Paris building', () => {
    const walls = new MeshData()
    const roofs = new MeshData()
    addBuilding(spec([normalisePoly([rect(0, 0, 20, 12)])!], { roof: 'mansard', height: 20, style: STYLE.haussmann }), 0, walls, roofs)
    expect(top(plain(walls))).toBeCloseTo(18)
    expect(top(roofs)).toBeCloseTo(21)
    const kinds = new Set(roofs.b.filter((_, i) => i % 4 === 1))
    expect(kinds).toEqual(new Set([FACE.brisis, FACE.flat, FACE.dormer]))
  })

  it('falls back to a flat roof when the footprint is too thin for a mansard', () => {
    const walls = new MeshData()
    const roofs = new MeshData()
    addBuilding(spec([normalisePoly([rect(0, 0, 20, 1.2)])!], { roof: 'mansard', height: 12 }), 0, walls, roofs)
    expect(top(roofs)).toBeCloseTo(12)
  })

  it('marks the walls between neighbours that stand at the same time as party walls', () => {
    const a = spec([normalisePoly([rect(0, 0, 10, 10)])!])
    const b = spec([normalisePoly([rect(10.3, 0, 20, 10)])!])
    const party = (m: MeshData) => corners(m).filter((v) => m.a[v * 4 + 3] === 1).length / 2
    // In a mesh of their own, so the facade shader does not carry them.
    expect(party(buildCity([a, b]).party)).toBe(2)
    expect(party(buildCity([a, b]).facades)).toBe(0)
    const later = { ...b, life: [1900, 1e4, 0, 0] as [number, number, number, number] }
    const gone = { ...a, life: [-1e4, 1860, 0, 0] as [number, number, number, number] }
    expect(party(buildCity([gone, later]).party)).toBe(0)
  })

  it('puts the party walls that wait for a later neighbour in a mesh of their own', () => {
    const a = spec([normalisePoly([rect(0, 0, 10, 10)])!], { style: STYLE.haussmann, life: [1800, 1e4, 0, 0] })
    const b = spec([normalisePoly([rect(10.3, 0, 20, 10)])!], { style: STYLE.haussmann, life: [1851, 1e4, 0, 0] })
    const city = buildCity([a, b])
    const party = (m: MeshData) => corners(m).filter((v) => m.a[v * 4 + 3] === 1).length / 2
    // a's east wall waits for b (built after a); b's west wall had a against it from the start.
    expect(party(city.waiting)).toBe(1)
    expect(party(city.party)).toBe(1)
    expect(party(buildCity([a, { ...b, life: [1800, 1e4, 0, 0] }]).waiting)).toBe(0)
    expect(waitsForNeighbour(partyNeighbours([{ height: 15, life: [1866, 1e4, 0, 0] }], [1851, 1e4, 0, 0]))).toBe(true)
    expect(waitsForNeighbour(partyNeighbours([{ height: 15, life: [1700, 1860, 0, 0] }], [1800, 1e4, 0, 0]))).toBe(false)
    expect(waitsForNeighbour(partyNeighbours([], [1800, 1e4, 0, 0]))).toBe(false)
  })

  it('opens a party wall until its neighbour is built', () => {
    const a = spec([normalisePoly([rect(0, 0, 10, 10)])!])
    const b = spec([normalisePoly([rect(10.3, 0, 20, 10)])!], { life: [1851, 1e4, 0, 0] })
    const city = buildCity([a, b])
    // a_a.w is 1 on party walls, which go to their own mesh; the life (a_l) says in which years each is shown.
    const walls = (year: number, party: number) => {
      const m = party ? city.party : city.facades
      return corners(m).filter((v) => m.a[v * 4 + 3] === party && m.c[v * 4] === 0 && aliveIn(m.life.slice(v * 4, v * 4 + 4) as [number, number, number, number], year) && m.normal[v * 3] > 0.9 && m.position[v * 3] < 10.1).length
    }
    expect(walls(1836, 1)).toBe(0)
    expect(walls(1836, 0)).toBeGreaterThan(0)
    expect(walls(1900, 1)).toBeGreaterThan(0)
    expect(walls(1900, 0)).toBe(0)
    expect(openUntil([{ life: [1851, 1e4, 0, 0] }], [-1e4, 1e4, 0, 0])).toBe(1851)
    expect(openUntil([{ life: [-1e4, 1e4, 0, 0] }, { life: [1851, 1e4, 0, 0] }], [-1e4, 1e4, 0, 0])).toBeNull()
    expect(openUntil([], [-1e4, 1e4, 0, 0])).toBeNull()
  })

  it('leaves the other facades of a house as they were when a wall opens until its neighbour is built', () => {
    // The open wall (east, x = 10) comes before the north and west walls going round the ring.
    const a = spec([normalisePoly([rect(0, 0, 10, 10)])!], { height: 15 })
    const b = (from: number) => spec([normalisePoly([rect(10.3, 0, 20, 10)])!], { life: [from, 1e4, 0, 0] })
    // Ground floor codes and wall numbers of house a's walls away from the east side, and its shopfronts there.
    const others = (from: number) => {
      const { facades, details } = buildCity([a, b(from)])
      const pick = (m: MeshData) => corners(m).flatMap((v, t) => (m.owner[t] === 0 && m.position[v * 3] < 9.9 ? [[...m.c.slice(v * 4, v * 4 + 4), ...m.life.slice(v * 4, v * 4 + 2), ...m.position.slice(v * 3, v * 3 + 3)]] : []))
      return { walls: pick(facades), shops: pick(details) }
    }
    const opened = others(1851)
    expect(opened.walls.length).toBeGreaterThan(0)
    expect(opened).toEqual(others(-1e4))
  })

  it('joins short walls along one line into a run, so their bays run on', () => {
    // A front wavering by 0.3 m in 1 m steps, then a corner and a long wall.
    const ring: Ring = [[0, 0], [1, 0.3], [2, 0], [3, 0.3], [4, 0], [4, 10], [0, 10]]
    const runs = wallRuns(ring, [0, 1, 2, 3, 4, 5, 6])
    const L = Math.hypot(1, 0.3)
    expect(runs.slice(0, 4).map((r) => r.head)).toEqual([0, 0, 0, 0])
    expect(runs[3].u0).toBeCloseTo(3 * L)
    expect(runs[0].run).toBeCloseTo(4 * L)
    // Long walls stay alone; a party wall (edge 2 left out) breaks the run.
    expect(runs[4]).toEqual({ u0: 0, run: 10, head: 4 })
    const broken = wallRuns(ring, [0, 1, 3, 4])
    expect(broken[0].run).toBeCloseTo(2 * L)
    expect(broken[2].head).toBe(2)
    // A long wall in line with a short one keeps its own bays.
    const mixed = wallRuns([[0, 0], [1, 0.1], [7, 0], [7, 10], [0, 10]], [0, 1, 2, 3])
    expect(mixed[1]).toEqual({ u0: 0, run: Math.hypot(6, 0.1), head: 1 })
    // A front of long walls is left as it was.
    expect(wallRuns(rect(0, 0, 10, 10), [0, 1, 2, 3]).map((r) => r.run)).toEqual([10, 10, 10, 10])
  })

  it('roofs a Latin-cross church: nave and transept ridges at one height, gables, a half-cone over the apse', () => {
    // Nave and choir 12 m wide along x, a transept 12 m wide reaching 16 m each side, an apse of radius 6 m.
    const apse: Ring = Array.from({ length: 9 }, (_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI) / 8
      return [54 + 6 * Math.cos(a), 6 * Math.sin(a)] as [number, number]
    })
    const ring: Ring = [[0, -6], [20, -6], [20, -16], [32, -16], [32, -6], ...apse, [32, 6], [32, 16], [20, 16], [20, 6], [0, 6]]
    const poly = normalisePoly([ring])!
    const plan = latinCross(poly[0], [1, 0])!
    expect(plan.w).toBeCloseTo(6)
    expect(plan.t0).toBeCloseTo(0)
    expect(plan.sc).toBeCloseTo(26)
    expect(plan.v).toBeCloseTo(6)
    expect(plan.sA).toBeCloseTo(54)
    expect(latinCross(rect(0, 0, 40, 12), [1, 0])).toBeNull()

    const walls = new MeshData()
    const roofs = new MeshData()
    addBuilding(spec([poly], { roof: 'gable', height: 40, style: STYLE.cathedral, roofMaterial: ROOF_MATERIAL.lead, axis: [1, 0] }), 0, walls, roofs)
    // Half-width 6 m at 55°: an 8.57 m rise, eaves half of it below the median height.
    const rise = 6 * Math.tan((55 * Math.PI) / 180)
    const eave = 40 - rise / 2
    expect(top(roofs)).toBeCloseTo(eave + rise)
    // Every face slopes: the transept arms are roofed, not flat.
    expect(new Set(roofs.b.filter((_, i) => i % 4 === 1))).toEqual(new Set([FACE.slope]))
    // The roof covers the outline once.
    let area = 0
    for (let i = 0; i < roofs.index.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => roofs.index[i + k] * 3).map((v) => [roofs.position[v], roofs.position[v + 1]])
      area += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2
    }
    expect(area).toBeCloseTo(signedArea(poly[0]), 1)
    // Wall tops: the transept's end walls are gables reaching the ridge; the apse's walls stop at the eave.
    const w = plain(walls)
    const zs = (keep: (x: number, y: number) => boolean) => w.position.filter((_, i) => i % 3 === 2 && keep(w.position[i - 2], w.position[i - 1]))
    expect(Math.max(...zs((_, y) => Math.abs(y) > 15.9))).toBeCloseTo(eave + rise)
    expect(Math.max(...zs((x) => x > 54.01))).toBeCloseTo(eave)
    // The half-cone's facets meet at the apse's centre, at the ridge.
    const apex = roofs.position.findIndex((_, i) => i % 3 === 0 && Math.abs(roofs.position[i] - 54) < 1e-6 && Math.abs(roofs.position[i + 1]) < 1e-6)
    expect(roofs.position[apex + 2]).toBeCloseTo(eave + rise)
  })

  it('knows which lives overlap', () => {
    expect(coexist([-1e4, 1860, 0, 0], [1851, 1e4, 0, 0])).toBe(true)
    expect(coexist([-1e4, 1860, 0, 0], [1860, 1e4, 0, 0])).toBe(false)
  })
})

describe('city layer rules', () => {
  const base: CityProps = { id: 'apur:1', kind: 'standing', height: 18, period: 'before 1800', source: '' }

  it('dates buildings as the plain model does, and handles a gap', () => {
    expect(lifeOf(base)).toEqual([-1e4, 1e4, 0, 0])
    expect(lifeOf({ ...base, kind: 'reconstructed', until: 1860 })[1]).toBe(1860)
    expect(lifeOf({ ...base, kind: 'later', from: 1870 })[0]).toBe(1870)
    const spire: [number, number, number, number] = [1860, 1e4, 2019, 2024]
    expect([1836, 1900, 2020, 2026].map((y) => aliveIn(spire, y))).toEqual([false, true, false, true])
  })

  it('picks styles and roofs', () => {
    expect(styleOf(base)).toBe(STYLE.old)
    expect(styleOf({ ...base, kind: 'later', from: 1870 })).toBe(STYLE.haussmann)
    expect(styleOf({ ...base, kind: 'later', from: 1930 })).toBe(STYLE.modern)
    expect(styleOf({ ...base, landmark: true })).toBe(STYLE.monument)
    expect(roofOf({ ...base, roof: 'mansard', roof_material: 'zinc' })).toEqual({ shape: 'mansard', material: ROOF_MATERIAL.zinc })
    expect(roofOf({ ...base, roof: 'mansard', landmark: true })).toEqual({ shape: 'gable', material: ROOF_MATERIAL.lead })
    expect(roofOf({ ...base, roof: 'flat', landmark: true }).material).toBe(ROOF_MATERIAL.stone)
  })

  it('gives each building a stable seed', () => {
    expect(seedOf('vasserot:42')).toBe(seedOf('vasserot:42'))
    expect(seedOf('vasserot:42')).not.toBe(seedOf('vasserot:43'))
    expect(seedOf('x')).toBeGreaterThanOrEqual(0)
    expect(seedOf('x')).toBeLessThan(1)
  })

  it('finds a west front across the westernmost points', () => {
    // A church 60 m long and 20 m wide, its axis due east.
    const f = westFront([normalisePoly([rect(0, -10, 60, 10)])!], 90)
    expect(f.centre[0]).toBeCloseTo(0)
    expect(f.centre[1]).toBeCloseTo(0)
    expect(f.half).toBeCloseTo(10)
    expect(f.axis[0]).toBeCloseTo(1)
  })
})

describe('gardens and trees', () => {
  it('rings a garden with a railing that the wall shader draws', async () => {
    const { addRailing } = await import('./citygen')
    const m = new MeshData()
    addRailing(m, normalisePoly([rect(0, 0, 10, 4)])!, 1, [1844, 1e4, 0, 0])
    expect(m.triangles).toBe(8)
    expect(new Set(m.b.filter((_, i) => i % 4 === 0))).toEqual(new Set([STYLE.railing]))
    expect(m.life.slice(0, 4)).toEqual([1844, 1e4, 0, 0])
  })

  it('reads trees from the compact rows of the greenery file', async () => {
    const { treesOf } = await import('./city3d')
    const trees = treesOf(
      {
        gardens: { features: [] },
        trees: { fields: ['lon', 'lat', 'height_m', 'group', 'planted', 'girth_cm', 'in_garden'], rows: [[2.35, 48.85, 18, 0, 1857, 210, 0]] }
      },
      ([lon, lat]) => [lon * 10, lat * 10]
    )
    expect(trees).toEqual([{ x: 23.5, y: 488.5, height: 18, group: 0, planted: 1857, girth: 210 }])
  })
})

describe('institutions', () => {
  it('gives the palace slate mansards, then a roofless shell after the sack of 1831', async () => {
    const { institutionLook, INSTITUTION_STYLE } = await import('./institutions')
    const base = { id: 'institution:archeveche:0', kind: 'reconstructed' as const, height: 18, period: '', source: '' }
    expect(institutionLook(base)).toBeUndefined()
    expect(institutionLook({ ...base, institution: 'archeveche', institution_style: 12 })).toEqual({ style: 12, roof: 'mansard', roofMaterial: ROOF_MATERIAL.lead })
    expect(institutionLook({ ...base, institution: 'archeveche', ruin: true })?.style).toBe(INSTITUTION_STYLE.palaceRuin)
    expect(institutionLook({ ...base, institution: 'archeveche', ruin: true })?.roof).toBe('flat')
  })

  it('dates a building that starts and ends', () => {
    expect(lifeOf({ kind: 'reconstructed', from: 1831, until: 1837 })).toEqual([1831, 1837, 0, 0])
  })
})

describe('wall families', () => {
  it('splits walls by style into families, keeping owners and order', async () => {
    const { splitByFamily, wallFamily, WALL_FAMILY } = await import('./citygen')
    expect([0, 1, 3, 4, 6, 12, 25].map(wallFamily)).toEqual([0, 0, 0, WALL_FAMILY.bridges, 0, WALL_FAMILY.institutions, WALL_FAMILY.landmarks])
    const m = new MeshData()
    const life = [-1e4, 1e4, 0, 0]
    const q: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]
    m.quad(q, [0, -1, 0], q.map((c) => [c[0], c[2], 1, 0]), [STYLE.old, 0.5, 2, 3], life, [0, 0, 0, 0], 4)
    m.quad(q, [0, -1, 0], q.map((c) => [c[0], c[2], 1, 0]), [22, 0.5, 2, 3], life, [0, 0, 0, 0], 9)
    const [plain, bridges, institutions, landmarks] = splitByFamily(m)
    expect(plain.owner).toEqual([4, 4])
    expect(landmarks.owner).toEqual([9, 9])
    expect(bridges.triangles + institutions.triangles).toBe(0)
    expect(landmarks.position.slice(0, 3)).toEqual([0, 0, 0])
  })

  it('cuts out the shader blocks of the other families', async () => {
    const { shaderVariant } = await import('./cityshaders')
    const src = 'a\n#ifdef WALL_BRIDGES\nbridge\n#endif\nb\n#ifdef WALL_LANDMARKS\nlandmark\n#endif\nc\n'
    expect(shaderVariant(src, ['WALL_LANDMARKS'])).toBe('a\nb\nlandmark\nc\n')
    expect(shaderVariant(src, [])).toBe('a\nb\nc\n')
  })

  it('splits the ground into a program before 1900 and one from 1900', async () => {
    const S = await import('./cityshaders')
    expect(S.GROUND_FROM_YEAR).toBe(1900)
    // Before 1900: old setts, macadam, wet patches; no asphalt.
    expect(S.groundBefore1900Fragment).toContain('macadamAt(')
    expect(S.groundBefore1900Fragment).toContain('float wet')
    expect(S.groundBefore1900Fragment).not.toContain('asphaltAt(')
    // From 1900: later setts and asphalt; no macadam, no wet patches.
    expect(S.groundFrom1900Fragment).toContain('asphaltAt(')
    expect(S.groundFrom1900Fragment).not.toContain('macadamAt(')
    expect(S.groundFrom1900Fragment).not.toContain('float wet')
  })
})
