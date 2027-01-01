import type { App } from '../app';
import { CURVES } from '../gpu/renderer';
import { CLAY, SCENES, modelScene, type SceneId } from '../scene/library';
import { parseHdr, shrink, studio, type Panorama } from '../scene/panorama';
import { parseGltf } from '../scene/gltf';
import { decodeImages } from '../gpu/textures';
import { parseObj, standOnFloor } from '../scene/obj';
import { MATERIAL_KINDS, type Material, type MaterialKind, type Scene } from '../scene/types';
import { fromHex, toHex } from './color';
import { color, select, slider, type SliderOptions } from './controls';
import { encodeLink } from './link';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Connects the settings panel to the app. `current` is null while a loaded model is shown. */
export function setUpPanel(app: App, initial: SceneId): void {
  let current: SceneId | null = initial;
  const refreshers: (() => void)[] = [];
  const message = byId('message');

  // --- Scenes ---
  const buttons = new Map<SceneId, HTMLButtonElement>();
  const markCurrent = () => {
    for (const [id, button] of buttons) button.ariaPressed = String(id === current);
    byId<HTMLButtonElement>('share').disabled = current === null;
  };
  for (const id of Object.keys(SCENES) as SceneId[]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = SCENES[id]().name;
    button.addEventListener('click', () => {
      current = id;
      message.textContent = '';
      app.load(SCENES[id]());
      markCurrent();
    });
    buttons.set(id, button);
    byId('scenes').append(button);
  }
  markCurrent();

  const openModel = async (file: File) => {
    message.textContent = `Opening ${file.name}…`;
    try {
      let scene: Scene;
      if (/\.obj$/i.test(file.name)) {
        const mesh = parseObj(await file.text());
        scene = modelScene(file.name, [{ mesh: standOnFloor([mesh], 2)[0], material: 0 }], [CLAY]);
      } else {
        const { parts, materials, colors, data } = parseGltf(await file.arrayBuffer());
        const meshes = standOnFloor(
          parts.map((p) => p.mesh),
          2,
        );
        const placed = parts.map((part, i) => ({ ...part, mesh: meshes[i] }));
        scene = modelScene(file.name, placed, materials, await decodeImages(colors, data));
      }
      app.load(scene);
      current = null;
      markCurrent();
      // All but the two triangles of the floor.
      const count = scene.primitives.length - 2;
      message.textContent = `${file.name}: ${count.toLocaleString('en')} ${count === 1 ? 'triangle' : 'triangles'}`;
    } catch (error) {
      const why = error instanceof Error ? error.message : 'Something went wrong.';
      message.textContent = `Could not open ${file.name}. ${why}`;
    }
  };
  const file = byId<HTMLInputElement>('file');
  byId('open').addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    if (file.files?.[0]) void openModel(file.files[0]);
    file.value = '';
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const dropped = e.dataTransfer?.files[0];
    if (dropped) void (/\.hdr$/i.test(dropped.name) ? openPhoto(dropped) : openModel(dropped));
  });

  // --- Sky ---
  let photo: Panorama | null = null;
  const skies: Record<string, () => Panorama | null> = {
    own: () => null,
    studio: () => studio(),
    photo: () => photo,
  };
  let sky = 'own';
  const showSky = select(
    byId('sky'),
    'Sky',
    [
      ['own', 'From the scene'],
      ['studio', 'Photo studio'],
      ['photo', 'HDR panorama'],
    ],
    () => (app.view.environment.panorama === app.scene.environment.panorama ? 'own' : sky),
    (choice) => {
      const panorama = skies[choice]();
      if (choice !== 'own' && !panorama) {
        message.textContent = 'Open an HDR panorama first.';
        showSky();
        return;
      }
      sky = choice;
      app.setPanorama(panorama);
    },
  );
  refreshers.push(showSky);
  const openPhoto = async (picture: File) => {
    message.textContent = `Opening ${picture.name}…`;
    try {
      photo = shrink(parseHdr(await picture.arrayBuffer()));
      sky = 'photo';
      app.setPanorama(photo);
      message.textContent = `The scene is now lit by ${picture.name}.`;
    } catch (error) {
      const why = error instanceof Error ? error.message : 'Something went wrong.';
      message.textContent = `Could not open ${picture.name}. ${why}`;
    }
  };
  const photoFile = byId<HTMLInputElement>('photo-file');
  byId('photo').addEventListener('click', () => photoFile.click());
  photoFile.addEventListener('change', () => {
    if (photoFile.files?.[0]) void openPhoto(photoFile.files[0]);
    photoFile.value = '';
  });

  // --- Selected material ---
  const material = byId('material');
  let shown: string | null = null;
  const showMaterial = () => {
    const index = app.selected;
    const key = index === null ? 'none' : `${index} ${app.scene.materials[index].kind}`;
    const identity = `${app.scene.name} ${key}`;
    if (identity === shown) return;
    shown = identity;
    const title = document.createElement('h2');
    material.replaceChildren(title);
    if (index === null) {
      title.textContent = 'Material';
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Click an object to change what it is made of.';
      material.append(hint);
      return;
    }
    const get = () => app.scene.materials[index];
    const edit = (change: Partial<Material>) => app.editMaterial(index, change);
    title.textContent = get().name;
    const kinds = MATERIAL_KINDS.map((k) => [k, capitalize(k)] as const);
    select(
      material,
      'Made of',
      kinds,
      () => get().kind,
      (kind) => {
        // A new lamp at strength 1 is barely visible, so give it a useful start.
        const strength = kind === 'light' && get().strength === 1 ? 5 : get().strength;
        edit({ kind: kind as MaterialKind, strength });
        showMaterial();
        material.querySelector('select')?.focus();
      },
    );
    color(
      material,
      'Colour',
      () => toHex(get().color),
      (hex) => edit({ color: fromHex(hex) }),
    );
    const property = (
      name: 'roughness' | 'ior' | 'dispersion' | 'strength',
      options: Omit<SliderOptions, 'get' | 'set'>,
    ) => slider(material, { ...options, get: () => get()[name], set: (v) => edit({ [name]: v }) });
    const { kind } = get();
    if (kind === 'metal' || kind === 'glass' || kind === 'plastic')
      property('roughness', { label: 'Roughness', min: 0, max: 1, step: 0.01 });
    if (kind === 'glass') {
      property('ior', { label: 'Refraction', min: 1, max: 2.6, step: 0.01 });
      property('dispersion', { label: 'Rainbow', min: 0, max: 0.3, step: 0.01 });
    }
    if (kind === 'light')
      property('strength', {
        label: 'Strength',
        min: 0,
        max: 40,
        step: 0.5,
        format: (v) => v.toFixed(1),
      });
  };

  // --- Sliders that change one setting each ---
  const add = (section: string, options: SliderOptions) =>
    refreshers.push(slider(byId(section), options));
  const degrees = (v: number) => `${Math.round(v)}°`;
  const whole = (v: number) => String(Math.round(v));
  const environment = (
    key: 'sunStrength' | 'sunElevation' | 'sunAzimuth' | 'sunSize' | 'turn' | 'brightness',
  ) => ({
    get: () => app.view.environment[key],
    set: (value: number) => {
      app.view.environment[key] = value;
      app.changed();
    },
  });
  const camera = (key: 'fov' | 'aperture' | 'focus') => ({
    get: () => app.view.camera[key],
    set: (value: number) => {
      app.view.camera = { ...app.view.camera, [key]: value };
      app.changed();
    },
  });

  add('light', { label: 'Sky light', min: 0, max: 4, step: 0.05, ...environment('brightness') });
  add('light', {
    label: 'Turn sky',
    min: -180,
    max: 180,
    step: 1,
    format: degrees,
    ...environment('turn'),
  });
  add('light', { label: 'Sun', min: 0, max: 10, step: 0.1, ...environment('sunStrength') });
  add('light', {
    label: 'Height',
    min: 1,
    max: 90,
    step: 1,
    format: degrees,
    ...environment('sunElevation'),
  });
  add('light', {
    label: 'Direction',
    min: -180,
    max: 180,
    step: 1,
    format: degrees,
    ...environment('sunAzimuth'),
  });
  add('light', {
    label: 'Size',
    min: 0.5,
    max: 30,
    step: 0.5,
    format: (v) => `${v.toFixed(1)}°`,
    ...environment('sunSize'),
  });
  add('light', {
    label: 'Exposure',
    min: -4,
    max: 4,
    step: 0.1,
    format: (v) => v.toFixed(1),
    get: () => app.view.exposure,
    set: (v) => {
      app.view.exposure = v;
      app.redraw();
    },
  });
  refreshers.push(
    select(
      byId('light'),
      'Film look',
      CURVES.map((name, i) => [String(i), name] as const),
      () => String(app.view.curve),
      (v) => {
        app.view.curve = Number(v);
        app.redraw();
      },
    ),
  );

  add('camera', {
    label: 'Zoom angle',
    min: 10,
    max: 90,
    step: 1,
    format: degrees,
    ...camera('fov'),
  });
  add('camera', {
    label: 'Blur',
    min: 0,
    max: 0.5,
    step: 0.005,
    format: (v) => v.toFixed(3),
    ...camera('aperture'),
  });
  add('camera', { label: 'Focus', min: 0.2, max: 30, step: 0.05, ...camera('focus') });

  add('quality', {
    label: 'Bounces',
    min: 1,
    max: 32,
    step: 1,
    format: whole,
    get: () => app.view.bounces,
    set: (v) => {
      app.view.bounces = v;
      app.changed();
    },
  });
  add('quality', {
    label: 'Samples',
    min: 100,
    max: 10000,
    step: 100,
    format: whole,
    get: () => app.targetSamples,
    set: (v) => {
      app.targetSamples = v;
    },
  });
  add('quality', {
    label: 'Resolution',
    min: 0.25,
    max: 1,
    step: 0.05,
    format: (v) => `${Math.round(v * 100)}%`,
    get: () => app.resolution,
    set: (v) => {
      app.resolution = v;
      app.fit();
    },
  });

  refreshers.push(
    select(
      byId('quality'),
      'Noise',
      [
        ['smooth', 'Smooth it away'],
        ['exact', 'Show it'],
      ],
      () => (app.view.smooth ? 'smooth' : 'exact'),
      (v) => {
        app.view.smooth = v === 'smooth';
        app.redraw();
      },
    ),
  );

  // --- Footer ---
  byId('save').addEventListener('click', () => {
    void app.saveImage().then((blob) => {
      if (!blob) {
        message.textContent = 'The browser could not save the image. Try a lower resolution.';
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${app.scene.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    });
  });
  byId('share').addEventListener('click', () => {
    if (!current) return;
    history.replaceState(null, '', `#${encodeLink(current, app.view.camera)}`);
    navigator.clipboard.writeText(location.href).then(
      () => (message.textContent = 'Copied a link to this scene and camera position.'),
      () => (message.textContent = 'The link is now in the address bar. Copy it from there.'),
    );
  });
  const toggle = byId('toggle');
  toggle.addEventListener('click', () => {
    const collapsed = document.body.classList.toggle('collapsed');
    toggle.textContent = collapsed ? 'Settings' : 'Hide';
    toggle.ariaExpanded = String(!collapsed);
  });

  const progress = byId('progress');
  app.onFrame = () => {
    const done = app.renderer.samples;
    progress.textContent = `${done.toLocaleString('en')} of ${app.targetSamples.toLocaleString('en')} samples`;
  };
  app.onChange = () => {
    refreshers.forEach((refresh) => refresh());
    showMaterial();
  };
  app.onChange();
}
