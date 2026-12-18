/**
 * Dancer loops: recorded human movement as a compact, seamless loop of
 * joint positions that the body looks follow instead of a camera.
 *
 * A clip is 17 joints (DANCER_JOINTS) a frame, in metres, y up, the dancer
 * facing +z (their left toward +x), the floor at y = 0 and the loop's mean
 * hip position at x = z = 0. The last frame runs smoothly into the first.
 *
 * Stored as JSON `{ v, name, fps, frames, bpm, beats, data }`: `data` is the
 * positions as little-endian int16 millimetres in base64 (about 100 bytes a
 * frame).
 */

export const DANCER_JOINTS = [
  'head', 'neck',
  'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist', 'lHand', 'rHand',
  'pelvis', 'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle',
] as const;
export type DancerJoint = typeof DANCER_JOINTS[number];
export const J = Object.fromEntries(DANCER_JOINTS.map((n, i) => [n, i])) as Record<DancerJoint, number>;
export const JOINT_COUNT = DANCER_JOINTS.length;

/** Left/right partner of each joint (mirroring). */
export const MIRROR_OF: number[] = DANCER_JOINTS.map((n) => {
  if (/^[lr][A-Z]/.test(n)) return J[((n[0] === 'l' ? 'r' : 'l') + n.slice(1)) as DancerJoint];
  return J[n];
});

/** Standing height the importer scales every clip to (ankle to head centre, metres). */
export const STANDARD_STATURE = 1.52;

export type DancerClip = {
  name: string;
  fps: number;
  frames: number;
  /** frames * JOINT_COUNT * 3 positions. */
  joints: Float32Array;
  /** The movement's own tempo and the loop's length in beats (0 when unknown). */
  bpm: number;
  beats: number;
};

export type Vec3 = [number, number, number];

export function clipDuration(clip: DancerClip): number {
  return clip.frames / clip.fps;
}

// ------------------------------------------------------------ encoding

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

export type EncodedClip = { v: 1; name: string; fps: number; frames: number; bpm: number; beats: number; data: string };

export function encodeClip(clip: DancerClip): EncodedClip {
  const n = clip.frames * JOINT_COUNT * 3;
  const bytes = new Uint8Array(n * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < n; i += 1) {
    const mm = Math.round(clip.joints[i] * 1000);
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, mm)), true);
  }
  return { v: 1, name: clip.name, fps: clip.fps, frames: clip.frames, bpm: round(clip.bpm, 100), beats: clip.beats, data: toBase64(bytes) };
}

export function decodeClip(encoded: unknown): DancerClip | null {
  const e = encoded as Partial<EncodedClip> | null;
  if (!e || typeof e !== 'object' || typeof e.data !== 'string') return null;
  const frames = Math.floor(Number(e.frames));
  const fps = Number(e.fps);
  if (!(frames > 1) || !(fps > 0)) return null;
  const bytes = fromBase64(e.data);
  const n = frames * JOINT_COUNT * 3;
  if (bytes.length < n * 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const joints = new Float32Array(n);
  for (let i = 0; i < n; i += 1) joints[i] = view.getInt16(i * 2, true) / 1000;
  return {
    name: String(e.name ?? 'Motion'),
    fps,
    frames,
    joints,
    bpm: Number.isFinite(Number(e.bpm)) ? Number(e.bpm) : 0,
    beats: Number.isFinite(Number(e.beats)) ? Number(e.beats) : 0,
  };
}

const round = (v: number, k: number) => Math.round(v * k) / k;

// ------------------------------------------------------------- sampling

/** The pose at `t` seconds into the loop (wraps; linear between frames). */
export function samplePose(clip: DancerClip, t: number, out: Float32Array = new Float32Array(JOINT_COUNT * 3)): Float32Array {
  const f = ((t * clip.fps) % clip.frames + clip.frames) % clip.frames;
  const a = Math.floor(f);
  const b = (a + 1) % clip.frames;
  const w = f - a;
  const A = a * JOINT_COUNT * 3;
  const B = b * JOINT_COUNT * 3;
  for (let i = 0; i < JOINT_COUNT * 3; i += 1) out[i] = clip.joints[A + i] * (1 - w) + clip.joints[B + i] * w;
  return out;
}

// ------------------------------------------------------------ beat lock

export type BeatLock = {
  /** Song tempo (beats a minute). */
  bpm: number;
  /** The song's beat position (beats since its start). */
  beat: number;
  /** Bars (4 beats) the loop spans; 0 picks the count nearest its own length. */
  bars: number;
};

/** Bars the loop spans at `bpm` (powers of two from 1 to 16), nearest its own speed. */
export function lockedBars(clip: DancerClip, bpm: number, bars = 0): number {
  if (bars > 0) return bars;
  const seconds = clipDuration(clip);
  const bar = 240 / Math.max(20, bpm);
  let best = 1;
  for (let n = 1; n <= 16; n *= 2) {
    if (Math.abs(Math.log((n * bar) / seconds)) < Math.abs(Math.log((best * bar) / seconds))) best = n;
  }
  return best;
}

/**
 * Seconds into the loop: free running at `speed`, or locked to the song
 * (the loop stretched to whole bars, its start on a bar line).
 */
export function loopTime(clip: DancerClip, time: number, speed = 1, lock: BeatLock | null = null): number {
  const seconds = clipDuration(clip);
  if (lock && lock.bpm > 0 && Number.isFinite(lock.beat)) {
    const beats = lockedBars(clip, lock.bpm, lock.bars) * 4;
    const phase = ((lock.beat / beats) % 1 + 1) % 1;
    return phase * seconds;
  }
  return ((time * speed) % seconds + seconds) % seconds;
}

/** How much the loop is sped up (> 1) or slowed (< 1) to fit the bars. */
export function beatLockRate(clip: DancerClip, bpm: number, bars = 0): number {
  const n = lockedBars(clip, bpm, bars);
  return clipDuration(clip) / ((n * 240) / Math.max(20, bpm));
}

// ------------------------------------------------------------ placement

export type DancerPlacement = {
  /** Picture aspect (width / height). */
  aspect: number;
  /** Horizontal and vertical position, -1..1 of the half frame. */
  x: number;
  y: number;
  /** The dancer's height as a share of the frame height. */
  size: number;
  /** Turn about the vertical, degrees (0 = facing the audience). */
  facing: number;
  mirror: boolean;
};

/** The stage plane the HandFX looks frame (apparitionFx.ts): 2 units tall, centred at y = 1.6. */
export const STAGE_H = 2;
export const STAGE_Y = 1.6;

/** A clip pose placed on the stage: JOINT_COUNT points (stage units). */
export function placePose(pose: Float32Array, p: DancerPlacement): Vec3[] {
  const scale = (Math.max(0.05, p.size) * STAGE_H) / (STANDARD_STATURE + 0.2);
  const a = (p.facing * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  // Feet on a floor so the figure is centred in the frame at y = 0.
  const floor = STAGE_Y - (STANDARD_STATURE + 0.2) * scale * 0.5 + p.y * STAGE_H * 0.5;
  const left = p.x * p.aspect * STAGE_H * 0.5;
  const out: Vec3[] = [];
  for (let j = 0; j < JOINT_COUNT; j += 1) {
    const src = p.mirror ? MIRROR_OF[j] : j;
    let x = pose[src * 3];
    const y = pose[src * 3 + 1];
    const z = pose[src * 3 + 2];
    if (p.mirror) x = -x;
    out.push([left + (x * c + z * s) * scale, floor + y * scale, (-x * s + z * c) * scale]);
  }
  return out;
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * The body tracker's 18 joints (apparitionFx.ts `trackBody`) from a placed
 * pose: chest, wrists, head, neck, hips centre, shoulders, elbows, hips,
 * knees, ankles, hands.
 */
export function bodyJointsOf(p: Vec3[]): Vec3[] {
  return [
    mix(p[J.neck], p[J.pelvis], 0.3), p[J.lWrist], p[J.rWrist], p[J.head], mix(p[J.neck], p[J.head], 0.3), p[J.pelvis],
    p[J.lShoulder], p[J.rShoulder], p[J.lElbow], p[J.rElbow], p[J.lHip], p[J.rHip],
    p[J.lKnee], p[J.rKnee], p[J.lAnkle], p[J.rAnkle], p[J.lHand], p[J.rHand],
  ];
}

/** An open hand's 21 landmarks (MediaPipe order) in its own frame: x across the palm, y along the fingers. */
const HAND_SHAPE: Array<[number, number]> = (() => {
  const pts: Array<[number, number]> = [[0, 0]];
  // Thumb: out to the side and forward.
  pts.push([-0.03, 0.025], [-0.05, 0.05], [-0.065, 0.075], [-0.075, 0.1]);
  const bases = [-0.022, -0.006, 0.01, 0.025];
  const lengths = [[0.045, 0.027, 0.022], [0.05, 0.03, 0.024], [0.047, 0.028, 0.022], [0.037, 0.022, 0.019]];
  bases.forEach((x, f) => {
    const spread = (f - 1.4) * 0.12;
    let y = 0.09 - Math.abs(f - 1.3) * 0.006;
    let px = x;
    pts.push([px, y]);
    for (const len of lengths[f]) {
      px += Math.sin(spread) * len;
      y += Math.cos(spread) * len;
      pts.push([px, y]);
    }
  });
  return pts;
})();

/**
 * Two hands for the hand looks from a placed pose: 21 landmarks each, laid
 * along the forearm, palm toward the dancer's front; `size` scales them.
 */
export function handsOf(p: Vec3[], scale: number, time: number): Array<{ side: 'Left' | 'Right'; points: Vec3[] }> {
  const out: Array<{ side: 'Left' | 'Right'; points: Vec3[] }> = [];
  const across: Vec3 = [p[J.lShoulder][0] - p[J.rShoulder][0], p[J.lShoulder][1] - p[J.rShoulder][1], p[J.lShoulder][2] - p[J.rShoulder][2]];
  for (const [side, e, w] of [['Left', J.lElbow, J.lWrist], ['Right', J.rElbow, J.rWrist]] as const) {
    const wrist = p[w];
    const fa: Vec3 = [wrist[0] - p[e][0], wrist[1] - p[e][1], wrist[2] - p[e][2]];
    const len = Math.hypot(...fa) || 1;
    const along: Vec3 = [fa[0] / len, fa[1] / len, fa[2] / len];
    // Across the palm: the shoulders' line with the forearm part taken out.
    const d = across[0] * along[0] + across[1] * along[1] + across[2] * along[2];
    let x: Vec3 = [across[0] - along[0] * d, across[1] - along[1] * d, across[2] - along[2] * d];
    const xl = Math.hypot(...x);
    x = xl > 1e-4 ? [x[0] / xl, x[1] / xl, x[2] / xl] : [1, 0, 0];
    if (side === 'Right') x = [-x[0], -x[1], -x[2]];
    // A slow open and close so the fingers are never frozen.
    const curl = 0.85 + 0.15 * Math.sin(time * 1.7 + (side === 'Left' ? 0 : 2));
    const k = scale * 1.25;
    out.push({
      side,
      points: HAND_SHAPE.map(([hx, hy]) => [
        wrist[0] + (x[0] * hx + along[0] * hy * curl) * k,
        wrist[1] + (x[1] * hx + along[1] * hy * curl) * k,
        wrist[2] + (x[2] * hx + along[2] * hy * curl) * k,
      ] as Vec3),
    });
  }
  return out;
}
