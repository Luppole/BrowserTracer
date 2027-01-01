import type { Vec3 } from '../math/vec3';
import type { Textures } from '../gpu/textures';
import type { Uv } from './mesh';
import type { Panorama } from './panorama';

/** The order is the numeric code the shader uses. */
export const MATERIAL_KINDS = ['matte', 'metal', 'glass', 'plastic', 'light'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

export interface Material {
  name: string;
  kind: MaterialKind;
  /** Linear RGB. For glass, the tint after light travels one unit of distance. */
  color: Vec3;
  /** 0 is a perfect mirror or clear glass, 1 is fully rough. */
  roughness: number;
  /** Index of refraction, for glass. */
  ior: number;
  /** Difference in index of refraction between violet and red light, for glass. */
  dispersion: number;
  /** Brightness multiplier, for lights. */
  strength: number;
  /** Second colour of a checker pattern. */
  color2?: Vec3;
  /** Size of one checker square in world units. */
  checker?: number;
  /** Share of a plastic surface that is metal instead. */
  metalness?: number;
  /** Light that the surface gives off on top of what it reflects. */
  glow?: Vec3;
  opacity?: number;
  /** Hides parts with less opacity than this. -1 lets a matching share of the light through. */
  cutoff?: number;
  /** Strength of the normal texture. */
  bump?: number;
  /** Texture layers. Each one is multiplied with the value it belongs to. */
  maps?: { color?: number; surface?: number; normal?: number; glow?: number };
}

export interface Sphere {
  type: 'sphere';
  center: Vec3;
  radius: number;
  material: number;
}

export interface Triangle {
  type: 'triangle';
  positions: readonly [Vec3, Vec3, Vec3];
  normals: readonly [Vec3, Vec3, Vec3];
  uvs?: readonly [Uv, Uv, Uv];
  material: number;
}

export type Primitive = Sphere | Triangle;

export interface Environment {
  top: Vec3;
  horizon: Vec3;
  ground: Vec3;
  /** Degrees above the horizon. */
  sunElevation: number;
  /** Degrees around the vertical axis. */
  sunAzimuth: number;
  /** Light arriving on a surface that faces the sun. 0 turns the sun off. */
  sunStrength: number;
  sunColor: Vec3;
  /** Angular diameter in degrees. A larger sun casts softer shadows. */
  sunSize: number;
  /** Replaces the three sky colours. */
  panorama?: Panorama;
  /** Degrees to turn the panorama around the vertical axis. */
  turn: number;
  /** Multiplies the sky or panorama, but not the sun. */
  brightness: number;
}

export interface CameraState {
  target: Vec3;
  distance: number;
  /** Radians. */
  yaw: number;
  pitch: number;
  /** Vertical field of view in degrees. */
  fov: number;
  /** Lens radius in world units. 0 keeps everything sharp. */
  aperture: number;
  focus: number;
}

export interface Scene {
  name: string;
  primitives: Primitive[];
  materials: Material[];
  textures?: Textures;
  environment: Environment;
  camera: CameraState;
  exposure: number;
  bounces: number;
}
