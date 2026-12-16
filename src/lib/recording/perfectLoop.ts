/**
 * Perfect Loop export: how many frames a seamless loop renders, and from
 * where (apparition__perfect-loop-video-export-spec.md, LP-3).
 *
 * Exact (only exact-loop Specters on stage): every Specter's motion snaps
 * to the loop (`ForgeSceneDesc.loopPeriod`), and frames `0 .. N-1` are kept,
 * so frame N would be frame 0: no crossfade, no duplicated seam frame. A
 * warmup is rendered first and dropped, so springs, memory and temporal
 * history enter frame 0 the way they leave frame N-1.
 *
 * Blended (anything else on stage): a 2 s warmup, the loop, then an
 * overlap that the encoder crossfades onto the loop's head (electron
 * loop-blend.cjs), cosine weighted.
 */

import { writable } from 'svelte/store';
import { frameCount, framesDuration } from './renderRate';

export type PerfectLoopMode = 'exact' | 'blended';

/** Exact loops only: how the camera moves (`ForgeSceneDesc.loopCamera`).
 *  `scene` keeps the scene's own motion, snapped to the loop; `turntable`
 *  orbits once per loop; `sway` swings gently back and forth once. */
export type LoopCameraMode = 'scene' | 'static' | 'turntable' | 'sway';
export const LOOP_CAMERA_MODES: readonly { id: LoopCameraMode; label: string }[] = [
  { id: 'scene', label: 'Scene' },
  { id: 'static', label: 'Static' },
  { id: 'turntable', label: '360° Turntable' },
  { id: 'sway', label: 'Gentle Sway' },
];

export interface OfflineLoopSettings {
  mode: PerfectLoopMode;
  /** Rendered and dropped before the loop's first frame. */
  warmupSeconds?: number;
  /** Blended only: the tail crossfaded onto the head. */
  overlapSeconds?: number;
  /** Exact only: the camera move (default: the scene's own). */
  camera?: LoopCameraMode;
}

export const BLENDED_WARMUP_SECONDS = 2;
export const DEFAULT_OVERLAP_SECONDS = 1.5;
export const MIN_OVERLAP_SECONDS = 0.5;
export const MAX_OVERLAP_SECONDS = 3;
/** The shortest exact warmup: temporal AA and motion blur history. */
export const EXACT_SETTLE_SECONDS = 0.5;
/** The longest exact warmup (a 32 s loop renders 64 s). */
export const MAX_EXACT_WARMUP_SECONDS = 32;
/** Export Perfect Loop… on a Specter starts here. */
export const PERFECT_LOOP_DEFAULT_SECONDS = 12;
export const PERFECT_LOOP_DEFAULT_FPS = 60;

export const LOOP_SECOND_PRESETS = [4, 8, 12, 16, 24, 32] as const;
export const LOOP_BAR_PRESETS = [4, 8, 16] as const;

export interface LoopFramePlan {
  /** N: the frames in the file (blended: after the crossfade). */
  loopFrames: number;
  /** Rendered first, dropped. */
  warmupFrames: number;
  /** Blended: rendered after the loop, crossfaded onto its head. */
  overlapFrames: number;
  /** What the encoder receives: N + overlap. */
  capturedFrames: number;
  /** Everything rendered: warmup + N + overlap. */
  renderedFrames: number;
  /** The loop's exact length in seconds (N / fps): Specters snap to this. */
  loopPeriod: number;
}

/** Seconds of `bars` 4/4 bars at `bpm`. */
export function barSeconds(bars: number, bpm: number): number {
  const tempo = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  return (Math.max(1, bars) * 4 * 60) / tempo;
}

export function clampOverlapSeconds(seconds: number | undefined): number {
  const s = Number(seconds);
  if (!Number.isFinite(s)) return DEFAULT_OVERLAP_SECONDS;
  return Math.min(MAX_OVERLAP_SECONDS, Math.max(MIN_OVERLAP_SECONDS, s));
}

/**
 * The frames to render for a loop of `durationSeconds` at `fps`. Without a
 * loop: just the frames. `crossfade` false (no desktop encoder to blend in)
 * drops the overlap, leaving the warmup.
 */
export function loopFramePlan(
  durationSeconds: number,
  fps: number,
  loop?: OfflineLoopSettings | null,
  crossfade = true,
): LoopFramePlan {
  const loopFrames = frameCount(durationSeconds, fps);
  const loopPeriod = framesDuration(loopFrames, fps);
  if (!loop) {
    return { loopFrames, warmupFrames: 0, overlapFrames: 0, capturedFrames: loopFrames, renderedFrames: loopFrames, loopPeriod: 0 };
  }
  const warmupSeconds = Math.max(0, Number(loop.warmupSeconds ?? (loop.mode === 'blended' ? BLENDED_WARMUP_SECONDS : EXACT_SETTLE_SECONDS)) || 0);
  const warmupFrames = warmupSeconds > 0 ? frameCount(warmupSeconds, fps) : 0;
  // The overlap is a part of the loop, at most half of it.
  const overlapFrames = loop.mode === 'blended' && crossfade
    ? Math.min(Math.floor(loopFrames / 2), frameCount(clampOverlapSeconds(loop.overlapSeconds), fps))
    : 0;
  return {
    loopFrames,
    warmupFrames,
    overlapFrames,
    capturedFrames: loopFrames + overlapFrames,
    renderedFrames: warmupFrames + loopFrames + overlapFrames,
    loopPeriod,
  };
}

/**
 * The warmup an exact loop renders before frame 0: one whole cycle. Every
 * Specter carries state from frame to frame (strain and release memory, the
 * Fracture Engine's spring, music motion, temporal AA and froxel fog
 * history), and only a whole cycle brings it into frame 0 the way it leaves
 * frame N-1 (Molting Mill: a 0.5 s settle left hot pixels up to 202/255 at
 * the seam, a whole cycle none above 36). Capped for very long loops.
 */
export function exactLoopWarmupSeconds(loopSeconds: number): number {
  return Math.min(MAX_EXACT_WARMUP_SECONDS, Math.max(EXACT_SETTLE_SECONDS, loopSeconds));
}

/** Export Perfect Loop… on a Specter: the modal opens on this, soloed. */
export interface PerfectLoopRequest {
  layerId: string;
  seconds: number;
  fps: number;
}

export const perfectLoopRequest = writable<PerfectLoopRequest | null>(null);

export function requestPerfectLoopExport(layerId: string): void {
  perfectLoopRequest.set({ layerId, seconds: PERFECT_LOOP_DEFAULT_SECONDS, fps: PERFECT_LOOP_DEFAULT_FPS });
}
