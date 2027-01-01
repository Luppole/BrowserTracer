// Runs the built app in Chromium and checks the physics of the traced images. Works without a
// graphics card, because Chromium then runs WebGPU on the processor.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const output = new URL('./output/', import.meta.url).pathname;
await mkdir(output, { recursive: true });
const server = await preview({ preview: { port: 0 } });
const browser = await chromium.launch({
  args: [
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
    '--use-angle=swiftshader',
  ],
});
const page = await browser.newPage({ viewport: { width: 400, height: 96 } });
page.setDefaultTimeout(60_000);
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  (${detail})`);
  if (!ok) failures++;
}

/** Traces a scene and returns the average and the extremes of its pixels. */
async function measure(scene, samples, { sampleLights = true, change = '' } = {}) {
  return page.evaluate(
    async ({ scene, samples, sampleLights, change }) => {
      const { app, scenes } = window.browserTracer;
      const made = scenes[scene]();
      if (change === 'lamps') {
        // A glowing ball next to rough metal and plastic, under a wide sun.
        made.materials[made.materials.findIndex((m) => m.name === 'Red ball')].kind = 'light';
        made.environment.sunSize = 60;
      }
      if (change === 'panorama') {
        // White all around again, but from a picture, which is sampled in a different way.
        const pixels = new Float32Array(64 * 32 * 3).fill(1);
        made.environment.panorama = { width: 64, height: 32, pixels };
      }
      app.load(made);
      app.view.sampleLights = sampleLights;
      app.view.clamp = 0;
      app.view.smooth = false;
      app.targetSamples = samples;
      app.changed();
      await new Promise((resolve) => {
        const timer = setInterval(() => {
          if (app.renderer.samples < samples) return;
          clearInterval(timer);
          resolve();
        }, 50);
      });
      const image = await app.renderer.read();
      const mean = [0, 0, 0];
      let low = Infinity;
      let high = -Infinity;
      for (let i = 0; i < image.length; i++) {
        if (i % 4 === 3) continue;
        mean[i % 4] += (image[i] * 4) / image.length;
        low = Math.min(low, image[i]);
        high = Math.max(high, image[i]);
      }
      return { mean, low, high };
    },
    { scene, samples, sampleLights, change },
  );
}

/** With names on the command line, only those parts run. */
const wanted = (part) => process.argv.length < 3 || process.argv.includes(part);
const show = (v) => v.map((x) => x.toFixed(4)).join(' ');

try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.browserTracer);

  if (wanted('furnace')) {
    const furnace = await measure('furnace', 128);
    check(
      'white objects disappear in a white world',
      furnace.mean.every((m) => Math.abs(m - 1) < 0.004),
      `mean ${show(furnace.mean)}, range ${furnace.low.toFixed(3)} to ${furnace.high.toFixed(3)}`,
    );
  }

  if (wanted('panorama')) {
    const { mean } = await measure('furnace', 64, { change: 'panorama' });
    check(
      'the same holds when the white world is a panorama',
      mean.every((m) => Math.abs(m - 1) < 0.006),
      `mean ${show(mean)}`,
    );
  }

  for (const [scene, samples, change] of [
    ['cornell', 240, ''],
    ['golden', 200, 'lamps'],
    ['studio', 120, ''],
  ]) {
    if (!wanted(scene)) continue;
    const aimed = await measure(scene, samples, { change });
    const blind = await measure(scene, samples * 2, { change, sampleLights: false });
    const worst = Math.max(...aimed.mean.map((m, i) => Math.abs(m / blind.mean[i] - 1)));
    check(
      `aiming at lights does not change the brightness of "${scene}"`,
      worst < 0.02,
      `${show(aimed.mean)} against ${show(blind.mean)}, off by ${(worst * 100).toFixed(2)}%`,
    );
  }

  if (wanted('smooth')) {
    // The filter works across neighbours, so give it a larger image than the other parts need.
    await page.setViewportSize({ width: 504, height: 200 });
    const errors = await page.evaluate(async () => {
      const { app, scenes } = window.browserTracer;
      const trace = (samples) =>
        new Promise((resolve) => {
          app.targetSamples = samples;
          const timer = setInterval(() => {
            if (app.renderer.samples < samples) return;
            clearInterval(timer);
            resolve();
          }, 50);
        });
      app.load(scenes.cornell());
      app.view.sampleLights = true;
      app.view.smooth = true;
      await trace(6);
      app.renderer.render(app.view, 0);
      const first = [await app.renderer.read(), await app.renderer.read(true)];
      app.view.smooth = false;
      await trace(200);
      const final = await app.renderer.read();
      // Compare on a scale where the lamp does not outweigh everything else.
      const screen = (v) => v / (1 + v);
      return first.map((image) =>
        Math.sqrt(
          image.reduce((e, v, i) => e + (screen(v) - screen(final[i])) ** 2, 0) / image.length,
        ),
      );
    });
    check(
      'smoothing brings the first samples closer to the finished image',
      errors[1] < errors[0] * 0.75,
      `error ${errors[1].toFixed(4)} instead of ${errors[0].toFixed(4)}`,
    );
  }
  check('no errors in the console', problems.length === 0, problems.join('; ') || 'clean');
} finally {
  await browser.close();
  await server.close();
}
process.exit(failures ? 1 : 0);
