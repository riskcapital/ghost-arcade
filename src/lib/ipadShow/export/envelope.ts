/**
 * Piecewise-linear envelopes: sampled values simplified to the fewest points that stay within a
 * tolerance (spec 4.1: within 1% of the value's range), and evaluated the way the iPad does
 * (linear between points, two points at one time are a step, held past the ends).
 */

/** Value at `t`, as the iPad's runner reads an envelope. */
export function envelopeValue(points: readonly [number, number][], t: number): number {
  if (!points.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, v1] = points[i];
    if (t < t1) {
      const [t0, v0] = points[i - 1];
      return t1 - t0 < 1e-9 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return points[points.length - 1][1];
}

/** Largest vertical distance of points (i, j) from the chord i → j. */
function worst(points: readonly [number, number][], i: number, j: number): { at: number; err: number } {
  const [t0, v0] = points[i];
  const [t1, v1] = points[j];
  let at = -1, err = 0;
  for (let k = i + 1; k < j; k++) {
    const [t, v] = points[k];
    const line = t1 - t0 < 1e-12 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    const e = Math.abs(v - line);
    if (e > err) { err = e; at = k; }
  }
  return { at, err };
}

function simplifyRun(points: readonly [number, number][], tol: number): [number, number][] {
  if (points.length <= 2) return points.map((p) => [p[0], p[1]]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    if (j - i < 2) continue;
    const w = worst(points, i, j);
    if (w.err > tol && w.at > 0) {
      keep[w.at] = 1;
      stack.push([i, w.at], [w.at, j]);
    }
  }
  const out: [number, number][] = [];
  for (let k = 0; k < points.length; k++) if (keep[k]) out.push([points[k][0], points[k][1]]);
  return out;
}

/**
 * The fewest points within `tol` of the samples. Samples are sorted by time; two samples at the
 * same time are a step and both are kept. Runs of equal values collapse to their ends.
 */
export function simplifyEnvelope(samples: readonly [number, number][], tol: number): [number, number][] {
  const points = samples.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])).slice().sort((a, b) => a[0] - b[0]);
  if (!points.length) return [];
  const out: [number, number][] = [];
  let start = 0;
  for (let k = 1; k <= points.length; k++) {
    const step = k < points.length && Math.abs(points[k][0] - points[k - 1][0]) < 1e-9;
    if (k === points.length || step) {
      const run = simplifyRun(points.slice(start, k), tol);
      for (const p of run) out.push(p);
      start = k;
    }
  }
  // Drop exact duplicates (same time, same value) left at run joins.
  const clean: [number, number][] = [];
  for (const p of out) {
    const last = clean[clean.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-12) continue;
    clean.push(p);
  }
  // A constant envelope is one point.
  if (clean.every((p) => Math.abs(p[1] - clean[0][1]) <= tol / 2)) return [[clean[0][0], clean[0][1]]];
  return clean;
}

/** 1% of the sampled range (at least `floor`). */
export function rangeTolerance(samples: readonly [number, number][], floor = 1e-4): number {
  let lo = Infinity, hi = -Infinity;
  for (const [, v] of samples) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return Math.max(floor, Number.isFinite(hi - lo) ? (hi - lo) * 0.01 : floor);
}
