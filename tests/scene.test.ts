import { describe, expect, it } from 'vitest';
import { add, dot, length, scale, type Vec3 } from '../src/math/vec3';
import { cameraFrame, cameraRay, orbit, pan, zoom } from '../src/scene/camera';
import { rotate, SceneBuilder } from '../src/scene/builder';
import { SCENES } from '../src/scene/library';
import { packScene } from '../src/scene/pack';
import type { CameraState } from '../src/scene/types';

const camera: CameraState = {
  target: [1, 2, 3],
  distance: 5,
  yaw: 0.7,
  pitch: 0.3,
  fov: 40,
  aperture: 0,
  focus: 5,
};
const expectClose = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe('camera', () => {
  it('looks at its target through the middle of the image', () => {
    const { origin } = cameraFrame(camera);
    expectClose(add(origin, scale(cameraRay(camera, 0.5, 0.5, 2), 5)), camera.target);
  });

  it('has the top left of the image up and to the left', () => {
    const { right, up } = cameraFrame(camera);
    const ray = cameraRay(camera, 0, 0, 1.5);
    expect(dot(ray, right)).toBeLessThan(0);
    expect(dot(ray, up)).toBeGreaterThan(0);
  });

  it('never tips over the top', () => {
    const { right, up } = cameraFrame(orbit(camera, 0, 100));
    expect(length(right)).toBeCloseTo(1);
    expect(up[1]).toBeGreaterThan(0);
  });

  it('keeps the same spot in focus while zooming', () => {
    const closer = zoom(camera, 0.5);
    expect(closer.distance).toBe(2.5);
    expect(closer.focus).toBe(2.5);
  });

  it('pans the target with the pointer', () => {
    const { right } = cameraFrame(camera);
    const moved = pan(camera, 0.1, 0);
    expect(dot(add(moved.target, scale(camera.target, -1)), right)).toBeLessThan(0);
  });
});

describe('SceneBuilder', () => {
  it('rotates counter-clockwise around each axis', () => {
    expectClose(rotate([0, 1, 0], [90, 0, 0]), [0, 0, 1]);
    expectClose(rotate([0, 0, 1], [0, 90, 0]), [1, 0, 0]);
    expectClose(rotate([1, 0, 0], [0, 0, 90]), [0, 1, 0]);
  });

  it('faces a quad along u × v', () => {
    const b = new SceneBuilder().quad([0, 0, 0], [1, 0, 0], [0, 1, 0], 0);
    for (const p of b.primitives)
      if (p.type === 'triangle') expect(p.normals[0]).toEqual([0, 0, 1]);
  });
});

describe('packScene', () => {
  it('gives lights a chance that matches their share of the power', () => {
    const b = new SceneBuilder();
    const dim = b.material('Dim', 'light', [1, 1, 1], { strength: 1 });
    const bright = b.material('Bright', 'light', [1, 1, 1], { strength: 3 });
    const wall = b.material('Wall', 'matte', [1, 1, 1]);
    b.sphere([0, 0, 0], 1, dim).sphere([5, 0, 0], 1, bright).sphere([9, 0, 0], 1, wall);
    const packed = packScene(b.build('Test', {}, {}));
    const f = new Float32Array(packed.lights);
    expect(packed.lightCount).toBe(2);
    expect([f[2], f[6]].sort()).toEqual([0.25, 0.75]);
    expect(f[5]).toBe(1);
    const chances = new Float32Array(packed.normals);
    expect(chances[3] + chances[15] + chances[27]).toBe(1);
  });

  it.each(Object.entries(SCENES))('packs "%s" without broken numbers', (_, make) => {
    const scene = make();
    const packed = packScene(scene);
    expect(packed.primitives.byteLength).toBe(scene.primitives.length * 48);
    expect(packed.normals.byteLength).toBe(scene.primitives.length * 48);
    for (const buffer of [packed.nodes, packed.normals, packed.materials])
      expect(new Float32Array(buffer).every(Number.isFinite)).toBe(true);
    for (const p of scene.primitives) expect(scene.materials[p.material]).toBeDefined();
  });
});
