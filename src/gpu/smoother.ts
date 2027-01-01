import code from './smooth.wgsl?raw';

/** From this many samples on, the image no longer needs smoothing. Matches `FADE_END`. */
export const SMOOTH_UNTIL = 1024;

/** Each pass looks twice as far as the one before. */
const STRIDES = [1, 2, 4, 8, 16];

/** Filters noise out of the traced image. See `smooth.wgsl` for how it tells noise from detail. */
export class Smoother {
  private readonly uniforms: GPUBuffer[];
  private buffers: GPUBuffer[] = [];
  private groups: GPUBindGroup[] = [];

  private constructor(
    private readonly device: GPUDevice,
    private readonly layout: GPUBindGroupLayout,
    private readonly pipelines: Record<'prepare' | 'blur' | 'finish', GPUComputePipeline>,
  ) {
    this.uniforms = [0, ...STRIDES, 0].map(() =>
      device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    );
  }

  static async create(device: GPUDevice): Promise<Smoother> {
    const types = [
      'uniform',
      ...Array<'read-only-storage'>(3).fill('read-only-storage'),
      'storage',
    ];
    const layout = device.createBindGroupLayout({
      entries: types.map((type, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: type as GPUBufferBindingType },
      })),
    });
    const module = device.createShaderModule({ code });
    const pipeline = (entryPoint: string) =>
      device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module, entryPoint },
      });
    const [prepare, blur, finish] = await Promise.all(['prepare', 'blur', 'finish'].map(pipeline));
    return new Smoother(device, layout, { prepare, blur, finish });
  }

  /** Holds the finished image after `run`. */
  get output(): GPUBuffer {
    return this.buffers[(STRIDES.length + 1) % 2];
  }

  resize(width: number, height: number, accumulated: GPUBuffer, guides: GPUBuffer): void {
    this.buffers.forEach((b) => b.destroy());
    this.buffers = [0, 1].map(() =>
      this.device.createBuffer({
        size: width * height * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      }),
    );
    // The passes take turns: each one reads what the one before has written.
    this.groups = this.uniforms.map((uniform, i) =>
      this.device.createBindGroup({
        layout: this.layout,
        entries: [uniform, accumulated, guides, this.buffers[(i + 1) % 2], this.buffers[i % 2]].map(
          (buffer, binding) => ({ binding, resource: { buffer } }),
        ),
      }),
    );
  }

  run(encoder: GPUCommandEncoder, { width, height }: { width: number; height: number }): void {
    const last = this.uniforms.length - 1;
    this.uniforms.forEach((uniform, i) => {
      const stride = STRIDES[i - 1] ?? 0;
      this.device.queue.writeBuffer(uniform, 0, new Uint32Array([width, height, stride, 0]));
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipelines[i === 0 ? 'prepare' : i === last ? 'finish' : 'blur']);
      pass.setBindGroup(0, this.groups[i]);
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      pass.end();
    });
  }
}
