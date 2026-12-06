fn saturate3(value: vec3<f32>) -> vec3<f32> {
  return clamp(value, vec3<f32>(0.0), vec3<f32>(1.5));
}

fn luma(color: vec3<f32>) -> f32 {
  return dot(color, vec3<f32>(0.299, 0.587, 0.114));
}

fn hue_rotate(color: vec3<f32>, turns: f32) -> vec3<f32> {
  let angle = turns * 6.28318530718;
  let axis = normalize(vec3<f32>(1.0, 1.0, 1.0));
  return color * cos(angle) + cross(axis, color) * sin(angle) + axis * dot(axis, color) * (1.0 - cos(angle));
}

fn fract1(value: f32) -> f32 {
  return value - floor(value);
}

fn hash21(p: vec2<f32>) -> f32 {
  let q = fract(vec2<f32>(
    p.x * 127.1 + p.y * 311.7,
    p.x * 269.5 + p.y * 183.3,
  ));
  return fract1(sin(q.x + q.y) * 43758.5453123);
}

// Integer hashes for patterns keyed on cells and clock ticks. hash21 works
// on floats and loses its fraction once row * 311.7 + tick grows past a few
// million, which a seconds-since-launch clock reaches within minutes; these
// stay random however long the show runs.
fn fx_pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn fx_hash2u(a: u32, b: u32) -> f32 {
  return f32(fx_pcg(a ^ fx_pcg(b)) >> 8u) * (1.0 / 16777216.0);
}

fn fx_hash3u(a: u32, b: u32, c: u32) -> f32 {
  return f32(fx_pcg(a ^ fx_pcg(b ^ fx_pcg(c))) >> 8u) * (1.0 / 16777216.0);
}

// Clock ticks as an integer: whole ticks of time * rate, never negative.
fn fx_tick(time: f32, rate: f32) -> u32 {
  return u32(max(0.0, floor(time * rate)));
}

// A per-instance seed (a saved effect param) as a salt XORed into clock
// ticks, so two otherwise identical instances break up differently. Seed 0,
// which every instance saved before seeds existed has, salts nothing and
// keeps its old pattern exactly.
fn fx_seed_salt(seed: f32) -> u32 {
  let s = u32(clamp(round(seed), 0.0, 16777215.0));
  return select(0u, fx_pcg(s ^ 0x6d2b79f5u) | 1u, s != 0u);
}

// A random value for a cell (any float key) at a clock count n. Effects that
// re-roll on a clock tick use this instead of hash21(cell + tick): that float
// hash runs out of precision once the tick is a few thousand, which the
// seconds-since-launch clock reaches within minutes to hours, and the effect
// freezes. salt keeps separate streams apart.
fn fx_hash_key(key: vec2<f32>, n: f32, salt: u32) -> f32 {
  return fx_hash3u(bitcast<u32>(key.x) ^ salt, bitcast<u32>(key.y), u32(clamp(n, 0.0, 4294967040.0)));
}

// Value-noise lattice wrapped to a 1024-cell period. Below 1024 it is the
// same lattice as before; past it (noise drifting with the clock for hours)
// it repeats instead of collapsing into flat blocks.
fn fx_lattice(i: vec2<f32>) -> vec2<f32> {
  return i - floor(i / 1024.0) * 1024.0;
}

fn value_noise2d(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let a = hash21(fx_lattice(i));
  let b = hash21(fx_lattice(i + vec2<f32>(1.0, 0.0)));
  let c = hash21(fx_lattice(i + vec2<f32>(0.0, 1.0)));
  let d = hash21(fx_lattice(i + vec2<f32>(1.0, 1.0)));
  let v = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, v.x), mix(c, d, v.x), v.y);
}

fn fbm2d(p0: vec2<f32>) -> f32 {
  var p = p0;
  var v = 0.0;
  var amp = 0.5;
  for (var i = 0u; i < 4u; i = i + 1u) {
    v += value_noise2d(p) * amp;
    p *= 2.0;
    amp *= 0.5;
  }
  return v;
}

fn cellular2d(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  var min_d = 1.0;
  for (var yy = -1i; yy <= 1i; yy = yy + 1i) {
    for (var xx = -1i; xx <= 1i; xx = xx + 1i) {
      let g = vec2<f32>(f32(xx), f32(yy));
      let o = vec2<f32>(
        hash21(fx_lattice(i + g)),
        hash21(fx_lattice(i + g) + vec2<f32>(13.0)),
      );
      let r = g + o - f;
      min_d = min(min_d, dot(r, r));
    }
  }
  return sqrt(min_d);
}

fn aperture_mask(p: vec2<f32>, shape: u32) -> f32 {
  let r = length(p);
  if (r > 1.0) {
    return 0.0;
  }
  if (shape == 0u) {
    return 1.0;
  }
  let sides = select(8.0, 6.0, shape == 1u);
  let half_ang = 3.14159265 / sides;
  let ang = atan2(p.y, p.x);
  let folded = fract1((ang + half_ang) / (2.0 * half_ang)) * (2.0 * half_ang) - half_ang;
  let poly_r = cos(half_ang) / max(0.001, cos(folded));
  return select(0.0, 1.0, r <= poly_r);
}

// Defocus Bokeh's focus area: 0 inside it (sharp), rising to 1 (the full
// blur radius) across the falloff. focus = (x, y, size, falloff) in
// top-origin UV; distances run 0 at the focus point to 1 at the frame's
// corner (round focus) or its top and bottom edges (band focus).
fn bokeh_focus_blur(uv: vec2<f32>, mode: u32, focus: vec4<f32>, texel: vec2<f32>) -> f32 {
  let aspect = texel.y / max(texel.x, 0.000001);
  let center = clamp(focus.xy, vec2<f32>(0.0), vec2<f32>(1.0));
  let size = clamp(focus.z, 0.0, 1.0);
  let falloff = max(clamp(focus.w, 0.0, 1.0), 0.001);
  var d = abs(uv.y - center.y) * 2.0;
  if (mode != 2u) {
    let p = (uv - center) * vec2<f32>(aspect, 1.0);
    d = length(p) / length(vec2<f32>(aspect, 1.0) * 0.5);
  }
  return smoothstep(size, size + falloff, d);
}

fn displacement_offset(uv: vec2<f32>, t: f32, amount: f32) -> vec2<f32> {
  let scale = max(1.0, u.params0.x);
  let mode = u32(round(clamp(u.params0.z, 0.0, 3.0)));
  let turbulence = clamp(u.params0.w, 0.0, 1.0);
  let p = uv * scale + vec2<f32>(t, t * 0.7);
  var nx = 0.0;
  var ny = 0.0;
  if (mode == 0u) {
    nx = mix(value_noise2d(p), fbm2d(p), step(0.5, turbulence)) - 0.5;
    ny = mix(value_noise2d(p + vec2<f32>(71.3)), fbm2d(p + vec2<f32>(71.3)), step(0.5, turbulence)) - 0.5;
  } else if (mode == 1u) {
    nx = cellular2d(p) - 0.5;
    ny = cellular2d(p + vec2<f32>(71.3)) - 0.5;
  } else if (mode == 2u) {
    nx = sin(uv.y * scale * 6.28318530718 + t * 2.0);
    ny = sin(uv.x * scale * 6.28318530718 + t * 2.0);
  } else {
    let d = uv - vec2<f32>(0.5);
    let r = length(d);
    let ripple = sin(r * scale * 6.28318530718 - t * 3.0);
    let dir = select(vec2<f32>(1.0, 0.0), d / r, r > 0.001);
    nx = dir.x * ripple;
    ny = dir.y * ripple;
  }
  return vec2<f32>(nx, ny) * clamp(amount, 0.0, 1.0) * 0.05;
}

fn vhs_hash11(seed: f32) -> f32 {
  return fract1(sin(seed * 12.9898) * 43758.5453123);
}

fn vhs_random(st: vec2<f32>) -> f32 {
  return fract1(sin(dot(st, vec2<f32>(12.9898, 78.233))) * 43758.5453123);
}

fn vhs_noise(st: vec2<f32>) -> f32 {
  let i = floor(st);
  let f = fract(st);
  let a = vhs_random(fx_lattice(i));
  let b = vhs_random(fx_lattice(i + vec2<f32>(1.0, 0.0)));
  let c = vhs_random(fx_lattice(i + vec2<f32>(0.0, 1.0)));
  let d = vhs_random(fx_lattice(i + vec2<f32>(1.0, 1.0)));
  let u2 = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u2.x) + (c - a) * u2.y * (1.0 - u2.x) + (d - b) * u2.x * u2.y;
}

fn sample_clamped(uv: vec2<f32>) -> vec4<f32> {
  let half_texel = vec2<f32>(0.5) / vec2<f32>(textureDimensions(source_tex));
  let mapped = u.source_rect.xy + clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * u.source_rect.zw;
  return textureSampleLevel(source_tex, source_sampler, clamp(mapped, u.source_rect.xy + half_texel, u.source_rect.xy + u.source_rect.zw - half_texel), 0.0);
}

fn sample_rgb(uv: vec2<f32>) -> vec3<f32> {
  return sample_clamped(uv).rgb;
}

fn rotate2d(value: vec2<f32>, angle: f32) -> vec2<f32> {
  let c = cos(angle);
  let s = sin(angle);
  return vec2<f32>(value.x * c - value.y * s, value.x * s + value.y * c);
}

fn rgb_to_ycbcr(c: vec3<f32>) -> vec3<f32> {
  let y = dot(c, vec3<f32>(0.299, 0.587, 0.114));
  let cb = -0.169 * c.r - 0.331 * c.g + 0.5 * c.b;
  let cr = 0.5 * c.r - 0.419 * c.g - 0.081 * c.b;
  return vec3<f32>(y, cb, cr);
}

fn hue_value(c: vec3<f32>) -> f32 {
  let maxc = max(c.r, max(c.g, c.b));
  let minc = min(c.r, min(c.g, c.b));
  let delta = maxc - minc;
  if (delta <= 0.00001) {
    return 0.0;
  }
  var hue = 0.0;
  if (maxc == c.r) {
    hue = (c.g - c.b) / delta;
  } else if (maxc == c.g) {
    hue = 2.0 + (c.b - c.r) / delta;
  } else {
    hue = 4.0 + (c.r - c.g) / delta;
  }
  return fract(hue / 6.0);
}

fn saturation_value(c: vec3<f32>) -> f32 {
  let maxc = max(c.r, max(c.g, c.b));
  let minc = min(c.r, min(c.g, c.b));
  return clamp((maxc - minc) / max(0.0001, maxc), 0.0, 1.0);
}

fn channel_value(c: vec4<f32>, channel: u32) -> f32 {
  if (channel == 1u) {
    return c.r;
  }
  if (channel == 2u) {
    return c.g;
  }
  if (channel == 3u) {
    return c.b;
  }
  if (channel == 4u) {
    return c.a;
  }
  return luma(c.rgb);
}

fn wave_signal(value: f32, waveform: u32) -> f32 {
  if (waveform == 1u) {
    return abs(fract(value / 6.28318530718 + 0.25) * 4.0 - 2.0) - 1.0;
  }
  if (waveform == 2u) {
    return fract(value / 6.28318530718) * 2.0 - 1.0;
  }
  if (waveform == 3u) {
    if (sin(value) >= 0.0) {
      return 1.0;
    }
    return -1.0;
  }
  return sin(value);
}

fn tonemap_aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + vec3<f32>(0.03))) / (x * (2.43 * x + vec3<f32>(0.59)) + vec3<f32>(0.14)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_reinhard(x: vec3<f32>) -> vec3<f32> {
  return x / (vec3<f32>(1.0) + x);
}

fn tonemap_hable(x: vec3<f32>) -> vec3<f32> {
  let A = 0.15;
  let B = 0.50;
  let C = 0.10;
  let D = 0.20;
  let E = 0.02;
  let F = 0.30;
  let W = 11.2;
  let n = ((x * (A * x + vec3<f32>(C * B)) + vec3<f32>(D * E)) / (x * (A * x + vec3<f32>(B)) + vec3<f32>(D * F))) - vec3<f32>(E / F);
  let wn = ((W * (A * W + C * B) + D * E) / (W * (A * W + B) + D * F)) - E / F;
  return clamp(n / vec3<f32>(wn), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_scurve(x: vec3<f32>) -> vec3<f32> {
  let t = smoothstep(vec3<f32>(0.0), vec3<f32>(1.0), x);
  return t * t * (vec3<f32>(3.0) - vec3<f32>(2.0) * t);
}

fn bloom_threshold_knee(col: vec3<f32>, threshold: f32, knee: f32) -> vec3<f32> {
  let br = max(col.r, max(col.g, col.b));
  let knee_amt = max(knee, 0.0001);
  var soft = clamp(br - threshold + knee_amt, 0.0, 2.0 * knee_amt);
  soft = soft * soft / (4.0 * knee_amt + 0.00001);
  let contribution = max(soft, br - threshold) / max(br, 0.00001);
  return col * contribution;
}

fn bloom_ring_sample(uv: vec2<f32>, px: vec2<f32>, radius: f32, anamorphic: f32) -> vec3<f32> {
  let aniso = clamp(anamorphic, 0.0, 1.0);
  let r = px * radius * vec2<f32>(1.0, 1.0 - aniso * 0.92);
  var acc = vec3<f32>(0.0);
  acc += sample_rgb(uv + r * vec2<f32>( 1.0,  0.0));
  acc += sample_rgb(uv + r * vec2<f32>(-1.0,  0.0));
  acc += sample_rgb(uv + r * vec2<f32>( 0.7,  0.7));
  acc += sample_rgb(uv + r * vec2<f32>(-0.7,  0.7));
  acc += sample_rgb(uv + r * vec2<f32>( 0.7, -0.7));
  acc += sample_rgb(uv + r * vec2<f32>(-0.7, -0.7));
  acc += sample_rgb(uv + r * vec2<f32>( 0.0,  1.0));
  acc += sample_rgb(uv + r * vec2<f32>( 0.0, -1.0));
  acc += sample_rgb(uv + r * vec2<f32>( 1.7,  0.0));
  acc += sample_rgb(uv + r * vec2<f32>(-1.7,  0.0));
  acc += sample_rgb(uv + r * vec2<f32>( 0.0,  1.7));
  acc += sample_rgb(uv + r * vec2<f32>( 0.0, -1.7));
  acc += sample_rgb(uv);
  return acc / 13.0;
}

fn colorama_cosine_palette(t: f32, a: vec3<f32>, b: vec3<f32>, c: vec3<f32>, d: vec3<f32>) -> vec3<f32> {
  return a + b * cos(6.28318530718 * (c * t + d));
}

fn colorama_palette(t: f32, palette: u32, hue_shift: f32) -> vec3<f32> {
  var a = vec3<f32>(0.5, 0.5, 0.5);
  var b = vec3<f32>(0.5, 0.5, 0.5);
  var c = vec3<f32>(1.0, 1.0, 1.0);
  var d = vec3<f32>(0.0, 0.33, 0.67);

  if (palette == 1u) {
    d = vec3<f32>(0.0, 0.1, 0.2);
  } else if (palette == 2u) {
    d = vec3<f32>(0.3, 0.2, 0.2);
  } else if (palette == 3u) {
    c = vec3<f32>(1.0, 1.0, 0.5);
    d = vec3<f32>(0.8, 0.9, 0.3);
  } else if (palette == 4u) {
    c = vec3<f32>(1.0, 0.7, 0.4);
    d = vec3<f32>(0.0, 0.15, 0.2);
  } else if (palette == 5u) {
    d = vec3<f32>(0.0, 0.1, 0.0);
  } else if (palette == 6u) {
    a = vec3<f32>(0.8, 0.8, 0.9);
    b = vec3<f32>(0.2, 0.4, 0.2);
    d = vec3<f32>(0.0, 0.25, 0.25);
  } else if (palette == 7u) {
    c = vec3<f32>(2.0, 1.0, 0.0);
    d = vec3<f32>(0.5, 0.2, 0.25);
  } else if (palette == 8u) {
    a = vec3<f32>(0.6, 0.4, 0.7);
    b = vec3<f32>(0.4, 0.4, 0.4);
    c = vec3<f32>(1.0, 1.0, 0.5);
    d = vec3<f32>(0.0, 0.15, 0.50);
  } else if (palette == 9u) {
    a = vec3<f32>(0.55, 0.45, 0.55);
    b = vec3<f32>(0.55, 0.5, 0.5);
    c = vec3<f32>(1.5, 1.5, 1.0);
    d = vec3<f32>(0.0, 0.5, 0.85);
  } else if (palette == 10u) {
    a = vec3<f32>(0.85, 0.8, 0.85);
    b = vec3<f32>(0.15, 0.18, 0.15);
    d = vec3<f32>(0.0, 0.33, 0.67);
  } else if (palette == 11u) {
    let h = fract1(hue_shift);
    d = vec3<f32>(h, h + 0.33, h + 0.67);
  }

  return colorama_cosine_palette(t, a, b, c, d);
}

fn dither_palette_snap(c: vec3<f32>, palette: u32) -> vec3<f32> {
  let lum = luma(c);
  if (palette == 1u) {
    let v = select(0.0, 1.0, lum >= 0.5);
    return vec3<f32>(v);
  }
  if (palette == 2u) {
    if (lum < 0.25) { return vec3<f32>(0.0, 0.0, 0.0); }
    if (lum < 0.5) { return vec3<f32>(0.0, 1.0, 1.0); }
    if (lum < 0.75) { return vec3<f32>(1.0, 0.0, 1.0); }
    return vec3<f32>(1.0, 1.0, 1.0);
  }
  if (palette == 3u) {
    let levels = vec3<f32>(2.0, 2.0, 1.0);
    return floor(clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)) * levels + vec3<f32>(0.5)) / max(levels, vec3<f32>(1.0));
  }
  if (palette == 4u) {
    if (lum < 0.25) { return vec3<f32>(0.05, 0.10, 0.03); }
    if (lum < 0.5) { return vec3<f32>(0.19, 0.38, 0.19); }
    if (lum < 0.75) { return vec3<f32>(0.55, 0.67, 0.32); }
    return vec3<f32>(0.80, 0.86, 0.55);
  }
  if (palette == 5u) {
    return vec3<f32>(lum * 1.25, lum * 0.72, lum * 0.18);
  }
  return c;
}

fn dither_threshold(kind: u32, cell: vec2<f32>, uv: vec2<f32>, color: vec3<f32>) -> f32 {
  if (kind == 1u) {
    return hash21(floor(cell * vec2<f32>(0.7, 1.3)) + vec2<f32>(19.0, 3.0));
  }
  if (kind == 2u) {
    let centered = fract(cell * 0.5) - vec2<f32>(0.5);
    return smoothstep(0.08, 0.48, length(centered));
  }
  if (kind == 3u) {
    let a = hash21(cell + vec2<f32>(0.0, 0.0));
    let b = hash21(cell + vec2<f32>(1.0, 0.0));
    let c = hash21(cell + vec2<f32>(0.0, 1.0));
    return (a * 0.55 + b * 0.25 + c * 0.20);
  }
  if (kind == 4u) {
    let n = hash21(floor(cell * 0.5) + vec2<f32>(luma(color) * 7.0, 11.0));
    return mix(fract(cell.x * 0.37 + cell.y * 0.63), n, 0.55);
  }
  let p = floor(cell);
  let base = fract(p.x * 0.125 + p.y * 0.375 + p.x * p.y * 0.0625);
  return mix(base, hash21(p), 0.28);
}

fn thermal_palette_native(t: f32, palette: u32) -> vec3<f32> {
  let x = clamp(t, 0.0, 1.0);
  if (palette == 1u) {
    if (x < 0.18) { return mix(vec3<f32>(0.0), vec3<f32>(0.28, 0.0, 0.45), x / 0.18); }
    if (x < 0.38) { return mix(vec3<f32>(0.28, 0.0, 0.45), vec3<f32>(0.0, 0.35, 1.0), (x - 0.18) / 0.20); }
    if (x < 0.62) { return mix(vec3<f32>(0.0, 0.35, 1.0), vec3<f32>(0.0, 1.0, 0.55), (x - 0.38) / 0.24); }
    if (x < 0.82) { return mix(vec3<f32>(0.0, 1.0, 0.55), vec3<f32>(1.0, 0.65, 0.0), (x - 0.62) / 0.20); }
    return mix(vec3<f32>(1.0, 0.65, 0.0), vec3<f32>(1.0), (x - 0.82) / 0.18);
  }
  if (palette == 2u) {
    if (x < 0.35) { return mix(vec3<f32>(1.0), vec3<f32>(0.35, 1.0, 1.0), x / 0.35); }
    if (x < 0.70) { return mix(vec3<f32>(0.35, 1.0, 1.0), vec3<f32>(0.0, 0.25, 1.0), (x - 0.35) / 0.35); }
    return mix(vec3<f32>(0.0, 0.25, 1.0), vec3<f32>(1.0, 0.0, 0.65), (x - 0.70) / 0.30);
  }
  if (palette == 3u) {
    if (x < 0.30) { return mix(vec3<f32>(0.0, 0.05, 0.0), vec3<f32>(0.0, 0.62, 0.12), x / 0.30); }
    if (x < 0.62) { return mix(vec3<f32>(0.0, 0.62, 0.12), vec3<f32>(0.95, 0.82, 0.0), (x - 0.30) / 0.32); }
    if (x < 0.86) { return mix(vec3<f32>(0.95, 0.82, 0.0), vec3<f32>(0.95, 0.22, 0.04), (x - 0.62) / 0.24); }
    return mix(vec3<f32>(0.95, 0.22, 0.04), vec3<f32>(1.0, 0.0, 0.65), (x - 0.86) / 0.14);
  }
  if (palette == 4u) {
    return vec3<f32>(x);
  }
  if (x < 0.2) { return mix(vec3<f32>(0.0, 0.0, 0.5), vec3<f32>(0.0, 0.5, 1.0), x * 5.0); }
  if (x < 0.4) { return mix(vec3<f32>(0.0, 0.5, 1.0), vec3<f32>(0.0, 1.0, 0.0), (x - 0.2) * 5.0); }
  if (x < 0.6) { return mix(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 1.0, 0.0), (x - 0.4) * 5.0); }
  if (x < 0.8) { return mix(vec3<f32>(1.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), (x - 0.6) * 5.0); }
  return mix(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(1.0), (x - 0.8) * 5.0);
}

fn rgb_to_hsv(c: vec3<f32>) -> vec3<f32> {
  let K = vec4<f32>(0.0, -0.33333333333, 0.66666666667, -1.0);
  let p = mix(vec4<f32>(c.bg, K.wz), vec4<f32>(c.gb, K.xy), step(c.b, c.g));
  let q = mix(vec4<f32>(p.xyw, c.r), vec4<f32>(c.r, p.yzx), step(p.x, c.r));
  let d = q.x - min(q.w, q.y);
  return vec3<f32>(
    abs(q.z + (q.w - q.y) / (6.0 * d + 0.0000000001)),
    d / (q.x + 0.0000000001),
    q.x,
  );
}

fn hsv_to_rgb(c: vec3<f32>) -> vec3<f32> {
  let K = vec4<f32>(1.0, 0.66666666667, 0.33333333333, 3.0);
  let p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}

fn false_color_dit_exposure(l: f32) -> vec3<f32> {
  if (l < 0.04) { return vec3<f32>(0.5, 0.0, 0.7); }
  if (l < 0.18) { return vec3<f32>(0.0, 0.0, 0.9); }
  if (l < 0.42) { return vec3<f32>(0.0, 0.8, 0.6); }
  if (l < 0.55) { return vec3<f32>(0.4, 0.8, 0.0); }
  if (l < 0.7) { return vec3<f32>(1.0, 1.0, 0.0); }
  if (l < 0.92) { return vec3<f32>(1.0, 0.5, 0.0); }
  return vec3<f32>(1.0, 0.0, 0.0);
}

fn false_color_zone_heat(l: f32) -> vec3<f32> {
  let n = clamp(l, 0.0, 1.0);
  return mix(
    mix(vec3<f32>(0.0, 0.0, 0.5), vec3<f32>(0.0, 0.7, 1.0), smoothstep(0.0, 0.4, n)),
    mix(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 1.0, 0.0), smoothstep(0.4, 0.7, n)),
    smoothstep(0.4, 0.55, n),
  ) + smoothstep(0.85, 1.0, n) * vec3<f32>(1.0, 0.2, 0.0);
}

fn false_color_resolve(l: f32) -> vec3<f32> {
  if (l < 0.05) { return vec3<f32>(0.0, 0.0, 1.0); }
  if (l > 0.95) { return vec3<f32>(1.0, 0.0, 0.0); }
  return vec3<f32>(l);
}

fn false_color_stripes(l: f32) -> vec3<f32> {
  let h = clamp(l, 0.0, 1.0);
  return vec3<f32>(
    sin(h * 9.42) * 0.5 + 0.5,
    sin(h * 9.42 + 2.094) * 0.5 + 0.5,
    sin(h * 9.42 + 4.189) * 0.5 + 0.5,
  );
}

fn highlight_rolloff_hue(src: vec3<f32>, threshold: f32, max_value: f32, amount: f32) -> vec3<f32> {
  let lum = luma(src);
  let over = max(0.0, lum - threshold);
  var compressed = threshold + over / (1.0 + over * (4.0 * amount));
  compressed = min(compressed, max_value);
  let scale = select(1.0, compressed / lum, lum > 0.001);
  return src * scale;
}

fn highlight_rolloff_channel(value: f32, threshold: f32, amount: f32, weight: f32) -> f32 {
  let denom = 1.0 + (value - threshold) * 4.0 * amount;
  let safe_denom = select(-0.001, 0.001, denom >= 0.0);
  let d = select(denom, safe_denom, abs(denom) < 0.001);
  let compressed = threshold + (value - threshold) / d;
  return min(value, mix(value, compressed, weight));
}

fn night_vision_tint(lum: f32, phosphor: u32) -> vec3<f32> {
  if (phosphor == 1u) {
    return vec3<f32>(lum, lum * 0.65, lum * 0.15);
  }
  if (phosphor == 2u) {
    return vec3<f32>(lum);
  }
  return vec3<f32>(lum * 0.2, lum, lum * 0.2);
}

fn blob_track_color(idx: u32, src_color: vec3<f32>) -> vec3<f32> {
  if (idx == 1u) { return vec3<f32>(0.0, 0.9, 1.0); }
  if (idx == 2u) { return vec3<f32>(1.0, 0.0, 0.8); }
  if (idx == 3u) { return vec3<f32>(1.0, 0.75, 0.0); }
  if (idx == 4u) { return vec3<f32>(1.0, 0.15, 0.15); }
  if (idx == 5u) { return vec3<f32>(0.2, 0.4, 1.0); }
  if (idx == 6u) { return vec3<f32>(1.0); }
  if (idx >= 7u) { return src_color; }
  return vec3<f32>(0.0, 1.0, 0.4);
}

fn blob_heat_color(t: f32, palette: u32) -> vec3<f32> {
  let x = clamp(t, 0.0, 1.0);
  if (palette == 1u) {
    if (x < 0.33) { return mix(vec3<f32>(0.27, 0.0, 0.33), vec3<f32>(0.28, 0.47, 0.64), x * 3.0); }
    if (x < 0.66) { return mix(vec3<f32>(0.28, 0.47, 0.64), vec3<f32>(0.13, 0.72, 0.55), (x - 0.33) * 3.0); }
    return mix(vec3<f32>(0.13, 0.72, 0.55), vec3<f32>(0.99, 0.91, 0.14), (x - 0.66) * 3.0);
  }
  if (palette == 2u) {
    let a = mix(vec3<f32>(0.05, 0.0, 0.53), vec3<f32>(0.8, 0.12, 0.56), x);
    let b = mix(vec3<f32>(0.8, 0.12, 0.56), vec3<f32>(0.94, 0.98, 0.13), x);
    return mix(a, b, x);
  }
  if (palette >= 3u) {
    let a = mix(vec3<f32>(0.0, 0.0, 0.02), vec3<f32>(0.7, 0.1, 0.45), x);
    let b = mix(vec3<f32>(0.7, 0.1, 0.45), vec3<f32>(1.0, 1.0, 0.75), x);
    return mix(a, b, x);
  }
  if (x < 0.25) { return mix(vec3<f32>(0.0, 0.0, 0.04), vec3<f32>(0.35, 0.0, 0.5), x * 4.0); }
  if (x < 0.5) { return mix(vec3<f32>(0.35, 0.0, 0.5), vec3<f32>(0.85, 0.2, 0.15), (x - 0.25) * 4.0); }
  if (x < 0.75) { return mix(vec3<f32>(0.85, 0.2, 0.15), vec3<f32>(1.0, 0.85, 0.1), (x - 0.5) * 4.0); }
  return mix(vec3<f32>(1.0, 0.85, 0.1), vec3<f32>(1.0, 1.0, 0.85), (x - 0.75) * 4.0);
}

fn blob_cell_bright(cell_idx: vec2<f32>, grid_res: f32) -> f32 {
  let center = (cell_idx + vec2<f32>(0.5)) / grid_res;
  if (center.x < 0.0 || center.x > 1.0 || center.y < 0.0 || center.y > 1.0) {
    return 0.0;
  }
  let half_cell = 0.5 / grid_res;
  var peak = luma(sample_rgb(center));
  peak = max(peak, luma(sample_rgb(center + vec2<f32>( half_cell, 0.0))));
  peak = max(peak, luma(sample_rgb(center + vec2<f32>(-half_cell, 0.0))));
  peak = max(peak, luma(sample_rgb(center + vec2<f32>(0.0,  half_cell))));
  peak = max(peak, luma(sample_rgb(center + vec2<f32>(0.0, -half_cell))));
  return peak;
}

fn blob_is_peak(cell_idx: vec2<f32>, grid_res: f32, threshold: f32) -> bool {
  let b = blob_cell_bright(cell_idx, grid_res);
  if (b < threshold) {
    return false;
  }
  let n1 = blob_cell_bright(cell_idx + vec2<f32>(1.0, 0.0), grid_res);
  let n2 = blob_cell_bright(cell_idx + vec2<f32>(-1.0, 0.0), grid_res);
  let n3 = blob_cell_bright(cell_idx + vec2<f32>(0.0, 1.0), grid_res);
  let n4 = blob_cell_bright(cell_idx + vec2<f32>(0.0, -1.0), grid_res);
  return b >= n1 && b >= n2 && b >= n3 && b >= n4;
}

fn p_or(value: f32, fallback: f32) -> f32 {
  return select(value, fallback, value <= 0.0);
}

fn effect_texel() -> vec2<f32> {
  return vec2<f32>(1.0) / max(u.resolution_time.xy, vec2<f32>(1.0));
}

fn w4_rot_x(a: f32) -> mat3x3<f32> {
  let s = sin(a);
  let c = cos(a);
  return mat3x3<f32>(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, c, -s), vec3<f32>(0.0, s, c));
}

fn w4_rot_y(a: f32) -> mat3x3<f32> {
  let s = sin(a);
  let c = cos(a);
  return mat3x3<f32>(vec3<f32>(c, 0.0, s), vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(-s, 0.0, c));
}

fn w4_rot_z(a: f32) -> mat3x3<f32> {
  let s = sin(a);
  let c = cos(a);
  return mat3x3<f32>(vec3<f32>(c, -s, 0.0), vec3<f32>(s, c, 0.0), vec3<f32>(0.0, 0.0, 1.0));
}

fn w4_sphere_uv(n: vec3<f32>) -> vec2<f32> {
  return vec2<f32>(atan2(n.z, n.x) / 6.28318530718 + 0.5, asin(clamp(n.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
}

fn w4_fresnel(n: vec3<f32>, rd: vec3<f32>, power: f32) -> f32 {
  return pow(1.0 - max(dot(n, -rd), 0.0), power);
}

fn w4_hash13(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(443.8975, 397.2973, 491.1871));
  p = p + vec3<f32>(dot(p, p.yzx + vec3<f32>(19.19)));
  return fract((p.x + p.y) * p.z);
}

fn w4_hsv2rgb(c: vec3<f32>) -> vec3<f32> {
  let p = abs(fract(c.xxx + vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3<f32>(3.0));
  return c.z * mix(vec3<f32>(1.0), clamp(p - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}

// Ray-sphere: returns t, negative on miss
fn w4_isect_sphere(ro: vec3<f32>, rd: vec3<f32>, r: f32) -> f32 {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - r * r;
  let h = b * b - c;
  if (h < 0.0) { return -1.0; }
  return -b - sqrt(h);
}

// Ray-AABB: returns vec4(normal.xyz, t); t negative on miss
fn w4_isect_box(ro: vec3<f32>, rd: vec3<f32>, r: vec3<f32>) -> vec4<f32> {
  let m = 1.0 / rd;
  let n = m * ro;
  let k = abs(m) * r;
  let t1 = -n - k;
  let t2 = -n + k;
  let t_n = max(max(t1.x, t1.y), t1.z);
  let t_f = min(min(t2.x, t2.y), t2.z);
  if (t_n > t_f || t_f < 0.0) { return vec4<f32>(0.0, 0.0, 0.0, -1.0); }
  let normal = -sign(rd) * step(vec3<f32>(t1.y, t1.z, t1.x), t1) * step(vec3<f32>(t1.z, t1.x, t1.y), t1);
  return vec4<f32>(normal, t_n);
}

// Ray-infinite-cylinder along Y: returns vec4(normal.xyz, t); t negative on miss
fn w4_isect_cyl_y(ro: vec3<f32>, rd: vec3<f32>, r: f32) -> vec4<f32> {
  let a = rd.x * rd.x + rd.z * rd.z;
  let b = 2.0 * (ro.x * rd.x + ro.z * rd.z);
  let c = ro.x * ro.x + ro.z * ro.z - r * r;
  let disc = b * b - 4.0 * a * c;
  if (disc < 0.0 || a < 1e-6) { return vec4<f32>(0.0, 0.0, 0.0, -1.0); }
  let t = (-b - sqrt(disc)) / (2.0 * a);
  if (t < 0.0) { return vec4<f32>(0.0, 0.0, 0.0, -1.0); }
  let hit = ro + rd * t;
  let n = normalize(vec3<f32>(hit.x, 0.0, hit.z));
  return vec4<f32>(n, t);
}

fn w4_sd_torus(p: vec3<f32>, big_r: f32, small_r: f32) -> f32 {
  let q = vec2<f32>(length(p.xz) - big_r, p.y);
  return length(q) - small_r;
}

