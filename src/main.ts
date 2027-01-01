import { App } from './app';
import { Renderer } from './gpu/renderer';
import { SCENES, TEST_SCENES } from './scene/library';
import { listenForGestures } from './ui/gestures';
import { decodeLink } from './ui/link';
import { setUpPanel } from './ui/panel';

declare global {
  interface Window {
    /** For the browser console and the GPU tests. */
    browserTracer?: { app: App; scenes: typeof SCENES & typeof TEST_SCENES };
  }
}

function giveUp(reason: string): void {
  document.getElementById('reason')!.textContent = reason;
  document.getElementById('unsupported')!.hidden = false;
  document.getElementById('panel')!.hidden = true;
  document.body.classList.add('collapsed');
}

async function main(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const renderer = await Renderer.create(canvas);
  if (!renderer) {
    giveUp(
      'This browser does not offer it, or it is turned off. Recent versions of Chrome, Edge and Safari have it on most computers and phones.',
    );
    return;
  }
  void renderer.device.lost.then(({ reason }) => {
    if (reason !== 'destroyed')
      giveUp('The graphics card stopped responding. Reload the page to start again.');
  });

  const app = new App(renderer, canvas);
  const link = decodeLink(location.hash);
  const id = link?.scene ?? 'golden';
  const scene = SCENES[id]();
  app.load(scene, link?.camera ?? scene.camera);
  setUpPanel(app, id);
  listenForGestures(canvas, {
    orbit: (dx, dy) => app.orbit(dx, dy),
    pan: (dx, dy) => app.pan(dx, dy),
    zoom: (factor) => app.zoom(factor),
    click: (x, y) => app.pick(x, y),
  });
  app.start();
  window.browserTracer = { app, scenes: { ...SCENES, ...TEST_SCENES } };
}

main().catch((error: unknown) => {
  console.error(error);
  giveUp('The tracer could not start on this graphics card.');
});
