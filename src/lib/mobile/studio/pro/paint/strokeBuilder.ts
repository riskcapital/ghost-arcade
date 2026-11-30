/**
 * Pencil samples → brush stamps. Pure and deterministic (a seeded random), so a stored painting
 * draws the same every time and on every device.
 *
 * Each stamp is STAMP_FLOATS floats: x, y (painting px), size (px), angle (rad), alpha, u (0..1
 * along the stroke), rnd (0..1), softness (0 hard .. 1 soft), hue shift.
 */
import type { BrushDef } from './brushes';
import type { PaintSample, Stroke } from './paintDoc';

export const STAMP_FLOATS = 9;
const UPRIGHT = Math.PI / 2;

/** A small, fast seeded random (mulberry32). */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pressure through the brush's curve (0.85 by default: light touches stay light, mid pressure reaches mid size). */
export const pressureCurve = (p: number, curve = 0.85) => Math.pow(Math.min(1, Math.max(0, p)), curve);

/** The stroke's line, steadied: each point eases towards the Pencil by (1 − smoothing). The last point is the Pencil's. */
export function steady(samples: readonly PaintSample[], smoothing: number, width: number, height: number): PaintSample[] {
  if (samples.length < 3 || smoothing <= 0) return samples.map((s) => ({ ...s }));
  const k = 1 - Math.min(0.9, smoothing * 0.85);
  const out: PaintSample[] = [{ ...samples[0] }];
  let x = samples[0].x * width, y = samples[0].y * height;
  for (let i = 1; i < samples.length; i++) {
    const s = samples[i];
    x += (s.x * width - x) * k;
    y += (s.y * height - y) * k;
    out.push({ ...s, x: x / width, y: y / height });
  }
  const last = samples[samples.length - 1];
  out.push({ ...last });
  return out;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Stamps for a stroke at a painting size. */
export function buildStamps(stroke: Stroke, brush: BrushDef, width: number, height: number): Float32Array {
  const pts = steady(stroke.samples, brush.smoothing, width, height);
  const rnd = seeded(stroke.seed * 7919 + 17);
  // Length first, for taper and u.
  const seg: number[] = [0];
  for (let i = 1; i < pts.length; i++) seg.push(seg[i - 1] + Math.hypot((pts[i].x - pts[i - 1].x) * width, (pts[i].y - pts[i - 1].y) * height));
  const total = seg[seg.length - 1];
  const out: number[] = [];
  const stamp = (x: number, y: number, s: PaintSample, dist: number, dir: number) => {
    const flat = Math.max(0, 1 - s.alt / UPRIGHT);
    const p = pressureCurve(s.p, brush.curve);
    const u = total > 0 ? dist / total : 0;
    const tp = brush.taper > 0 && total > 0 ? Math.min(1, u / brush.taper, (1 - u) / brush.taper) : 1;
    const taper = tp * tp * (3 - 2 * tp);
    let size = stroke.size * lerp(brush.pressureSize[0], brush.pressureSize[1], p) * (1 + brush.tiltSize * flat) * (0.25 + 0.75 * taper);
    size *= 1 + (rnd() * 2 - 1) * brush.jitter.size;
    const alpha = stroke.opacity * brush.flow * lerp(brush.pressureOpacity[0], brush.pressureOpacity[1], p) * (0.6 + 0.4 * taper);
    let angle = brush.angle === 'azimuth' ? s.az : brush.angle === 'random' ? rnd() * Math.PI * 2 : dir;
    angle += (rnd() * 2 - 1) * brush.jitter.angle;
    const scatter = (rnd() * 2 - 1) * brush.jitter.scatter * size;
    const sx = x + Math.cos(dir + Math.PI / 2) * scatter, sy = y + Math.sin(dir + Math.PI / 2) * scatter;
    const soft = Math.min(1, Math.max(0, 1 - brush.hardness + brush.tiltSoft * flat));
    out.push(sx, sy, Math.max(0.5, size), angle, Math.min(1, alpha), u, rnd(), soft, (rnd() * 2 - 1) * brush.jitter.hue);
  };
  if (pts.length === 1 || total < 0.5) {
    const s = pts[pts.length - 1];
    stamp(s.x * width, s.y * height, s, 0, 0);
    return new Float32Array(out);
  }
  // Walk the line, one stamp every `spacing × size` px (the size where the stamp falls).
  let next = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const len = seg[i] - seg[i - 1];
    if (len <= 0) continue;
    const dir = Math.atan2((c.y - a.y) * height, (c.x - a.x) * width);
    while (next <= seg[i]) {
      const t = (next - seg[i - 1]) / len;
      const s: PaintSample = { x: lerp(a.x, c.x, t), y: lerp(a.y, c.y, t), p: lerp(a.p, c.p, t), alt: lerp(a.alt, c.alt, t), az: lerp(a.az, c.az, t), t: lerp(a.t, c.t, t) };
      stamp(s.x * width, s.y * height, s, next, dir);
      const size = out[out.length - STAMP_FLOATS + 2];
      next += Math.max(0.4, size * brush.spacing);
      if (out.length / STAMP_FLOATS > 60000) return new Float32Array(out);
    }
  }
  return new Float32Array(out);
}
