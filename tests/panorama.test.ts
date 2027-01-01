import { describe, expect, it } from 'vitest';
import { packPanorama, parseHdr, shrink, studio } from '../src/scene/panorama';

const file = (header: string, body: number[]) =>
  Uint8Array.from([...new TextEncoder().encode(header), ...body]).buffer;
const head = (width: number, height: number) =>
  `#?RADIANCE\n# made by hand\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;

describe('parseHdr', () => {
  it('reads plain pixels', () => {
    const { width, height, pixels } = parseHdr(file(head(2, 1), [128, 64, 0, 129, 9, 9, 9, 0]));
    expect([width, height]).toEqual([2, 1]);
    expect([...pixels]).toEqual([1, 0.5, 0, 0, 0, 0]);
  });

  it('reads compressed rows', () => {
    const body = [2, 2, 0, 8, 136, 128, 8, 0, 0, 0, 0, 64, 64, 64, 64, 136, 0, 136, 129];
    const { pixels } = parseHdr(file(head(8, 1), body));
    expect([...pixels.slice(0, 3)]).toEqual([1, 0, 0]);
    expect([...pixels.slice(21)]).toEqual([1, 0.5, 0]);
  });

  it.each([
    ['not a Radiance', 'hello\n', []],
    ['not a Radiance', '', []],
    ['sideways', '#?RADIANCE\n\n+X 2 -Y 1\n', []],
    ['cut short', head(2, 2), [1, 2, 3, 4]],
    ['cut short', head(8, 1), [2, 2, 0, 8, 255, 1]],
    ['unusable size', head(0, 1), []],
    ['colour format', '#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n', [1, 1, 1, 1]],
  ])('explains a file that is %s', (message, header, body) => {
    expect(() => parseHdr(file(header, body))).toThrow(message);
  });
});

describe('shrink', () => {
  it('averages blocks and keeps small pictures', () => {
    const pixels = Float32Array.from([1, 1, 1, 3, 3, 3, 5, 5, 5, 7, 7, 7]);
    const picture = { width: 4, height: 1, pixels };
    expect([...shrink(picture, 2).pixels]).toEqual([2, 2, 2, 6, 6, 6]);
    expect(shrink(picture, 4)).toBe(picture);
  });
});

describe('packPanorama', () => {
  it.each([
    ['studio', studio(64)],
    ['black picture', { width: 4, height: 2, pixels: new Float32Array(24) }],
  ])('makes running shares that rise to 1 for a %s', (_, picture) => {
    const { width, height } = picture;
    const packed = new Float32Array(packPanorama(picture));
    for (let y = 0; y < height; y++) {
      const row = Array.from({ length: width }, (_, x) => packed[(y * width + x) * 4 + 3]);
      expect(row.at(-1)).toBe(1);
      expect(row.every((v, x) => v >= (row[x - 1] ?? 0))).toBe(true);
    }
    const rows = Array.from({ length: height }, (_, y) => packed[(width * height + y) * 4]);
    expect(rows.at(-1)).toBe(1);
    expect(rows.every((v, y) => v >= (rows[y - 1] ?? 0))).toBe(true);
  });
});
