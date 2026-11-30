/**
 * GLSL shared by every shader of the dressed model (dressshaders.ts,
 * photoscene.ts): the photograph's uniforms, where the photo's camera saw a
 * point, the mirror across a symmetric building, the patches cut from the
 * photo, and the houses' own colours brought into the photo's.
 *
 * cityshaders.ts puts it at the end of the city's common GLSL under
 * `#ifdef DRESSED`, so a dressed variant of any city shader can call it and
 * the shaders drawn outside the dressed years never see it.
 */

/** Near and far planes of the photo's camera, metres. */
export const NEAR = 0.3
export const FAR = 2500

export const dressLib = /* glsl */ `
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

float shadeOf(vec3 n) { return 0.42 + 0.58 * max(dot(n, u_light), 0.0); }

float metres(vec3 e) { return dot(e, vec3(1.0, 1.0 / 255.0, 1.0 / 65025.0)) * ${FAR.toFixed(1)}; }

// The photograph at p (normal n): colour, and how much the camera saw p (a). Towards the leaves
// and the covered boxes (things the model lacks, which hid what stood behind them), the photo
// fades out over a few of its pixels (the mask's mipmap), so their outline does not cut into the
// wall behind.
vec4 photoAt(vec3 p, vec3 n, float fmin) {
  vec4 c = u_photoMatrix * vec4(p, 1.0);
  vec2 uv = c.xy / max(c.w, ${NEAR.toFixed(2)}) * 0.5 + 0.5;
  float inside = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  vec2 q = clamp(uv, 0.0, 1.0);
  float seen = step(${NEAR.toFixed(2)}, c.w) * step(0.0, inside);
  seen *= step(c.w, metres(textureLod(u_depth, q, 0.0).rgb) + 0.3 + 0.012 * c.w);
  vec3 m = textureLod(u_mask, q, 0.0).rgb;
  vec3 soft = textureLod(u_mask, q, 2.0).rgb;
  float hid = max(max(m.g, m.b), max(soft.g, soft.b));
  seen *= (1.0 - step(0.5, m.r)) * (1.0 - smoothstep(0.08, 0.45, hid));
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
  if (mirror) {
    float d = dot(p.xy - u_mirror.xy, across());
    vec3 mp = vec3(p.xy - 2.0 * d * across(), p.z);
    vec3 mn = vec3(n.xy - 2.0 * dot(n.xy, across()) * across(), n.z);
    vec4 m = photoAt(mp, mn, fmin);
    float relight = clamp(shadeOf(n) / shadeOf(mn), 0.3, 1.8);
    c = mix(c, m.rgb * relight, m.a * inBox(p));
  }
  vec4 ph = photoAt(p, n, fmin);
  c = mix(c, ph.rgb, ph.a);
  // Haze: only what is farther from this view than it was from the photographer.
  float extra = max(length(p - u_camera) - length(p - u_eye), 0.0);
  return mix(c, u_haze, (1.0 - exp(-extra / 900.0)) * 0.85);
}

// A colour of the model, measured against its plain wall (base), in the colour of a patch:
// darker and lighter parts stay so, and most of their own hue gives way.
vec3 inPatchColour(vec3 col, vec3 n, float base, sampler2D swatch, float shade) {
  const vec3 luma = vec3(0.3, 0.59, 0.11);
  vec3 hue = textureLod(swatch, vec2(0.5), 12.0).rgb / shade;
  vec3 own = col / (base * (0.62 + 0.48 * max(dot(n, u_sun), 0.0)));
  return mix(own * dot(hue, luma), dot(own, luma) * hue, 0.8) * shadeOf(n);
}

// The cathedral's west front as the model draws it, in the photo's stone, with the stone's grain and
// weathering: the chapels' patch, blurred to about a metre so their windows do not show, at half strength.
vec3 frontStone(vec3 col, vec3 p, vec3 n) {
  const vec3 luma = vec3(0.3, 0.59, 0.11);
  vec2 g = vec2(alongWall(p, n) / u_sw[1].x, p.z / u_sw[1].y);
  float l = dot(textureGrad(u_swStone, g, dFdx(g) * 4.0 + vec2(0.006, 0.0), dFdy(g) * 4.0 + vec2(0.0, 0.006)).rgb, luma);
  float grain = clamp(l / dot(textureLod(u_swStone, vec2(0.5), 12.0).rgb, luma), 0.6, 1.4);
  return inPatchColour(col, n, 0.79, u_swStone, u_sw[1].w) * mix(1.0, grain, 0.5);
}

// A house keeps the model's windows, shopfronts and lettering, in the photo's colours. The model's
// own light is taken out and its colour measured against its sooted plaster (about 0.75), so plaster
// takes the colour of the photo's houses (the mean of the patch cut from them). Then the photo's sun
// lights it. Inside the mirror's box (the cathedral), walls take the photo's stone, as the landmarks
// do, but the west front keeps the model's portals, gallery of kings and rose (cityshaders.ts
// westFront, stone of about 0.79) in the colour of the photo's stone.
// Where the photo's camera saw the house, it takes the photo.
vec3 dressHouse(vec3 col, vec3 p, vec3 n) {
  vec3 c = inPatchColour(col, n, 0.75, u_swFacade, u_sw[0].w);
  vec2 rel = p.xy - u_front.xy;
  bool westFront = dot(n.xy, -u_front.zw) > 0.9 && dot(rel, u_front.zw) < 4.0 && abs(dot(rel, vec2(-u_front.w, u_front.z))) < u_frontHalf + 0.5;
  c = inBox(p) < 0.5 ? c : westFront ? frontStone(col, p, n) : stonePatch(p, n);
  return fromPhoto(c, p, n, 0.2, true);
}
`
