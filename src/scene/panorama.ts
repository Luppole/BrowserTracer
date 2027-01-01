import type { Vec3 } from '../math/vec3';

/** A picture of everything around the scene. The top row is straight up. */
export interface Panorama {
  width: number;
  height: number;
  /** Linear RGB, three numbers per pixel. */
  pixels: Float32Array;
}

/** Wider pictures are shrunk to this, which keeps them light on memory. */
export const MAX_WIDTH = 2048;
const MAX_FILE_PIXELS = 16384 * 8192;

/** Reads a Radiance .hdr file. */
export function parseHdr(file: ArrayBuffer): Panorama {
  const bytes = new Uint8Array(file);
  let at = 0;
  const line = (): string => {
    const end = bytes.indexOf(10, at);
    if (end < 0 || end - at > 4096) throw new Error('This is not a Radiance HDR file.');
    const text = String.fromCharCode(...bytes.subarray(at, end));
    at = end + 1;
    return text.trim();
  };
  if (!line().startsWith('#?')) throw new Error('This is not a Radiance HDR file.');
  for (let header = line(); header !== ''; header = line())
    if (header.startsWith('FORMAT=') && header !== 'FORMAT=32-bit_rle_rgbe')
      throw new Error('The file uses a colour format that is not supported.');
  const size = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!size) throw new Error('The picture is stored sideways or mirrored, which is not supported.');
  const height = Number(size[1]);
  const width = Number(size[2]);
  if (!width || !height || width * height > MAX_FILE_PIXELS)
    throw new Error('The picture has an unusable size.');

  const pixels = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4);
  const cutShort = () => new Error('The file is cut short or damaged.');
  for (let y = 0; y < height; y++) {
    const packed =
      width >= 8 &&
      width < 32768 &&
      bytes[at] === 2 &&
      bytes[at + 1] === 2 &&
      ((bytes[at + 2] << 8) | bytes[at + 3]) === width;
    if (packed) {
      // Each of the four channels is stored on its own, as runs of equal and of differing bytes.
      at += 4;
      for (let channel = 0; channel < 4; channel++) {
        for (let x = 0; x < width;) {
          const code = bytes[at++];
          const run = code > 128;
          const length = run ? code - 128 : code;
          if (!length || x + length > width || at + (run ? 1 : length) > bytes.length)
            throw cutShort();
          for (let i = 0; i < length; i++) row[(x + i) * 4 + channel] = bytes[run ? at : at + i];
          at += run ? 1 : length;
          x += length;
        }
      }
    } else {
      if (at + width * 4 > bytes.length) throw cutShort();
      row.set(bytes.subarray(at, at + width * 4));
      at += width * 4;
    }
    for (let x = 0; x < width; x++) {
      const exponent = row[x * 4 + 3];
      const scale = exponent ? 2 ** (exponent - 136) : 0;
      for (let c = 0; c < 3; c++) pixels[(y * width + x) * 3 + c] = row[x * 4 + c] * scale;
    }
  }
  return { width, height, pixels };
}

/** Averages blocks of pixels until the picture is at most `MAX_WIDTH` wide. */
export function shrink(picture: Panorama, maxWidth = MAX_WIDTH): Panorama {
  const factor = Math.ceil(picture.width / maxWidth);
  if (factor <= 1) return picture;
  const width = Math.floor(picture.width / factor);
  const height = Math.max(1, Math.floor(picture.height / factor));
  const pixels = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let count = 0;
        for (let j = 0; j < factor && y * factor + j < picture.height; j++)
          for (let i = 0; i < factor; i++, count++)
            sum += picture.pixels[((y * factor + j) * picture.width + x * factor + i) * 3 + c];
        pixels[(y * width + x) * 3 + c] = sum / count;
      }
  return { width, height, pixels };
}

interface Softbox {
  /** Degrees. Azimuth 0 is behind a camera that has not been turned. */
  azimuth: number;
  elevation: number;
  width: number;
  height: number;
  light: Vec3;
}

/** A dark photo studio with a few large, soft lamps. */
export function studio(width = 512): Panorama {
  const height = width / 2;
  const boxes: Softbox[] = [
    { azimuth: 52, elevation: 38, width: 46, height: 40, light: [11, 9.6, 8] },
    { azimuth: -68, elevation: 26, width: 22, height: 56, light: [3.2, 4.2, 5.6] },
    { azimuth: 142, elevation: 34, width: 12, height: 52, light: [8, 8.4, 9] },
    { azimuth: -140, elevation: 40, width: 34, height: 12, light: [9, 7, 5] },
  ];
  const pixels = new Float32Array(width * height * 3);
  const edge = (distance: number) => Math.min(1, Math.max(0, 0.5 - distance / 3));
  for (let y = 0; y < height; y++) {
    const elevation = 90 - ((y + 0.5) / height) * 180;
    // The wall behind the scene is a little brighter near the floor.
    const wall = 0.05 + 0.13 * Math.exp(-((elevation / 24) ** 2));
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width) * 360 - 180;
      const color = [wall, wall * 1.02, wall * 1.1];
      for (const box of boxes) {
        const turn = Math.abs(((azimuth - box.azimuth + 540) % 360) - 180);
        const inside =
          edge(turn - box.width / 2) * edge(Math.abs(elevation - box.elevation) - box.height / 2);
        for (let c = 0; c < 3; c++) color[c] += box.light[c] * inside;
      }
      pixels.set(color, (y * width + x) * 3);
    }
  }
  return { width, height, pixels };
}

/**
 * Lays the picture out for the shader: one RGBA entry per pixel, then one entry per row.
 *
 * The fourth number of a pixel is the running share of its row's light, and the first number of a
 * row entry is the running share of the whole picture's light. Looking a random number up in them
 * finds bright spots in proportion to how much light they give.
 */
export function packPanorama({ width, height, pixels }: Panorama): ArrayBuffer {
  const out = new Float32Array((width * height + height) * 4);
  const rows = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    // Rows near the poles cover less of the sky.
    const size = Math.cos((y / height) * Math.PI) - Math.cos(((y + 1) / height) * Math.PI);
    let row = 0;
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3;
      const to = (y * width + x) * 4;
      out.set(pixels.subarray(from, from + 3), to);
      row += Math.max(pixels[from], pixels[from + 1], pixels[from + 2]);
      out[to + 3] = row;
    }
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4 + 3;
      out[at] = x === width - 1 ? 1 : row > 0 ? out[at] / row : (x + 1) / width;
    }
    rows[y] = row * size;
  }
  const total = rows.reduce((a, b) => a + b, 0);
  let running = 0;
  for (let y = 0; y < height; y++) {
    running += rows[y];
    out[(width * height + y) * 4] =
      y === height - 1 ? 1 : total > 0 ? running / total : (y + 1) / height;
  }
  return out.buffer;
}
