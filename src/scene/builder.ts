import { cross, normalize, sub, type Vec3 } from '../math/vec3';
import type { Mesh } from './mesh';
import type { CameraState, Environment, Material, MaterialKind, Primitive, Scene } from './types';

export interface Placement {
  position?: Vec3;
  scale?: number | Vec3;
  /** Degrees around x, then y, then z. */
  rotation?: Vec3;
}

export function rotate([x, y, z]: Vec3, degrees: Vec3): Vec3 {
  const [a, b, c] = degrees.map((d) => (d * Math.PI) / 180);
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
  [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  return [x, y, z];
}

/** Collects the materials and objects of a scene. */
export class SceneBuilder {
  readonly primitives: Primitive[] = [];
  readonly materials: Material[] = [];

  material(
    name: string,
    kind: MaterialKind,
    color: Vec3,
    options: Partial<Omit<Material, 'name' | 'kind' | 'color'>> = {},
  ): number {
    const defaults = { roughness: 0, ior: 1.5, dispersion: 0, strength: 1 };
    return this.materials.push({ name, kind, color, ...defaults, ...options }) - 1;
  }

  sphere(center: Vec3, radius: number, material: number): this {
    this.primitives.push({ type: 'sphere', center, radius, material });
    return this;
  }

  /** Two triangles: corner, corner + u, corner + u + v, corner + v. It faces along u × v. */
  quad(corner: Vec3, u: Vec3, v: Vec3, material: number): this {
    const at = (s: number, t: number): Vec3 => [
      corner[0] + u[0] * s + v[0] * t,
      corner[1] + u[1] * s + v[1] * t,
      corner[2] + u[2] * s + v[2] * t,
    ];
    return this.mesh(
      { positions: [at(0, 0), at(1, 0), at(1, 1), at(0, 1)], indices: [0, 1, 2, 0, 2, 3] },
      material,
    );
  }

  mesh(mesh: Mesh, material: number, place: Placement = {}): this {
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = place;
    const s: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale;
    const points = mesh.positions.map((p): Vec3 => {
      const r = rotate([p[0] * s[0], p[1] * s[1], p[2] * s[2]], rotation);
      return [r[0] + position[0], r[1] + position[1], r[2] + position[2]];
    });
    const smooth = mesh.normals?.map((n) =>
      normalize(rotate([n[0] / s[0], n[1] / s[1], n[2] / s[2]], rotation)),
    );
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const face = normalize(cross(sub(points[b], points[a]), sub(points[c], points[a])));
      if (face[0] === 0 && face[1] === 0 && face[2] === 0) continue;
      this.primitives.push({
        type: 'triangle',
        positions: [points[a], points[b], points[c]],
        normals: smooth ? [smooth[a], smooth[b], smooth[c]] : [face, face, face],
        uvs: mesh.uvs && [mesh.uvs[a], mesh.uvs[b], mesh.uvs[c]],
        material,
      });
    }
    return this;
  }

  build(
    name: string,
    environment: Partial<Environment>,
    camera: Partial<CameraState>,
    look: { exposure?: number; bounces?: number } = {},
  ): Scene {
    return {
      name,
      primitives: this.primitives,
      materials: this.materials,
      environment: {
        top: [0, 0, 0],
        horizon: [0, 0, 0],
        ground: [0, 0, 0],
        sunElevation: 40,
        sunAzimuth: 30,
        sunStrength: 0,
        sunColor: [1, 1, 1],
        sunSize: 2,
        turn: 0,
        brightness: 1,
        ...environment,
      },
      camera: {
        target: [0, 1, 0],
        distance: 8,
        yaw: 0,
        pitch: 0.2,
        fov: 35,
        aperture: 0,
        focus: camera.distance ?? 8,
        ...camera,
      },
      exposure: look.exposure ?? 0,
      bounces: look.bounces ?? 8,
    };
  }
}
