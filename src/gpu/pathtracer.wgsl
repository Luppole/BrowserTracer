// A unidirectional path tracer with next event estimation and multiple importance sampling.

struct Params {
  origin: vec3f, lensRadius: f32,
  right: vec3f, focus: f32,
  up: vec3f, tanHalfFov: f32,
  forward: vec3f, aspect: f32,
  sunDirection: vec3f, sunCos: f32,
  sunRadiance: vec3f, sunChance: f32,
  skyTop: vec3f, lightCount: u32,
  skyHorizon: vec3f, clampTo: f32,
  ground: vec3f, sampleLights: u32,
  size: vec2u, seed: u32, samples: u32,
  maxBounces: u32, restart: u32, panorama: vec2u,
  // The chances add up to 1 when there is any light to aim at.
  panoramaTurn: f32, panoramaChance: f32, lampChance: f32, skyBrightness: f32,
}

struct Node { lo: vec3f, first: u32, hi: vec3f, count: u32 }

// Sphere: a = center, b.x = radius. Triangle: a = corner, b and c = edges.
struct Primitive { a: vec3f, kind: u32, b: vec3f, material: u32, c: vec3f, seeThrough: u32 }

// The chance that a light is picked sits beside the first normal. It is 0 for everything else.
// Texture positions of the corners are in uv01, and in u2 and v2.
struct Normals {
  n0: vec3f, lightChance: f32,
  n1: vec3f, u2: f32,
  n2: vec3f, v2: f32,
  uv01: vec4f,
}

struct Material {
  color: vec3f, kind: u32,
  color2: vec3f, checker: f32,
  roughness: f32, ior: f32, dispersion: f32, strength: f32,
  glow: vec3f, metalness: f32,
  // Texture layers, or -1 for none.
  colorMap: i32, surfaceMap: i32, normalMap: i32, glowMap: i32,
  cutoff: f32, opacity: f32, bump: f32, pad: f32,
}

// What the camera sees first, summed over the samples. It steers the filter in `smooth.wgsl`.
struct Guide { albedo: vec3f, squares: f32, normal: vec3f, depth: f32 }

struct Light { primitive: u32, cumulative: f32, chance: f32, pad: f32 }

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> accumulated: array<vec4f>;
@group(0) @binding(2) var<storage, read> nodes: array<Node>;
@group(0) @binding(3) var<storage, read> primitives: array<Primitive>;
@group(0) @binding(4) var<storage, read> normals: array<Normals>;
@group(0) @binding(5) var<storage, read> materials: array<Material>;
@group(0) @binding(6) var<storage, read> lights: array<Light>;
// Pixels with the running share of their row's light in w, then the running share of each row in x.
@group(0) @binding(8) var<storage, read> panorama: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> guides: array<Guide>;

@group(0) @binding(9) var colorTextures: texture_2d_array<f32>;
@group(0) @binding(10) var dataTextures: texture_2d_array<f32>;
@group(0) @binding(11) var repeating: sampler;

const PI = 3.14159265359;
const FAR = 1e30;
const STACK = 32;

const SPHERE = 1u;

const MATTE = 0u;
const METAL = 1u;
const GLASS = 2u;
const PLASTIC = 3u;
const LIGHT = 4u;

// Below this roughness a surface counts as a perfect mirror or perfectly clear glass.
const SMOOTH = 0.03;

// --- Random numbers (PCG) ---

var<private> rng: u32;

fn hash(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

fn random() -> f32 {
  rng = rng * 747796405u + 2891336453u;
  let w = ((rng >> ((rng >> 28u) + 4u)) ^ rng) * 277803737u;
  // 24 bits, so that the result never rounds up to 1.
  return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}

fn random2() -> vec2f {
  let x = random();
  return vec2f(x, random());
}

// --- Geometry ---

fn basis(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  return mat3x3f(
    vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x),
    vec3f(b, s + n.y * n.y * a, -n.y),
    n,
  );
}

fn disk(u: vec2f) -> vec2f {
  let r = sqrt(u.x);
  let a = 2.0 * PI * u.y;
  return r * vec2f(cos(a), sin(a));
}

/// Uniform direction inside a cone around +z. `spread` is 1 - cos(half angle).
fn cone(u: vec2f, spread: f32) -> vec3f {
  let h = u.x * spread;
  let r = sqrt(max(0.0, h * (2.0 - h)));
  let a = 2.0 * PI * u.y;
  return vec3f(r * cos(a), r * sin(a), 1.0 - h);
}

struct Hit { t: f32, primitive: u32, u: f32, v: f32 }

fn hitSphere(center: vec3f, radius: f32, ro: vec3f, rd: vec3f) -> f32 {
  let oc = center - ro;
  let b = dot(oc, rd);
  let away = oc - b * rd;
  let disc = radius * radius - dot(away, away);
  if (disc < 0.0) { return FAR; }
  let root = sqrt(disc);
  if (b - root > 1e-5) { return b - root; }
  if (b + root > 1e-5) { return b + root; }
  return FAR;
}

fn textureUv(index: u32, u: f32, v: f32) -> vec2f {
  let n = normals[index];
  return n.uv01.xy * (1.0 - u - v) + n.uv01.zw * u + vec2f(n.u2, n.v2) * v;
}

/// Whether light passes a surface here: always in the holes of a cut-out, by chance in tinted film.
fn passes(index: u32, u: f32, v: f32) -> bool {
  let m = materials[primitives[index].material];
  var opacity = m.opacity;
  if (m.colorMap >= 0) {
    opacity *= textureSampleLevel(colorTextures, repeating, textureUv(index, u, v), m.colorMap, 0.0).a;
  }
  if (m.cutoff >= 0.0) { return opacity < m.cutoff; }
  return random() >= opacity;
}

fn hitPrimitive(index: u32, ro: vec3f, rd: vec3f, best: ptr<function, Hit>) -> bool {
  let p = primitives[index];
  if (p.kind == SPHERE) {
    let t = hitSphere(p.a, p.b.x, ro, rd);
    if (t >= (*best).t) { return false; }
    *best = Hit(t, index, 0.0, 0.0);
    return true;
  }
  let h = cross(rd, p.c);
  let det = dot(p.b, h);
  if (det == 0.0) { return false; }
  let inv = 1.0 / det;
  let s = ro - p.a;
  let u = dot(s, h) * inv;
  let q = cross(s, p.b);
  let v = dot(rd, q) * inv;
  let t = dot(p.c, q) * inv;
  if (u < 0.0 || v < 0.0 || u + v > 1.0 || t <= 1e-5 || t >= (*best).t) { return false; }
  if (p.seeThrough != 0u && passes(index, u, v)) { return false; }
  *best = Hit(t, index, u, v);
  return true;
}

fn hitBox(lo: vec3f, hi: vec3f, ro: vec3f, inv: vec3f, limit: f32) -> f32 {
  let a = (lo - ro) * inv;
  let b = (hi - ro) * inv;
  let n = min(a, b);
  let f = max(a, b);
  let near = max(max(n.x, n.y), max(n.z, 0.0));
  let far = min(min(f.x, f.y), min(f.z, limit));
  return select(FAR, near, near <= far * 1.000001);
}

/// Closest hit nearer than `limit`. With `any` set it stops at the first one it finds.
fn trace(ro: vec3f, rd: vec3f, limit: f32, any: bool) -> Hit {
  var best = Hit(limit, 0u, 0.0, 0.0);
  let safe = select(rd, vec3f(1e-12), abs(rd) < vec3f(1e-12));
  let inv = 1.0 / safe;
  var stack: array<u32, STACK>;
  var top = 0;
  var index = 0u;
  if (hitBox(nodes[0].lo, nodes[0].hi, ro, inv, limit) >= FAR) { return best; }
  loop {
    let node = nodes[index];
    if (node.count > 0u) {
      for (var i = 0u; i < node.count; i++) {
        if (hitPrimitive(node.first + i, ro, rd, &best) && any) { return best; }
      }
    } else {
      let left = node.first;
      let a = hitBox(nodes[left].lo, nodes[left].hi, ro, inv, best.t);
      let b = hitBox(nodes[left + 1u].lo, nodes[left + 1u].hi, ro, inv, best.t);
      if (a < FAR || b < FAR) {
        // Visit the nearer child first. It often rules the other one out.
        index = select(left + 1u, left, a <= b);
        if (a < FAR && b < FAR) {
          stack[top] = select(left, left + 1u, a <= b);
          top++;
        }
        continue;
      }
    }
    if (top == 0) { break; }
    top--;
    index = stack[top];
  }
  return best;
}

/// Moves a point off the surface, so that the next ray does not hit the same spot again.
fn leave(p: vec3f, n: vec3f, direction: vec3f) -> vec3f {
  let size = max(1.0, max(abs(p.x), max(abs(p.y), abs(p.z))));
  return p + n * select(-1.0, 1.0, dot(direction, n) > 0.0) * size * 2e-5;
}

/// Tilts a smooth normal by a normal texture. The texture's axes follow from the corner positions.
fn bumped(n: vec3f, prim: Primitive, shape: Normals, m: Material, uv: vec2f) -> vec3f {
  let d1 = shape.uv01.zw - shape.uv01.xy;
  let d2 = vec2f(shape.u2, shape.v2) - shape.uv01.xy;
  let area = d1.x * d2.y - d1.y * d2.x;
  // The directions in which u and v grow on the surface.
  let alongU = (prim.b * d2.y - prim.c * d1.y) * sign(area);
  let alongV = (prim.c * d1.x - prim.b * d2.x) * sign(area);
  let t = alongU - n * dot(n, alongU);
  let size = length(t);
  if (area == 0.0 || size < 1e-20) { return n; }
  let x = t / size;
  // Green points up in the picture, which is against the direction of v.
  var y = cross(n, x);
  if (dot(y, alongV) > 0.0) { y = -y; }
  let tilt = textureSampleLevel(dataTextures, repeating, uv, m.normalMap, 0.0).xyz * 2.0 - 1.0;
  return normalize(x * tilt.x * m.bump + y * tilt.y * m.bump + n * max(tilt.z, 0.05));
}

// --- Surfaces. Directions are in a local frame where +z is the normal. ---

fn luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn schlick(f0: vec3f, c: f32) -> vec3f {
  return f0 + (1.0 - f0) * pow(clamp(1.0 - c, 0.0, 1.0), 5.0);
}

/// Exact reflectance of clear glass. `eta` is the index on this side over the index beyond.
fn fresnel(c: f32, eta: f32) -> f32 {
  let s2 = eta * eta * (1.0 - c * c);
  if (s2 >= 1.0) { return 1.0; }
  let t = sqrt(1.0 - s2);
  let a = (eta * c - t) / (eta * c + t);
  let b = (c - eta * t) / (c + eta * t);
  return 0.5 * (a * a + b * b);
}

fn ggx(h: vec3f, a: f32) -> f32 {
  let d = dot(h.xy, h.xy) / (a * a) + h.z * h.z;
  return 1.0 / (PI * a * a * d * d);
}

fn smith(w: vec3f, a: f32) -> f32 {
  let z2 = max(w.z * w.z, 1e-12);
  return 0.5 * (sqrt(1.0 + a * a * dot(w.xy, w.xy) / z2) - 1.0);
}

/// A microfacet normal, drawn from the ones that are visible from `wo`.
fn facet(wo: vec3f, a: f32, u: vec2f) -> vec3f {
  let w = normalize(vec3f(wo.xy * a, wo.z));
  let phi = 2.0 * PI * u.x;
  let z = (1.0 - u.y) * (1.0 + w.z) - w.z;
  let s = sqrt(clamp(1.0 - z * z, 0.0, 1.0));
  let h = vec3f(s * cos(phi), s * sin(phi), z) + w;
  return normalize(vec3f(h.xy * a, max(h.z, 1e-6)));
}

struct Surface { kind: u32, color: vec3f, alpha: f32 }

/// How often plastic reflects off its clear coat instead of its coloured base.
fn coatChance(s: Surface, wo: vec3f) -> f32 {
  let f = schlick(vec3f(0.04), wo.z).x;
  return clamp(f / (f + (1.0 - f) * luminance(s.color)), 0.1, 0.9);
}

/// Reflected share of the light (times the cosine) in xyz, and the chance density of `wi` in w.
fn evaluate(s: Surface, wo: vec3f, wi: vec3f) -> vec4f {
  if (wi.z <= 0.0 || wo.z <= 0.0) { return vec4f(0.0); }
  let matte = vec4f(s.color, 1.0) * wi.z / PI;
  if (s.kind == MATTE) { return matte; }

  let h = normalize(wo + wi);
  let d = ggx(h, s.alpha);
  let lo = smith(wo, s.alpha);
  let li = smith(wi, s.alpha);
  let base = d / (4.0 * wo.z);
  let pdf = base / (1.0 + lo);
  let gloss = base / (1.0 + lo + li);
  if (s.kind == METAL) { return vec4f(schlick(s.color, dot(wi, h)) * gloss, pdf); }

  // Light enters the coat, scatters in the base and leaves through the coat again.
  let through = 1.05 * (1.0 - schlick(vec3f(0.04), wo.z).x) * (1.0 - schlick(vec3f(0.04), wi.z).x);
  let coat = schlick(vec3f(0.04), dot(wi, h)) * gloss;
  return vec4f(coat + matte.xyz * through, mix(matte.w, pdf, coatChance(s, wo)));
}

fn sampleSurface(s: Surface, wo: vec3f) -> vec3f {
  if (s.kind == METAL || (s.kind == PLASTIC && random() < coatChance(s, wo))) {
    return reflect(-wo, facet(wo, s.alpha, random2()));
  }
  let d = disk(random2());
  return vec3f(d, sqrt(max(0.0, 1.0 - dot(d, d))));
}

/// Red, green and blue response to a wavelength, from 0 (violet) to 1 (red). Each averages to 1.
fn spectrum(t: f32) -> vec3f {
  let peak = max(vec3f(0.0), 1.0 - 3.0 * abs(t - vec3f(5.0 / 6.0, 0.5, 1.0 / 6.0)));
  return peak * vec3f(24.0 / 7.0, 3.0, 24.0 / 7.0);
}

// --- Light ---

fn panoramaPixel(x: i32, y: i32) -> vec3f {
  let size = vec2i(params.panorama);
  return panorama[clamp(y, 0, size.y - 1) * size.x + ((x % size.x) + size.x) % size.x].xyz;
}

/// Position on the panorama, from 0 to 1, that a direction points at.
fn toPanorama(d: vec3f) -> vec2f {
  return vec2f(
    fract(atan2(d.x, d.z) / (2.0 * PI) + 0.5 + params.panoramaTurn),
    acos(clamp(d.y, -1.0, 1.0)) / PI,
  );
}

/// Chance density with which `samplePanorama` picks a direction.
fn panoramaDensity(d: vec3f) -> f32 {
  let size = params.panorama;
  let p = min(vec2u(toPanorama(d) * vec2f(size)), size - 1u);
  let i = p.y * size.x + p.x;
  let row = size.x * size.y + p.y;
  var share = panorama[i].w;
  if (p.x > 0u) { share -= panorama[i - 1u].w; }
  var rowShare = panorama[row].x;
  if (p.y > 0u) { rowShare -= panorama[row - 1u].x; }
  let step = PI / f32(size.y);
  let area = (cos(f32(p.y) * step) - cos(f32(p.y + 1u) * step)) * 2.0 * PI / f32(size.x);
  return params.panoramaChance * share * rowShare / area;
}

fn samplePanorama() -> vec3f {
  let size = params.panorama;
  let rows = size.x * size.y;
  var pick = random();
  var low = 0u;
  var high = size.y - 1u;
  while (low < high) {
    let middle = (low + high) / 2u;
    if (panorama[rows + middle].x > pick) { high = middle; } else { low = middle + 1u; }
  }
  let y = low;
  pick = random();
  low = 0u;
  high = size.x - 1u;
  while (low < high) {
    let middle = (low + high) / 2u;
    if (panorama[y * size.x + middle].w > pick) { high = middle; } else { low = middle + 1u; }
  }
  let u = random2();
  let angle = ((f32(low) + u.x) / f32(size.x) - 0.5 - params.panoramaTurn) * 2.0 * PI;
  let step = PI / f32(size.y);
  let c = mix(cos(f32(y) * step), cos(f32(y + 1u) * step), u.y);
  let s = sqrt(max(0.0, 1.0 - c * c));
  return vec3f(s * sin(angle), c, s * cos(angle));
}

fn sky(d: vec3f) -> vec3f { return skyColor(d) * params.skyBrightness; }

fn skyColor(d: vec3f) -> vec3f {
  if (params.panorama.x > 0u) {
    let p = toPanorama(d) * vec2f(params.panorama) - 0.5;
    let i = vec2i(floor(p));
    let f = fract(p);
    return mix(
      mix(panoramaPixel(i.x, i.y), panoramaPixel(i.x + 1, i.y), f.x),
      mix(panoramaPixel(i.x, i.y + 1), panoramaPixel(i.x + 1, i.y + 1), f.x),
      f.y,
    );
  }
  if (d.y < 0.0) { return mix(params.skyHorizon, params.ground, smoothstep(0.0, 0.08, -d.y)); }
  return mix(params.skyHorizon, params.skyTop, pow(d.y, 0.55));
}

fn sunDensity() -> f32 { return params.sunChance / (2.0 * PI * (1.0 - params.sunCos)); }

/// Chance density with which `sampleLight` picks a direction towards this point on a light.
fn lightDensity(index: u32, ro: vec3f, rd: vec3f, t: f32) -> f32 {
  let chance = normals[index].lightChance * params.lampChance;
  let p = primitives[index];
  if (p.kind == SPHERE) {
    let oc = p.a - ro;
    let s2 = p.b.x * p.b.x / dot(oc, oc);
    if (s2 >= 1.0) { return 0.0; }
    return chance * (1.0 + sqrt(1.0 - s2)) / (2.0 * PI * s2);
  }
  let n = cross(p.b, p.c);
  // |n| is twice the area, and the cosine needs n at unit length, so one factor cancels.
  return chance * 2.0 * t * t / max(abs(dot(n, rd)), 1e-12);
}

struct LightSample { direction: vec3f, distance: f32, radiance: vec3f, pdf: f32 }

fn sampleLight(ro: vec3f) -> LightSample {
  var out = LightSample(vec3f(0.0), 0.0, vec3f(0.0), 0.0);
  let which = random();
  if (which < params.sunChance) {
    out.direction = basis(params.sunDirection) * cone(random2(), 1.0 - params.sunCos);
    out.distance = FAR;
    out.radiance = params.sunRadiance;
    out.pdf = sunDensity();
    return out;
  }
  if (which < params.sunChance + params.panoramaChance) {
    out.direction = samplePanorama();
    out.distance = FAR;
    out.radiance = sky(out.direction);
    out.pdf = panoramaDensity(out.direction);
    return out;
  }
  if (params.lightCount == 0u) { return out; }
  let pick = random();
  var low = 0u;
  var high = params.lightCount - 1u;
  while (low < high) {
    let middle = (low + high) / 2u;
    if (lights[middle].cumulative > pick) { high = middle; } else { low = middle + 1u; }
  }
  let index = lights[low].primitive;
  let p = primitives[index];
  let u = random2();
  if (p.kind == SPHERE) {
    let oc = p.a - ro;
    let d2 = dot(oc, oc);
    let s2 = p.b.x * p.b.x / d2;
    if (s2 >= 1.0) { return out; }
    out.direction = basis(oc / sqrt(d2)) * cone(u, s2 / (1.0 + sqrt(1.0 - s2)));
    let t = hitSphere(p.a, p.b.x, ro, out.direction);
    // A ray at the very rim can slip past through rounding. Use the nearest point instead.
    out.distance = select(t, dot(oc, out.direction), t >= FAR);
  } else {
    let r = sqrt(u.x);
    let to = p.a + p.b * (r * (1.0 - u.y)) + p.c * (r * u.y) - ro;
    out.distance = length(to);
    out.direction = to / out.distance;
  }
  let m = materials[p.material];
  out.radiance = m.color * m.strength;
  out.pdf = lightDensity(index, ro, out.direction, out.distance);
  return out;
}

/// Weight of a sample with density `a` when another method could have found it with density `b`.
fn balance(a: f32, b: f32) -> f32 {
  let r = b / a;
  return 1.0 / (1.0 + r * r);
}

/// Limits rare, very bright samples that would show up as specks.
fn limited(c: vec3f, bounce: u32) -> vec3f {
  if (params.clampTo <= 0.0 || bounce == 0u) { return c; }
  return c * min(1.0, params.clampTo / max(1e-6, max(c.x, max(c.y, c.z))));
}

// --- Paths ---

// The first surface that is not a mirror or clear glass. Those show other surfaces, not themselves.
var<private> seen: Guide;
var<private> seenYet: bool;

fn note(albedo: vec3f, normal: vec3f, depth: f32) {
  if (seenYet) { return; }
  seenYet = true;
  seen = Guide(albedo, 0.0, normal, depth);
}

fn radiance(origin: vec3f, direction: vec3f) -> vec3f {
  var ro = origin;
  var rd = direction;
  var total = vec3f(0.0);
  var carried = vec3f(1.0);
  // Density of the last bounce. 0 means light sampling could not have found this direction.
  var density = 0.0;
  var absorb = vec3f(0.0);
  var wavelength = -1.0;
  var travelled = 0.0;
  var tint = vec3f(1.0);
  seenYet = false;
  seen = Guide(vec3f(1.0), 0.0, vec3f(0.0), 1000.0);

  for (var bounce = 0u; ; bounce++) {
    let hit = trace(ro, rd, FAR, false);
    if (hit.t >= FAR) {
      note(tint, vec3f(0.0), 1000.0);
      var light = sky(rd);
      if (density > 0.0 && params.panoramaChance > 0.0) {
        light *= balance(density, panoramaDensity(rd));
      }
      if (params.sunChance > 0.0 && dot(rd, params.sunDirection) >= params.sunCos) {
        light += params.sunRadiance * select(1.0, balance(density, sunDensity()), density > 0.0);
      }
      total += limited(carried * light, bounce);
      break;
    }

    let prim = primitives[hit.primitive];
    let shape = normals[hit.primitive];
    var m = materials[prim.material];
    let p = ro + rd * hit.t;
    let dimmed = exp(-absorb * hit.t);
    carried *= dimmed;
    tint *= dimmed;
    travelled += hit.t;

    if (m.kind == LIGHT) {
      note(tint, vec3f(0.0), travelled);
      var w = 1.0;
      if (density > 0.0) { w = balance(density, lightDensity(hit.primitive, ro, rd, hit.t)); }
      total += limited(carried * m.color * m.strength * w, bounce);
      break;
    }
    if (bounce >= params.maxBounces) { break; }

    var flat_: vec3f;
    var n: vec3f;
    if (prim.kind == SPHERE) {
      flat_ = normalize(p - prim.a);
      n = flat_;
    } else {
      flat_ = normalize(cross(prim.b, prim.c));
      n = normalize(shape.n0 * (1.0 - hit.u - hit.v) + shape.n1 * hit.u + shape.n2 * hit.v);
      let uv = textureUv(hit.primitive, hit.u, hit.v);
      if (m.normalMap >= 0) { n = bumped(n, prim, shape, m, uv); }
      if (m.colorMap >= 0) {
        m.color *= textureSampleLevel(colorTextures, repeating, uv, m.colorMap, 0.0).rgb;
      }
      if (m.surfaceMap >= 0) {
        let surface = textureSampleLevel(dataTextures, repeating, uv, m.surfaceMap, 0.0);
        m.roughness *= surface.g;
        m.metalness *= surface.b;
      }
      if (m.glowMap >= 0) {
        m.glow *= textureSampleLevel(colorTextures, repeating, uv, m.glowMap, 0.0).rgb;
      }
    }
    let outside = dot(rd, flat_) < 0.0;
    if (!outside) { flat_ = -flat_; }
    if (dot(n, flat_) < 0.0) { n = -n; }
    // A smoothed normal can point away from the viewer near an edge. Use the true one there.
    if (dot(n, rd) >= 0.0) { n = flat_; }

    // Nothing aims at glowing surfaces, so all of their light counts here.
    total += limited(carried * m.glow, bounce);
    // A surface that is partly metal acts as metal for a matching share of the paths.
    if (m.kind == PLASTIC && m.metalness > 0.0 && random() < m.metalness) { m.kind = METAL; }

    // A smoothed or bumped normal can mirror the view into the surface, which would look black.
    // Tilt it just enough for the reflection to clear the surface.
    if (m.kind != GLASS) {
      let mirrored = reflect(rd, n);
      let height = dot(mirrored, flat_);
      if (height < 0.01) { n = normalize(normalize(mirrored + flat_ * (0.01 - height)) - rd); }
    }

    let frame = basis(n);
    let wo = -rd * frame;
    let alpha = m.roughness * m.roughness;

    if (m.kind == GLASS) {
      var ior = m.ior;
      if (m.dispersion > 0.0) {
        if (wavelength < 0.0) {
          wavelength = random();
          carried *= spectrum(wavelength);
        }
        ior += m.dispersion * (0.5 - wavelength);
      }
      let eta = select(ior, 1.0 / ior, outside);
      var h = vec3f(0.0, 0.0, 1.0);
      if (m.roughness >= SMOOTH) {
        h = facet(wo, alpha, random2());
        note(tint, n, travelled);
      }
      let c = dot(wo, h);
      var wi: vec3f;
      if (random() < fresnel(c, eta)) {
        wi = reflect(-wo, h);
        if (wi.z <= 0.0) { break; }
      } else {
        wi = refract(-wo, h, eta);
        if (wi.z >= 0.0) { break; }
      }
      if (m.roughness >= SMOOTH) { carried /= 1.0 + smith(wi, alpha); }
      rd = normalize(frame * wi);
      let inside = (dot(rd, flat_) < 0.0) == outside;
      absorb = select(vec3f(0.0), -log(clamp(m.color, vec3f(1e-4), vec3f(1.0))), inside);
      ro = leave(p, flat_, rd);
      density = 0.0;
    } else {
      var s = Surface(m.kind, m.color, alpha);
      if (m.checker > 0.0) {
        let cell = vec2i(floor(p.xz / m.checker));
        if (((cell.x + cell.y) & 1) != 0) { s.color = m.color2; }
      }
      if (m.kind == METAL && m.roughness < SMOOTH) {
        let mirrored = schlick(s.color, wo.z);
        carried *= mirrored;
        tint *= mirrored;
        rd = normalize(frame * vec3f(-wo.xy, wo.z));
        density = 0.0;
      } else {
        note(tint * s.color, n, travelled);
        s.alpha = max(alpha, 0.0016);
        if (params.sampleLights != 0u) {
          let from_ = leave(p, flat_, flat_);
          let light = sampleLight(from_);
          if (light.pdf > 0.0 && dot(light.direction, flat_) > 0.0) {
            let f = evaluate(s, wo, light.direction * frame);
            if (f.w > 0.0) {
              let limit = light.distance * 0.9995;
              if (trace(from_, light.direction, limit, true).t >= limit) {
                let w = balance(light.pdf, f.w) / light.pdf;
                total += limited(carried * f.xyz * light.radiance * w, bounce + 1u);
              }
            }
          }
        }
        let wi = sampleSurface(s, wo);
        let f = evaluate(s, wo, wi);
        if (f.w <= 0.0) { break; }
        carried *= f.xyz / f.w;
        rd = normalize(frame * wi);
        density = select(0.0, f.w, params.sampleLights != 0u);
      }
      if (dot(rd, flat_) <= 0.0) { break; }
      ro = leave(p, flat_, rd);
    }

    // Russian roulette: drop dim paths at random, and make the survivors brighter to compensate.
    if (bounce >= 3u) {
      let keep = min(0.97, max(carried.x, max(carried.y, carried.z)));
      if (random() >= keep) { break; }
      carried /= keep;
    }
  }
  return total;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.size.x || id.y >= params.size.y) { return; }
  let index = id.y * params.size.x + id.x;
  rng = hash(index ^ hash(params.seed));

  var sum = vec3f(0.0);
  var guide = Guide(vec3f(0.0), 0.0, vec3f(0.0), 0.0);
  for (var i = 0u; i < params.samples; i++) {
    let jitter = random2() + random2() - 0.5;
    let uv = (vec2f(id.xy) + jitter) / vec2f(params.size) * 2.0 - 1.0;
    let through = params.forward
      + params.right * (uv.x * params.tanHalfFov * params.aspect)
      - params.up * (uv.y * params.tanHalfFov);
    let lens = disk(random2()) * params.lensRadius;
    let offset = params.right * lens.x + params.up * lens.y;
    let c = radiance(params.origin + offset, normalize(through * params.focus - offset));
    // One broken sample would otherwise leave a black or white pixel for good.
    if (all(c >= vec3f(0.0)) && all(c < vec3f(1e9))) {
      sum += c;
      let l = luminance(c);
      guide.squares += l * l;
    }
    guide.albedo += seen.albedo;
    guide.normal += seen.normal;
    guide.depth += seen.depth;
  }
  if (params.restart == 0u) {
    let before = guides[index];
    guide.albedo += before.albedo;
    guide.squares += before.squares;
    guide.normal += before.normal;
    guide.depth += before.depth;
  }
  guides[index] = guide;
  let before = select(accumulated[index], vec4f(0.0), params.restart != 0u);
  accumulated[index] = before + vec4f(sum, f32(params.samples));
}
