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
  maxBounces: u32, restart: u32, pad0: u32, pad1: u32,
}

struct Node { lo: vec3f, first: u32, hi: vec3f, count: u32 }

// Sphere: a = center, b.x = radius. Triangle: a = corner, b and c = edges.
struct Primitive { a: vec3f, kind: u32, b: vec3f, material: u32, c: vec3f, pad: u32 }

// The chance that a light is picked sits beside the first normal. It is 0 for everything else.
struct Normals { n0: vec3f, lightChance: f32, n1: vec3f, pad1: f32, n2: vec3f, pad2: f32 }

struct Material {
  color: vec3f, kind: u32,
  color2: vec3f, checker: f32,
  roughness: f32, ior: f32, dispersion: f32, strength: f32,
  pad: vec4f,
}

struct Light { primitive: u32, cumulative: f32, chance: f32, pad: f32 }

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> accumulated: array<vec4f>;
@group(0) @binding(2) var<storage, read> nodes: array<Node>;
@group(0) @binding(3) var<storage, read> primitives: array<Primitive>;
@group(0) @binding(4) var<storage, read> normals: array<Normals>;
@group(0) @binding(5) var<storage, read> materials: array<Material>;
@group(0) @binding(6) var<storage, read> lights: array<Light>;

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
