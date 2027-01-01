import { isSceneId, type SceneId } from '../scene/library';
import type { CameraState } from '../scene/types';

export interface Link {
  scene: SceneId;
  camera: CameraState | null;
}

const round = (x: number) => String(Number(x.toFixed(3)));

/** Writes the scene and camera as the part of the address after `#`. */
export function encodeLink(scene: SceneId, c: CameraState): string {
  const numbers = [...c.target, c.distance, c.yaw, c.pitch, c.fov, c.aperture, c.focus];
  return `scene=${scene}&view=${numbers.map(round).join(',')}`;
}

/** Reads what `encodeLink` wrote. Anything broken falls back to the scene's own view. */
export function decodeLink(hash: string): Link | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const scene = params.get('scene') ?? '';
  if (!isSceneId(scene)) return null;
  const n = (params.get('view') ?? '').split(',').map((v) => (v === '' ? NaN : Number(v)));
  const [x, y, z, distance, yaw, pitch, fov, aperture, focus] = n;
  const valid =
    n.length === 9 &&
    n.every(Number.isFinite) &&
    distance > 0 &&
    focus > 0 &&
    aperture >= 0 &&
    fov >= 5 &&
    fov <= 120 &&
    Math.abs(pitch) < 1.56;
  if (!valid) return { scene, camera: null };
  return { scene, camera: { target: [x, y, z], distance, yaw, pitch, fov, aperture, focus } };
}
