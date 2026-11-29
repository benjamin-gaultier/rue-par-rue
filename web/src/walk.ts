/**
 * Walk mode: move through the 3D model at street level.
 *
 * The camera is placed with MapLibre's calculateCameraOptionsFromTo: a point
 * about 2 m above the street, looking at the ground a little ahead. Keys walk,
 * sidestep and turn; dragging turns. The walker has a body about a metre
 * wide: buildings that exist in the chosen year stop it short of the wall, so
 * you walk the streets of that year and the camera never cuts into a wall.
 */

import { LngLat, type Map as MapLibreMap } from 'maplibre-gl'
import { existsIn, type ModelProps } from './model3d'

export const EYE_HEIGHT = 2.2 // metres; a little above eye level keeps the ground out of the near plane
export const LOOK_AHEAD = 16 // metres to the ground point the camera aims at (about 82° pitch)
export const WALK_SPEED = 7 // metres per second: a brisk pace, so a street takes seconds to cross
export const RUN_SPEED = 18
export const TURN_SPEED = 110 // degrees per second
export const LOOK_UP = 8 // degrees above the horizon at the start
export const LOOK_RANGE: [number, number] = [-30, 45]
/**
 * Half the walker's width, metres. The camera cuts away what is nearer than
 * about 0.3 m (its near plane), so a body this wide keeps every wall whole.
 */
export const BODY_RADIUS = 0.45
/** The longest move tested in one go, metres: a fast walker on a slow frame cannot jump a wall. Less than BODY_RADIUS, so the centre never lands in one. */
export const MAX_STEP = 0.25
/** Seconds to cover most of the way to a new speed: the walker gathers pace and stops short, not at once. */
const SPEED_UP = 0.12
const SLOW_DOWN = 0.08
const TURN_EASE = 0.07
/** The eye rises and falls this much with each step, metres (not with reduced motion). */
const BOB_HEIGHT = 0.02

type Pt = [number, number]

const rad = (degrees: number) => (degrees * Math.PI) / 180

/** Move a point by metres east and north. */
function shift([lon, lat]: Pt, east: number, north: number): Pt {
  return [lon + east / (111320 * Math.cos(rad(lat))), lat + north / 110574]
}

/** Move `metres` from a point along a compass heading. */
export function offset(p: [number, number], heading: number, metres: number): [number, number] {
  const r = rad(heading)
  return shift(p, Math.sin(r) * metres, Math.cos(r) * metres)
}

export interface WalkView {
  pos: [number, number]
  /** Compass bearing, degrees. */
  heading: number
  /** Degrees above the horizon. */
  lookUp: number
  /** Metres above the street. */
  height: number
  /** Degrees about the line of sight. */
  roll: number
}

type Ring = [number, number][]
export interface Obstacle {
  bbox: [number, number, number, number]
  rings: Ring[][] // polygons, each a list of rings (outer first)
  props: ModelProps & { until?: number; from?: number }
}

function insideRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function insidePolygon(p: [number, number], rings: Ring[]): boolean {
  if (!insideRing(p, rings[0])) return false
  return !rings.slice(1).some((hole) => insideRing(p, hole))
}

export function toObstacles(geojson: { features: { geometry: { type: string; coordinates: unknown }; properties: ModelProps }[] }): Obstacle[] {
  const out: Obstacle[] = []
  for (const f of geojson.features) {
    const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as Ring[][]
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const poly of polys)
      for (const [x, y] of poly[0]) {
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
      }
    out.push({ bbox: [x0, y0, x1, y1], rings: polys, props: f.properties })
  }
  return out
}

/** Grid cell for finding the buildings near a walker, degrees (about 30 m by 45 m in Paris). */
const CELL = 0.0004
const NONE: Obstacle[] = []

/**
 * The buildings whose box may cover a point, from a grid built once. The
 * walker tests the points around its body for every step, and the model
 * has thousands of buildings: looking at all of them each time is too slow.
 */
export function obstacleGrid(obstacles: Obstacle[]): (p: [number, number]) => Obstacle[] {
  const cells = new Map<number, Obstacle[]>()
  const key = (cx: number, cy: number) => cx * 1e6 + cy
  for (const o of obstacles) {
    const [x0, y0, x1, y1] = o.bbox
    if (!(x1 >= x0 && y1 >= y0)) continue // no outline
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
        const list = cells.get(key(cx, cy))
        if (list) list.push(o)
        else cells.set(key(cx, cy), [o])
      }
  }
  return (p) => cells.get(key(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))) ?? NONE
}

/** True if a building standing in `year` covers the point. */
export function blocked(p: [number, number], year: number, obstacles: Obstacle[], skip?: Set<string>): boolean {
  for (const o of obstacles) {
    const [x0, y0, x1, y1] = o.bbox
    if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) continue
    if (skip?.has((o.props as { id?: string }).id ?? '')) continue
    if (!existsIn(o.props, year)) continue
    if (o.rings.some((poly) => insidePolygon(p, poly))) return true
  }
  return false
}

/**
 * Sixteen points around the walker's body, as east and north parts of its
 * radius. The tip of a square corner can slip between two of them, to within
 * 0.35 m of the centre: still outside the camera's near plane.
 */
const BODY: Pt[] = Array.from({ length: 16 }, (_, i) => [Math.sin(rad(i * 22.5)), Math.cos(rad(i * 22.5))])

/**
 * True if a walker `radius` metres wide cannot stand at the point: the point
 * itself or any of the points around it is blocked.
 */
export function bodyBlocked(p: [number, number], radius: number, isBlocked: (p: [number, number]) => boolean): boolean {
  if (isBlocked(p)) return true
  for (const [east, north] of BODY) if (isBlocked(shift(p, east * radius, north * radius))) return true
  return false
}

/** The point on the walker's body at a compass bearing from its centre. */
const edgeOf = (p: Pt, radius: number, bearing: number): Pt => shift(p, Math.sin(rad(bearing)) * radius, Math.cos(rad(bearing)) * radius)

/**
 * What the walker's body touches at `p`: null if it stands free, else the
 * compass bearing from its centre towards the wall. NaN when there is no one
 * direction: walls on several sides, or the centre itself in a wall.
 *
 * The wall covers a stretch of the body's edge. Its two ends are found between
 * the last free point and the first blocked one, and the wall lies towards
 * the middle of the stretch: square to a straight wall, and through the tip
 * of a corner.
 */
export function contact(p: [number, number], radius: number, isBlocked: (p: [number, number]) => boolean): number | null {
  const hit = BODY.map(([east, north]) => isBlocked(shift(p, east * radius, north * radius)))
  const n = hit.length
  const count = hit.filter(Boolean).length
  if (!count) return isBlocked(p) ? NaN : null
  if (count === n) return NaN
  const starts = hit.flatMap((h, i) => (h && !hit[(i + n - 1) % n] ? [i] : []))
  if (starts.length > 1) {
    // Walls on two sides: towards the middle of what is blocked, if that leans one way.
    let [east, north] = [0, 0]
    hit.forEach((h, i) => {
      if (!h) return
      east += BODY[i][0]
      north += BODY[i][1]
    })
    return Math.hypot(east, north) < 0.25 * count ? NaN : (Math.atan2(east, north) * 180) / Math.PI
  }
  let last = starts[0]
  while (hit[(last + 1) % n]) last++
  const turn = 360 / n
  // Where the wall begins on the body's edge, between a free bearing and a blocked one.
  const end = (free: number, inWall: number) => {
    for (let i = 0; i < 5; i++) {
      const mid = (free + inWall) / 2
      if (isBlocked(edgeOf(p, radius, mid))) inWall = mid
      else free = mid
    }
    return (free + inWall) / 2
  }
  const middle = (end((starts[0] - 1) * turn, starts[0] * turn) + end((last + 1) * turn, last * turn)) / 2
  return ((middle % 360) + 360) % 360
}

/** A wall met within this many degrees of head on stops the walker; at more of a slant it slides along. */
const HEAD_ON = 20

/**
 * One step of `metres` towards `heading` for a walker `radius` wide, sliding
 * along whatever blocks the way. If the step ends in a wall, the walker is
 * moved straight back out of it: what is left of the step is the part along
 * the wall, so walking into a wall at a slant keeps you moving along it, as in
 * a street, and a corner is walked round. A wall met head on stops you at the
 * wall. Returns null if no move is free.
 */
export function slide(from: [number, number], heading: number, metres: number, radius: number, isBlocked: (p: [number, number]) => boolean): [number, number] | null {
  const ahead = offset(from, heading, metres)
  const wall = contact(ahead, radius, isBlocked)
  if (wall === null) return ahead
  const free = (p: Pt) => !bodyBlocked(p, radius, isBlocked)
  const slant = Math.abs(((wall - heading + 540) % 360) - 180)
  if (slant > HEAD_ON) {
    // Out of the wall the way it faces: the step went at most its own length in.
    let inWall = 0
    let out = metres + 0.01
    if (free(offset(ahead, wall + 180, out))) {
      for (let i = 0; i < 6; i++) {
        const mid = (inWall + out) / 2
        if (free(offset(ahead, wall + 180, mid))) out = mid
        else inWall = mid
      }
      return offset(ahead, wall + 180, out)
    }
  }
  // Head on, or closed in: as far ahead as is free.
  let part = 0
  for (let more = 0.5; more >= 1 / 16; more /= 2) if (free(offset(from, heading, metres * (part + more)))) part += more
  return part ? offset(from, heading, metres * part) : null
}

/**
 * Walk `metres` towards `heading` in steps no longer than `maxStep`, each one
 * sliding along what blocks it. Returns null if the walker cannot move at all.
 */
export function walkTo(from: [number, number], heading: number, metres: number, radius: number, isBlocked: (p: [number, number]) => boolean, maxStep = MAX_STEP): [number, number] | null {
  let pos = from
  for (let left = metres; left > 1e-6; left -= maxStep) {
    const next = slide(pos, heading, Math.min(maxStep, left), radius, isBlocked)
    if (!next) break
    pos = next
  }
  return pos === from ? null : pos
}

/** What a key or an on-screen button asks of the walker. */
export type Move = 'forward' | 'back' | 'left' | 'right' | 'turn-left' | 'turn-right' | 'run'

/**
 * Keys by their place on the keyboard, not their letter: the W A S D block is
 * Z Q S D on a French keyboard and works the same.
 */
export const KEY_MOVES: Record<string, Move> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  KeyD: 'right',
  KeyQ: 'turn-left',
  ArrowLeft: 'turn-left',
  KeyE: 'turn-right',
  ArrowRight: 'turn-right',
  ShiftLeft: 'run',
  ShiftRight: 'run'
}

/**
 * The walking keys as this keyboard prints them, for the help line. `layout`
 * is the browser's keyboard map where it has one; without it, a US keyboard.
 */
export function keyLabels(layout?: { get(code: string): string | undefined }): { walk: string; turn: string } {
  const name = (code: string) => (layout?.get(code) ?? code.slice(3)).toUpperCase()
  return { walk: ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map(name).join(' '), turn: ['KeyQ', 'KeyE'].map(name).join(' ') }
}

/**
 * Where the pressed moves take the walker: forward and sideways as parts of
 * its pace (a diagonal is no faster than straight ahead), and the turn.
 */
export function intent(wants: (move: Move) => boolean): { forward: number; side: number; turn: number; run: boolean } {
  const forward = Number(wants('forward')) - Number(wants('back'))
  const side = Number(wants('right')) - Number(wants('left'))
  const scale = forward && side ? Math.SQRT1_2 : 1
  return { forward: forward * scale, side: side * scale, turn: Number(wants('turn-right')) - Number(wants('turn-left')), run: wants('run') }
}

/** Move `value` towards `target`, covering most of the gap in `seconds`. */
export function approach(value: number, target: number, seconds: number, dt: number): number {
  return target + (value - target) * Math.exp(-dt / seconds)
}

export class Walker {
  active = false
  private pos: [number, number] = [0, 0]
  private heading = 0
  private lookUp = LOOK_UP
  private keys = new Set<string>() // key codes held down
  private pads = new Set<Move>() // on-screen buttons held down
  private raf = 0
  private last = 0
  private drag?: { x: number; y: number; id: number }
  private touchAction = ''
  private obstacles: Obstacle[] = []
  private near: (p: [number, number]) => Obstacle[] = () => NONE
  /** More places you cannot walk, such as the river (set by the detailed layer). */
  extraBlock?: (p: [number, number]) => boolean
  /** Buildings whose blocking extraBlock takes over (the detailed layer, with its own dates). */
  skipIds?: Set<string>
  /** Called after every move or turn, with where the walker stands and faces. */
  onMove?: (pos: [number, number], heading: number) => void
  /** While held, keys and drags do nothing: something else places the camera (the stand-in view). */
  held = false
  /** Keep the faster pace without holding Shift; Shift then slows to a walk. */
  runLock = false
  private eye = EYE_HEIGHT
  private roll = 0
  /** Speed ahead and to the right (metres per second) and turning (degrees per second), eased towards what the keys ask. */
  private ahead = 0
  private aside = 0
  private turning = 0
  /** Where the walker is in its stride (radians), and how far that lifts the eye now. */
  private stride = 0
  private bob = 0
  private still = false

  constructor(
    private map: MapLibreMap,
    private modelUrl: string,
    private year: () => number
  ) {}

  async start(at: [number, number], heading: number) {
    if (this.active) return
    if (!this.obstacles.length) {
      try {
        this.obstacles = toObstacles(await (await fetch(this.modelUrl)).json())
      } catch {
        this.obstacles = []
      }
      this.near = obstacleGrid(this.obstacles)
    }
    this.active = true
    this.held = false
    this.heading = heading
    this.eye = EYE_HEIGHT
    this.roll = 0
    this.halt()
    this.still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    this.pos = this.freeSpotNear(at)
    const m = this.map
    m.dragPan.disable()
    m.dragRotate.disable()
    m.scrollZoom.disable()
    m.doubleClickZoom.disable()
    m.touchZoomRotate.disable()
    m.keyboard.disable()
    m.setMaxZoom(24)
    // Looking above the horizon needs pitch > 90°, which needs an unclamped centre.
    m.setCenterClampedToGround(false)
    m.setMaxPitch(150)
    this.lookUp = LOOK_UP
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.clearKeys)
    const c = m.getCanvas()
    // With the map's own gestures off, MapLibre lets the browser pan and zoom
    // the page on touch, which cancels our drag: keep touches for the walk.
    this.touchAction = c.style.touchAction
    c.style.touchAction = 'none'
    c.addEventListener('pointerdown', this.onPointerDown)
    c.addEventListener('pointermove', this.onPointerMove)
    c.addEventListener('pointerup', this.onPointerUp)
    c.addEventListener('pointercancel', this.onPointerUp)
    this.place()
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  stop() {
    if (!this.active) return
    this.active = false
    this.held = false
    cancelAnimationFrame(this.raf)
    this.clearKeys()
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.clearKeys)
    const c = this.map.getCanvas()
    c.removeEventListener('pointerdown', this.onPointerDown)
    c.removeEventListener('pointermove', this.onPointerMove)
    c.removeEventListener('pointerup', this.onPointerUp)
    c.removeEventListener('pointercancel', this.onPointerUp)
    c.style.touchAction = this.touchAction
    this.drag = undefined
    const m = this.map
    m.dragPan.enable()
    m.dragRotate.enable()
    m.scrollZoom.enable()
    m.doubleClickZoom.enable()
    m.touchZoomRotate.enable()
    m.keyboard.enable()
    m.setCenterClampedToGround(true)
    m.setMaxPitch(85)
    m.setMaxZoom(21)
  }

  /** After a year change: step out of any building that now stands here. */
  ensureFree() {
    if (!this.active) return
    const free = this.freeSpotNear(this.pos)
    if (free !== this.pos) {
      this.pos = free
      this.place()
    }
  }

  /** Press or release a move (the on-screen buttons). */
  press(move: Move, down: boolean) {
    if (down) this.pads.add(move)
    else this.pads.delete(move)
  }

  /** Where the walker stands and looks: position, heading, degrees above the horizon, eye height, roll. */
  get view(): WalkView {
    return { pos: this.pos, heading: this.heading, lookUp: this.lookUp, height: this.eye, roll: this.roll }
  }

  /**
   * Stand anywhere and look any way, walls or not: a photographer may have
   * stood at a window. Height and roll go back to the walk's when walking resumes.
   */
  lookFrom(v: WalkView) {
    if (!this.active) return
    this.pos = v.pos
    this.heading = ((v.heading % 360) + 360) % 360
    this.lookUp = v.lookUp
    this.eye = v.height
    this.roll = v.roll
    this.bob = 0
    this.place()
  }

  /** Back to walking from wherever lookFrom left the camera: eye height, no roll, out of any wall. */
  resume() {
    if (!this.active) return
    this.held = false
    this.clearKeys()
    this.eye = EYE_HEIGHT
    this.roll = 0
    this.lookUp = Math.max(LOOK_RANGE[0], Math.min(LOOK_RANGE[1], this.lookUp))
    this.pos = this.freeSpotNear(this.pos)
    this.place()
  }

  /** True where nobody can stand: in a building of this year, or where the detailed layer says so. */
  private isBlocked = (p: [number, number]): boolean => {
    return blocked(p, this.year(), this.near(p), this.skipIds) || (this.extraBlock?.(p) ?? false)
  }

  /** True where the walker's body does not fit. */
  private noRoom = (p: [number, number]): boolean => bodyBlocked(p, BODY_RADIUS, this.isBlocked)

  private freeSpotNear(at: [number, number]): [number, number] {
    if (!this.noRoom(at)) return at
    for (let r = 0.5; r <= 80; r += r < 2 ? 0.5 : 2)
      for (let a = 0; a < 360; a += 30) {
        const p = offset(at, a, r)
        if (!this.noRoom(p)) return p
      }
    return at
  }

  private wants = (move: Move): boolean => {
    if (this.pads.has(move)) return true
    for (const code of this.keys) if (KEY_MOVES[code] === move) return true
    return false
  }

  /** Stand still: no speed left over from the last keys. */
  private halt() {
    this.ahead = this.aside = this.turning = 0
    this.bob = 0
  }

  private place() {
    const eye = this.eye + this.bob
    const ahead = offset(this.pos, this.heading, LOOK_AHEAD)
    const aimAltitude = eye + LOOK_AHEAD * Math.tan(rad(this.lookUp))
    const camera = this.map.calculateCameraOptionsFromTo(LngLat.convert(this.pos), eye, LngLat.convert(ahead), aimAltitude)
    this.map.jumpTo({ ...camera, roll: this.roll })
    this.onMove?.(this.pos, this.heading)
  }

  private tick = (now: number) => {
    if (!this.active) return
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    this.raf = requestAnimationFrame(this.tick)
    if (this.held) return this.halt()
    const want = intent(this.wants)
    const pace = want.run !== this.runLock ? RUN_SPEED : WALK_SPEED
    const ease = (speed: number, target: number) => approach(speed, target, Math.abs(target) > Math.abs(speed) ? SPEED_UP : SLOW_DOWN, dt)
    this.ahead = ease(this.ahead, want.forward * pace)
    this.aside = ease(this.aside, want.side * pace)
    this.turning = approach(this.turning, want.turn * TURN_SPEED, TURN_EASE, dt)
    // Close enough to rest: stop, so the map can go idle.
    if (!want.forward && !want.side && Math.hypot(this.ahead, this.aside) < 0.05) this.ahead = this.aside = 0
    if (!want.turn && Math.abs(this.turning) < 1) this.turning = 0
    let speed = Math.hypot(this.ahead, this.aside)
    const lifted = this.bob
    if (!speed && !this.turning && !lifted) return
    this.heading = (this.heading + this.turning * dt + 360) % 360
    if (speed) {
      const way = this.heading + (Math.atan2(this.aside, this.ahead) * 180) / Math.PI
      // A walker caught in a wall (no free spot was found) may still walk out of it:
      // with next to no width if only its edge is caught, through the wall if its centre is.
      const radius = !this.noRoom(this.pos) ? BODY_RADIUS : !this.isBlocked(this.pos) ? 0.05 : 0
      const next = radius ? walkTo(this.pos, way, speed * dt, radius, this.isBlocked) : offset(this.pos, way, speed * dt)
      if (next) this.pos = next
      else speed = this.ahead = this.aside = 0
    }
    // The eye rises and falls with the stride, faster and higher at a faster pace.
    this.stride = (this.stride + dt * 2 * Math.PI * (1.6 + (1.4 * speed) / RUN_SPEED)) % (2 * Math.PI)
    this.bob = this.still ? 0 : Math.sin(this.stride) * BOB_HEIGHT * Math.min(1, speed / WALK_SPEED)
    this.place()
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return // the browser's own shortcuts
    const t = e.target
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return
    if (!(e.code in KEY_MOVES)) return
    e.preventDefault()
    this.keys.add(e.code)
  }

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code)
  }

  private clearKeys = () => {
    this.keys.clear()
    this.pads.clear()
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.drag || this.held) return // a second finger: keep following the first
    this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId }
    try {
      this.map.getCanvas().setPointerCapture(e.pointerId)
    } catch {
      // Synthetic or already-released pointers cannot be captured.
    }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return
    // Drag the scene, as in street-level viewers: right turns left, down looks up.
    // Keys may turn the walker during the drag, so each move adds to where it faces now.
    this.heading = (this.heading - (e.clientX - this.drag.x) * 0.3 + 720) % 360
    const [lo, hi] = LOOK_RANGE
    this.lookUp = Math.max(lo, Math.min(hi, this.lookUp + (e.clientY - this.drag.y) * 0.25))
    this.drag.x = e.clientX
    this.drag.y = e.clientY
    this.place()
  }

  private onPointerUp = (e: PointerEvent) => {
    if (this.drag && e.pointerId === this.drag.id) this.drag = undefined
  }
}
