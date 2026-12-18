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
import { dancerFrame, usesDancer } from '$lib/dancer/dancerSource';

/** The output's size: the stage is framed to its aspect so hands land on the camera picture. */
let outputSize: [number, number] = [1920, 1080];
export function setApparitionFxOutputSize(width: number, height: number): void {
  if (width > 0 && height > 0) outputSize = [width, height];
}
/** The output's aspect (width / height), as the render sync last reported it. */
export function apparitionOutputAspect(): number {
  return Math.max(0.2, outputSize[0] / Math.max(1, outputSize[1]));
}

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
  /** Output size (default: the size the render sync last reported). */
  width?: number;
  height?: number;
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
  forgetUnused(layerId, frame.time);
  const last = state.lastTime;
  // A seek or a restart: carry on from a normal frame step.
  const dt = Number.isFinite(last) && frame.time > last && frame.time - last < 0.25 ? frame.time - last : 1 / 60;
  const demo = effectSource.handfxInput === 'demo';
  // A dancer loop moves the look instead of the camera.
  const dancing = kind === 'handfx' && usesDancer(effectSource);
  const width = frame.width ?? outputSize[0];
  const height = frame.height ?? outputSize[1];
  const input = {
    width,
    height,
    time: frame.time,
    dt,
    mirror: frame.mirror,
    hands: dancing ? null : demo ? handFxDemoHands(frame.time) : frame.handFrame?.hands ?? null,
    pose: dancing ? null : demo ? handFxDemoPose(frame.time) : frame.handFrame?.pose ?? null,
    dancer: dancing ? dancerFrame(effectSource, frame.time, Math.max(0.2, width / Math.max(1, height))) : null,
    audio: frame.audio,
  };
  if (kind === 'handfx') {
    const scene = handFxApparitionParams(effectSource, input, state);
    // Show camera: the camera under the scene where its background is keyed away.
    if (!demo && !dancing && effectSource.handfxCameraOn !== false) {
      const opacity = Math.min(1, Math.max(0, Number(effectSource.handfxCameraOpacity ?? 1)));
      if (opacity > 0) scene.forge.underlay = { opacity, mirror: frame.mirror !== false };
    }
    return scene;
  }
  state.lastTime = frame.time;
  return ghostFxApparitionParams(effectSource, input);
}

/** Forget a layer's tracking (layer removed). */
export function dropApparitionFxLayer(layerId: string): void {
  states.delete(layerId);
  lastUse.delete(layerId);
}

/** A layer not drawn for this long (seconds) is gone or off: its tracking goes. */
const FORGET_AFTER = 10;
const lastUse = new Map<string, number>();
function forgetUnused(layerId: string, now: number): void {
  lastUse.set(layerId, now);
  for (const [id, at] of lastUse) {
    // Also a clock that went back (a new show): everything else starts again.
    if (id !== layerId && (now - at > FORGET_AFTER || at > now + 1)) dropApparitionFxLayer(id);
  }
}

/** How many layers' tracking is kept (tests). */
export function apparitionFxLayerCount(): number {
  return states.size;
}
