/**
 * A GhostFX or HandFX layer whose look is drawn by Apparition: which looks
 * those are, and the layer's Forge params each frame (apparitionFx.ts), with
 * the tracking state kept per layer between frames.
 */
import type { SignalFrame } from '$lib/mediapipe/signals';
import { apparitionAvailable } from '$lib/features';
import {
  createApparitionFxState,
  ghostFxApparitionParams,
  handFxApparitionParams,
  isGhostFxApparitionScene,
  isHandFxApparitionLook,
  type ApparitionFxAudio,
  type ApparitionFxState,
} from './apparitionFx';
import { handFxDemoHands, handFxDemoPose } from '$lib/renderer/nativePluginGraphs';

/** The core frames the stage from the output's aspect, as for the creative layers. */
const STAGE_W = 1920;
const STAGE_H = 1080;

/** 'ghostfx' or 'handfx' when this effect's chosen look is drawn by Apparition, else null. */
export function apparitionFxKind(source: object | null | undefined): 'ghostfx' | 'handfx' | null {
  if (!source || !apparitionAvailable()) return null;
  const effectSource = source as Record<string, unknown>;
  const type = String(effectSource.effectType ?? '').toLowerCase();
  if (type === 'handfx' && isHandFxApparitionLook(effectSource.handfxMode)) return 'handfx';
  if (type === 'ghostfx' && isGhostFxApparitionScene(effectSource.ghostfxScenePreset)) return 'ghostfx';
  return null;
}

const states = new Map<string, ApparitionFxState>();

/** The live tracking (set by the render sync, which owns the camera tracker). */
let handSource: () => { frame: SignalFrame | null; mirror: boolean } = () => ({ frame: null, mirror: true });
export function setApparitionFxHandSource(source: typeof handSource): void {
  handSource = source;
}
export function liveApparitionFxHands(): { frame: SignalFrame | null; mirror: boolean } {
  return handSource();
}

export type ApparitionFxFrame = {
  /** Seconds on the show clock. */
  time: number;
  audio?: Partial<ApparitionFxAudio> | null;
  handFrame?: SignalFrame | null;
  mirror?: boolean;
};

/** The layer's Forge params for this frame. */
export function apparitionFxLayerParams(layerId: string, effectSource: Record<string, unknown>, frame: ApparitionFxFrame): { forge: Record<string, unknown> } {
  const kind = apparitionFxKind(effectSource);
  const look = String(kind === 'handfx' ? effectSource.handfxMode : effectSource.ghostfxScenePreset);
  let state = states.get(layerId);
  if (!state || state.look !== look) {
    state = createApparitionFxState(look);
    states.set(layerId, state);
  }
  const last = state.lastTime;
  // A seek or a restart: carry on from a normal frame step.
  const dt = Number.isFinite(last) && frame.time > last && frame.time - last < 0.25 ? frame.time - last : 1 / 60;
  const demo = effectSource.handfxInput === 'demo';
  const input = {
    width: STAGE_W,
    height: STAGE_H,
    time: frame.time,
    dt,
    mirror: frame.mirror,
    hands: demo ? handFxDemoHands(frame.time) : frame.handFrame?.hands ?? null,
    pose: demo ? handFxDemoPose(frame.time) : frame.handFrame?.pose ?? null,
    audio: frame.audio,
  };
  if (kind === 'handfx') return handFxApparitionParams(effectSource, input, state);
  state.lastTime = frame.time;
  return ghostFxApparitionParams(effectSource, input);
}

/** Forget a layer's tracking (layer removed). */
export function dropApparitionFxLayer(layerId: string): void {
  states.delete(layerId);
}
