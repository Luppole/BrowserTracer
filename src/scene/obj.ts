import { add, cross, normalize, sub, type Vec3 } from '../math/vec3';
import { bounds, type Mesh } from './mesh';

export const MAX_TRIANGLES = 500_000;

/**
 * Reads the geometry of a Wavefront OBJ file. Faces with more than three corners are split into
 * triangles. Normals are smoothed from the faces, and materials in the file are ignored.
 */
export function parseObj(text: string): Mesh {
  const positions: Vec3[] = [];
  const indices: number[] = [];
  for (const line of text.split('\n')) {
    const [tag, ...fields] = line.trim().split(/\s+/);
    if (tag === 'v') {
      const [x, y, z] = fields.map(Number);
      if (![x, y, z].every(Number.isFinite)) throw new Error('The file has a broken vertex line.');
      positions.push([x, y, z]);
    } else if (tag === 'f') {
      const corners = fields.map((field) => {
        const index = parseInt(field, 10);
        const resolved = index < 0 ? positions.length + index : index - 1;
        if (!positions[resolved]) throw new Error('A face points to a vertex that is not there.');
        return resolved;
      });
      for (let i = 2; i < corners.length; i++) indices.push(corners[0], corners[i - 1], corners[i]);
      if (indices.length / 3 > MAX_TRIANGLES)
        throw new Error(`The model has more than ${MAX_TRIANGLES.toLocaleString('en')} triangles.`);
    }
  }
  if (!indices.length) throw new Error('The file has no faces.');
  return { positions, normals: smoothNormals(positions, indices), indices };
}

function smoothNormals(positions: Vec3[], indices: number[]): Vec3[] {
  const sums: Vec3[] = positions.map(() => [0, 0, 0]);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    // The cross product is proportional to the face's area, which is the weighting we want.
    const n = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
    for (const v of [a, b, c]) sums[v] = add(sums[v], n);
  }
  return sums.map(normalize);
}

/** Scales and moves meshes together, so that they stand on the floor, `size` across the longest side. */
export function standOnFloor<T extends Mesh[]>(meshes: T, size: number): T {
  const used = meshes.flatMap((m) => [...new Set(m.indices)].map((i) => m.positions[i]));
  const { min, max } = bounds(used);
  const s = size / (Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1);
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const move = (p: Vec3): Vec3 => [(p[0] - cx) * s, (p[1] - min[1]) * s, (p[2] - cz) * s];
  return meshes.map((mesh) => ({ ...mesh, positions: mesh.positions.map(move) })) as T;
}
