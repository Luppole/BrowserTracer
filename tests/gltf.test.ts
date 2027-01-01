import { describe, expect, it } from 'vitest';
import { parseGltf } from '../src/scene/gltf';

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** One right-angled triangle in the xy plane, with corners 0, x and y. */
const corners = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
const uvs = Uint8Array.from([0, 0, 255, 0, 0, 255, 255, 255]);
const bytes = new Uint8Array([...new Uint8Array(corners.buffer), ...uvs]);

function file(changes: Record<string, unknown> = {}) {
  return {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { metallicFactor: 0 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5121, normalized: true, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 8 },
    ],
    buffers: [
      { uri: `data:application/octet-stream;base64,${base64(bytes)}`, byteLength: bytes.length },
    ],
    ...changes,
  };
}
const parse = (changes?: Record<string, unknown>) => parseGltf(text(file(changes)).buffer);

function glb(json: unknown, binary: Uint8Array): ArrayBuffer {
  const head = text(json);
  const pad = (n: number) => Math.ceil(n / 4) * 4;
  const out = new Uint8Array(28 + pad(head.length) + pad(binary.length)).fill(32);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, pad(head.length), true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(head, 20);
  view.setUint32(20 + pad(head.length), pad(binary.length), true);
  view.setUint32(24 + pad(head.length), 0x004e4942, true);
  out.set(binary, 28 + pad(head.length));
  return out.buffer;
}

describe('parseGltf', () => {
  it('reads a .gltf file with its data inside', () => {
    const { parts } = parse();
    expect(parts).toHaveLength(1);
    expect(parts[0].mesh.positions[1]).toEqual([1, 0, 0]);
    expect(parts[0].mesh.uvs).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
    ]);
    expect(parts[0].mesh.indices).toEqual([0, 1, 2]);
  });

  it('reads a .glb file', () => {
    const { parts } = parseGltf(glb(file({ buffers: [{ byteLength: bytes.length }] }), bytes));
    expect(parts[0].mesh.positions[2]).toEqual([0, 1, 0]);
  });

  it('applies the moves of parent and child nodes in order', () => {
    const turn = Math.SQRT1_2;
    const { parts } = parse({
      nodes: [
        { children: [1], translation: [10, 0, 0], rotation: [0, 0, turn, turn] },
        { mesh: 0, scale: [2, 2, 2] },
      ],
    });
    // The corner at x = 1 is doubled, turned a quarter to +y, and then moved.
    const [x, y, z] = parts[0].mesh.positions[1];
    expect(x).toBeCloseTo(10);
    expect(y).toBeCloseTo(2);
    expect(z).toBeCloseTo(0);
  });

  it('keeps the outside of mirrored parts outside', () => {
    expect(parse({ nodes: [{ mesh: 0, scale: [-1, 1, 1] }] }).parts[0].mesh.indices).toEqual([
      0, 2, 1,
    ]);
  });

  it.each([
    [5, [0, 1, 2, 2, 1, 3]],
    [6, [0, 1, 2, 0, 2, 3]],
  ])('splits strips and fans (mode %i)', (mode, indices) => {
    const { accessors } = file();
    const { parts } = parse({
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode }] }],
      accessors: [{ ...accessors[0], count: 4 }],
    });
    expect(parts[0].mesh.indices).toEqual(indices);
  });

  it('converts materials, and stores a shared picture once', () => {
    const image = { uri: `data:image/png;base64,${base64(Uint8Array.of(1, 2, 3))}` };
    const { materials, colors, data } = parse({
      images: [image],
      textures: [{ source: 0 }, { source: 0 }],
      materials: [
        {
          name: 'Painted',
          pbrMetallicRoughness: {
            baseColorFactor: [1, 0.5, 0, 0.8],
            baseColorTexture: { index: 0 },
            metallicRoughnessTexture: { index: 0 },
          },
          emissiveFactor: [1, 1, 1],
          emissiveTexture: { index: 1 },
          extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } },
          alphaMode: 'MASK',
        },
        { name: 'Gold', pbrMetallicRoughness: { roughnessFactor: 0.2 } },
        { extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } },
      ],
    });
    expect(colors).toEqual([{ bytes: Uint8Array.of(1, 2, 3), type: 'image/png' }]);
    expect(data).toHaveLength(1);
    expect(materials[0]).toMatchObject({
      name: 'Painted',
      kind: 'plastic',
      color: [1, 0.5, 0],
      opacity: 0.8,
      cutoff: 0.5,
      metalness: 1,
      glow: [3, 3, 3],
      maps: { color: 0, surface: 0, normal: undefined, glow: 0 },
    });
    expect(materials[1]).toMatchObject({ kind: 'metal', roughness: 0.2, cutoff: undefined });
    expect(materials[2]).toMatchObject({ kind: 'glass', name: 'Material 3' });
  });

  it('gives parts without a material a plain one', () => {
    const meshes = [{ primitives: [{ attributes: { POSITION: 0 } }] }];
    const { parts, materials } = parse({ meshes, materials: undefined });
    expect(materials[parts[0].material].name).toBe('Plain');
  });

  it.each([
    ['version 2', { asset: { version: '1.0' } }],
    ['KHR_draco', { extensionsRequired: ['KHR_draco_mesh_compression'] }],
    ['separate file, model.bin', { buffers: [{ uri: 'model.bin', byteLength: 56 }] }],
    ['damaged', { buffers: [{ uri: 'data:;base64,AAAA', byteLength: 56 }] }],
    ['damaged', { bufferViews: [{ buffer: 0, byteLength: 8 }] }],
    ['damaged', { nodes: [{ children: [0] }] }],
    ['no triangles', { nodes: [{}] }],
  ])('explains a problem: %s', (message, changes) => {
    expect(() => parse(changes)).toThrow(message);
  });

  it('explains files that are something else', () => {
    expect(() => parseGltf(new TextEncoder().encode('hello').buffer)).toThrow('not a glTF');
    const cut = glb(file(), bytes).slice(0, 60);
    expect(() => parseGltf(cut)).toThrow('damaged');
  });
});
