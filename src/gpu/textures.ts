import type { EncodedImage } from '../scene/gltf';

/** Pictures that are ready for the graphics card. All layers of a list have the same size. */
export interface Textures {
  colors: ImageBitmap[];
  data: ImageBitmap[];
}

const MAX_SIDE = 2048;
const MAX_BYTES = 256 * 1024 * 1024;

/** Decodes the pictures of a model, and brings each list to one common size. */
export async function decodeImages(
  colors: readonly EncodedImage[],
  data: readonly EncodedImage[],
): Promise<Textures> {
  const decode = async (list: readonly EncodedImage[]): Promise<ImageBitmap[]> => {
    const plain = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const;
    const natural = await Promise.all(
      list.map(({ bytes, type }) =>
        createImageBitmap(new Blob([bytes], { type }), plain).catch(() => {
          throw new Error('One of its pictures could not be read.');
        }),
      ),
    );
    let side = Math.min(MAX_SIDE, Math.max(1, ...natural.map((b) => Math.max(b.width, b.height))));
    while (side * side * 4 * list.length > MAX_BYTES) side = Math.floor(side / 2);
    return Promise.all(
      natural.map((bitmap) =>
        bitmap.width === side && bitmap.height === side
          ? bitmap
          : createImageBitmap(bitmap, {
              ...plain,
              resizeWidth: side,
              resizeHeight: side,
              resizeQuality: 'high',
            }),
      ),
    );
  };
  const [c, d] = await Promise.all([decode(colors), decode(data)]);
  return { colors: c, data: d };
}

/** Uploads a list as the layers of one texture. An empty list gives a single blank pixel. */
export function uploadLayers(
  device: GPUDevice,
  layers: readonly ImageBitmap[],
  format: GPUTextureFormat,
): GPUTexture {
  const side = layers[0]?.width ?? 1;
  const texture = device.createTexture({
    size: [side, side, Math.max(1, layers.length)],
    format,
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  layers.forEach((source, z) => {
    device.queue.copyExternalImageToTexture({ source }, { texture, origin: [0, 0, z] }, [
      side,
      side,
    ]);
  });
  return texture;
}
