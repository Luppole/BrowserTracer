import type { Vec3 } from '../math/vec3';

/** Linear RGB to the `#rrggbb` form that colour inputs use. */
export function toHex(color: Vec3): string {
  const part = (v: number) => {
    const x = Math.min(1, Math.max(0, v));
    const s = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(s * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${color.map(part).join('')}`;
}

export function fromHex(hex: string): Vec3 {
  const part = (at: number) => {
    const s = parseInt(hex.slice(at, at + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [part(1), part(3), part(5)];
}
