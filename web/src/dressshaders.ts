/**
 * GLSL for the dressed model (photoscene.ts): in the years of a posed
 * photograph, the model takes its colours from that photograph.
 *
 *   1. Where the photo's camera saw a surface, the surface takes the photo.
 *      Towards the photo's leaves and covered boxes (things the model
 *      lacks), the photo fades out over a few of its pixels.
 *   2. Inside a symmetric building's box (the cathedral), a surface the
 *      camera did not see takes the photo of its mirror image across the
 *      building's axis, relit for the way it faces.
 *   3. The ground, lawns, landmarks, roofs and bridges take a patch of the
 *      photograph cut by `python -m rpr scenes` (the cathedral's chapels for
 *      stone, the nave's lead for roofs, the parvis for the ground), relit
 *      by the photo's sun.
 *   4. What is farther from you than it was from the photographer takes
 *      more of the haze of the photo's horizon.
 *
 * Houses keep their own shaders, with their windows, shopfronts and
 * lettering, in a dressed variant (dresslib.ts `dressHouse`, photoscene.ts),
 * and so does the cathedral's west front, with its portals and rose.
 *
 * One shader per family of meshes, each short (CLAUDE.md): a family holds
 * only its own rules, picked by a #define. The model's own shapes are kept:
 * battlements, open market sides, chimney pots and bridge arches are cut out
 * as the model's shaders cut them.
 */

import { bridgeFacades } from './bridgeshaders'
import { cityCommon } from './cityshaders'

export { FAR, NEAR } from './dresslib'

/** The families of dressed meshes: each has its own shader. */
export const DRESS_FAMILIES = ['ground', 'lawn', 'stone', 'roof', 'bridge'] as const
export type DressFamily = (typeof DRESS_FAMILIES)[number]

/** The patches each family reads, in the order of `u_sw` (photoscene.ts SWATCHES). */
export const SWATCH_NAMES = ['facade', 'stone', 'tower', 'roof', 'quai', 'ground'] as const

export const dressVertex = /* glsl */ `
uniform float u_year;
attribute vec4 a_life;
attribute vec4 a_a;
attribute vec4 a_b;
attribute vec4 a_c;
varying vec3 v_world;
varying vec3 v_normal;
varying vec4 v_a;
varying vec4 v_b;
flat varying vec4 v_c;
void main() {
  bool alive = u_year >= a_life.x && u_year < a_life.y && !(u_year >= a_life.z && u_year < a_life.w);
  v_world = position;
  v_normal = normal;
  v_a = a_a;
  v_b = a_b;
  v_c = a_c;
  gl_Position = alive ? projectionMatrix * modelViewMatrix * vec4(position, 1.0) : vec4(0.0, 0.0, 2.0, 1.0);
}
`

const dressCommon = /* glsl */ `
${cityCommon}
varying vec3 v_world;
varying vec3 v_normal;
varying vec4 v_a;
varying vec4 v_b;
flat varying vec4 v_c;

void dressOut(vec3 c) {
  float a = edgeFade(v_world.xy);
  if (a < 0.02) discard;
  gl_FragColor = vec4(c, a);
}
`

/** The dressing shader of one family. */
export function dressFragment(family: DressFamily): string {
  return `#define DRESS_${family.toUpperCase()}\n#define DRESSED\n${dressCommon}\n${family === 'bridge' ? bridgeFacades : ''}\n${dressMain}`
}

const dressMain = /* glsl */ `
void main() {
  vec3 p = v_world;
  vec3 n = normalize(v_normal);
  float u = v_a.x, z = v_a.y, L = v_a.z;
  float fmin = 0.2;
  bool mirror = true;
  vec3 c;
#if defined(DRESS_GROUND)
  fmin = 0.03;
  mirror = false;
  c = groundPatch(p, n);
#elif defined(DRESS_LAWN)
  fmin = 0.06;
  mirror = false;
  c = u_lawn * shadeOf(n) / 0.83;
#elif defined(DRESS_STONE)
  float st = v_b.x, eave = v_b.z;
  // Battlements and the open sides of the old market halls, cut out as the landmark shaders cut them.
  if (st > 21.5 && st < 22.5 && z > eave + 0.05 && fract(u / 2.1) < 0.4) discard;
  if (st > 29.5 && st < 30.5 && z < 2.9 && abs(mod(u + 1.5, 3.0) - 1.5) >= 0.12) discard;
  c = inBox(p) > 0.5 ? stonePatch(p, n) : facadePatch(p, n);
#elif defined(DRESS_ROOF)
  float kind = v_b.y, v = v_a.y, slopeLen = v_a.w;
  int part = int(v_c.x + 0.5);
  if (kind > 4.5) {
    // Chimney pots, cut out as the roof shader cuts them, in their terracotta.
    float pitch = L / max(1.0, v_c.x);
    float x = mod(u, pitch) - pitch * 0.5;
    if (v > 0.07 && abs(x) > 0.085 - 0.02 * v / slopeLen) discard;
    c = vec3(0.66, 0.38, 0.25) * shadeOf(n) / 0.83;
  } else if ((kind > 2.5 && kind < 3.5) || (kind > 3.5 && kind < 4.5 && part == 0)) {
    c = facadePatch(p, n); // chimney stacks and dormer fronts: stone and plaster
  } else {
    c = roofPatch(p, n);
  }
#elif defined(DRESS_BRIDGE)
  // Bridges keep the model's arches and openings; stone takes the quai's patch, iron and timber their own colour.
  float flags = v_a.w, seed = v_b.y, eave = v_b.z, fh = v_b.w;
  vec2 dx = dFdx(vec2(u, z)), dy = dFdy(vec2(u, z));
  vec2 aa = (abs(dx) + abs(dy)) * 0.8 + 1e-4;
  float detail = 1.0 - smoothstep(0.06, 0.3, max(aa.x, aa.y));
  vec3 own = bridgeSurface(u, z, L, flags, seed, eave, fh, v_world, v_normal, aa, detail);
  mirror = false;
  c = dot(own, vec3(0.3, 0.59, 0.11)) > 0.45 ? quaiPatch(p, n) : own * shadeOf(n) / 0.83;
#endif
  dressOut(fromPhoto(c, p, n, fmin, mirror));
}
`
