import { describe, expect, it } from 'vitest';
import { cross, dot, sub, type Vec3 } from '../src/math/vec3';
import { bounds, box, diamond, torusKnot, type Mesh } from '../src/scene/mesh';
import { parseObj, standOnFloor } from '../src/scene/obj';

/** Glass only works when a mesh has no holes and all faces point outwards. */
describe.each<[string, () => Mesh]>([
  ['box', box],
  ['diamond', diamond],
  ['torusKnot', () => torusKnot(2, 3, 1, 0.3, 64, 8)],
])('%s', (_, make) => {
  const { positions, indices, normals } = make();
  const faces = Array.from({ length: indices.length / 3 }, (_, i) =>
    indices.slice(i * 3, i * 3 + 3),
  );

  it('is closed, with every edge shared by two faces in opposite directions', () => {
    const edges = new Map<string, number>();
    for (const [a, b, c] of faces)
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ])
        edges.set(`${p}-${q}`, (edges.get(`${p}-${q}`) ?? 0) + 1);
    for (const [edge, times] of edges) {
      expect(times).toBe(1);
      expect(edges.get(edge.split('-').reverse().join('-'))).toBe(1);
    }
  });

  it('points outwards', () => {
    // The signed volume is positive only when the faces wind the right way.
    const volume = faces.reduce((sum, [a, b, c]) => {
      return sum + dot(positions[a], cross(positions[b], positions[c])) / 6;
    }, 0);
    expect(volume).toBeGreaterThan(0.1);
    if (!normals) return;
    for (const [a, b, c] of faces) {
      const face = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
      expect(dot(face, normals[a])).toBeGreaterThan(0);
    }
  });
});

describe('parseObj', () => {
  const square = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n';

  it('splits larger faces into triangles', () => {
    expect(parseObj(`${square}f 1 2 3 4`).indices).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('reads texture and normal slots, negative indices and Windows line ends', () => {
    const mesh = parseObj(`# comment\r\n${square}vt 0 0\r\nf 1/1/1 2//1 3/1\r\nf -4 -2 -1\r\n`);
    expect(mesh.indices).toEqual([0, 1, 2, 0, 2, 3]);
    expect(mesh.normals?.[0]).toEqual([0, 0, 1]);
  });

  it.each([
    ['no faces', square],
    ['not there', `${square}f 1 2 9`],
    ['not there', `${square}f 1 2 0`],
    ['broken vertex', 'v 0 nope 0\nf 1 1 1'],
  ])('explains a file with %s', (message, text) => {
    expect(() => parseObj(text)).toThrow(message);
  });
});

describe('standOnFloor', () => {
  it('rests the model on the floor at the requested size, ignoring loose points', () => {
    const loose: Vec3 = [900, 900, 900];
    const mesh = parseObj(`v 10 5 10\nv 14 5 10\nv 10 7 10\nv ${loose.join(' ')}\nf 1 2 3`);
    const { min, max } = bounds(standOnFloor([mesh], 2)[0].positions.slice(0, 3));
    expect(min).toEqual([-1, 0, 0]);
    expect(max).toEqual([1, 1, 0]);
  });
});
