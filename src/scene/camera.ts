import { add, cross, normalize, scale, type Vec3 } from '../math/vec3';
import type { CameraState } from './types';

export interface CameraFrame {
  origin: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  tanHalfFov: number;
}

const MAX_PITCH = 1.55;
export const MIN_DISTANCE = 0.2;
export const MAX_DISTANCE = 50;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function cameraFrame(c: CameraState): CameraFrame {
  const forward: Vec3 = [
    -Math.sin(c.yaw) * Math.cos(c.pitch),
    -Math.sin(c.pitch),
    -Math.cos(c.yaw) * Math.cos(c.pitch),
  ];
  const right = normalize(cross(forward, [0, 1, 0]));
  return {
    origin: add(c.target, scale(forward, -c.distance)),
    right,
    up: cross(right, forward),
    forward,
    tanHalfFov: Math.tan((c.fov * Math.PI) / 360),
  };
}

/** Direction of the ray through a point of the image. `x` and `y` run from 0 to 1, top left first. */
export function cameraRay(c: CameraState, x: number, y: number, aspect: number): Vec3 {
  const { right, up, forward, tanHalfFov } = cameraFrame(c);
  const h = (x * 2 - 1) * tanHalfFov * aspect;
  const v = (1 - y * 2) * tanHalfFov;
  return normalize(add(forward, add(scale(right, h), scale(up, v))));
}

export function orbit(c: CameraState, yaw: number, pitch: number): CameraState {
  return { ...c, yaw: c.yaw + yaw, pitch: clamp(c.pitch + pitch, -MAX_PITCH, MAX_PITCH) };
}

/** Moves closer or further away. What was in focus stays in focus. */
export function zoom(c: CameraState, factor: number): CameraState {
  const distance = clamp(c.distance * factor, MIN_DISTANCE, MAX_DISTANCE);
  return { ...c, distance, focus: Math.max(0.05, c.focus + distance - c.distance) };
}

/** Slides the camera sideways. `x` and `y` are fractions of the image height. */
export function pan(c: CameraState, x: number, y: number): CameraState {
  const { right, up, tanHalfFov } = cameraFrame(c);
  const size = 2 * c.distance * tanHalfFov;
  return { ...c, target: add(c.target, add(scale(right, -x * size), scale(up, y * size))) };
}
