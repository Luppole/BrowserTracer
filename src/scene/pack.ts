import { cross, length, sub } from '../math/vec3';
import { buildBvh, type Bvh } from './bvh';
import { MATERIAL_KINDS, type Material, type Scene, type Sphere, type Triangle } from './types';

/** Scene data laid out exactly as the structs in `pathtracer.wgsl` expect it. */
export interface PackedScene {
  nodes: ArrayBuffer;
  primitives: ArrayBuffer;
  normals: ArrayBuffer;
  materials: ArrayBuffer;
  lights: ArrayBuffer;
  lightCount: number;
}

const triangleArea = ({ positions: [a, b, c] }: Triangle) =>
  length(cross(sub(b, a), sub(c, a))) / 2;
const sphereArea = ({ radius }: Sphere) => 4 * Math.PI * radius * radius;

export function packMaterials(materials: readonly Material[]): ArrayBuffer {
  const buffer = new ArrayBuffer(Math.max(1, materials.length) * 64);
  const f = new Float32Array(buffer);
  const u = new Uint32Array(buffer);
  materials.forEach((m, i) => {
    const at = i * 16;
    f.set(m.color, at);
    u[at + 3] = MATERIAL_KINDS.indexOf(m.kind);
    f.set(m.color2 ?? m.color, at + 4);
    f[at + 7] = m.checker ?? 0;
    f[at + 8] = m.roughness;
    f[at + 9] = m.ior;
    f[at + 10] = m.dispersion;
    f[at + 11] = m.strength;
  });
  return buffer;
}

export function packScene(scene: Scene, bvh: Bvh = buildBvh(scene.primitives)): PackedScene {
  const nodes = new ArrayBuffer(bvh.nodeCount * 32);
  const nf = new Float32Array(nodes);
  const nu = new Uint32Array(nodes);
  for (let i = 0; i < bvh.nodeCount; i++) {
    nf.set(bvh.boxes.subarray(i * 6, i * 6 + 3), i * 8);
    nu[i * 8 + 3] = bvh.first[i];
    nf.set(bvh.boxes.subarray(i * 6 + 3, i * 6 + 6), i * 8 + 4);
    nu[i * 8 + 7] = bvh.count[i];
  }

  const n = scene.primitives.length;
  const primitives = new ArrayBuffer(n * 48);
  const pf = new Float32Array(primitives);
  const pu = new Uint32Array(primitives);
  const normals = new Float32Array(n * 12);
  const lights: { index: number; power: number }[] = [];
  bvh.order.forEach((source, i) => {
    const p = scene.primitives[source];
    const at = i * 12;
    pu[at + 7] = p.material;
    if (p.type === 'sphere') {
      pf.set(p.center, at);
      pu[at + 3] = 1;
      pf[at + 4] = p.radius;
    } else {
      pf.set(p.positions[0], at);
      pf.set(sub(p.positions[1], p.positions[0]), at + 4);
      pf.set(sub(p.positions[2], p.positions[0]), at + 8);
      p.normals.forEach((normal, k) => normals.set(normal, at + k * 4));
    }
    const m = scene.materials[p.material];
    if (m.kind === 'light') {
      const size = p.type === 'sphere' ? sphereArea(p) : triangleArea(p);
      const power = size * m.strength * Math.max(...m.color);
      if (power > 0) lights.push({ index: i, power });
    }
  });

  // Brighter and larger lights are picked more often. The shader looks a light up by its running
  // total, and reads the chance that it was picked from the spare slot beside the first normal.
  const total = lights.reduce((sum, l) => sum + l.power, 0);
  const packedLights = new ArrayBuffer(Math.max(1, lights.length) * 16);
  const lf = new Float32Array(packedLights);
  const lu = new Uint32Array(packedLights);
  let running = 0;
  lights.forEach(({ index, power }, i) => {
    running += power;
    lu[i * 4] = index;
    lf[i * 4 + 1] = running / total;
    lf[i * 4 + 2] = power / total;
    normals[index * 12 + 3] = power / total;
  });

  return {
    nodes,
    primitives,
    normals: normals.buffer,
    materials: packMaterials(scene.materials),
    lights: packedLights,
    lightCount: lights.length,
  };
}
