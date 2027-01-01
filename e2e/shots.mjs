// Saves a picture of each scene for the README: node e2e/shots.mjs [width] [height] [samples] [scene...]
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const [width = 960, height = 600, samples = 200] = process.argv.slice(2, 5).map(Number);
const only = process.argv.slice(5);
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
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(0);
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.browserTracer);
  await page.click('#toggle');
  const all = await page.evaluate(() => Object.keys(window.browserTracer.scenes));
  for (const scene of only.length ? only : all.filter((s) => s !== 'furnace')) {
    const url = await page.evaluate(
      async ({ scene, samples }) => {
        const { app, scenes } = window.browserTracer;
        app.load(scenes[scene]());
        app.resolution = 1;
        app.fit();
        // Smoothing every frame costs time here, and only the last one is saved.
        app.view.smooth = false;
        app.targetSamples = samples;
        await new Promise((resolve) => {
          const timer = setInterval(() => {
            if (app.renderer.samples < samples) return;
            clearInterval(timer);
            resolve();
          }, 50);
        });
        app.view.smooth = true;
        const blob = await app.saveImage();
        return new Promise((resolve) => {
          const reader = new window.FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
      },
      { scene, samples },
    );
    await writeFile(`${output}${scene}.png`, url.split(',')[1], 'base64');
    console.log(`saved ${scene}.png`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
