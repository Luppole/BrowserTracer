import { add, cross, normalize, scale, sub, type Vec3 } from '../math/vec3';

/** Position on a texture. */
export type Uv = readonly [number, number];

export interface Mesh {
  positions: Vec3[];
  /** Present for smooth meshes, one per position. Flat meshes leave it out. */
  normals?: Vec3[];
  /** One per position, when the mesh has textures. */
  uvs?: Uv[];
  /** Three indices per triangle, counter-clockwise seen from outside. */
  indices: number[];
}

export function box(): Mesh {
  const positions: Vec3[] = [];
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) positions.push([x, y, z]);
  const faces = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  return { positions, indices: faces.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) };
}

/** A tube that follows a (p, q) torus knot. */
export function torusKnot(p = 2, q = 3, radius = 1, tube = 0.3, segments = 256, sides = 24): Mesh {
  const curve = (t: number): Vec3 => {
    const r = radius * (2 + Math.cos(q * t)) * 0.5;
    return [r * Math.cos(p * t), r * Math.sin(p * t), radius * Math.sin(q * t) * 0.5];
  };
  const positions: Vec3[] = [];
  const normals: Vec3[] = [];
  const indices: number[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const here = curve(t);
    const ahead = curve(t + 0.01);
    const tangent = sub(ahead, here);
    const binormal = normalize(cross(tangent, add(ahead, here)));
    const normal = normalize(cross(binormal, tangent));
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const out = add(scale(normal, Math.cos(a)), scale(binormal, Math.sin(a)));
      positions.push(add(here, scale(out, tube)));
      normals.push(normalize(out));
      const nextRing = ((i + 1) % segments) * sides;
      const nextSide = (j + 1) % sides;
      const v00 = i * sides + j;
      const v01 = i * sides + nextSide;
      const v10 = nextRing + j;
      const v11 = nextRing + nextSide;
      indices.push(v00, v11, v10, v00, v01, v11);
    }
  }
  return { positions, normals, indices };
}

/** A simplified brilliant-cut diamond, one unit in radius, pointing down. */
export function diamond(): Mesh {
  const ring = (count: number, radius: number, y: number, turn: number): Vec3[] =>
    Array.from({ length: count }, (_, i) => {
      const a = ((i + turn) / count) * Math.PI * 2;
      return [radius * Math.cos(a), y, radius * Math.sin(a)];
    });
  const table = ring(8, 0.56, 0.34, 0);
  const crown = ring(8, 0.8, 0.2, 0.5);
  const girdle = ring(16, 1, 0, 0);
  const culet: Vec3 = [0, -0.86, 0];
  const center: Vec3 = [0, 0.34, 0];
  const positions = [...table, ...crown, ...girdle, culet, center];
  const T = (i: number) => i % 8;
  const C = (i: number) => 8 + (i % 8);
  const G = (i: number) => 16 + (i % 16);
  const indices: number[] = [];
  for (let i = 0; i < 8; i++) {
    indices.push(33, T(i + 1), T(i));
    indices.push(T(i), T(i + 1), C(i));
    indices.push(T(i + 1), C(i + 1), G(2 * i + 2));
    indices.push(T(i + 1), G(2 * i + 2), C(i));
    indices.push(C(i), G(2 * i + 1), G(2 * i));
    indices.push(C(i), G(2 * i + 2), G(2 * i + 1));
  }
  for (let i = 0; i < 16; i++) indices.push(32, G(i), G(i + 1));
  return { positions, indices };
}

/** Axis-aligned bounds of a list of points. */
export function bounds(points: readonly Vec3[]): { min: Vec3; max: Vec3 } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  return { min: lo as unknown as Vec3, max: hi as unknown as Vec3 };
}
