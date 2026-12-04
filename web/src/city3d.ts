/**
 * The detailed island (the Île de la Cité and the facing quays): procedural
 * buildings with storeys, windows, shopfronts, mansard and tile roofs,
 * chimneys, paved streets, and the Seine sunk between its quays with each
 * bridge as it stood that year (bridges.ts).
 *
 * A MapLibre custom layer drawn with three.js in the map's WebGL context,
 * sharing its depth buffer with the plain blocks of the rest of the model.
 * The year is a shader uniform: changing it costs nothing, buildings that do
 * not stand that year are dropped on the GPU.
 *
 * Data: the massing model (python -m rpr model3d), whose buildings in the
 * focus area carry `focus: true`, and the site file (python -m rpr site):
 * river, ground, quay edges, bridge decks and the spire of Notre-Dame.
 */

import * as THREE from 'three'
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl'
import {
  addQuay,
  addRailing,
  addSpire,
  addSurface,
  buildCity,
  insidePoly,
  MeshData,
  normalisePoly,
  ROOF_MATERIAL,
  STYLE,
  type BuildingSpec,
  type Poly,
  type Pt,
  type RoofShape,
  type TreeSpec, splitByFamily } from './citygen'
import * as S from './cityshaders'
import { addBridgeHistory, type BridgeProps } from './bridges'
import { packMesh } from './meshpack'
import { FIRST_FRAME_MARK, sceneBuffers, type SceneBuffers } from './measure'
import { signAtlas } from './signs'
import { emptyNameAtlas } from './shopnames'
import { loadDirectories } from './directories'
import { UNDATED_UNTIL, type ModelProps } from './model3d'
import type { AreaFiles } from './areas'
import { type Dressing, dressingFor, PhotoDressing } from './photoscene'
import { windowLook } from './periodlook'

interface Greenery {
  gardens: { features: { geometry: Geometry; properties: { name: string; from: number; until?: number; dated: boolean; note: string } }[] }
  trees: { fields: string[]; rows: number[][] }
}

/** Trees from the compact rows of the greenery file. */
export function treesOf(g: Greenery, project: (p: number[]) => Pt): TreeSpec[] {
  const f = g.trees.fields
  const col = (name: string) => f.indexOf(name)
  const [lon, lat, h, group, planted, girth] = ['lon', 'lat', 'height_m', 'group', 'planted', 'girth_cm'].map(col)
  return g.trees.rows.map((r) => {
    const [x, y] = project([r[lon], r[lat]])
    return { x, y, height: r[h], group: r[group], planted: r[planted], girth: r[girth] || 0 }
  })
}

/** Instanced geometry: one copy of `base` per tree, with the tree's attributes. */
function treeGeometry(base: THREE.BufferGeometry, trees: TreeSpec[]): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  g.index = base.index
  g.setAttribute('position', base.getAttribute('position'))
  if (base.getAttribute('normal')) g.setAttribute('normal', base.getAttribute('normal'))
  const a = new Float32Array(trees.length * 4)
  const b = new Float32Array(trees.length * 4)
  trees.forEach((t, i) => {
    a.set([t.x, t.y, t.height, t.group], i * 4)
    b.set([t.planted, seedOf(`${t.x.toFixed(2)}:${t.y.toFixed(2)}`), t.girth, 0], i * 4)
  })
  g.setAttribute('a_tree', new THREE.InstancedBufferAttribute(a, 4))
  g.setAttribute('a_tree2', new THREE.InstancedBufferAttribute(b, 4))
  g.instanceCount = trees.length
  return g
}

/**
 * Crown detail by distance from the camera (metres): icosahedra of detail 2
 * (180 faces) within the first radius, 1 (80) within the second, 0 (20)
 * beyond, where the haze has begun and a crown is a few pixels wide.
 */
export const TREE_LEVELS_M = [160, 450]
/** Grid cell for finding the buildings under a walker (metres). */
const CELL_M = 20

/** The trees are sorted again when the camera has moved this far. */
const TREE_RESORT_M = 30

/** Indices of the trees in each distance band from (x, y): one list per radius, and one for the rest. */
export function partitionTrees(trees: Pick<TreeSpec, 'x' | 'y'>[], x: number, y: number, radii: number[] = TREE_LEVELS_M): number[][] {
  const out = [...radii, Infinity].map(() => [] as number[])
  const r2 = radii.map((r) => r * r)
  trees.forEach((t, i) => {
    const d2 = (t.x - x) ** 2 + (t.y - y) ** 2
    let level = r2.findIndex((r) => d2 < r)
    if (level < 0) level = radii.length
    out[level].push(i)
  })
  return out
}

/**
 * A cheap level of detail for the crowns: every crown mesh holds every
 * tree's attributes and draws only the trees of its distance band, refilled
 * when the camera has moved TREE_RESORT_M.
 */
function treeLevels(trees: TreeSpec[], levels: THREE.InstancedBufferGeometry[]) {
  const src = ['a_tree', 'a_tree2'].map((k) => Float32Array.from((levels[0].getAttribute(k) as THREE.InstancedBufferAttribute).array as Float32Array))
  let last: [number, number] | undefined
  return (camera: THREE.Vector3) => {
    if (last && Math.hypot(camera.x - last[0], camera.y - last[1]) < TREE_RESORT_M) return
    last = [camera.x, camera.y]
    const bands = partitionTrees(trees, camera.x, camera.y)
    levels.forEach((g, level) => {
      const list = bands[level]
      ;['a_tree', 'a_tree2'].forEach((k, j) => {
        const attr = g.getAttribute(k) as THREE.InstancedBufferAttribute
        const out = attr.array as Float32Array
        list.forEach((i, n) => out.set(src[j].subarray(i * 4, i * 4 + 4), n * 4))
        attr.needsUpdate = true
      })
      g.instanceCount = list.length
    })
  }
}

export interface CityProps extends ModelProps {
  id: string
  from?: number
  until?: number
  roof?: 'flat' | 'mansard' | 'gable'
  roof_material?: 'tile' | 'zinc' | 'mineral' | 'planted'
  landmark?: boolean
  focus?: boolean
}

type Geometry = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] }
interface Feature<P> {
  geometry: Geometry | { type: 'Point'; coordinates: number[] } | { type: 'LineString'; coordinates: number[][] }
  properties: P
}

const OPEN = 1e4

/** A stable 0..1 number from a string. */
export function seedOf(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10007) / 10007
}

/** Years a building stands, as the shader reads them: [from, until, gapFrom, gapUntil]. */
export function lifeOf(p: Pick<CityProps, 'kind' | 'from' | 'until'>): [number, number, number, number] {
  if (p.kind === 'standing') return [-OPEN, OPEN, 0, 0]
  if (p.kind === 'reconstructed') return [p.from ?? -OPEN, p.until ?? UNDATED_UNTIL, 0, 0]
  return [p.from ?? 1851, OPEN, 0, 0]
}

export function styleOf(p: CityProps): number {
  if (p.landmark) return STYLE.monument
  if (p.kind === 'standing' || p.kind === 'reconstructed') return STYLE.old
  if (p.kind === 'later' && (p.from ?? 0) >= 1915) return STYLE.modern
  return STYLE.haussmann
}

export function roofOf(p: CityProps): { shape: RoofShape; material: number } {
  if (p.roof === 'flat') return { shape: 'flat', material: p.landmark ? ROOF_MATERIAL.stone : ROOF_MATERIAL.mineral }
  if (p.landmark) return { shape: 'gable', material: ROOF_MATERIAL.lead }
  const material = ROOF_MATERIAL[p.roof_material ?? 'zinc'] ?? ROOF_MATERIAL.zinc
  return { shape: p.roof === 'gable' ? 'gable' : 'mansard', material }
}

export function specOf(p: CityProps, polys: Poly[]): BuildingSpec {
  const roof = roofOf(p)
  return { polys, height: p.height, roof: roof.shape, roofMaterial: roof.material, style: styleOf(p), seed: seedOf(p.id ?? ''), life: lifeOf(p) }
}

/** A compass bearing as a unit vector in local metres (x east, y north). */
export function axisOf(bearing: number): Pt {
  const r = (bearing * Math.PI) / 180
  return [Math.sin(r), Math.cos(r)]
}

/**
 * Where a church's west front stands: the line across its westernmost
 * points, perpendicular to the axis (a compass bearing, west to east).
 */
export function westFront(polys: Poly[], bearing: number): { centre: Pt; axis: Pt; half: number } {
  const axis = axisOf(bearing)
  const across: Pt = [-axis[1], axis[0]]
  const pts = polys.flatMap((p) => p[0])
  const along = (p: Pt) => p[0] * axis[0] + p[1] * axis[1]
  const side = (p: Pt) => p[0] * across[0] + p[1] * across[1]
  const west = Math.min(...pts.map(along))
  const front = pts.filter((p) => along(p) < west + 3)
  const t0 = Math.min(...front.map(side))
  const t1 = Math.max(...front.map(side))
  const t = (t0 + t1) / 2
  return { centre: [axis[0] * west + across[0] * t, axis[1] * west + across[1] * t], axis, half: (t1 - t0) / 2 }
}

export function aliveIn(life: [number, number, number, number], year: number): boolean {
  return year >= life[0] && year < life[1] && !(year >= life[2] && year < life[3])
}

/** GPU geometry for a mesh, with shared vertices merged behind an index (see meshpack.ts). */
function geometry(m: MeshData): THREE.BufferGeometry {
  const p = packMesh(m)
  const g = new THREE.BufferGeometry()
  g.setIndex(new THREE.BufferAttribute(p.index, 1))
  g.setAttribute('position', new THREE.BufferAttribute(p.position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(p.normal, 3, true))
  g.setAttribute('a_a', new THREE.BufferAttribute(p.a, 4))
  g.setAttribute('a_b', new THREE.BufferAttribute(p.b, 4))
  g.setAttribute('a_life', new THREE.BufferAttribute(p.life, 4))
  if (p.c) g.setAttribute('a_c', new THREE.BufferAttribute(p.c, 4))
  g.computeBoundingSphere()
  return g
}

/** The sun from the south-west, about 40° up: light on the Seine-facing facades of the Cité. */
const SUN = new THREE.Vector3(-0.55, -0.6, 0.64).normalize()

/** The haze toward the horizon, and the paler one of the period look, toward its white sky (model3d.ts). */
const FOG = '#e6e1d6'
const PERIOD_FOG = '#ebe8e2'

/** Shader uniforms shared by every mesh of the city: pass this object to a ShaderMaterial as is. */
export interface CityUniforms {
  [name: string]: THREE.IUniform
  /** The year shown. Hide what does not stand: see `alive()` in cityshaders.ts. */
  u_year: { value: number }
  /** The camera, in local metres (for haze, reflections). */
  u_camera: { value: THREE.Vector3 }
  /** Unit vector toward the sun. */
  u_sun: { value: THREE.Vector3 }
  /** The detailed ground box (x0, y0, x1, y1), where everything fades out at the edge. */
  u_box: { value: THREE.Vector4 }
  u_fog: { value: THREE.Color }
  /** The period look (periodlook.ts): 0 off, 1 the scene worn and lit like the photographs of the time. */
  u_period: { value: number }
  /** Window glass: base colour and fresnel gain of its sky reflection, and fanlight glass (windowLook in periodlook.ts). */
  u_paneBase: { value: THREE.Vector3 }
  u_paneGain: { value: THREE.Vector3 }
  u_fanGlass: { value: number }
  u_fanBack: { value: THREE.Vector3 }
  /** The light window frames' colour (windowLook in periodlook.ts). */
  u_frameLight: { value: THREE.Vector3 }
  u_front: { value: THREE.Vector4 }
  u_frontHalf: { value: number }
  /** Lettering for shop signs and house numbers (signs.ts), drawn on a canvas at load. */
  u_signs: { value: THREE.Texture }
  /** The shopkeepers' names from the directories (shopnames.ts), set once they are loaded. */
  u_names: { value: THREE.Texture }
}

/** What every city module can read before and after the buildings are built. */
export interface PrepareContext {
  /** Local metres (x east, y north) for [lon, lat]. */
  project: (lonlat: number[]) => Pt
  /** URL prefix for data files: fetch(`${ctx.base}data/3d/…`). */
  base: string
  /** The data files of the area being drawn (areas.ts): fetch(`${ctx.base}${ctx.files.streets}`). */
  files: AreaFiles
  model: { features: Feature<CityProps>[]; metadata?: Record<string, unknown> }
  site: { features: Feature<Record<string, unknown>>[]; metadata?: Record<string, unknown> }
  /** The detailed buildings; index i is the owner id of their wall and roof triangles. */
  buildings: { specs: BuildingSpec[]; props: CityProps[] }
}

/** What a module gets once the core city is built. */
export interface CityContext extends PrepareContext {
  uniforms: CityUniforms
  water: Poly[]
  bridges: Poly[]
  /** Water surface height, metres relative to the street (about -6.6). */
  waterZ: number
  /** Add an object to the scene. Core render orders: water 0, ground 1, walls 2, roofs 3, trees 4. */
  add(object: THREE.Object3D): void
  /** Walking: return true where nobody can stand in `year` (local metres). */
  block(test: (p: Pt, year: number) => boolean): void
  /** Called before each frame; return true to ask for another frame (animation). Keep it cheap. */
  animate(step: (seconds: number) => boolean): void
  /** Ask the map for a new frame. */
  repaint(): void
}

/**
 * A layer of detail added to the city in its own file (registered in
 * citymodules.ts). `prepare` runs before the buildings are built and may
 * change their specs (style, roof, height, or empty `polys` to draw a
 * building itself); `build` runs after and adds meshes. A module that throws
 * is skipped with a warning: the rest of the city still shows.
 */
export interface CityModule {
  name: string
  prepare?(ctx: PrepareContext): void | Promise<void>
  build?(ctx: CityContext): void | Promise<void>
}

export class City3D implements CustomLayerInterface {
  readonly id = 'city-3d'
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const

  private map?: MapLibreMap
  private renderer?: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.Camera()
  private origin: MercatorCoordinate
  private meter: number
  private matrix = new THREE.Matrix4()
  private inverse = new THREE.Matrix4()
  private visible = true
  private specs: BuildingSpec[] = []
  private props: CityProps[] = []
  private pickables: { mesh: THREE.Mesh; owner: Int32Array }[] = []
  private water: Poly[] = []
  private bridges: Poly[] = []
  private uniforms: CityUniforms = {
    u_year: { value: 1836 },
    u_camera: { value: new THREE.Vector3() },
    u_sun: { value: SUN },
    u_box: { value: new THREE.Vector4(-1e5, -1e5, 1e5, 1e5) },
    u_fog: { value: new THREE.Color(FOG) },
    u_period: { value: 0 },
    u_paneBase: { value: new THREE.Vector3(...windowLook(1836, 0).paneBase) },
    u_paneGain: { value: new THREE.Vector3(...windowLook(1836, 0).paneGain) },
    u_fanGlass: { value: windowLook(1836, 0).fan },
    u_fanBack: { value: new THREE.Vector3(...windowLook(1836, 0).fanBack) },
    u_frameLight: { value: new THREE.Vector3(...windowLook(1836, 0).frame) },
    u_front: { value: new THREE.Vector4() },
    u_frontHalf: { value: 0 },
    u_signs: { value: signAtlas() },
    u_names: { value: emptyNameAtlas() }
  }
  /** Number of detailed buildings and trees, for the legend and tests. */
  count = 0
  trees = 0
  /** Frames of the detailed city drawn without error so far, for the smoke test (tools/smoke). */
  frames = 0
  private extras: THREE.Mesh[] = []
  /** The ground before 1900 and from 1900, one of them shown (showGround). */
  private grounds?: [THREE.Mesh, THREE.Mesh]
  private treeLod?: (camera: THREE.Vector3) => void
  private blockers: ((p: Pt, year: number) => boolean)[] = []
  private buildingCells?: Map<string, number[]>
  private steps: ((seconds: number) => boolean)[] = []
  /** Seconds the animations see. Unset, the real clock; the shots tool freezes it so two builds draw the same picture. */
  clock?: () => number
  /** Modules that failed to load, by name (shown in the console only). */
  failed: string[] = []
  /** Photographs that dress the model in their years (photoscene.ts); the dresser is made on first use. */
  private dressings: Dressing[] = []
  private dresser?: PhotoDressing
  private dressWanted?: string
  private dressBroken = false

  constructor(center: [number, number]) {
    this.origin = MercatorCoordinate.fromLngLat(center, 0)
    this.meter = this.origin.meterInMercatorCoordinateUnits()
  }

  /** Local metres (x east, y north) for a longitude/latitude. */
  project = ([lon, lat]: number[]): Pt => {
    const m = MercatorCoordinate.fromLngLat([lon, lat], 0)
    return [(m.x - this.origin.x) / this.meter, -(m.y - this.origin.y) / this.meter]
  }

  private polys(g: Geometry): Poly[] {
    const list = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
    return list.map((rings) => normalisePoly(rings.map((r) => r.map(this.project)))).filter((p): p is Poly => p !== null)
  }

  /** Build every mesh from the model and site files, then let each module add its own. */
  async load(files: AreaFiles, modules: CityModule[] = [], base = '') {
    // The directories letter the shopfronts (shopnames.ts): fetch them with the model, not after it.
    if (files.directories) void loadDirectories(base + files.directories)
    const [model, site, greenery] = await Promise.all([
      fetch(base + files.model).then((r) => r.json()),
      fetch(base + files.site).then((r) => r.json()),
      fetch(base + files.greenery)
        .then((r) => (r.ok ? (r.json() as Promise<Greenery>) : undefined))
        .catch(() => undefined)
    ])
    const features = (model.features as Feature<CityProps>[]).filter((f) => f.properties.focus)
    const cathedral = (site.features as Feature<{ kind: string; ids?: string[]; axis_bearing?: number }>[]).find((f) => f.properties.kind === 'cathedral')?.properties
    const cathedralIds = new Set(cathedral?.ids ?? [])
    const cathedralPolys: Poly[] = []
    for (const f of features) {
      const polys = this.polys(f.geometry as Geometry)
      if (!polys.length) continue
      const spec = specOf(f.properties, polys)
      if (cathedralIds.has(f.properties.id)) {
        spec.style = STYLE.cathedral
        // The church's axis lets its roof follow the Latin cross of its outline.
        if (cathedral?.axis_bearing !== undefined) spec.axis = axisOf(cathedral.axis_bearing)
        cathedralPolys.push(...polys)
      }
      this.specs.push(spec)
      this.props.push(f.properties)
    }
    const prepare: PrepareContext = { project: this.project, base, files, model, site, buildings: { specs: this.specs, props: this.props } }
    for (const mod of modules) {
      try {
        await mod.prepare?.(prepare)
      } catch (err) {
        this.failed.push(mod.name)
        console.warn(`City module ${mod.name} failed to prepare:`, err)
      }
    }
    if (cathedral?.axis_bearing !== undefined && cathedralPolys.length) {
      const front = westFront(cathedralPolys, cathedral.axis_bearing)
      this.uniforms.u_front.value.set(front.centre[0], front.centre[1], front.axis[0], front.axis[1])
      this.uniforms.u_frontHalf.value = front.half
    }
    this.count = this.specs.length
    const { walls, facades, party, waiting, roofs, details } = buildCity(this.specs)

    const meta = site.metadata ?? {}
    const waterZ = (meta.water_level_m ?? 27) - (meta.street_level_m ?? 34) + 0.4
    if (meta.ground_box) {
      const [x0, y0] = this.project([meta.ground_box[0], meta.ground_box[1]])
      const [x1, y1] = this.project([meta.ground_box[2], meta.ground_box[3]])
      this.uniforms.u_box.value.set(x0, y0, x1, y1)
    }
    const ground = new MeshData()
    const water = new MeshData()
    const siteFeatures = site.features as Feature<{ kind: string; [k: string]: unknown }>[]
    // Quay walls stop under the decks of bridges still standing; a deck of the past leaves no gap.
    const standing: Poly[] = []
    for (const f of siteFeatures) {
      if (f.properties.kind !== 'bridge') continue
      const polys = this.polys(f.geometry as Geometry)
      this.bridges.push(...polys)
      const history = (f.properties as unknown as BridgeProps).history
      if (!history?.length || history[history.length - 1].until == null) standing.push(...polys)
    }
    const underDeck = (p: Pt) => standing.some((b) => insidePoly(p, b))
    for (const f of siteFeatures) {
      const k = f.properties.kind
      if (k === 'ground') for (const poly of this.polys(f.geometry as Geometry)) addSurface(ground, poly, 0)
      else if (k === 'water') {
        const polys = this.polys(f.geometry as Geometry)
        this.water.push(...polys)
        for (const poly of polys) addSurface(water, poly, waterZ)
      } else if (k === 'quay' && f.geometry.type === 'LineString') {
        addQuay(walls, f.geometry.coordinates.map(this.project), waterZ - 0.3, 0.9, -1.2, underDeck)
      } else if (k === 'spire' && f.geometry.type === 'Point') {
        const p = f.properties as unknown as { base_m: number; height_m: number; from: number; gap?: [number, number] }
        const life: [number, number, number, number] = [p.from, OPEN, p.gap?.[0] ?? 0, p.gap?.[1] ?? 0]
        addSpire(roofs, -1, this.project(f.geometry.coordinates), 3.0, p.base_m, p.base_m + 9, p.height_m, life)
      }
    }
    // Bridges through time: each structure of each crossing in the years it stood (bridges.ts).
    for (const f of siteFeatures) {
      if (f.properties.kind !== 'bridge') continue
      const history = (f.properties as unknown as BridgeProps).history
      for (const deck of this.polys(f.geometry as Geometry)) addBridgeHistory(walls, deck, waterZ - 0.3, history)
    }

    // Gardens: lawns inside cast-iron railings, from the year they opened.
    const lawns = new MeshData()
    let trees: TreeSpec[] = []
    if (greenery) {
      for (const f of greenery.gardens.features) {
        const life = [f.properties.from, f.properties.until ?? OPEN, 0, 0]
        for (const poly of this.polys(f.geometry)) {
          addSurface(lawns, poly, 0.05, 0, life)
          addRailing(walls, poly, 1.0, life)
        }
      }
      trees = treesOf(greenery, this.project)
      this.trees = trees.length
    }
    const material = (name: string, vertexShader: string, fragmentShader: string, order: number, families: string[] = []) => {
      const m = new THREE.ShaderMaterial({ name, vertexShader, fragmentShader: S.shaderVariant(fragmentShader, families), uniforms: this.uniforms, side: THREE.DoubleSide, transparent: true })
      return { m, order }
    }
    // Walls by family, each with a shader holding only its own facades.
    const [plainWalls, bridgeWalls, institutionWalls, landmarkWalls] = splitByFamily(walls)
    const meshes: [MeshData, ReturnType<typeof material>, boolean][] = [
      [water, material('water', S.groundVertex, S.waterFragment, 0), true],
      [ground, material('ground', S.groundVertex, S.groundBefore1900Fragment, 1), true],
      [lawns, material('lawns', S.gardenVertex, S.gardenFragment, 1), false],
      [plainWalls, material('walls', S.wallVertex, S.wallFragment, 2), true],
      [bridgeWalls, material('walls-bridges', S.wallVertex, S.wallFragment, 2, ['WALL_BRIDGES']), true],
      [institutionWalls, material('walls-institutions', S.wallVertex, S.wallFragment, 2, ['WALL_INSTITUTIONS']), true],
      [landmarkWalls, material('walls-landmarks', S.wallVertex, S.wallFragment, 2, ['WALL_LANDMARKS']), true],
      [facades, material('facades', S.wallVertex, S.facadeFragment, 2), true],
      [party, material('party', S.wallVertex, S.partyFragment, 2), true],
      [waiting, material('party-waiting', S.wallVertex, S.partyFragment, 2, ['WALL_WAITING']), true],
      [details, material('details', S.wallVertex, S.detailFragment, 2), true],
      [roofs, material('roofs', S.roofVertex, S.roofFragment, 3), true]
    ]
    this.plainWalls = meshes[3][1].m
    for (const [data, { m, order }, pickable] of meshes) {
      if (!data.triangles) continue
      const mesh = new THREE.Mesh(geometry(data), m)
      mesh.renderOrder = order
      mesh.frustumCulled = false
      this.scene.add(mesh)
      if (pickable) this.pickables.push({ mesh, owner: Int32Array.from(data.owner) })
      else this.extras.push(mesh)
    }
    // The ground from 1900: the same mesh with the later, smaller program, drawn
    // instead of the old one in those years (setYear). Both compile up front.
    const oldGround = this.pickables.find((p) => p.mesh.material === meshes[1][1].m)?.mesh
    if (oldGround) {
      const later = new THREE.Mesh(oldGround.geometry, material('ground', S.groundVertex, S.groundFrom1900Fragment, 1).m)
      later.renderOrder = 1
      later.frustumCulled = false
      this.scene.add(later)
      this.extras.push(later)
      this.grounds = [oldGround, later]
      this.showGround()
    }
    if (trees.length) {
      // Trees: instanced meshes (crowns, trunks, ground shadows), one draw call each. Crowns
      // come in three levels of detail by distance (TREE_LEVELS_M).
      const crownShapes = [2, 1, 0].map((detail) => new THREE.IcosahedronGeometry(1, detail))
      const parts: [THREE.BufferGeometry, string, string, number, boolean][] = [
        ...crownShapes.map((g): [THREE.BufferGeometry, string, string, number, boolean] => [g, S.crownVertex, S.crownFragment, 4, false]),
        [new THREE.CylinderGeometry(1, 1, 1, 7, 1, true), S.trunkVertex, S.trunkFragment, 4, false],
        [new THREE.PlaneGeometry(1, 1), S.treeShadowVertex, S.treeShadowFragment, 1.5, true]
      ]
      const crowns: THREE.InstancedBufferGeometry[] = []
      for (const [base, vs, fs, order, shadow] of parts) {
        const m = new THREE.ShaderMaterial({
          vertexShader: vs,
          fragmentShader: fs,
          uniforms: this.uniforms,
          side: THREE.DoubleSide,
          transparent: shadow,
          depthWrite: !shadow
        })
        const g = treeGeometry(base, trees)
        if (crownShapes.includes(base as THREE.IcosahedronGeometry)) crowns.push(g)
        const mesh = new THREE.Mesh(g, m)
        mesh.renderOrder = order
        mesh.frustumCulled = false
        this.scene.add(mesh)
        this.extras.push(mesh)
      }
      this.treeLod = treeLevels(trees, crowns)
    }
    const ctx: CityContext = {
      ...prepare,
      uniforms: this.uniforms,
      water: this.water,
      bridges: this.bridges,
      waterZ,
      add: (object) => {
        this.scene.add(object)
        if (object instanceof THREE.Mesh) this.extras.push(object)
      },
      block: (test) => this.blockers.push(test),
      animate: (step) => this.steps.push(step),
      repaint: () => this.map?.triggerRepaint()
    }
    await Promise.all(
      modules
        .filter((mod) => !this.failed.includes(mod.name))
        .map(async (mod) => {
          try {
            await mod.build?.(ctx)
          } catch (err) {
            this.failed.push(mod.name)
            console.warn(`City module ${mod.name} failed to build:`, err)
          }
        })
    )
    this.updateDressing()
    this.map?.triggerRepaint()
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true })
    this.renderer.autoClear = false
    // A shader this device's driver will not compile leaves the city blank:
    // report it, so the app can show the plain blocks and say why.
    this.renderer.debug.onShaderError = (g, program, vs, fs) => {
      const log = [g.getShaderInfoLog(vs), g.getShaderInfoLog(fs), g.getProgramInfoLog(program)].filter((s) => s && s.trim()).join(' ')
      const source = g.getShaderSource(fs) ?? ''
      const name = /#define SHADER_NAME (.*)/.exec(source)?.[1]?.trim() || 'unnamed'
      // The dressed model falls back to the model's own colours.
      if (name.startsWith('dress-')) {
        console.warn(`The "${name}" shader did not compile on this device: showing the model's own colours.`, log)
        this.dressBroken = true
        return
      }
      // A family of walls with special facades falls back to the ordinary wall shader.
      if (this.plainWalls && (name.startsWith('walls-') || name === 'landmarks-2')) {
        console.warn(`The "${name}" shader did not compile on this device: drawing those walls plain.`, log)
        this.fallbacks.add(name)
        return
      }
      this.fail(`the "${name}" shader (${Math.round(source.length / 1000)} kB) did not compile on this device (${log.trim().slice(0, 300) || 'no log'})`)
    }
    this.ready = this.precompile()
  }

  /**
   * Resolves once the city's shaders are compiled. Until then the city is not
   * drawn and the map shows the plain blocks.
   */
  ready: Promise<void> = Promise.resolve()
  private compiling = false

  /**
   * Compile every shader of the city before its first frame, without blocking
   * the page. Drawn straight away, the first frame would compile them all in one
   * call: 12.7 s with Direct3D's FXC on Windows, with the page frozen. Browsers
   * with KHR_parallel_shader_compile compile them on other threads instead.
   */
  private async precompile() {
    if (!this.renderer || !this.pickables.length) return
    this.compiling = true
    try {
      await this.renderer.compileAsync(this.scene, this.camera)
    } catch (err) {
      console.warn('Shaders not compiled ahead of the first frame:', err)
    } finally {
      this.compiling = false
      this.map?.triggerRepaint()
    }
  }

  /** The ordinary wall material, for walls whose own shader does not compile. */
  private plainWalls?: THREE.Material
  private fallbacks = new Set<string>()

  /** Called once if the city cannot be drawn on this device. */
  onFail?: (reason: string) => void
  private broken = false

  private fail(reason: string) {
    if (this.broken) return
    this.broken = true
    this.visible = false
    console.error('Detailed 3D area cannot be drawn:', reason)
    this.onFail?.(reason)
    this.map?.triggerRepaint()
  }

  onRemove() {
    for (const mesh of [...this.pickables.map((p) => p.mesh), ...this.extras]) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    this.uniforms.u_signs.value.dispose()
    this.uniforms.u_names.value.dispose()
    this.dresser?.dispose()
  }

  setYear(year: number) {
    this.uniforms.u_year.value = year
    this.showWindows()
    this.showGround()
    if (this.dresser) this.dresser.needsDepth = true // what hides what changes with the year
    this.updateDressing()
    this.map?.triggerRepaint()
  }

  private showWindows() {
    const w = windowLook(this.uniforms.u_year.value, this.uniforms.u_period.value)
    this.uniforms.u_paneBase.value.set(...w.paneBase)
    this.uniforms.u_paneGain.value.set(...w.paneGain)
    this.uniforms.u_fanGlass.value = w.fan
    this.uniforms.u_fanBack.value.set(...w.fanBack)
    this.uniforms.u_frameLight.value.set(...w.frame)
  }

  private showGround() {
    if (!this.grounds) return
    const old = this.uniforms.u_year.value < S.GROUND_FROM_YEAR
    this.grounds[0].visible = old
    this.grounds[1].visible = !old
  }

  /** The period look (periodlook.ts): 0 off, 1 the scene dressed like the photographs of the time. */
  setPeriod(v: number) {
    if (v === this.uniforms.u_period.value) return
    this.uniforms.u_period.value = v
    this.uniforms.u_fog.value.set(FOG).lerp(new THREE.Color(PERIOD_FOG), v)
    this.showWindows()
    this.map?.triggerRepaint()
  }

  /** The photographs that dress the model, each in its own years (main.ts reads them from data/3d/scenes/index.json). */
  setDressings(list: Dressing[]) {
    this.dressings = list
    this.dressWanted = undefined
    this.updateDressing()
  }

  /** Called when the dressing for the year changes, once its pictures are on the model (or it is taken off). */
  onDress?: (d: Dressing | undefined) => void

  /** Dress the model from the photograph of this year, or take the dressing off. */
  private updateDressing() {
    if (!this.pickables.length) return // not built yet: load() calls again
    const d = this.dressBroken ? undefined : dressingFor(this.dressings, this.uniforms.u_year.value)
    if (d?.id === this.dressWanted && (d || !this.dresser?.dressing)) return
    this.dressWanted = d?.id
    if (!d && !this.dresser) return
    this.dresser ??= new PhotoDressing(this.uniforms, this.project)
    this.scene.updateMatrixWorld(true)
    this.dresser
      .set(d, [...this.pickables.map((q) => q.mesh), ...this.extras], this.renderer)
      .then(() => {
        if (this.dressWanted !== d?.id) return
        this.onDress?.(this.dresser?.dressing)
        this.map?.triggerRepaint()
      })
      .catch((err) => {
        console.warn('Photo dressing unavailable:', err)
        this.dresser?.clear()
        this.onDress?.(undefined)
      })
  }

  /** The photograph dressing the model, if any, and how many meshes wear it. */
  get dressed(): { id: string; meshes: number } | undefined {
    const d = this.dresser
    return d?.dressing ? { id: d.dressing.id, meshes: d.meshCount } : undefined
  }

  /** Draw the photo's depth map into its own target, then put back the map's framebuffer. */
  private depthPass(renderer: THREE.WebGLRenderer, dresser: PhotoDressing) {
    const gl = renderer.getContext()
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array
    dresser.depthPass(renderer)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.viewport(vp[0], vp[1], vp[2], vp[3])
    renderer.resetState()
  }

  setVisible(v: boolean) {
    this.visible = v && !this.broken
    this.map?.triggerRepaint()
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.visible || !this.renderer || !this.pickables.length || this.compiling) return
    const m = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix as unknown as number[])
    const l = new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, this.origin.z).scale(new THREE.Vector3(this.meter, -this.meter, this.meter))
    this.matrix.copy(m.multiply(l))
    this.camera.projectionMatrix.copy(this.matrix)
    this.inverse.copy(this.matrix).invert()
    // The camera sits where clip space has x = y = w = 0.
    const c = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(this.inverse)
    if (Math.abs(c.w) > 1e-12) this.uniforms.u_camera.value.set(c.x / c.w, c.y / c.w, c.z / c.w)
    try {
      this.treeLod?.(this.uniforms.u_camera.value)
      this.renderer.resetState()
      const dresser = this.dresser
      if (dresser?.dressing && dresser.needsDepth) this.depthPass(this.renderer, dresser)
      this.renderer.render(this.scene, this.camera)
      if (this.dressBroken && dresser?.dressing) {
        dresser.clear()
        this.onDress?.(undefined)
        this.map?.triggerRepaint()
      }
      if (!this.drawn) {
        this.drawn = true
        performance.mark(FIRST_FRAME_MARK)
      }
      if (this.fallbacks.size) {
        const plain = this.plainWalls!
        this.scene.traverse((o) => {
          const mesh = o as THREE.Mesh
          if (mesh.isMesh && this.fallbacks.has((mesh.material as THREE.Material).name)) mesh.material = plain
        })
        this.fallbacks.clear()
        this.map?.triggerRepaint()
      }
    } catch (err) {
      this.fail(`drawing failed (${err instanceof Error ? err.message : String(err)})`)
      return
    }
    if (this.broken) return
    this.frames++
    if (this.steps.length) {
      const t = this.clock ? this.clock() : performance.now() / 1000
      let more = false
      for (const step of this.steps) more = step(t) || more
      if (more) this.map?.triggerRepaint()
    }
  }

  private drawn = false

  /** Detailed buildings standing in `year`, as drawn. */
  standing(year: number): number {
    return this.specs.filter((s) => aliveIn(s.life, year)).length
  }

  /** What the layer holds on the GPU, and what its last frame drew (measure.ts). */
  stats(): SceneBuffers & { textures: number; triangles: number; calls: number } {
    const info = this.renderer?.info
    return { ...sceneBuffers(this.scene), textures: info?.memory.textures ?? 0, triangles: info?.render.triangles ?? 0, calls: info?.render.calls ?? 0 }
  }

  /** The building under a screen point, if a detailed one is visible there. */
  pick(point: { x: number; y: number }): CityProps | undefined {
    if (!this.map || !this.visible) return undefined
    const canvas = this.map.getCanvas()
    const x = (point.x / canvas.clientWidth) * 2 - 1
    const y = 1 - (point.y / canvas.clientHeight) * 2
    const near = new THREE.Vector4(x, y, -1, 1).applyMatrix4(this.inverse)
    const far = new THREE.Vector4(x, y, 1, 1).applyMatrix4(this.inverse)
    const o = new THREE.Vector3(near.x / near.w, near.y / near.w, near.z / near.w)
    const f = new THREE.Vector3(far.x / far.w, far.y / far.w, far.z / far.w)
    const ray = new THREE.Raycaster(o, f.sub(o).normalize())
    const year = this.uniforms.u_year.value
    const hits = ray.intersectObjects(
      this.pickables.map((p) => p.mesh),
      false
    )
    for (const h of hits) {
      const owners = this.pickables.find((p) => p.mesh === h.object)?.owner
      const owner = owners && h.faceIndex !== undefined && h.faceIndex !== null ? owners[h.faceIndex] : -1
      if (owner < 0) {
        // Ground, water, bridges and the spire: stop if they stand this year.
        const life = (h.object as THREE.Mesh).geometry.getAttribute('a_life')
        const v = h.face ? h.face.a : 0
        if (aliveIn([life.getX(v), life.getY(v), life.getZ(v), life.getW(v)], year)) return undefined
        continue
      }
      if (aliveIn(this.specs[owner].life, year)) return this.props[owner]
    }
    return undefined
  }

  /** True if a point (longitude, latitude) is on the river and not on a bridge. */
  inWater(lonlat: [number, number]): boolean {
    const p = this.project(lonlat)
    return this.water.some((w) => insidePoly(p, w)) && !this.bridges.some((b) => insidePoly(p, b))
  }

  /** True where nobody can stand in `year`: the river, a building, or anything a module blocks. */
  isBlocked(lonlat: [number, number], year: number): boolean {
    if (this.inWater(lonlat)) return true
    const p = this.project(lonlat)
    return this.buildingAt(p, year) || this.blockers.some((test) => test(p, year))
  }

  /**
   * Ids of the model buildings this layer draws. Walking takes their dates
   * from here (as modules changed them), not from the model file.
   */
  get buildingIds(): Set<string> {
    return new Set(this.props.map((p) => p.id))
  }

  /** True if a building standing in `year`, as drawn, covers the point (local metres). */
  buildingAt(p: Pt, year: number): boolean {
    if (!this.buildingCells) {
      const cells = new Map<string, number[]>()
      this.buildingCells = cells
      this.specs.forEach((s, i) => {
        for (const poly of s.polys) {
          let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
          for (const [x, y] of poly[0]) {
            x0 = Math.min(x0, x)
            y0 = Math.min(y0, y)
            x1 = Math.max(x1, x)
            y1 = Math.max(y1, y)
          }
          for (let cx = Math.floor(x0 / CELL_M); cx <= Math.floor(x1 / CELL_M); cx++)
            for (let cy = Math.floor(y0 / CELL_M); cy <= Math.floor(y1 / CELL_M); cy++) {
              const key = `${cx},${cy}`
              const list = cells.get(key) ?? []
              if (list[list.length - 1] !== i) list.push(i)
              cells.set(key, list)
            }
        }
      })
    }
    const list = this.buildingCells.get(`${Math.floor(p[0] / CELL_M)},${Math.floor(p[1] / CELL_M)}`)
    return !!list?.some((i) => aliveIn(this.specs[i].life, year) && this.specs[i].polys.some((poly) => insidePoly(p, poly)))
  }
}
