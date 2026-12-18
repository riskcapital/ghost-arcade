/**
 * The Dancer loop motion source for HandFX: a recorded dancer moves the body
 * (and hand) looks instead of the camera. The layer's settings pick the loop
 * and place it (position, size, facing, mirror); it plays at its own speed or
 * locked to the song's bars.
 */
import type { PoseLandmark, SignalFrame } from '$lib/mediapipe/signals';
import { DEFAULT_DANCER, dancerClipNow, importedDancerClip } from './library';
import {
  J, STAGE_H, STAGE_Y, bodyJointsOf, handsOf, loopTime, placePose, samplePose,
  type BeatLock, type DancerClip, type Vec3,
} from './motion';

/** The song clock (beats, tempo) the loop locks to; the render sync sets it. */
let beatClock: (() => { beat: number; bpm: number } | null) = () => null;
export function setDancerBeatClock(clock: typeof beatClock): void {
  beatClock = clock;
}
/** The song clock now (null when none runs). */
export function dancerBeatClock(): { beat: number; bpm: number } | null {
  return beatClock();
}

export function usesDancer(params: Record<string, unknown> | null | undefined): boolean {
  return params?.handfxInput === 'dancer';
}

/** A HandFX layer that follows the camera (not rehearsal, not a dancer loop). */
export function handFxNeedsCamera(params: Record<string, unknown> | null | undefined): boolean {
  return params?.handfxInput !== 'demo' && params?.handfxInput !== 'dancer';
}

const num = (v: unknown, lo: number, hi: number, fb: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
};

/** The loop a layer plays: its imported motion or a bundled one (null while loading). */
export function dancerClipFor(params: Record<string, unknown>): DancerClip | null {
  const id = String(params.handfxDancer ?? DEFAULT_DANCER);
  if (id === 'imported') return importedDancerClip(params.handfxDancerMotion) ?? dancerClipNow(DEFAULT_DANCER);
  return dancerClipNow(id) ?? null;
}

export type DancerFrame = {
  /** The 17 dancer joints on the stage (stage units, see motion.ts). */
  joints: Vec3[];
  /** The body tracker's 18 joints. */
  body: Vec3[];
  /** Two hands of 21 landmarks each. */
  hands: Array<{ side: 'Left' | 'Right'; points: Vec3[] }>;
  /** Shoulder width (stage units). */
  scale: number;
  /** Seconds into the loop. */
  at: number;
};

/** Where the loop is at `time` (seconds on the show clock). */
export function dancerLoopTime(clip: DancerClip, params: Record<string, unknown>, time: number): number {
  const speed = num(params.handfxDancerSpeed, 0.1, 3, 1);
  const lock = params.handfxDancerTempo !== 'free' ? beatClock() : null;
  const bars = Number(params.handfxDancerBars);
  const beat: BeatLock | null = lock && lock.bpm > 0 ? { bpm: lock.bpm, beat: lock.beat, bars: Number.isFinite(bars) && bars > 0 ? bars : 0 } : null;
  return loopTime(clip, time, speed, beat);
}

/** The dancer on the stage at `time`, or null while its loop loads. */
export function dancerFrame(params: Record<string, unknown>, time: number, aspect: number, at?: number): DancerFrame | null {
  const clip = dancerClipFor(params);
  if (!clip) return null;
  const t = at ?? dancerLoopTime(clip, params, time);
  const pose = samplePose(clip, t);
  const joints = placePose(pose, {
    aspect,
    x: num(params.handfxDancerX, -1, 1, 0),
    y: num(params.handfxDancerY, -1, 1, 0),
    size: num(params.handfxDancerSize, 0.2, 1.6, 0.75),
    facing: num(params.handfxDancerFacing, -180, 180, 0),
    mirror: params.handfxDancerMirror === true,
  });
  const scale = Math.hypot(joints[J.lShoulder][0] - joints[J.rShoulder][0], joints[J.lShoulder][1] - joints[J.rShoulder][1], joints[J.lShoulder][2] - joints[J.rShoulder][2]);
  const size = num(params.handfxDancerSize, 0.2, 1.6, 0.75);
  return { joints, body: bodyJointsOf(joints), hands: handsOf(joints, size, time), scale, at: t };
}

// ------------------------------------------- camera-style landmarks (2D looks)

/** A stage point to the picture (u, v), the way apparitionFx.ts frames it. */
const toUv = (p: Vec3, aspect: number): [number, number] => [p[0] / (aspect * STAGE_H) + 0.5, 0.5 - (p[1] - STAGE_Y) / STAGE_H];

/**
 * The dancer as the camera tracker reports a body and hands (image space
 * 0..1, as seen unmirrored), so the looks that read the camera's landmarks
 * follow it too.
 */
export function dancerSignals(params: Record<string, unknown>, time: number, aspect: number): { pose: PoseLandmark[]; hands: SignalFrame['hands'] } | null {
  const frame = dancerFrame(params, time, aspect);
  if (!frame) return null;
  // The looks mirror camera landmarks (u = 1 - x): hand them pre-mirrored.
  const lm = (p: Vec3) => {
    const [u, v] = toUv(p, aspect);
    return { x: 1 - u, y: v, z: -p[2] / (aspect * STAGE_H * 0.25), visibility: 1 };
  };
  const j = frame.joints;
  const mid = (a: Vec3, b: Vec3, t = 0.5): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const head = j[J.head];
  const pose: PoseLandmark[] = Array.from({ length: 33 }, () => lm(head));
  // Face points round the head centre; nose a little forward and down.
  const nose = mid(head, j[J.neck], 0.25);
  pose[0] = lm([nose[0], nose[1], nose[2] + 0.04 * frame.scale * 4]);
  const put = (i: number, p: Vec3) => { pose[i] = lm(p); };
  put(11, j[J.lShoulder]); put(12, j[J.rShoulder]);
  put(13, j[J.lElbow]); put(14, j[J.rElbow]);
  put(15, j[J.lWrist]); put(16, j[J.rWrist]);
  put(17, j[J.lHand]); put(18, j[J.rHand]);
  put(19, j[J.lHand]); put(20, j[J.rHand]);
  put(21, j[J.lHand]); put(22, j[J.rHand]);
  put(23, j[J.lHip]); put(24, j[J.rHip]);
  put(25, j[J.lKnee]); put(26, j[J.rKnee]);
  put(27, j[J.lAnkle]); put(28, j[J.rAnkle]);
  const foot = (a: Vec3, k: Vec3, along: number): Vec3 => [a[0] + (a[0] - k[0]) * 0.1, a[1] - 0.06 * frame.scale * 3, a[2] + along];
  put(29, foot(j[J.lAnkle], j[J.lKnee], -0.02)); put(30, foot(j[J.rAnkle], j[J.rKnee], -0.02));
  put(31, foot(j[J.lAnkle], j[J.lKnee], 0.12)); put(32, foot(j[J.rAnkle], j[J.rKnee], 0.12));
  // The camera's "Left" hand is the one on the picture's left once mirrored.
  const hands = frame.hands.map((h) => ({ handedness: h.side, landmarks: h.points.map((p) => { const q = lm(p); return { x: q.x, y: q.y, z: q.z * 0.25 }; }) }));
  return { pose, hands };
}

