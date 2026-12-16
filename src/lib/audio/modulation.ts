import { engineNowMs, renderClockActive, renderClockSeconds } from '../recording/renderClock';
import { launchClockPosition } from '../stores/launchClock';
// Parameter Modulation Engine
// Maps shader uniform parameters to modulation sources (audio bands, BPM, LFO/time)
// Runs each frame, applying modulated values to active VJ clips and mapping layers

import { get } from 'svelte/store';
import { writable } from 'svelte/store';
import { audioStore, type AudioState } from '../stores/audio';
import { getVisualAudioSnapshot } from './visualAudio';
import { vjClipLauncher } from '../stores/vjClipLauncher';
import { musicMotionOwnsParam } from './musicMotionOwned';
import type { ISFInput } from '../isf/parser';

import { modulationHandlers } from './modulationHandlers';
import { LiveFrameWriter, clearLiveValues } from './liveParams';
import { runAsAutomation } from '../stores/historyHooks';
export { registerCompositionModulationHandlers, registerMappingLayerCallbacks } from './modulationHandlers';

import { DEFAULT_MOD, defaultModRange, hasModRange, computeModulatedValue, isAudioDrivenMod, clamp01, legacySignal, type ModSource, type ModTarget, type ParamModulation } from './modulationControls';
import { lfoValue, type LfoShape } from './lfoShape';
import { ModSmoother, isSmoothedSource, resolveModFeel, shapeBand, type ModFeel } from './modSmoothing';
export { DEFAULT_MOD, defaultModRange, hasModRange, computeModulatedValue, isAudioDrivenMod, type ModSource, type ModTarget, type ParamModulation } from './modulationControls';

// Pre-parsed key for hot-path use (avoids split(':') per frame)
interface ParsedModEntry {
  /** The modulation-store key this entry was parsed from. Effect, edge,
   *  GPU and splat params cache their slider base under this key. */
  key: string;
  mod: ParamModulation;
  /** One-shot "put the slider value back" write queued when the user
   *  switches this param to Manual. See queueModRelease. */
  release?: boolean;
  // Special target sentinel — when set, takes precedence over layer/effect
  // routing. 'xfade-value' modulates the global VJ crossfader fader.
  special?: 'xfade-value' | 'composition-effect';
  // Bank tag for layer/effect targets. Default 'A'. Ignored when `special` is set.
  bank: 'A' | 'B';
  /** Which render-graph side this entry writes to. 'vj' or 'mapping'.
   *  Derived from the key prefix at parse time; preferred over the
   *  legacy `modulationHandlers.isMappingLayer(layerIndex)` flag during routing — so
   *  VJ + mapping mods coexist independently regardless of which
   *  workspace the user is currently in. */
  target: ModTarget;
  /** When set (vjc:-prefixed key), the engine searches deck
   *  layerStates for this clip ID at apply-time and writes there.
   *  The `layerIndex` field is a sentinel (-1) in that case — the
   *  clip's deck position is resolved per-frame, so automation
   *  follows the clip wherever the user fires it. */
  clipId?: string;
  layerIndex: number;
  isEffect: boolean;     // true for regular pixel effects (`layer.effects[]`)
  isEdgeEffect: boolean; // true for edge effects (`layer.edgeEffects.effects[]`)
  isGPU: boolean;        // true for GPU shader-layer params (`layer.gpuLayerContent.params[]`)
  isSplat: boolean;      // true for splat / point-cloud content params
  isSvg?: boolean;       // true for SVG layer content params (`layer.svgContent`)
  isModel3d?: boolean;   // true for 3D model content params (`layer.model3dContent`, dotted paths)
  effectId: string;      // '' for shader params
  paramName: string;     // for edge effects this is the nested path, e.g. 'stroke.width'
}

// Key formats — discriminator is the leading token:
//   Bank A shader:  "layerIndex:paramName"                    (legacy / default)
//   Bank A effect:  "layerIndex:fx:effectId:paramName"
//   Bank A edge fx: "layerIndex:edge:effectId:stroke.width"   (nested path)
//   Bank B shader:  "B:layerIndex:paramName"
//   Bank B effect:  "B:layerIndex:fx:effectId:paramName"
//   Bank B edge fx: "B:layerIndex:edge:effectId:stroke.width"
//   Crossfader:     "xfade:value"
export type ModulationMap = Map<string, ParamModulation>;

// Key builders so callers don't hand-craft strings.
//
// Key format:
//   target='vj' + clipId       →  "vjc:CLIPID:paramName"        (per-clip, preferred for VJ)
//   target='vj'      bank='A'   →  "0:paramName"                 (legacy layer-keyed fallback)
//   target='vj'      bank='B'   →  "B:0:paramName"               (legacy layer-keyed)
//   target='mapping'            →  "map:0:paramName"             (no banks in mapping)
//   target='vj'      effect     →  "0:fx:effectId:paramName"
//   target='mapping' effect     →  "map:0:fx:effectId:paramName"
//
// Why clip-keyed (vjc:) for VJ shaders:
// Two different shaders might both expose a param called "speed".
// With layer-keyed mods, picking Auto on shader A's "speed" silently
// activates auto on shader B's "speed" the moment you switch to B
// on the same layer — same key, applies to whichever clip happens
// to be active. The user explicitly flagged this: "we need to use
// the shader as an ID. cant have that." Clip-keyed mods sit on the
// clip itself, dormant when the clip isn't on a deck, live when
// it is. Two different clips on the same layer get independent
// automation profiles.
//
// Mapping mode stays layer-keyed (`map:`): mapping layers are
// stable persistent containers, layer index uniquely identifies
// the shader.
export function modKeyShader(
  layerIndex: number,
  paramName: string,
  bank: 'A' | 'B' = 'A',
  target: ModTarget = 'vj',
  clipId?: string,
): string {
  if (target === 'mapping') return `map:${layerIndex}:${paramName}`;
  if (clipId) return `vjc:${clipId}:${paramName}`;
  return bank === 'B' ? `B:${layerIndex}:${paramName}` : `${layerIndex}:${paramName}`;
}
export function modKeyCompositionEffect(target: ModTarget, effectId: string, paramName: string): string {
  return `comp:${target}:${effectId}:${paramName}`;
}

export function modKeyClipEffect(clipId: string, effectId: string, paramName: string, bank: 'A' | 'B' = 'A'): string {
  return `vjcf:${bank}:${clipId}:${effectId}:${paramName}`;
}

export function modKeyEffect(
  layerIndex: number,
  effectId: string,
  paramName: string,
  bank: 'A' | 'B' = 'A',
  target: ModTarget = 'vj',
): string {
  if (target === 'mapping') return `map:${layerIndex}:fx:${effectId}:${paramName}`;
  return bank === 'B'
    ? `B:${layerIndex}:fx:${effectId}:${paramName}`
    : `${layerIndex}:fx:${effectId}:${paramName}`;
}
/** Edge effects live on `layer.edgeEffects.effects[]` with a nested
 *  shape (e.g. `effect.stroke.width`, `effect.fill.opacity`,
 *  `effect.animation.speed`). The modulation key uses a `:edge:`
 *  segment so the engine can distinguish them from regular pixel
 *  effects and route writes through `project.updateEdgeEffect` with
 *  the right deep-merge instead of the flat `params` updater used by
 *  regular effects. `paramPath` is the dotted nested path
 *  (e.g. `'stroke.width'`). */
export function modKeyEdgeEffect(layerIndex: number, effectId: string, paramPath: string, bank: 'A' | 'B' = 'A', target: ModTarget = 'vj'): string {
  // Edge effects only exist on mapping layers, but the key still
  // honors the target prefix so the engine's parser routes them
  // correctly through the target-aware isMapping check.
  if (target === 'mapping') return `map:${layerIndex}:edge:${effectId}:${paramPath}`;
  return bank === 'B'
    ? `B:${layerIndex}:edge:${effectId}:${paramPath}`
    : `${layerIndex}:edge:${effectId}:${paramPath}`;
}
/** GPU layer params. Mapping-only (no VJ-mode GPU layer surface yet);
 *  layer-keyed because GPU content is stable per-layer (swapping
 *  shaders within the same gpu layer reuses the same modulations
 *  applied to whichever param keys overlap). */
export function modKeyGPU(
  layerIndex: number,
  paramKey: string,
  target: ModTarget = 'mapping',
): string {
  // Format mirrors fx/edge so rebuildParsedCache's existing
  // `parts[cursor + 1] === '...'` branch can pick it up.
  if (target === 'mapping') return `map:${layerIndex}:gpu:${paramKey}`;
  return `${layerIndex}:gpu:${paramKey}`;
}

export function modKeySplat(
  layerIndex: number,
  paramKey: string,
  target: ModTarget = 'mapping',
): string {
  if (target === 'mapping') return `map:${layerIndex}:splat:${paramKey}`;
  return `${layerIndex}:splat:${paramKey}`;
}

/** 3D model content params (`layer.model3dContent`, dotted paths such as
 *  `camera.distance`). Mapping-only, like splat. */
export function modKeyModel3d(layerIndex: number, paramKey: string, target: ModTarget = 'mapping'): string {
  if (target === 'mapping') return `map:${layerIndex}:model3d:${paramKey}`;
  return `${layerIndex}:model3d:${paramKey}`;
}

export function registerModel3dParamRange(layerIndex: number, paramKey: string, min: number, max: number) {
  paramRanges.set(`map:${layerIndex}:model3d:${paramKey}`, { min, max });
}

/** SVG layer content params (`layer.svgContent`). Mapping-only, like splat. */
export function modKeySvg(
  layerIndex: number,
  paramKey: string,
  target: ModTarget = 'mapping',
): string {
  if (target === 'mapping') return `map:${layerIndex}:svg:${paramKey}`;
  return `${layerIndex}:svg:${paramKey}`;
}

export const MOD_KEY_XFADE_VALUE = 'xfade:value';

// Pre-parsed cache rebuilt on store change — avoids per-frame string parsing
let parsedCache: ParsedModEntry[] = [];

// Parameter range registry — stores ISF min/max for shader params to enable clamping.
//
// Key format:
//   "vjc:CLIPID:paramName"   → per-clip VJ ranges (preferred; survives shader swap)
//   "vj:layerIndex:paramName" → legacy layer-keyed VJ ranges
//   "map:layerIndex:paramName" → mapping-mode ranges
//
// Why the namespace prefix: previously the key was just
// "layerIndex:paramName", shared between VJ + mapping. When the user
// opened a mapping shader on layer 0, registerParamRanges cleared
// ALL `0:*` entries — wiping VJ's layer 0 ranges too. The engine
// then fell back to a generic 0..2 span for VJ mods, which mapped
// the slider's actual min/max badly enough that the thumb looked
// frozen at one edge. Namespacing keeps the two mode keyspaces
// isolated so mode switching doesn't clobber the other side.
const paramRanges = new Map<string, { min: number; max: number }>();

// Effect param range registry — same idea for layer effect params.
// Key format: "layerIndex:fx:effectId:paramName"
// Used by the engine to clamp modulated effect values to the slider's
// configured min/max (matches what the LayerPanel inputs enforce).
const effectParamRanges = new Map<string, { min: number; max: number }>();

/** Register the min/max for a single effect param. The LayerPanel calls
 *  this when wiring up a mod-source dropdown so the engine knows how to
 *  clamp the modulated output. Safe to call repeatedly for the same key
 *  (just overwrites). */
export function registerEffectParamRange(
  layerIndex: number,
  effectId: string,
  paramName: string,
  min: number,
  max: number,
  clipId?: string,
) {
  if (clipId) effectParamRanges.set(`clip:${clipId}:fx:${effectId}:${paramName}`, { min, max });
  effectParamRanges.set(`${layerIndex}:fx:${effectId}:${paramName}`, { min, max });
}

/** Register the min/max for a GPU shader-layer param. Called by the
 *  param-row component when wiring its mod source dropdown so the
 *  engine can clamp modulated values into the schema's natural range. */
export function registerGPUParamRange(
  layerIndex: number,
  paramKey: string,
  min: number,
  max: number,
) {
  paramRanges.set(`map:${layerIndex}:gpu:${paramKey}`, { min, max });
}

export function registerSplatParamRange(
  layerIndex: number,
  paramKey: string,
  min: number,
  max: number,
) {
  paramRanges.set(`map:${layerIndex}:splat:${paramKey}`, { min, max });
}

export function registerSvgParamRange(
  layerIndex: number,
  paramKey: string,
  min: number,
  max: number,
) {
  paramRanges.set(`map:${layerIndex}:svg:${paramKey}`, { min, max });
}

/** Drop every GPU-range entry for a layer. Call when the layer's
 *  shader id changes (different shader = different param set). */
export function clearGPUParamRanges(layerIndex: number) {
  const prefix = `map:${layerIndex}:gpu:`;
  for (const key of paramRanges.keys()) {
    if (key.startsWith(prefix)) paramRanges.delete(key);
  }
}

/** Drop every effect-range entry for a layer. Call when the layer's
 *  effects list churns (effect removed, layer deleted) so stale ranges
 *  don't survive into unrelated effects that happen to reuse the index. */
export function clearEffectParamRanges(layerIndex: number) {
  const aPrefix = `${layerIndex}:fx:`;
  for (const key of effectParamRanges.keys()) {
    if (key.startsWith(aPrefix)) effectParamRanges.delete(key);
  }
}

// Edge-effect param range registry — separate map keyed by the dotted
// path so `stroke.width` and `fill.opacity` don't collide with any
// regular effect named "stroke" or "fill". Same engine semantics:
// modulation output is clamped to (min,max) before being written back.
const edgeEffectParamRanges = new Map<string, { min: number; max: number }>();

export function registerEdgeEffectParamRange(
  layerIndex: number,
  effectId: string,
  paramPath: string,
  min: number,
  max: number,
) {
  edgeEffectParamRanges.set(`${layerIndex}:edge:${effectId}:${paramPath}`, { min, max });
}

export function clearEdgeEffectParamRanges(layerIndex: number) {
  const prefix = `${layerIndex}:edge:`;
  for (const key of edgeEffectParamRanges.keys()) {
    if (key.startsWith(prefix)) edgeEffectParamRanges.delete(key);
  }
}

// Last modulated values — for UI ghost indicator display
const lastModulatedValues = new Map<string, number>();
/** This frame's values, handed to the frame sync and the panels. */
const live = new LiveFrameWriter('mod');

// Base values — the user's manual slider position, never overwritten by modulation.
// Without this, the modulation engine would read its own output as next frame's input,
// creating a runaway feedback loop where values drift to min/max and stick.
// Key format: "layerIndex:paramName"
const baseValues = new Map<string, number>();

/** Register ISF parameter ranges for a layer so modulation can clamp correctly */
/** Register the ISF min/max for a shader's params under a namespaced
 *  key so VJ + mapping ranges don't clobber each other on mode
 *  switch. When clipId is provided, ranges go under `vjc:CLIPID:`
 *  (preferred for VJ — survives shader swap on the same layer).
 *  Otherwise falls back to legacy `vj:layerIndex:` or `map:layerIndex:`
 *  depending on target. */
export function registerParamRanges(layerIndex: number, inputs: ISFInput[], target: ModTarget = 'vj', clipId?: string) {
  const prefix = clipId ? `vjc:${clipId}:` : (target === 'mapping' ? `map:${layerIndex}:` : `vj:${layerIndex}:`);
  // Clear only THIS namespace's old keys — leaves other modes' /
  // other clips' ranges untouched.
  for (const key of paramRanges.keys()) {
    if (key.startsWith(prefix)) paramRanges.delete(key);
  }
  for (const input of inputs) {
    if (input.TYPE === 'float' || input.TYPE === 'long' || input.TYPE === 'event') {
      paramRanges.set(`${prefix}${input.NAME}`, {
        min: input.MIN ?? 0,
        max: input.MAX ?? 1,
      });
    }
  }
}

/** Get the last computed modulated value for a param (for UI ghost indicators) */
export function getModulatedValue(layerIndex: number, paramName: string): number | null {
  return lastModulatedValues.get(`${layerIndex}:${paramName}`) ?? null;
}

/** Clear all modulated value cache entries for a layer (sweeps BOTH banks) */
export function clearModulatedValues(layerIndex: number) {
  const aPrefix = `A:${layerIndex}:`;
  const bPrefix = `B:${layerIndex}:`;
  const legacy = `${layerIndex}:`;
  for (const key of lastModulatedValues.keys()) {
    if (key.startsWith(aPrefix) || key.startsWith(bPrefix) || key.startsWith(legacy)) {
      lastModulatedValues.delete(key);
    }
  }
}

/** Set the base (manual slider) value for a parameter — called when user moves a slider */
export function setBaseValue(layerIndex: number, paramName: string, value: number, bank: 'A' | 'B' = 'A') {
  baseValues.set(`${bank}:${layerIndex}:${paramName}`, value);
}

/** Clear all base values for a layer (sweeps BOTH banks) — call on shader/clip switch */
export function clearBaseValues(layerIndex: number) {
  const aPrefix = `A:${layerIndex}:`;
  const bPrefix = `B:${layerIndex}:`;
  const legacy = `${layerIndex}:`;
  for (const key of baseValues.keys()) {
    if (key.startsWith(aPrefix) || key.startsWith(bPrefix) || key.startsWith(legacy)) {
      baseValues.delete(key);
    }
  }
}

/** One-shot writes that put a param back on its slider value after the
 *  user switches it to Manual. Drained by the engine's next frame. */
let releaseQueue: ParsedModEntry[] = [];

/** Forget the cached slider base and ghost value for one cache key, so
 *  the next modulation on that param starts from the slider as it is then. */
function forgetModCache(cacheKey: string) {
  baseValues.delete(cacheKey);
  lastModulatedValues.delete(cacheKey);
}

/** Called by the store when a param goes back to Manual: queue a write
 *  of its slider base (the engine forgets the cache after writing it).
 *  Without this the param froze at whatever the last modulated frame
 *  wrote, and the stale base survived into the next assignment — the
 *  "slider at 0 but audio still starts from 25" report. */
function queueModRelease(key: string, previous: ParamModulation | undefined) {
  releaseQueue = releaseQueue.filter(entry => entry.key !== key);
  if (!previous || previous.source === 'manual' || previous.source === 'auto') {
    forgetModCache(key);
    return;
  }
  const entry = parseModKey(key, previous);
  if (!entry || entry.special === 'xfade-value') {
    forgetModCache(key);
    return;
  }
  releaseQueue.push({ ...entry, release: true });
  // The engine may be idle (or about to stop because the map is now
  // empty); it needs one more frame to write the release. Deferred: this
  // runs inside the store update, and start() ticks synchronously.
  queueMicrotask(() => {
    if (releaseQueue.length > 0 && !modulationEngine.running) modulationEngine.start();
  });
}

/** Drop every cached base / ghost value and pending release. */
function resetModCaches() {
  modSmoother.clear();
  baseValues.clear();
  lastModulatedValues.clear();
  releaseQueue = [];
  parkedMappingMods.clear();
}

// ─── Mapping layers that move ──────────────────────────────────────────
// Mapping modulation is keyed by layer position (`map:<index>:…`). When
// layers are added, removed or reordered the keys move with their layers,
// so a modulation stays on the layer it was put on. A removed layer's
// entries are parked by layer id and come back if the layer does (undo).

const MAP_KEY = /^map:(\d+):/;
const parkedMappingMods = new Map<string, Array<[string, ParamModulation]>>();

/** Old index → new index (null: the layer is gone), for the layers that moved. */
function mappingMoves(before: readonly string[], after: readonly string[]): Map<number, number | null> {
  const at = new Map(after.map((id, i) => [id, i]));
  const moves = new Map<number, number | null>();
  before.forEach((id, i) => {
    const j = at.get(id);
    if (j !== i) moves.set(i, j ?? null);
  });
  return moves;
}

/** Move `map:<index>:` keys of a cache along with their layers. */
function moveMappingCacheKeys<T>(cache: Map<string, T>, moves: Map<number, number | null>) {
  const moved: Array<[string, T]> = [];
  for (const [key, value] of cache) {
    const m = MAP_KEY.exec(key);
    if (!m || !moves.has(Number(m[1]))) continue;
    cache.delete(key);
    const to = moves.get(Number(m[1]));
    if (to !== null && to !== undefined) moved.push([`map:${to}:${key.slice(m[0].length)}`, value]);
  }
  for (const [key, value] of moved) cache.set(key, value);
}

/** A param was (re)assigned a source before a pending release ran: keep
 *  its base, drop the release. */
function cancelModRelease(key: string) {
  if (releaseQueue.length) releaseQueue = releaseQueue.filter(entry => entry.key !== key);
}

/**
 * The user moved a modulated param's slider: make that the new base, so
 * the modulation (and a later switch back to Manual) follows it. `key` is
 * the modulation-store key of an effect, edge, GPU, splat, clip-effect or
 * composition-effect param. Shader params keep using `setBaseValue`.
 */
export function setModulationBase(key: string, value: number) {
  if (!Number.isFinite(value)) return;
  const mod = get(modulationStore).get(key);
  if (mod?.clipEffect || mod?.compositionEffect) {
    modulationStore.update(map => {
      const current = map.get(key);
      if (!current) return map;
      const next = new Map(map);
      next.set(key, current.clipEffect
        ? { ...current, clipEffect: { ...current.clipEffect, base: value } }
        : { ...current, compositionEffect: { ...current.compositionEffect!, base: value } });
      return next;
    });
  }
  baseValues.set(key, value);
}

/** Read the cached base for a modulation-store key (tests / UI). */
export function getModulationBase(key: string): number | undefined {
  const mod = get(modulationStore).get(key);
  return mod?.clipEffect?.base ?? mod?.compositionEffect?.base ?? baseValues.get(key);
}

/**
 * Range-mode slider drag: the slider sets where the param rests when the
 * source is silent — Min normally, Max when inverted — pushing the other
 * end along if the slider crosses it. `frac` is the slider as a 0..1
 * fraction of the param's range.
 */
export function rangeWithRestAt(mod: Pick<ParamModulation, 'invert' | 'rangeMin' | 'rangeMax'>, frac: number): { rangeMin: number; rangeMax: number } {
  const f = clamp01(frac);
  const lo = mod.rangeMin ?? 0;
  const hi = mod.rangeMax ?? 1;
  return mod.invert
    ? { rangeMin: Math.min(lo, f), rangeMax: f }
    : { rangeMin: f, rangeMax: Math.max(hi, f) };
}

/** Parse one store key into the engine's routing entry (null = unroutable). */
function parseModKey(key: string, mod: ParamModulation): ParsedModEntry | null {
  const withKey = (entry: Omit<ParsedModEntry, 'key'>): ParsedModEntry => ({ ...entry, key });
  const parts = key.split(':');

  if (parts[0] === 'comp') {
    if (!['vj', 'mapping'].includes(parts[1]) || parts.length < 4) return null;
    return withKey({ mod, bank: 'A', target: parts[1] as ModTarget, special: 'composition-effect',
      layerIndex: -1, isEffect: true, isEdgeEffect: false, isGPU: false, isSplat: false,
      effectId: parts[2], paramName: parts.slice(3).join(':') });
  }

  // Special: crossfader value target
  if (parts[0] === 'xfade' && parts[1] === 'value') {
    return withKey({
      mod,
      special: 'xfade-value',
      bank: 'A',
      target: 'vj',
      layerIndex: -1,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      effectId: '',
      paramName: '',
    });
  }

  // Target prefix detection:
  //   "vjc:CLIPID:..." → vj target, clip-keyed (preferred)
  //   "map:..."        → mapping target (no banks)
  //   "B:..."          → vj target, Bank B
  //   otherwise        → vj target, Bank A (legacy layer-keyed)
  let target: ModTarget = 'vj';
  let bank: 'A' | 'B' = 'A';
  let cursor = 0;
  if (parts[0] === 'vjcf') {
    if (!['A', 'B'].includes(parts[1]) || parts.length < 5) return null;
    return withKey({ mod, bank: parts[1] as 'A' | 'B', target: 'vj', clipId: parts[2],
      layerIndex: -1, isEffect: true, isEdgeEffect: false, isGPU: false, isSplat: false,
      effectId: parts[3], paramName: parts.slice(4).join(':') });
  }
  if (parts[0] === 'vjc') {
    // vjc:CLIPID:paramName  — layerIndex is resolved per-frame by
    // searching deck layerStates for the clip ID. paramName can
    // include colons (rare but possible) so rejoin everything
    // after the clipId.
    return withKey({
      mod,
      bank: 'A',
      target: 'vj',
      clipId: parts[1],
      layerIndex: -1,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      effectId: '',
      paramName: parts.slice(2).join(':'),
    });
  }
  if (parts[0] === 'map') {
    target = 'mapping';
    cursor = 1;
  } else if (parts[0] === 'B') {
    bank = 'B';
    cursor = 1;
  }

  const layerIndex = parseInt(parts[cursor], 10);
  if (isNaN(layerIndex)) return null;

  if (parts[cursor + 1] === 'fx') {
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: true,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      effectId: parts[cursor + 2],
      paramName: parts[cursor + 3],
    });
  } else if (parts[cursor + 1] === 'edge') {
    // Edge effect path may contain dots (`stroke.width`) — rejoin
    // anything after the effect id so the nested path is preserved
    // intact. Splitting was on `:` only, so dots in paramName are safe.
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: true,
      isGPU: false,
      isSplat: false,
      effectId: parts[cursor + 2],
      paramName: parts.slice(cursor + 3).join(':'),
    });
  } else if (parts[cursor + 1] === 'gpu') {
    // GPU shader-layer param: map:N:gpu:paramKey (mapping-only).
    // paramKey may contain colons in theory, rejoin to preserve.
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: true,
      isSplat: false,
      effectId: '',
      paramName: parts.slice(cursor + 2).join(':'),
    });
  } else if (parts[cursor + 1] === 'splat') {
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: true,
      effectId: '',
      paramName: parts.slice(cursor + 2).join(':'),
    });
  } else if (parts[cursor + 1] === 'model3d') {
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      isModel3d: true,
      effectId: '',
      paramName: parts.slice(cursor + 2).join(':'),
    });
  } else if (parts[cursor + 1] === 'svg') {
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      isSvg: true,
      effectId: '',
      paramName: parts.slice(cursor + 2).join(':'),
    });
  } else {
    return withKey({
      mod,
      bank,
      target,
      layerIndex,
      isEffect: false,
      isEdgeEffect: false,
      isGPU: false,
      isSplat: false,
      effectId: '',
      paramName: parts[cursor + 1],
    });
  }
}

function rebuildParsedCache(map: ModulationMap) {
  parsedCache = [];
  for (const [key, mod] of map) {
    const entry = parseModKey(key, mod);
    if (entry) parsedCache.push(entry);
  }
}

// Store for modulation assignments
function createModulationStore() {
  const { subscribe, update, set } = writable<ModulationMap>(new Map());

  // Rebuild parsed cache whenever store changes. ALSO auto-start
  // the modulation engine when there are mods to apply — previously
  // the engine only started when audio.isActive flipped true, which
  // froze pure-auto modulations indefinitely (they don't need
  // audio). Triggering on parsedCache > 0 makes the engine pick up
  // any mod regardless of source.
  subscribe(map => {
    rebuildParsedCache(map);
    // Any store change is a chance to re-baseline the dt clock so
    // the next applyModulations() doesn't compute a freak dt against
    // a long-stale lastApplyTimeSec from a previous mode's session.
    // Without this the first tick after a mode switch can clamp dt
    // to 0 and the playhead appears paused for a moment.
    //
    // Both engine calls are gated on parsedCache.length > 0 because
    // svelte writable invokes the subscriber synchronously with the
    // initial empty map BEFORE `modulationEngine` is declared below
    // — touching the const at that point would throw a TDZ
    // ReferenceError. On the initial empty fire we have no work to
    // do anyway.
    if (parsedCache.length > 0) {
      modulationEngine.resetDtBaseline();
      if (!modulationEngine.running) {
        modulationEngine.start();
      }
    }
  });

  /** Bookkeeping shared by every set* path: going to Manual queues the
   *  "back to the slider" write and drops the cached base; assigning a
   *  source keeps the base (it tracks the slider) and cancels a pending
   *  release. */
  function noteAssignment(key: string, next: ParamModulation) {
    if (next.source === 'manual') queueModRelease(key, get({ subscribe }).get(key));
    else cancelModRelease(key);
  }

  return {
    subscribe,
    /** Raw map update — used by setModulationBase for descriptor bases. */
    update,

    /** Set modulation for a specific layer+param (shader). When
     *  clipId is provided for a VJ target, the mod is stored under
     *  a per-clip (vjc:) key — survives clip switching, doesn't
     *  bleed across shaders with the same param name. */
    setModulation(layerIndex: number, paramName: string, mod: ParamModulation, bank: 'A' | 'B' = 'A', target?: ModTarget, clipId?: string) {
      const t = target ?? mod.target ?? 'vj';
      const stored: ParamModulation = { ...mod, target: t };
      update(map => {
        const newMap = new Map(map);
        const key = modKeyShader(layerIndex, paramName, bank, t, clipId);
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    /** Get modulation for a specific layer+param (shader). */
    getModulation(layerIndex: number, paramName: string, bank: 'A' | 'B' = 'A', target: ModTarget = 'vj', clipId?: string): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeyShader(layerIndex, paramName, bank, target, clipId));
    },

    /** Set modulation for an effect parameter. Target defaults to
     *  'vj' for back-compat with callers that haven't been updated,
     *  but mapping-mode UI (EffectParamRow et al.) passes 'mapping'
     *  so the engine routes through the mapping updater instead of
     *  the VJ deck updater. The `target` field on the stored mod is
     *  stamped to match the key prefix so engine routing stays in
     *  sync. */
    setCompositionEffectModulation(target: ModTarget, effectId: string, paramName: string, mod: ParamModulation, range: { base: number; min: number; max: number }) {
      const key = modKeyCompositionEffect(target, effectId, paramName);
      noteAssignment(key, mod);
      update(map => {
        const next = new Map(map);
        if (mod.source === 'manual') next.delete(key);
        else next.set(key, { ...mod, target, compositionEffect: map.get(key)?.compositionEffect ?? { ...range } });
        return next;
      });
    },

    setClipEffectModulation(clipId: string, effectId: string, paramName: string, mod: ParamModulation, bank: 'A' | 'B' = 'A') {
      const key = modKeyClipEffect(clipId, effectId, paramName, bank);
      const existing = get({ subscribe }).get(key);
      noteAssignment(key, mod);
      if (!existing && mod.source !== 'manual') forgetModCache(key);
      let descriptor = existing?.clipEffect;
      if (!descriptor && mod.source !== 'manual') {
        const state = get(vjClipLauncher);
        const rows = bank === 'A' ? state.layerStates : state.bankBLayerStates;
        const clip = rows.find(row => row.activeClip?.id === clipId)?.activeClip;
        const params = clip?.effects?.find(effect => effect.id === effectId)?.params as Record<string, unknown> | undefined;
        const base = params?.[paramName];
        const range = effectParamRanges.get(`clip:${clipId}:fx:${effectId}:${paramName}`);
        if (typeof base === 'number' && Number.isFinite(base)) descriptor = { base, min: range?.min ?? 0, max: range?.max ?? 1 };
      }
      update(map => {
        const next = new Map(map);
        if (mod.source === 'manual') next.delete(key);
        else next.set(key, { ...mod, target: 'vj', clipEffect: descriptor });
        return next;
      });
    },

    setEffectModulation(layerIndex: number, effectId: string, paramName: string, mod: ParamModulation, bank: 'A' | 'B' = 'A', target?: ModTarget) {
      const t = target ?? mod.target ?? 'vj';
      const stored: ParamModulation = { ...mod, target: t };
      update(map => {
        const newMap = new Map(map);
        const key = modKeyEffect(layerIndex, effectId, paramName, bank, t);
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    /** Get modulation for an effect parameter. */
    getEffectModulation(layerIndex: number, effectId: string, paramName: string, bank: 'A' | 'B' = 'A', target: ModTarget = 'vj'): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeyEffect(layerIndex, effectId, paramName, bank, target));
    },

    /** Set modulation on an edge-effect param. `paramPath` is the
     *  dotted nested path (e.g. `'stroke.width'`, `'fill.opacity'`).
     *  Bank A only — edge effects don't participate in VJ A/B banking.
     *  Target defaults to 'mapping' since edge effects only live on
     *  mapping layers; engine routing needs the map: prefix so it
     *  goes through modulationHandlers.mappingEdgeEffectUpdater. */
    setEdgeEffectModulation(layerIndex: number, effectId: string, paramPath: string, mod: ParamModulation, target: ModTarget = 'mapping') {
      const stored: ParamModulation = { ...mod, target };
      update(map => {
        const newMap = new Map(map);
        const key = modKeyEdgeEffect(layerIndex, effectId, paramPath, 'A', target);
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    /** Get modulation for an edge-effect param. */
    getEdgeEffectModulation(layerIndex: number, effectId: string, paramPath: string, target: ModTarget = 'mapping'): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeyEdgeEffect(layerIndex, effectId, paramPath, 'A', target));
    },

    /** Set modulation on a GPU shader-layer param. Mapping-only —
     *  there's no VJ-mode GPU surface yet. Stamps `target='mapping'`
     *  on the stored mod so the engine routes through the gpu updater. */
    setGPUParamModulation(layerIndex: number, paramKey: string, mod: ParamModulation) {
      const stored: ParamModulation = { ...mod, target: 'mapping' };
      update(map => {
        const newMap = new Map(map);
        const key = modKeyGPU(layerIndex, paramKey, 'mapping');
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    /** Get modulation for a GPU shader-layer param. */
    getGPUParamModulation(layerIndex: number, paramKey: string): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeyGPU(layerIndex, paramKey, 'mapping'));
    },

    setSplatParamModulation(layerIndex: number, paramKey: string, mod: ParamModulation) {
      const stored: ParamModulation = { ...mod, target: 'mapping' };
      update(map => {
        const newMap = new Map(map);
        const key = modKeySplat(layerIndex, paramKey, 'mapping');
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    getSplatParamModulation(layerIndex: number, paramKey: string): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeySplat(layerIndex, paramKey, 'mapping'));
    },

    /** Set modulation on a 3D model content param (dotted path). Mapping-only, like splat. */
    setModel3dParamModulation(layerIndex: number, paramKey: string, mod: ParamModulation) {
      const stored: ParamModulation = { ...mod, target: 'mapping' };
      update(map => {
        const newMap = new Map(map);
        const key = modKeyModel3d(layerIndex, paramKey, 'mapping');
        noteAssignment(key, stored);
        if (stored.source === 'manual') newMap.delete(key);
        else newMap.set(key, stored);
        return newMap;
      });
    },

    /** Set modulation on an SVG layer content param. Mapping-only, like splat. */
    setSvgParamModulation(layerIndex: number, paramKey: string, mod: ParamModulation) {
      const stored: ParamModulation = { ...mod, target: 'mapping' };
      update(map => {
        const newMap = new Map(map);
        const key = modKeySvg(layerIndex, paramKey, 'mapping');
        noteAssignment(key, stored);
        if (stored.source === 'manual') {
          newMap.delete(key);
        } else {
          newMap.set(key, stored);
        }
        return newMap;
      });
    },

    getSvgParamModulation(layerIndex: number, paramKey: string): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(modKeySvg(layerIndex, paramKey, 'mapping'));
    },

    /** Set modulation on the global VJ A/B crossfader value (0..1).
     * Source signal drives the fader directly — useful for audio-driven
     * auto-mixing (e.g. kick drum → snap to Deck A). */
    setCrossfaderModulation(mod: ParamModulation) {
      update(map => {
        const newMap = new Map(map);
        if (mod.source === 'manual') {
          newMap.delete(MOD_KEY_XFADE_VALUE);
        } else {
          newMap.set(MOD_KEY_XFADE_VALUE, mod);
        }
        return newMap;
      });
    },

    /** Get the crossfader-value modulation (or undefined if manual). */
    getCrossfaderModulation(): ParamModulation | undefined {
      const map = get({ subscribe });
      return map.get(MOD_KEY_XFADE_VALUE);
    },

    /** Remove all modulations for a layer (sweeps BOTH banks). Also
     *  purges the per-key base-value and last-modulated-value caches so
     *  the next modulation assignment on this layer captures a fresh
     *  base — without this, callers had to remember to call
     *  clearBaseValues + clearModulatedValues themselves and most don't. */
    clearLayer(layerIndex: number) {
      update(map => {
        const newMap = new Map(map);
        const aPrefix = `${layerIndex}:`;
        const bPrefix = `B:${layerIndex}:`;
        for (const key of map.keys()) {
          if (key.startsWith(bPrefix)) {
            newMap.delete(key);
          } else if (key.startsWith(aPrefix) && !key.startsWith('B:')) {
            // Match bare-layer (Bank A legacy format) without picking up
            // partial matches like "10:..." when clearing layer 1.
            const next = key[aPrefix.length];
            if (next !== undefined) newMap.delete(key);
          }
        }
        return newMap;
      });
      // Helper-cache cleanup — same prefix logic as the cache helpers
      // exported below. Without this, stale base values cause modulation
      // to "snap to the wrong slider position" on re-assignment.
      clearBaseValues(layerIndex);
      clearModulatedValues(layerIndex);
    },

    /** Mapping layers were added, removed or reordered (`before` and
     *  `after` are the layer ids in order): their modulations move with them. */
    followMappingLayers(before: readonly string[], after: readonly string[]) {
      const moves = mappingMoves(before, after);
      const returning = after.filter((id) => parkedMappingMods.has(id));
      if (moves.size === 0 && returning.length === 0) return;
      update(map => {
        const next = new Map<string, ParamModulation>();
        for (const [key, mod] of map) {
          const m = MAP_KEY.exec(key);
          const from = m ? Number(m[1]) : -1;
          if (!m || !moves.has(from)) {
            next.set(key, mod);
            continue;
          }
          const to = moves.get(from);
          const rest = key.slice(m[0].length);
          if (to === null || to === undefined) {
            const id = before[from];
            parkedMappingMods.set(id, [...(parkedMappingMods.get(id) ?? []), [rest, mod]]);
          } else {
            next.set(`map:${to}:${rest}`, mod);
          }
        }
        for (const id of returning) {
          const index = after.indexOf(id);
          for (const [rest, mod] of parkedMappingMods.get(id) ?? []) next.set(`map:${index}:${rest}`, mod);
          parkedMappingMods.delete(id);
        }
        return next;
      });
      moveMappingCacheKeys(baseValues, moves);
      moveMappingCacheKeys(lastModulatedValues, moves);
      moveMappingCacheKeys(paramRanges, moves);
      releaseQueue = releaseQueue.filter((entry) => {
        const m = MAP_KEY.exec(entry.key);
        return !m || !moves.has(Number(m[1]));
      });
    },

    /** Clear everything — including the crossfader entry and the
     *  per-param slider bases, so a new project starts clean. */
    clearAll() {
      resetModCaches();
      set(new Map());
    },

    /** Replace the entire modulation map with one rebuilt from raw
     *  `[key, ParamModulation]` entries. Used by project import — the
     *  exporter dumps the raw map verbatim, so import has to feed the
     *  raw keys back in (NOT re-parse them through setModulation, which
     *  would re-encode and mangle multi-prefix keys like
     *  `B:N:fx:eff:param` or `xfade:value`). */
    bulkLoad(entries: Array<{ key: string; mod: ParamModulation }>, options: { resetCaches?: boolean } = {}) {
      // Project import resets the cached slider bases (the new project's
      // sliders are the truth). Output-window sync must NOT: it bulk-loads
      // on every edit and would re-capture already-modulated values.
      if (options.resetCaches) resetModCaches();
      else parkedMappingMods.clear();
      const m = new Map<string, ParamModulation>();
      for (const { key, mod } of entries) {
        if (typeof key === 'string' && key.length > 0 && mod) m.set(key, mod);
      }
      set(m);
    },
  };
}

export const modulationStore = createModulationStore();

// ─── Shared helpers (used by VJModePanel, MediaTray, SynthVision) ───

/** Set or clear a shader param's modulation source. Starts engine
 *  if needed. `target` says which render-graph side this
 *  modulation drives — 'vj' for clip-bound shaders, 'mapping' for
 *  mapping-layer shaders. Each UI panel passes its own target so
 *  VJ and mapping mods coexist in the store under separate keys. */
export function setParamModSource(
  layerIndex: number,
  paramName: string,
  source: ModSource,
  bank: 'A' | 'B' = 'A',
  target: ModTarget = 'vj',
  clipId?: string,
  /** The param's slider value and natural range. When given, a brand-new
   *  modulation starts with a Min / Max range (see defaultModRange). */
  seed?: { value: number; min: number; max: number },
) {
  if (source === 'manual') {
    modulationStore.setModulation(layerIndex, paramName, { source: 'manual', target, ...DEFAULT_MOD }, bank, target, clipId);
  } else {
    const existing = modulationStore.getModulation(layerIndex, paramName, bank, target, clipId);
    // For 'auto' source, seed the playhead fields if the existing
    // mod doesn't have them (e.g. user is switching from 'manual'
    // straight to 'auto'). Without these defaults the engine would
    // tick with autoSpeedHz=undefined and the param would freeze.
    const isAuto = source === 'auto';
    // Keep an existing range when only the band / shape changes; seed one
    // for a fresh assignment when the panel told us the param's range.
    const range = existing && hasModRange(existing)
      ? { rangeMin: existing.rangeMin, rangeMax: existing.rangeMax }
      : !existing && seed && !isAuto ? defaultModRange(seed.value, seed.min, seed.max) : {};
    modulationStore.setModulation(layerIndex, paramName, {
      ...range,
      source,
      target,
      amount: existing?.amount ?? DEFAULT_MOD.amount,
      speed: existing?.speed ?? DEFAULT_MOD.speed,
      invert: existing?.invert ?? DEFAULT_MOD.invert,
      // Carry over auto-fields when the mod was already in auto
      // mode, otherwise seed from DEFAULT_MOD. autoPlaying defaults
      // true so picking "Auto" immediately starts the sweep — user
      // can hit pause if they want to dial in min/max first.
      autoPhase: existing?.autoPhase ?? DEFAULT_MOD.autoPhase,
      autoMode: existing?.autoMode ?? DEFAULT_MOD.autoMode,
      autoSpeedHz: existing?.autoSpeedHz ?? DEFAULT_MOD.autoSpeedHz,
      autoMin: existing?.autoMin ?? DEFAULT_MOD.autoMin,
      autoMax: existing?.autoMax ?? DEFAULT_MOD.autoMax,
      // Picking "Auto" from the dropdown always starts the playhead
      // in PLAYING state — the user is asking for animation, not
      // re-establishing a previously-paused config. They can pause
      // via the button afterwards if they want. Previously we
      // carried over `existing?.autoPlaying` which made a paused
      // mod from a prior session re-open paused; the user reported
      // this as "i have to click pause then play to get it to work".
      autoPlaying: isAuto ? true : DEFAULT_MOD.autoPlaying,
    }, bank, target, clipId);
  }
  if (source !== 'manual' && !modulationEngine.running) {
    modulationEngine.start();
  }
}

/** Merge a partial update into an existing shader-param modulation.
 *  MUST be called with the same (bank, target, clipId) addressing the
 *  mod was created with — a clip-keyed (vjc:) mod is invisible to a
 *  layer-keyed lookup and vice versa. The old amount/speed setters
 *  hardcoded the layer-keyed vj lookup, which made the VJ panel's
 *  Depth/Speed sliders (clip-keyed) and MediaTray's depth slider
 *  (mapping-keyed) silent no-ops. */
export function updateParamMod(
  layerIndex: number,
  paramName: string,
  patch: Partial<ParamModulation>,
  bank: 'A' | 'B' = 'A',
  target: ModTarget = 'vj',
  clipId?: string,
) {
  const existing = modulationStore.getModulation(layerIndex, paramName, bank, target, clipId);
  if (existing) {
    modulationStore.setModulation(layerIndex, paramName, { ...existing, ...patch }, bank, target, clipId);
  }
}

/** Update modulation depth for a shader param */
export function setParamModAmount(layerIndex: number, paramName: string, amount: number, bank: 'A' | 'B' = 'A', target: ModTarget = 'vj', clipId?: string) {
  updateParamMod(layerIndex, paramName, { amount }, bank, target, clipId);
}

/** Update LFO speed for a shader param */
export function setParamModSpeed(layerIndex: number, paramName: string, speed: number, bank: 'A' | 'B' = 'A', target: ModTarget = 'vj', clipId?: string) {
  updateParamMod(layerIndex, paramName, { speed }, bank, target, clipId);
}

/** Convenience: set/clear crossfader modulation source. Mirrors setParamModSource. */
export function setCrossfaderModSource(source: ModSource) {
  if (source === 'manual') {
    modulationStore.setCrossfaderModulation({ source: 'manual', ...DEFAULT_MOD });
  } else {
    const existing = modulationStore.getCrossfaderModulation();
    modulationStore.setCrossfaderModulation({
      source,
      amount: existing?.amount ?? DEFAULT_MOD.amount,
      speed: existing?.speed ?? DEFAULT_MOD.speed,
      invert: existing?.invert ?? DEFAULT_MOD.invert,
      bpmSync: existing?.bpmSync ?? DEFAULT_MOD.bpmSync,
    });
  }
  if (source !== 'manual' && !modulationEngine.running) {
    modulationEngine.start();
  }
}

/** Per-modulation followers (modSmoothing.ts): the feel stage between source and param. */
const modSmoother = new ModSmoother();

// Modulation engine - runs each frame
class ModulationEngine {
  private animFrameId: number | null = null;
  private isRunning = false;
  private startTime = 0;

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.startTime = performance.now();
    // Reset the dt-history reference too, otherwise after a stop /
    // start cycle the new session's `now` (which starts back near 0
    // because startTime was just reset) appears to go BACKWARDS
    // relative to lastApplyTimeSec from the old session, making dt
    // clamp to 0 for many seconds. That manifests as auto-mods
    // looking "stuck" right after a re-trigger.
    this.lastApplyTimeSec = 0;
    this.tick();
  }

  stop() {
    this.isRunning = false;
    this.lastApplyTimeSec = 0;
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    // Its values go with it: the stored ones (the bases) show again.
    clearLiveValues('mod');
  }

  /** External signal — called by the modulationStore subscriber when
   *  the map changes (mode switch, user adds/removes mods, etc.) so
   *  the next tick recomputes dt from the current `now` and doesn't
   *  carry stale time deltas across the change. */
  resetDtBaseline() {
    this.lastApplyTimeSec = 0;
  }

  get running() {
    return this.isRunning;
  }

  private tick = () => {
    if (!this.isRunning) return;

    // Auto-stop when nothing to modulate
    if (parsedCache.length === 0 && releaseQueue.length === 0) {
      this.stop();
      return;
    }

    // Modulation performs: nothing it writes is an undo step, except a
    // recording into an armed keyframe track (one step per take).
    runAsAutomation(() => this.applyModulations());
    this.animFrameId = requestAnimationFrame(this.tick);
  };

  /** Wall-clock time of the previous applyModulations call. Used to
   *  derive `dt` so the auto-playhead phase advances by exactly
   *  `speedHz × dt` per frame regardless of RAF cadence. */
  private lastApplyTimeSec = 0;
  /** Whether the previous frame ran on Render to video's clock: a switch
   *  either way restarts every follower, so an export starts from rest and
   *  the live show does not inherit the export's state. */
  private lastRenderClock = false;
  /** The render clock's seconds at the previous frame, while a render runs. */
  private lastRenderSeconds: number | null = null;

  private applyModulations() {
    const audio = get(audioStore);
    // engineNowMs: the render's own clock during Render to video.
    const now = (engineNowMs() - this.startTime) / 1000;
    const frameBeat = launchClockPosition().beat;
    // Every ~1s, dump the full parsedCache contents so we can see
    // whether multiple mods are actually present and being iterated.
    // Set window.__modCacheDebug=true in console to enable.
    if ((globalThis as any).__modCacheDebug) {
      if (!(globalThis as any).__modCacheDumpAt) (globalThis as any).__modCacheDumpAt = 0;
      const nowMs = performance.now();
      if (nowMs - (globalThis as any).__modCacheDumpAt > 1000) {
        (globalThis as any).__modCacheDumpAt = nowMs;
        console.log('[modEngine] parsedCache contents:', parsedCache.length, 'entries');
        for (const e of parsedCache) {
          console.log('  →', { target: e.target, layer: e.layerIndex, isEffect: e.isEffect, isEdge: e.isEdgeEffect, fx: e.effectId.slice(0, 8), param: e.paramName, src: e.mod.source, phase: typeof e.mod.autoPhase === 'number' ? e.mod.autoPhase.toFixed(3) : '-', playing: e.mod.autoPlaying });
        }
      }
    }
    // dt: clamp to a reasonable window so a tab-suspend / hitch
    // doesn't dump 30s of phase advance into one frame and make
    // automated params snap visibly. 100ms cap = 1.5x normal RAF
    // frame which is enough headroom to recover from a stutter
    // without producing a visible jump.
    const dt = this.lastApplyTimeSec > 0
      ? Math.min(0.1, Math.max(0, now - this.lastApplyTimeSec))
      : 0.016;
    this.lastApplyTimeSec = now;
    const renderClock = renderClockActive();
    if (renderClock !== this.lastRenderClock) {
      modSmoother.clear();
      this.lastRenderClock = renderClock;
      this.lastRenderSeconds = null;
    }
    // The followers' step: under a render, the render clock's own seconds
    // (the same numbers every render, so the curves come out bit for bit
    // the same); live, the frame's time.
    let smoothDt = dt;
    if (renderClock) {
      const seconds = renderClockSeconds();
      smoothDt = this.lastRenderSeconds === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastRenderSeconds));
      this.lastRenderSeconds = seconds;
    }
    modSmoother.beginFrame();
    const vjState = get(vjClipLauncher);
    // Each frame's values are live values (liveParams.ts): the frame sync
    // puts them on over the stored ones, which stay the bases. Only a
    // release (back to Manual) writes the store, once.
    const mappingLayers = modulationHandlers.mappingLayers?.() ?? [];
    const armed = modulationHandlers.armedTracks?.();
    const recording = !!armed && Object.keys(armed).length > 0;
    const record = (owner: string, key: string, param: string, value: number) => {
      if (recording && armed![`${owner}:${key}`]) modulationHandlers.recordArmed?.(owner, key, param, value);
    };
    const liveLayer = (layerIndex: number, key: string, value: number) => {
      const layer = mappingLayers[layerIndex];
      if (layer) live.layer(layer.id, layer.source?.id, key, value);
      return layer;
    };
    const deckClipId = (bank: 'A' | 'B', layerIndex: number) =>
      (bank === 'B' ? vjState.bankBLayerStates : vjState.layerStates)[layerIndex]?.activeClip?.id;

    // Release writes (back to the slider), batched per (bank, layerIndex). Bank A and Bank B route
    // to separate state slices, so they need separate buckets.
    const vjBatchA = new Map<number, Record<string, number>>();
    const vjBatchB = new Map<number, Record<string, number>>();
    const mappingBatch = new Map<number, Record<string, number>>();
    // GPU shader-layer params live on `layer.gpuLayerContent.params`,
    // mapping-only. Batched per-layer just like shader params so one
    // updater call writes all modulated entries for the frame.
    const mappingGPUBatch = new Map<number, Record<string, number>>();
    const mappingSplatBatch = new Map<number, Record<string, number>>();
    const mappingSvgBatch = new Map<number, Record<string, number>>();
    const mappingModel3dBatch = new Map<number, Record<string, number>>();

    const entries = releaseQueue.length > 0 ? releaseQueue.concat(parsedCache) : parsedCache;
    releaseQueue = [];
    for (const entry of entries) {
      // Per-iteration shadowing of bank/layerIndex — clip-keyed
      // entries override these from the runtime deck search below.
      let { bank, layerIndex } = entry;
      const { mod, isEffect, isEdgeEffect, isGPU, isSplat, isSvg, isModel3d, effectId, paramName, special } = entry;

      // Auto-source modulations are handled exclusively by autoEngine.ts
      // now — state lives on the layer / clip data itself. Legacy
      // project files may still carry `source: 'auto'` entries in their
      // saved modulation map; ignore them here so the audio engine
      // doesn't double-drive on top of the sidecar's writes.
      if (mod.source === 'auto') continue;

      // Clip-keyed (vjc:) entries — resolve which deck/layer
      // currently has this clip active, write there. Mod stays in
      // the store regardless; if the clip isn't on any deck right
      // now, we just skip this frame's write (mod is dormant). This
      // is what makes per-clip automation survive clip switching:
      // the clip keeps its own auto setup, ready to resume when
      // the user re-fires it.
      if (entry.clipId) {
        let foundLayer = -1;
        let foundBank: 'A' | 'B' = 'A';
        for (let i = 0; (!entry.isEffect || entry.bank === 'A') && i < vjState.layerStates.length; i++) {
          if (vjState.layerStates[i]?.activeClip?.id === entry.clipId) {
            foundLayer = i;
            foundBank = 'A';
            break;
          }
        }
        if (foundLayer < 0 && (!entry.isEffect || entry.bank === 'B')) {
          for (let i = 0; i < vjState.bankBLayerStates.length; i++) {
            if (vjState.bankBLayerStates[i]?.activeClip?.id === entry.clipId) {
              foundLayer = i;
              foundBank = 'B';
              break;
            }
          }
        }
        if (foundLayer < 0) {
          // One-shot diagnostic so we can see clip-keyed mods being
          // skipped because their clip isn't where we expect. Logs
          // each entry once via a Set so the console stays sane
          // during a 60Hz tick.
          if (!(globalThis as any).__loggedDormantClips) (globalThis as any).__loggedDormantClips = new Set();
          const tag = entry.clipId + ':' + entry.paramName;
          if (!(globalThis as any).__loggedDormantClips.has(tag)) {
            (globalThis as any).__loggedDormantClips.add(tag);
            const a = vjState.layerStates.map(ls => ls?.activeClip?.id ?? '·').join('|');
            const b = vjState.bankBLayerStates.map(ls => ls?.activeClip?.id ?? '·').join('|');
            console.log('[modEngine] vjc dormant — clipId not active on any deck. clipId=', entry.clipId, ' param=', entry.paramName, ' deckA=', a, ' deckB=', b);
          }
          continue;
        }
        layerIndex = foundLayer;
        bank = foundBank;
      }

      // Auto-source phase advance + write was here. Now lives in
      // autoEngine.ts which drives the per-param sidecar. Entries
      // with source='auto' are skipped at the top of the loop so
      // any legacy 'auto' mods loaded from old projects don't
      // double-write on top of the autoEngine's output.

      // Release entries are the one-shot "back to the slider" write that
      // follows a switch to Manual: they write the cached base, forget
      // it, and never read the source.
      const release = entry.release === true;
      let unit = 0;
      if (release) {
        modSmoother.forget(entry.key);
      } else {
        const feel = resolveModFeel(mod);
        unit = this.getUnitSignal(mod.source, audio, now, mod.speed, mod.bpmSync === true, mod, frameBeat, feel);
        // The feel's follower: a soft rise and fall instead of the source's frame-to-frame jumps.
        if (feel !== 'raw' && isSmoothedSource(mod.source)) unit = modSmoother.step(entry.key, unit, smoothDt, feel);
      }

      if (special === 'composition-effect') {
        const range = mod.compositionEffect;
        if (!range || ![range.base, range.min, range.max].every(Number.isFinite) || range.min > range.max) continue;
        const current = entry.target === 'mapping'
          ? modulationHandlers.compositionReader?.(effectId, paramName)
          : (vjState.compositionEffects.find(effect => effect.id === effectId)?.params as Record<string, unknown> | undefined)?.[paramName];
        if (typeof current !== 'number') continue;
        if (!release) {
          live.composition(entry.target === 'mapping' ? 'map' : 'vj', effectId, paramName, computeModulatedValue(mod, unit, range.base, range.min, range.max));
          continue;
        }
        if (entry.target === 'mapping') modulationHandlers.compositionWriter?.(effectId, { [paramName]: range.base });
        else vjClipLauncher.updateCompositionEffectParams(effectId, { [paramName]: range.base });
        continue;
      }

      // ===== Special: crossfader value =====
      // Modulates the global A/B fader 0..1 directly. No base-value tracking
      // because the fader itself IS the live value — we just write the signal
      // (scaled by amount) on top of a 0.5 midpoint so amount=0 leaves the
      // fader at center. A Min / Max range maps straight onto 0..1.
      if (special === 'xfade-value') {
        if (release) continue;
        // amount=1 → full 0..1 sweep, amount=0 → no movement.
        const modulated = hasModRange(mod)
          ? computeModulatedValue(mod, unit, 0.5, 0, 1)
          : Math.max(0, Math.min(1, 0.5 + (legacySignal(mod, unit) - 0.5) * mod.amount * 2));
        lastModulatedValues.set(MOD_KEY_XFADE_VALUE, modulated);
        vjClipLauncher.setCrossfaderValue(modulated);
        continue;
      }

      // Route by the modulation's own target (set at creation time
      // by the UI panel that owns this binding) — NOT the legacy
      // global `modulationHandlers.isMappingLayer(layerIndex)` flag which assumed
      // one mode active at a time. With target-aware routing, a VJ
      // auto-modulation keeps driving its clip even while the user
      // is browsing mapping mode in another panel, and vice versa.
      // Falls back to the legacy probe only when target is absent
      // (old projects loaded without the field).
      const isMapping = entry.target === 'mapping';
      // Validate layer index. Bank B uses bankBLayerStates which is the same
      // length as numLayers (the store keeps them in sync).
      if (!isMapping && (layerIndex < 0 || layerIndex >= vjState.numLayers)) continue;

      // Resolve the layer-state slice for this entry's bank — only matters
      // for VJ mode; mapping mode goes through its own callback so bank is
      // implicitly Bank A there (mapping doesn't have banks).
      const layerStates = (!isMapping && bank === 'B')
        ? vjState.bankBLayerStates
        : vjState.layerStates;

      if (isEdgeEffect) {
        // Edge-effect modulation. Edge effects live on
        // `layer.edgeEffects.effects[]` with a nested data shape
        // (`effect.stroke.width`, `effect.fill.opacity`, etc.) — the
        // engine writes through the registered edge updater which
        // handles the deep-merge into the right top-level object.
        //
        // Mapping mode only — VJ mode doesn't have its own edge-effects
        // state, so edge modulation is intentionally scoped to mapping.
        if (!isMapping || !modulationHandlers.mappingEdgeEffectUpdater || !modulationHandlers.mappingEdgeEffectReader) continue;

        const edgeKey = entry.key;
        let edgeBase = baseValues.get(edgeKey);
        if (edgeBase === undefined) {
          if (release) continue;
          const sv = modulationHandlers.mappingEdgeEffectReader(layerIndex, effectId, paramName);
          if (typeof sv !== 'number') continue;
          edgeBase = sv;
          baseValues.set(edgeKey, edgeBase);
        }

        const edgeRange = edgeEffectParamRanges.get(`${layerIndex}:edge:${effectId}:${paramName}`);
        const eMin = edgeRange?.min ?? 0;
        const eMax = edgeRange?.max ?? 1;
        const modulatedE = release ? edgeBase : computeModulatedValue(mod, unit, edgeBase, eMin, eMax);

        if (release) modulationHandlers.mappingEdgeEffectUpdater(layerIndex, effectId, paramName, modulatedE);
        else liveLayer(layerIndex, `edge:${effectId}:${paramName}`, modulatedE);
        if (release) forgetModCache(edgeKey);
        else lastModulatedValues.set(edgeKey, modulatedE);
      } else if (isGPU) {
        // GPU shader-layer param modulation. Mapping-only target — the
        // GPU layer panel doesn't have a VJ surface yet. Same formula
        // as shader params (base + (signal − 0.5) × amount × span) so
        // audio sources modulate around the user's manual slider value.
        const gpuKey = entry.key;
        const gpuRange = paramRanges.get(`map:${layerIndex}:gpu:${paramName}`);
        const gMin = gpuRange?.min ?? 0;
        const gMax = gpuRange?.max ?? 1;
        let gBase = baseValues.get(gpuKey);
        if (gBase === undefined) {
          if (release) continue;
          const sv = modulationHandlers.mappingGPUReader ? modulationHandlers.mappingGPUReader(layerIndex, paramName) : undefined;
          if (typeof sv !== 'number') {
            // Param hasn't been written yet (e.g. shader just loaded and
            // schema defaults not flushed). Retry next frame once the
            // value lands.
            continue;
          }
          gBase = sv;
          baseValues.set(gpuKey, gBase);
        }
        const modulatedG = release ? gBase : computeModulatedValue(mod, unit, gBase, gMin, gMax);
        if (release) {
          let gBatch = mappingGPUBatch.get(layerIndex);
          if (!gBatch) { gBatch = {}; mappingGPUBatch.set(layerIndex, gBatch); }
          gBatch[paramName] = modulatedG;
        } else liveLayer(layerIndex, `gpu:${paramName}`, modulatedG);
        if (release) forgetModCache(gpuKey);
        else lastModulatedValues.set(gpuKey, modulatedG);
      } else if (isSplat) {
        const splatKey = entry.key;
        const splatRange = paramRanges.get(`map:${layerIndex}:splat:${paramName}`);
        const sMin = splatRange?.min ?? 0;
        const sMax = splatRange?.max ?? 1;
        let sBase = baseValues.get(splatKey);
        if (sBase === undefined) {
          if (release) continue;
          const sourceValue = modulationHandlers.mappingSplatReader
            ? modulationHandlers.mappingSplatReader(layerIndex, paramName)
            : undefined;
          if (typeof sourceValue !== 'number') continue;
          sBase = sourceValue;
          baseValues.set(splatKey, sBase);
        }
        const modulatedSplat = release ? sBase : computeModulatedValue(mod, unit, sBase, sMin, sMax);
        if (release) {
          let splatBatch = mappingSplatBatch.get(layerIndex);
          if (!splatBatch) {
            splatBatch = {};
            mappingSplatBatch.set(layerIndex, splatBatch);
          }
          splatBatch[paramName] = modulatedSplat;
        } else liveLayer(layerIndex, `splat:${paramName}`, modulatedSplat);
        if (release) forgetModCache(splatKey);
        else lastModulatedValues.set(splatKey, modulatedSplat);
      } else if (isModel3d) {
        // 3D model content param (dotted path): same base capture and formula
        // as splat, written as the live `model3d:<path>` value the frame sync
        // puts on (Canvas applies dotted paths), so Apparition sees it.
        const m3Key = entry.key;
        const m3Range = paramRanges.get(`map:${layerIndex}:model3d:${paramName}`);
        const mMin = m3Range?.min ?? 0;
        const mMax = m3Range?.max ?? 1;
        let mBase = baseValues.get(m3Key);
        if (mBase === undefined) {
          if (release) continue;
          const sourceValue = modulationHandlers.mappingModel3dReader
            ? modulationHandlers.mappingModel3dReader(layerIndex, paramName)
            : undefined;
          if (typeof sourceValue !== 'number') continue;
          mBase = sourceValue;
          baseValues.set(m3Key, mBase);
        }
        const modulatedM3 = release ? mBase : computeModulatedValue(mod, unit, mBase, mMin, mMax);
        if (release) {
          let m3Batch = mappingModel3dBatch.get(layerIndex);
          if (!m3Batch) { m3Batch = {}; mappingModel3dBatch.set(layerIndex, m3Batch); }
          m3Batch[paramName] = modulatedM3;
        } else liveLayer(layerIndex, `model3d:${paramName}`, modulatedM3);
        if (release) forgetModCache(m3Key);
        else lastModulatedValues.set(m3Key, modulatedM3);
      } else if (isSvg) {
        // SVG layer content param: same base capture and formula as splat,
        // written as the live `svg:<field>` value the frame sync puts on.
        const svgKey = entry.key;
        const svgRange = paramRanges.get(`map:${layerIndex}:svg:${paramName}`);
        const vMin = svgRange?.min ?? 0;
        const vMax = svgRange?.max ?? 1;
        let vBase = baseValues.get(svgKey);
        if (vBase === undefined) {
          if (release) continue;
          const sourceValue = modulationHandlers.mappingSvgReader
            ? modulationHandlers.mappingSvgReader(layerIndex, paramName)
            : undefined;
          if (typeof sourceValue !== 'number') continue;
          vBase = sourceValue;
          baseValues.set(svgKey, vBase);
        }
        const modulatedSvg = release ? vBase : computeModulatedValue(mod, unit, vBase, vMin, vMax);
        if (release) {
          let svgBatch = mappingSvgBatch.get(layerIndex);
          if (!svgBatch) {
            svgBatch = {};
            mappingSvgBatch.set(layerIndex, svgBatch);
          }
          svgBatch[paramName] = modulatedSvg;
        } else liveLayer(layerIndex, `svg:${paramName}`, modulatedSvg);
        if (release) forgetModCache(svgKey);
        else lastModulatedValues.set(svgKey, modulatedSvg);
      } else if (isEffect) {
        // Effect param modulation. Mapping mode + VJ mode share the same
        // math (capture base on first hit, signal-driven offset, clamp to
        // the registered range) but write to different places — mapping
        // hits the layer's effect via the project store callback, VJ hits
        // the layer-state effect via vjClipLauncher.

        // Base-value cache key — mapping uses bank='A' implicitly (no
        // banks in mapping mode), VJ uses the real bank so A and B effects
        // on the same row don't share a base.
        const clipEffect = !isMapping && entry.clipId ? layerStates[layerIndex]?.activeClip?.effects?.find(e => e.id === effectId) : undefined;
        if (entry.clipId && !clipEffect) continue;
        const fxKey = entry.key;
        const savedClipRange = entry.clipId && mod.clipEffect
          && [mod.clipEffect.base, mod.clipEffect.min, mod.clipEffect.max].every(Number.isFinite)
          && mod.clipEffect.min <= mod.clipEffect.max ? mod.clipEffect : undefined;
        let fxBase = savedClipRange?.base ?? baseValues.get(fxKey);
        if (fxBase === undefined) {
          if (release) continue;
          let sv: number | undefined;
          if (isMapping && modulationHandlers.mappingEffectReader) {
            sv = modulationHandlers.mappingEffectReader(layerIndex, effectId, paramName);
          } else if (!isMapping) {
            const layerState = layerStates[layerIndex];
            const effect = clipEffect ?? layerState?.effects.find(e => e.id === effectId);
            if (!effect) continue;
            const fxParam = (effect.params as Record<string, number>)[paramName];
            sv = typeof fxParam === 'number' ? fxParam : undefined;
          }
          // Auto-source doesn't use the base value (raw = range.min +
          // signal × span). Audio / LFO sources do, because their
          // formula is `base + (signal − 0.5) × amount × span`. So:
          //   - auto: missing base is fine, fall back to 0 and continue
          //   - others: bail this frame, try again next tick
          //
          // Before this guard, picking Auto on a freshly-added effect
          // whose params object was still empty made the engine `continue`
          // forever — no value was ever written, the mod looked dormant.
          // Most-recent-layer worked because by the time the user picked
          // Auto there, they had moved the slider once (which writes a
          // numeric value into params) so capture succeeded. Older
          // layers that the user picked Auto on without first moving
          // the slider were the ones stuck.
          if (typeof sv !== 'number') {
            continue;
          }
          fxBase = sv;
          baseValues.set(fxKey, fxBase);
        }

        // Pull the registered slider range so modulation scales naturally
        // to the param's actual scope (e.g. a 0..10 displacement amplitude
        // doesn't get clamped to 0..1). Falls back to 0..1 for legacy
        // unregistered params so the old VJ-mode behavior is preserved.
        const fxRange = effectParamRanges.get(entry.clipId ? `clip:${entry.clipId}:fx:${effectId}:${paramName}` : `${layerIndex}:fx:${effectId}:${paramName}`);
        const fxMin = savedClipRange?.min ?? fxRange?.min ?? 0;
        const fxMax = savedClipRange?.max ?? fxRange?.max ?? 1;
        const modulated = release ? fxBase : computeModulatedValue(mod, unit, fxBase, fxMin, fxMax);

        const fxLiveKey = `fx:${effectId}:${paramName}`;
        if (isMapping && !release) {
          const layer = liveLayer(layerIndex, fxLiveKey, modulated);
          if (layer) record(layer.id, fxLiveKey, paramName, modulated);
        } else if (!isMapping && !release) {
          const clipId = deckClipId(bank, layerIndex);
          if (clipId) {
            live.deck(bank, layerIndex, clipId, fxLiveKey, modulated);
            // A row's effect (not the clip's own) records into the clip's armed track.
            if (!entry.clipId) record(`vj-${clipId}`, fxLiveKey, paramName, modulated);
          }
        } else if (isMapping) {
          if (modulationHandlers.mappingEffectUpdater) {
            modulationHandlers.mappingEffectUpdater(layerIndex, effectId, { [paramName]: modulated });
            // Debug only (window.__modCacheDebug = true): log each mod
            // every 120 frames (~2s) per (layer, effect, param) to see
            // whether it is still ticked after layer switches.
            if ((globalThis as any).__modCacheDebug) {
              if (!(globalThis as any).__modFxCounters) (globalThis as any).__modFxCounters = new Map<string, number>();
              const tag = `${layerIndex}:${effectId.slice(0, 8)}:${paramName}`;
              const counters = (globalThis as any).__modFxCounters as Map<string, number>;
              const n = (counters.get(tag) ?? 0) + 1;
              counters.set(tag, n);
              if (n % 120 === 1) {
                console.log('[modEngine] fx-tick #' + n, tag, ' val=', modulated.toFixed(3));
              }
            }
          }
        } else {
          if (entry.clipId) {
            const column = layerStates[layerIndex]?.activeColumn;
            if (column !== null && column !== undefined) vjClipLauncher.updateClipEffectParams(layerIndex, column, effectId, { [paramName]: modulated }, bank);
          } else vjClipLauncher.updateLayerEffectParams(layerIndex, effectId, { [paramName]: modulated }, bank);
        }
        if (release) forgetModCache(fxKey);
        else lastModulatedValues.set(fxKey, modulated);
      } else if (!isEffect) {
        // Shader params — works for VJ (both banks) and mapping mode.
        const bvKey = `${bank}:${layerIndex}:${paramName}`;
        // Range lookup uses the namespaced key matching whichever
        // namespace the panel registered under. Clip-keyed entries
        // get clip-prefixed ranges (shader-specific, independent of
        // layer). Layer-keyed VJ entries get `vj:` ranges. Mapping
        // entries get `map:` ranges. Falls through to the legacy
        // unprefixed key for any data carried over from older builds.
        let range = entry.clipId
          ? paramRanges.get(`vjc:${entry.clipId}:${paramName}`)
          : (isMapping
              ? paramRanges.get(`map:${layerIndex}:${paramName}`)
              : paramRanges.get(`vj:${layerIndex}:${paramName}`));
        if (!range) {
          // Legacy fallback so projects from before the namespace
          // refactor still find their ranges.
          range = paramRanges.get(`${layerIndex}:${paramName}`);
        }
        let base = baseValues.get(bvKey);

        if (base === undefined) {
          if (release) continue;
          // First frame: capture current value as the base
          let sv: number | undefined;
          if (isMapping && modulationHandlers.mappingLayerReader) {
            sv = modulationHandlers.mappingLayerReader(layerIndex, paramName);
          } else {
            const layerState = layerStates[layerIndex];
            if (!layerState?.activeClip) continue;
            sv = layerState.activeClip.shaderValues?.[paramName] as number | undefined;
          }
          if (typeof sv === 'number') {
            base = sv;
          } else {
            base = range ? (range.min + range.max) / 2 : 0.5;
          }
          baseValues.set(bvKey, base);
        }

        // Scale modulation relative to param range, clamp to ISF min/max.
        // Audio sources modulate AROUND the slider's base value
        // (`(signal - 0.5) * amount` recentered formula).
        // Unregistered params keep the legacy unclamped span of 2; a
        // Min / Max range on one maps onto 0..1.
        const modulated = release
          ? base
          : range
            ? computeModulatedValue(mod, unit, base, range.min, range.max)
            : hasModRange(mod)
              ? computeModulatedValue(mod, unit, base, 0, 1)
              : computeModulatedValue(mod, unit, base, 0, 2, false);
        // Ghost-indicator cache also keyed by bank
        if (release) forgetModCache(bvKey);
        else lastModulatedValues.set(bvKey, modulated);

        // Music motion drives this param: its audio response replaces the bump.
        if (musicMotionOwnsParam(isMapping ? 'map' : bank, layerIndex, paramName)) continue;
        if (!release) {
          if (isMapping) {
            if (mappingLayers[layerIndex]?.source?.shaderValues) liveLayer(layerIndex, `shader:${paramName}`, modulated);
          } else {
            const clipId = deckClipId(bank, layerIndex);
            if (clipId) live.deck(bank, layerIndex, clipId, `shader:${paramName}`, modulated);
          }
          continue;
        }
        // Batch by destination
        const batch = isMapping
          ? mappingBatch
          : (bank === 'B' ? vjBatchB : vjBatchA);
        let layerBatch = batch.get(layerIndex);
        if (!layerBatch) {
          layerBatch = {};
          batch.set(layerIndex, layerBatch);
        }
        layerBatch[paramName] = modulated;
      }
    }

    live.commit();

    // Apply batched release writes per bank
    for (const [layerIndex, values] of vjBatchA) {
      vjClipLauncher.batchUpdateShaderValues(layerIndex, values, 'A');
    }
    for (const [layerIndex, values] of vjBatchB) {
      vjClipLauncher.batchUpdateShaderValues(layerIndex, values, 'B');
    }

    // Apply batched mapping mode shader updates
    if (modulationHandlers.mappingLayerUpdater) {
      for (const [layerIndex, values] of mappingBatch) {
        modulationHandlers.mappingLayerUpdater(layerIndex, values);
      }
    }

    // Apply batched GPU-layer param updates (mapping-only).
    if (modulationHandlers.mappingGPUUpdater) {
      for (const [layerIndex, values] of mappingGPUBatch) {
        modulationHandlers.mappingGPUUpdater(layerIndex, values);
      }
    }

    if (modulationHandlers.mappingSplatUpdater) {
      for (const [layerIndex, values] of mappingSplatBatch) {
        modulationHandlers.mappingSplatUpdater(layerIndex, values);
      }
    }

    if (modulationHandlers.mappingModel3dUpdater) {
      for (const [layerIndex, values] of mappingModel3dBatch) {
        modulationHandlers.mappingModel3dUpdater(layerIndex, values);
      }
    }
    if (modulationHandlers.mappingSvgUpdater) {
      for (const [layerIndex, values] of mappingSvgBatch) {
        modulationHandlers.mappingSvgUpdater(layerIndex, values);
      }
    }
    // Followers whose modulation did not run this frame are gone (removed, dormant, layer deleted).
    modSmoother.endFrame();
  }

  /** The source's own 0..1 value this frame (before invert / range /
   *  legacy shaping — see computeModulatedValue). */
  private getUnitSignal(source: ModSource, audio: AudioState, time: number, speed: number, bpmSync: boolean, mod?: ParamModulation, frameBeat?: number, feel: ModFeel = 'raw'): number {
    const visual = getVisualAudioSnapshot();
    // The visual-audio bus is Milkdrop-normalised (each band divided by its
    // own long-term average), so the audio panel's Sensitivity and per-band
    // Gain — applied BEFORE that normalisation — cancelled out and did
    // nothing to modulation. Apply them here, after it. Both default to 1.
    const sens = Number.isFinite(audio.sensitivity) ? audio.sensitivity : 1;
    const gain = (audio.bandGain ?? {}) as Partial<Record<string, number>>;
    // Raw: the old hard clamp. Any other feel tapers the floor (no chatter
    // near silence) and bends the top (no flat pinning when boosted).
    const band = (v: number, key?: string) => {
      const g = key && Number.isFinite(gain[key]) ? gain[key]! : 1;
      return shapeBand(v, sens * g, feel);
    };
    switch (source) {
      case 'sub':       return band(visual.sub, 'sub');
      case 'bass':      return band(visual.bass, 'bass');
      case 'lowMid':    return band(visual.lowMid, 'lowMid');
      case 'mid':       return band(visual.mid, 'mid');
      case 'highMid':   return band(visual.highMid, 'highMid');
      case 'treble':    return band(visual.treble, 'treble');
      case 'air':       return band(visual.air, 'air');
      case 'presence':  return band(visual.presence, 'presence');
      case 'high':      return band(visual.high);
      case 'amplitude': return band(visual.level);
      case 'beatPhase': return visual.beatPhase;
      // Kick / snare are onset-based one-shots: shape an exponential decay
      // from the onset so the modulation reads as a hit, not a level.
      // ~150ms decay window matches the eye's perception of a flash.
      case 'kick':      return band(visual.kick);
      case 'snare':     return band(visual.snare);
      // Smooth music signals: already eased, and already measured against
      // the music's own level, so Sensitivity does not scale them.
      case 'swell':     return clamp01(visual.swell ?? 0);
      case 'surge':     return clamp01(visual.surge ?? 0);
      case 'energy':    return clamp01(visual.energy ?? 0);
      case 'glide':     return clamp01(visual.glide ?? 0);
      // Synced LFOs use shared continuous beat phase, so tempo changes
      // preserve phase and Resync aligns every beat division to the downbeat.
      // Beats go negative before a show's bar 1: lfoValue wraps them.
      case 'lfo-sine':
      case 'lfo-saw':
      case 'lfo-square':
      case 'lfo-tri': {
        if (bpmSync) time = frameBeat ?? launchClockPosition().beat;
        return lfoValue(source.slice(4) as LfoShape, time * speed);
      }
      // Per-param playhead automation. Phase advancement happens
      // in applyModulations() (so it can use frame dt and respect
      // autoPlaying); here we just shape the stored phase into a
      // saw (loop) or triangle (pingpong) and clip into the user's
      // autoMin..autoMax sub-range. Result is a value 0..1 that
      // the downstream `(signal - 0.5) * amount` formula maps onto
      // the param's full range — to make the param sweep cleanly
      // through autoMin..autoMax, callers should set amount=1.
      case 'auto': {
        if (!mod) return 0;
        const phase = mod.autoPhase ?? 0;
        const shaped = mod.autoMode === 'pingpong'
          ? (phase < 0.5 ? phase * 2 : 2 - phase * 2)
          : phase;
        const lo = mod.autoMin ?? 0;
        const hi = mod.autoMax ?? 1;
        return lo + shaped * (hi - lo);
      }
      default: return 0;
    }
  }
}

export const modulationEngine = new ModulationEngine();

// Auto-start engine when audio becomes active (centralized, not per-component)
audioStore.subscribe(audio => {
  if (audio.isActive && !modulationEngine.running && parsedCache.length > 0) {
    modulationEngine.start();
  }
});
