import { cross, dot, normalize, type Vec3 } from '../math/vec3';
import type { Mesh, Uv } from './mesh';
import { MAX_TRIANGLES } from './obj';
import type { Material } from './types';

/** A picture inside the file, still compressed. */
export interface EncodedImage {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

export interface Model {
  parts: { mesh: Mesh; material: number }[];
  materials: Material[];
  /** Pictures that hold colours, and pictures that hold measurements such as roughness. */
  colors: EncodedImage[];
  data: EncodedImage[];
}

interface TextureInfo {
  index: number;
  texCoord?: number;
  scale?: number;
  extensions?: {
    KHR_texture_transform?: { offset?: number[]; scale?: number[]; rotation?: number };
  };
}

interface GltfMaterial {
  name?: string;
  pbrMetallicRoughness?: {
    baseColorFactor?: number[];
    baseColorTexture?: TextureInfo;
    metallicFactor?: number;
    roughnessFactor?: number;
    metallicRoughnessTexture?: TextureInfo;
  };
  normalTexture?: TextureInfo;
  emissiveFactor?: number[];
  emissiveTexture?: TextureInfo;
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
  alphaCutoff?: number;
  extensions?: {
    KHR_materials_ior?: { ior?: number };
    KHR_materials_transmission?: { transmissionFactor?: number };
    KHR_materials_emissive_strength?: { emissiveStrength?: number };
  };
}

interface Gltf {
  asset: { version: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    children?: number[];
    mesh?: number;
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes?: {
    primitives: {
      attributes: Record<string, number>;
      indices?: number;
      material?: number;
      mode?: number;
    }[];
  }[];
  materials?: GltfMaterial[];
  textures?: { source?: number }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string }[];
  accessors?: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    normalized?: boolean;
    count: number;
    type: string;
    sparse?: unknown;
  }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { uri?: string; byteLength: number }[];
  extensionsRequired?: string[];
}

const SUPPORTED = new Set([
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_transmission',
  'KHR_mesh_quantization',
  'KHR_texture_transform',
]);

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BINARY_CHUNK = 0x004e4942;

const damaged = () => new Error('The file is cut short or damaged.');

/** Splits a .glb container. A plain .gltf file is only JSON. */
function open(file: ArrayBuffer): { gltf: Gltf; binary: Uint8Array<ArrayBuffer> | null } {
  const view = new DataView(file);
  let text: Uint8Array<ArrayBuffer> | null = null;
  let binary: Uint8Array<ArrayBuffer> | null = null;
  if (file.byteLength >= 12 && view.getUint32(0, true) === MAGIC) {
    for (let at = 12; at + 8 <= file.byteLength;) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      if (at + 8 + length > file.byteLength) throw damaged();
      const chunk = new Uint8Array(file, at + 8, length);
      if (type === JSON_CHUNK) text ??= chunk;
      if (type === BINARY_CHUNK) binary ??= chunk;
      at += 8 + length;
    }
    if (!text) throw damaged();
  }
  let gltf: Gltf;
  try {
    gltf = JSON.parse(new TextDecoder().decode(text ?? new Uint8Array(file))) as Gltf;
  } catch {
    throw new Error('This is not a glTF file.');
  }
  if (!gltf.asset?.version?.startsWith('2')) throw new Error('Only glTF version 2 is supported.');
  const missing = gltf.extensionsRequired?.filter((name) => !SUPPORTED.has(name)) ?? [];
  if (missing.length)
    throw new Error(`It needs features that are not supported: ${missing.join(', ')}.`);
  return { gltf, binary };
}

function decodeUri(uri: string): { bytes: Uint8Array<ArrayBuffer>; type: string } {
  const match = /^data:([^;,]*)[^,]*;base64,/.exec(uri);
  if (!match)
    throw new Error(`It refers to a separate file, ${uri.slice(0, 60)}. Save it as one .glb file.`);
  const binary = atob(uri.slice(match[0].length));
  return { bytes: Uint8Array.from(binary, (c) => c.charCodeAt(0)), type: match[1] };
}

/** Column-major 4 × 4 matrices, as in the file. */
type Matrix = readonly number[];
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Matrix, b: Matrix): Matrix {
  return IDENTITY.map((_, i) => {
    const row = i % 4;
    const column = i - row;
    return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + row] * b[column + k], 0);
  });
}

function compose(t: number[] = [0, 0, 0], r: number[] = [0, 0, 0, 1], s: number[] = [1, 1, 1]) {
  const [x, y, z, w] = r;
  return [
    ...[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)].map((v) => v * s[0]),
    0,
    ...[2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)].map((v) => v * s[1]),
    0,
    ...[2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)].map((v) => v * s[2]),
    0,
    ...t,
    1,
  ];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** How to read one number, its size in bytes, and the value that stands for 1 when normalized. */
const READERS: Record<number, [(v: DataView, at: number) => number, number, number]> = {
  5120: [(v, at) => v.getInt8(at), 1, 127],
  5121: [(v, at) => v.getUint8(at), 1, 255],
  5122: [(v, at) => v.getInt16(at, true), 2, 32767],
  5123: [(v, at) => v.getUint16(at, true), 2, 65535],
  5125: [(v, at) => v.getUint32(at, true), 4, 4294967295],
  5126: [(v, at) => v.getFloat32(at, true), 4, 1],
};

/** Reads the triangles, materials and pictures of a glTF 2.0 file, as .glb or as .gltf. */
export function parseGltf(file: ArrayBuffer): Model {
  const { gltf, binary } = open(file);

  const buffers = (gltf.buffers ?? []).map((buffer) => {
    const bytes = buffer.uri === undefined ? binary : decodeUri(buffer.uri).bytes;
    if (!bytes || bytes.length < buffer.byteLength) throw damaged();
    return bytes;
  });

  const viewBytes = (index: number) => {
    const view = gltf.bufferViews?.[index];
    const buffer = view && buffers[view.buffer];
    const start = view?.byteOffset ?? 0;
    if (!buffer || start + view.byteLength > buffer.length) throw damaged();
    return buffer.subarray(start, start + view.byteLength);
  };

  const read = (index: number, width: number): number[][] => {
    const accessor = gltf.accessors?.[index];
    if (!accessor || COMPONENTS[accessor.type] === undefined || COMPONENTS[accessor.type] < width)
      throw damaged();
    if (accessor.sparse) throw new Error('It uses sparse data, which is not supported.');
    const { count, byteOffset = 0 } = accessor;
    if (accessor.bufferView === undefined)
      return Array.from({ length: count }, () => new Array<number>(width).fill(0));
    const reader = READERS[accessor.componentType];
    if (!reader) throw damaged();
    const [get, size, one] = reader;
    const bytes = viewBytes(accessor.bufferView);
    const packed = COMPONENTS[accessor.type] * size;
    const stride = gltf.bufferViews![accessor.bufferView].byteStride ?? packed;
    if (count > 0 && byteOffset + stride * (count - 1) + packed > bytes.length) throw damaged();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const scale = accessor.normalized ? 1 / one : 1;
    return Array.from({ length: count }, (_, i) =>
      Array.from({ length: width }, (_, k) => {
        const value = get(view, byteOffset + i * stride + k * size) * scale;
        if (!Number.isFinite(value)) throw damaged();
        return accessor.normalized ? Math.max(-1, value) : value;
      }),
    );
  };

  // --- Materials ---
  const colors: EncodedImage[] = [];
  const data: EncodedImage[] = [];
  const layers = new Map<string, number>();
  /** Adds the picture to a list once, and returns its place there. */
  const picture = (list: EncodedImage[], info: TextureInfo | undefined): number | undefined => {
    if (!info) return undefined;
    const source = gltf.textures?.[info.index]?.source;
    const image = source === undefined ? undefined : gltf.images?.[source];
    if (!image) return undefined;
    const key = `${list === colors ? 'color' : 'data'} ${source}`;
    if (!layers.has(key)) {
      const { bytes, type } =
        image.bufferView === undefined
          ? decodeUri(image.uri ?? '')
          : { bytes: viewBytes(image.bufferView), type: image.mimeType ?? 'image/png' };
      layers.set(key, list.push({ bytes, type }) - 1);
    }
    return layers.get(key);
  };

  const convert = (m: GltfMaterial, index: number): Material => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const [r, g, b, opacity] = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const metalness = pbr.metallicFactor ?? 1;
    const strength = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const glow = (m.emissiveFactor ?? [0, 0, 0]).map((v) => v * strength) as unknown as Vec3;
    const clear = (m.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0) > 0.5;
    const surface = picture(data, pbr.metallicRoughnessTexture);
    const pureMetal = metalness === 1 && surface === undefined;
    return {
      name: m.name || `Material ${index + 1}`,
      kind: clear ? 'glass' : pureMetal ? 'metal' : 'plastic',
      color: [r, g, b],
      roughness: pbr.roughnessFactor ?? 1,
      ior: m.extensions?.KHR_materials_ior?.ior ?? 1.5,
      dispersion: 0,
      strength: 1,
      metalness,
      glow,
      opacity,
      cutoff: { MASK: m.alphaCutoff ?? 0.5, BLEND: -1, OPAQUE: undefined }[m.alphaMode ?? 'OPAQUE'],
      bump: m.normalTexture?.scale ?? 1,
      maps: {
        color: picture(colors, pbr.baseColorTexture),
        surface,
        normal: picture(data, m.normalTexture),
        glow: picture(colors, m.emissiveTexture),
      },
    };
  };
  const materials = (gltf.materials ?? []).map(convert);
  let plain = -1;

  // --- Geometry ---
  const parts: Model['parts'] = [];
  let triangles = 0;

  const addMesh = (index: number, m: Matrix): void => {
    const column = (k: number): Vec3 => [m[k * 4], m[k * 4 + 1], m[k * 4 + 2]];
    const [x, y, z] = [column(0), column(1), column(2)];
    // Normals need the inverse transpose. Its columns are these, up to a scale.
    const mirrored = dot(cross(x, y), z) < 0;
    const sign = mirrored ? -1 : 1;
    const [nx, ny, nz] = [cross(y, z), cross(z, x), cross(x, y)];

    for (const primitive of gltf.meshes?.[index]?.primitives ?? []) {
      const mode = primitive.mode ?? 4;
      const { POSITION, NORMAL } = primitive.attributes;
      if (mode < 4 || POSITION === undefined) continue;
      const source =
        primitive.material === undefined ? undefined : gltf.materials?.[primitive.material];
      const main = source?.pbrMetallicRoughness?.baseColorTexture ?? source?.normalTexture;
      const uvSet = primitive.attributes[`TEXCOORD_${main?.texCoord ?? 0}`];

      const positions = read(POSITION, 3).map(([a, b, c]): Vec3 => [
        x[0] * a + y[0] * b + z[0] * c + m[12],
        x[1] * a + y[1] * b + z[1] * c + m[13],
        x[2] * a + y[2] * b + z[2] * c + m[14],
      ]);
      const normals =
        NORMAL === undefined
          ? undefined
          : read(NORMAL, 3).map(([a, b, c]) =>
              normalize([
                sign * (nx[0] * a + ny[0] * b + nz[0] * c),
                sign * (nx[1] * a + ny[1] * b + nz[1] * c),
                sign * (nx[2] * a + ny[2] * b + nz[2] * c),
              ]),
            );
      const uvs = uvSet === undefined ? undefined : read(uvSet, 2).map(moveUv(main));

      const corners =
        primitive.indices === undefined
          ? positions.map((_, i) => i)
          : read(primitive.indices, 1).map(([i]) => i);
      if (corners.some((i) => i >= positions.length)) throw damaged();
      const indices = toTriangles(corners, mode);
      if (mirrored)
        for (let i = 0; i < indices.length; i += 3)
          [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      triangles += indices.length / 3;
      if (triangles > MAX_TRIANGLES)
        throw new Error(`The model has more than ${MAX_TRIANGLES.toLocaleString('en')} triangles.`);

      let material = primitive.material;
      if (material === undefined || !materials[material]) {
        if (plain < 0) {
          const look = {
            baseColorFactor: [0.7, 0.7, 0.7, 1],
            metallicFactor: 0,
            roughnessFactor: 0.5,
          };
          plain = materials.push(convert({ name: 'Plain', pbrMetallicRoughness: look }, 0)) - 1;
        }
        material = plain;
      }
      parts.push({ mesh: { positions, normals, uvs, indices }, material });
    }
  };

  const visit = (index: number, parent: Matrix, depth: number): void => {
    const node = gltf.nodes?.[index];
    if (!node || depth > 200) throw damaged();
    const own = node.matrix ?? compose(node.translation, node.rotation, node.scale);
    const matrix = multiply(parent, own);
    if (node.mesh !== undefined) addMesh(node.mesh, matrix);
    for (const child of node.children ?? []) visit(child, matrix, depth + 1);
  };
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(root, IDENTITY, 0);
  if (!triangles) throw new Error('The file has no triangles.');
  return { parts, materials, colors, data };
}

function moveUv(info: TextureInfo | undefined): (uv: number[]) => Uv {
  const move = info?.extensions?.KHR_texture_transform;
  if (!move) return ([u, v]) => [u, v];
  const { offset = [0, 0], scale = [1, 1], rotation = 0 } = move;
  const [c, s] = [Math.cos(rotation), Math.sin(rotation)];
  return ([u, v]) => [
    c * u * scale[0] + s * v * scale[1] + offset[0],
    -s * u * scale[0] + c * v * scale[1] + offset[1],
  ];
}

/** Turns strips (mode 5) and fans (mode 6) into separate triangles. */
function toTriangles(corners: number[], mode: number): number[] {
  if (mode === 4) return corners.slice(0, corners.length - (corners.length % 3));
  const out: number[] = [];
  for (let i = 2; i < corners.length; i++) {
    if (mode === 6) out.push(corners[0], corners[i - 1], corners[i]);
    else if (i % 2) out.push(corners[i - 1], corners[i - 2], corners[i]);
    else out.push(corners[i - 2], corners[i - 1], corners[i]);
  }
  return out;
}
