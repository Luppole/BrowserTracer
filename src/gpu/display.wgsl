// Averages the samples and turns them into screen colours.

struct Display { size: vec2u, target_: vec2u, exposure: f32, curve: u32, pad: vec2u }

@group(0) @binding(0) var<uniform> display: Display;
@group(0) @binding(1) var<storage, read> accumulated: array<vec4f>;

@vertex
fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

fn pixel(p: vec2i) -> vec3f {
  let q = vec2u(clamp(p, vec2i(0), vec2i(display.size) - 1));
  let c = accumulated[q.y * display.size.x + q.x];
  return c.xyz / max(c.w, 1.0);
}

fn smooth_(at: vec2f) -> vec3f {
  let p = at - 0.5;
  let i = vec2i(floor(p));
  let f = fract(p);
  return mix(
    mix(pixel(i), pixel(i + vec2i(1, 0)), f.x),
    mix(pixel(i + vec2i(0, 1)), pixel(i + vec2i(1, 1)), f.x),
    f.y,
  );
}

fn toSrgb(c: vec3f) -> vec3f {
  let x = clamp(c, vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308));
}

// Fit of the AgX curve by Benjamin Wrensch. The result is ready for the screen.
fn agx(c: vec3f) -> vec3f {
  let into = mat3x3f(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104,
  );
  let back = mat3x3f(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116,
  );
  let x = (clamp(log2(max(into * c, vec3f(1e-10))), vec3f(-12.47393), vec3f(4.026069)) + 12.47393)
    / 16.5;
  let x2 = x * x;
  let x4 = x2 * x2;
  var y = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x
    - 0.00232;
  // A little more contrast and colour than the neutral look.
  y = pow(max(y, vec3f(0.0)), vec3f(1.35));
  y = mix(vec3f(dot(y, vec3f(0.2126, 0.7152, 0.0722))), y, 1.4);
  return clamp(back * y, vec3f(0.0), vec3f(1.0));
}

// Fit of the ACES curve by Stephen Hill.
fn aces(c: vec3f) -> vec3f {
  let into = mat3x3f(
    0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777,
  );
  let back = mat3x3f(
    1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602,
  );
  let v = into * c;
  return toSrgb(back * ((v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)));
}

@fragment
fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var c: vec3f;
  if (all(display.size == display.target_)) {
    c = pixel(vec2i(at.xy));
  } else {
    c = smooth_(at.xy / vec2f(display.target_) * vec2f(display.size));
  }
  c *= exp2(display.exposure);
  if (display.curve == 0u) { c = agx(c); } else if (display.curve == 1u) { c = aces(c); } else { c = toSrgb(c); }
  // A trace of noise hides the steps in smooth gradients.
  let noise = fract(52.9829189 * fract(dot(at.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(c + noise / 255.0, 1.0);
}
