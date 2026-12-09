/**
 * Light Bounce relief from an iPad or iPhone room scan (the Auto Map's
 * "Scan room for Depth mode"): every measured point knows where it lands on
 * the output, so the scan becomes a height image of the real wall and the
 * objects in front of it, seen from the projector. Light layers then cast
 * their shadows round those objects.
 *
 * Height is how far a point stands in front of the wall: its distance along
 * the projector's view, against a plane fitted through the scan (so a wall
 * the projector meets at an angle still reads flat). Pure, for tests.
 */
import { lensAspect, solveProjector, type CaptureSample, type DepthCapture } from '../scene3d/roomPhone';

export type ReliefImage = { width: number; height: number; /** RGBA, white = nearest the projector. */ data: Uint8ClampedArray };

/** Fewer points than this is not a usable scan. */
export const LIDAR_RELIEF_MIN_SAMPLES = 50;

/** Least-squares d ≈ a·u + b·v + c over the samples. */
function fitTrend(us: number[], vs: number[], ds: number[]): [number, number, number] {
  let suu = 0, suv = 0, svv = 0, su = 0, sv = 0, n = 0, sud = 0, svd = 0, sd = 0;
  for (let i = 0; i < ds.length; i++) {
    const u = us[i], v = vs[i], d = ds[i];
    suu += u * u; suv += u * v; svv += v * v; su += u; sv += v; n++;
    sud += u * d; svd += v * d; sd += d;
  }
  // Solve [[suu suv su][suv svv sv][su sv n]] x = [sud svd sd] (Cramer).
  const m = [suu, suv, su, suv, svv, sv, su, sv, n];
  const det = (a: number[]) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
  const D = det(m);
  if (Math.abs(D) < 1e-12) return [0, 0, n ? sd / n : 0];
  const col = (k: number) => { const c = m.slice(); c[k] = sud; c[k + 3] = svd; c[k + 6] = sd; return det(c) / D; };
  return [col(0), col(1), col(2)];
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/**
 * The scan as a height image over the output, `width` pixels wide (the
 * output's shape). Null when the scan holds too few points.
 */
export function reliefFromCapture(capture: DepthCapture, outputAspect: number, width = 320): ReliefImage | null {
  const samples: CaptureSample[] = capture.surfaces.flatMap((s) => s.samples)
    .filter((s) => s.uv.x >= 0 && s.uv.x <= 1 && s.uv.y >= 0 && s.uv.y <= 1 && s.p.every(Number.isFinite));
  if (samples.length < LIDAR_RELIEF_MIN_SAMPLES) return null;
  const aspect = Number.isFinite(outputAspect) && outputAspect > 0 ? Math.max(0.2, Math.min(5, outputAspect)) : 16 / 9;

  // Distance along the projector's view; the phone's own world if it cannot be solved.
  let ds: number[];
  try {
    const pr = solveProjector(samples, lensAspect(capture.screen, aspect));
    ds = samples.map((s) => (s.p[0] - pr.position[0]) * pr.fwd[0] + (s.p[1] - pr.position[1]) * pr.fwd[1] + (s.p[2] - pr.position[2]) * pr.fwd[2]);
  } catch {
    ds = samples.map((s) => Math.hypot(s.p[0], s.p[1], s.p[2]));
  }
  const us = samples.map((s) => s.uv.x), vs = samples.map((s) => s.uv.y);
  // The wall: a plane through the scan, refitted on the points behind it
  // (objects stand in front, so they pull the first fit forward).
  let [a, b, c] = fitTrend(us, vs, ds);
  for (let pass = 0; pass < 2; pass++) {
    const back = ds.map((d, i) => d - (a * us[i] + b * vs[i] + c));
    const cut = quantile(back, 0.4);
    const keep = back.map((r, i) => (r >= cut ? i : -1)).filter((i) => i >= 0);
    if (keep.length < LIDAR_RELIEF_MIN_SAMPLES / 2) break;
    [a, b, c] = fitTrend(keep.map((i) => us[i]), keep.map((i) => vs[i]), keep.map((i) => ds[i]));
  }
  const front = ds.map((d, i) => a * us[i] + b * vs[i] + c - d);
  const floor = quantile(front, 0.1);
  const span = Math.max(0.02, quantile(front, 0.98) - floor);

  const w = Math.max(8, Math.round(width));
  const h = Math.max(8, Math.round(w / aspect));
  const height = new Float32Array(w * h);
  const filled = new Uint8Array(w * h);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.min(w - 1, Math.floor(us[i] * w)), y = Math.min(h - 1, Math.floor(vs[i] * h));
    const k = y * w + x;
    const v = Math.min(1, Math.max(0, (front[i] - floor) / span));
    // Two points on one pixel: the nearer one is what the light meets.
    if (!filled[k] || v > height[k]) height[k] = v;
    filled[k] = 1;
  }
  // Grow the measured pixels into the gaps between them.
  for (let pass = 0; pass < Math.max(w, h); pass++) {
    const grow: [number, number][] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (filled[k]) continue;
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (filled[q]) { sum += height[q]; n++; }
      }
      if (n) grow.push([k, sum / n]);
    }
    if (!grow.length) break;
    for (const [k, v] of grow) { height[k] = v; filled[k] = 1; }
  }
  // One soft pass, so the shadows do not step at every scan point.
  const soft = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      sum += height[ny * w + nx]; n++;
    }
    soft[y * w + x] = sum / n;
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    const g = Math.round(soft[k] * 255);
    data[k * 4] = g; data[k * 4 + 1] = g; data[k * 4 + 2] = g; data[k * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}
