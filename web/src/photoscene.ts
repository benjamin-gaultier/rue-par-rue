/**
 * Photo scenes: the 3D model dressed from a posed photograph.
 *
 * In the years around a photograph whose camera is known (`dress.years` in
 * data/3d/scenes/index.json, made by `python -m rpr scenes`), the model
 * takes its colours from that one photograph, and you can walk anywhere in
 * it. What the camera saw takes the photograph itself; the cathedral's far
 * side takes the photograph of its near side, mirrored; the ground, roofs,
 * landmarks and bridges take patches cut from the photograph and relit by
 * its sun (dressshaders.ts). Houses keep the model's windows, shopfronts and
 * lettering, in the photograph's colours (dresslib.ts `dressHouse`). No
 * picture is laid over the view, and no generative model is used.
 *
 * Whether the camera saw a surface comes from a depth map drawn from the
 * photo's camera, of what stands that year. The dressing swaps the materials
 * of the model's own meshes (no extra draw calls) and puts them back outside
 * the photograph's years. The new shaders are compiled in the background
 * first (`compileAsync`), so the view does not freeze when a dressed year is
 * first shown.
 *
 * The pictures are same-origin copies in data/3d/scenes/: a WebGL texture
 * needs CORS, which the archives do not send.
 */

import * as THREE from 'three'
import type { Camera } from './photos'
import { DRESS_FAMILIES, type DressFamily, dressFragment, dressVertex, FAR, NEAR, SWATCH_NAMES } from './dressshaders'
import * as S from './cityshaders'

export { FAR, NEAR }

const rad = (d: number) => (d * Math.PI) / 180

/**
 * The photo camera's view and projection, in the city's local metres (x east,
 * y north, z up; `eye` is the camera there). Clip space covers the picture:
 * x and y from -1 to 1 across its width and height. The point straight ahead
 * sits below the middle by the rising front (`shift`), as in standin.ts.
 * `roll` turns the camera clockwise about its axis, as MapLibre's roll does.
 */
export function photoMatrices(c: Pick<Camera, 'bearing' | 'pitch' | 'roll' | 'hfov' | 'shift'>, eye: THREE.Vector3, aspect: number) {
  const b = rad(c.bearing)
  const p = rad(c.pitch)
  const r = rad(c.roll)
  const f0 = new THREE.Vector3(Math.sin(b), Math.cos(b), 0)
  const r0 = new THREE.Vector3(Math.cos(b), -Math.sin(b), 0)
  const u0 = new THREE.Vector3(0, 0, 1)
  const fwd = f0.clone().multiplyScalar(Math.cos(p)).addScaledVector(u0, Math.sin(p))
  const up1 = u0.clone().multiplyScalar(Math.cos(p)).addScaledVector(f0, -Math.sin(p))
  const right = r0.clone().multiplyScalar(Math.cos(r)).addScaledVector(up1, -Math.sin(r))
  const up = up1.clone().multiplyScalar(Math.cos(r)).addScaledVector(r0, Math.sin(r))
  // The camera's own frame (x right, y up, looking down -z), placed at the eye.
  const world = new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate()).setPosition(eye)
  const view = world.clone().invert()
  const fx = 0.5 / Math.tan(rad(c.hfov) / 2)
  const fy = fx * aspect
  const proj = new THREE.Matrix4().set(
    2 * fx, 0, 0, 0,
    0, 2 * fy, 2 * c.shift, 0,
    0, 0, -(FAR + NEAR) / (FAR - NEAR), (-2 * FAR * NEAR) / (FAR - NEAR),
    0, 0, -1, 0
  )
  return { world, view, proj, viewProj: proj.clone().multiply(view) }
}

/**
 * Distance seen from the photo's camera, of what stands that year. It is
 * packed into the three bytes of an ordinary colour target (a share of FAR,
 * to about a millimetre): depth textures read back as zero on some devices.
 */
export const depthVertex = /* glsl */ `
uniform float u_year;
attribute vec4 a_life;
varying float v_dist;
void main() {
  bool alive = u_year >= a_life.x && u_year < a_life.y && !(u_year >= a_life.z && u_year < a_life.w);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  v_dist = -mv.z;
  gl_Position = alive ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
}
`
export const depthFragment = /* glsl */ `
varying float v_dist;
void main() {
  float d = clamp(v_dist / ${FAR.toFixed(1)}, 0.0, 1.0) * 0.99999;
  vec3 e = fract(d * vec3(1.0, 255.0, 65025.0));
  e -= e.yzz * vec3(1.0 / 255.0, 1.0 / 255.0, 0.0);
  gl_FragColor = vec4(e, 1.0);
}
`

/** True for meshes that hide one another from the photo's camera: plain (not instanced) model geometry with years and normals. */
export function paintable(mesh: THREE.Mesh): boolean {
  const g = mesh.geometry
  const m = mesh.material as THREE.Material
  if (Array.isArray(mesh.material) || g instanceof THREE.InstancedBufferGeometry) return false
  if (!g.getAttribute('a_life') || !g.getAttribute('normal')) return false
  return m.name !== 'water' && m.depthWrite !== false
}

/**
 * Which dressing shader a mesh of the model takes, by its material's name
 * (city3d.ts, landmarks.ts). 'house': the mesh's own shader, in its dressed
 * variant (`#define DRESSED`, cityshaders.ts `dressed`).
 */
const FAMILY_OF: Record<string, DressFamily | 'house'> = {
  ground: 'ground',
  lawns: 'lawn',
  walls: 'house',
  facades: 'house',
  party: 'house',
  'party-waiting': 'house',
  details: 'house',
  'walls-institutions': 'house',
  'walls-landmarks': 'stone',
  'landmarks-2': 'stone',
  'walls-bridges': 'bridge',
  roofs: 'roof',
  'landmarks-3': 'roof'
}

/**
 * The dressing family of a mesh, or undefined to leave it as it is (water,
 * trees, vehicles, street furniture, statues). The pavements (streets.ts)
 * have no name: an unnamed mesh drawn with the ground takes the ground's.
 */
export function dressFamily(mesh: THREE.Mesh): DressFamily | 'house' | undefined {
  if (!paintable(mesh)) return undefined
  const name = (mesh.material as THREE.Material).name
  if (name) return FAMILY_OF[name]
  return mesh.renderOrder < 2 ? 'ground' : undefined
}

/** One patch of a photograph (scenes.py `dress`). */
export interface Swatch {
  image: string
  tile_w: number
  tile_h: number
  z0: number
  once_up: boolean
  shade: number
}

/** How a photograph dresses the model: index.json `dress` (pipeline/rpr/sources/scenes.py). */
export interface DressData {
  years: [number, number]
  /** Unit vector toward the photo's sun, x east, y north, z up. */
  sun: [number, number, number]
  haze: [number, number, number] | null
  lawn: [number, number, number] | null
  mirror?: { through: [number, number]; bearing: number; along: [number, number]; across: [number, number] }
  swatches: Partial<Record<(typeof SWATCH_NAMES)[number], Swatch>>
}

/** A photograph that dresses the model, with its pictures' URLs. */
export interface Dressing {
  id: string
  camera: Camera
  image: string
  mask: string
  /** URL prefix of its patches. */
  base: string
  /** Width / height of the picture. */
  aspect: number
  dress: DressData
}

/** The dressing for a year: the photograph whose years hold it (the nearest in time if two do). */
export function dressingFor(list: Dressing[], year: number): Dressing | undefined {
  let best: Dressing | undefined
  let bestD = Infinity
  for (const d of list) {
    const [a, b] = d.dress.years
    if (year < a || year > b) continue
    const dist = Math.abs(year - (a + b) / 2)
    if (dist < bestD) [best, bestD] = [d, dist]
  }
  return best
}

/** True when a dressing has every patch its shaders read. */
export function complete(d: DressData): boolean {
  return SWATCH_NAMES.every((n) => d.swatches[n])
}

/**
 * How a patch is laid upward: 0 tiles; 1 read once from the street up, then
 * its upper storeys repeat (a facade); 2 read once from its own height, its
 * ends stretched (the belfry, cut from one tower).
 */
export function swatchMode(s: Swatch): number {
  return !s.once_up ? 0 : s.z0 > 0 ? 2 : 1
}

/**
 * Dresses the model from one photograph at a time. Owned by City3D: it calls
 * `depthPass` before a frame when `needsDepth`.
 */
export class PhotoDressing {
  private depthScene = new THREE.Scene()
  private cam = new THREE.Camera()
  private target?: THREE.WebGLRenderTarget
  private textures: THREE.Texture[] = []
  private materials = new Map<string, THREE.ShaderMaterial>()
  private swapped: { mesh: THREE.Mesh; own: THREE.Material }[] = []
  private depthMaterial: THREE.ShaderMaterial
  private loading = 0
  private uniforms: Record<string, THREE.IUniform>
  /** The photograph dressing the model, once its pictures are loaded. */
  dressing?: Dressing
  /** True when the depth map must be drawn again (new photograph or year). */
  needsDepth = false

  /**
   * `city`: the uniforms shared by the city's meshes (year, camera, ground box).
   * `project`: local metres for [lon, lat].
   */
  constructor(
    city: Record<string, THREE.IUniform>,
    private project: (lonlat: number[]) => [number, number]
  ) {
    this.depthMaterial = new THREE.ShaderMaterial({ name: 'photo-depth', vertexShader: depthVertex, fragmentShader: depthFragment, uniforms: { u_year: city.u_year }, side: THREE.DoubleSide })
    this.cam.matrixAutoUpdate = false
    this.uniforms = {
      ...city,
      u_photo: { value: null },
      u_mask: { value: null },
      u_depth: { value: null },
      u_photoMatrix: { value: new THREE.Matrix4() },
      u_eye: { value: new THREE.Vector3() },
      u_light: { value: new THREE.Vector3(0, 0, 1) },
      u_haze: { value: new THREE.Color(0.8, 0.8, 0.8) },
      u_lawn: { value: new THREE.Color(0.27, 0.28, 0.22) },
      u_mirror: { value: new THREE.Vector4() },
      u_mirrorBox: { value: new THREE.Vector4(1, -1, 1, -1) },
      u_sw: { value: SWATCH_NAMES.map(() => new THREE.Vector4(1, 1, 0, 1)) },
      u_swMode: { value: SWATCH_NAMES.map(() => 0) },
      u_swFacade: { value: null },
      u_swStone: { value: null },
      u_swTower: { value: null },
      u_swRoof: { value: null },
      u_swQuai: { value: null },
      u_swGround: { value: null }
    }
  }

  /** How many meshes wear the dressing. */
  get meshCount(): number {
    return this.swapped.length
  }

  /**
   * Dress `meshes` (their world matrices up to date) from a photograph, or
   * undress them. Resolves when the pictures are loaded and the materials swapped.
   */
  async set(d: Dressing | undefined, meshes: THREE.Mesh[], renderer?: THREE.WebGLRenderer): Promise<void> {
    const token = ++this.loading
    this.clear()
    if (!d || !complete(d.dress)) return
    const loader = new THREE.TextureLoader()
    const swatches = SWATCH_NAMES.map((n) => d.dress.swatches[n]!)
    const pictures = await Promise.all([d.image, d.mask, ...swatches.map((s) => d.base + s.image)].map((url) => loader.loadAsync(url)))
    if (token !== this.loading) {
      for (const t of pictures) t.dispose()
      return
    }
    for (const [i, t] of pictures.entries()) {
      t.colorSpace = THREE.NoColorSpace // the shaders work in the picture's own values, as the walls do
      if (i < 2) {
        // The mask keeps its mipmaps: the shaders fade the photo out towards its leaves (dresslib.ts photoAt).
        t.generateMipmaps = i === 1
        t.minFilter = i === 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
      } else {
        t.wrapS = t.wrapT = THREE.RepeatWrapping
        t.anisotropy = 8
      }
    }
    this.textures = pictures
    const u = this.uniforms
    const [photo, mask, ...sw] = pictures
    u.u_photo.value = photo
    u.u_mask.value = mask
    for (const [i, name] of SWATCH_NAMES.entries()) {
      const s = swatches[i]
      u[`u_sw${name[0].toUpperCase()}${name.slice(1)}`].value = sw[i]
      ;(u.u_sw.value as THREE.Vector4[])[i].set(s.tile_w, s.tile_h, s.z0, s.shade)
      ;(u.u_swMode.value as number[])[i] = swatchMode(s)
    }
    u.u_light.value.set(...d.dress.sun).normalize()
    if (d.dress.haze) u.u_haze.value.setRGB(...d.dress.haze)
    if (d.dress.lawn) u.u_lawn.value.setRGB(...d.dress.lawn)
    const m = d.dress.mirror
    if (m) {
      const [x, y] = this.project(m.through)
      u.u_mirror.value.set(x, y, Math.sin(rad(m.bearing)), Math.cos(rad(m.bearing)))
      u.u_mirrorBox.value.set(m.along[0], m.along[1], m.across[0], m.across[1])
    } else u.u_mirrorBox.value.set(1, -1, 1, -1)
    const [ex, ey] = this.project([d.camera.lon, d.camera.lat])
    const eye = new THREE.Vector3(ex, ey, d.camera.height)
    const { world, proj, viewProj } = photoMatrices(d.camera, eye, d.aspect)
    this.cam.matrix.copy(world)
    this.cam.projectionMatrix.copy(proj)
    this.cam.projectionMatrixInverse.copy(proj).invert()
    u.u_photoMatrix.value.copy(viewProj)
    u.u_eye.value.copy(eye)
    const swaps: { mesh: THREE.Mesh; own: THREE.Material; dress: THREE.ShaderMaterial }[] = []
    for (const src of meshes.filter(paintable)) {
      const family = dressFamily(src)
      if (!family) continue
      const own = src.material as THREE.Material
      swaps.push({ mesh: src, own, dress: family === 'house' ? this.house(own as THREE.ShaderMaterial) : this.material(family) })
    }
    // Compile the dressed shaders before swapping them in: the house shaders take seconds on Windows.
    if (renderer) {
      const scene = new THREE.Scene()
      for (const { mesh, dress } of swaps) scene.add(new THREE.Mesh(mesh.geometry, dress))
      await renderer.compileAsync(scene, this.cam)
      if (token !== this.loading) return
    }
    for (const src of meshes.filter(paintable)) {
      const proxy = new THREE.Mesh(src.geometry, this.depthMaterial)
      proxy.matrixAutoUpdate = false
      proxy.matrix.copy(src.matrixWorld)
      proxy.frustumCulled = false
      this.depthScene.add(proxy)
    }
    for (const { mesh, own, dress } of swaps) {
      this.swapped.push({ mesh, own })
      mesh.material = dress
    }
    this.dressing = d
    this.needsDepth = true
  }

  private material(family: DressFamily): THREE.ShaderMaterial {
    let m = this.materials.get(family)
    if (!m) {
      m = new THREE.ShaderMaterial({ name: `dress-${family}`, vertexShader: dressVertex, fragmentShader: dressFragment(family), uniforms: this.uniforms, side: THREE.DoubleSide, transparent: true })
      this.materials.set(family, m)
    }
    return m
  }

  /** A house mesh's own shader in its dressed variant: its windows and shopfronts, in the photo's colours. */
  private house(own: THREE.ShaderMaterial): THREE.ShaderMaterial {
    const key = `house-${own.name}`
    let m = this.materials.get(key)
    if (!m) {
      m = new THREE.ShaderMaterial({ name: `dress-${own.name}`, vertexShader: own.vertexShader, fragmentShader: dressedVariant(own.fragmentShader), uniforms: this.uniforms, side: own.side, transparent: own.transparent })
      this.materials.set(key, m)
    }
    return m
  }

  /** Give every mesh back its own material and forget the photograph. */
  clear() {
    for (const { mesh, own } of this.swapped) mesh.material = own
    this.swapped = []
    this.depthScene.clear()
    for (const t of this.textures) t.dispose()
    this.textures = []
    this.dressing = undefined
    this.needsDepth = false
  }

  /** Draw the depth map from the photo's camera. Leaves the renderer drawing to the canvas again. */
  depthPass(renderer: THREE.WebGLRenderer) {
    if (!this.dressing) return
    const w = 1024
    const h = Math.max(64, Math.round(w / this.dressing.aspect))
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.target?.dispose()
      this.target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false })
      this.uniforms.u_depth.value = this.target.texture
    }
    this.cam.updateMatrixWorld(true)
    renderer.setRenderTarget(this.target)
    const d = renderer.state.buffers.depth
    d.setTest(true)
    d.setMask(true) // the map may leave depth writes off, and clear() does not turn them on
    renderer.setClearColor(0xffffff, 1) // nothing there: as far as can be
    renderer.clear(true, true, false)
    renderer.render(this.depthScene, this.cam)
    renderer.setRenderTarget(null)
    this.needsDepth = false
  }

  dispose() {
    this.loading++
    this.clear()
    this.target?.dispose()
    this.depthMaterial.dispose()
    for (const m of this.materials.values()) m.dispose()
  }
}

/** A city shader's dressed variant: `dressed()` brings its colours into the photograph's (cityshaders.ts). */
export function dressedVariant(fragmentShader: string): string {
  return `#define DRESSED\n${fragmentShader}`
}

/** The houses' shaders, as city3d.ts makes them: name, fragment shader, wall families. */
const HOUSE_SHADERS: [string, string, string[]][] = [
  ['walls', S.wallFragment, []],
  ['walls-institutions', S.wallFragment, ['WALL_INSTITUTIONS']],
  ['facades', S.facadeFragment, []],
  ['party', S.partyFragment, []],
  ['party-waiting', S.partyFragment, ['WALL_WAITING']],
  ['details', S.detailFragment, []]
]

/** Every shader of the dressed model, for the compile checks (tools/fxc). */
export const DRESS_SHADERS = [
  ...DRESS_FAMILIES.map((f) => ({ name: `dress-${f}`, vertexShader: dressVertex, fragmentShader: dressFragment(f) })),
  ...HOUSE_SHADERS.map(([name, fs, families]) => ({ name: `dress-${name}`, vertexShader: S.wallVertex, fragmentShader: dressedVariant(S.shaderVariant(fs, families)) }))
]
