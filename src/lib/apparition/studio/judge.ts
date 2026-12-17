/**
 * Render-quality judge for Random. A candidate is rendered in the private
 * Studio preview, and two frames a moment apart are measured: exposure,
 * contrast, how much of the frame it fills, clipped highlights, fine detail,
 * framing and motion. The bands come from the built-in Specters rendered
 * through the same preview (Molting Mill, Cathedral Loom, Chrono Orrery,
 * Obsidian Flora, Fracture Engine), so "good" means "in the range the
 * hand-made scenes live in", not "compiles".
 */

export interface FrameStats {
  mean: number;
  contrast: number;
  coverage: number;
  clip: number;
  detail: number;
  color: number;
  /** Brightness-weighted centre of what is lit, 0..1 in x and y. */
  centroid: [number, number];
  /** Lit bounds: minX, minY, maxX, maxY, 0..1. */
  bbox: [number, number, number, number];
  /** Mean luminance change against the previous frame. */
  motion: number;
}

export interface Verdict {
  score: number;
  why: string[];
  stats: FrameStats;
}

/** Luminance of an RGBA frame, 0..1 per pixel. */
export function luminance(data: ArrayLike<number>, w: number, h: number): Float32Array {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  return L;
}

export function frameStats(data: ArrayLike<number>, w: number, h: number, previous?: Float32Array | null): FrameStats & { L: Float32Array } {
  const n = w * h;
  const L = luminance(data, w, h);
  let sum = 0, sum2 = 0, lit = 0, clip = 0, grad = 0, cx = 0, cy = 0, litSum = 0, diff = 0;
  let rg = 0, rg2 = 0, yb = 0, yb2 = 0;
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i];
    sum += l;
    sum2 += l * l;
    if (l > 0.06) {
      const x = i % w, y = (i / w) | 0;
      lit++;
      litSum += l;
      cx += x * l;
      cy += y * l;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (l > 0.97) clip++;
    const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255;
    const a = r - g, c = 0.5 * (r + g) - b;
    rg += a; rg2 += a * a; yb += c; yb2 += c * c;
    if (previous) diff += Math.abs(l - previous[i]);
  }
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    const i = y * w + x;
    grad += Math.abs(L[i] - L[i - 1]) + Math.abs(L[i] - L[i - w]);
  }
  const mean = sum / n;
  const sd = (s: number, s2: number) => Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
  return {
    L,
    mean,
    contrast: sd(sum, sum2),
    coverage: lit / n,
    clip: clip / n,
    detail: grad / n,
    color: Math.hypot(sd(rg, rg2), sd(yb, yb2)) + 0.3 * Math.hypot(rg / n, yb / n),
    centroid: lit ? [cx / litSum / w, cy / litSum / h] : [0.5, 0.5],
    bbox: lit ? [minX / w, minY / h, (maxX + 1) / w, (maxY + 1) / h] : [0.5, 0.5, 0.5, 0.5],
    motion: previous ? diff / n : 0,
  };
}

/** 1 inside [lo, hi], falling to 0 over `soft` outside it. */
const band = (v: number, lo: number, hi: number, soft: number) =>
  v < lo ? Math.max(0, 1 - (lo - v) / soft) : v > hi ? Math.max(0, 1 - (v - hi) / soft) : 1;

/** 1 when the form keeps some room at the frame's edges; lower as it covers and touches all of them. */
function crowding(s: FrameStats): number {
  const [x0, y0, x1, y1] = s.bbox;
  const touching = [x0 <= 0.01, y0 <= 0.01, x1 >= 0.99, y1 >= 0.99].filter(Boolean).length;
  return touching >= 4 && s.coverage > 0.85 ? 0.45 : touching >= 3 && s.coverage > 0.8 ? 0.7 : 1;
}

/** The built-ins measured 0.11–0.41 mean, 0.10–0.24 contrast, 0.30–0.98 coverage,
 *  0.013–0.15 detail and 0.04–0.21 motion (frames 0.7 s apart). */
export function judgeFrame(s: FrameStats): Verdict {
  const why: string[] = [];
  const parts: [number, string][] = [
    [band(s.mean, 0.08, 0.45, 0.07), s.mean < 0.08 ? 'too dark' : 'washed out'],
    [band(s.coverage, 0.14, 1, 0.12), 'too little on screen'],
    [band(s.contrast, 0.09, 0.3, 0.06), s.contrast < 0.09 ? 'flat contrast' : 'harsh contrast'],
    [band(s.clip, 0, 0.04, 0.06), 'blown highlights'],
    [band(s.detail, 0.012, 0.22, 0.012), s.detail < 0.012 ? 'little detail' : 'noisy'],
    [band(Math.hypot(s.centroid[0] - 0.5, s.centroid[1] - 0.5), 0, 0.17, 0.14), 'off centre'],
    [band(s.motion, 0.006, 0.3, 0.006), s.motion < 0.006 ? 'static' : 'strobing'],
    // Spilling over every edge reads as a texture, not a sculpture with room around it.
    [crowding(s), 'crowds the frame'],
  ];
  let product = 1;
  for (const [v, reason] of parts) {
    product *= Math.max(v, 0.001);
    if (v < 0.6) why.push(reason);
  }
  const color = band(s.color, 0.04, 1, 0.04);
  const score = Math.pow(product, 1 / parts.length) * (0.85 + 0.15 * color);
  return { score: Number(score.toFixed(3)), why, stats: s };
}

/** How the camera should move so the lit form sits centred and fills ~60% of the frame. */
export function framingCorrection(s: FrameStats): { distance: number; targetY: number } {
  const [x0, y0, x1, y1] = s.bbox;
  const fill = Math.max(x1 - x0, (y1 - y0) * (9 / 16) * (16 / 9));
  const edge = x0 <= 0.002 || y0 <= 0.002 || x1 >= 0.998 || y1 >= 0.998;
  let distance = 1;
  if (s.coverage < 0.14 || fill < 0.35) distance = Math.max(0.55, Math.min(1, fill / 0.6));
  else if (edge && s.coverage > 0.9) distance = 1.25;
  // Screen y grows downward: a form sitting low needs the camera to look lower.
  const targetY = (0.5 - s.centroid[1]) * 0.8;
  return { distance, targetY };
}
