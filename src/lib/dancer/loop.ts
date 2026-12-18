/**
 * Raw dancer joints to a seamless loop: upright and in metres, its own
 * tempo found, the best matching start and end poses picked, the turn and
 * travel between them spread over the loop, and the ends crossfaded.
 */
import { J, JOINT_COUNT, STANDARD_STATURE, type DancerClip } from './motion';

const N3 = JOINT_COUNT * 3;

export type RawJoints = { fps: number; frames: number; joints: Float32Array };

/** Linear resample to `fps`. */
export function resample(raw: RawJoints, fps: number): RawJoints {
  if (Math.abs(raw.fps - fps) < 1e-6) return raw;
  const frames = Math.max(2, Math.floor(((raw.frames - 1) / raw.fps) * fps) + 1);
  const joints = new Float32Array(frames * N3);
  for (let f = 0; f < frames; f += 1) {
    const src = Math.min(raw.frames - 1, (f / fps) * raw.fps);
    const a = Math.floor(src);
    const b = Math.min(raw.frames - 1, a + 1);
    const w = src - a;
    for (let i = 0; i < N3; i += 1) joints[f * N3 + i] = raw.joints[a * N3 + i] * (1 - w) + raw.joints[b * N3 + i] * w;
  }
  return { fps, frames, joints };
}

const get = (r: RawJoints, f: number, j: number) => [r.joints[f * N3 + j * 3], r.joints[f * N3 + j * 3 + 1], r.joints[f * N3 + j * 3 + 2]];
const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/**
 * Upright (y up), in metres at the standard stature, facing +z on average,
 * hips centred over the origin and the lowest ankle just above the floor.
 */
export function normalise(raw: RawJoints): RawJoints {
  const out = new Float32Array(raw.joints);
  const r: RawJoints = { ...raw, joints: out };
  // Up: the mean spine direction's main axis.
  const spine = [0, 0, 0];
  for (let f = 0; f < raw.frames; f += 1) {
    const d = sub(get(r, f, J.neck), get(r, f, J.pelvis));
    spine[0] += d[0]; spine[1] += d[1]; spine[2] += d[2];
  }
  const axis = [0, 1, 2].reduce((best, k) => (Math.abs(spine[k]) > Math.abs(spine[best]) ? k : best), 1);
  const sign = Math.sign(spine[axis]) || 1;
  if (axis !== 1 || sign < 0) {
    // Rotate so that axis*sign becomes +y (a right-handed turn).
    for (let i = 0; i < out.length; i += 3) {
      const x = out[i]; const y = out[i + 1]; const z = out[i + 2];
      if (axis === 2) { out[i] = x; out[i + 1] = z * sign; out[i + 2] = -y * sign; }
      else if (axis === 0) { out[i] = -y * sign; out[i + 1] = x * sign; out[i + 2] = z; }
      else { out[i] = x; out[i + 1] = -y; out[i + 2] = -z; }
    }
  }
  // Scale: the ankle-to-head chain at its median length.
  const chain: number[] = [];
  for (let f = 0; f < raw.frames; f += 1) {
    const l = (a: number, b: number) => len(sub(get(r, f, a), get(r, f, b)));
    chain.push(l(J.head, J.neck) + l(J.neck, J.pelvis) + (l(J.lHip, J.lKnee) + l(J.rHip, J.rKnee) + l(J.lKnee, J.lAnkle) + l(J.rKnee, J.rAnkle)) / 2);
  }
  const scale = STANDARD_STATURE / Math.max(1e-6, median(chain));
  for (let i = 0; i < out.length; i += 1) out[i] *= scale;
  recentre(r);
  return r;
}

/** Facing (radians about +y, 0 = +z) of frame f. */
export function yawOf(r: RawJoints, f: number): number {
  const hip = sub(get(r, f, J.lHip), get(r, f, J.rHip));
  const sho = sub(get(r, f, J.lShoulder), get(r, f, J.rShoulder));
  const left = [hip[0] + sho[0], 0, hip[2] + sho[2]];
  // forward = left x up
  const fx = -left[2];
  const fz = left[0];
  return Math.atan2(fx, fz);
}

function turnFrame(r: RawJoints, f: number, angle: number, pivot: number[], shift: number[]) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let j = 0; j < JOINT_COUNT; j += 1) {
    const i = f * N3 + j * 3;
    const x = r.joints[i] - pivot[0];
    const z = r.joints[i + 2] - pivot[2];
    r.joints[i] = x * c + z * s + pivot[0] + shift[0];
    r.joints[i + 2] = -x * s + z * c + pivot[2] + shift[2];
  }
}

/** Face +z on average, hips over the origin on average, the floor at y = 0. */
export function recentre(r: RawJoints): void {
  let sx = 0; let sz = 0;
  for (let f = 0; f < r.frames; f += 1) { const y = yawOf(r, f); sx += Math.sin(y); sz += Math.cos(y); }
  const mean = Math.atan2(sx, sz);
  for (let f = 0; f < r.frames; f += 1) turnFrame(r, f, -mean, [0, 0, 0], [0, 0, 0]);
  let px = 0; let pz = 0; let floor = Infinity;
  for (let f = 0; f < r.frames; f += 1) {
    const p = get(r, f, J.pelvis);
    px += p[0]; pz += p[2];
    floor = Math.min(floor, get(r, f, J.lAnkle)[1], get(r, f, J.rAnkle)[1]);
  }
  px /= r.frames; pz /= r.frames;
  const dy = 0.08 - floor;
  for (let i = 0; i < r.joints.length; i += 3) { r.joints[i] -= px; r.joints[i + 1] += dy; r.joints[i + 2] -= pz; }
}

/** Joint speeds summed (body frame, metres a second), a frame. */
export function motionEnergy(r: RawJoints): Float32Array {
  const e = new Float32Array(r.frames);
  for (let f = 1; f < r.frames; f += 1) {
    const p0 = get(r, f - 1, J.pelvis);
    const p1 = get(r, f, J.pelvis);
    let s = 0;
    for (let j = 0; j < JOINT_COUNT; j += 1) s += len(sub(sub(get(r, f, j), p1), sub(get(r, f - 1, j), p0)));
    e[f] = s * r.fps;
  }
  e[0] = e[1] ?? 0;
  return e;
}

/**
 * The movement's tempo (70..140 beats a minute) from the repeat in its
 * energy, or 0. A beat is scored with its bar (4 beats) and half bar, so a
 * bounce on every half beat is not taken for a double tempo.
 */
export function estimateTempo(r: RawJoints): number {
  const e = motionEnergy(r);
  const mean = e.reduce((a, b) => a + b, 0) / e.length;
  const d = Array.from(e, (v) => v - mean);
  const zero = d.reduce((a, v) => a + v * v, 0) / d.length || 1;
  const ac = (lag: number) => {
    if (lag >= d.length - 8) return 0;
    let s = 0;
    for (let f = lag; f < d.length; f += 1) s += d[f] * d[f - lag];
    return s / (d.length - lag) / zero;
  };
  let best = -Infinity; let bestLag = 0;
  const lo = Math.floor((60 / 140) * r.fps);
  const hi = Math.ceil((60 / 70) * r.fps);
  for (let lag = lo; lag <= hi; lag += 1) {
    const score = ac(lag) + 0.6 * ac(lag * 2) + 0.4 * ac(lag * 4);
    if (score > best) { best = score; bestLag = lag; }
  }
  if (best < 0.1 || !bestLag) return 0;
  // Refine between frames (a parabola through the peak's neighbours).
  const y0 = ac(bestLag - 1); const y1 = ac(bestLag); const y2 = ac(bestLag + 1);
  const den = y0 - 2 * y1 + y2;
  const lag = bestLag + (Math.abs(den) > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0);
  return (60 * r.fps) / lag;
}

/** How unalike two frames are: their body-frame poses and motion, turn removed. */
export function poseDistance(r: RawJoints, a: number, b: number): number {
  const ya = yawOf(r, a);
  const yb = yawOf(r, b);
  const pa = get(r, a, J.pelvis);
  const pb = get(r, b, J.pelvis);
  const local = (f: number, j: number, p: number[], yaw: number) => {
    const q = sub(get(r, f, j), p);
    const c = Math.cos(-yaw); const s = Math.sin(-yaw);
    return [q[0] * c + q[2] * s, q[1] + p[1], -q[0] * s + q[2] * c];
  };
  let pose = 0; let vel = 0;
  const a1 = Math.min(r.frames - 1, a + 1);
  const b1 = Math.min(r.frames - 1, b + 1);
  const pa1 = get(r, a1, J.pelvis); const pb1 = get(r, b1, J.pelvis);
  for (let j = 0; j < JOINT_COUNT; j += 1) {
    const qa = local(a, j, pa, ya); const qb = local(b, j, pb, yb);
    pose += len(sub(qa, qb));
    const va = sub(local(a1, j, pa1, ya), qa); const vb = sub(local(b1, j, pb1, yb), qb);
    vel += len(sub(va, vb)) * r.fps;
  }
  return pose / JOINT_COUNT + 0.08 * (vel / JOINT_COUNT);
}

export type LoopChoice = { start: number; length: number; cost: number };

/**
 * The loop window: a start and a length (frames) whose end pose and motion
 * best match the start's. With a tempo, lengths are whole bars; it prefers
 * lively windows and the longer of two nearly equal ones.
 */
export function findLoop(r: RawJoints, options: { minSeconds?: number; maxSeconds?: number; bpm?: number; fade?: number } = {}): LoopChoice {
  const fade = options.fade ?? Math.round(r.fps * 0.5);
  const minL = Math.max(4, Math.round((options.minSeconds ?? 3) * r.fps));
  const maxL = Math.min(r.frames - fade - 2, Math.round((options.maxSeconds ?? 10) * r.fps));
  if (maxL < minL) throw new Error('The motion is too short to loop (it needs a few seconds).');
  const lengths: number[] = [];
  if (options.bpm && options.bpm > 0) {
    const bar = (240 / options.bpm) * r.fps;
    for (let n = 1; n <= 8; n += 1) {
      const L = Math.round(n * bar);
      if (L >= minL && L <= maxL) lengths.push(L);
    }
  }
  if (!lengths.length) for (let L = minL; L <= maxL; L += 1) lengths.push(L);
  const energy = motionEnergy(r);
  const prefix = new Float64Array(r.frames + 1);
  for (let f = 0; f < r.frames; f += 1) prefix[f + 1] = prefix[f] + energy[f];
  const meanEnergy = prefix[r.frames] / r.frames || 1;
  let best: LoopChoice = { start: 0, length: lengths[0], cost: Infinity };
  const step = r.frames > 1200 ? 2 : 1;
  for (const L of lengths) {
    for (let s = 0; s + L + fade < r.frames; s += step) {
      const match = poseDistance(r, s, s + L);
      // Turning or travelling a lot between the ends shows as a slow drift.
      const turn = Math.abs(Math.atan2(Math.sin(yawOf(r, s + L) - yawOf(r, s)), Math.cos(yawOf(r, s + L) - yawOf(r, s))));
      const travel = len(sub(get(r, s + L, J.pelvis), get(r, s, J.pelvis)).map((v, k) => (k === 1 ? 0 : v)));
      const lively = (prefix[s + L] - prefix[s]) / L / meanEnergy;
      const cost = match + 0.05 * turn + 0.08 * travel - 0.12 * Math.min(2, lively) - 0.004 * (L / r.fps);
      if (cost < best.cost) best = { start: s, length: L, cost };
    }
  }
  return best;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * The loop of `length` frames from `start`: the source runs on past the end
 * for `fade` frames and is crossfaded into the start's first frames (turned
 * and moved to meet it), then the turn and travel left between the ends is
 * spread over the loop, so the last frame runs into the first.
 */
export function makeLoop(r: RawJoints, start: number, length: number, fade = Math.round(r.fps * 0.5)): RawJoints {
  fade = Math.max(1, Math.min(fade, length - 1, r.frames - start - length));
  const L = length;
  const out = new Float32Array(L * N3);
  // The loop body: frames start+fade .. start+fade+L-1; its last `fade` frames
  // (the source past start+L) are blended into start .. start+fade-1, moved
  // onto the end's position and facing.
  const turn = yawOf(r, start + L) - yawOf(r, start);
  const p0 = get(r, start, J.pelvis);
  const pL = get(r, start + L, J.pelvis);
  const moved = (f: number, j: number) => {
    const q = sub(get(r, f, j), p0);
    const c = Math.cos(turn); const s = Math.sin(turn);
    return [q[0] * c + q[2] * s + pL[0], q[1] + p0[1], -q[0] * s + q[2] * c + pL[2]];
  };
  for (let i = 0; i < L; i += 1) {
    const f = start + fade + i;
    const k = i - (L - fade); // position in the crossfade, 0..fade-1
    for (let j = 0; j < JOINT_COUNT; j += 1) {
      const a = get(r, f, j);
      let p = a;
      if (k >= 0) {
        const b = moved(start + k, j);
        const w = smooth((k + 1) / fade);
        p = [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
      }
      out.set(p, i * N3 + j * 3);
    }
  }
  const loop: RawJoints = { fps: r.fps, frames: L, joints: out };
  // The frame after the last is the first moved by (turn, pL - p0): undo that
  // over the loop so the ends meet exactly.
  const first = get(loop, 0, J.pelvis);
  const after = [(first[0] - p0[0]) * Math.cos(turn) + (first[2] - p0[2]) * Math.sin(turn) + pL[0], 0, -(first[0] - p0[0]) * Math.sin(turn) + (first[2] - p0[2]) * Math.cos(turn) + pL[2]];
  for (let i = 0; i < L; i += 1) {
    const t = i / L;
    const pivot = [first[0] + (after[0] - first[0]) * t, 0, first[2] + (after[2] - first[2]) * t];
    const shift = [first[0] - pivot[0], 0, first[2] - pivot[2]];
    turnFrame(loop, i, -turn * t, pivot, shift);
  }
  return loop;
}

/** How far the last frame is from running into the first (joint metres, as a frame step would be). */
export function seamError(loop: RawJoints): { seam: number; step: number } {
  const d = (a: number, b: number) => {
    let s = 0;
    for (let j = 0; j < JOINT_COUNT; j += 1) s = Math.max(s, len(sub(get(loop, a, j), get(loop, b, j))));
    return s;
  };
  let step = 0;
  for (let f = 1; f < loop.frames; f += 1) step += d(f - 1, f);
  return { seam: d(loop.frames - 1, 0), step: step / (loop.frames - 1) };
}

export type BuildOptions = {
  name: string;
  fps?: number;
  minSeconds?: number;
  maxSeconds?: number;
  /** A fixed window instead of the best one found. */
  startSeconds?: number;
  lengthSeconds?: number;
  /** The music's tempo when it is known (else found from the movement). */
  bpm?: number;
};

/** Raw joints (any units, axes, rate) to a finished dancer loop. */
export function buildClip(raw: RawJoints, options: BuildOptions): DancerClip & { choice: LoopChoice } {
  const fps = options.fps ?? 30;
  const r = normalise(resample(raw, fps));
  const bpm = options.bpm && options.bpm > 0 ? options.bpm : estimateTempo(r);
  let choice: LoopChoice;
  if (options.startSeconds !== undefined && options.lengthSeconds !== undefined) {
    choice = { start: Math.round(options.startSeconds * fps), length: Math.round(options.lengthSeconds * fps), cost: 0 };
  } else {
    choice = findLoop(r, { minSeconds: options.minSeconds, maxSeconds: options.maxSeconds, bpm });
  }
  const loop = makeLoop(r, choice.start, choice.length);
  recentre(loop);
  const beats = bpm > 0 ? Math.round(((choice.length / fps) * bpm) / 60) : 0;
  return { name: options.name, fps, frames: loop.frames, joints: loop.joints, bpm, beats, choice };
}
