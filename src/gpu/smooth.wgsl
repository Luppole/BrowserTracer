// Smooths the noise out of an image that has few samples. An edge-avoiding wavelet filter
// (à-trous) averages each pixel with neighbours that show the same surface in the same light.

struct Settings { size: vec2u, stride: i32, pad: u32 }

// Sums over all samples, written by the path tracer.
struct Guide { albedo: vec3f, squares: f32, normal: vec3f, depth: f32 }

@group(0) @binding(0) var<uniform> settings: Settings;
@group(0) @binding(1) var<storage, read> accumulated: array<vec4f>;
@group(0) @binding(2) var<storage, read> guides: array<Guide>;
// Light without surface colour in xyz, and the variance of its brightness in w.
@group(0) @binding(3) var<storage, read> source: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> result: array<vec4f>;

// Up to the first count the smooth image is shown alone. From the second on, only the exact one.
const FADE_START = 128.0;
const FADE_END = 1024.0;

fn luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn inside(p: vec2i) -> bool { return all(p >= vec2i(0)) && all(p < vec2i(settings.size)); }

fn at(p: vec2i) -> u32 { return u32(p.y) * settings.size.x + u32(p.x); }

fn albedo(i: u32) -> vec3f {
  return max(guides[i].albedo / max(accumulated[i].w, 1.0), vec3f(0.02));
}

fn light(i: u32) -> vec3f { return accumulated[i].xyz / max(accumulated[i].w, 1.0) / albedo(i); }

/// Splits the surface colour off, so that textures stay sharp, and estimates the noise.
@compute @workgroup_size(8, 8)
fn prepare(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let count = max(accumulated[i].w, 1.0);
  var color = light(i);

  var sum = 0.0;
  var squares = 0.0;
  var n = 0.0;
  var brightest = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = p + vec2i(x, y);
      if (!inside(q)) { continue; }
      let l = luminance(light(at(q)));
      sum += l;
      squares += l * l;
      n += 1.0;
      if (max(abs(x), abs(y)) == 1) { brightest = max(brightest, l); }
    }
  }
  // A lone pixel far brighter than all its neighbours is noise. Trust it more with each sample.
  let own = luminance(color);
  let most = brightest * (1.0 + count / 16.0);
  if (own > most && own > 0.0) { color *= max(most, own * min(1.0, count / FADE_END)) / own; }

  let mean = luminance(accumulated[i].xyz) / count;
  let scale = luminance(albedo(i));
  var variance = max(0.0, guides[i].squares / count - mean * mean) / count / (scale * scale);
  // A handful of samples say little about their own spread, so look at the neighbours as well.
  let around = max(0.0, squares / n - (sum / n) * (sum / n));
  variance = max(variance, around * clamp(1.0 - count / 16.0, 0.0, 1.0));
  result[i] = vec4f(color, variance);
}

@compute @workgroup_size(8, 8)
fn blur(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let center = source[i];
  let count = max(accumulated[i].w, 1.0);
  let normal = guides[i].normal / count;
  let depth = guides[i].depth / count;
  let brightness = luminance(center.xyz);

  // Blurring the variance a little steadies the filter.
  var variance = 0.0;
  var total = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let q = p + vec2i(x, y);
      if (!inside(q)) { continue; }
      let w = f32((2 - abs(x)) * (2 - abs(y)));
      variance += source[at(q)].w * w;
      total += w;
    }
  }
  let tolerance = 2.5 * sqrt(variance / total) + 1e-4;

  var kernel = array<f32, 3>(0.375, 0.25, 0.0625);
  var sum = vec4f(0.0);
  var weights = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = p + vec2i(x, y) * settings.stride;
      if (!inside(q)) { continue; }
      let j = at(q);
      let other = source[j];
      let turn = guides[j].normal / count - normal;
      let far = abs(guides[j].depth / count - depth) / (0.02 * depth * f32(settings.stride) + 1e-4);
      let change = abs(luminance(other.xyz) - brightness) / tolerance;
      let w = kernel[abs(x)] * kernel[abs(y)] * exp(-100.0 * dot(turn, turn) - far - change);
      sum += vec4f(other.xyz * w, other.w * w * w);
      weights += w;
    }
  }
  result[i] = vec4f(sum.xyz / weights, sum.w / (weights * weights));
}

/// Puts the surface colour back, and fades to the exact image as its own noise disappears.
@compute @workgroup_size(8, 8)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let i = at(p);
  let count = max(accumulated[i].w, 1.0);
  let exact = accumulated[i].xyz / count;
  let fade = smoothstep(FADE_START, FADE_END, count);
  result[i] = vec4f(mix(source[i].xyz * albedo(i), exact, fade), 1.0);
}
