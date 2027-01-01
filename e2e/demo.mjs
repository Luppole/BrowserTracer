// Records the moving demo in the README, frame by frame: node e2e/demo.mjs [samples] [shot...]
// It needs ffmpeg. Every frame gets the same number of samples, so the speed of the computer
// changes how long the recording takes, and not how it looks.
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const FPS = 12;
const [samples = 14] = process.argv.slice(2, 3).map(Number);
const only = process.argv.slice(3);

/** Each shot turns the camera from one angle to another. `glass` names a material that turns into glass. */
const shots = [
  { name: 'golden', scene: 'golden', frames: 22, yaw: [-0.25, 0.35], pitch: [0.14, 0.2] },
  {
    name: 'glass',
    scene: 'golden',
    frames: 16,
    yaw: [0.35, 0.83],
    pitch: [0.2, 0.2],
    glass: 'Gold knot',
  },
  { name: 'studio', scene: 'studio', frames: 16, yaw: [-0.3, 0.2] },
];

const output = new URL('./output/demo/', import.meta.url).pathname;
const wanted = shots.filter((s) => only.length === 0 || only.includes(s.name));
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
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.setDefaultTimeout(0);
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.browserTracer);
  await page.click('#toggle');
  for (const shot of wanted) {
    await rm(`${output}${shot.name}`, { recursive: true, force: true });
    await mkdir(`${output}${shot.name}`);
    await page.evaluate(({ scene, glass }) => {
      const { app, scenes } = window.browserTracer;
      app.load(scenes[scene]());
      app.resolution = 1;
      app.fit();
      if (!glass) return;
      const index = app.scene.materials.findIndex((m) => m.name === glass);
      app.editMaterial(index, { kind: 'glass', color: [0.97, 0.99, 0.98], roughness: 0, ior: 1.5 });
    }, shot);
    for (let i = 0; i < shot.frames; i++) {
      const t = i / (shot.frames - 1);
      const url = await page.evaluate(
        async ({ yaw, pitch, t, samples }) => {
          const { app } = window.browserTracer;
          const mix = ([from, to]) => from + (to - from) * t;
          app.view.camera = { ...app.view.camera, yaw: mix(yaw) };
          if (pitch) app.view.camera.pitch = mix(pitch);
          app.view.smooth = false;
          app.targetSamples = samples;
          app.changed();
          await new Promise((resolve) => {
            const timer = setInterval(() => {
              if (app.renderer.samples < samples) return;
              clearInterval(timer);
              resolve();
            }, 5);
          });
          app.view.smooth = true;
          const blob = await app.saveImage();
          return new Promise((resolve) => {
            const reader = new window.FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
        },
        { ...shot, t, samples },
      );
      const file = `${output}${shot.name}/${String(i).padStart(3, '0')}.png`;
      await writeFile(file, url.split(',')[1], 'base64');
    }
    console.log(`recorded ${shot.name}`);
  }
} finally {
  await browser.close();
  await server.close();
}

if (wanted.length === shots.length) {
  const inputs = shots.flatMap((s) => [
    '-framerate',
    `${FPS}`,
    '-i',
    `${output}${s.name}/%03d.png`,
  ]);
  const joined = shots.map((_, i) => `[${i}:v]`).join('');
  execFileSync(
    'ffmpeg',
    [
      ...['-y', '-loglevel', 'error', ...inputs],
      ...['-filter_complex', `${joined}concat=n=${shots.length}:v=1`],
      ...['-c:v', 'libwebp_anim', '-quality', '90', '-compression_level', '6', '-loop', '0'],
      new URL('../docs/demo.webp', import.meta.url).pathname,
    ],
    { stdio: 'inherit' },
  );
  console.log('saved docs/demo.webp');
}
process.exit(0);
