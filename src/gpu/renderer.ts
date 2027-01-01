import { cameraFrame } from '../scene/camera';
import type { PackedScene } from '../scene/pack';
import { packPanorama, type Panorama } from '../scene/panorama';
import type { CameraState, Environment } from '../scene/types';
import type { Vec3 } from '../math/vec3';
import displayCode from './display.wgsl?raw';
import { uploadLayers, type Textures } from './textures';
import { Smoother, SMOOTH_UNTIL } from './smoother';
import tracerCode from './pathtracer.wgsl?raw';

export const CURVES = ['AgX', 'ACES', 'None'] as const;

export interface View {
  camera: CameraState;
  environment: Environment;
  bounces: number;
  /** Largest brightness that indirect light may add to one sample. 0 turns the limit off. */
  clamp: number;
  /** Aim rays at the lights. Turning it off gives the same image with far more noise. */
  sampleLights: boolean;
  /** Smooth the noise away while there are few samples. */
  smooth: boolean;
  exposure: number;
  curve: number;
}

const NO_TEXTURES: Textures = { colors: [], data: [] };

/** Direction towards the sun. */
export function sunDirection(e: Environment): Vec3 {
  const up = (e.sunElevation * Math.PI) / 180;
  const around = (e.sunAzimuth * Math.PI) / 180;
  return [Math.cos(up) * Math.sin(around), Math.sin(up), Math.cos(up) * Math.cos(around)];
}

/** Runs the path tracer on the GPU and shows its running average on a canvas. */
export class Renderer {
  /** Samples gathered so far for each pixel. */
  samples = 0;

  private readonly context: GPUCanvasContext;
  private readonly tracer: GPUComputePipeline;
  private readonly screen: GPURenderPipeline;
  private readonly params: GPUBuffer;
  private readonly display: GPUBuffer;
  private accumulated: GPUBuffer | null = null;
  private scene: { buffers: GPUBuffer[]; lightCount: number } | null = null;
  private traceGroup: GPUBindGroup | null = null;
  /** One for the exact image and one for the smoothed image. */
  private displayGroups: GPUBindGroup[] | null = null;
  private guides: GPUBuffer | null = null;
  private textures: { source: Textures; layers: GPUTexture[] } | null = null;
  private readonly sampler: GPUSampler;
  private panorama: { source: Panorama | undefined; buffer: GPUBuffer } | null = null;
  private size = { width: 0, height: 0 };
  private seed = 0;

  private constructor(
    readonly device: GPUDevice,
    private readonly canvas: HTMLCanvasElement,
    tracer: GPUComputePipeline,
    screen: GPURenderPipeline,
    private readonly smoother: Smoother,
    format: GPUTextureFormat,
  ) {
    this.tracer = tracer;
    this.screen = screen;
    this.context = canvas.getContext('webgpu')!;
    this.context.configure({ device, format, alphaMode: 'opaque' });
    const usage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
    });
    this.params = device.createBuffer({ size: 192, usage });
    this.display = device.createBuffer({ size: 32, usage });
  }

  /** Resolves to null when this browser or computer has no usable WebGPU. */
  static async create(canvas: HTMLCanvasElement): Promise<Renderer | null> {
    const gpu = navigator.gpu as GPU | undefined;
    const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!gpu || !adapter) return null;
    // Large models and large windows need more room than the guaranteed minimum.
    const { maxBufferSize, maxStorageBufferBindingSize } = adapter.limits;
    const device = await adapter.requestDevice({
      requiredLimits: { maxBufferSize, maxStorageBufferBindingSize },
    });
    const format = gpu.getPreferredCanvasFormat();
    const shader = device.createShaderModule({ code: displayCode });
    const [tracer, screen, smoother] = await Promise.all([
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code: tracerCode }) },
      }),
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: shader },
        fragment: { module: shader, targets: [{ format }] },
      }),
      Smoother.create(device),
    ]);
    return new Renderer(device, canvas, tracer, screen, smoother, format);
  }

  setScene(packed: PackedScene, textures: Textures = NO_TEXTURES): void {
    this.scene?.buffers.forEach((b) => b.destroy());
    const { nodes, primitives, normals, materials, lights, lightCount } = packed;
    const buffers = [nodes, primitives, normals, materials, lights].map((data) => {
      const buffer = this.device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    });
    this.scene = { buffers, lightCount };
    if (this.textures?.source !== textures) {
      this.textures?.layers.forEach((t) => t.destroy());
      const layers = [
        uploadLayers(this.device, textures.colors, 'rgba8unorm-srgb'),
        uploadLayers(this.device, textures.data, 'rgba8unorm'),
      ];
      this.textures = { source: textures, layers };
    }
    this.traceGroup = null;
    this.restart();
  }

  /** Replaces the materials of the current scene. The number of materials must stay the same. */
  setMaterials(packed: ArrayBuffer): void {
    if (this.scene) this.device.queue.writeBuffer(this.scene.buffers[3], 0, packed);
    this.restart();
  }

  resize(width: number, height: number): void {
    if (this.size.width === width && this.size.height === height) return;
    this.size = { width, height };
    this.canvas.width = width;
    this.canvas.height = height;
    this.accumulated?.destroy();
    this.accumulated = this.device.createBuffer({
      size: width * height * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.guides?.destroy();
    this.guides = this.device.createBuffer({
      size: width * height * 32,
      usage: GPUBufferUsage.STORAGE,
    });
    this.smoother.resize(width, height, this.accumulated, this.guides);
    this.traceGroup = null;
    this.displayGroups = null;
    this.restart();
  }

  /** Forgets the samples so far. Call it whenever the image should look different. */
  restart(): void {
    this.samples = 0;
  }

  /**
   * Adds `samples` to every pixel and updates the canvas. With `shrink` above 1 it traces a smaller
   * image and stretches it, which keeps the view fluid while the camera moves.
   */
  render(view: View, samples: number, shrink = 1): void {
    if (!this.scene || !this.accumulated || !this.guides) return;
    const size = this.tracedSize(shrink);
    if (samples > 0) this.writeParams(view, samples, size);
    this.writeDisplay(view, size);

    this.loadPanorama(view.environment.panorama);
    this.traceGroup ??= this.device.createBindGroup({
      layout: this.tracer.getBindGroupLayout(0),
      entries: [
        ...[
          this.params,
          this.accumulated,
          ...this.scene.buffers,
          this.guides,
          this.panorama!.buffer,
        ].map((buffer) => ({ buffer })),
        ...this.textures!.layers.map((t) => t.createView({ dimension: '2d-array' })),
        this.sampler,
      ].map((resource, binding) => ({ binding, resource })),
    });
    this.displayGroups ??= [this.accumulated, this.smoother.output].map((buffer) =>
      this.device.createBindGroup({
        layout: this.screen.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.display } },
          { binding: 1, resource: { buffer } },
        ],
      }),
    );

    const encoder = this.device.createCommandEncoder();
    if (samples > 0) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.tracer);
      pass.setBindGroup(0, this.traceGroup);
      pass.dispatchWorkgroups(Math.ceil(size.width / 8), Math.ceil(size.height / 8));
      pass.end();
      this.samples += samples;
    }
    const smooth = view.smooth && this.samples < SMOOTH_UNTIL;
    if (smooth) this.smoother.run(encoder, size);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' },
      ],
    });
    pass.setPipeline(this.screen);
    pass.setBindGroup(0, this.displayGroups[smooth ? 1 : 0]);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  /** The averaged linear image as RGBA floats, top row first. Used by the GPU tests. */
  async read(smoothed = false): Promise<Float32Array> {
    const bytes = this.size.width * this.size.height * 16;
    const copy = this.device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(
      smoothed ? this.smoother.output : this.accumulated!,
      0,
      copy,
      0,
      bytes,
    );
    this.device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const sums = new Float32Array(copy.getMappedRange().slice(0));
    copy.destroy();
    return sums.map((v, i) => v / (sums[i - (i % 4) + 3] || 1));
  }

  private tracedSize(shrink: number) {
    return {
      width: Math.max(1, Math.round(this.size.width / shrink)),
      height: Math.max(1, Math.round(this.size.height / shrink)),
    };
  }

  private loadPanorama(source: Panorama | undefined): void {
    if (this.panorama && this.panorama.source === source) return;
    this.panorama?.buffer.destroy();
    const data = source ? packPanorama(source) : new ArrayBuffer(16);
    const buffer = this.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    this.panorama = { source, buffer };
    this.traceGroup = null;
  }

  private writeParams(view: View, samples: number, size: { width: number; height: number }): void {
    const data = new ArrayBuffer(192);
    const f = new Float32Array(data);
    const u = new Uint32Array(data);
    const { camera, environment: e } = view;
    const { origin, right, up, forward, tanHalfFov } = cameraFrame(camera);
    const row = (at: number, v: Vec3, w: number) => f.set([...v, w], at * 4);

    const sunCos = Math.cos((e.sunSize * Math.PI) / 360);
    const sunIsUp = e.sunStrength > 0;
    const perAngle = e.sunStrength / (2 * Math.PI * (1 - sunCos));
    // Divide the attention evenly over the kinds of light that the scene has.
    const kinds = [sunIsUp, e.panorama !== undefined, this.scene!.lightCount > 0];
    const share = 1 / Math.max(1, kinds.filter(Boolean).length);
    const [sunChance, panoramaChance, lampChance] = kinds.map((there) => (there ? share : 0));

    row(0, origin, camera.aperture);
    row(1, right, camera.focus);
    row(2, up, tanHalfFov);
    row(3, forward, size.width / size.height);
    row(4, sunDirection(e), sunCos);
    row(5, e.sunColor.map((c) => c * perAngle) as unknown as Vec3, sunChance);
    row(6, e.top, 0);
    u[27] = this.scene!.lightCount;
    row(7, e.horizon, view.clamp);
    row(8, e.ground, 0);
    u[35] = view.sampleLights ? 1 : 0;
    u.set([size.width, size.height, this.seed++, samples], 36);
    u.set([view.bounces, this.samples === 0 ? 1 : 0], 40);
    u.set([e.panorama?.width ?? 0, e.panorama?.height ?? 0], 42);
    f.set([e.turn / 360, panoramaChance, lampChance, e.brightness], 44);
    this.device.queue.writeBuffer(this.params, 0, data);
  }

  private writeDisplay(view: View, size: { width: number; height: number }): void {
    const data = new ArrayBuffer(32);
    new Uint32Array(data).set([size.width, size.height, this.size.width, this.size.height]);
    new Float32Array(data)[4] = view.exposure;
    new Uint32Array(data)[5] = view.curve;
    this.device.queue.writeBuffer(this.display, 0, data);
  }
}
