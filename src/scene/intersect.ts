import { cross, dot, sub, type Vec3 } from '../math/vec3';
import type { Bvh } from './bvh';
import type { Primitive } from './types';

export interface Hit {
  distance: number;
  primitive: number;
}

const EPSILON = 1e-5;

/** Distance along the ray to a primitive, or Infinity. `direction` must be a unit vector. */
export function intersectPrimitive(p: Primitive, origin: Vec3, direction: Vec3): number {
  if (p.type === 'sphere') {
    const oc = sub(p.center, origin);
    const b = dot(oc, direction);
    const disc = p.radius * p.radius - (dot(oc, oc) - b * b);
    if (disc < 0) return Infinity;
    const root = Math.sqrt(disc);
    if (b - root > EPSILON) return b - root;
    return b + root > EPSILON ? b + root : Infinity;
  }
  const e1 = sub(p.positions[1], p.positions[0]);
  const e2 = sub(p.positions[2], p.positions[0]);
  const h = cross(direction, e2);
  const det = dot(e1, h);
  if (det === 0) return Infinity;
  const s = sub(origin, p.positions[0]);
  const u = dot(s, h) / det;
  const q = cross(s, e1);
  const v = dot(direction, q) / det;
  if (u < 0 || v < 0 || u + v > 1) return Infinity;
  const t = dot(e2, q) / det;
  return t > EPSILON ? t : Infinity;
}

/** Closest hit, found on the CPU. Used for clicking on objects. */
export function intersectScene(
  bvh: Bvh,
  primitives: readonly Primitive[],
  origin: Vec3,
  direction: Vec3,
): Hit | null {
  let best: Hit | null = null;
  const stack = [0];
  while (stack.length) {
    const node = stack.pop()!;
    if (!hitsBox(bvh.boxes, node * 6, origin, direction, best?.distance ?? Infinity)) continue;
    if (bvh.count[node] === 0) {
      stack.push(bvh.first[node], bvh.first[node] + 1);
      continue;
    }
    for (let i = 0; i < bvh.count[node]; i++) {
      const primitive = bvh.order[bvh.first[node] + i];
      const distance = intersectPrimitive(primitives[primitive], origin, direction);
      if (distance < (best?.distance ?? Infinity)) best = { distance, primitive };
    }
  }
  return best;
}

function hitsBox(boxes: Float32Array, at: number, o: Vec3, d: Vec3, limit: number): boolean {
  let near = 0;
  let far = limit;
  for (let k = 0; k < 3; k++) {
    if (d[k] === 0) {
      if (o[k] < boxes[at + k] || o[k] > boxes[at + k + 3]) return false;
      continue;
    }
    const a = (boxes[at + k] - o[k]) / d[k];
    const b = (boxes[at + k + 3] - o[k]) / d[k];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  // The boxes are stored as 32-bit floats, so leave a little room for rounding.
  return near <= far * (1 + 1e-6) + 1e-6;
}
