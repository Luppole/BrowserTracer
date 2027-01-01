// Uses the app the way a person would, on a desktop and on a phone-sized screen.
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const output = new URL('./output/', import.meta.url).pathname;
await mkdir(output, { recursive: true });
const server = await preview({ preview: { port: 0 } });
const address = server.resolvedUrls.local[0];
const args = [
  '--enable-unsafe-webgpu',
  '--use-webgpu-adapter=swiftshader',
  '--enable-features=Vulkan',
  '--use-vulkan=swiftshader',
  '--use-angle=swiftshader',
];
const browser = await chromium.launch({ args });
const problems = [];
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  ${detail}`);
  if (!ok) failures++;
}

async function open(options, hash = '') {
  const page = await browser.newPage(options);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  await page.goto(address + hash);
  await page.waitForFunction(() => window.browserTracer?.app.renderer.samples > 0);
  return page;
}
const camera = (page) => page.evaluate(() => window.browserTracer.app.view.camera);

try {
  const page = await open({ viewport: { width: 760, height: 480 }, acceptDownloads: true });
  await page.evaluate(() => {
    window.browserTracer.app.resolution = 0.25;
    window.browserTracer.app.fit();
  });

  const start = await camera(page);
  await page.mouse.move(200, 200);
  await page.mouse.down();
  await page.mouse.move(260, 215, { steps: 4 });
  await page.mouse.up();
  const turned = await camera(page);
  check('dragging turns the camera', turned.yaw !== start.yaw && turned.pitch > start.pitch);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(100);
  check('the wheel zooms in', (await camera(page)).distance < turned.distance);
  await page.focus('#view');
  await page.keyboard.press('ArrowLeft');
  check('arrow keys turn the camera', (await camera(page)).yaw !== turned.yaw);

  await page.click('#scenes button:has-text("Cornell box")');
  await page.mouse.click(228, 58);
  await page.waitForSelector('#material select');
  const lamp = await page.textContent('#material h2');
  check('clicking the lamp selects it', lamp === 'Ceiling lamp', lamp);
  await page.selectOption('#material select', 'glass');
  check('changing the material shows its settings', await page.isVisible('text=Refraction'));
  const lights = () => page.evaluate(() => window.browserTracer.app.scene.materials[3].kind);
  check('the scene uses the new material', (await lights()) === 'glass');

  await page.click('#share');
  check('the link names the scene', page.url().includes('scene=cornell'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  const png = await readFile(await download.path());
  check(
    'the image is saved as a PNG',
    png.subarray(1, 4).toString() === 'PNG',
    `${png.length} bytes`,
  );

  const upload = (name, text) =>
    page.setInputFiles('#file', { name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await upload(
    'tent.obj',
    'v 0 0 0\nv 4 0 0\nv 2 3 2\nv 2 0 4\nf 1 3 2\nf 2 3 4\nf 4 3 1\nf 1 2 4\n',
  );
  await page.waitForSelector('text=tent.obj: 4 triangles');
  check('an OBJ model opens', true);
  await upload('broken.obj', 'hello');
  await page.waitForSelector('text=The file has no faces.');
  check('a broken model is explained', true);

  // A single triangle with a one-pixel red texture.
  const corners = Buffer.from(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1).buffer);
  const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
  const gltf = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ name: 'Red', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ uri: `data:image/png;base64,${pixel}` }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 0, byteOffset: 36, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [{ buffer: 0, byteLength: 60 }],
    buffers: [{ uri: `data:;base64,${corners.toString('base64')}`, byteLength: 60 }],
  };
  await upload('flag.gltf', JSON.stringify(gltf));
  await page.waitForSelector('text=flag.gltf: 1 triangle');
  const texture = await page.evaluate(() => {
    const { scene } = window.browserTracer.app;
    return [scene.textures.colors[0].width, scene.materials[0].maps.color];
  });
  check('a glTF model opens with its texture', texture.join() === '1,0');

  const picture = (name, header, body) =>
    page.setInputFiles('#photo-file', {
      name,
      mimeType: 'image/vnd.radiance',
      buffer: Buffer.concat([Buffer.from(header), Buffer.from(body)]),
    });
  const blue = Array.from({ length: 4 * 2 }, () => [20, 40, 128, 129]).flat();
  await picture('blue.hdr', '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n', blue);
  await page.waitForSelector('text=The scene is now lit by blue.hdr.');
  check('an HDR panorama lights the scene', (await page.inputValue('#sky select')) === 'photo');
  await picture('broken.hdr', 'hello\n', []);
  await page.waitForSelector('text=This is not a Radiance HDR file.');
  await page.selectOption('#sky select', 'own');
  const own = await page.evaluate(() => {
    const { view, scene } = window.browserTracer.app;
    return view.environment.panorama === scene.environment.panorama;
  });
  check('the scene gets its own sky back', own);
  await page.screenshot({ path: `${output}ui.png` });
  await page.close();

  const view = '#scene=diamonds&view=0,0.5,0,5,1,0.4,30,0,5';
  const phone = await open({ viewport: { width: 375, height: 700 }, hasTouch: true }, view);
  check('a link restores the camera', (await camera(phone)).yaw === 1);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('nothing sticks out on a phone', overflow <= 0, `${overflow}px`);
  await phone.screenshot({ path: `${output}phone.png` });
  await phone.click('#toggle');
  const full = await phone.evaluate(() => document.getElementById('view').clientHeight);
  check('hiding the settings gives the image the whole screen', full === 700, `${full}px`);

  const old = await chromium.launch({ args: ['--disable-features=WebGPU'] });
  const plain = await old.newPage();
  await plain.goto(address);
  await plain.waitForSelector('#unsupported:visible');
  check('a browser without WebGPU gets an explanation', true);
  await old.close();

  check('no errors in the console', problems.length === 0, problems.join('; '));
} catch (error) {
  check('the run finished', false, String(error));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failures ? 1 : 0);
