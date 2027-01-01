# BrowserTracer

A path tracer that runs in your browser. It follows light through glass, off metal and around corners, live on your own graphics card, with TypeScript and WebGPU and no runtime dependencies.

**[Open it](https://luppole.github.io/BrowserTracer/)** in a recent version of Chrome, Edge or Safari.

![The camera turns around a gold knot, the knot turns into glass, and then comes a photo studio](docs/demo.webp)

_Recorded with [`demo.mjs`](e2e/demo.mjs) frame by frame, with 14 samples for each pixel. Live, the picture is rougher while you move and clears up when you stop._

![A chrome knot, copper, glass and lacquer in a photo studio](docs/studio.png)

|                                                                                      |                                                                                             |                                                                                   |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| ![Diamonds that split light into colours](docs/diamonds.png)                         | ![A Cornell box with a glass ball](docs/cornell.png)                                        | ![Hundreds of marbles, with a shallow depth of field](docs/marbles.png)           |
| **Diamonds.** Each colour bends by a different amount, so the stones throw rainbows. | **Cornell box.** The walls tint each other, and the glass gathers light into a bright spot. | **Marbles.** About 500 balls in paint, glass and metal, seen through a wide lens. |

## What you can do

- **Look around.** Drag to turn, scroll or pinch to zoom, and drag with the right button or two fingers to move sideways. The arrow keys, plus and minus work too.
- **Click any object** to focus on it and change what it is made of: matte, metal, glass, plastic or a lamp.
- **Open your own model.** Drop a glTF (.glb) or OBJ file on the page. glTF models keep their colours, metal, roughness, bumps and glowing parts. Files stay on your computer.
- **Light it with a photo.** Drop an HDR panorama (.hdr) on the page, or use the built-in photo studio.
- **Move the sun**, open the lens for a blurrier background, and adjust the exposure.
- **Save the image** as a PNG, or **copy a link** to a scene and camera position.

![A boom box model with a glowing display](docs/model.png)

_A glTF model opened in BrowserTracer: [Boom Box](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BoomBox) by Microsoft, CC0._

## How it works

1. The scene is a list of spheres and triangles. [`bvh.ts`](src/scene/bvh.ts) sorts them into a tree of boxes with the binned surface area heuristic, so that a ray can skip most of them.
2. [`pathtracer.wgsl`](src/gpu/pathtracer.wgsl) is a compute shader. For each pixel it follows a ray from the lens through the scene, choosing a random bounce at every surface.
3. At each bounce it also aims straight at a light: the sun, a lamp, or a bright spot in the panorama. Both guesses are combined with multiple importance sampling, which removes most of the noise without changing the brightness.
4. Each frame adds new samples to a running average, so the picture clears up while you watch. [`pacer.ts`](src/ui/pacer.ts) measures your graphics card, and decides how many samples fit in a frame.
5. [`smooth.wgsl`](src/gpu/smooth.wgsl) cleans up the first frames. It averages neighbouring pixels that show the same surface in the same light, and fades out as real samples arrive, so the finished image is exact.
6. [`display.wgsl`](src/gpu/display.wgsl) turns the average into screen colours with the AgX or ACES tone curve.

Surfaces use GGX microfacets with visible normal sampling. Glass has exact Fresnel reflection, takes on colour with distance, and can spread light into its wavelengths.

One shortcut is on by default: very bright indirect samples are limited, to avoid white specks. This makes some bright spots behind glass a little dimmer than they should be. The physics tests turn it off.

## How it is tested

| Command            | What it checks                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `npm test`         | The tree finds the same hits as testing every object, meshes are closed, and links and files read correctly |
| `npm run test:gpu` | The physics of real traced images in Chromium                                                               |
| `npm run test:ui`  | The interface in Chromium, on a desktop and on a phone-sized screen                                         |
| `npm run lint`     | ESLint and Prettier                                                                                         |

The physics tests use two facts that hold for any correct renderer:

- **White objects disappear in a white world.** If every surface reflects all light and the sky has a brightness of 1, every pixel must average 1. The measured average is 1.0000.
- **Aiming at lights must not change the brightness.** Turning it off gives a much noisier image with the same average. The two stay within 2% of each other in the tests.

Both run without a graphics card, because Chromium can run WebGPU on the processor.

## Run it yourself

You need Node.js 22 or later.

```sh
git clone https://github.com/Luppole/BrowserTracer.git
cd BrowserTracer
npm install
npm run dev
```

The browser tests also need Chromium, which `npx playwright install chromium` downloads.

## Licence

[MIT](LICENSE)
