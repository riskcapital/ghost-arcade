// Effects as the render core runs them: descriptors, effect passes and their memo, audio-reactive params.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import { hasShaderContent } from '$lib/types';
import { IsfAnchorResend } from '../isfAnchorResend';
import { showTrackFrame } from '../../stores/showTrackFrame';
import { interactiveParamsAreValues, type InteractiveLiveParams } from '../../renderer/nativeInteractiveGraph';
import { applyInteractiveOverrides } from '../../mobile/studio/interactiveEffects';
import { cubeLutHandle } from '../../color/cubeLutAssets';
import { getCustomEffect } from '../../effects/customEffects';
import { buildCustomEffectPrecompileCommand, customEffectShaderId } from '../../effects/customEffectNative';
import { get } from 'svelte/store';
import { NATIVE_EFFECT_PASS_LIMIT } from '$lib/renderer/nativeEffectChainPolicy';
import type { Layer } from '$lib/types';
import { nativeEdgeEffectPayload, type EdgeEffectContext, type EdgeEffectLayerContext } from '$lib/drawing/edgeEffects';
import { project } from '$lib/stores/layers';
import { lightBounceJobFor } from '$lib/renderer/radianceNative';
import { getVisualAudioSnapshot } from '$lib/audio/visualAudio';
import { hasLiveValues, liveCompositionValues, liveValuesForRenderedLayer, type LiveCompositionScope } from '$lib/audio/liveParams';
import { NATIVE_EFFECT_PASS_MANIFEST, packNativeEffectPassUniforms, nativeEffectSeed, type NativeEffectPassId, type NativeEffectPassOptions } from '$lib/renderer/nativeEffectPass';
import { type NativeRendererCapabilities } from '$lib/api/native-renderer';
import { nativeEffectPassIdForEffectType } from '$lib/renderer/nativeEffectCoverage';
import { clampNumber, finiteParam, firstFiniteParam, hashUnit, type NativeVec4 } from './shared';
import { type NativeLayerSource, nativeLayerSourceAspectHint } from './media';

export const sharedIsfAnchors = new IsfAnchorResend();

/**
 * A Timeline text clip's time this frame. The scene hands over the clip's
 * time when it was built; it then moves exactly as the Timeline's playhead
 * does (still when paused, back on a scrub back), until a new scene brings
 * a new one. Falls back to the frame clock when no show frame is known.
 */
export function textClipTime(
  state: { textClipAnchor?: { key: string; at: number; show: number | null } },
  clip: { clipId: string; localTime: number; rate: number; paused: boolean },
  graphTime: number,
): number {
  const frame = get(showTrackFrame);
  const show = frame ? frame.time : null;
  // Keyed on the clip and the time handed over, not the object: the scene
  // copies are made again on every build, from the same evaluation.
  const key = `${clip.clipId}|${clip.localTime}`;
  if (state.textClipAnchor?.key !== key) state.textClipAnchor = { key, at: graphTime, show };
  const anchor = state.textClipAnchor;
  // Playing: the frame clock carries it on (the show's frame store is not
  // written every frame). Stopped: it follows the playhead (scrubbing).
  const playing = frame ? frame.playing : !clip.paused;
  const moved = playing ? graphTime - anchor.at : show !== null && anchor.show !== null ? show - anchor.show : 0;
  return Math.max(0, clip.localTime + moved * (clip.rate || 1));
}

/** A Light Bounce carrier shows the lit surface itself: drawn normally, not
 *  added onto what lies under it (Lines draw additively by default). */
export function lightBounceBlend(layer: Layer): Layer['blendMode'] {
  const layers = get(project)?.layers ?? [];
  if (!layers.some((l) => l.lightBounce?.enabled)) return layer.blendMode;
  return lightBounceJobFor(layers, layer.id) ? 'normal' : layer.blendMode;
}

/** Custom effect shaders the core has been sent since it (re)started. */
const sentCustomEffectShaders = new Set<string>();

/** Call when the core starts: it has no custom effect shaders yet. */
export function resetCustomEffectPrecompiles(): void {
  sentCustomEffectShaders.clear();
}

/**
 * Precompile commands for the custom effects in these passes that the core
 * hasn't been sent. Queue them before the graph that uses them.
 */
export function customEffectPrecompileCommands(
  passes: ReadonlyArray<{ effect: string; params?: Record<string, any> }> | null | undefined,
): Record<string, unknown>[] {
  const commands: Record<string, unknown>[] = [];
  for (const pass of passes ?? []) {
    if (pass.effect !== 'custom-fx') continue;
    const custom = getCustomEffect(String(pass.params?.customFxType ?? ''));
    if (!custom) continue;
    const id = customEffectShaderId(custom);
    if (sentCustomEffectShaders.has(id)) continue;
    sentCustomEffectShaders.add(id);
    const command = buildCustomEffectPrecompileCommand(custom);
    if (command) commands.push(command as unknown as Record<string, unknown>);
  }
  return commands;
}

export type NativeEffectPassRuntime = {
  effect: NativeEffectPassId;
  descriptor: string;
  amount?: number;
  mix?: number;
  params?: NativeEffectPassOptions['params'];
};

/** LUT table buffer ids a graph config holds. */
export function nativeLutTableIds(config: Record<string, any> | null | undefined): string[] {
  const buffers = Array.isArray(config?.buffers) ? config.buffers : [];
  const ids: string[] = [];
  for (const buffer of buffers) {
    if (buffer?.immutable_lut === true && buffer.id) ids.push(String(buffer.id));
  }
  return ids;
}

export function nativeEffectPassDescriptorIds(capabilities: NativeRendererCapabilities | null | undefined): string[] {
  const ids = new Set<string>();
  for (const entry of capabilities?.native_effect_pass_descriptors ?? []) {
    const normalized = String(entry?.id ?? '').trim().toLowerCase();
    if (normalized) ids.add(normalized);
  }
  return Array.from(ids);
}
/** A replaced LUT table is freed once LUT changes pause this long. */
export const LUT_TABLE_PRUNE_DEBOUNCE_MS = 2_000;
export const COMPOSITE_FX_LUT_OWNER = 'composite-fx';
/** The per-frame loop counts as stalled after this long without a tick. */
export const SHADER_ANIMATION_STALL_MS = 250;

/** The live audio the effect packers read each frame: the level for audio
 *  react, the beat pulse for Glitch's Beat snap trigger. */
export function liveEffectAudioParams(): { audioLevel: number; audioBeat: number } {
  const audio = getVisualAudioSnapshot();
  return { audioLevel: audio.level, audioBeat: audio.beat };
}

/** Whether a pass's shader can read the live audio packed into it. Glitch
 *  reads it only for its Audio (1) and Beat (2) triggers (the shader rounds
 *  the trigger, so anything that could round to 1 or 2 counts); every other
 *  effect gets it, as before. Audio a pass ignores would only change its
 *  uniforms on every analysed frame. */
export function nativeEffectPassReadsAudio(pass: { effect: string; params?: Record<string, unknown> }): boolean {
  if (pass.effect !== 'glitch') return true;
  const raw = Number(pass.params?.triggerMode ?? pass.params?.param7);
  const trigger = Number.isFinite(raw) ? Math.max(0, Math.min(3, raw)) : 0;
  return trigger >= 0.5 && trigger <= 2.5;
}

/** Per pass of a chain, the uniform values its live audio can move, as the
 *  shader's f32 sees them ('' for a pass that reads no audio). A core-owned
 *  graph layer's effect uniforms are installed with the graph; comparing
 *  these keys frame to frame tells when the audio actually moved one, so
 *  only then is that pass's buffer re-sent. */
export function nativeEffectPassAudioKeys(
  passes: ReadonlyArray<{ effect: string; amount?: number; mix?: number; params?: Record<string, any> }>,
  audio: { audioLevel: number; audioBeat: number },
): string[] {
  return passes.map((pass) => {
    if (!NATIVE_EFFECT_PASS_IDS.has(pass.effect as NativeEffectPassId) || !nativeEffectPassReadsAudio(pass)) return '';
    const u = packNativeEffectPassUniforms({
      effect: pass.effect as NativeEffectPassId,
      amount: pass.amount,
      mix: pass.mix ?? 1,
      params: { ...pass.params, ...audio },
      width: 1,
      height: 1,
    } as NativeEffectPassOptions);
    let key = '';
    for (let i = 4; i < 24; i += 1) key += `${Math.fround(u[i])},`;
    return key;
  });
}

/** A pass of the standard effect shader whose output is its input pixel for
 *  pixel: one mixed in at 0 (the shader returns mix(src, effect, 0)), or a
 *  Glitch at no intensity (its shader hands the source straight back).
 *  Decided on the packed uniforms, as the shader sees them. */
export function nativeEffectPassIsIdentity(pass: { effect: string; amount?: number; mix?: number; params?: Record<string, any> }): boolean {
  if (pass.effect === 'custom-fx') return Math.fround(Number(pass.mix ?? 1)) <= 0;
  if (pass.effect === 'cube-lut' || !NATIVE_EFFECT_PASS_IDS.has(pass.effect as NativeEffectPassId)) return false;
  const u = packNativeEffectPassUniforms({
    effect: pass.effect as NativeEffectPassId,
    amount: pass.amount,
    mix: pass.mix ?? 1,
    params: pass.params,
    width: 1,
    height: 1,
  } as NativeEffectPassOptions);
  if (Math.fround(u[6]) <= 0) return true;
  return pass.effect === 'glitch' && Math.fround(u[5]) <= Math.fround(0.0001);
}

/** The passes a per-frame chain renders: identity passes are left out, but
 *  a chain always keeps one pass so its output source is still written. */
export function nativeEffectPassesToRender<T extends { effect: string; amount?: number; mix?: number; params?: Record<string, any> }>(passes: readonly T[]): T[] {
  const kept = passes.filter((pass) => !nativeEffectPassIsIdentity(pass));
  if (kept.length === passes.length) return passes as T[];
  return kept.length ? kept : passes.slice(0, 1);
}

export const musicTimeCodeCache = new Map<string, string>();
/**
 * The shader code the core compiles. With Music motion on, the core's TIME is
 * its own clock, so the code reads TIME plus an offset input the sync sends.
 */
/** A scene layer's live values: a mapping layer's by id, a VJ row's for the clip it shows. */
export function liveValuesForSceneLayer(layer: Layer) {
  return liveValuesForRenderedLayer(layer);
}

export type OverrideValues = Record<string, number | boolean>;

/** One stripped source per source object: the same object every frame, so
 *  the graph params and their key stay memoised (snapshot). */
const interactiveSourcesWithoutMods = new WeakMap<object, { keys: string; source: NonNullable<Layer['source']> }>();

/**
 * The source with the Core modulation taken off these params (their values
 * stay the stored ones). A line or keyframe on a modulated param replaces the
 * modulation, so while it plays the installed graph is the one without it,
 * and the moving value goes out as value buffers like any other.
 */
function interactiveSourceWithoutMods(source: NonNullable<Layer['source']>, keys: string[]): NonNullable<Layer['source']> {
  const sig = keys.join('|');
  const memo = interactiveSourcesWithoutMods.get(source);
  if (memo?.keys === sig) return memo.source;
  const scene = source.effectSource!.interactiveScene!;
  const stored: Record<string, number> = {};
  for (const key of keys) {
    const [, effectId, param] = key.split(':');
    const value = scene.effects?.find((e) => e?.id === effectId)?.params?.[param];
    if (typeof value === 'number') stored[key] = value;
  }
  const stripped = { ...source, effectSource: { ...source.effectSource!, interactiveScene: applyInteractiveOverrides(scene, stored) } };
  interactiveSourcesWithoutMods.set(source, { keys: sig, source: stripped });
  return stripped;
}

/**
 * An Interactive layer's overrides for this frame (live values, keyframes,
 * show lanes, Timeline lines; later sets win on the same key), split. The
 * numbers on its scene's effect params (`params`) go out through the
 * installed graph's `interactive.live` as value buffers, so nothing is rebuilt
 * on the CPU while they move. They are taken out of `sets`, which keep what
 * changes the graph (`enabled`, other layer keys) for the scene copy as
 * before. A param with a Core modulation also has the modulation taken off
 * the copy's `source` (one graph change when the line starts and when it
 * stops), as the scene path does when it writes the value.
 */
export function splitInteractiveOverrides(
  layer: Layer,
  sets: ReadonlyArray<OverrideValues | undefined>,
): { sets: Array<OverrideValues | undefined>; params: InteractiveLiveParams | undefined; source: Layer['source'] } {
  const scene = layer.source?.effectSource?.interactiveScene;
  if (!scene) return { sets: [...sets], params: undefined, source: layer.source };
  let merged: Record<string, number | boolean> | null = null;
  for (const set of sets) {
    if (!set) continue;
    for (const key in set) if (key.startsWith('interactive:')) (merged ??= {})[key] = set[key];
  }
  if (!merged) return { sets: [...sets], params: undefined, source: layer.source };
  let params: InteractiveLiveParams | undefined;
  const strip: string[] = [];
  for (const key in merged) {
    const value = merged[key];
    if (typeof value !== 'number' || key.endsWith(':enabled')) continue;
    if (!interactiveParamsAreValues(scene, { [key]: value })) strip.push(key);
    (params ??= {})[key] = value;
  }
  if (!params) return { sets: [...sets], params: undefined, source: layer.source };
  const out = sets.map((set) => {
    if (!set) return set;
    let rest: OverrideValues | null = null;
    for (const key in set) {
      if (key in params!) { rest ??= { ...set }; delete rest[key]; }
    }
    return rest === null ? set : Object.keys(rest).length ? rest : undefined;
  });
  return { sets: out, params, source: strip.length ? interactiveSourceWithoutMods(layer.source!, strip.sort()) : layer.source };
}

/** Composition effects with this frame's live values on their params. */
export function withLiveCompositionValues<T extends { id: string; params?: unknown }>(effects: T[], scope: LiveCompositionScope): T[] {
  if (!hasLiveValues() || !effects.length) return effects;
  let out: T[] | null = null;
  effects.forEach((effect, index) => {
    const values = liveCompositionValues(scope, effect.id);
    if (!values) return;
    (out ??= effects.slice())[index] = { ...effect, params: { ...(effect.params as Record<string, unknown> ?? {}), ...values } };
  });
  return out ?? effects;
}

function nativeEffectDescriptors(layer: Layer): string[] {
  const effects = layer.effects || [];
  if (!effects.length) return [];
  return effects
    .filter((e: any) => e && e.enabled !== false)
    .map((e: any) => memoizedEffectPass(e).descriptor)
    .filter((d: string | null): d is string => !!d);
}
const NATIVE_EFFECT_PASS_IDS = new Set<NativeEffectPassId>(
  NATIVE_EFFECT_PASS_MANIFEST.map((entry) => entry.id),
);

const HEARTBEAT_NATIVE_EFFECT_IDS = new Set([
  'invert',
  'grayscale',
  'greyscale',
  'brightness',
  'contrast',
  'gamma',
  'saturation',
  'hue',
  'posterize',
  'noise',
]);

export function nativeHeartbeatEffectDescriptors(layer: Layer): string[] {
  return nativeEffectDescriptors(layer).filter((descriptor) => {
    const effectId = descriptor.split(':', 1)[0]?.trim().toLowerCase() ?? '';
    return HEARTBEAT_NATIVE_EFFECT_IDS.has(effectId);
  });
}

function normalizeSignedUnitToMultiplier(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value >= -1 && value <= 1) return Math.max(0.001, 1 + value);
  return Math.max(0.001, value);
}

function normalizeNonNegative(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0.001, value);
}

function normalizeHueCycle(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value >= -1 && value <= 1) return value;
  return value / 360;
}

function blobFlagsFromParams(
  params: Record<string, any>,
  defaults: { showCoords: number; showBBox: number; showCenter: number },
): number {
  const explicit = finiteParam(params.blobFlags);
  if (explicit !== null) return Math.max(0, Math.min(7, Math.round(explicit)));
  const showCoords = firstFiniteParam(params, ['blobShowCoords', 'showCoords'], defaults.showCoords) >= 0.5 ? 1 : 0;
  const showBBox = firstFiniteParam(params, ['blobShowBBox', 'showBBox'], defaults.showBBox) >= 0.5 ? 1 : 0;
  const showCenter = firstFiniteParam(params, ['blobShowCenter', 'showCenter'], defaults.showCenter) >= 0.5 ? 1 : 0;
  return showCoords + showBBox * 2 + showCenter * 4;
}

function blobEffectDescriptor(
  id: 'blob-track' | 'blob-contour' | 'blob-heatmap',
  params: Record<string, any>,
  defaults: {
    mix: number;
    threshold: number;
    shape: number;
    color: number;
    thickness: number;
    gridSize: number;
    trailLength: number;
    minSize: number;
    showCoords: number;
    showBBox: number;
    showCenter: number;
  },
): string {
  const mix = clampNumber(firstFiniteParam(params, ['blobMix', 'mix', 'amount'], defaults.mix), 0, 1);
  const threshold = clampNumber(firstFiniteParam(params, ['blobThreshold', 'threshold'], defaults.threshold), 0, 1);
  const shape = clampNumber(Math.round(firstFiniteParam(params, ['blobShape', 'shape'], defaults.shape)), 0, id === 'blob-track' ? 4 : 2);
  const color = clampNumber(Math.round(firstFiniteParam(params, ['blobColor', 'palette'], defaults.color)), 0, id === 'blob-heatmap' ? 3 : 7);
  const thickness = clampNumber(firstFiniteParam(params, ['blobThickness', 'thickness'], defaults.thickness), 0.25, 8);
  const gridSize = clampNumber(firstFiniteParam(params, ['blobGridSize', 'gridSize'], defaults.gridSize), 4, 128);
  const flags = blobFlagsFromParams(params, defaults);
  const trailLength = clampNumber(firstFiniteParam(params, ['blobTrailLength', 'trailLength'], defaults.trailLength), 0, 1);
  const minSize = clampNumber(firstFiniteParam(params, ['blobMinSize', 'minSize'], defaults.minSize), 0, 1);
  const colorMode = clampNumber(Math.round(firstFiniteParam(params, ['blobColorMode'], 0)), 0, 2);
  const fixedR = clampNumber(firstFiniteParam(params, ['blobFixedColorR'], 0), 0, 1);
  const fixedG = clampNumber(firstFiniteParam(params, ['blobFixedColorG'], 1), 0, 1);
  const fixedB = clampNumber(firstFiniteParam(params, ['blobFixedColorB'], 0.5), 0, 1);
  const markerSize = clampNumber(firstFiniteParam(params, ['blobMarkerSize'], 1), 0.2, 3);
  const blendMode = clampNumber(Math.round(firstFiniteParam(params, ['blobBlendMode'], 0)), 0, 4);
  return [
    id,
    mix.toFixed(4),
    threshold.toFixed(4),
    shape.toFixed(0),
    color.toFixed(0),
    thickness.toFixed(4),
    gridSize.toFixed(4),
    flags.toFixed(0),
    trailLength.toFixed(4),
    minSize.toFixed(4),
    colorMode.toFixed(0),
    fixedR.toFixed(4),
    fixedG.toFixed(4),
    fixedB.toFixed(4),
    markerSize.toFixed(4),
    blendMode.toFixed(0),
  ].join(':');
}

export function effectToNativeDescriptor(effect: any): string | null {
  if (!effect || effect.enabled === false) return null;
  const type = String(effect.type || '').toLowerCase();
  const params = effect.params || {};
  if (!type) return null;

  // An imported custom effect: its params ride in the descriptor as JSON
  // (they only feed its uniforms; see withCustomEffects).
  const custom = getCustomEffect(String(effect.type));
  if (custom) {
    const values: Record<string, unknown> = {};
    for (const def of custom.params) {
      if (params[def.param] !== undefined) values[def.param] = params[def.param];
    }
    return `custom-fx:${customEffectShaderId(custom)}:${custom.type}:${JSON.stringify(values)}`;
  }

  if (type === 'cubelut') {
    try { return `passthru:cube-lut:lutHandle=${cubeLutHandle(params.cubeLut)},amount=${clampNumber(firstFiniteParam(params, ['lutStrength'], 1), 0, 1)}`; }
    catch { return null; }
  }
  if (type === 'invert') {
    const invAmount = clampNumber(firstFiniteParam(params, ['invertAmount', 'amount'], 1), 0, 1);
    const invMode = clampNumber(Math.round(firstFiniteParam(params, ['invertMode', 'mode'], 0)), 0, 4);
    const invThreshold = clampNumber(firstFiniteParam(params, ['invertThreshold', 'threshold'], 0.5), 0, 1);
    const strobeRate = clampNumber(firstFiniteParam(params, ['invertStrobeRate'], 4), 0, 10);
    return `invert:${invAmount.toFixed(4)}:${invMode.toFixed(0)}:${invThreshold.toFixed(4)}:${strobeRate.toFixed(4)}`;
  }
  if (type === 'grayscale' || type === 'greyscale') return 'grayscale';
  if (type === 'brightness') {
    const p = normalizeSignedUnitToMultiplier(params.brightnessAmount)
      ?? normalizeSignedUnitToMultiplier(params.amount)
      ?? normalizeNonNegative(params.brightness, 1);
    return `brightness:${p.toFixed(4)}`;
  }
  if (type === 'contrast') {
    const p = normalizeSignedUnitToMultiplier(params.contrastAmount)
      ?? normalizeSignedUnitToMultiplier(params.amount)
      ?? normalizeNonNegative(params.contrast, 1);
    return `contrast:${p.toFixed(4)}`;
  }
  if (type === 'gamma') {
    const p = normalizeNonNegative(params.gamma ?? params.amount, 1);
    const shadows = clampNumber(firstFiniteParam(params, ['gammaShadows'], 1), 0.2, 3);
    const mids = clampNumber(firstFiniteParam(params, ['gammaMids'], 1), 0.2, 3);
    const highlights = clampNumber(firstFiniteParam(params, ['gammaHighlights'], 1), 0.2, 3);
    const gmix = clampNumber(firstFiniteParam(params, ['gammaMix'], 1), 0, 1);
    return `gamma:${p.toFixed(4)}:${shadows.toFixed(4)}:${mids.toFixed(4)}:${highlights.toFixed(4)}:${gmix.toFixed(4)}`;
  }
  if (type === 'saturation') {
    const p = normalizeSignedUnitToMultiplier(params.saturationAmount)
      ?? normalizeSignedUnitToMultiplier(params.amount)
      ?? normalizeNonNegative(params.saturation, 1);
    return `saturation:${p.toFixed(4)}`;
  }
  if (type === 'hue') {
    const cycle = normalizeHueCycle(params.hueShift)
      ?? normalizeHueCycle(params.shift)
      ?? normalizeHueCycle(params.amount)
      ?? 0;
    return `hue:${cycle.toFixed(4)}`;
  }
  if (type === 'colorama') {
    const mixRaw =
      firstFiniteParam(params, ['coloramaMix', 'mix', 'amount'], 1);
    const paletteRaw =
      firstFiniteParam(params, ['coloramaPalette', 'palette'], 0);
    const offsetRaw =
      firstFiniteParam(params, ['coloramaOffset', 'offset'], 0);
    const speedRaw =
      firstFiniteParam(params, ['coloramaSpeed', 'speed'], 0.2);
    const contrastRaw =
      firstFiniteParam(params, ['coloramaContrast', 'contrast'], 1);
    const bandsRaw =
      firstFiniteParam(params, ['coloramaBands', 'bands'], 0);
    const audioReactRaw =
      firstFiniteParam(params, ['coloramaAudioReact', 'audioReact'], 0);
    const hueShiftRaw =
      firstFiniteParam(params, ['coloramaHueShift', 'hueShift'], 0);
    const audioRaw =
      firstFiniteParam(params, ['audio', 'audioLevel'], getVisualAudioSnapshot().level);
    return [
      'colorama',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(11, Math.round(paletteRaw))).toFixed(0),
      Math.max(0, Math.min(1, offsetRaw)).toFixed(4),
      Math.max(0, Math.min(2, speedRaw)).toFixed(4),
      Math.max(0.5, Math.min(2, contrastRaw)).toFixed(4),
      Math.max(0, Math.min(32, bandsRaw)).toFixed(4),
      Math.max(0, Math.min(1, audioReactRaw)).toFixed(4),
      Math.max(0, Math.min(1, hueShiftRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, audioRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'exposure') {
    const exposure = clampNumber(
      firstFiniteParam(params, ['exposureStops', 'exposure', 'exposureAmount', 'amount'], 0),
      -4,
      4,
    );
    const rollOff = clampNumber(
      firstFiniteParam(params, ['exposureRollOff', 'rollOff', 'rolloff'], 0),
      0,
      1,
    );
    const highlightProtect = clampNumber(
      firstFiniteParam(params, ['exposureHighlightProtect', 'highlightProtect', 'highlightProtection'], 0),
      0,
      1,
    );
    return `exposure:${exposure.toFixed(4)}:${rollOff.toFixed(4)}:${highlightProtect.toFixed(4)}`;
  }
  if (type === 'vibrance') {
    const vibrance = clampNumber(
      firstFiniteParam(params, ['vibranceAmount', 'vibrance', 'amount'], 0.3),
      -1,
      2,
    );
    const skinProtect = clampNumber(
      firstFiniteParam(params, ['vibranceSkinProtect', 'skinProtect', 'skinProtection'], 0.5),
      0,
      1,
    );
    const highlightProtect = clampNumber(
      firstFiniteParam(params, ['vibranceHighlightProtect', 'highlightProtect', 'highlightProtection'], 0.3),
      0,
      1,
    );
    const ceiling = clampNumber(
      firstFiniteParam(params, ['vibranceCeiling', 'ceiling', 'outputCeiling'], 1),
      0.1,
      2,
    );
    return [
      'vibrance',
      vibrance.toFixed(4),
      skinProtect.toFixed(4),
      highlightProtect.toFixed(4),
      ceiling.toFixed(4),
    ].join(':');
  }
  if (type === 'temperaturetint' || type === 'temperature-tint') {
    const temperature = clampNumber(
      firstFiniteParam(params, ['tempTemperature', 'temperature', 'temperatureAmount', 'amount'], 0),
      -1,
      1,
    );
    const tint = clampNumber(
      firstFiniteParam(params, ['tempTint', 'tint', 'tintAmount'], 0),
      -1,
      1,
    );
    const shadowTemp = clampNumber(
      firstFiniteParam(params, ['tempShadow', 'shadowTemp', 'temperatureShadow', 'shadowTemperature'], 0),
      -1,
      1,
    );
    const highlightTemp = clampNumber(
      firstFiniteParam(params, ['tempHighlight', 'highlightTemp', 'temperatureHighlight', 'highlightTemperature'], 0),
      -1,
      1,
    );
    const splitTone = clampNumber(
      firstFiniteParam(params, ['tempSplitTone', 'splitTone', 'temperatureSplitTone'], 0),
      0,
      1,
    );
    const autoCycle = clampNumber(
      firstFiniteParam(params, ['tempAutoCycle', 'autoCycle', 'temperatureAutoCycle'], 0),
      0,
      1,
    );
    return [
      'temperature-tint',
      temperature.toFixed(4),
      tint.toFixed(4),
      shadowTemp.toFixed(4),
      highlightTemp.toFixed(4),
      splitTone.toFixed(4),
      autoCycle.toFixed(4),
    ].join(':');
  }
  if (type === 'posterize') {
    const levelsRaw =
      (typeof params.posterizeLevels === 'number' && Number.isFinite(params.posterizeLevels) ? params.posterizeLevels : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 8;
    const levels = Math.max(2, Math.min(64, Math.round(levelsRaw)));
    const dither = clampNumber(firstFiniteParam(params, ['posterizeDither'], 0), 0, 1);
    const animSpeed = clampNumber(firstFiniteParam(params, ['posterizeAnimSpeed'], 0), 0, 2);
    const palette = clampNumber(Math.round(firstFiniteParam(params, ['posterizePalette'], 0)), 0, 3);
    return `posterize:${levels.toFixed(0)}:${dither.toFixed(4)}:${animSpeed.toFixed(4)}:${palette.toFixed(0)}`;
  }
  if (type === 'noise') {
    const amountRaw =
      (typeof params.noiseAmount === 'number' && Number.isFinite(params.noiseAmount) ? params.noiseAmount : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 0.25;
    const amount = Math.max(0, Math.min(1, amountRaw));
    const noiseType = clampNumber(Math.round(firstFiniteParam(params, ['noiseType'], 0)), 0, 4);
    const noiseMode = clampNumber(Math.round(firstFiniteParam(params, ['noiseMode'], 0)), 0, 4);
    const noiseScale = clampNumber(firstFiniteParam(params, ['noiseScale', 'scale'], 1), 0.5, 32);
    const noiseMono = clampNumber(firstFiniteParam(params, ['noiseMono'], 0), 0, 1);
    const noiseShadow = clampNumber(firstFiniteParam(params, ['noiseShadow'], 1), 0, 1);
    const noiseMid = clampNumber(firstFiniteParam(params, ['noiseMid'], 1), 0, 1);
    const noiseHigh = clampNumber(firstFiniteParam(params, ['noiseHigh'], 1), 0, 1);
    const noiseAnim = clampNumber(firstFiniteParam(params, ['noiseAnimSpeed'], 1), 0, 2);
    return [
      'noise',
      amount.toFixed(4),
      noiseType.toFixed(0),
      noiseMode.toFixed(0),
      noiseScale.toFixed(4),
      noiseMono.toFixed(4),
      noiseShadow.toFixed(4),
      noiseMid.toFixed(4),
      noiseHigh.toFixed(4),
      noiseAnim.toFixed(4),
    ].join(':');
  }
  if (type === 'rgbshift') {
    const amountRaw =
      (typeof params.rgbShiftAmount === 'number' && Number.isFinite(params.rgbShiftAmount) ? params.rgbShiftAmount : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 5;
    const angleRaw =
      (typeof params.rgbShiftAngle === 'number' && Number.isFinite(params.rgbShiftAngle) ? params.rgbShiftAngle : null)
      ?? (typeof params.angle === 'number' && Number.isFinite(params.angle) ? params.angle : null)
      ?? 0;
    const modeRaw =
      (typeof params.rgbShiftMode === 'number' && Number.isFinite(params.rgbShiftMode) ? params.rgbShiftMode : null)
      ?? (typeof params.mode === 'number' && Number.isFinite(params.mode) ? params.mode : null)
      ?? 0;
    const centerXRaw =
      (typeof params.rgbShiftCenterX === 'number' && Number.isFinite(params.rgbShiftCenterX) ? params.rgbShiftCenterX : null)
      ?? (typeof params.centerX === 'number' && Number.isFinite(params.centerX) ? params.centerX : null)
      ?? 0.5;
    const centerYRaw =
      (typeof params.rgbShiftCenterY === 'number' && Number.isFinite(params.rgbShiftCenterY) ? params.rgbShiftCenterY : null)
      ?? (typeof params.centerY === 'number' && Number.isFinite(params.centerY) ? params.centerY : null)
      ?? 0.5;
    const prismRaw =
      (typeof params.rgbShiftPrismSpread === 'number' && Number.isFinite(params.rgbShiftPrismSpread) ? params.rgbShiftPrismSpread : null)
      ?? (typeof params.prismSpread === 'number' && Number.isFinite(params.prismSpread) ? params.prismSpread : null)
      ?? 1;
    const amount = Math.max(0, Math.min(80, amountRaw));
    const angle = ((angleRaw % 360) + 360) % 360;
    const mode = Math.max(0, Math.min(4, Math.round(modeRaw)));
    const centerX = Math.max(0, Math.min(1, centerXRaw));
    const centerY = Math.max(0, Math.min(1, centerYRaw));
    const prism = Math.max(0, Math.min(3, prismRaw));
    return `rgb-shift:${amount.toFixed(4)}:${angle.toFixed(4)}:${mode}:${centerX.toFixed(4)}:${centerY.toFixed(4)}:${prism.toFixed(4)}`;
  }
  if (type === 'scanlines') {
    const intensityRaw =
      (typeof params.scanlinesIntensity === 'number' && Number.isFinite(params.scanlinesIntensity) ? params.scanlinesIntensity : null)
      ?? (typeof params.intensity === 'number' && Number.isFinite(params.intensity) ? params.intensity : null)
      ?? 0.5;
    const countRaw =
      (typeof params.scanlinesCount === 'number' && Number.isFinite(params.scanlinesCount) ? params.scanlinesCount : null)
      ?? (typeof params.count === 'number' && Number.isFinite(params.count) ? params.count : null)
      ?? 200;
    const speedRaw =
      (typeof params.scanlinesSpeed === 'number' && Number.isFinite(params.scanlinesSpeed) ? params.scanlinesSpeed : null)
      ?? (typeof params.speed === 'number' && Number.isFinite(params.speed) ? params.speed : null)
      ?? 0;
    const phosphorRaw =
      (typeof params.scanlinesPhosphor === 'number' && Number.isFinite(params.scanlinesPhosphor) ? params.scanlinesPhosphor : null)
      ?? (typeof params.phosphor === 'number' && Number.isFinite(params.phosphor) ? params.phosphor : null)
      ?? 0;
    const rollingRaw =
      (typeof params.scanlinesRollingBar === 'number' && Number.isFinite(params.scanlinesRollingBar) ? params.scanlinesRollingBar : null)
      ?? (typeof params.rollingBar === 'number' && Number.isFinite(params.rollingBar) ? params.rollingBar : null)
      ?? 0;
    const curvatureRaw =
      (typeof params.scanlinesCurvature === 'number' && Number.isFinite(params.scanlinesCurvature) ? params.scanlinesCurvature : null)
      ?? (typeof params.curvature === 'number' && Number.isFinite(params.curvature) ? params.curvature : null)
      ?? 0;
    const interlaceRaw =
      (typeof params.scanlinesInterlace === 'number' && Number.isFinite(params.scanlinesInterlace) ? params.scanlinesInterlace : null)
      ?? (typeof params.interlace === 'number' && Number.isFinite(params.interlace) ? params.interlace : null)
      ?? 0;
    return [
      'scanlines',
      Math.max(0, Math.min(1, intensityRaw)).toFixed(4),
      Math.max(1, Math.min(1200, countRaw)).toFixed(4),
      Math.max(-4, Math.min(4, speedRaw)).toFixed(4),
      Math.max(0, Math.min(1, phosphorRaw)).toFixed(4),
      Math.max(0, Math.min(1, rollingRaw)).toFixed(4),
      Math.max(0, Math.min(1, curvatureRaw)).toFixed(4),
      Math.max(0, Math.min(1, interlaceRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'fmscanlines' || type === 'fm-scanlines') {
    const modeRaw = firstFiniteParam(params, ['fmLinesMode', 'mode'], 0);
    const countRaw = firstFiniteParam(params, ['fmLinesCount', 'count'], 140);
    const widthRaw = firstFiniteParam(params, ['fmLinesWidth', 'width'], 0.32);
    const freqRaw = firstFiniteParam(params, ['fmLinesFreq', 'frequency', 'freq'], 0.25);
    const depthRaw = firstFiniteParam(params, ['fmLinesFmDepth', 'fmDepth', 'depth'], 0.55);
    const ampRaw = firstFiniteParam(params, ['fmLinesAmp', 'amp', 'amplitude'], 0.5);
    const speedRaw = firstFiniteParam(params, ['fmLinesSpeed', 'speed'], 0.6);
    const colorMixRaw = firstFiniteParam(params, ['fmLinesColorMix', 'colorMix'], 0);
    const invertRaw = firstFiniteParam(params, ['fmLinesInvert', 'invert'], 0);
    return [
      'fm-scanlines',
      '1.0000',
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(4, Math.min(800, countRaw)).toFixed(4),
      Math.max(0, Math.min(1, widthRaw)).toFixed(4),
      Math.max(0, Math.min(1, freqRaw)).toFixed(4),
      Math.max(0, Math.min(1, depthRaw)).toFixed(4),
      Math.max(0, Math.min(1, ampRaw)).toFixed(4),
      Math.max(0, Math.min(2, speedRaw)).toFixed(4),
      Math.max(0, Math.min(1, colorMixRaw)).toFixed(4),
      Math.max(0, Math.min(1, invertRaw)).toFixed(0),
    ].join(':');
  }
  if (type === 'vhs') {
    const trackingRaw = firstFiniteParam(params, ['vhsTracking', 'tracking'], 0.5);
    const noiseRaw = firstFiniteParam(params, ['vhsNoise', 'noise'], 0.3);
    const distortionRaw = firstFiniteParam(params, ['vhsDistortion', 'distortion'], 0.3);
    const colorBleedRaw = firstFiniteParam(params, ['vhsColorBleed', 'colorBleed'], 0.5);
    const scanlinesRaw = firstFiniteParam(params, ['vhsScanlines', 'scanlines'], 0.3);
    const headSwitchRaw = firstFiniteParam(params, ['vhsHeadSwitch', 'headSwitch'], 0);
    const tapeWobbleRaw = firstFiniteParam(params, ['vhsTapeWobble', 'tapeWobble'], 0);
    const dropoutRaw = firstFiniteParam(params, ['vhsDropout', 'dropout'], 0);
    const chromaDelayRaw = firstFiniteParam(params, ['vhsChromaDelay', 'chromaDelay'], 0);
    const trackingJumpRaw = firstFiniteParam(params, ['vhsTrackingJump', 'trackingJump'], 0);
    const saturationRaw = firstFiniteParam(params, ['vhsSaturation', 'saturation'], 1);
    return [
      'vhs',
      '1.0000',
      Math.max(0, Math.min(1, trackingRaw)).toFixed(4),
      Math.max(0, Math.min(1, noiseRaw)).toFixed(4),
      Math.max(0, Math.min(1, distortionRaw)).toFixed(4),
      Math.max(0, Math.min(1, colorBleedRaw)).toFixed(4),
      Math.max(0, Math.min(1, scanlinesRaw)).toFixed(4),
      Math.max(0, Math.min(1, headSwitchRaw)).toFixed(4),
      Math.max(0, Math.min(1, tapeWobbleRaw)).toFixed(4),
      Math.max(0, Math.min(1, dropoutRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaDelayRaw)).toFixed(4),
      Math.max(0, Math.min(1, trackingJumpRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, saturationRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'plasma') {
    const amountRaw = firstFiniteParam(params, ['plasmaMix', 'outputMix', 'amount'], 0.85);
    const scaleRaw = firstFiniteParam(params, ['plasmaScale', 'scale'], 5.5);
    const speedRaw = firstFiniteParam(params, ['plasmaSpeed', 'speed'], 0.7);
    const paletteRaw = firstFiniteParam(params, ['plasmaPalette', 'palette'], 0);
    const sourceMixRaw = firstFiniteParam(params, ['plasmaSourceMix', 'sourceMix'], 0.35);
    const complexityRaw = firstFiniteParam(params, ['plasmaComplexity'], 3);
    const plasmaModeRaw = firstFiniteParam(params, ['plasmaMode'], 0);
    const blendModeRaw = firstFiniteParam(params, ['plasmaBlendMode'], 0);
    const warpRaw = firstFiniteParam(params, ['plasmaWarpAmount'], 0.4);
    const audioReactRaw = firstFiniteParam(params, ['plasmaAudioReact'], 0);
    return [
      'plasma',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0.1, Math.min(24, scaleRaw)).toFixed(4),
      Math.max(0, Math.min(3, speedRaw)).toFixed(4),
      Math.max(0, Math.min(11, Math.round(paletteRaw))).toFixed(0),
      Math.max(0, Math.min(1, sourceMixRaw)).toFixed(4),
      Math.max(1, Math.min(5, Math.round(complexityRaw))).toFixed(0),
      Math.max(0, Math.min(2, Math.round(plasmaModeRaw))).toFixed(0),
      Math.max(0, Math.min(4, Math.round(blendModeRaw))).toFixed(0),
      Math.max(0, Math.min(1, warpRaw)).toFixed(4),
      Math.max(0, Math.min(1, audioReactRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'halftone') {
    const amountRaw = firstFiniteParam(params, ['halftoneMix', 'outputMix', 'amount'], 0.9);
    const scaleRaw = firstFiniteParam(params, ['halftoneDotSize', 'halftoneScale', 'scale', 'cellSize'], 6);
    const angleRaw = firstFiniteParam(params, ['halftoneAngle', 'angle'], 45);
    const dotGainRaw = firstFiniteParam(params, ['halftoneDotGain', 'dotGain'], 1);
    const colorModeRaw = firstFiniteParam(params, ['halftoneColorMode', 'colorMode'], 0);
    const modeRaw = firstFiniteParam(params, ['halftoneMode'], 0);
    const dotShapeRaw = firstFiniteParam(params, ['halftoneDotShape'], 0);
    const angleCRaw = firstFiniteParam(params, ['halftoneAngleC'], 15);
    const angleMRaw = firstFiniteParam(params, ['halftoneAngleM'], 75);
    const angleYRaw = firstFiniteParam(params, ['halftoneAngleY'], 0);
    const angleKRaw = firstFiniteParam(params, ['halftoneAngleK'], 45);
    const driftRaw = firstFiniteParam(params, ['halftoneDrift'], 0);
    return [
      'halftone',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(2, Math.min(96, scaleRaw)).toFixed(4),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0.25, Math.min(2, dotGainRaw)).toFixed(4),
      Math.max(0, Math.min(1, colorModeRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(3, Math.round(dotShapeRaw))).toFixed(0),
      Math.max(0, Math.min(180, angleCRaw)).toFixed(4),
      Math.max(0, Math.min(180, angleMRaw)).toFixed(4),
      Math.max(0, Math.min(180, angleYRaw)).toFixed(4),
      Math.max(0, Math.min(180, angleKRaw)).toFixed(4),
      Math.max(0, Math.min(2, driftRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'toon') {
    const amountRaw = firstFiniteParam(params, ['toonMix', 'outputMix', 'amount'], 0.85);
    const levelsRaw = firstFiniteParam(params, ['toonSteps', 'toonLevels', 'levels'], 4);
    const edgeRaw = firstFiniteParam(params, ['toonOutline', 'toonEdgeStrength', 'edgeStrength'], 0.8);
    const saturationRaw = firstFiniteParam(params, ['toonColorPop', 'toonSaturation', 'saturation'], 1.15);
    const thresholdRaw = firstFiniteParam(params, ['toonEdgeThreshold', 'threshold'], 0.05);
    const rampSoftRaw = firstFiniteParam(params, ['toonRampSoftness'], 0);
    const shadowBandRaw = firstFiniteParam(params, ['toonShadowBand'], 0);
    return [
      'toon',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(2, Math.min(12, Math.round(levelsRaw))).toFixed(0),
      Math.max(0, Math.min(2, edgeRaw)).toFixed(4),
      Math.max(0, Math.min(2, saturationRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, rampSoftRaw)).toFixed(4),
      Math.max(0, Math.min(1, shadowBandRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'kuwahara') {
    const amountRaw = firstFiniteParam(params, ['kuwaharaMix', 'outputMix', 'amount'], 1);
    const radiusRaw = firstFiniteParam(params, ['kuwaharaRadius', 'radius'], 3);
    const edgeRaw = firstFiniteParam(params, ['kuwaharaEdgeSharpness', 'edgeStrength'], 0.3);
    const punchRaw = firstFiniteParam(params, ['kuwaharaColorPunch', 'colorPunch', 'colorMix'], 0.2);
    return [
      'kuwahara',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(1, Math.min(8, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, edgeRaw)).toFixed(4),
      Math.max(0, Math.min(1, punchRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'defocusbokeh') {
    const radiusRaw = firstFiniteParam(params, ['bokehRadius', 'radius', 'amount'], 12);
    const samplesRaw = firstFiniteParam(params, ['bokehSamples', 'samples'], 24);
    const brightRaw = firstFiniteParam(params, ['bokehBrightWeight', 'brightWeight'], 0.8);
    const thresholdRaw = firstFiniteParam(params, ['bokehThreshold', 'threshold'], 0.7);
    const chromaRaw = firstFiniteParam(params, ['bokehChromaFringe', 'chromaFringe'], 0);
    const shapeRaw = firstFiniteParam(params, ['bokehShape', 'shape'], 0);
    const rotationRaw = firstFiniteParam(params, ['bokehRotation', 'rotation'], 0);
    const mixRaw = firstFiniteParam(params, ['bokehMix', 'outputMix', 'mix'], 1);
    const focusModeRaw = firstFiniteParam(params, ['bokehFocusMode'], 0);
    const focusXRaw = firstFiniteParam(params, ['bokehFocusX'], 0.5);
    const focusYRaw = firstFiniteParam(params, ['bokehFocusY'], 0.5);
    const focusSizeRaw = firstFiniteParam(params, ['bokehFocusSize'], 0.3);
    const focusFalloffRaw = firstFiniteParam(params, ['bokehFocusFalloff'], 0.4);
    return [
      'defocus-bokeh',
      Math.max(0, Math.min(30, radiusRaw)).toFixed(4),
      Math.max(8, Math.min(48, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(2, brightRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(shapeRaw))).toFixed(0),
      (((rotationRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(focusModeRaw))).toFixed(0),
      Math.max(0, Math.min(1, focusXRaw)).toFixed(4),
      Math.max(0, Math.min(1, focusYRaw)).toFixed(4),
      Math.max(0, Math.min(1, focusSizeRaw)).toFixed(4),
      Math.max(0, Math.min(1, focusFalloffRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'godrays') {
    const intensityRaw = firstFiniteParam(params, ['godRaysIntensity', 'intensity', 'amount'], 0.7);
    const decayRaw = firstFiniteParam(params, ['godRaysDecay', 'decay'], 0.95);
    const exposureRaw = firstFiniteParam(params, ['godRaysExposure', 'exposure'], 0.4);
    const densityRaw = firstFiniteParam(params, ['godRaysDensity', 'density'], 0.95);
    const thresholdRaw = firstFiniteParam(params, ['godRaysThreshold', 'threshold'], 0.7);
    const centerXRaw = firstFiniteParam(params, ['godRaysCenterX', 'centerX'], 0.5);
    const centerYRaw = firstFiniteParam(params, ['godRaysCenterY', 'centerY'], 0.2);
    const samplesRaw = firstFiniteParam(params, ['godRaysSamples', 'samples'], 64);
    const tintRRaw = firstFiniteParam(params, ['godRaysTintR', 'tintR'], 1);
    const tintGRaw = firstFiniteParam(params, ['godRaysTintG', 'tintG'], 0.95);
    const tintBRaw = firstFiniteParam(params, ['godRaysTintB', 'tintB'], 0.85);
    const mixRaw = firstFiniteParam(params, ['godRaysMix', 'outputMix', 'mix'], 1);
    return [
      'god-rays',
      Math.max(0, Math.min(2, intensityRaw)).toFixed(4),
      Math.max(0.85, Math.min(1, decayRaw)).toFixed(4),
      Math.max(0.1, Math.min(1, exposureRaw)).toFixed(4),
      Math.max(0, Math.min(1, densityRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(8, Math.min(128, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintBRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'displacement') {
    const amountRaw = firstFiniteParam(params, ['dispAmount', 'amount'], 0.4);
    const scaleRaw = firstFiniteParam(params, ['dispScale', 'scale'], 6);
    const speedRaw = firstFiniteParam(params, ['dispSpeed', 'speed'], 1);
    const modeRaw = firstFiniteParam(params, ['dispMode', 'mode'], 0);
    const turbulenceRaw = firstFiniteParam(params, ['dispTurbulence', 'turbulence'], 0.5);
    const chromaticRaw = firstFiniteParam(params, ['dispChromatic', 'chromatic'], 0);
    return [
      'displacement',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(1, Math.min(32, scaleRaw)).toFixed(4),
      Math.max(0, Math.min(3, speedRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, turbulenceRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaticRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'polartransform') {
    const mixRaw = firstFiniteParam(params, ['polarMix', 'outputMix', 'mix', 'amount'], 1);
    const modeRaw = firstFiniteParam(params, ['polarMode', 'mode'], 0);
    const rotationRaw = firstFiniteParam(params, ['polarRotation', 'rotation'], 0);
    const zoomRaw = firstFiniteParam(params, ['polarZoom', 'zoom'], 1);
    const centerXRaw = firstFiniteParam(params, ['polarCenterX', 'centerX'], 0.5);
    const centerYRaw = firstFiniteParam(params, ['polarCenterY', 'centerY'], 0.5);
    return [
      'polar-transform',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      (((rotationRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0.25, Math.min(4, zoomRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'blur') {
    const radiusRaw =
      (typeof params.blurRadius === 'number' && Number.isFinite(params.blurRadius) ? params.blurRadius : null)
      ?? (typeof params.radius === 'number' && Number.isFinite(params.radius) ? params.radius : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 5;
    const modeRaw =
      (typeof params.blurMode === 'number' && Number.isFinite(params.blurMode) ? params.blurMode : null)
      ?? (typeof params.mode === 'number' && Number.isFinite(params.mode) ? params.mode : null)
      ?? 1;
    const angleRaw =
      (typeof params.blurAngle === 'number' && Number.isFinite(params.blurAngle) ? params.blurAngle : null)
      ?? (typeof params.angle === 'number' && Number.isFinite(params.angle) ? params.angle : null)
      ?? 0;
    const qualityRaw =
      (typeof params.blurQuality === 'number' && Number.isFinite(params.blurQuality) ? params.blurQuality : null)
      ?? (typeof params.quality === 'number' && Number.isFinite(params.quality) ? params.quality : null)
      ?? 1;
    const edgeRaw =
      (typeof params.blurEdgeProtect === 'number' && Number.isFinite(params.blurEdgeProtect) ? params.blurEdgeProtect : null)
      ?? (typeof params.edgeProtect === 'number' && Number.isFinite(params.edgeProtect) ? params.edgeProtect : null)
      ?? 0.3;
    const mixRaw =
      (typeof params.blurMix === 'number' && Number.isFinite(params.blurMix) ? params.blurMix : null)
      ?? (typeof params.mix === 'number' && Number.isFinite(params.mix) ? params.mix : null)
      ?? 1;
    return [
      'blur',
      Math.max(0, Math.min(48, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(2, Math.round(qualityRaw))).toFixed(0),
      Math.max(0, Math.min(1, edgeRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'chromaticaberration') {
    const amountRaw =
      (typeof params.caAmount === 'number' && Number.isFinite(params.caAmount) ? params.caAmount : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 0.4;
    const modeRaw =
      (typeof params.caMode === 'number' && Number.isFinite(params.caMode) ? params.caMode : null)
      ?? (typeof params.mode === 'number' && Number.isFinite(params.mode) ? params.mode : null)
      ?? 1;
    const angleRaw =
      (typeof params.caAngle === 'number' && Number.isFinite(params.caAngle) ? params.caAngle : null)
      ?? (typeof params.angle === 'number' && Number.isFinite(params.angle) ? params.angle : null)
      ?? 0;
    const centerXRaw =
      (typeof params.caCenterX === 'number' && Number.isFinite(params.caCenterX) ? params.caCenterX : null)
      ?? (typeof params.centerX === 'number' && Number.isFinite(params.centerX) ? params.centerX : null)
      ?? 0.5;
    const centerYRaw =
      (typeof params.caCenterY === 'number' && Number.isFinite(params.caCenterY) ? params.caCenterY : null)
      ?? (typeof params.centerY === 'number' && Number.isFinite(params.centerY) ? params.centerY : null)
      ?? 0.5;
    const falloffRaw =
      (typeof params.caEdgeFalloff === 'number' && Number.isFinite(params.caEdgeFalloff) ? params.caEdgeFalloff : null)
      ?? (typeof params.edgeFalloff === 'number' && Number.isFinite(params.edgeFalloff) ? params.edgeFalloff : null)
      ?? 0.5;
    const mixRaw =
      (typeof params.caMix === 'number' && Number.isFinite(params.caMix) ? params.caMix : null)
      ?? (typeof params.mix === 'number' && Number.isFinite(params.mix) ? params.mix : null)
      ?? 1;
    return [
      'chromatic-aberration',
      Math.max(0, Math.min(3, amountRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(0, Math.min(1, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'sharpen') {
    const amountRaw =
      firstFiniteParam(params, ['sharpenAmount', 'amount'], 0.5);
    const modeRaw =
      firstFiniteParam(params, ['sharpenMode', 'mode'], 0);
    const radiusRaw =
      firstFiniteParam(params, ['sharpenRadius', 'radius'], 2);
    const edgeRaw =
      firstFiniteParam(params, ['sharpenEdgeProtect', 'edgeProtect'], 0.2);
    const clarityRaw =
      firstFiniteParam(params, ['sharpenClarity', 'clarity', 'intensity'], 0);
    return [
      'sharpen',
      Math.max(0, Math.min(3, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(modeRaw))).toFixed(0),
      Math.max(1, Math.min(8, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, edgeRaw)).toFixed(4),
      Math.max(0, Math.min(1, clarityRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'directionalblur') {
    const amountRaw =
      firstFiniteParam(params, ['dirBlurAmount', 'directionalBlurAmount', 'amount'], 0.25);
    const specificAngle =
      finiteParam(params.dirBlurAngle) ?? finiteParam(params.directionalBlurAngle);
    const genericAngle = finiteParam(params.angle);
    const angleRaw = specificAngle
      ?? (genericAngle !== null && Math.abs(genericAngle) <= Math.PI * 2
        ? genericAngle * 180 / Math.PI
        : genericAngle)
      ?? 0;
    const samplesRaw =
      firstFiniteParam(params, ['dirBlurSamples', 'directionalBlurSamples', 'samples'], 16);
    const falloffRaw =
      firstFiniteParam(params, ['dirBlurFalloff', 'directionalBlurFalloff', 'falloff', 'amount2'], 0.3);
    const centerBiasRaw =
      firstFiniteParam(params, ['dirBlurCenterBias', 'directionalBlurCenterBias', 'centerBias'], 0);
    const mixRaw =
      firstFiniteParam(params, ['dirBlurMix', 'directionalBlurMix', 'mix'], 1);
    return [
      'directional-blur',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(4, Math.min(32, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(1, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerBiasRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'zoomblur') {
    const amountRaw =
      firstFiniteParam(params, ['zoomBlurAmount', 'amount'], 0.25);
    const centerXRaw =
      firstFiniteParam(params, ['zoomBlurCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['zoomBlurCenterY', 'centerY'], 0.5);
    const samplesRaw =
      firstFiniteParam(params, ['zoomBlurSamples', 'samples'], 16);
    const falloffRaw =
      firstFiniteParam(params, ['zoomBlurFalloff', 'falloff', 'amount2'], 0.3);
    const chromaticRaw =
      firstFiniteParam(params, ['zoomBlurChromatic', 'chromatic'], 0);
    const mixRaw =
      firstFiniteParam(params, ['zoomBlurMix', 'mix'], 1);
    return [
      'zoom-blur',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(4, Math.min(32, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(1, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaticRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'radialblur') {
    const amountRaw =
      firstFiniteParam(params, ['radialBlurAmount', 'amount'], 0.25);
    const centerXRaw =
      firstFiniteParam(params, ['radialBlurCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['radialBlurCenterY', 'centerY'], 0.5);
    const samplesRaw =
      firstFiniteParam(params, ['radialBlurSamples', 'samples'], 16);
    const falloffRaw =
      firstFiniteParam(params, ['radialBlurFalloff', 'falloff', 'amount2'], 0.3);
    const radiusInnerRaw =
      firstFiniteParam(params, ['radialBlurRadiusInner', 'radiusInner'], 0);
    const radiusOuterRaw =
      firstFiniteParam(params, ['radialBlurRadiusOuter', 'radiusOuter'], 0.7);
    const mixRaw =
      firstFiniteParam(params, ['radialBlurMix', 'mix'], 1);
    return [
      'radial-blur',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(4, Math.min(32, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(1, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, radiusInnerRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, radiusOuterRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'kaleidoscope') {
    const segmentsRaw =
      firstFiniteParam(params, ['kaleidoscopeSegments', 'segments'], 6);
    const angleRaw =
      firstFiniteParam(params, ['kaleidoscopeAngle', 'kaleidoscopeRotation', 'angle', 'rotation'], 0);
    const centerXRaw =
      firstFiniteParam(params, ['kaleidoscopeCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['kaleidoscopeCenterY', 'centerY'], 0.5);
    const zoomRaw =
      firstFiniteParam(params, ['kaleidoscopeZoom', 'zoom'], 1);
    const modeRaw =
      firstFiniteParam(params, ['kaleidoscopeMode', 'mode'], 0);
    const spiralRaw =
      firstFiniteParam(params, ['kaleidoscopeSpiral', 'spiral'], 0);
    const speedRaw =
      firstFiniteParam(params, ['kaleidoscopeAnimSpeed', 'animSpeed', 'speed'], 0);
    const mixRaw =
      firstFiniteParam(params, ['kaleidoscopeMix', 'mix', 'amount'], 1);
    return [
      'kaleidoscope',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(2, Math.min(32, Math.round(segmentsRaw))).toFixed(0),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(0.25, Math.min(4, zoomRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(2, spiralRaw)).toFixed(4),
      Math.max(0, Math.min(2, speedRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'mirror') {
    const horizontal = firstFiniteParam(params, ['mirrorHorizontal'], Number.NaN);
    const vertical = firstFiniteParam(params, ['mirrorVertical'], Number.NaN);
    let modeRaw =
      firstFiniteParam(params, ['mirrorMode', 'mirrorAxis', 'mode'], 0);
    if (Number.isFinite(horizontal) || Number.isFinite(vertical)) {
      const h = Number.isFinite(horizontal) ? horizontal : 0;
      const v = Number.isFinite(vertical) ? vertical : 0;
      modeRaw = h > 0.5 && v > 0.5 ? 2 : v > 0.5 ? 1 : 0;
    }
    const positionRaw =
      firstFiniteParam(params, ['mirrorPosition', 'position'], 0.5);
    const offsetRaw =
      firstFiniteParam(params, ['mirrorOffset', 'offset'], 0.5);
    const flipRaw =
      firstFiniteParam(params, ['mirrorFlipSide', 'flipSide'], 0);
    const mixRaw =
      firstFiniteParam(params, ['mirrorMix', 'mix', 'amount'], 1);
    return [
      'mirror',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, positionRaw)).toFixed(4),
      Math.max(0, Math.min(1, offsetRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(flipRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'wave') {
    const amplitudeRaw =
      firstFiniteParam(params, ['waveAmplitude', 'amplitude', 'amount'], 10);
    const modeRaw =
      firstFiniteParam(params, ['waveType', 'mode'], 0);
    const waveformRaw =
      firstFiniteParam(params, ['waveWaveform', 'waveform'], 0);
    const frequencyRaw =
      firstFiniteParam(params, ['waveFrequency', 'frequency'], 5);
    const speedRaw =
      firstFiniteParam(params, ['waveSpeed', 'speed'], 1);
    const phaseRaw =
      firstFiniteParam(params, ['wavePhase', 'phase'], 0);
    const secondaryRaw =
      firstFiniteParam(params, ['waveSecondary', 'secondary', 'harmonic'], 0);
    const chromaRaw =
      firstFiniteParam(params, ['waveChromaSplit', 'chromaSplit', 'chromatic'], 0);
    return [
      'wave',
      Math.max(0, Math.min(50, amplitudeRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(3, Math.round(waveformRaw))).toFixed(0),
      Math.max(0.5, Math.min(30, frequencyRaw)).toFixed(4),
      Math.max(0, Math.min(3, speedRaw)).toFixed(4),
      (((phaseRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(1, secondaryRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'fisheye') {
    const strengthRaw =
      firstFiniteParam(params, ['fisheyeStrength', 'strength', 'amount'], 0.5);
    const radiusRaw =
      firstFiniteParam(params, ['fisheyeRadius', 'radius'], 1);
    const centerXRaw =
      firstFiniteParam(params, ['fisheyeCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['fisheyeCenterY', 'centerY'], 0.5);
    const zoomRaw =
      firstFiniteParam(params, ['fisheyeZoom', 'zoom'], 1);
    const modeRaw =
      firstFiniteParam(params, ['fisheyeMode', 'mode'], 0);
    const chromaRaw =
      firstFiniteParam(params, ['fisheyeChromaEdge', 'chromaEdge', 'chromatic'], 0);
    return [
      'fisheye',
      Math.max(-1, Math.min(1, strengthRaw)).toFixed(4),
      Math.max(0.1, Math.min(1, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(0.5, Math.min(2, zoomRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, chromaRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'lensdistortion' || type === 'lens-distortion') {
    const amountRaw =
      firstFiniteParam(params, ['lensDistAmount', 'amount'], 0.4);
    const modeRaw =
      firstFiniteParam(params, ['lensDistMode', 'mode'], 0);
    const centerXRaw =
      firstFiniteParam(params, ['lensDistCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['lensDistCenterY', 'centerY'], 0.5);
    const cubicRaw =
      firstFiniteParam(params, ['lensDistCubic', 'cubic'], 0);
    const anamorphicRaw =
      firstFiniteParam(params, ['lensDistAnamorphicX', 'anamorphicX'], 1.3);
    const edgeFadeRaw =
      firstFiniteParam(params, ['lensDistEdgeFade', 'edgeFade'], 1);
    const chromaRaw =
      firstFiniteParam(params, ['lensDistChromaFringe', 'chromaFringe', 'chromatic'], 0);
    return [
      'lens-distortion',
      Math.max(-1, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(-0.5, Math.min(0.5, cubicRaw)).toFixed(4),
      Math.max(0.5, Math.min(2, anamorphicRaw)).toFixed(4),
      Math.max(0, Math.min(1, edgeFadeRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'twirl') {
    const angleRaw =
      firstFiniteParam(params, ['twirlAngle', 'angle', 'amount'], 1.5);
    const radiusRaw =
      firstFiniteParam(params, ['twirlRadius', 'radius'], 0.5);
    const centerXRaw =
      firstFiniteParam(params, ['twirlCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['twirlCenterY', 'centerY'], 0.5);
    const falloffRaw =
      firstFiniteParam(params, ['twirlFalloff', 'falloff'], 1.5);
    const speedRaw =
      firstFiniteParam(params, ['twirlAnimSpeed', 'animSpeed', 'speed'], 0);
    const mixRaw =
      firstFiniteParam(params, ['twirlMix', 'mix', 'outputMix'], 1);
    return [
      'twirl',
      Math.max(-6.28319, Math.min(6.28319, angleRaw)).toFixed(4),
      Math.max(0.05, Math.min(1, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(0.5, Math.min(4, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(2, speedRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'pinchbulge' || type === 'pinch-bulge') {
    const amountRaw =
      firstFiniteParam(params, ['pinchAmount', 'amount'], 0.4);
    const radiusRaw =
      firstFiniteParam(params, ['pinchRadius', 'radius'], 0.5);
    const centerXRaw =
      firstFiniteParam(params, ['pinchCenterX', 'centerX'], 0.5);
    const centerYRaw =
      firstFiniteParam(params, ['pinchCenterY', 'centerY'], 0.5);
    const falloffRaw =
      firstFiniteParam(params, ['pinchFalloff', 'falloff'], 1.5);
    const chromaRaw =
      firstFiniteParam(params, ['pinchChromatic', 'chromatic', 'chromaSplit'], 0);
    const mixRaw =
      firstFiniteParam(params, ['pinchMix', 'mix', 'outputMix'], 1);
    return [
      'pinch-bulge',
      Math.max(-1, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0.1, Math.min(1, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerXRaw)).toFixed(4),
      Math.max(0, Math.min(1, centerYRaw)).toFixed(4),
      Math.max(0.5, Math.min(4, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'glitch') {
    const intensityRaw =
      (typeof params.glitchIntensity === 'number' && Number.isFinite(params.glitchIntensity) ? params.glitchIntensity : null)
      ?? (typeof params.intensity === 'number' && Number.isFinite(params.intensity) ? params.intensity : null)
      ?? 0.5;
    const speedRaw =
      (typeof params.glitchSpeed === 'number' && Number.isFinite(params.glitchSpeed) ? params.glitchSpeed : null)
      ?? (typeof params.speed === 'number' && Number.isFinite(params.speed) ? params.speed : null)
      ?? 1;
    const blockRaw =
      (typeof params.glitchBlockSize === 'number' && Number.isFinite(params.glitchBlockSize) ? params.glitchBlockSize : null)
      ?? (typeof params.blockSize === 'number' && Number.isFinite(params.blockSize) ? params.blockSize : null)
      ?? 0.3;
    const splitRaw =
      (typeof params.glitchRGBSplit === 'number' && Number.isFinite(params.glitchRGBSplit) ? params.glitchRGBSplit : null)
      ?? (typeof params.rgbSplit === 'number' && Number.isFinite(params.rgbSplit) ? params.rgbSplit : null)
      ?? 0.5;
    const jitterRaw =
      (typeof params.glitchJitter === 'number' && Number.isFinite(params.glitchJitter) ? params.glitchJitter : null)
      ?? (typeof params.jitter === 'number' && Number.isFinite(params.jitter) ? params.jitter : null)
      ?? 0.3;
    const verticalRaw =
      (typeof params.glitchVerticalSlice === 'number' && Number.isFinite(params.glitchVerticalSlice) ? params.glitchVerticalSlice : null)
      ?? (typeof params.verticalSlice === 'number' && Number.isFinite(params.verticalSlice) ? params.verticalSlice : null)
      ?? 0;
    const holdRaw =
      (typeof params.glitchBlockHold === 'number' && Number.isFinite(params.glitchBlockHold) ? params.glitchBlockHold : null)
      ?? (typeof params.blockHold === 'number' && Number.isFinite(params.blockHold) ? params.blockHold : null)
      ?? 0.3;
    const tearRaw =
      (typeof params.glitchTearChance === 'number' && Number.isFinite(params.glitchTearChance) ? params.glitchTearChance : null)
      ?? (typeof params.tearChance === 'number' && Number.isFinite(params.tearChance) ? params.tearChance : null)
      ?? 0;
    const triggerRaw =
      (typeof params.glitchTriggerMode === 'number' && Number.isFinite(params.glitchTriggerMode) ? params.glitchTriggerMode : null)
      ?? (typeof params.triggerMode === 'number' && Number.isFinite(params.triggerMode) ? params.triggerMode : null)
      ?? 0;
    return [
      'glitch',
      Math.max(0, Math.min(1, intensityRaw)).toFixed(4),
      Math.max(0, Math.min(4, speedRaw)).toFixed(4),
      Math.max(0, Math.min(1, blockRaw)).toFixed(4),
      Math.max(0, Math.min(1, splitRaw)).toFixed(4),
      Math.max(0, Math.min(1, jitterRaw)).toFixed(4),
      Math.max(0, Math.min(1, verticalRaw)).toFixed(4),
      Math.max(0, Math.min(1, holdRaw)).toFixed(4),
      Math.max(0, Math.min(1, tearRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(triggerRaw))).toFixed(0),
      Math.max(0, Math.min(1, firstFiniteParam(params, ['glitchFreezeBurst', 'freezeBurst'], 0))).toFixed(4),
      // Per-instance seed (0 = the pattern instances had before seeds).
      nativeEffectSeed(params.glitchSeed).toFixed(0),
    ].join(':');
  }
  if (type === 'pixelate') {
    const sizeRaw =
      (typeof params.pixelateSize === 'number' && Number.isFinite(params.pixelateSize) ? params.pixelateSize : null)
      ?? (typeof params.size === 'number' && Number.isFinite(params.size) ? params.size : null)
      ?? (typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null)
      ?? 8;
    const modeRaw =
      (typeof params.pixelateMode === 'number' && Number.isFinite(params.pixelateMode) ? params.pixelateMode : null)
      ?? (typeof params.mode === 'number' && Number.isFinite(params.mode) ? params.mode : null)
      ?? 0;
    const gridRaw =
      (typeof params.pixelateGrid === 'number' && Number.isFinite(params.pixelateGrid) ? params.pixelateGrid : null)
      ?? (typeof params.gridLines === 'number' && Number.isFinite(params.gridLines) ? params.gridLines : null)
      ?? 0;
    const animSpeedRaw =
      (typeof params.pixelateAnimSpeed === 'number' && Number.isFinite(params.pixelateAnimSpeed) ? params.pixelateAnimSpeed : null)
      ?? (typeof params.animSpeed === 'number' && Number.isFinite(params.animSpeed) ? params.animSpeed : null)
      ?? 0;
    const animAmountRaw =
      (typeof params.pixelateAnimAmount === 'number' && Number.isFinite(params.pixelateAnimAmount) ? params.pixelateAnimAmount : null)
      ?? (typeof params.animAmount === 'number' && Number.isFinite(params.animAmount) ? params.animAmount : null)
      ?? 0;
    const size = Math.max(1, Math.min(128, sizeRaw));
    const mode = Math.max(0, Math.min(3, Math.round(modeRaw)));
    const grid = Math.max(0, Math.min(1, gridRaw));
    const animSpeed = Math.max(0, Math.min(4, animSpeedRaw));
    const animAmount = Math.max(0, Math.min(1, animAmountRaw));
    return `pixelate:${size.toFixed(4)}:${mode}:${grid.toFixed(4)}:${animSpeed.toFixed(4)}:${animAmount.toFixed(4)}`;
  }
  if (type === 'vignette') {
    const sizeRaw =
      (typeof params.vignetteSize === 'number' && Number.isFinite(params.vignetteSize) ? params.vignetteSize : null)
      ?? (typeof params.size === 'number' && Number.isFinite(params.size) ? params.size : null)
      ?? 0.8;
    const softnessRaw =
      (typeof params.vignetteSoftness === 'number' && Number.isFinite(params.vignetteSoftness) ? params.vignetteSoftness : null)
      ?? (typeof params.softness === 'number' && Number.isFinite(params.softness) ? params.softness : null)
      ?? 0.4;
    const roundnessRaw =
      (typeof params.vignetteRoundness === 'number' && Number.isFinite(params.vignetteRoundness) ? params.vignetteRoundness : null)
      ?? (typeof params.roundness === 'number' && Number.isFinite(params.roundness) ? params.roundness : null)
      ?? 0.5;
    const shapeRaw =
      (typeof params.vignetteShape === 'number' && Number.isFinite(params.vignetteShape) ? params.vignetteShape : null)
      ?? (typeof params.shape === 'number' && Number.isFinite(params.shape) ? params.shape : null)
      ?? 0;
    const aspectRaw =
      (typeof params.vignetteAspect === 'number' && Number.isFinite(params.vignetteAspect) ? params.vignetteAspect : null)
      ?? (typeof params.aspect === 'number' && Number.isFinite(params.aspect) ? params.aspect : null)
      ?? 1;
    const centerXRaw =
      (typeof params.vignetteCenterX === 'number' && Number.isFinite(params.vignetteCenterX) ? params.vignetteCenterX : null)
      ?? (typeof params.centerX === 'number' && Number.isFinite(params.centerX) ? params.centerX : null)
      ?? 0.5;
    const centerYRaw =
      (typeof params.vignetteCenterY === 'number' && Number.isFinite(params.vignetteCenterY) ? params.vignetteCenterY : null)
      ?? (typeof params.centerY === 'number' && Number.isFinite(params.centerY) ? params.centerY : null)
      ?? 0.5;
    const tintRaw =
      (typeof params.vignetteTintAmount === 'number' && Number.isFinite(params.vignetteTintAmount) ? params.vignetteTintAmount : null)
      ?? (typeof params.tintAmount === 'number' && Number.isFinite(params.tintAmount) ? params.tintAmount : null)
      ?? 0;
    const breathingRaw =
      (typeof params.vignetteBreathing === 'number' && Number.isFinite(params.vignetteBreathing) ? params.vignetteBreathing : null)
      ?? (typeof params.breathing === 'number' && Number.isFinite(params.breathing) ? params.breathing : null)
      ?? 0;
    const size = Math.max(0, Math.min(2, sizeRaw));
    const softness = Math.max(0, Math.min(2, softnessRaw));
    const roundness = Math.max(0, Math.min(1, roundnessRaw));
    const shape = Math.max(0, Math.min(3, Math.round(shapeRaw)));
    const aspect = Math.max(0.1, Math.min(4, aspectRaw));
    const centerX = Math.max(-2, Math.min(3, centerXRaw));
    const centerY = Math.max(-2, Math.min(3, centerYRaw));
    const tintAmount = Math.max(0, Math.min(1, tintRaw));
    const breathing = Math.max(0, Math.min(1, breathingRaw));
    const tintR = clampNumber(firstFiniteParam(params, ['vignetteColorR'], 0), 0, 1);
    const tintG = clampNumber(firstFiniteParam(params, ['vignetteColorG'], 0), 0, 1);
    const tintB = clampNumber(firstFiniteParam(params, ['vignetteColorB'], 0), 0, 1);
    const breathSpeed = clampNumber(firstFiniteParam(params, ['vignetteBreathSpeed'], 0.5), 0, 2);
    return [
      'vignette',
      size.toFixed(4),
      softness.toFixed(4),
      roundness.toFixed(4),
      shape.toFixed(0),
      aspect.toFixed(4),
      centerX.toFixed(4),
      centerY.toFixed(4),
      tintAmount.toFixed(4),
      breathing.toFixed(4),
      tintR.toFixed(4),
      tintG.toFixed(4),
      tintB.toFixed(4),
      breathSpeed.toFixed(4),
    ].join(':');
  }
  if (type === 'chromakey') {
    const toleranceRaw =
      firstFiniteParam(params, ['chromaKeyTolerance', 'threshold', 'tolerance', 'amount'], 0.25);
    const keyRRaw =
      firstFiniteParam(params, ['chromaKeyR', 'keyR', 'red'], 0);
    const keyGRaw =
      firstFiniteParam(params, ['chromaKeyG', 'keyG', 'green'], 1);
    const keyBRaw =
      firstFiniteParam(params, ['chromaKeyB', 'keyB', 'blue'], 0);
    const softnessRaw =
      firstFiniteParam(params, ['chromaKeySoftness', 'softness', 'amount2'], 0.15);
    const spillRaw =
      firstFiniteParam(params, ['chromaKeySpill', 'spill'], 0.6);
    const matteRaw =
      firstFiniteParam(params, ['chromaKeyMatte', 'matte'], 0);
    const modeRaw =
      firstFiniteParam(params, ['chromaKeyMode', 'mode'], 1);
    return [
      'chroma-key',
      Math.max(0, Math.min(1, toleranceRaw)).toFixed(4),
      Math.max(0, Math.min(1, keyRRaw)).toFixed(4),
      Math.max(0, Math.min(1, keyGRaw)).toFixed(4),
      Math.max(0, Math.min(1, keyBRaw)).toFixed(4),
      Math.max(0, Math.min(1, softnessRaw)).toFixed(4),
      Math.max(0, Math.min(1, spillRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(matteRaw))).toFixed(0),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'lumakey') {
    const lowRaw =
      firstFiniteParam(params, ['lumaKeyLowCut', 'threshold', 'lowCut', 'amount'], 0.4);
    const highRaw =
      firstFiniteParam(params, ['lumaKeyHighCut', 'highCut'], 0.6);
    const invertRaw =
      firstFiniteParam(params, ['lumaKeyInvert', 'invert'], 0);
    const gammaRaw =
      firstFiniteParam(params, ['lumaKeyGamma', 'gamma'], 1);
    const matteRaw =
      firstFiniteParam(params, ['lumaKeyMatte', 'matte'], 0);
    const premultiplyRaw =
      firstFiniteParam(params, ['lumaKeyPremultiply', 'premultiply'], 0);
    return [
      'luma-key',
      Math.max(0, Math.min(1, lowRaw)).toFixed(4),
      Math.max(0, Math.min(1, highRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(invertRaw))).toFixed(0),
      Math.max(0.2, Math.min(3, gammaRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(matteRaw))).toFixed(0),
      Math.max(0, Math.min(1, Math.round(premultiplyRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'differencekey') {
    const toleranceRaw =
      firstFiniteParam(params, ['diffKeyTolerance', 'threshold', 'tolerance', 'amount'], 0.3);
    const refRRaw =
      firstFiniteParam(params, ['diffKeyR', 'refR', 'red'], 0);
    const refGRaw =
      firstFiniteParam(params, ['diffKeyG', 'refG', 'green'], 0);
    const refBRaw =
      firstFiniteParam(params, ['diffKeyB', 'refB', 'blue'], 0);
    const softnessRaw =
      firstFiniteParam(params, ['diffKeySoftness', 'softness', 'amount2'], 0.15);
    const invertRaw =
      firstFiniteParam(params, ['diffKeyInvert', 'invert'], 0);
    const matteRaw =
      firstFiniteParam(params, ['diffKeyMatte', 'matte'], 0);
    const modeRaw =
      firstFiniteParam(params, ['diffKeyMode', 'mode'], 0);
    return [
      'difference-key',
      Math.max(0, Math.min(1, toleranceRaw)).toFixed(4),
      Math.max(0, Math.min(1, refRRaw)).toFixed(4),
      Math.max(0, Math.min(1, refGRaw)).toFixed(4),
      Math.max(0, Math.min(1, refBRaw)).toFixed(4),
      Math.max(0, Math.min(1, softnessRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(invertRaw))).toFixed(0),
      Math.max(0, Math.min(1, Math.round(matteRaw))).toFixed(0),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'erode' || type === 'dilate') {
    const prefix = type === 'erode' ? 'erode' : 'dilate';
    const radiusRaw =
      firstFiniteParam(params, [`${prefix}Radius`, 'radius', 'amount'], 2);
    const shapeRaw =
      firstFiniteParam(params, [`${prefix}Shape`, 'shape'], 1);
    const channelRaw =
      firstFiniteParam(params, [`${prefix}Channel`, 'channel'], 0);
    const mixRaw =
      firstFiniteParam(params, [`${prefix}Mix`, 'mix', 'outputMix', 'amount2'], 1);
    return [
      type,
      Math.max(1, Math.min(8, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(shapeRaw))).toFixed(0),
      Math.max(0, Math.min(4, Math.round(channelRaw))).toFixed(0),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'edgedetect' || type === 'edge-detect') {
    const thresholdRaw =
      firstFiniteParam(params, ['edgeThreshold', 'threshold', 'amount'], 0.1);
    const thicknessRaw =
      firstFiniteParam(params, ['edgeThickness', 'thickness', 'radius'], 1);
    const modeRaw =
      firstFiniteParam(params, ['edgeMode', 'mode'], 0);
    const invertRaw =
      firstFiniteParam(params, ['edgeInvert', 'invert'], 0);
    const edgeOnlyRaw =
      firstFiniteParam(params, ['edgeOnlyAlpha', 'edgeOnly', 'matte'], 0);
    const tintRRaw =
      firstFiniteParam(params, ['edgeTintR', 'edgeR', 'tintR', 'red'], 1);
    const tintGRaw =
      firstFiniteParam(params, ['edgeTintG', 'edgeG', 'tintG', 'green'], 1);
    const tintBRaw =
      firstFiniteParam(params, ['edgeTintB', 'edgeB', 'tintB', 'blue'], 1);
    const tintEdgesRaw =
      firstFiniteParam(params, ['edgeTintEdges', 'tintEdges'], 0);
    const glowRaw =
      firstFiniteParam(params, ['edgeGlow', 'glow'], 0);
    const flags =
      (Math.max(0, Math.min(1, Math.round(invertRaw))) > 0 ? 1 : 0) +
      (Math.max(0, Math.min(1, Math.round(edgeOnlyRaw))) > 0 ? 2 : 0);
    return [
      'edge-detect',
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0.25, Math.min(12, thicknessRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      flags.toFixed(0),
      Math.max(0, Math.min(1.5, tintRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintBRaw)).toFixed(4),
      Math.max(0, Math.min(1, tintEdgesRaw)).toFixed(4),
      Math.max(0, Math.min(2, glowRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'filmgrain' || type === 'film-grain') {
    const amountRaw =
      firstFiniteParam(params, ['grainAmount', 'amount'], 0.3);
    const sizeRaw =
      firstFiniteParam(params, ['grainSize', 'size'], 1);
    const shadowRaw =
      firstFiniteParam(params, ['grainShadow', 'shadow'], 0.7);
    const midRaw =
      firstFiniteParam(params, ['grainMid', 'mid'], 1);
    const highRaw =
      firstFiniteParam(params, ['grainHigh', 'high'], 0.5);
    const monoRaw =
      firstFiniteParam(params, ['grainMono', 'mono'], 0);
    const stockRaw =
      firstFiniteParam(params, ['grainStock', 'stock'], 1);
    const jitterRaw =
      firstFiniteParam(params, ['grainColorJitter', 'colorJitter'], 0);
    const speedRaw =
      firstFiniteParam(params, ['grainAnimSpeed', 'animSpeed', 'speed'], 1);
    return [
      'film-grain',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0.25, Math.min(8, sizeRaw)).toFixed(4),
      Math.max(0, Math.min(2, shadowRaw)).toFixed(4),
      Math.max(0, Math.min(2, midRaw)).toFixed(4),
      Math.max(0, Math.min(2, highRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(monoRaw))).toFixed(0),
      Math.max(0, Math.min(3, Math.round(stockRaw))).toFixed(0),
      Math.max(0, Math.min(1, jitterRaw)).toFixed(4),
      Math.max(0, Math.min(4, speedRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'filmictonemap' || type === 'filmic-tonemap') {
    const mixRaw =
      firstFiniteParam(params, ['tonemapMix', 'mix', 'amount'], 1);
    const curveRaw =
      firstFiniteParam(params, ['tonemapCurve', 'curve'], 0);
    const exposureRaw =
      firstFiniteParam(params, ['tonemapExposure', 'exposure'], 1);
    const contrastRaw =
      firstFiniteParam(params, ['tonemapContrast', 'contrast'], 0);
    return [
      'filmic-tonemap',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(5, Math.round(curveRaw))).toFixed(0),
      Math.max(0.25, Math.min(4, exposureRaw)).toFixed(4),
      Math.max(0, Math.min(1, contrastRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'bloom') {
    const amountRaw =
      firstFiniteParam(params, ['amount', 'bloomAmount', 'mix'], 0.6);
    const intensityRaw =
      firstFiniteParam(params, ['bloomIntensity', 'intensity'], 1);
    const thresholdRaw =
      firstFiniteParam(params, ['threshold', 'bloomThreshold'], 0.6);
    const kneeRaw =
      firstFiniteParam(params, ['bloomKnee', 'knee', 'softness'], 0.4);
    const radiusRaw =
      firstFiniteParam(params, ['bloomRadius', 'radius'], 0.5);
    const anamorphicRaw =
      firstFiniteParam(params, ['bloomAnamorphic', 'anamorphic'], 0);
    const redRaw =
      firstFiniteParam(params, ['red', 'bloomTintR', 'tintR'], 1);
    const greenRaw =
      firstFiniteParam(params, ['green', 'bloomTintG', 'tintG'], 1);
    const blueRaw =
      firstFiniteParam(params, ['blue', 'bloomTintB', 'tintB'], 1);
    return [
      'bloom',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(2, intensityRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, kneeRaw)).toFixed(4),
      Math.max(0, Math.min(1, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, anamorphicRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, redRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, greenRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, blueRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'edgefeather' || type === 'edge-feather') {
    const mixRaw = firstFiniteParam(params, ['edgeFeatherMix', 'mix', 'amount'], 1);
    const topRaw = firstFiniteParam(params, ['featherTop', 'edgeFeatherTop'], 0);
    const bottomRaw = firstFiniteParam(params, ['featherBottom', 'edgeFeatherBottom'], 0);
    const leftRaw = firstFiniteParam(params, ['featherLeft', 'edgeFeatherLeft'], 0);
    const rightRaw = firstFiniteParam(params, ['featherRight', 'edgeFeatherRight'], 0);
    const softnessRaw = firstFiniteParam(params, ['featherSoftness', 'edgeFeatherSoftness', 'softness'], 0.5);
    const gammaRaw = firstFiniteParam(params, ['featherGamma', 'edgeFeatherGamma', 'gamma'], 1);
    const matteRaw = firstFiniteParam(params, ['featherMattePreview', 'edgeFeatherMattePreview', 'matte'], 0);
    return [
      'edge-feather',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(1, topRaw)).toFixed(4),
      Math.max(0, Math.min(1, bottomRaw)).toFixed(4),
      Math.max(0, Math.min(1, leftRaw)).toFixed(4),
      Math.max(0, Math.min(1, rightRaw)).toFixed(4),
      Math.max(0, Math.min(2, softnessRaw)).toFixed(4),
      Math.max(0.1, Math.min(4, gammaRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(matteRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'dither') {
    const intensityRaw = firstFiniteParam(params, ['ditherIntensity', 'intensity', 'amount'], 1);
    const typeRaw = firstFiniteParam(params, ['ditherType', 'mode'], 0);
    const scaleRaw = firstFiniteParam(params, ['ditherScale', 'scale'], 1);
    const depthRaw = firstFiniteParam(params, ['ditherColorDepth', 'colorDepth'], 2);
    const paletteRaw = firstFiniteParam(params, ['ditherPalette', 'palette'], 0);
    const pixelLockRaw = firstFiniteParam(params, ['ditherPixelLock', 'pixelLock'], 0);
    return [
      'dither',
      Math.max(0, Math.min(1, intensityRaw)).toFixed(4),
      Math.max(0, Math.min(4, Math.round(typeRaw))).toFixed(0),
      Math.max(0.5, Math.min(64, scaleRaw)).toFixed(4),
      Math.max(1, Math.min(8, depthRaw)).toFixed(4),
      Math.max(0, Math.min(5, Math.round(paletteRaw))).toFixed(0),
      Math.max(0, Math.min(1, Math.round(pixelLockRaw))).toFixed(0),
    ].join(':');
  }
  if (type === 'outline') {
    const outlineColor = Array.isArray(params.outlineColor) ? params.outlineColor : [];
    const thicknessRaw = firstFiniteParam(params, ['outlineThickness', 'thickness', 'amount'], 2);
    const redRaw = firstFiniteParam(params, ['outlineR', 'red'], Number(outlineColor[0] ?? 1));
    const greenRaw = firstFiniteParam(params, ['outlineG', 'green'], Number(outlineColor[1] ?? 1));
    const blueRaw = firstFiniteParam(params, ['outlineB', 'blue'], Number(outlineColor[2] ?? 1));
    const onlyRaw = firstFiniteParam(params, ['outlineOnly', 'only'], 0);
    const glowRaw = firstFiniteParam(params, ['outlineGlow', 'glow'], 0);
    const positionRaw = firstFiniteParam(params, ['outlinePosition', 'position'], 1);
    const crawlRaw = firstFiniteParam(params, ['outlineCrawl', 'crawl', 'speed'], 0);
    const alphaRaw = firstFiniteParam(params, ['outlineAlphaAware', 'alphaAware'], 0);
    const glowFalloffRaw = firstFiniteParam(params, ['outlineGlowFalloff'], 1);
    return [
      'outline',
      Math.max(0, Math.min(12, thicknessRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, redRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, greenRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, blueRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(onlyRaw))).toFixed(0),
      Math.max(0, Math.min(1, glowRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(positionRaw))).toFixed(0),
      Math.max(0, Math.min(1, crawlRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(alphaRaw))).toFixed(0),
      Math.max(0.1, Math.min(4, glowFalloffRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'emboss') {
    const strengthRaw = firstFiniteParam(params, ['embossStrength', 'strength', 'amount'], 1);
    const angleRaw = firstFiniteParam(params, ['embossAngle', 'angle'], 135);
    const heightRaw = firstFiniteParam(params, ['embossHeight', 'height'], 1);
    const highlightRRaw = firstFiniteParam(params, ['embossHighlightR', 'red'], 1);
    const highlightGRaw = firstFiniteParam(params, ['embossHighlightG', 'green'], 1);
    const highlightBRaw = firstFiniteParam(params, ['embossHighlightB', 'blue'], 1);
    const shadowRRaw = firstFiniteParam(params, ['embossShadowR'], 0);
    const shadowGRaw = firstFiniteParam(params, ['embossShadowG'], 0);
    const shadowBRaw = firstFiniteParam(params, ['embossShadowB'], 0);
    const normalModeRaw = firstFiniteParam(params, ['embossNormalMode'], 0);
    const metallicRaw = firstFiniteParam(params, ['embossMetallicness'], 0);
    return [
      'emboss',
      Math.max(0, Math.min(2, strengthRaw)).toFixed(4),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(4, heightRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, highlightRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, highlightGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, highlightBRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, shadowRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, shadowGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, shadowBRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(normalModeRaw))).toFixed(0),
      Math.max(0, Math.min(1, metallicRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'crt') {
    const scanlinesRaw = firstFiniteParam(params, ['crtScanlines', 'scanlines', 'intensity', 'amount'], 0.5);
    const countRaw = firstFiniteParam(params, ['crtScanCount', 'scanCount', 'count'], 480);
    const maskRaw = firstFiniteParam(params, ['crtMask', 'mask'], 0.5);
    const maskTypeRaw = firstFiniteParam(params, ['crtMaskType', 'maskType', 'mode'], 0);
    const curvatureRaw = firstFiniteParam(params, ['crtCurvature', 'curvature'], 0.3);
    const vignetteRaw = firstFiniteParam(params, ['crtVignette', 'vignette'], 0.4);
    const glowRaw = firstFiniteParam(params, ['crtGlow', 'glow'], 0.5);
    const rollingRaw = firstFiniteParam(params, ['crtRollingBar', 'rollingBar'], 0);
    const chromaticRaw = firstFiniteParam(params, ['crtChromatic', 'chromatic'], 0.3);
    return [
      'crt',
      Math.max(0, Math.min(1, scanlinesRaw)).toFixed(4),
      Math.max(32, Math.min(1200, countRaw)).toFixed(4),
      Math.max(0, Math.min(1, maskRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(maskTypeRaw))).toFixed(0),
      Math.max(0, Math.min(1, curvatureRaw)).toFixed(4),
      Math.max(0, Math.min(1, vignetteRaw)).toFixed(4),
      Math.max(0, Math.min(1, glowRaw)).toFixed(4),
      Math.max(0, Math.min(1, rollingRaw)).toFixed(4),
      Math.max(0, Math.min(1, chromaticRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'thermal') {
    const intensityRaw = firstFiniteParam(params, ['thermalIntensity', 'intensity', 'amount'], 1);
    const paletteRaw = firstFiniteParam(params, ['thermalPalette', 'palette'], 0);
    const shimmerRaw = firstFiniteParam(params, ['thermalShimmer', 'shimmer'], 0);
    const noiseRaw = firstFiniteParam(params, ['thermalSensorNoise', 'sensorNoise', 'noise'], 0);
    return [
      'thermal',
      Math.max(0.05, Math.min(2, intensityRaw)).toFixed(4),
      Math.max(0, Math.min(4, Math.round(paletteRaw))).toFixed(0),
      Math.max(0, Math.min(1, shimmerRaw)).toFixed(4),
      Math.max(0, Math.min(1, noiseRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'nightvision' || type === 'night-vision') {
    const intensityRaw = firstFiniteParam(params, ['nightVisionIntensity', 'intensity', 'amount'], 1.5);
    const noiseRaw = firstFiniteParam(params, ['nightVisionNoise', 'noise'], 0.3);
    const vignetteRaw = firstFiniteParam(params, ['nightVisionVignette', 'vignette'], 0.5);
    const phosphorRaw = firstFiniteParam(params, ['nightVisionPhosphor', 'phosphor'], 0);
    const bloomRaw = firstFiniteParam(params, ['nightVisionBloom', 'bloom'], 0.6);
    const scopeRaw = firstFiniteParam(params, ['nightVisionScopeMask', 'scopeMask'], 1);
    const rollingRaw = firstFiniteParam(params, ['nightVisionRollingNoise', 'rollingNoise', 'rollingBar'], 0);
    return [
      'night-vision',
      Math.max(0, Math.min(2, intensityRaw)).toFixed(4),
      Math.max(0, Math.min(1, noiseRaw)).toFixed(4),
      Math.max(0, Math.min(1, vignetteRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(phosphorRaw))).toFixed(0),
      Math.max(0, Math.min(2, bloomRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(scopeRaw))).toFixed(0),
      Math.max(0, Math.min(1, rollingRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'tiltshift' || type === 'tilt-shift') {
    const mixRaw = firstFiniteParam(params, ['tiltShiftMix', 'mix', 'amount'], 1);
    const modeRaw = firstFiniteParam(params, ['tiltShiftMode', 'mode'], 0);
    const focusYRaw = firstFiniteParam(params, ['tiltShiftFocusY', 'focusY', 'centerY'], 0.5);
    const focusXRaw = firstFiniteParam(params, ['tiltShiftFocusX', 'focusX', 'centerX'], 0.5);
    const focusBandRaw = firstFiniteParam(params, ['tiltShiftFocusBand', 'focusBand'], 0.2);
    const falloffRaw = firstFiniteParam(params, ['tiltShiftFalloff', 'falloff', 'amount2'], 0.3);
    const maxBlurRaw = firstFiniteParam(params, ['tiltShiftMaxBlur', 'maxBlur'], 0.5);
    const angleRaw = firstFiniteParam(params, ['tiltShiftAngle', 'angle'], 0);
    const saturationRaw = firstFiniteParam(params, ['tiltShiftSaturation', 'saturation'], 1.2);
    return [
      'tilt-shift',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, focusYRaw)).toFixed(4),
      Math.max(0, Math.min(1, focusXRaw)).toFixed(4),
      Math.max(0.001, Math.min(1, focusBandRaw)).toFixed(4),
      Math.max(0.001, Math.min(1, falloffRaw)).toFixed(4),
      Math.max(0, Math.min(1, maxBlurRaw)).toFixed(4),
      (((angleRaw % 360) + 360) % 360).toFixed(4),
      Math.max(0, Math.min(2, saturationRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'halation') {
    const amountRaw = firstFiniteParam(params, ['halationAmount', 'amount'], 0.6);
    const radiusRaw = firstFiniteParam(params, ['halationRadius', 'radius', 'amount2'], 12);
    const thresholdRaw = firstFiniteParam(params, ['halationThreshold', 'threshold'], 0.65);
    const tintRRaw = firstFiniteParam(params, ['halationTintR', 'red'], 0.9);
    const tintGRaw = firstFiniteParam(params, ['halationTintG', 'green'], 0.45);
    const tintBRaw = firstFiniteParam(params, ['halationTintB', 'blue'], 0.2);
    const modeRaw = firstFiniteParam(params, ['halationMode', 'mode'], 0);
    const mixRaw = firstFiniteParam(params, ['halationMix', 'mix', 'outputMix'], 1);
    return [
      'halation',
      Math.max(0, Math.min(2, amountRaw)).toFixed(4),
      Math.max(0, Math.min(48, radiusRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintBRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'anamorphicstreak' || type === 'anamorphic-streak') {
    const amountRaw = firstFiniteParam(params, ['anaIntensity', 'intensity', 'amount'], 0.6);
    const lengthRaw = firstFiniteParam(params, ['anaLength', 'length', 'amount2'], 0.5);
    const thresholdRaw = firstFiniteParam(params, ['anaThreshold', 'threshold'], 0.7);
    const tintRRaw = firstFiniteParam(params, ['anaTintR', 'red'], 0.6);
    const tintGRaw = firstFiniteParam(params, ['anaTintG', 'green'], 0.75);
    const tintBRaw = firstFiniteParam(params, ['anaTintB', 'blue'], 1);
    const angleRaw = firstFiniteParam(params, ['anaAngle', 'angle'], 0);
    const samplesRaw = firstFiniteParam(params, ['anaSamples', 'samples'], 32);
    const mixRaw = firstFiniteParam(params, ['anaMix', 'mix', 'outputMix'], 1);
    return [
      'anamorphic-streak',
      Math.max(0, Math.min(2, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, lengthRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintRRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintGRaw)).toFixed(4),
      Math.max(0, Math.min(1.5, tintBRaw)).toFixed(4),
      Math.max(0, Math.min(180, angleRaw)).toFixed(4),
      Math.max(8, Math.min(64, samplesRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'heathaze' || type === 'heat-haze') {
    const amountRaw = firstFiniteParam(params, ['hazeAmount', 'amount'], 0.4);
    const scaleRaw = firstFiniteParam(params, ['hazeScale', 'scale', 'amount2'], 8);
    const speedRaw = firstFiniteParam(params, ['hazeSpeed', 'speed'], 1);
    const directionYRaw = firstFiniteParam(params, ['hazeDirectionY', 'directionY'], 0.5);
    const turbulenceRaw = firstFiniteParam(params, ['hazeTurbulence', 'turbulence'], 0.5);
    const modeRaw = firstFiniteParam(params, ['hazeMode', 'mode'], 0);
    const focusYRaw = firstFiniteParam(params, ['hazeFocusY', 'focusY', 'centerY'], 0.5);
    const focusBandRaw = firstFiniteParam(params, ['hazeFocusBand', 'focusBand'], 0.4);
    return [
      'heat-haze',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(1, Math.min(32, scaleRaw)).toFixed(4),
      Math.max(0, Math.min(3, speedRaw)).toFixed(4),
      Math.max(-1, Math.min(1, directionYRaw)).toFixed(4),
      Math.max(0, Math.min(1, turbulenceRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, focusYRaw)).toFixed(4),
      Math.max(0.05, Math.min(1, focusBandRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'curves') {
    const mixRaw = firstFiniteParam(params, ['curvesMix', 'mix', 'amount'], 1);
    const contrastRaw = firstFiniteParam(params, ['curvesContrast', 'contrast'], 0.4);
    const toeRaw = firstFiniteParam(params, ['curvesToe', 'toe'], 0);
    const shoulderRaw = firstFiniteParam(params, ['curvesShoulder', 'shoulder'], 0);
    const blackCrushRaw = firstFiniteParam(params, ['curvesBlackCrush', 'blackCrush'], 0);
    return [
      'curves',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(1, contrastRaw)).toFixed(4),
      Math.max(0, Math.min(1, toeRaw)).toFixed(4),
      Math.max(0, Math.min(1, shoulderRaw)).toFixed(4),
      Math.max(0, Math.min(1, blackCrushRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'selectivecolor' || type === 'selective-color') {
    const amountRaw = firstFiniteParam(params, ['selectiveColorMix', 'selColorMix', 'mix', 'amount'], 1);
    const targetHueRaw = firstFiniteParam(params, ['selColorTargetHue', 'targetHue'], 0);
    const rangeRaw = firstFiniteParam(params, ['selColorRange', 'hueRange', 'range'], 0.1);
    const featherRaw = firstFiniteParam(params, ['selColorFeather', 'feather'], 0.1);
    const modeRaw = firstFiniteParam(params, ['selColorMode', 'mode'], 0);
    const replaceHueRaw = firstFiniteParam(params, ['selColorReplaceHue', 'replaceHue'], 0.33);
    const satBoostRaw = firstFiniteParam(params, ['selColorSatBoost', 'satBoost', 'saturation'], 0);
    return [
      'selective-color',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, targetHueRaw)).toFixed(4),
      Math.max(0, Math.min(1, rangeRaw)).toFixed(4),
      Math.max(0, Math.min(1, featherRaw)).toFixed(4),
      Math.max(0, Math.min(1, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, replaceHueRaw)).toFixed(4),
      Math.max(0, Math.min(1, satBoostRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'falsecolor' || type === 'false-color') {
    const mixRaw = firstFiniteParam(params, ['falseColorMix', 'mix', 'amount'], 1);
    const modeRaw = firstFiniteParam(params, ['falseColorMode', 'mode'], 0);
    const showOriginalRaw = firstFiniteParam(params, ['falseColorShowOriginal', 'showOriginal'], 1);
    const midpointRaw = firstFiniteParam(params, ['falseColorMidpoint', 'midpoint'], 0.5);
    const rangeRaw = firstFiniteParam(params, ['falseColorRange', 'range'], 0);
    return [
      'false-color',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(0, Math.min(3, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, showOriginalRaw)).toFixed(4),
      Math.max(0, Math.min(1, midpointRaw)).toFixed(4),
      Math.max(0, Math.min(0.5, rangeRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'shadowrecovery' || type === 'shadow-recovery') {
    const amountRaw = firstFiniteParam(params, ['shadowAmount', 'amount'], 0.5);
    const thresholdRaw = firstFiniteParam(params, ['shadowThreshold', 'threshold'], 0.4);
    const softnessRaw = firstFiniteParam(params, ['shadowSoftness', 'softness'], 0.3);
    const colorRecoveryRaw = firstFiniteParam(params, ['shadowColorRecovery', 'colorRecovery'], 0.3);
    const highlightProtectRaw = firstFiniteParam(params, ['shadowHighlightProtect', 'highlightProtect'], 0.6);
    const mixRaw = firstFiniteParam(params, ['shadowMix', 'mix', 'outputMix'], 1);
    return [
      'shadow-recovery',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, softnessRaw)).toFixed(4),
      Math.max(0, Math.min(1, colorRecoveryRaw)).toFixed(4),
      Math.max(0, Math.min(1, highlightProtectRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'highlightrolloff' || type === 'highlight-rolloff') {
    const amountRaw = firstFiniteParam(params, ['highRolloffAmount', 'amount'], 0.5);
    const thresholdRaw = firstFiniteParam(params, ['highRolloffThreshold', 'threshold'], 0.7);
    const softnessRaw = firstFiniteParam(params, ['highRolloffSoftness', 'softness'], 0.2);
    const preserveHueRaw = firstFiniteParam(params, ['highRolloffPreserveHue', 'preserveHue'], 0.5);
    const maxValueRaw = firstFiniteParam(params, ['highRolloffMaxValue', 'maxValue'], 1);
    const mixRaw = firstFiniteParam(params, ['highRolloffMix', 'mix', 'outputMix'], 1);
    return [
      'highlight-rolloff',
      Math.max(0, Math.min(1, amountRaw)).toFixed(4),
      Math.max(0, Math.min(1, thresholdRaw)).toFixed(4),
      Math.max(0, Math.min(1, softnessRaw)).toFixed(4),
      Math.max(0, Math.min(1, preserveHueRaw)).toFixed(4),
      Math.max(0.7, Math.min(1.5, maxValueRaw)).toFixed(4),
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'colorbalance' || type === 'color-balance') {
    const mixRaw = firstFiniteParam(params, ['cbMix', 'colorBalanceMix', 'mix', 'amount'], 1);
    const shadowRRaw = firstFiniteParam(params, ['cbShadowR', 'shadowR'], 0);
    const shadowGRaw = firstFiniteParam(params, ['cbShadowG', 'shadowG'], 0);
    const shadowBRaw = firstFiniteParam(params, ['cbShadowB', 'shadowB'], 0);
    const preserveRaw = firstFiniteParam(params, ['cbPreserveLuma', 'preserveLuma'], 0);
    const midRRaw = firstFiniteParam(params, ['cbMidR', 'midR'], 0);
    const midGRaw = firstFiniteParam(params, ['cbMidG', 'midG'], 0);
    const midBRaw = firstFiniteParam(params, ['cbMidB', 'midB'], 0);
    const highRRaw = firstFiniteParam(params, ['cbHighR', 'highR'], 0);
    const highGRaw = firstFiniteParam(params, ['cbHighG', 'highG'], 0);
    const highBRaw = firstFiniteParam(params, ['cbHighB', 'highB'], 0);
    return [
      'color-balance',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(-1, Math.min(1, shadowRRaw)).toFixed(4),
      Math.max(-1, Math.min(1, shadowGRaw)).toFixed(4),
      Math.max(-1, Math.min(1, shadowBRaw)).toFixed(4),
      Math.max(0, Math.min(1, preserveRaw)).toFixed(4),
      Math.max(-1, Math.min(1, midRRaw)).toFixed(4),
      Math.max(-1, Math.min(1, midGRaw)).toFixed(4),
      Math.max(-1, Math.min(1, midBRaw)).toFixed(4),
      '0',
      Math.max(-1, Math.min(1, highRRaw)).toFixed(4),
      Math.max(-1, Math.min(1, highGRaw)).toFixed(4),
      Math.max(-1, Math.min(1, highBRaw)).toFixed(4),
      '0',
    ].join(':');
  }
  if (type === 'liftgammagain' || type === 'lift-gamma-gain') {
    const mixRaw = firstFiniteParam(params, ['lggMix', 'liftGammaGainMix', 'mix', 'amount'], 1);
    const liftRRaw = firstFiniteParam(params, ['lggLiftR', 'liftR'], 0);
    const liftGRaw = firstFiniteParam(params, ['lggLiftG', 'liftG'], 0);
    const liftBRaw = firstFiniteParam(params, ['lggLiftB', 'liftB'], 0);
    const lumaOnlyRaw = firstFiniteParam(params, ['lggLumaOnly', 'lumaOnly'], 0);
    const gammaRRaw = firstFiniteParam(params, ['lggGammaR', 'gammaR'], 1);
    const gammaGRaw = firstFiniteParam(params, ['lggGammaG', 'gammaG'], 1);
    const gammaBRaw = firstFiniteParam(params, ['lggGammaB', 'gammaB'], 1);
    const gainRRaw = firstFiniteParam(params, ['lggGainR', 'gainR'], 1);
    const gainGRaw = firstFiniteParam(params, ['lggGainG', 'gainG'], 1);
    const gainBRaw = firstFiniteParam(params, ['lggGainB', 'gainB'], 1);
    return [
      'lift-gamma-gain',
      Math.max(0, Math.min(1, mixRaw)).toFixed(4),
      Math.max(-0.5, Math.min(0.5, liftRRaw)).toFixed(4),
      Math.max(-0.5, Math.min(0.5, liftGRaw)).toFixed(4),
      Math.max(-0.5, Math.min(0.5, liftBRaw)).toFixed(4),
      Math.max(0, Math.min(1, lumaOnlyRaw)).toFixed(4),
      Math.max(0.05, Math.min(4, gammaRRaw)).toFixed(4),
      Math.max(0.05, Math.min(4, gammaGRaw)).toFixed(4),
      Math.max(0.05, Math.min(4, gammaBRaw)).toFixed(4),
      '0',
      Math.max(0.05, Math.min(4, gainRRaw)).toFixed(4),
      Math.max(0.05, Math.min(4, gainGRaw)).toFixed(4),
      Math.max(0.05, Math.min(4, gainBRaw)).toFixed(4),
      '0',
    ].join(':');
  }
  if (type === 'strobeflash' || type === 'strobe-flash') {
    const intensityRaw = firstFiniteParam(params, ['strobeIntensity', 'intensity', 'amount'], 1);
    const rateRaw = firstFiniteParam(params, ['strobeRate', 'rate', 'speed'], 4);
    const dutyRaw = firstFiniteParam(params, ['strobeDuty', 'duty'], 0.5);
    const modeRaw = firstFiniteParam(params, ['strobeMode', 'mode'], 0);
    const tintRRaw = firstFiniteParam(params, ['strobeTintR', 'tintR', 'red'], 1);
    const tintGRaw = firstFiniteParam(params, ['strobeTintG', 'tintG', 'green'], 1);
    const tintBRaw = firstFiniteParam(params, ['strobeTintB', 'tintB', 'blue'], 1);
    return [
      'strobe-flash',
      Math.max(0, Math.min(2, intensityRaw)).toFixed(4),
      Math.max(0.5, Math.min(30, rateRaw)).toFixed(4),
      Math.max(0, Math.min(1, dutyRaw)).toFixed(4),
      Math.max(0, Math.min(2, Math.round(modeRaw))).toFixed(0),
      Math.max(0, Math.min(1, tintRRaw)).toFixed(4),
      Math.max(0, Math.min(1, tintGRaw)).toFixed(4),
      Math.max(0, Math.min(1, tintBRaw)).toFixed(4),
    ].join(':');
  }
  if (type === 'blobtrack' || type === 'blob-track') {
    return blobEffectDescriptor('blob-track', params, {
      mix: 0.8,
      threshold: 0.3,
      shape: 0,
      color: 0,
      thickness: 2,
      gridSize: 16,
      trailLength: 0.3,
      minSize: 0.02,
      showCoords: 1,
      showBBox: 1,
      showCenter: 1,
    });
  }
  if (type === 'blobcontour' || type === 'blob-contour') {
    return blobEffectDescriptor('blob-contour', params, {
      mix: 0.7,
      threshold: 0.4,
      shape: 0,
      color: 1,
      thickness: 1.5,
      gridSize: 16,
      trailLength: 0.4,
      minSize: 0.5,
      showCoords: 0,
      showBBox: 0,
      showCenter: 0,
    });
  }
  if (type === 'blobheatmap' || type === 'blob-heatmap') {
    return blobEffectDescriptor('blob-heatmap', params, {
      mix: 0.85,
      threshold: 0.2,
      shape: 0,
      color: 0,
      thickness: 1,
      gridSize: 16,
      trailLength: 0,
      minSize: 0,
      showCoords: 1,
      showBBox: 1,
      showCenter: 1,
    });
  }

  // Keep explicit descriptor IDs compatible with native descriptor parser.
  const effectId = typeof effect.id === 'string' ? effect.id.trim() : '';
  if (effectId.includes(':')) return effectId.toLowerCase();

  // Generic fallback: any effect covered by the native effect-pass manifest is
  // routed through with its raw numeric params; packNativeEffectPassUniforms
  // owns the per-effect param mapping.
  const passthruId = nativeEffectPassIdForEffectType(String(effect.type || '')) as NativeEffectPassId;
  if (NATIVE_EFFECT_PASS_IDS.has(passthruId)) {
    const pairs: string[] = [];
    for (const key of Object.keys(params).sort()) {
      const value = Number((params as Record<string, unknown>)[key]);
      if (Number.isFinite(value)) pairs.push(`${key}=${value.toFixed(4)}`);
    }
    return `passthru:${passthruId}:${pairs.join(',')}`;
  }
  return null;
}

export function nativeEffectPassFromDescriptor(descriptor: string | null): NativeEffectPassRuntime | null {
  if (!descriptor) return null;
  if (descriptor.startsWith('custom-fx:')) {
    // custom-fx:<shader id with slashes>:<type>:<json>
    const rest = descriptor.slice('custom-fx:'.length);
    const jsonAt = rest.indexOf(':{');
    if (jsonAt < 0) return null;
    const head = rest.slice(0, jsonAt);
    const customFxType = head.slice(head.lastIndexOf(':') + 1);
    let values: Record<string, unknown> = {};
    try { values = JSON.parse(rest.slice(jsonAt + 1)); } catch { /* keep defaults */ }
    return {
      effect: 'custom-fx',
      descriptor,
      params: { ...values, customFxType } as unknown as NativeEffectPassRuntime['params'],
    };
  }
  if (descriptor.startsWith('passthru:')) {
    const rest = descriptor.slice('passthru:'.length);
    const sep = rest.indexOf(':');
    const effect = (sep >= 0 ? rest.slice(0, sep) : rest) as NativeEffectPassId;
    if (!NATIVE_EFFECT_PASS_IDS.has(effect)) return null;
    const passthruParams: Record<string, number> = {};
    if (sep >= 0) {
      for (const pair of rest.slice(sep + 1).split(',')) {
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const value = Number(pair.slice(eq + 1));
        if (Number.isFinite(value)) passthruParams[pair.slice(0, eq)] = value;
      }
    }
    return {
      effect,
      descriptor,
      params: passthruParams as NativeEffectPassRuntime['params'],
    };
  }
  const [
    rawId,
    rawAmount,
    rawParam0,
    rawParam1,
    rawParam2,
    rawParam3,
    rawParam4,
    rawParam5,
    rawParam6,
    rawParam7,
    rawParam8,
    rawParam9,
    rawParam10,
    rawParam11,
    rawParam12,
    rawParam13,
    rawParam14,
    rawParam15,
  ] = descriptor.split(':');
  const effect = rawId.trim().toLowerCase() as NativeEffectPassId;
  if (!NATIVE_EFFECT_PASS_IDS.has(effect)) return null;
  const amount = rawAmount !== undefined && rawAmount.trim().length > 0
    ? Number(rawAmount)
    : undefined;
  if (amount !== undefined && !Number.isFinite(amount)) return null;
  let params: NativeEffectPassRuntime['params'];
  if (effect === 'pixelate') {
    params = {
      mode: Number(rawParam0 ?? 0),
      gridLines: Number(rawParam1 ?? 0),
      animSpeed: Number(rawParam2 ?? 0),
      animAmount: Number(rawParam3 ?? 0),
    };
  } else if (effect === 'vignette') {
    params = {
      softness: Number(rawParam0 ?? 0.4),
      roundness: Number(rawParam1 ?? 0.5),
      shape: Number(rawParam2 ?? 0),
      aspect: Number(rawParam3 ?? 1),
      centerX: Number(rawParam4 ?? 0.5),
      centerY: Number(rawParam5 ?? 0.5),
      tintAmount: Number(rawParam6 ?? 0),
      breathing: Number(rawParam7 ?? 0),
      vignetteColorR: Number(rawParam8 ?? 0),
      vignetteColorG: Number(rawParam9 ?? 0),
      vignetteColorB: Number(rawParam10 ?? 0),
      vignetteBreathSpeed: Number(rawParam11 ?? 0.5),
    };
  } else if (effect === 'rgb-shift') {
    params = {
      angle: Number(rawParam0 ?? 0),
      mode: Number(rawParam1 ?? 0),
      centerX: Number(rawParam2 ?? 0.5),
      centerY: Number(rawParam3 ?? 0.5),
      prismSpread: Number(rawParam4 ?? 1),
    };
  } else if (effect === 'scanlines') {
    params = {
      count: Number(rawParam0 ?? 200),
      speed: Number(rawParam1 ?? 0),
      phosphor: Number(rawParam2 ?? 0),
      rollingBar: Number(rawParam3 ?? 0),
      curvature: Number(rawParam4 ?? 0),
      interlace: Number(rawParam5 ?? 0),
    };
  } else if (effect === 'fm-scanlines') {
    params = {
      mode: Number(rawParam0 ?? 0),
      count: Number(rawParam1 ?? 140),
      width: Number(rawParam2 ?? 0.32),
      freq: Number(rawParam3 ?? 0.25),
      fmDepth: Number(rawParam4 ?? 0.55),
      amp: Number(rawParam5 ?? 0.5),
      speed: Number(rawParam6 ?? 0.6),
      colorMix: Number(rawParam7 ?? 0),
      invert: Number(rawParam8 ?? 0),
    };
  } else if (effect === 'vhs') {
    params = {
      tracking: Number(rawParam0 ?? 0.5),
      noise: Number(rawParam1 ?? 0.3),
      distortion: Number(rawParam2 ?? 0.3),
      colorBleed: Number(rawParam3 ?? 0.5),
      scanlines: Number(rawParam4 ?? 0.3),
      headSwitch: Number(rawParam5 ?? 0),
      tapeWobble: Number(rawParam6 ?? 0),
      dropout: Number(rawParam7 ?? 0),
      chromaDelay: Number(rawParam8 ?? 0),
      trackingJump: Number(rawParam9 ?? 0),
      saturation: Number(rawParam10 ?? 1),
    };
  } else if (effect === 'plasma') {
    params = {
      plasmaScale: Number(rawParam0 ?? 5.5),
      plasmaSpeed: Number(rawParam1 ?? 0.7),
      plasmaPalette: Number(rawParam2 ?? 0),
      plasmaSourceMix: Number(rawParam3 ?? 0.35),
      plasmaComplexity: Number(rawParam4 ?? 3),
      plasmaMode: Number(rawParam5 ?? 0),
      plasmaBlendMode: Number(rawParam6 ?? 0),
      plasmaWarpAmount: Number(rawParam7 ?? 0.4),
      plasmaAudioReact: Number(rawParam8 ?? 0),
    };
  } else if (effect === 'halftone') {
    params = {
      halftoneScale: Number(rawParam0 ?? 14),
      halftoneAngle: Number(rawParam1 ?? 35),
      halftoneDotGain: Number(rawParam2 ?? 1),
      halftoneColorMode: Number(rawParam3 ?? 0),
      halftoneMode: Number(rawParam4 ?? 0),
      halftoneDotShape: Number(rawParam5 ?? 0),
      halftoneAngleC: Number(rawParam6 ?? 15),
      halftoneAngleM: Number(rawParam7 ?? 75),
      halftoneAngleY: Number(rawParam8 ?? 0),
      halftoneAngleK: Number(rawParam9 ?? 45),
      halftoneDrift: Number(rawParam10 ?? 0),
    };
  } else if (effect === 'toon') {
    params = {
      toonLevels: Number(rawParam0 ?? 4),
      toonEdgeStrength: Number(rawParam1 ?? 0.8),
      toonSaturation: Number(rawParam2 ?? 1.15),
      toonEdgeThreshold: Number(rawParam3 ?? 0.05),
      toonRampSoftness: Number(rawParam4 ?? 0),
      toonShadowBand: Number(rawParam5 ?? 0),
    };
  } else if (effect === 'kuwahara') {
    params = {
      kuwaharaRadius: Number(rawParam0 ?? 3),
      kuwaharaEdgeSharpness: Number(rawParam1 ?? 0.3),
      kuwaharaColorPunch: Number(rawParam2 ?? 0.2),
    };
  } else if (effect === 'defocus-bokeh') {
    params = {
      bokehSamples: Number(rawParam0 ?? 24),
      bokehBrightWeight: Number(rawParam1 ?? 0.8),
      bokehThreshold: Number(rawParam2 ?? 0.7),
      bokehChromaFringe: Number(rawParam3 ?? 0),
      bokehShape: Number(rawParam4 ?? 0),
      bokehRotation: Number(rawParam5 ?? 0),
      bokehMix: Number(rawParam6 ?? 1),
      bokehFocusMode: Number(rawParam7 ?? 0),
      bokehFocusX: Number(rawParam8 ?? 0.5),
      bokehFocusY: Number(rawParam9 ?? 0.5),
      bokehFocusSize: Number(rawParam10 ?? 0.3),
      bokehFocusFalloff: Number(rawParam11 ?? 0.4),
    };
  } else if (effect === 'god-rays') {
    params = {
      godRaysDecay: Number(rawParam0 ?? 0.95),
      godRaysExposure: Number(rawParam1 ?? 0.4),
      godRaysDensity: Number(rawParam2 ?? 0.95),
      godRaysThreshold: Number(rawParam3 ?? 0.7),
      godRaysCenterX: Number(rawParam4 ?? 0.5),
      godRaysCenterY: Number(rawParam5 ?? 0.2),
      godRaysSamples: Number(rawParam6 ?? 64),
      godRaysTintR: Number(rawParam7 ?? 1),
      godRaysTintG: Number(rawParam8 ?? 0.95),
      godRaysTintB: Number(rawParam9 ?? 0.85),
      godRaysMix: Number(rawParam10 ?? 1),
    };
  } else if (effect === 'displacement') {
    params = {
      dispScale: Number(rawParam0 ?? 6),
      dispSpeed: Number(rawParam1 ?? 1),
      dispMode: Number(rawParam2 ?? 0),
      dispTurbulence: Number(rawParam3 ?? 0.5),
      dispChromatic: Number(rawParam4 ?? 0),
    };
  } else if (effect === 'polar-transform') {
    params = {
      polarMode: Number(rawParam0 ?? 0),
      polarRotation: Number(rawParam1 ?? 0),
      polarZoom: Number(rawParam2 ?? 1),
      polarCenterX: Number(rawParam3 ?? 0.5),
      polarCenterY: Number(rawParam4 ?? 0.5),
    };
  } else if (effect === 'blur') {
    params = {
      mode: Number(rawParam0 ?? 1),
      angle: Number(rawParam1 ?? 0),
      param2: Number(rawParam2 ?? 1),
      edgeProtect: Number(rawParam3 ?? 0.3),
      outputMix: Number(rawParam4 ?? 1),
    };
  } else if (effect === 'chromatic-aberration') {
    params = {
      mode: Number(rawParam0 ?? 1),
      angle: Number(rawParam1 ?? 0),
      centerX: Number(rawParam2 ?? 0.5),
      centerY: Number(rawParam3 ?? 0.5),
      edgeFalloff: Number(rawParam4 ?? 0.5),
      outputMix: Number(rawParam5 ?? 1),
    };
  } else if (effect === 'glitch') {
    params = {
      speed: Number(rawParam0 ?? 1),
      blockSize: Number(rawParam1 ?? 0.3),
      rgbSplit: Number(rawParam2 ?? 0.5),
      jitter: Number(rawParam3 ?? 0.3),
      verticalSlice: Number(rawParam4 ?? 0),
      blockHold: Number(rawParam5 ?? 0.3),
      tearChance: Number(rawParam6 ?? 0),
      triggerMode: Number(rawParam7 ?? 0),
      freezeBurst: Number(rawParam8 ?? 0),
      glitchSeed: nativeEffectSeed(rawParam9),
    };
  } else if (effect === 'exposure') {
    params = {
      rollOff: Number(rawParam0 ?? 0),
      highlightProtect: Number(rawParam1 ?? 0),
    };
  } else if (effect === 'vibrance') {
    params = {
      skinProtect: Number(rawParam0 ?? 0.5),
      highlightProtect: Number(rawParam1 ?? 0.3),
      ceiling: Number(rawParam2 ?? 1),
    };
  } else if (effect === 'temperature-tint') {
    params = {
      tint: Number(rawParam0 ?? 0),
      shadowTemp: Number(rawParam1 ?? 0),
      highlightTemp: Number(rawParam2 ?? 0),
      splitTone: Number(rawParam3 ?? 0),
      autoCycle: Number(rawParam4 ?? 0),
    };
  } else if (effect === 'sharpen') {
    params = {
      mode: Number(rawParam0 ?? 0),
      radius: Number(rawParam1 ?? 2),
      edgeProtect: Number(rawParam2 ?? 0.2),
      intensity: Number(rawParam3 ?? 0),
    };
  } else if (effect === 'directional-blur') {
    params = {
      angle: Number(rawParam0 ?? 0),
      samples: Number(rawParam1 ?? 16),
      falloff: Number(rawParam2 ?? 0.3),
      centerBias: Number(rawParam3 ?? 0),
      outputMix: Number(rawParam4 ?? 1),
    };
  } else if (effect === 'zoom-blur') {
    params = {
      centerX: Number(rawParam0 ?? 0.5),
      centerY: Number(rawParam1 ?? 0.5),
      samples: Number(rawParam2 ?? 16),
      falloff: Number(rawParam3 ?? 0.3),
      chromatic: Number(rawParam4 ?? 0),
      outputMix: Number(rawParam5 ?? 1),
    };
  } else if (effect === 'radial-blur') {
    params = {
      centerX: Number(rawParam0 ?? 0.5),
      centerY: Number(rawParam1 ?? 0.5),
      samples: Number(rawParam2 ?? 16),
      falloff: Number(rawParam3 ?? 0.3),
      radiusInner: Number(rawParam4 ?? 0),
      radiusOuter: Number(rawParam5 ?? 0.7),
      outputMix: Number(rawParam6 ?? 1),
    };
  } else if (effect === 'kaleidoscope') {
    params = {
      segments: Number(rawParam0 ?? 6),
      angle: Number(rawParam1 ?? 0),
      centerX: Number(rawParam2 ?? 0.5),
      centerY: Number(rawParam3 ?? 0.5),
      zoom: Number(rawParam4 ?? 1),
      mode: Number(rawParam5 ?? 0),
      spiral: Number(rawParam6 ?? 0),
      animSpeed: Number(rawParam7 ?? 0),
    };
  } else if (effect === 'mirror') {
    params = {
      mode: Number(rawParam0 ?? 0),
      position: Number(rawParam1 ?? 0.5),
      offset: Number(rawParam2 ?? 0.5),
      flipSide: Number(rawParam3 ?? 0),
    };
  } else if (effect === 'wave') {
    params = {
      mode: Number(rawParam0 ?? 0),
      waveform: Number(rawParam1 ?? 0),
      frequency: Number(rawParam2 ?? 5),
      speed: Number(rawParam3 ?? 1),
      phase: Number(rawParam4 ?? 0),
      secondary: Number(rawParam5 ?? 0),
      chromaSplit: Number(rawParam6 ?? 0),
    };
  } else if (effect === 'fisheye') {
    params = {
      radius: Number(rawParam0 ?? 1),
      centerX: Number(rawParam1 ?? 0.5),
      centerY: Number(rawParam2 ?? 0.5),
      zoom: Number(rawParam3 ?? 1),
      mode: Number(rawParam4 ?? 0),
      edgeFalloff: Number(rawParam5 ?? 0),
    };
  } else if (effect === 'lens-distortion') {
    params = {
      mode: Number(rawParam0 ?? 0),
      centerX: Number(rawParam1 ?? 0.5),
      centerY: Number(rawParam2 ?? 0.5),
      cubic: Number(rawParam3 ?? 0),
      anamorphicX: Number(rawParam4 ?? 1.3),
      edgeFade: Number(rawParam5 ?? 1),
      chromatic: Number(rawParam6 ?? 0),
    };
  } else if (effect === 'twirl') {
    params = {
      radius: Number(rawParam0 ?? 0.5),
      centerX: Number(rawParam1 ?? 0.5),
      centerY: Number(rawParam2 ?? 0.5),
      falloff: Number(rawParam3 ?? 1.5),
      animSpeed: Number(rawParam4 ?? 0),
      outputMix: Number(rawParam5 ?? 1),
    };
  } else if (effect === 'pinch-bulge') {
    params = {
      radius: Number(rawParam0 ?? 0.5),
      centerX: Number(rawParam1 ?? 0.5),
      centerY: Number(rawParam2 ?? 0.5),
      falloff: Number(rawParam3 ?? 1.5),
      chromatic: Number(rawParam4 ?? 0),
      outputMix: Number(rawParam5 ?? 1),
    };
  } else if (effect === 'chroma-key') {
    params = {
      keyR: Number(rawParam0 ?? 0),
      keyG: Number(rawParam1 ?? 1),
      keyB: Number(rawParam2 ?? 0),
      softness: Number(rawParam3 ?? 0.15),
      spill: Number(rawParam4 ?? 0.6),
      matte: Number(rawParam5 ?? 0),
      mode: Number(rawParam6 ?? 1),
    };
  } else if (effect === 'luma-key') {
    params = {
      highCut: Number(rawParam0 ?? 0.6),
      invert: Number(rawParam1 ?? 0),
      gamma: Number(rawParam2 ?? 1),
      matte: Number(rawParam3 ?? 0),
      premultiply: Number(rawParam4 ?? 0),
    };
  } else if (effect === 'difference-key') {
    params = {
      refR: Number(rawParam0 ?? 0),
      refG: Number(rawParam1 ?? 0),
      refB: Number(rawParam2 ?? 0),
      softness: Number(rawParam3 ?? 0.15),
      invert: Number(rawParam4 ?? 0),
      matte: Number(rawParam5 ?? 0),
      mode: Number(rawParam6 ?? 0),
    };
  } else if (effect === 'erode' || effect === 'dilate') {
    params = {
      shape: Number(rawParam0 ?? 1),
      channel: Number(rawParam1 ?? 0),
      outputMix: Number(rawParam2 ?? 1),
    };
  } else if (effect === 'edge-detect') {
    const flags = Number(rawParam2 ?? 0);
    params = {
      thickness: Number(rawParam0 ?? 1),
      mode: Number(rawParam1 ?? 0),
      invert: flags & 1,
      edgeOnlyAlpha: (flags & 2) ? 1 : 0,
      edgeTintR: Number(rawParam3 ?? 1),
      edgeTintG: Number(rawParam4 ?? 1),
      edgeTintB: Number(rawParam5 ?? 1),
      tintEdges: Number(rawParam6 ?? 0),
      edgeGlow: Number(rawParam7 ?? 0),
    };
  } else if (effect === 'film-grain') {
    params = {
      grainSize: Number(rawParam0 ?? 1),
      grainShadow: Number(rawParam1 ?? 0.7),
      grainMid: Number(rawParam2 ?? 1),
      grainHigh: Number(rawParam3 ?? 0.5),
      grainMono: Number(rawParam4 ?? 0),
      grainStock: Number(rawParam5 ?? 1),
      grainColorJitter: Number(rawParam6 ?? 0),
      grainAnimSpeed: Number(rawParam7 ?? 1),
    };
  } else if (effect === 'filmic-tonemap') {
    params = {
      tonemapCurve: Number(rawParam0 ?? 0),
      tonemapExposure: Number(rawParam1 ?? 1),
      tonemapContrast: Number(rawParam2 ?? 0),
    };
  } else if (effect === 'bloom') {
    params = {
      bloomIntensity: Number(rawParam0 ?? 1),
      threshold: Number(rawParam1 ?? 0.6),
      bloomKnee: Number(rawParam2 ?? 0.4),
      bloomRadius: Number(rawParam3 ?? 0.5),
      bloomAnamorphic: Number(rawParam4 ?? 0),
      red: Number(rawParam5 ?? 1),
      green: Number(rawParam6 ?? 1),
      blue: Number(rawParam7 ?? 1),
    };
  } else if (effect === 'colorama') {
    params = {
      coloramaPalette: Number(rawParam0 ?? 0),
      coloramaOffset: Number(rawParam1 ?? 0),
      coloramaSpeed: Number(rawParam2 ?? 0.2),
      coloramaContrast: Number(rawParam3 ?? 1),
      coloramaBands: Number(rawParam4 ?? 0),
      coloramaAudioReact: Number(rawParam5 ?? 0),
      coloramaHueShift: Number(rawParam6 ?? 0),
      audio: Number(rawParam7 ?? 0),
    };
  } else if (effect === 'edge-feather') {
    params = {
      featherTop: Number(rawParam0 ?? 0),
      featherBottom: Number(rawParam1 ?? 0),
      featherLeft: Number(rawParam2 ?? 0),
      featherRight: Number(rawParam3 ?? 0),
      featherSoftness: Number(rawParam4 ?? 0.5),
      featherGamma: Number(rawParam5 ?? 1),
      featherMattePreview: Number(rawParam6 ?? 0),
    };
  } else if (effect === 'dither') {
    params = {
      ditherType: Number(rawParam0 ?? 0),
      ditherScale: Number(rawParam1 ?? 1),
      ditherColorDepth: Number(rawParam2 ?? 2),
      ditherPalette: Number(rawParam3 ?? 0),
      ditherPixelLock: Number(rawParam4 ?? 0),
    };
  } else if (effect === 'outline') {
    params = {
      outlineR: Number(rawParam0 ?? 1),
      outlineG: Number(rawParam1 ?? 1),
      outlineB: Number(rawParam2 ?? 1),
      outlineOnly: Number(rawParam3 ?? 0),
      outlineGlow: Number(rawParam4 ?? 0),
      outlinePosition: Number(rawParam5 ?? 1),
      outlineCrawl: Number(rawParam6 ?? 0),
      outlineAlphaAware: Number(rawParam7 ?? 0),
      outlineGlowFalloff: Number(rawParam8 ?? 1),
    };
  } else if (effect === 'emboss') {
    params = {
      embossAngle: Number(rawParam0 ?? 135),
      embossHeight: Number(rawParam1 ?? 1),
      embossHighlightR: Number(rawParam2 ?? 1),
      embossHighlightG: Number(rawParam3 ?? 1),
      embossHighlightB: Number(rawParam4 ?? 1),
      embossShadowR: Number(rawParam5 ?? 0),
      embossShadowG: Number(rawParam6 ?? 0),
      embossShadowB: Number(rawParam7 ?? 0),
      embossNormalMode: Number(rawParam8 ?? 0),
      embossMetallicness: Number(rawParam9 ?? 0),
    };
  } else if (effect === 'crt') {
    params = {
      crtScanCount: Number(rawParam0 ?? 480),
      crtMask: Number(rawParam1 ?? 0.5),
      crtMaskType: Number(rawParam2 ?? 0),
      crtCurvature: Number(rawParam3 ?? 0.3),
      crtVignette: Number(rawParam4 ?? 0.4),
      crtGlow: Number(rawParam5 ?? 0.5),
      crtRollingBar: Number(rawParam6 ?? 0),
      crtChromatic: Number(rawParam7 ?? 0.3),
    };
  } else if (effect === 'thermal') {
    params = {
      thermalPalette: Number(rawParam0 ?? 0),
      thermalShimmer: Number(rawParam1 ?? 0),
      thermalSensorNoise: Number(rawParam2 ?? 0),
    };
  } else if (effect === 'night-vision') {
    params = {
      nightVisionNoise: Number(rawParam0 ?? 0.3),
      nightVisionVignette: Number(rawParam1 ?? 0.5),
      nightVisionPhosphor: Number(rawParam2 ?? 0),
      nightVisionBloom: Number(rawParam3 ?? 0.6),
      nightVisionScopeMask: Number(rawParam4 ?? 1),
      nightVisionRollingNoise: Number(rawParam5 ?? 0),
    };
  } else if (effect === 'tilt-shift') {
    params = {
      tiltShiftMode: Number(rawParam0 ?? 0),
      tiltShiftFocusY: Number(rawParam1 ?? 0.5),
      tiltShiftFocusX: Number(rawParam2 ?? 0.5),
      tiltShiftFocusBand: Number(rawParam3 ?? 0.2),
      tiltShiftFalloff: Number(rawParam4 ?? 0.3),
      tiltShiftMaxBlur: Number(rawParam5 ?? 0.5),
      tiltShiftAngle: Number(rawParam6 ?? 0),
      tiltShiftSaturation: Number(rawParam7 ?? 1.2),
    };
  } else if (effect === 'halation') {
    params = {
      halationRadius: Number(rawParam0 ?? 12),
      halationThreshold: Number(rawParam1 ?? 0.65),
      halationTintR: Number(rawParam2 ?? 0.9),
      halationTintG: Number(rawParam3 ?? 0.45),
      halationTintB: Number(rawParam4 ?? 0.2),
      halationMode: Number(rawParam5 ?? 0),
      halationMix: Number(rawParam6 ?? 1),
    };
  } else if (effect === 'anamorphic-streak') {
    params = {
      anaLength: Number(rawParam0 ?? 0.5),
      anaThreshold: Number(rawParam1 ?? 0.7),
      anaTintR: Number(rawParam2 ?? 0.6),
      anaTintG: Number(rawParam3 ?? 0.75),
      anaTintB: Number(rawParam4 ?? 1),
      anaAngle: Number(rawParam5 ?? 0),
      anaSamples: Number(rawParam6 ?? 32),
      anaMix: Number(rawParam7 ?? 1),
    };
  } else if (effect === 'heat-haze') {
    params = {
      hazeScale: Number(rawParam0 ?? 8),
      hazeSpeed: Number(rawParam1 ?? 1),
      hazeDirectionY: Number(rawParam2 ?? 0.5),
      hazeTurbulence: Number(rawParam3 ?? 0.5),
      hazeMode: Number(rawParam4 ?? 0),
      hazeFocusY: Number(rawParam5 ?? 0.5),
      hazeFocusBand: Number(rawParam6 ?? 0.4),
    };
  } else if (effect === 'curves') {
    params = {
      curvesContrast: Number(rawParam0 ?? 0.4),
      curvesToe: Number(rawParam1 ?? 0),
      curvesShoulder: Number(rawParam2 ?? 0),
      curvesBlackCrush: Number(rawParam3 ?? 0),
    };
  } else if (effect === 'selective-color') {
    params = {
      selColorTargetHue: Number(rawParam0 ?? 0),
      selColorRange: Number(rawParam1 ?? 0.1),
      selColorFeather: Number(rawParam2 ?? 0.1),
      selColorMode: Number(rawParam3 ?? 0),
      selColorReplaceHue: Number(rawParam4 ?? 0.33),
      selColorSatBoost: Number(rawParam5 ?? 0),
    };
  } else if (effect === 'false-color') {
    params = {
      falseColorMode: Number(rawParam0 ?? 0),
      falseColorShowOriginal: Number(rawParam1 ?? 1),
      falseColorMidpoint: Number(rawParam2 ?? 0.5),
      falseColorRange: Number(rawParam3 ?? 0),
    };
  } else if (effect === 'shadow-recovery') {
    params = {
      shadowThreshold: Number(rawParam0 ?? 0.4),
      shadowSoftness: Number(rawParam1 ?? 0.3),
      shadowColorRecovery: Number(rawParam2 ?? 0.3),
      shadowHighlightProtect: Number(rawParam3 ?? 0.6),
      shadowMix: Number(rawParam4 ?? 1),
    };
  } else if (effect === 'highlight-rolloff') {
    params = {
      highRolloffThreshold: Number(rawParam0 ?? 0.7),
      highRolloffSoftness: Number(rawParam1 ?? 0.2),
      highRolloffPreserveHue: Number(rawParam2 ?? 0.5),
      highRolloffMaxValue: Number(rawParam3 ?? 1),
      highRolloffMix: Number(rawParam4 ?? 1),
    };
  } else if (effect === 'color-balance') {
    params = {
      cbShadowR: Number(rawParam0 ?? 0),
      cbShadowG: Number(rawParam1 ?? 0),
      cbShadowB: Number(rawParam2 ?? 0),
      cbPreserveLuma: Number(rawParam3 ?? 0),
      cbMidR: Number(rawParam4 ?? 0),
      cbMidG: Number(rawParam5 ?? 0),
      cbMidB: Number(rawParam6 ?? 0),
      cbHighR: Number(rawParam8 ?? 0),
      cbHighG: Number(rawParam9 ?? 0),
      cbHighB: Number(rawParam10 ?? 0),
    };
  } else if (effect === 'lift-gamma-gain') {
    params = {
      lggLiftR: Number(rawParam0 ?? 0),
      lggLiftG: Number(rawParam1 ?? 0),
      lggLiftB: Number(rawParam2 ?? 0),
      lggLumaOnly: Number(rawParam3 ?? 0),
      lggGammaR: Number(rawParam4 ?? 1),
      lggGammaG: Number(rawParam5 ?? 1),
      lggGammaB: Number(rawParam6 ?? 1),
      lggGainR: Number(rawParam8 ?? 1),
      lggGainG: Number(rawParam9 ?? 1),
      lggGainB: Number(rawParam10 ?? 1),
    };
  } else if (effect === 'strobe-flash') {
    params = {
      strobeRate: Number(rawParam0 ?? 4),
      strobeDuty: Number(rawParam1 ?? 0.5),
      strobeMode: Number(rawParam2 ?? 0),
      strobeTintR: Number(rawParam3 ?? 1),
      strobeTintG: Number(rawParam4 ?? 1),
      strobeTintB: Number(rawParam5 ?? 1),
    };
  } else if (effect === 'blob-track' || effect === 'blob-contour' || effect === 'blob-heatmap') {
    const defaultFlags = effect === 'blob-contour' ? 0 : 7;
    const flags = Number(rawParam5 ?? defaultFlags);
    params = {
      blobThreshold: Number(rawParam0 ?? (effect === 'blob-heatmap' ? 0.2 : effect === 'blob-contour' ? 0.4 : 0.3)),
      blobShape: Number(rawParam1 ?? 0),
      blobColor: Number(rawParam2 ?? (effect === 'blob-contour' ? 1 : 0)),
      blobThickness: Number(rawParam3 ?? (effect === 'blob-track' ? 2 : effect === 'blob-contour' ? 1.5 : 1)),
      blobGridSize: Number(rawParam4 ?? 16),
      blobFlags: flags,
      blobShowCoords: (Math.round(flags) & 1) ? 1 : 0,
      blobShowBBox: (Math.round(flags) & 2) ? 1 : 0,
      blobShowCenter: (Math.round(flags) & 4) ? 1 : 0,
      blobTrailLength: Number(rawParam6 ?? (effect === 'blob-heatmap' ? 0 : effect === 'blob-contour' ? 0.4 : 0.3)),
      blobMinSize: Number(rawParam7 ?? (effect === 'blob-track' ? 0.02 : effect === 'blob-contour' ? 0.5 : 0)),
      blobColorMode: Number(rawParam8 ?? 0),
      blobFixedColorR: Number(rawParam9 ?? 0),
      blobFixedColorG: Number(rawParam10 ?? 1),
      blobFixedColorB: Number(rawParam11 ?? 0.5),
      blobMarkerSize: Number(rawParam12 ?? 1),
      blobBlendMode: Number(rawParam13 ?? 0),
    };
  }
  if (effect === 'noise') {
    params = {
      noiseType: Number(rawParam0 ?? 0),
      noiseMode: Number(rawParam1 ?? 0),
      noiseScale: Number(rawParam2 ?? 1),
      noiseMono: Number(rawParam3 ?? 0),
      noiseShadow: Number(rawParam4 ?? 1),
      noiseMid: Number(rawParam5 ?? 1),
      noiseHigh: Number(rawParam6 ?? 1),
      noiseAnimSpeed: Number(rawParam7 ?? 1),
    };
  }
  if (effect === 'gamma') {
    params = {
      gammaShadows: Number(rawParam0 ?? 1),
      gammaMids: Number(rawParam1 ?? 1),
      gammaHighlights: Number(rawParam2 ?? 1),
      gammaMix: Number(rawParam3 ?? 1),
    };
  }
  if (effect === 'invert') {
    params = {
      invertMode: Number(rawParam0 ?? 0),
      invertThreshold: Number(rawParam1 ?? 0.5),
      invertStrobeRate: Number(rawParam2 ?? 4),
    };
  }
  if (effect === 'posterize') {
    params = {
      posterizeDither: Number(rawParam0 ?? 0),
      posterizeAnimSpeed: Number(rawParam1 ?? 0),
      posterizePalette: Number(rawParam2 ?? 0),
    };
  }
  if (params && Object.values(params).some((value) => !Number.isFinite(value))) return null;
  return {
    effect,
    descriptor,
    amount,
    params,
  };
}

type EffectPassMemo = {
  type: unknown;
  enabled: unknown;
  id: unknown;
  params: unknown;
  keys: string[];
  values: unknown[];
  descriptor: string | null;
  pass: NativeEffectPassRuntime | null;
};

/*
 * Descriptor and parsed pass per effect object. The flush asks for these
 * several times per layer per frame, and building the descriptor string and
 * parsing it back was most of the flush. They are rebuilt when the effect's
 * type, id, enabled flag or params object changes, or when a top-level param
 * value changes in place. Nested values are compared by identity, as
 * cubeLutHandle already does for LUT assets.
 */
const effectPassMemo = new WeakMap<object, EffectPassMemo>();

function sameTopLevelParams(params: unknown, memo: EffectPassMemo): boolean {
  if (!params || typeof params !== 'object') return memo.keys.length === 0;
  const record = params as Record<string, unknown>;
  let index = 0;
  for (const key in record) {
    if (index >= memo.keys.length || memo.keys[index] !== key || memo.values[index] !== record[key]) return false;
    index += 1;
  }
  return index === memo.keys.length;
}

export function memoizedEffectPass(effect: any): EffectPassMemo {
  // Colorama's descriptor carries the live audio level, so it is rebuilt
  // every time, as before.
  const cacheable = !!effect && typeof effect === 'object' &&
    String(effect.type || '').toLowerCase() !== 'colorama';
  const memo = cacheable ? effectPassMemo.get(effect) : undefined;
  if (
    memo &&
    memo.type === effect.type &&
    memo.enabled === effect.enabled &&
    memo.id === effect.id &&
    memo.params === effect.params &&
    sameTopLevelParams(effect.params, memo)
  ) {
    return memo;
  }
  const descriptor = effectToNativeDescriptor(effect);
  const keys: string[] = [];
  const values: unknown[] = [];
  const params = cacheable ? effect.params : null;
  if (params && typeof params === 'object') {
    for (const key in params) {
      keys.push(key);
      values.push(params[key]);
    }
  }
  const next: EffectPassMemo = {
    type: cacheable ? effect.type : undefined,
    enabled: cacheable ? effect.enabled : undefined,
    id: cacheable ? effect.id : undefined,
    params,
    keys,
    values,
    descriptor,
    pass: nativeEffectPassFromDescriptor(descriptor),
  };
  if (cacheable) effectPassMemo.set(effect, next);
  return next;
}

/** The part of an effect pass that shapes its graph (passes, buffers,
 *  bindings): the effect, and for a LUT its table. Everything else only
 *  feeds the pass's uniforms. */
export function nativeEffectPassStructureKey(pass: Pick<NativeEffectPassRuntime, 'effect' | 'params'>): string {
  if (pass.effect === 'custom-fx') {
    // A new shader is a new pipeline.
    const type = String((pass.params as Record<string, unknown> | undefined)?.customFxType ?? '');
    const custom = getCustomEffect(type);
    return `custom-fx#${custom ? customEffectShaderId(custom) : type}`;
  }
  return pass.effect === 'cube-lut' ? `cube-lut#${pass.params?.lutHandle ?? 0}` : pass.effect;
}

/** Per layer: how much of the picture Fill hides, from each side (see noteLayerFit). */
const layerFitInset = new Map<string, number>();

/**
 * Records how a layer's content fit crops its picture, so effects measured
 * from the picture's edges (Edge feather) measure from the edges you see.
 * Fill (code 1) keeps the middle 1/ratio of the width (ratio > 1) or the
 * middle `ratio` of the height: the inset is the hidden margin on each side,
 * positive across x, negative across y.
 */
export function noteLayerFit(layerId: string, fitCode: number, ratio: number): void {
  let inset = 0;
  if (fitCode === 1 && Number.isFinite(ratio) && ratio > 0) inset = ratio > 1 ? 0.5 - 0.5 / ratio : -(0.5 - 0.5 * ratio);
  if (Math.abs(inset) < 1e-4) layerFitInset.delete(layerId);
  else layerFitInset.set(layerId, inset);
}

export function nativeEffectPassesForLayer(layer: Layer): NativeEffectPassRuntime[] | null {
  const enabled = (layer.effects || [])
    .filter((effect: any) => effect && effect.enabled !== false)
    .slice(0, NATIVE_EFFECT_PASS_LIMIT);
  if (!enabled.length) return null;
  const passes = enabled.map((effect: any) => {
    const pass = memoizedEffectPass(effect).pass;
    if (!pass) return null;
    const mix = Number(effect.opacity ?? 1);
    const inset = pass.effect === 'edge-feather' ? layerFitInset.get(layer.id) : undefined;
    const fitted = inset ? { ...pass, params: { ...pass.params, fitInset: inset } } : pass;
    return { ...fitted, mix: Number.isFinite(mix) ? clampNumber(mix, 0, 1) : 1 };
  });
  if (passes.some((effect) => !effect)) return null;
  return passes as NativeEffectPassRuntime[];
}

export function nativeUnsupportedEffectTypes(layer: Pick<Layer, 'effects'>): string[] {
  const unsupported = new Set<string>();
  const rendered = (layer.effects || [])
    .filter(effect => effect && effect.enabled !== false)
    .slice(0, NATIVE_EFFECT_PASS_LIMIT);
  for (const effect of rendered) {
    if (memoizedEffectPass(effect).pass) continue;
    unsupported.add(String(effect.type || 'unknown'));
  }
  return [...unsupported];
}

const QUANTIZE_SCALES = [1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8];

// Runs for every value of every layer on every flush. Round-and-divide gives
// the same double as parsing toFixed's string, at a fraction of the cost.
export function quantizeNative(value: number, digits = 5): number {
  const scale = QUANTIZE_SCALES[digits] ?? 10 ** digits;
  return Math.round((Number.isFinite(value) ? value : 0) * scale) / scale;
}

export interface NativeLayerEdgeEffectsState {
  packed: NativeVec4[][];
  /** Stroke centerline (x px, y px, arc length px, surface scale), y up. */
  outline: NativeVec4[];
  corners: NativeVec4[];
  diagonals: Array<[number, number]>;
  geometry: NativeVec4;
  seed: number;
  bounds: NativeVec4;
  signature: string;
}

/** A layer's rendered edge effects (enabled, capped at EDGE_EFFECT_LIMIT)
 *  with the output-space centerline they are drawn on at this output size. */
export function nativeLayerEdgeEffectsState(
  layer: Pick<Layer, 'id' | 'edgeEffects' | 'layerShape' | 'corners' | 'warpMode' | 'meshGrid'>,
  width: number,
  height: number,
  context?: EdgeEffectContext,
): NativeLayerEdgeEffectsState {
  const payload = nativeEdgeEffectPayload(layer, width, height, context);
  if (!payload) {
    return { packed: [], outline: [], corners: [], diagonals: [], geometry: [0, 0, 0, 0], seed: 0, bounds: [0, 0, 0, 0], signature: 'none' };
  }
  const q = (v: NativeVec4): NativeVec4 => v.map((x) => quantizeNative(x, 4)) as NativeVec4;
  const packed = payload.effects.map((effect) => effect.map(q));
  const outline = payload.outline.map(q);
  const corners = payload.corners.map(q);
  const geometry = q(payload.geometry);
  const bounds = payload.bounds.map((v) => quantizeNative(v)) as NativeVec4;
  return {
    packed,
    outline,
    corners,
    diagonals: payload.diagonals,
    geometry,
    seed: payload.seed,
    bounds,
    signature: [
      packed.flat(2).join(':'),
      outline.flat().join(':'),
      corners.flat().join(':'),
      payload.diagonals.flat().join(':'),
      geometry.join(':'),
      payload.seed,
      bounds.join(':'),
    ].join('|'),
  };
}

export function sameEdgeEffectLayerContext(
  a: EdgeEffectLayerContext | undefined,
  b: EdgeEffectLayerContext | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.count === b.count &&
    a.chase.order === b.chase.order &&
    a.chase.leftToRight === b.chase.leftToRight &&
    a.chase.radial === b.chase.radial &&
    a.groupBounds.length === b.groupBounds.length &&
    a.groupBounds.every((value, index) => value === b.groupBounds[index]);
}

function normalizeCountParam(value: unknown): number | null {
  const n = finiteParam(value);
  if (n === null) return null;
  const count = clampNumber(n, 1000, 1_000_000);
  return clampNumber((Math.log10(count) - 3) / 3, 0, 1);
}

function normalizeRangeParam(value: unknown, min: number, max: number): number | null {
  const n = finiteParam(value);
  if (n === null || max <= min) return null;
  return clampNumber((n - min) / (max - min), 0, 1);
}

function normalizeScaleParam(params: Record<string, any>, shaderId = ''): number {
  const baseSize = finiteParam(params.baseSize);
  if (baseSize !== null) return clampNumber(baseSize / 0.006, 0.18, 4);
  const radius = finiteParam(params.radiusScale);
  if (radius !== null) {
    if (shaderId === 'volumetric-balls') return clampNumber(radius / 0.085, 0.18, 4);
    return clampNumber(radius, 0.18, 4);
  }
  const zoom = finiteParam(params.zoom);
  if (zoom !== null) return clampNumber(zoom, 0.18, 4);
  const distance = finiteParam(params.distance);
  if (distance !== null) return clampNumber(1.45 / Math.max(0.1, distance), 0.18, 4);
  return 1;
}

export function nativeGpuParams(layer: Layer): [number, number, number, number, number, number, number, number] | null {
  if (!hasShaderContent(layer.type) || !layer.gpuLayerContent) return null;
  const content = layer.gpuLayerContent;
  const params = content.params ?? {};
  const shaderId = content.shaderId || 'gpu';
  const normalizedShaderId = String(shaderId).trim().toLowerCase();
  const isVolumetricBalls = normalizedShaderId === 'volumetric-balls';
  const intensity = clampNumber(
    firstFiniteParam(params, ['brightness', 'sunBrightness', 'exposure', 'opacity', 'sphereOpacity'], 1),
    0,
    4,
  );
  const scale = normalizeScaleParam(params, normalizedShaderId);
  const sphereCountDensity = normalizeRangeParam(params.sphereCount, 24, 1200);
  const density =
    (isVolumetricBalls ? sphereCountDensity : null)
    ?? normalizeCountParam(params.particleCount)
    ?? clampNumber(firstFiniteParam(params, ['smokeDensity', 'cloudCoverage', 'starDensity', 'fogDensity', 'density'], 0.5) / 4, 0, 1);
  const rawSpeed = firstFiniteParam(params, ['cloudSpeed', 'autoSpin', 'motionSpeed', 'speed', 'autoRotateY', 'autoRotateX', 'autoRotateZ', 'colorCycleSpeed', 'hueShiftSpeed'], 1);
  const speed = clampNumber(Math.abs(rawSpeed) / 8, 0, 2);
  const palette = hashUnit([
    shaderId,
    params.planet ?? '',
    params.topology ?? '',
    params.mode ?? '',
    params.style ?? '',
    params.colorMode ?? '',
    params.colorMap ?? '',
    params.palette ?? '',
  ].join(':'));
  const variation = clampNumber(
    firstFiniteParam(params, ['radiusVariance', 'ringOpacity', 'cloudThickness', 'fogOpacity', 'materialReflection', 'shimmerStrength'], 0.5)
      / (isVolumetricBalls ? 1 : 2),
    0,
    1,
  );
  const detail = isVolumetricBalls
    ? clampNumber(0.5 + (sphereCountDensity ?? 0.2) * 0.5, 0, 1)
    : clampNumber(
        firstFiniteParam(params, ['ringDetail', 'partnerCount', 'emitterCount', 'shadowSteps', 'gravityWells'], 1) / 16,
        0,
        1,
      );
  const bgOpacity = clampNumber(finiteParam(content.bgOpacity) ?? 1, 0, 1);
  return [
    intensity,
    scale,
    density,
    speed,
    palette,
    variation,
    detail,
    bgOpacity,
  ].map((value) => Number(value.toFixed(4))) as [number, number, number, number, number, number, number, number];
}

export function nativeEffectPassOutputSource(layer: Layer, inputSource: NativeLayerSource): NativeLayerSource {
  return {
    id: `effect-pass:${layer.id}`,
    uri: `native-effect-pass://${layer.id}`,
    sourceType: 'image',
    source: null,
    shouldPrefetch: false,
    shouldPreview: false,
    previewElement: inputSource.previewElement ?? null,
    aspect: nativeLayerSourceAspectHint(inputSource),
  };
}
