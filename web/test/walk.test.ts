import { afterEach, describe, expect, it, vi } from 'vitest'
import { approach, blocked, BODY_RADIUS, bodyBlocked, contact, insidePolygon, intent, keyLabels, obstacleGrid, offset, RUN_SPEED, slide, toObstacles, Walker, walkTo, WALK_SPEED, type Move } from '../src/walk'

const square = (x: number, y: number, d: number): [number, number][] => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]

describe('walking', () => {
  it('moves along compass headings', () => {
    const [lon, lat] = offset([2.35, 48.85], 0, 111)
    expect(lon).toBeCloseTo(2.35, 6)
    expect(lat).toBeGreaterThan(48.85)
    const [lon2] = offset([2.35, 48.85], 90, 10)
    expect(lon2).toBeGreaterThan(2.35)
  })
  it('tests points against polygons with courtyards', () => {
    const ring = square(0, 0, 10)
    const yard = square(4, 4, 2)
    expect(insidePolygon([1, 1], [ring])).toBe(true)
    expect(insidePolygon([5, 5], [ring, yard])).toBe(false)
    expect(insidePolygon([11, 5], [ring])).toBe(false)
  })
  it('is blocked only by buildings standing in the chosen year', () => {
    const obstacles = toObstacles({
      features: [
        { geometry: { type: 'Polygon', coordinates: [square(2.35, 48.85, 0.0001)] }, properties: { kind: 'reconstructed', height: 15, period: '', source: '', until: 1860 } as never },
        { geometry: { type: 'Polygon', coordinates: [square(2.36, 48.85, 0.0001)] }, properties: { kind: 'later', height: 20, period: '', source: '', from: 1877 } as never }
      ]
    })
    const inOld: [number, number] = [2.35005, 48.85005]
    const inNew: [number, number] = [2.36005, 48.85005]
    expect(blocked(inOld, 1836, obstacles)).toBe(true)
    expect(blocked(inOld, 1900, obstacles)).toBe(false) // demolished by then
    expect(blocked(inNew, 1836, obstacles)).toBe(false) // not built yet
    expect(blocked(inNew, 1900, obstacles)).toBe(true)
  })

  it('slides along a wall met at a slant, and stops at one met head on', () => {
    // A wall north of latitude 48.8501: walking north-east slides east along it.
    const wall = (p: [number, number]) => p[1] > 48.8501
    const start: [number, number] = [2.35, 48.85009]
    const p = slide(start, 45, 2, BODY_RADIUS, wall)!
    expect(p).not.toBeNull()
    expect(p[0]).toBeGreaterThan(start[0])
    expect(wall(p)).toBe(false)
    // Head on, it goes up to the wall and no way along it.
    const q = slide(start, 0, 2, BODY_RADIUS, wall)!
    expect(q[0]).toBeCloseTo(start[0], 9)
    expect(q[1]).toBeGreaterThan(start[1])
    expect(wall(q)).toBe(false)
    // Boxed in: no step.
    expect(slide(start, 0, 2, BODY_RADIUS, () => true)).toBeNull()
  })

  it('finds the buildings near a point without looking at all of them', () => {
    const feature = (x: number, y: number, until?: number) => ({ geometry: { type: 'Polygon', coordinates: [square(x, y, 0.0001)] }, properties: { kind: 'reconstructed', height: 15, period: '', source: '', until } as never })
    const obstacles = toObstacles({ features: [feature(2.35, 48.85, 1860), feature(2.36, 48.85), feature(2.35, 48.86)] })
    const near = obstacleGrid(obstacles)
    const inFirst: [number, number] = [2.35005, 48.85005]
    expect(near(inFirst)).toEqual([obstacles[0]])
    expect(near([2.4, 48.9])).toEqual([])
    // The same answer as looking at every building, with fewer to look at.
    for (const p of [inFirst, [2.36005, 48.85005], [2.35005, 48.86005], [2.355, 48.855]] as [number, number][])
      for (const year of [1836, 1900]) expect(blocked(p, year, near(p))).toBe(blocked(p, year, obstacles))
  })
})

/** Metres north of the latitude a test starts from. */
const START: [number, number] = [2.35, 48.85]
const north = (p: [number, number]) => (p[1] - START[1]) * 110574
const east = (p: [number, number]) => (p[0] - START[0]) * 111320 * Math.cos((START[1] * Math.PI) / 180)

describe('a walker with a body', () => {
  // A wall 0.3 m thick, 3 m north of the start, across the whole street.
  const thinWall = (p: [number, number]) => north(p) > 3 && north(p) < 3.3

  it('does not fit where its edge would be in a wall', () => {
    expect(bodyBlocked(offset(START, 0, 2), BODY_RADIUS, thinWall)).toBe(false)
    expect(bodyBlocked(offset(START, 0, 2.7), BODY_RADIUS, thinWall)).toBe(true) // the centre is free, the body is not
    expect(thinWall(offset(START, 0, 2.7))).toBe(false)
  })

  it('knows which way the wall it touches lies', () => {
    expect(contact(offset(START, 0, 2), BODY_RADIUS, thinWall)).toBeNull()
    expect(contact(offset(START, 0, 2.7), BODY_RADIUS, thinWall)).toBeCloseTo(0, 0) // due north
    const eastWall = (p: [number, number]) => east(p) > 1
    expect(contact(offset(START, 90, 0.8), BODY_RADIUS, eastWall)).toBeCloseTo(90, 0)
    // The tip of a corner to the north-east.
    const corner = (p: [number, number]) => east(p) > 0.15 && north(p) > 0.15
    const towards = contact(START, BODY_RADIUS, corner)!
    expect(towards).toBeGreaterThan(40)
    expect(towards).toBeLessThan(50)
    // Closed in on every side: no one direction.
    expect(contact(START, BODY_RADIUS, (p) => Math.hypot(east(p), north(p)) > 0.3)).toBeNaN()
  })

  it('cannot jump a thin wall, however fast or however slow the frame', () => {
    // One step of a running walker on a slow frame is longer than the wall is thick.
    const jump = RUN_SPEED * 0.1
    expect(thinWall(offset(START, 0, jump))).toBe(false) // a single test of the far point misses the wall
    let p = START
    for (let i = 0; i < 20; i++) p = walkTo(p, 0, jump, BODY_RADIUS, thinWall) ?? p
    expect(north(p)).toBeLessThan(3 - BODY_RADIUS + 0.01)
    expect(north(p)).toBeGreaterThan(3 - BODY_RADIUS - 0.05) // and it stops at the wall, not well short of it
  })

  it('stops head on without drifting sideways', () => {
    let p = START
    for (let i = 0; i < 120; i++) p = walkTo(p, 0, WALK_SPEED / 60, BODY_RADIUS, thinWall) ?? p
    expect(Math.abs(east(p))).toBeLessThan(0.05)
    expect(walkTo(p, 0, WALK_SPEED / 60, BODY_RADIUS, thinWall)).toBeNull()
  })

  it('slides along a wall met at a slant, keeping its distance', () => {
    let p = START
    const path: [number, number][] = []
    for (let i = 0; i < 120; i++) {
      p = walkTo(p, 40, WALK_SPEED / 60, BODY_RADIUS, thinWall) ?? p
      path.push(p)
    }
    // Two seconds at 40° to the wall's line: it reaches the wall, then keeps going east along it.
    expect(east(p)).toBeGreaterThan(8)
    expect(north(p)).toBeLessThan(3 - BODY_RADIUS + 0.01)
    // Once at the wall it stays there: no zigzag away from it and back.
    const along = path.slice(60).map(north)
    expect(Math.max(...along) - Math.min(...along)).toBeLessThan(0.03)
  })

  it('goes round a corner it meets', () => {
    // A block east of longitude +2 m and north of +3 m: walking north-east, the walker slides north along its west side.
    const block = (q: [number, number]) => east(q) > 2 && north(q) > 3
    let p = START
    for (let i = 0; i < 180; i++) p = walkTo(p, 30, WALK_SPEED / 60, BODY_RADIUS, block) ?? p
    expect(north(p)).toBeGreaterThan(10)
    expect(east(p)).toBeLessThan(2 - BODY_RADIUS + 0.01)
  })
})

describe('walking keys', () => {
  const pressed = (...moves: Move[]) => intent((m) => moves.includes(m))

  it('turns moves into a direction, a diagonal no faster than straight ahead', () => {
    expect(pressed('forward')).toEqual({ forward: 1, side: 0, turn: 0, run: false })
    expect(pressed('forward', 'back')).toMatchObject({ forward: 0, side: 0 })
    const d = pressed('forward', 'right', 'run', 'turn-left')
    expect(Math.hypot(d.forward, d.side)).toBeCloseTo(1, 9)
    expect(d.side).toBeGreaterThan(0)
    expect(d.turn).toBe(-1)
    expect(d.run).toBe(true)
  })

  it('names the keys as the keyboard prints them', () => {
    expect(keyLabels()).toEqual({ walk: 'W A S D', turn: 'Q E' })
    const azerty = new Map([['KeyW', 'z'], ['KeyA', 'q'], ['KeyS', 's'], ['KeyD', 'd'], ['KeyQ', 'a'], ['KeyE', 'e']])
    expect(keyLabels(azerty)).toEqual({ walk: 'Z Q S D', turn: 'A E' })
  })

  it('gathers pace and comes to rest gradually', () => {
    let v = 0
    for (let i = 0; i < 6; i++) v = approach(v, WALK_SPEED, 0.12, 1 / 60)
    expect(v).toBeGreaterThan(WALK_SPEED * 0.5) // most of the pace within a tenth of a second
    expect(v).toBeLessThan(WALK_SPEED)
    // The same in one long frame as in several short ones.
    expect(approach(0, WALK_SPEED, 0.12, 0.1)).toBeCloseTo(v, 9)
  })
})

describe('the walker, frame by frame', () => {
  afterEach(() => vi.unstubAllGlobals())

  // A building across the way, 20 m to 30 m north of the start, standing in 1836.
  const dLat = (m: number) => m / 110574
  const building = {
    geometry: { type: 'Polygon', coordinates: [[[2.349, 48.85 + dLat(20)], [2.351, 48.85 + dLat(20)], [2.351, 48.85 + dLat(30)], [2.349, 48.85 + dLat(30)], [2.349, 48.85 + dLat(20)]]] },
    properties: { kind: 'reconstructed', height: 15, period: '', source: '', until: 1860 }
  }

  async function walker(heading: number) {
    const noop = () => undefined
    const gesture = { enable: noop, disable: noop }
    const canvas = { style: { touchAction: '' }, addEventListener: noop, removeEventListener: noop }
    const map = { dragPan: gesture, dragRotate: gesture, scrollZoom: gesture, doubleClickZoom: gesture, touchZoomRotate: gesture, keyboard: gesture, setMaxZoom: noop, setCenterClampedToGround: noop, setMaxPitch: noop, getCanvas: () => canvas, calculateCameraOptionsFromTo: () => ({}), jumpTo: noop }
    vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop })
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', noop)
    vi.stubGlobal('fetch', async () => ({ json: async () => ({ features: [building] }) }))
    const w = new Walker(map as never, 'model.geojson', () => 1836)
    await w.start(START, heading)
    let now = 0
    ;(w as unknown as { last: number }).last = now
    /** Let `seconds` pass at `fps` frames a second. */
    const pass = (seconds: number, fps = 60) => {
      for (let i = 0; i < Math.round(seconds * fps); i++) (w as unknown as { tick(now: number): void }).tick((now += 1000 / fps))
    }
    return { w, pass }
  }
  const gone = (a: [number, number], b: [number, number]) => Math.hypot(east(b) - east(a), north(b) - north(a))

  it('walks at its pace, gathers it over a moment, and comes to rest when the key is let go', async () => {
    const { w, pass } = await walker(180) // south: open ground
    w.press('forward', true)
    pass(0.1)
    const early = gone(START, w.view.pos)
    expect(early).toBeGreaterThan(0.1)
    expect(early).toBeLessThan(WALK_SPEED * 0.1 * 0.6) // still gathering pace
    pass(1.9)
    const far = gone(START, w.view.pos)
    expect(far).toBeGreaterThan(WALK_SPEED * 1.8)
    expect(far).toBeLessThan(WALK_SPEED * 2)
    w.press('forward', false)
    pass(1)
    const rest = w.view.pos
    expect(gone(START, rest) - far).toBeLessThan(1) // a short way more, not a slide
    pass(1)
    expect(w.view.pos).toBe(rest) // at rest: nothing moves, the map can go idle
  })

  it('runs with Shift or the run lock, and a diagonal is no faster', async () => {
    const pace = async (moves: Move[], lock = false) => {
      const { w, pass } = await walker(180)
      w.runLock = lock
      for (const m of moves) w.press(m, true)
      pass(1)
      const from = w.view.pos
      pass(1)
      return gone(from, w.view.pos)
    }
    expect(await pace(['forward'])).toBeCloseTo(WALK_SPEED, 1)
    expect(await pace(['forward', 'run'])).toBeCloseTo(RUN_SPEED, 1)
    expect(await pace(['forward'], true)).toBeCloseTo(RUN_SPEED, 1)
    expect(await pace(['forward', 'run'], true)).toBeCloseTo(WALK_SPEED, 1) // with the lock on, Shift walks
    expect(await pace(['forward', 'right'])).toBeCloseTo(WALK_SPEED, 1)
    expect(await pace(['left'])).toBeCloseTo(WALK_SPEED, 1)
  })

  it('turns with the turn moves and keeps its place', async () => {
    const { w, pass } = await walker(0)
    w.press('turn-right', true)
    pass(1)
    expect(w.view.heading).toBeGreaterThan(90)
    expect(w.view.heading).toBeLessThan(110)
    expect(w.view.pos).toEqual(START)
  })

  it('stops at the building in front of it, at any pace and frame rate', async () => {
    for (const fps of [60, 10])
      for (const moves of [['forward'], ['forward', 'run']] as Move[][]) {
        const { w, pass } = await walker(0)
        for (const m of moves) w.press(m, true)
        pass(6, fps)
        const at = north(w.view.pos)
        expect(at).toBeLessThan(20 - BODY_RADIUS + 0.01)
        expect(at).toBeGreaterThan(20 - BODY_RADIUS - 0.1)
        expect(Math.abs(east(w.view.pos))).toBeLessThan(0.01)
      }
  })

  it('stops at what the detailed layer blocks, such as the river', async () => {
    const { w, pass } = await walker(180)
    w.extraBlock = (p) => north(p) < -10
    w.press('forward', true)
    w.press('run', true)
    pass(3)
    expect(north(w.view.pos)).toBeGreaterThan(-10 + BODY_RADIUS - 0.01)
    expect(north(w.view.pos)).toBeLessThan(-10 + BODY_RADIUS + 0.1)
  })

  it('steps out of a building that appears where it stands', async () => {
    const { w } = await walker(0)
    w.extraBlock = (p) => Math.hypot(east(p), north(p)) < 3 // a new building around the walker
    w.ensureFree()
    const d = gone(START, w.view.pos)
    expect(d).toBeGreaterThan(3 + BODY_RADIUS - 0.05)
    expect(d).toBeLessThan(5)
  })
})
