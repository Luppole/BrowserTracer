import { packMaterials, packScene } from './scene/pack';
import { buildBvh, type Bvh } from './scene/bvh';
import { cameraFrame, cameraRay, orbit, pan, zoom } from './scene/camera';
import { intersectScene } from './scene/intersect';
import { dot } from './math/vec3';
import type { CameraState, Material, Scene } from './scene/types';
import type { Renderer, View } from './gpu/renderer';
import type { Panorama } from './scene/panorama';
import { Pacer } from './ui/pacer';

/** How long after the last change the view still counts as moving, in milliseconds. */
const SETTLE = 160;

/** Holds the scene and the settings, and keeps the renderer busy. */
export class App {
  scene!: Scene;
  view!: View;
  /** Index of the material being edited. */
  selected: number | null = null;
  targetSamples = 2000;
  /** Share of the screen's pixels along each side that are traced. */
  resolution: number;
  /** Called after a frame, and after a change that did not come from the panel. */
  onFrame: () => void = () => undefined;
  onChange: () => void = () => undefined;

  private bvh!: Bvh;
  private readonly pacer = new Pacer();
  private lastChange = -Infinity;
  private lastShrink = 1;
  private busy = false;
  private stale = true;

  constructor(
    readonly renderer: Renderer,
    private readonly canvas: HTMLCanvasElement,
  ) {
    const box = canvas.getBoundingClientRect();
    const pixels = box.width * box.height * devicePixelRatio ** 2;
    // Start near 1.5 megapixels at most, which suits laptops. The slider goes up to full detail.
    const fit = Math.sqrt(1_500_000 / Math.max(1, pixels));
    this.resolution = Math.min(1, Math.max(0.25, Math.round(fit * 20) / 20));
    new ResizeObserver(() => this.fit()).observe(canvas);
    this.fit();
  }

  load(scene: Scene, camera: CameraState = scene.camera): void {
    this.bvh = buildBvh(scene.primitives);
    this.scene = scene;
    this.view = {
      sampleLights: true,
      smooth: true,
      clamp: 6,
      curve: 0,
      ...(this.view as View | undefined),
      camera,
      environment: { ...scene.environment },
      bounces: scene.bounces,
      exposure: scene.exposure,
    };
    this.selected = null;
    this.renderer.setScene(packScene(scene, this.bvh), scene.textures);
    this.stale = true;
    this.onChange();
  }

  /** Lights the scene with a panorama, or with its own sky again when there is none. */
  setPanorama(panorama: Panorama | null): void {
    const own = { ...this.scene.environment };
    this.view.environment = panorama ? { ...own, panorama, sunStrength: 0 } : own;
    this.changed();
    this.onChange();
  }

  /** Call after changing something in `view` that the traced image depends on. */
  changed(): void {
    this.lastChange = performance.now();
    this.renderer.restart();
  }

  /** Call after changing exposure or the tone curve, which need no new samples. */
  redraw(): void {
    this.stale = true;
  }

  fit(): void {
    const scale = devicePixelRatio * this.resolution;
    const limit = this.renderer.device.limits.maxTextureDimension2D;
    const side = (length: number) => Math.min(limit, Math.max(1, Math.round(length * scale)));
    this.renderer.resize(side(this.canvas.clientWidth), side(this.canvas.clientHeight));
    this.stale = true;
  }

  editMaterial(index: number, change: Partial<Material>): void {
    const before = this.scene.materials[index];
    const after = { ...before, ...change };
    this.scene.materials[index] = after;
    // The list of lights is part of the scene data, so it needs rebuilding when one comes or goes.
    if ((before.kind === 'light') !== (after.kind === 'light'))
      this.renderer.setScene(packScene(this.scene, this.bvh), this.scene.textures);
    else this.renderer.setMaterials(packMaterials(this.scene.materials));
    this.changed();
  }

  orbit(dx: number, dy: number): void {
    this.view.camera = orbit(this.view.camera, -dx * 0.006, dy * 0.006);
    this.cameraMoved();
  }

  pan(dx: number, dy: number): void {
    const height = this.canvas.clientHeight;
    this.view.camera = pan(this.view.camera, dx / height, dy / height);
    this.cameraMoved();
  }

  zoom(factor: number): void {
    this.view.camera = zoom(this.view.camera, factor);
    this.cameraMoved();
  }

  /** Selects the object under a point of the image, and focuses the lens on it. */
  pick(x: number, y: number): void {
    const { camera } = this.view;
    const { origin, forward } = cameraFrame(camera);
    const ray = cameraRay(camera, x, y, this.canvas.clientWidth / this.canvas.clientHeight);
    const hit = intersectScene(this.bvh, this.scene.primitives, origin, ray);
    this.selected = hit && this.scene.primitives[hit.primitive].material;
    if (hit) {
      this.view.camera = { ...camera, focus: hit.distance * dot(ray, forward) };
      if (camera.aperture > 0) this.changed();
    }
    this.onChange();
  }

  start(): void {
    const frame = () => {
      this.step();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** Draws the current image and hands it over before the browser clears the canvas. */
  saveImage(): Promise<Blob | null> {
    this.renderer.render(this.view, 0, this.lastShrink);
    return new Promise((resolve) => this.canvas.toBlob(resolve, 'image/png'));
  }

  private cameraMoved(): void {
    this.changed();
    this.onChange();
  }

  private step(): void {
    // One frame in flight at a time keeps the controls responsive on slow graphics cards.
    if (this.busy) return;
    const plan = this.pacer.plan(performance.now() - this.lastChange < SETTLE);
    if (plan.shrink !== this.lastShrink) {
      this.renderer.restart();
      this.lastShrink = plan.shrink;
    }
    const left = this.targetSamples - this.renderer.samples;
    if (left <= 0) {
      if (this.stale) this.renderer.render(this.view, 0, plan.shrink);
      this.stale = false;
      return;
    }
    plan.samples = Math.min(plan.samples, left);
    this.stale = false;
    this.busy = true;
    const begin = performance.now();
    this.renderer.render(this.view, plan.samples, plan.shrink);
    void this.renderer.device.queue.onSubmittedWorkDone().then(() => {
      this.busy = false;
      this.pacer.report(performance.now() - begin, plan);
      this.onFrame();
    });
  }
}
