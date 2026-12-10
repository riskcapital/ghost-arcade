/**
 * The Lines layer's per-line Look (edge feather, glow gain, taper, colour
 * along the line), each style's own controls, and the ripple, sparkle and
 * heartbeat effects: their packing into the native line record and their
 * shader code, kept out of linesNative.ts.
 *
 * Record slots (vec4 index: contents): 13 feather, glow gain, taper start,
 * taper end; 14 end colour rgb, gradient amount; 15 ripple amount and rate,
 * sparkle amount and rate; 16 heartbeat amount and rate.
 */
import { LINE_LOOK_DEFAULTS, LINE_STYLE_CONTROLS, type LineElement, type LineStroke } from '../lines/types';

const finite = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const unit = (value: unknown, fallback: number) => Math.max(0, Math.min(1, finite(value, fallback)));

/** Each style's own controls into their free slots (p0-p7); a line saved
 *  before a control existed gets its default. */
export function packStyleControls(stroke: LineStroke, p: number[]): void {
  const fields = stroke as unknown as Record<string, unknown>;
  for (const control of LINE_STYLE_CONTROLS[stroke.type] ?? []) {
    p[control.slot] = Math.max(control.min, Math.min(control.max, finite(fields[control.key], control.default)));
  }
}

/** The Look and the newer effects into the line record at float offset `e`. */
export function packLineLook(elements: Float32Array, e: number, element: Pick<LineElement, 'look' | 'effects'>): void {
  const look = element.look ?? {};
  elements[e + 52] = unit(look.feather, LINE_LOOK_DEFAULTS.feather);
  elements[e + 53] = Math.max(0, Math.min(3, finite(look.glow, LINE_LOOK_DEFAULTS.glow)));
  elements[e + 54] = unit(look.taperStart, 0);
  elements[e + 55] = unit(look.taperEnd, 0);
  const end = Array.isArray(look.endColor) ? look.endColor : LINE_LOOK_DEFAULTS.endColor;
  elements[e + 56] = unit(end[0], 1); elements[e + 57] = unit(end[1], 0.2); elements[e + 58] = unit(end[2], 0.8);
  elements[e + 59] = unit(look.gradient, 0);
  const fx = (type: string) => (element.effects ?? []).find((f) => f.type === type);
  const amount = (type: string) => unit(fx(type)?.amount, 0);
  const rate = (type: string) => Math.max(0.1, Math.min(8, finite(fx(type)?.speed, 1)));
  elements[e + 60] = amount('ripple'); elements[e + 61] = rate('ripple');
  elements[e + 62] = amount('sparkle'); elements[e + 63] = rate('sparkle');
  elements[e + 64] = amount('heartbeat'); elements[e + 65] = rate('heartbeat');
}

/** WGSL for the above, appended to the lines shader (ln_hash comes from it). */
export const LINES_LOOK_WGSL = /* wgsl */`
// A seven-segment digit (0-15, hex) in a cell: p.x along -1..1, p.y across -1..1 (up).
fn ln_seven_seg(p: vec2<f32>, value: i32) -> f32 {
  var masks = array<u32, 16>(0x3Fu, 0x06u, 0x5Bu, 0x4Fu, 0x66u, 0x6Du, 0x7Du, 0x07u, 0x7Fu, 0x6Fu, 0x77u, 0x7Cu, 0x39u, 0x5Eu, 0x79u, 0x71u);
  let m = masks[clamp(value, 0, 15)];
  let x = p.x / 0.55;
  let y = p.y / 0.8;
  let th = 0.16;
  var on = 0.0;
  // a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle.
  if ((m & 1u) != 0u && abs(y - 1.0) < th && abs(x) < 0.8) { on = 1.0; }
  if ((m & 2u) != 0u && abs(x - 0.8) < th && y > 0.0 && y < 1.0) { on = 1.0; }
  if ((m & 4u) != 0u && abs(x - 0.8) < th && y < 0.0 && y > -1.0) { on = 1.0; }
  if ((m & 8u) != 0u && abs(y + 1.0) < th && abs(x) < 0.8) { on = 1.0; }
  if ((m & 16u) != 0u && abs(x + 0.8) < th && y < 0.0 && y > -1.0) { on = 1.0; }
  if ((m & 32u) != 0u && abs(x + 0.8) < th && y > 0.0 && y < 1.0) { on = 1.0; }
  if ((m & 64u) != 0u && abs(y) < th && abs(x) < 0.8) { on = 1.0; }
  return on;
}

// Look: the width multiplier for the taper toward an open line's ends
// (e13.z start, e13.w end, shares of its length).
fn ln_look_taper(e13: vec4<f32>, s_norm: f32) -> f32 {
  if (e13.z <= 0.001 && e13.w <= 0.001) { return 1.0; }
  var taper = 1.0;
  if (e13.z > 0.001) { taper = min(taper, smoothstep(0.0, e13.z, s_norm)); }
  if (e13.w > 0.001) { taper = min(taper, smoothstep(0.0, e13.w, 1.0 - s_norm)); }
  return mix(0.06, 1.0, taper);
}

// Look and the newer effects on a style's colour and alpha: colour along the
// line toward the end colour (keeping the style's light and dark), edge
// feather, glow gain outside the core, then ripple, sparkle and heartbeat.
fn ln_look_finish(px: vec4<f32>, base_rgb: vec3<f32>, e13: vec4<f32>, e14: vec4<f32>, e15: vec4<f32>, e16: vec4<f32>,
    width: f32, d: f32, s_norm: f32, best_s: f32, t: f32, seed: f32, cov: f32) -> vec4<f32> {
  var rgb = px.rgb;
  var a = px.a;
  if (e14.w > 0.001) {
    let lum_w = vec3<f32>(0.299, 0.587, 0.114);
    let ratio = clamp(dot(rgb, lum_w) / max(dot(base_rgb, lum_w), 0.05), 0.0, 2.0);
    rgb = mix(rgb, clamp(e14.xyz * ratio, vec3<f32>(0.0), vec3<f32>(1.0)), s_norm * e14.w);
  }
  let hw = width * 0.5;
  if (e13.x > 0.001) {
    a = a * (1.0 - smoothstep(hw * (1.0 - e13.x), hw * (1.0 + e13.x * 1.5), d));
  }
  if (abs(e13.y - 1.0) > 0.001) {
    a = clamp(a * mix(1.0, e13.y, smoothstep(hw * 0.7, hw * 1.3, d)), 0.0, 1.0);
  }
  if (e15.x > 0.001) {
    a = a * mix(1.0, 0.5 + 0.5 * sin((s_norm * 8.0 - t * e15.y * 1.5) * 6.28318), e15.x);
  }
  if (e15.z > 0.001) {
    let cell = floor(best_s / 9.0);
    let tw = step(1.0 - e15.z * 0.3, ln_hash(cell * 3.1 + floor(t * e15.w * 6.0 + ln_hash(cell + seed * 7.0) * 8.0) * 1.3));
    rgb = mix(rgb, vec3<f32>(1.0), tw * 0.85);
    a = clamp(a + tw * cov * 0.8, 0.0, 1.0);
  }
  if (e16.x > 0.001) {
    let ph = fract(t * e16.y * 0.8);
    let beat2 = exp(-pow(ph * 14.0, 2.0)) + 0.65 * exp(-pow((ph - 0.2) * 14.0, 2.0)) + exp(-pow((ph - 1.0) * 14.0, 2.0));
    a = clamp(a * mix(1.0, 0.3 + 1.1 * beat2, e16.x), 0.0, 1.0);
  }
  return vec4<f32>(rgb, a);
}

// Data stream (stroke 19): bits or glyphs (binary, digits, hex, characters,
// bars) flowing along the line; returns (rgb, alpha).
fn ln_data_stream(e1: vec4<f32>, e2: vec4<f32>, e3: vec4<f32>, seed: f32, best_s: f32, best_side: f32, d: f32, half_w: f32, aa: f32, cov: f32, t: f32) -> vec4<f32> {
  let bit_len = max(2.0, e2.x);
  let flow = best_s - t * e2.y * 60.0;
  let cell = floor(flow / bit_len);
  let in_cell = fract(flow / bit_len);
  // Scramble: each cell's value changes this many times a second.
  let tick = floor(t * e3.y * 4.0 + ln_hash(cell * 2.9) * 4.0) * step(0.001, e3.y);
  let pick = ln_hash(cell + seed * 131.0 + tick * 17.0);
  let on = step(1.0 - clamp(e2.z, 0.05, 0.95), pick);
  let mode = i32(floor(e2.w + 0.5));
  let header = step(1.0 - e3.x, ln_hash(floor(flow / (bit_len * 16.0)) + 7.0)) * step(0.001, e3.x);
  var mark = 0.0;
  var glyph_cov = cov;
  if (mode == 0) {
    let long_bit = step(0.6, ln_hash(cell * 1.7 + 11.0 + tick * 3.0));
    let fill = select(0.45, 0.88, long_bit > 0.5);
    mark = on * step(in_cell, fill) * step(0.04, in_cell);
  } else {
    // Glyphs: x along the cell, y across the line (up on the line's left), both -1..1.
    let gh = max(1.0, half_w * e3.z);
    let gx = in_cell * 2.0 - 1.0;
    let gy = clamp(best_side * d / gh, -1.5, 1.5);
    glyph_cov = 1.0 - smoothstep(gh - aa, gh + aa, d);
    if (mode == 1 || mode == 2 || mode == 3) {
      var value = 0;
      if (mode == 1) { value = select(0, 1, pick > 0.5); }
      if (mode == 2) { value = i32(floor(pick * 9.999)); }
      if (mode == 3) { value = i32(floor(pick * 15.999)); }
      // The line's side runs opposite to screen up here: flip y so digits stand upright.
      mark = ln_seven_seg(vec2<f32>(gx, -gy), value);
    } else if (mode == 4) {
      // Characters: a 3 x 5 pixel glyph per cell, its pixels set by the cell's value.
      let ux = (gx * 0.5 + 0.5 - 0.15) / 0.7;
      let uy = (gy * 0.5 + 0.5 - 0.08) / 0.84;
      if (ux >= 0.0 && ux < 1.0 && uy >= 0.0 && uy < 1.0) {
        let px = floor(ux * 3.0);
        let py = floor(uy * 5.0);
        mark = step(0.45, ln_hash(pick * 977.0 + px * 7.0 + py * 13.0)) * on;
      }
    } else {
      // Bars: one bar per cell, its height the cell's value.
      let bar_h = 0.15 + 0.85 * pick;
      mark = step(abs(gy), bar_h) * step(0.15, in_cell) * step(in_cell, 0.75);
    }
  }
  return vec4<f32>(mix(e1.rgb, vec3<f32>(1.0), header * 0.6), e1.a * glyph_cov * clamp(mark + header * 0.6, 0.0, 1.0) + e1.a * e3.w * (1.0 - smoothstep(0.5, 0.5 + aa, d)));
}
`;
