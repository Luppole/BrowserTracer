import { seededRandom } from '../math/random';
import type { Vec3 } from '../math/vec3';
import { SceneBuilder } from './builder';
import { box, diamond, torusKnot, type Mesh } from './mesh';
import { studio } from './panorama';
import type { Textures } from '../gpu/textures';
import type { Material, Scene } from './types';

const FLOOR = 60;

function floor(b: SceneBuilder, material: number): void {
  b.quad([-FLOOR, 0, FLOOR], [2 * FLOOR, 0, 0], [0, 0, -2 * FLOOR], material);
}

const dusk = {
  top: [0.1, 0.19, 0.42] as Vec3,
  horizon: [0.95, 0.62, 0.42] as Vec3,
  ground: [0.16, 0.12, 0.11] as Vec3,
  sunColor: [1, 0.72, 0.45] as Vec3,
};

function knot(): Scene {
  const b = new SceneBuilder();
  const ground = b.material('Floor', 'plastic', [0.42, 0.4, 0.38], {
    roughness: 0.32,
    color2: [0.1, 0.11, 0.13],
    checker: 1,
  });
  const gold = b.material('Gold knot', 'metal', [1, 0.71, 0.29], { roughness: 0.16 });
  const glass = b.material('Glass ball', 'glass', [0.97, 0.99, 0.98], { ior: 1.5 });
  const red = b.material('Red ball', 'plastic', [0.62, 0.035, 0.03], { roughness: 0.12 });
  const mirror = b.material('Mirror ball', 'metal', [0.93, 0.94, 0.95]);
  const clay = b.material('Clay ball', 'matte', [0.12, 0.3, 0.33]);
  floor(b, ground);
  b.mesh(torusKnot(2, 3, 1, 0.27, 320, 32), gold, { position: [0, 1.72, 0], rotation: [0, 20, 0] });
  b.sphere([2.25, 0.8, 1.15], 0.8, glass);
  b.sphere([-2.3, 0.7, 0.9], 0.7, red);
  b.sphere([-1.7, 1, -2.4], 1, mirror);
  b.sphere([0.75, 0.38, 2.05], 0.38, clay);
  b.sphere([2.9, 0.62, -1.9], 0.62, clay);
  return b.build(
    'Golden hour',
    { ...dusk, sunElevation: 24, sunAzimuth: 62, sunStrength: 3.4, sunSize: 3 },
    {
      target: [0, 1.25, 0],
      distance: 9.6,
      yaw: 0.28,
      pitch: 0.17,
      fov: 34,
      aperture: 0.06,
      focus: 9,
    },
    { exposure: 0.4 },
  );
}

function cornell(): Scene {
  const b = new SceneBuilder();
  const white = b.material('White walls', 'matte', [0.73, 0.73, 0.73]);
  const red = b.material('Red wall', 'matte', [0.63, 0.065, 0.05]);
  const green = b.material('Green wall', 'matte', [0.14, 0.45, 0.091]);
  const lamp = b.material('Ceiling lamp', 'light', [1, 0.78, 0.5], { strength: 17 });
  const block = b.material('Tall block', 'matte', [0.73, 0.73, 0.73]);
  const glass = b.material('Glass ball', 'glass', [1, 1, 1], { ior: 1.5 });
  b.quad([-1, 0, 1], [2, 0, 0], [0, 0, -2], white);
  b.quad([-1, 2, -1], [2, 0, 0], [0, 0, 2], white);
  b.quad([-1, 0, -1], [2, 0, 0], [0, 2, 0], white);
  b.quad([-1, 0, 1], [0, 0, -2], [0, 2, 0], red);
  b.quad([1, 0, -1], [0, 0, 2], [0, 2, 0], green);
  b.quad([-0.3, 1.998, -0.3], [0.6, 0, 0], [0, 0, 0.6], lamp);
  b.mesh(box(), block, {
    position: [-0.36, 0.6, -0.34],
    scale: [0.58, 1.2, 0.58],
    rotation: [0, 18, 0],
  });
  b.sphere([0.42, 0.37, 0.3], 0.37, glass);
  return b.build(
    'Cornell box',
    {},
    { target: [0, 1, 0], distance: 4.6, pitch: 0, fov: 32, focus: 4.6 },
    { bounces: 10 },
  );
}

function diamonds(): Scene {
  const b = new SceneBuilder();
  const table = b.material('Table', 'plastic', [0.035, 0.037, 0.045], { roughness: 0.22 });
  const gem = b.material('Diamonds', 'glass', [1, 1, 1], { ior: 2.42, dispersion: 0.16 });
  const pink = b.material('Pink diamond', 'glass', [0.97, 0.55, 0.68], {
    ior: 2.42,
    dispersion: 0.16,
  });
  const warm = b.material('Warm lamp', 'light', [1, 0.74, 0.5], { strength: 16 });
  const cool = b.material('Cool lamp', 'light', [0.55, 0.75, 1], { strength: 14 });
  const strip = b.material('Strip lamp', 'light', [1, 1, 1], { strength: 9 });
  floor(b, table);
  // Resting on the edge of the girdle and the point, like a loose stone on a table.
  const tilt = (Math.atan2(0.86, 1) * 180) / Math.PI;
  const rest = 0.86 * Math.cos((tilt * Math.PI) / 180);
  const put = (x: number, z: number, size: number, turn: number, material: number) =>
    b.mesh(diamond(), material, {
      position: [x, rest * size, z],
      scale: size,
      rotation: [tilt, turn, 0],
    });
  put(0, 0, 1, 24, gem);
  put(-1.95, -0.5, 0.62, -35, pink);
  put(1.8, 0.55, 0.5, 70, gem);
  put(-0.95, 1.35, 0.3, 120, gem);
  put(1.5, -1.6, 0.72, 200, gem);
  b.sphere([-3.4, 3.8, 1.5], 0.45, warm);
  b.sphere([3.6, 3.2, 2.2], 0.4, cool);
  b.quad([-2.5, 4.6, -2.6], [5, 0, 0], [0, 0, 0.7], strip);
  return b.build(
    'Diamonds',
    { top: [0.012, 0.014, 0.022], horizon: [0.035, 0.035, 0.05], ground: [0.01, 0.01, 0.01] },
    {
      target: [0, 0.55, 0],
      distance: 7.2,
      yaw: 0.1,
      pitch: 0.36,
      fov: 32,
      aperture: 0.05,
      focus: 6.7,
    },
    { bounces: 16, exposure: 0.4 },
  );
}

function marbles(): Scene {
  const b = new SceneBuilder();
  const random = seededRandom(7);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const ground = b.material('Floor', 'matte', [0.42, 0.4, 0.37]);
  const paints: Vec3[] = [
    [0.75, 0.1, 0.06],
    [0.9, 0.48, 0.06],
    [0.05, 0.3, 0.42],
    [0.06, 0.36, 0.2],
    [0.8, 0.76, 0.68],
  ];
  const glossy = paints.map((c, i) =>
    b.material(`Paint ${i + 1}`, 'plastic', c, { roughness: 0.1 }),
  );
  const clear = b.material('Clear glass', 'glass', [0.98, 1, 0.99]);
  const amber = b.material('Amber glass', 'glass', [0.9, 0.42, 0.06]);
  const blue = b.material('Blue glass', 'glass', [0.1, 0.45, 0.85]);
  const copper = b.material('Copper', 'metal', [0.95, 0.5, 0.32], { roughness: 0.25 });
  const chrome = b.material('Chrome', 'metal', [0.9, 0.91, 0.92], { roughness: 0.03 });
  const choices = [...glossy, ...glossy, clear, clear, amber, blue, copper, chrome];
  floor(b, ground);
  const placed: { x: number; z: number; r: number }[] = [];
  const put = (x: number, z: number, r: number, material: number): void => {
    placed.push({ x, z, r });
    b.sphere([x, r, z], r, material);
  };
  put(0, 0, 1, clear);
  put(-2.3, -0.9, 1, glossy[0]);
  put(2.3, -0.7, 1, copper);
  for (let attempt = 0; attempt < 6000 && placed.length < 520; attempt++) {
    const r = 0.1 + 0.24 * random() ** 2;
    const x = (random() - 0.5) * 22;
    const z = (random() - 0.5) * 22;
    // Two balls on a floor touch when their distance is twice the geometric mean of the radii.
    const free = placed.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > 4 * p.r * r * 1.02);
    if (free) put(x, z, r, pick(choices));
  }
  return b.build(
    'Marbles',
    {
      top: [0.22, 0.42, 0.8],
      horizon: [0.62, 0.74, 0.9],
      ground: [0.3, 0.28, 0.25],
      sunElevation: 34,
      sunAzimuth: -50,
      sunStrength: 4.2,
      sunColor: [1, 0.93, 0.82],
      sunSize: 2,
    },
    {
      target: [0, 0.6, 0],
      distance: 11,
      yaw: 0.35,
      pitch: 0.2,
      fov: 28,
      aperture: 0.12,
      focus: 10.4,
    },
  );
}

function photoStudio(): Scene {
  const b = new SceneBuilder();
  const ground = b.material('Floor', 'plastic', [0.055, 0.057, 0.065], { roughness: 0.3 });
  const chrome = b.material('Chrome knot', 'metal', [0.93, 0.93, 0.94], { roughness: 0.05 });
  const copper = b.material('Brushed copper', 'metal', [0.95, 0.48, 0.3], { roughness: 0.34 });
  const blue = b.material('Blue glass', 'glass', [0.18, 0.5, 0.86], { ior: 1.5 });
  const frosted = b.material('Frosted glass', 'glass', [0.97, 0.99, 1], { roughness: 0.32 });
  const lacquer = b.material('Red lacquer', 'plastic', [0.6, 0.02, 0.025], { roughness: 0.06 });
  floor(b, ground);
  b.mesh(torusKnot(3, 2, 0.95, 0.2, 360, 32), chrome, { position: [0, 1.62, -0.3] });
  b.sphere([-2.35, 0.85, 0.1], 0.85, copper);
  b.sphere([2.3, 0.8, 0.2], 0.8, blue);
  b.sphere([-0.95, 0.42, 1.6], 0.42, frosted);
  b.sphere([0.9, 0.5, 1.5], 0.5, lacquer);
  return b.build(
    'Studio',
    { panorama: studio() },
    { target: [0, 1.15, 0], distance: 9, yaw: 0, pitch: 0.14, fov: 34, aperture: 0.05, focus: 8.4 },
    { bounces: 10 },
  );
}

/** The look of models that bring no materials of their own. */
export const CLAY: Material = {
  name: 'Model',
  kind: 'plastic',
  color: [0.7, 0.33, 0.2],
  roughness: 0.3,
  ior: 1.5,
  dispersion: 0,
  strength: 1,
};

/** Stands a loaded model on a studio floor. It should already be about two units in size. */
export function modelScene(
  name: string,
  parts: readonly { mesh: Mesh; material: number }[],
  materials: readonly Material[],
  textures?: Textures,
): Scene {
  const b = new SceneBuilder();
  b.materials.push(...materials);
  const ground = b.material('Floor', 'plastic', [0.16, 0.16, 0.17], { roughness: 0.35 });
  floor(b, ground);
  for (const { mesh, material } of parts) b.mesh(mesh, material);
  const scene = b.build(
    name,
    { panorama: studio() },
    { target: [0, 0.95, 0], distance: 4.8, yaw: 0.4, pitch: 0.2 },
    { bounces: 10, exposure: 0.3 },
  );
  return { ...scene, textures };
}

/**
 * White objects in a uniformly white world. Every path ends with a brightness of exactly 1, so a
 * correct renderer shows an empty white image. The GPU test uses it to catch lost or added energy.
 */
function furnace(): Scene {
  const b = new SceneBuilder();
  b.sphere([-1.1, 1, 0], 1, b.material('Matte', 'matte', [1, 1, 1]));
  b.sphere([1.1, 1, 0], 1, b.material('Mirror', 'metal', [1, 1, 1]));
  b.mesh(diamond(), b.material('Glass', 'glass', [1, 1, 1], { ior: 1.5, dispersion: 0.1 }), {
    position: [0, 2.6, 0],
    scale: 0.8,
  });
  const white: Vec3 = [1, 1, 1];
  return b.build(
    'Furnace',
    { top: white, horizon: white, ground: white },
    { target: [0, 1.5, 0], distance: 9 },
    { bounces: 64 },
  );
}

export const SCENES = { golden: knot, cornell, diamonds, marbles, studio: photoStudio } as const;
export const TEST_SCENES = { furnace } as const;
export type SceneId = keyof typeof SCENES;

export const isSceneId = (id: string): id is SceneId => Object.hasOwn(SCENES, id);
