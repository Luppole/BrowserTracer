import { describe, expect, it } from 'vitest';
import { normalize, type Vec3 } from '../src/math/vec3';
import { seededRandom } from '../src/math/random';
import { buildBvh, MAX_DEPTH, primitiveBounds } from '../src/scene/bvh';
import { intersectPrimitive, intersectScene } from '../src/scene/intersect';
import { SCENES } from '../src/scene/library';
import type { Primitive, Sphere } from '../src/scene/types';

const sphere = (center: Vec3, radius = 0.1): Sphere => ({
  type: 'sphere',
  center,
  radius,
  material: 0,
});

describe('buildBvh', () => {
  it.each(Object.entries(SCENES))('keeps every object of "%s" in exactly one leaf', (_, make) => {
    const { primitives } = make();
    const bvh = buildBvh(primitives);
    expect([...bvh.order].sort((a, b) => a - b)).toEqual(primitives.map((_, i) => i));
    const seen = new Array<number>(primitives.length).fill(0);
    const box = new Float32Array(6);
    for (let n = 0; n < bvh.nodeCount; n++) {
      for (let i = 0; i < bvh.count[n]; i++) {
        const at = bvh.first[n] + i;
        seen[at]++;
        primitiveBounds(primitives[bvh.order[at]], box, 0);
        for (let k = 0; k < 3; k++) {
          expect(box[k]).toBeGreaterThanOrEqual(bvh.boxes[n * 6 + k]);
          expect(box[k + 3]).toBeLessThanOrEqual(bvh.boxes[n * 6 + 3 + k]);
        }
      }
    }
    expect(seen.every((times) => times === 1)).toBe(true);
  });

  it('stays within the depth of the shader stack for lopsided scenes', () => {
    const shrinking = Array.from({ length: 3000 }, (_, i) => sphere([2 ** (-i / 8), 0, 0], 1e-5));
    const identical = Array.from({ length: 3000 }, () => sphere([1, 2, 3]));
    for (const primitives of [shrinking, identical])
      expect(buildBvh(primitives).depth).toBeLessThan(MAX_DEPTH);
  });

  it('refuses an empty scene', () => {
    expect(() => buildBvh([])).toThrow('at least one');
  });
});

describe('intersectScene', () => {
  const bruteForce = (primitives: Primitive[], o: Vec3, d: Vec3) =>
    Math.min(...primitives.map((p) => intersectPrimitive(p, o, d)));

  it.each(Object.entries(SCENES))(
    'finds the same hits as testing everything in "%s"',
    (_, make) => {
      const { primitives } = make();
      const bvh = buildBvh(primitives);
      const random = seededRandom(1);
      const signed = (size: number) => (random() - 0.5) * 2 * size;
      let hits = 0;
      for (let i = 0; i < 300; i++) {
        const origin: Vec3 = [signed(4), random() * 4, signed(4)];
        const direction = normalize([signed(1), signed(1), signed(1)]);
        const expected = bruteForce(primitives, origin, direction);
        const found = intersectScene(bvh, primitives, origin, direction);
        if (expected === Infinity) expect(found).toBeNull();
        else {
          hits++;
          expect(found?.distance).toBeCloseTo(expected, 9);
        }
      }
      expect(hits).toBeGreaterThan(20);
    },
  );

  it('handles rays that run along an axis', () => {
    const primitives = [sphere([0, 0, -5], 1), sphere([0, 0, -9], 1)];
    const hit = intersectScene(buildBvh(primitives), primitives, [0, 0, 0], [0, 0, -1]);
    expect(hit).toEqual({ distance: 4, primitive: 0 });
  });

  it('hits the far side from inside a sphere', () => {
    expect(intersectPrimitive(sphere([0, 0, 0], 2), [0, 0, 0], [1, 0, 0])).toBe(2);
  });
});
