/**
 * The projector solved on trusted depth only.
 *
 * `fitProjector` (meshMap.ts) pairs every LiDAR cell with the stripe cell it
 * sees. Two things limit that: a stripe cell's centre is only good to half a
 * cell (a 32 px cell is ±16 px), and a single LiDAR reading is noisy, worst
 * on dark, shiny or thin things (tubes, cables). Here the LiDAR is only a
 * prior: it says where the big flat surfaces are (wall, floor, ceiling),
 * fitted as planes from thousands of readings each, and the measurements are
 * the stripe EDGES (exact projector columns and rows, sub-pixel in the
 * photo) that fall on those planes, each placed in 3D where its camera ray
 * meets its plane. No single LiDAR reading decides any point.
 *
 * The result is the 3x4 projector P (camera metres -> projector pixels) and
 * the same projector as a pinhole with square pixels (K, R, t), which is
 * what a 3D view of the room from the projector (the splat layer) needs.
 *
 * Pure TypeScript, no DOM. Camera space is meshMap's: x right, y down, z forward.
 */
import { choleskySolve, symmetricEigen, type DepthScan, type Intrinsics, type ProjectorModel, type ScanGrid } from './meshMap';
import type { Decoded } from './structuredLight';

export type Vec3 = [number, number, number];
/** A plane n·X = d (n unit, d > 0: the camera is on the side n points away from). */
export type Plane = { n: Vec3; d: number; cells: Int32Array; rms: number };
/** One exact stripe measurement: the 3D point and the projector column (axis 0) or row (axis 1) that lands on it. */
export type Observation = { X: number; Y: number; Z: number; axis: 0 | 1; value: number };
/** A pinhole with square pixels: u = f·x/z + cx, v = f·y/z + cy for x = R·X + t (projector frame, y down, z forward). */
export type Pinhole = { f: number; cx: number; cy: number; R: number[]; t: Vec3 };

export type TrustedProjector = ProjectorModel & {
  trusted: true;
  planes: number;
  observations: number;
  /** RMS of the exact edge measurements against P, projector pixels. */
  edgeRmsPx: number;
  pinhole: Pinhole;
  /** RMS of the same measurements against the square-pixel pinhole. */
  pinholeRmsPx: number;
};

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Planes from the LiDAR
// ---------------------------------------------------------------------------

/** LiDAR noise grows with distance: what still counts as on a plane, metres. */
const planeTolerance = (z: number) => 0.012 + 0.005 * z;

function fitPlane(xyz: Float32Array, cells: ArrayLike<number>): { n: Vec3; d: number; rms: number } | null {
  if (cells.length < 3) return null;
  let mx = 0, my = 0, mz = 0;
  for (let k = 0; k < cells.length; k++) { const g = cells[k]; mx += xyz[g * 3]; my += xyz[g * 3 + 1]; mz += xyz[g * 3 + 2]; }
  mx /= cells.length; my /= cells.length; mz /= cells.length;
  const m = new Float64Array(9);
  for (let k = 0; k < cells.length; k++) {
    const g = cells[k];
    const a = xyz[g * 3] - mx, b = xyz[g * 3 + 1] - my, c = xyz[g * 3 + 2] - mz;
    m[0] += a * a; m[1] += a * b; m[2] += a * c; m[4] += b * b; m[5] += b * c; m[8] += c * c;
  }
  m[3] = m[1]; m[6] = m[2]; m[7] = m[5];
  const eigen = symmetricEigen(m, 3);
  let n = eigen.vectors[0] as Vec3;
  let d = n[0] * mx + n[1] * my + n[2] * mz;
  if (d < 0) { n = [-n[0], -n[1], -n[2]]; d = -d; }
  return { n, d, rms: Math.sqrt(Math.max(0, eigen.values[0]) / cells.length) };
}

/**
 * The large flat surfaces the projector lights (wall, floor, ceiling), by
 * RANSAC then least squares, largest first. Each keeps only cells whose four
 * neighbours are on it too, so readings that straddle an edge stay out.
 */
export function findPlanes(grid: ScanGrid, options: { maxPlanes?: number; minShare?: number; minCells?: number; seed?: number } = {}): Plane[] {
  const { width: w, height: h, xyz } = grid;
  const random = mulberry32(options.seed ?? 7);
  let left: number[] = [];
  for (let g = 0; g < w * h; g++) if (grid.hasXyz[g] && grid.hasProj[g]) left.push(g);
  const total = left.length;
  const minCells = Math.max(options.minCells ?? 300, Math.round(total * (options.minShare ?? 0.04)));
  const planes: Plane[] = [];
  const off = (p: { n: Vec3; d: number }, g: number) => Math.abs(p.n[0] * xyz[g * 3] + p.n[1] * xyz[g * 3 + 1] + p.n[2] * xyz[g * 3 + 2] - p.d);
  const within = (p: { n: Vec3; d: number }, g: number) => off(p, g) < planeTolerance(xyz[g * 3 + 2]);
  while (planes.length < (options.maxPlanes ?? 4) && left.length >= minCells) {
    const check = left.length > 4000 ? Array.from({ length: 4000 }, () => left[Math.floor(random() * left.length)]) : left;
    let best: { n: Vec3; d: number } | null = null, bestCount = 0;
    for (let iteration = 0; iteration < 500; iteration++) {
      const a = left[Math.floor(random() * left.length)], b = left[Math.floor(random() * left.length)], c = left[Math.floor(random() * left.length)];
      const p = fitPlane(xyz, [a, b, c]);
      if (!p || !Number.isFinite(p.n[0])) continue;
      // Three points: the smallest eigenvector is the exact normal (rms 0); reject near-collinear picks.
      const e1 = [xyz[b * 3] - xyz[a * 3], xyz[b * 3 + 1] - xyz[a * 3 + 1], xyz[b * 3 + 2] - xyz[a * 3 + 2]];
      const e2 = [xyz[c * 3] - xyz[a * 3], xyz[c * 3 + 1] - xyz[a * 3 + 1], xyz[c * 3 + 2] - xyz[a * 3 + 2]];
      const cr = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]);
      if (cr < 0.01 * 0.01) continue;
      let count = 0;
      for (const g of check) if (within(p, g)) count++;
      if (count > bestCount) { bestCount = count; best = p; }
    }
    if (!best || bestCount < minCells * (check.length / left.length)) break;
    // Least squares on the agreeing cells, twice.
    let plane: { n: Vec3; d: number; rms: number } = { ...best, rms: 0 };
    let cells = left.filter(g => within(plane, g));
    for (let round = 0; round < 2; round++) {
      const refit = fitPlane(xyz, cells);
      if (!refit) break;
      plane = refit;
      cells = left.filter(g => within(plane, g));
    }
    if (cells.length < minCells) break;
    // Membership, not each reading, is what counts (edges are placed on the fitted plane): close the
    // inlier mask over noise-sized gaps, then keep cells whose four neighbours are on it too.
    const on = new Uint8Array(w * h);
    for (const g of cells) on[g] = 1;
    const closed = dilateErode(on, w, h, 1);
    const core: number[] = [];
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const g = j * w + i;
      if (closed[g] && closed[g - 1] && closed[g + 1] && closed[g - w] && closed[g + w]) core.push(g);
    }
    // A plane must be one surface, not a slice through clutter: most of its cells inside a solid patch.
    const solid = core.length >= 0.5 * cells.length && core.length >= minCells / 2;
    if (solid) planes.push({ n: plane.n, d: plane.d, rms: plane.rms, cells: Int32Array.from(core) });
    const taken = solid ? closed : on;
    left = left.filter(g => !taken[g]);
  }
  return planes;
}

/** Morphological closing of a 0/1 mask with a square of the given radius (separable max then min). */
function dilateErode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (src: Uint8Array, grow: boolean, horizontal: boolean) => {
    const out = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let v = grow ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const x = horizontal ? i + k : i, y = horizontal ? j : j + k;
        const inside = x >= 0 && y >= 0 && x < w && y < h ? src[y * w + x] : 0;
        if (grow ? inside : !inside) { v = grow ? 1 : 0; break; }
      }
      out[j * w + i] = v;
    }
    return out;
  };
  const grown = pass(pass(mask, true, true), true, false);
  return pass(pass(grown, false, true), false, false);
}

/** Two planes at least this far from parallel pin a projector (one plane alone is a homography). */
function spansDepth(planes: Plane[]): boolean {
  for (let a = 0; a < planes.length; a++) for (let b = a + 1; b < planes.length; b++) {
    const dot = Math.abs(planes[a].n[0] * planes[b].n[0] + planes[a].n[1] * planes[b].n[1] + planes[a].n[2] * planes[b].n[2]);
    if (dot < Math.cos((20 * Math.PI) / 180)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Exact measurements on the planes
// ---------------------------------------------------------------------------

/** Where the camera ray through a photo point (normalised 0..1) meets a plane, or null behind the camera. */
export function rayOnPlane(k: Intrinsics, x: number, y: number, plane: { n: Vec3; d: number }): Vec3 | null {
  const rx = (x - k.cx) / k.fx, ry = (y - k.cy) / k.fy;
  const denom = plane.n[0] * rx + plane.n[1] * ry + plane.n[2];
  if (!(Math.abs(denom) > 1e-6)) return null;
  const z = plane.d / denom;
  return z > 0 ? [rx * z, ry * z, z] : null;
}

/**
 * The stripe edges that fall on a plane, each placed where its camera ray
 * meets that plane. Without edges (an old decode), the stripe cell centres
 * of the plane's depth cells, placed the same way.
 */
export function planeObservations(grid: ScanGrid, decoded: Decoded, k: Intrinsics, planes: Plane[], options: { budget?: number } = {}): Observation[] {
  const { width: w, height: h } = grid;
  const planeOf = new Int16Array(w * h).fill(-1);
  planes.forEach((p, index) => { for (const g of p.cells) planeOf[g] = index; });
  const out: Observation[] = [];
  const edges = decoded.edges;
  if (edges && edges.count > 0) {
    const budget = options.budget ?? 40000;
    // Keep edges spread over the planes: count first, then take every n-th.
    let onPlanes = 0;
    const cellOf = (x: number, y: number) => {
      const i = Math.floor((x / decoded.width) * w), j = Math.floor((y / decoded.height) * h);
      return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
    };
    for (let e = 0; e < edges.count; e++) { const g = cellOf(edges.x[e], edges.y[e]); if (g >= 0 && planeOf[g] >= 0) onPlanes++; }
    const step = Math.max(1, onPlanes / budget);
    let next = 0, seen = 0;
    for (let e = 0; e < edges.count; e++) {
      const g = cellOf(edges.x[e], edges.y[e]);
      if (g < 0 || planeOf[g] < 0) continue;
      if (seen++ < next) continue;
      next += step;
      const X = rayOnPlane(k, edges.x[e] / decoded.width, edges.y[e] / decoded.height, planes[planeOf[g]]);
      if (X) out.push({ X: X[0], Y: X[1], Z: X[2], axis: edges.axis[e] === 1 ? 1 : 0, value: edges.value[e] });
    }
    return out;
  }
  for (let g = 0; g < w * h; g++) {
    if (planeOf[g] < 0 || !grid.hasProj[g]) continue;
    const i = g % w, j = (g - i) / w;
    const X = rayOnPlane(k, (i + 0.5) / w, (j + 0.5) / h, planes[planeOf[g]]);
    if (!X) continue;
    out.push({ X: X[0], Y: X[1], Z: X[2], axis: 0, value: grid.proj[g * 2] });
    out.push({ X: X[0], Y: X[1], Z: X[2], axis: 1, value: grid.proj[g * 2 + 1] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The 3x4 projector from one-axis measurements
// ---------------------------------------------------------------------------

/** How far a projector P puts an observation from its measured column or row, pixels (Infinity behind it). */
export function observationError(P: ArrayLike<number>, o: Observation): number {
  const w = P[8] * o.X + P[9] * o.Y + P[10] * o.Z + P[11];
  if (!(w > 0)) return Infinity;
  const r = o.axis === 0 ? 0 : 4;
  return Math.abs((P[r] * o.X + P[r + 1] * o.Y + P[r + 2] * o.Z + P[r + 3]) / w - o.value);
}

function dltRows(obs: Observation[]): number[] {
  const m = new Float64Array(144), row = new Float64Array(12);
  for (const o of obs) {
    row.fill(0);
    const r = o.axis === 0 ? 0 : 4;
    row[r] = o.X; row[r + 1] = o.Y; row[r + 2] = o.Z; row[r + 3] = 1;
    row[8] = -o.value * o.X; row[9] = -o.value * o.Y; row[10] = -o.value * o.Z; row[11] = -o.value;
    for (let i = 0; i < 12; i++) { const ri = row[i]; if (!ri) continue; for (let j = 0; j < 12; j++) m[i * 12 + j] += ri * row[j]; }
  }
  return symmetricEigen(m, 12).vectors[0];
}

function orientObs(P: number[], obs: Observation[]): number[] {
  let ahead = 0;
  for (let i = 0; i < Math.min(obs.length, 64); i++) { const o = obs[i]; ahead += P[8] * o.X + P[9] * o.Y + P[10] * o.Z + P[11] > 0 ? 1 : -1; }
  return ahead >= 0 ? P : P.map(v => -v);
}

/** Damped Gauss-Newton on the one-axis errors (12 entries, kept unit length). */
function refineObs(P: number[], obs: Observation[]): number[] {
  let p = P.slice(), lambda = 1e-3;
  const cost = (q: number[]) => { let s = 0; for (const o of obs) { const e = observationError(q, o); s += Number.isFinite(e) ? e * e : 1e6; } return s; };
  let current = cost(p);
  const J = new Float64Array(12);
  for (let iteration = 0; iteration < 15; iteration++) {
    const jtj = new Float64Array(144), jtr = new Float64Array(12);
    for (const o of obs) {
      const h = [o.X, o.Y, o.Z, 1];
      const w = p[8] * h[0] + p[9] * h[1] + p[10] * h[2] + p[11];
      if (!(w > 0)) continue;
      const r0 = o.axis === 0 ? 0 : 4;
      const val = (p[r0] * h[0] + p[r0 + 1] * h[1] + p[r0 + 2] * h[2] + p[r0 + 3]) / w;
      J.fill(0);
      for (let k = 0; k < 4; k++) { J[r0 + k] = h[k] / w; J[8 + k] = -val * h[k] / w; }
      const res = o.value - val;
      for (let i = 0; i < 12; i++) { if (!J[i]) continue; jtr[i] += J[i] * res; for (let j = 0; j < 12; j++) jtj[i * 12 + j] += J[i] * J[j]; }
    }
    let improved = false;
    for (let attempt = 0; attempt < 6 && !improved; attempt++) {
      const damped = Float64Array.from(jtj);
      let trace = 0;
      for (let i = 0; i < 12; i++) trace += jtj[i * 13];
      for (let i = 0; i < 12; i++) damped[i * 13] += lambda * (jtj[i * 13] + (trace / 12) * 1e-6) + 1e-12;
      const step = choleskySolve(damped, 12, [jtr]);
      if (!step) { lambda *= 10; continue; }
      const next = p.map((v, i) => v + step[0][i]);
      const norm = Math.hypot(...next);
      for (let i = 0; i < 12; i++) next[i] /= norm;
      const c = cost(next);
      if (c < current) { p = next; current = c; lambda = Math.max(1e-7, lambda / 3); improved = true; }
      else lambda *= 10;
    }
    if (!improved) break;
  }
  return p;
}

/** Normalising both sides (Hartley) keeps the solve well conditioned; returns P in metres and pixels. */
export function solveFromObservations(obs: Observation[], seed: number): { P: number[]; inliers: Observation[] } | null {
  let cx = 0, cy = 0, cz = 0;
  for (const o of obs) { cx += o.X; cy += o.Y; cz += o.Z; }
  cx /= obs.length; cy /= obs.length; cz /= obs.length;
  let cu = 0, cv = 0, nu = 0, nv = 0;
  for (const o of obs) if (o.axis === 0) { cu += o.value; nu++; } else { cv += o.value; nv++; }
  if (nu < 20 || nv < 20) return null;
  cu /= nu; cv /= nv;
  let d3 = 0, d2 = 0;
  for (const o of obs) { d3 += Math.hypot(o.X - cx, o.Y - cy, o.Z - cz); d2 += Math.abs(o.value - (o.axis === 0 ? cu : cv)); }
  const s3 = Math.sqrt(3) / (d3 / obs.length || 1), s2 = 1 / (d2 / obs.length || 1);
  const norm: Observation[] = obs.map(o => ({ X: (o.X - cx) * s3, Y: (o.Y - cy) * s3, Z: (o.Z - cz) * s3, axis: o.axis, value: (o.value - (o.axis === 0 ? cu : cv)) * s2 }));
  const byAxis = [norm.filter(o => o.axis === 0), norm.filter(o => o.axis === 1)];
  const random = mulberry32(seed);
  const check = norm.length > 3000 ? Array.from({ length: 3000 }, () => norm[Math.floor(random() * norm.length)]) : norm;
  const threshold = 4 * s2;
  let best: number[] | null = null, bestCount = -1;
  for (let iteration = 0; iteration < 400; iteration++) {
    const sample: Observation[] = [];
    for (let k = 0; k < 7; k++) { sample.push(byAxis[0][Math.floor(random() * byAxis[0].length)]); sample.push(byAxis[1][Math.floor(random() * byAxis[1].length)]); }
    const candidate = orientObs(dltRows(sample), sample);
    let count = 0;
    for (const o of check) if (observationError(candidate, o) < threshold) count++;
    if (count > bestCount) { bestCount = count; best = candidate; if (count > 0.95 * check.length) break; }
  }
  if (!best) return null;
  let keep = norm.map((o, i) => [o, i] as const).filter(([o]) => observationError(best!, o) < threshold);
  if (keep.length < 100) return null;
  let refined = refineObs(orientObs(dltRows(keep.map(k => k[0])), keep.map(k => k[0])), keep.map(k => k[0]));
  // Tighten the gate to what the edges really scatter by (3 sigma, robustly), then once more.
  for (let round = 0; round < 2; round++) {
    const errors = norm.map(o => observationError(refined, o) / s2).filter(Number.isFinite).sort((a, b) => a - b);
    const sigma = 1.4826 * errors[errors.length >> 1];
    const gate = Math.min(threshold, Math.max(1.5, 3 * sigma) * s2);
    keep = norm.map((o, i) => [o, i] as const).filter(([o]) => observationError(refined, o) < gate);
    if (keep.length < 100) return null;
    refined = refineObs(refined, keep.map(k => k[0]));
  }
  // Back to metres and pixels: P = T2^-1 P' T3, with T2 per axis (same scale, own centre).
  const t3 = [s3, 0, 0, -s3 * cx, 0, s3, 0, -s3 * cy, 0, 0, s3, -s3 * cz, 0, 0, 0, 1];
  const t2inv = [1 / s2, 0, cu, 0, 1 / s2, cv, 0, 0, 1];
  const pt3 = new Array(12).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) pt3[r * 4 + c] += refined[r * 4 + k] * t3[k * 4 + c];
  const P = new Array(12).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 3; k++) P[r * 4 + c] += t2inv[r * 3 + k] * pt3[k * 4 + c];
  return { P, inliers: keep.map(([, i]) => obs[i]) };
}

// ---------------------------------------------------------------------------
// As a pinhole with square pixels
// ---------------------------------------------------------------------------

const rodrigues = (w: Vec3): number[] => {
  const a = Math.hypot(w[0], w[1], w[2]);
  if (a < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = [w[0] / a, w[1] / a, w[2] / a];
  const c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
};
const toRotationVector = (R: number[]): Vec3 => {
  const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2));
  const a = Math.acos(c);
  if (a < 1e-9) return [0, 0, 0];
  const s = 2 * Math.sin(a);
  return [((R[7] - R[5]) / s) * a, ((R[2] - R[6]) / s) * a, ((R[3] - R[1]) / s) * a];
};

/** P = K [R | t] by RQ (Gram-Schmidt on the rows); K's skew and aspect are reported, not kept. */
export function decomposeProjector(P: ArrayLike<number>): { fx: number; fy: number; skew: number; cx: number; cy: number; R: number[]; t: Vec3 } | null {
  const m1 = [P[0], P[1], P[2]], m2 = [P[4], P[5], P[6]], m3 = [P[8], P[9], P[10]];
  const s = Math.hypot(m3[0], m3[1], m3[2]);
  if (!(s > 0)) return null;
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sc = (a: number[], k: number) => a.map(v => v * k);
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
  const a1 = sc(m1, 1 / s), a2 = sc(m2, 1 / s), r3 = sc(m3, 1 / s);
  const cx = dot(a1, r3), cy = dot(a2, r3);
  const b2 = sub(a2, sc(r3, cy));
  const fy = Math.hypot(b2[0], b2[1], b2[2]);
  const r2 = sc(b2, 1 / fy);
  const skew = dot(a1, r2);
  const b1 = sub(sub(a1, sc(r3, cx)), sc(r2, skew));
  const fx = Math.hypot(b1[0], b1[1], b1[2]);
  const r1 = sc(b1, 1 / fx);
  const p4 = [P[3] / s, P[7] / s, P[11] / s];
  const tz = p4[2], ty = (p4[1] - cy * tz) / fy, tx = (p4[0] - skew * ty - cx * tz) / fx;
  return { fx, fy, skew, cx, cy, R: [...r1, ...r2, ...r3], t: [tx, ty, tz] };
}

export function pinholeMatrix(k: Pinhole): number[] {
  const { f, cx, cy, R, t } = k;
  return [
    f * R[0] + cx * R[6], f * R[1] + cx * R[7], f * R[2] + cx * R[8], f * t[0] + cx * t[2],
    f * R[3] + cy * R[6], f * R[4] + cy * R[7], f * R[5] + cy * R[8], f * t[1] + cy * t[2],
    R[6], R[7], R[8], t[2],
  ];
}

/** Levenberg-Marquardt on 9 numbers (f, cx, cy, rotation vector, t) with a numeric Jacobian. */
export function refinePinhole(start: Pinhole, obs: Observation[]): Pinhole {
  const pack = (k: Pinhole) => [k.f, k.cx, k.cy, ...toRotationVector(k.R), ...k.t];
  const unpack = (x: number[]): Pinhole => ({ f: x[0], cx: x[1], cy: x[2], R: rodrigues([x[3], x[4], x[5]]), t: [x[6], x[7], x[8]] });
  const signed = (x: number[]) => {
    const P = pinholeMatrix(unpack(x));
    return obs.map(o => {
      const w = P[8] * o.X + P[9] * o.Y + P[10] * o.Z + P[11];
      if (!(w > 0)) return 1e3;
      const r = o.axis === 0 ? 0 : 4;
      return (P[r] * o.X + P[r + 1] * o.Y + P[r + 2] * o.Z + P[r + 3]) / w - o.value;
    });
  };
  let x = pack(start), lambda = 1e-3;
  let r = signed(x), cost = r.reduce((s, v) => s + v * v, 0);
  const steps = [1e-2, 1e-2, 1e-2, 1e-6, 1e-6, 1e-6, 1e-6, 1e-6, 1e-6].map((h, i) => (i < 3 ? h * Math.max(1, Math.abs(x[0]) * 1e-3) : h));
  for (let iteration = 0; iteration < 30; iteration++) {
    const J: number[][] = [];
    for (let i = 0; i < 9; i++) {
      const xp = x.slice(); xp[i] += steps[i];
      const rp = signed(xp);
      J.push(rp.map((v, k) => (v - r[k]) / steps[i]));
    }
    const jtj = new Float64Array(81), jtr = new Float64Array(9);
    for (let k = 0; k < r.length; k++) for (let i = 0; i < 9; i++) {
      jtr[i] -= J[i][k] * r[k];
      for (let j = 0; j <= i; j++) jtj[i * 9 + j] += J[i][k] * J[j][k];
    }
    for (let i = 0; i < 9; i++) for (let j = i + 1; j < 9; j++) jtj[i * 9 + j] = jtj[j * 9 + i];
    let improved = false;
    for (let attempt = 0; attempt < 8 && !improved; attempt++) {
      const damped = Float64Array.from(jtj);
      for (let i = 0; i < 9; i++) damped[i * 10] *= 1 + lambda;
      for (let i = 0; i < 9; i++) damped[i * 10] += 1e-12;
      const step = choleskySolve(damped, 9, [jtr]);
      if (!step) { lambda *= 10; continue; }
      const next = x.map((v, i) => v + step[0][i]);
      const rn = signed(next), c = rn.reduce((s, v) => s + v * v, 0);
      if (c < cost) { const gain = cost - c; x = next; r = rn; cost = c; lambda = Math.max(1e-9, lambda / 4); improved = gain > cost * 1e-10; if (!improved) break; }
      else lambda *= 10;
    }
    if (!improved) break;
  }
  return unpack(x);
}

const rmsOf = (P: ArrayLike<number>, obs: Observation[]) => {
  let s = 0, n = 0;
  for (const o of obs) { const e = observationError(P, o); if (Number.isFinite(e)) { s += e * e; n++; } }
  return Math.sqrt(s / Math.max(1, n));
};

/** The projector from exact measurements: the 3x4 fit, then the same as a square-pixel pinhole. Null when too few agree. */
export function projectorFromObservations(obs: Observation[], seed = 1): { P: number[]; inliers: Observation[]; pinhole: Pinhole } | null {
  const solved = solveFromObservations(obs, seed);
  if (!solved) return null;
  const parts = decomposeProjector(solved.P);
  if (!parts || !(parts.fx > 0) || !(parts.fy > 0)) return null;
  const { inliers } = solved;
  const sample = inliers.length > 6000 ? inliers.filter((_, i) => i % Math.ceil(inliers.length / 6000) === 0) : inliers;
  const pinhole = refinePinhole({ f: Math.sqrt(parts.fx * parts.fy), cx: parts.cx, cy: parts.cy, R: parts.R, t: parts.t }, sample);
  return { P: solved.P, inliers, pinhole };
}

/**
 * The projector from the stripe edges on the room's big flat surfaces. Null
 * when there are no stripe edges, not two planes at an angle (one wall alone
 * cannot pin a projector) or too few edges agree: the caller keeps `fitProjector`'s.
 * `P` is the square-pixel pinhole's (a real projector's lens): it reads the
 * room as well as the free 3x4 does and holds up better away from the planes.
 */
export function fitProjectorTrusted(grid: ScanGrid, decoded: Decoded, depth: Pick<DepthScan, 'intrinsics'>, options: { seed?: number } = {}): TrustedProjector | null {
  // Cell centres are good to half a cell: without the exact edges there is nothing to gain over the per-cell fit.
  if (!decoded.edges || decoded.edges.count < 400) return null;
  const planes = findPlanes(grid, { seed: options.seed });
  if (!spansDepth(planes)) return null;
  const obs = planeObservations(grid, decoded, depth.intrinsics, planes);
  if (obs.length < 400) return null;
  const solved = projectorFromObservations(obs, options.seed ?? 1);
  if (!solved) return null;
  const { inliers, pinhole } = solved;
  const P = pinholeMatrix(pinhole);
  const rms = rmsOf(P, inliers);
  return {
    P, rmsPx: rms, inliers: inliers.length, samples: obs.length,
    trusted: true, planes: planes.length, observations: obs.length,
    edgeRmsPx: rmsOf(solved.P, inliers), pinhole, pinholeRmsPx: rms,
  };
}
