/**
 * GLSL for the dressed model (photoscene.ts): in the years of a posed
 * photograph, every surface of the model takes its colour from that
 * photograph alone.
 *
 *   1. Where the photo's camera saw a surface, the surface takes the photo.
 *   2. Inside a symmetric building's box (the cathedral), a surface the
 *      camera did not see takes the photo of its mirror image across the
 *      building's axis, relit for the way it faces.
 *   3. Every other surface takes a patch of the photograph cut by
 *      `python -m rpr scenes` (the houses of the quai for walls, the nave's
 *      lead for roofs, the parvis for the ground), relit by the photo's sun.
 *   4. Behind the photo's trees, a surface is in their shade.
 *   5. What is farther from you than it was from the photographer takes
 *      more of the haze of the photo's horizon.
 *
 * One shader per family of meshes, each short (CLAUDE.md): a family holds
 * only its own rules, picked by a #define. The model's own shapes are kept:
 * railings, battlements, open market sides, chimney pots and bridge arches
 * are cut out as the model's shaders cut them, and invented shop signs and
 * awnings are left out of the dressed world.
 */

import { bridgeFacades } from './bridgeshaders'
import { cityCommon } from './cityshaders'

/** Near and far planes of the photo's camera, metres. */
export const NEAR = 0.3
export const FAR = 2500

/** The families of dressed meshes: each has its own shader. */
export const DRESS_FAMILIES = ['ground', 'lawn', 'facade', 'stone', 'roof', 'bridge'] as const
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
uniform sampler2D u_photo;
uniform sampler2D u_mask;
uniform sampler2D u_depth;
uniform mat4 u_photoMatrix;
uniform vec3 u_eye;
// The photo's sun (unit vector), the haze at its horizon, its lawns.
uniform vec3 u_light;
uniform vec3 u_haze;
uniform vec3 u_lawn;
// The mirror: a point on the axis (xy) and the axis (zw); the box along (xy) and across (zw) it.
uniform vec4 u_mirror;
uniform vec4 u_mirrorBox;
uniform sampler2D u_swFacade;
uniform sampler2D u_swStone;
uniform sampler2D u_swTower;
uniform sampler2D u_swRoof;
uniform sampler2D u_swQuai;
uniform sampler2D u_swGround;
// Each patch: tile width and height (metres), the height it starts at, the photo's light on it.
uniform vec4 u_sw[6];
// 0 tiles, 1 read once from the street up then its upper storeys repeat, 2 read once.
uniform float u_swMode[6];
varying vec3 v_world;
varying vec3 v_normal;
varying vec4 v_a;
varying vec4 v_b;
flat varying vec4 v_c;

float shadeOf(vec3 n) { return 0.42 + 0.58 * max(dot(n, u_light), 0.0); }

float metres(vec3 e) { return dot(e, vec3(1.0, 1.0 / 255.0, 1.0 / 65025.0)) * ${FAR.toFixed(1)}; }

// The photograph at p (normal n): colour, and how much the camera saw p (a). tree: 1 where leaves hid it.
vec4 photoAt(vec3 p, vec3 n, float fmin, out float tree) {
  vec4 c = u_photoMatrix * vec4(p, 1.0);
  vec2 uv = c.xy / max(c.w, ${NEAR.toFixed(2)}) * 0.5 + 0.5;
  float inside = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  vec2 q = clamp(uv, 0.0, 1.0);
  float seen = step(${NEAR.toFixed(2)}, c.w) * step(0.0, inside);
  seen *= step(c.w, metres(textureLod(u_depth, q, 0.0).rgb) + 0.3 + 0.012 * c.w);
  vec3 m = textureLod(u_mask, q, 0.0).rgb;
  tree = seen * step(0.5, m.g);
  seen *= 1.0 - step(0.5, max(m.r, max(m.g, m.b)));
  float facing = abs(dot(n, normalize(u_eye - p)));
  seen *= smoothstep(fmin, fmin + 0.08, facing) * smoothstep(0.0, 0.015, inside);
  return vec4(textureLod(u_photo, q, 0.0).rgb, seen);
}

vec2 across() { return vec2(u_mirror.w, -u_mirror.z); }

float inBox(vec3 p) {
  vec2 r = p.xy - u_mirror.xy;
  vec2 ac = vec2(dot(r, u_mirror.zw), dot(r, across()));
  return step(u_mirrorBox.x, ac.x) * step(ac.x, u_mirrorBox.y) * step(u_mirrorBox.z, ac.y) * step(ac.y, u_mirrorBox.w);
}

vec4 hash4(vec3 k) {
  return fract(sin(vec4(dot(k, vec3(127.1, 311.7, 74.7)), dot(k, vec3(269.5, 183.3, 246.1)), dot(k, vec3(113.5, 271.9, 124.6)), dot(k, vec3(19.2, 47.3, 91.7)))) * 43758.5453);
}

// A patch laid on a surface: along a wall (t metres along it, plus a start offset dt), or flat (floors).
// th: the patch's height in metres here. The gradients come from the unbroken coordinates, so the
// patch's seams and repeats leave no line.
vec3 patchOf(sampler2D tex, vec4 s, float mode, vec3 p, vec3 n, float t, float dt, float th) {
  bool flat_ = abs(n.z) > 0.6;
  vec2 g = flat_ ? p.xy / s.xy : vec2(t / s.x, (p.z - s.z) / th);
  vec2 q = flat_ ? g : vec2((t + dt) / s.x, g.y);
  float band = q.y >= 0.9 ? fract((q.y - 0.9) / 0.6) * 0.6 + 0.3 : q.y;
  q.y = flat_ ? q.y : mode > 1.5 ? clamp(q.y, 0.002, 0.998) : mode > 0.5 ? max(band, 0.002) : q.y;
  return textureGrad(tex, q, dFdx(g), dFdy(g)).rgb;
}

// Metres along a wall facing n.
float alongWall(vec3 p, vec3 n) {
  float hl = max(length(n.xy), 1e-3);
  return (-p.x * n.y + p.y * n.x) / hl;
}

// The houses of the quai: each wall, and each 11 m along it (about a house), starts at its own place
// in the patch, with its own storey height and a lighter or darker, warmer or greyer stone.
// Below the street: the quai's stone.
vec3 facadePatch(vec3 p, vec3 n) {
  float hl = max(length(n.xy), 1e-3);
  float t = alongWall(p, n);
  float off = (p.x * n.x + p.y * n.y) / hl;
  vec4 h = hash4(vec3(floor(atan(n.y, n.x) * 8.0 + 0.5), floor(off / 2.0 + 0.5), floor(t / 11.0)));
  vec4 s = u_sw[0];
  vec3 c = patchOf(u_swFacade, s, u_swMode[0], p, n, t, h.x * s.x, s.y * (0.88 + 0.24 * h.z));
  float warm = (h.w - 0.5) * 0.1;
  c *= (0.87 + 0.26 * h.y) * vec3(1.0 + warm, 1.0, 1.0 - warm);
  vec3 q = patchOf(u_swQuai, u_sw[4], u_swMode[4], p, n, t, 0.0, u_sw[4].y);
  return (p.z < 0.0 ? q / u_sw[4].w : c / s.w) * shadeOf(n);
}

// The cathedral's stone: the chapels below its gallery, the belfry above.
vec3 stonePatch(vec3 p, vec3 n) {
  float t = alongWall(p, n);
  vec3 lo = patchOf(u_swStone, u_sw[1], u_swMode[1], p, n, t, 0.0, u_sw[1].y) / u_sw[1].w;
  vec3 hi = patchOf(u_swTower, u_sw[2], u_swMode[2], p, n, t, 0.0, u_sw[2].y) / u_sw[2].w;
  return (p.z > u_sw[2].z ? hi : lo) * shadeOf(n);
}

vec3 quaiPatch(vec3 p, vec3 n) {
  return patchOf(u_swQuai, u_sw[4], u_swMode[4], p, n, alongWall(p, n), 0.0, u_sw[4].y) / u_sw[4].w * shadeOf(n);
}

vec3 roofPatch(vec3 p, vec3 n) {
  return patchOf(u_swRoof, u_sw[3], u_swMode[3], p, n, alongWall(p, n), 0.0, u_sw[3].y) / u_sw[3].w * shadeOf(n);
}

// The parvis at two scales and an angle, so its repeats do not read as a grid.
vec3 groundPatch(vec3 p, vec3 n) {
  float w = u_sw[5].x;
  vec2 b = mat2(0.7961, -0.6052, 0.6052, 0.7961) * p.xy / (w * 2.4167);
  vec3 c = 0.5 * (texture(u_swGround, p.xy / w).rgb + texture(u_swGround, b).rgb);
  return c / u_sw[5].w * shadeOf(n);
}

// The photo where the camera saw p; in the mirror's box, the photo of p's mirror image, relit; else c.
vec3 fromPhoto(vec3 c, vec3 p, vec3 n, float fmin, bool mirror) {
  float tree;
  if (mirror) {
    float d = dot(p.xy - u_mirror.xy, across());
    vec3 mp = vec3(p.xy - 2.0 * d * across(), p.z);
    vec3 mn = vec3(n.xy - 2.0 * dot(n.xy, across()) * across(), n.z);
    float mtree;
    vec4 m = photoAt(mp, mn, fmin, mtree);
    float relight = clamp(shadeOf(n) / shadeOf(mn), 0.3, 1.8);
    c = mix(c, m.rgb * relight, m.a * inBox(p));
  }
  vec4 ph = photoAt(p, n, fmin, tree);
  c *= 1.0 - 0.35 * tree;
  c = mix(c, ph.rgb, ph.a);
  // Haze: only what is farther from this view than it was from the photographer.
  float extra = max(length(v_world - u_camera) - length(v_world - u_eye), 0.0);
  return mix(c, u_haze, (1.0 - exp(-extra / 900.0)) * 0.85);
}

void dressOut(vec3 c) {
  float a = edgeFade(v_world.xy);
  if (a < 0.02) discard;
  gl_FragColor = vec4(c, a);
}
`

/** The dressing shader of one family. */
export function dressFragment(family: DressFamily): string {
  return `#define DRESS_${family.toUpperCase()}\n${dressCommon}\n${family === 'bridge' ? bridgeFacades : ''}\n${dressMain}`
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
#elif defined(DRESS_FACADE)
  float st = v_b.x;
  int part = int(v_c.x + 0.5);
  if (part == 4 || part == 6) discard; // invented awnings and shop signs
  if (st > 6.5 && st < 7.5) {
    // Cast-iron garden railing, cut out as the wall shader cuts it.
    vec2 aa = (abs(dFdx(vec2(u, z))) + abs(dFdy(vec2(u, z)))) * 0.8 + 1e-4;
    float d = (0.5 - abs(fract(u / 0.14) - 0.5)) * 0.14;
    bool bar = aa.x > 0.02 ? z < 1.0 && mod(floor(gl_FragCoord.x), 4.0) < 1.0 : z < 1.02 && d < 0.011 + aa.x * 0.5;
    if (!(z < 0.1 || (z > 0.86 && z < 0.93)) && !bar) discard;
  }
  bool iron = (st > 6.5 && st < 7.5) || part == 3;
  c = iron ? vec3(0.09, 0.13, 0.10) * shadeOf(n) / 0.83 : st > 4.5 && st < 5.5 ? quaiPatch(p, n) : facadePatch(p, n);
  if (inBox(p) > 0.5 && !iron) c = stonePatch(p, n);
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
