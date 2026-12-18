import { layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { isPhoneFeedUri } from '../mobile/phoneFeeds';
import { engineNowMs } from '../recording/renderClock';
import { normalizeMusicMotion } from '../audio/musicMotion';
import { getDefaultEffectParams } from '../renderer/effects';
import { runDeck } from '../show/deckBridge';
import { mergeBlockGrids } from './vjBlockMerge';
import { NATIVE_EFFECT_PASS_LIMIT } from '../renderer/nativeEffectChainPolicy';
import { normalizeVJGroups, removeVJGroupRow, type VJGroup } from './vjGroups';
import { showToast } from './errorToast';
import { createNativeQueuedLaunches, type LaunchReceipt } from '../renderer/nativeQueuedLaunch';
import { vjClipTransitionInputId, vjClipTransitionSourceId } from '../renderer/vjClipTransitionNative';
import { nativeRendererRuntime } from './nativeRenderer';
import { nativeClipAudioMix, nativeAudioMaster, nativeClipAudioAudible } from '../audio/nativeClipAudio';
import { VideoBeatPhase } from '../media/videoBeatPhase';
import { scheduleNativeLaunch, cancelNativeLaunch, getNativeLaunchStatus, getNativeRendererCapabilities, getNativeRendererLayersSnapshot, getNativeSourceFrameReadiness, getNativeLayerSourceReadiness, submitNativeRendererCommands, type RendererCommand } from '../api/native-renderer';
import { videoBeatFit } from '../media/videoBeatFit';
// VJ Clip Launcher Store
// Manages the clip grid state for the VJ clip launcher workflow
// Works with shaders and videos directly (not compositions)

import { writable, derived, get, type Readable } from 'svelte/store';
import { clipFilePath } from '../vj/clipFiles';
import { forgeWorldGpuContent } from '../forge/forgeMatter';
import { normalizeMapBlocksContent, type MapBlocksContent } from '../forge/mapBlocks';
import { portableMapBlocksContent } from '../vj/mapBlocksClip';
import { apparitionAvailable } from '../features';
import { pathToFileUrl } from '../storage/assetRegistry';
import type { BlendMode, Layer, MediaSource, Effect, JSAnimationSource, IntegratedEffectSource, SplatContent, Model3DContent, GPULayerContent, TextContent, SVGContent, ISFInputDef, LinesContent, LightPaintingContent, ColorContent } from '../types';
import { createDefaultSplatContent, createDefaultModel3DContent, createDefaultGPULayerContent, createDefaultTextContent, createDefaultSVGContent } from '../types';
import { createThreeJSIframeContext, getThreeJSIframeContext, disposeThreeJSIframeContext, createJSAnimationContext, disposeJSAnimationContext, updateJSAnimationParams } from '../renderer/engine';
import { isLiveControl, runAsLiveControl } from './historyHooks';
import { launchClock, launchClockPosition, launchClockTempo, launchClockFollowsLink, launchGrid, nextLaunchBoundary, onLaunchClockResync, releaseTempoNudgeInputs } from './launchClock';
import { normalizeCuePoints, validCueIndex, VJ_CUE_POINT_COUNT } from './vjCuePoints';
import { seekNativeVideoImmediately } from '../renderer/nativeVideoScrubber';
import { VJAutopilotClock, normalizeAutopilot, type VJAutopilot, type AutopilotSample } from './vjAutopilot';
import { keyframeTimeline } from './keyframeTimeline';
import { parseISF } from '../isf/parser';
import { vjLayerSequencer, type VJLayerSequencerState } from './vjLayerSequencer';
import { effectiveClipTransition, normalizedTransitionDuration, normalizedTransitionStyle, vjClipTransitions } from './vjClipTransitions';
import { isNativeSelectableEffect } from '../renderer/nativeEffectCoverage';
import { NATIVE_ENGINE_ONLY } from './settings';
import { isDesktopApp } from '../bridge';
import { configureSourceVideoElement, playSourceVideoElement, sourceVideoIsMetadataOnly } from '../media/sourceVideoElement';
import { getActiveNativeRendererSync, armNativeLibraryVideo } from '../sync/nativeRendererSync';
import { clipAudioBus, type ClipAudioTransport } from '../audio/clipAudioBus';
import {
  nativeVideoLaunchTime,
  NATIVE_POSITION_DRIFT_SECONDS,
  buildNativeAnchor,
  needsNativeReanchor,
  predictNativePlayheadSeconds,
  nativeVideoTransportSnapshot, nativeVideoAnchorDirection, nativeVideoLoopProgress,
} from '../media/nativeTransport';

/** A clip that hosts a Music Studio instance (its plugin source). */
function isMusicStudioClip(clip: { effectSource?: unknown } | null | undefined): boolean {
  return (clip?.effectSource as { effectType?: unknown } | undefined)?.effectType === 'music-studio';
}

// Cache parsed ISF shader inputs per shader code to avoid re-parsing every
// frame. Bounded: keys are entire shader source strings, so an unbounded
// map grows by full shader sources for every unique shader touched in a
// session. On overflow the oldest entry is evicted (Map preserves
// insertion order); re-parsing a long-untouched shader on a later cache
// miss is cheap next to leaking sources for a whole show.
const vjShaderInputCache = new Map<string, ISFInputDef[]>();
const VJ_SHADER_INPUT_CACHE_MAX = 128;
function allowNativeOnlyEffect(effect: Effect, scope: string): boolean {
  if (!NATIVE_ENGINE_ONLY || isNativeSelectableEffect(effect.type)) return true;
  console.warn(`[vjClipLauncher] blocked non-native ${scope} effect in native-only mode: ${effect.type}`);
  return false;
}
function getShaderInputs(shaderCode: string | undefined): ISFInputDef[] | undefined {
  if (!shaderCode) return undefined;
  const cached = vjShaderInputCache.get(shaderCode);
  if (cached) return cached;
  try {
    const parsed = parseISF(shaderCode);
    const inputs = (parsed?.metadata?.INPUTS || []) as ISFInputDef[];
    if (vjShaderInputCache.size >= VJ_SHADER_INPUT_CACHE_MAX) {
      const oldest = vjShaderInputCache.keys().next().value;
      if (oldest !== undefined) vjShaderInputCache.delete(oldest);
    }
    vjShaderInputCache.set(shaderCode, inputs);
    return inputs;
  } catch {
    return undefined;
  }
}

// Default dimensions for the clip grid (user can add/remove dynamically)
export const DEFAULT_VJ_LAYERS = 4;
export const DEFAULT_VJ_COLUMNS = 8;
export const MAX_VJ_LAYERS = 32;
export const MAX_VJ_COLUMNS = 64;

// Backward-compat aliases — existing imports still work
export const NUM_VJ_LAYERS = DEFAULT_VJ_LAYERS;
export const NUM_VJ_COLUMNS = DEFAULT_VJ_COLUMNS;

// A clip in the grid - can be a shader, video, image, three.js HTML, AI-generated JS animation, Spout source, integrated effect, point cloud, 3D model, or mapping preset (loads a saved composition on fire)
export type VJTriggerStyle = 'normal' | 'toggle' | 'piano';

export interface VJClip {
  cuePoints?: (number | null)[];
  autopilot?: VJAutopilot;
  _launchGeneration?: number;
  triggerStyle?: VJTriggerStyle;
  /** Undefined inherits the layer; false is an explicit override. */
  faderStart?: boolean;
  ignoreColumnTrigger?: boolean;
  /** Undefined inherits the layer setting; zero launches immediately. */
  transitionDuration?: number;
  transitionStyle?: CrossfaderTransition;
  id: string;
  type: 'shader' | 'video' | 'image' | 'threejs' | 'p5js' | 'jsanimation' | 'synthvision' | 'spout' | 'effect' | 'splat' | 'model3d' | 'gpu' | 'text' | 'svg' | 'preset' | 'slide'
    | 'lines' | 'lightpainting' | 'interactive' | 'color' | 'ghworld' | 'map-blocks';
  /** Clips made from a Mapping layer (dragged onto a clip slot): the layer
   *  they copy. Its content travels with the clip (linesContent and the
   *  others below), so the clip plays even if the layer changes or goes. */
  sourceLayerId?: string;
  /** For type='slide' pads: the presentation deck's layer, and the slide
   *  (from 1) and click it goes to when fired. Like a preset pad it acts
   *  rather than plays: the deck layer moves; the VJ layer is left alone. */
  deckLayerId?: string;
  slide?: number;
  build?: number;
  /** For type='preset' clips: id of the saved Composition (mapping preset)
   *  this cell shows when fired. In MAP the row renders the preset over the
   *  shared map and project.layers is left alone; in MIX / STAGE firing it
   *  calls project.loadComposition(), a side effect on the mapping layers. */
  presetId?: string;
  name: string;
  src: string;
  thumbnail?: string;
  // For shaders
  shaderCode?: string;
  shaderValues?: Record<string, any>;
  /** Per-param Auto playhead config. Mirrors `Effect.paramAuto` —
   *  see AutoConfig in types.ts. Keyed by the same param names as
   *  `shaderValues`. */
  shaderValueAuto?: Record<string, import('../types').AutoConfig>;
  /** Music motion: the music runs this shader's time and moves its main params. */
  musicMotion?: import('../audio/musicMotion').MusicMotionSettings;
  // For videos. videoElement is the runtime <video> created when the clip
  // is dropped into the grid (vjClipLauncher.setClip → videoElementCache).
  // The other fields control playback the same way MediaSource does for
  // mapping-mode video layers — exposed in the right-side panel that
  // opens when a video clip is selected (mirrors the shader-params panel).
  // Defaults: native loop=true (set on the element at create time),
  // playbackRate=1, trim full range, isPlaying=true on first trigger.
  videoElement?: HTMLVideoElement;
  /** 'loop' | 'once'. Loop is the historical default and matches the
   *  hardcoded `videoEl.loop = true` set at clip-element creation. */
  playbackMode?: 'loop' | 'once' | 'bounce';
  /** Signed native speed; negative values play backwards. */
  playbackRate?: number;
  /** Beat/bar playback sync — if set, the trim span is rate-locked to this
   *  many beats of the master BPM (1 / 2 / 4 / 8 / 16). Null/undefined =
   *  free-running at playbackRate. The store-side sync engine below
   *  recomputes playbackRate whenever BPM or the clip changes. */
  playbackSyncBeats?: number | null;
  durationSeconds?: number;
  videoWidth?: number;
  videoHeight?: number;
  _nativePlaybackDirection?: number;
  _nativePlaybackTimeSeconds?: number;
  _nativePlaybackUpdatedAtMs?: number;
  _nativePlaybackSeekSeq?: number;
  /** 0..1 fraction of duration. Out-of-trim playback is clamped on the
   *  next per-frame update. Default 0 (start of source). */
  trimStart?: number;
  /** 0..1. Default 1 (end of source). */
  trimEnd?: number;
  /** Live play/pause flag. Toggle from the VJ video-controls panel.
   *  Default true (clip auto-plays on first trigger, same as today). */
  isPlaying?: boolean;

  // Native desktop playback is audible by default; explicit false is preserved.
  // The browser fallback retains its opt-in WebAudio route.
  audioPlayback?: boolean;
  /** Per-clip output level, 0..1. Default 1. Only meaningful when
   *  `audioPlayback` is true. */
  audioVolume?: number;
  audioPan?: number;
  /** Per-clip mute that survives independently of `audioPlayback`, so a user
   *  can duck a clip without losing its volume setting. Default false. */
  audioMuted?: boolean;

  // ── Per-clip transform (applied at composite time) ──
  // These let the user fit a video into a layer's quad with full
  // control over scale, position, rotation, and aspect handling
  // — the same surface mapping-mode media layers expose, but per-
  // clip so a single layer slot can host multiple content sizes.
  // All optional so old projects load with sensible defaults
  // (1.0 zoom, no offset, no rotation, fit:cover, opacity 1).

  /** Source-zoom multiplier. 1 = native size, 2 = 2× zoomed in,
   *  0.5 = zoomed out (more of the source visible / pillarboxed).
   *  Independent of the layer-quad scale. */
  zoom?: number;
  /** How the source aspect maps into the layer quad:
   *    cover    — fill quad, crop overflowing dimension
   *    contain  — fit entirely, letterbox empty axis
   *    fill     — stretch source to quad, ignore aspect
   *    stretch  — alias for fill (label-friendly variant)
   *  Default 'cover'. */
  fit?: 'cover' | 'contain' | 'fill' | 'stretch';
  /** Anchor point inside the source (0..1). 0.5,0.5 = centered.
   *  Used together with fit:cover to choose which part of an over-
   *  cropped source stays visible (e.g. anchorY=0 keeps the top). */
  anchorX?: number;
  anchorY?: number;
  /** Per-clip rotation in degrees, applied around anchor. */
  rotation?: number;
  /** Per-clip opacity 0..1, multiplied with the layer's opacity at
   *  composite time. Default 1. */
  opacity?: number;
  /** Mirror source horizontally. Mostly useful for webcam selfie view. */
  mirrorX?: boolean;

  // For three.js - iframe element for rendering
  iframeElement?: HTMLIFrameElement;
  // For AI-generated JS animations (Three.js or p5.js)
  jsAnimation?: JSAnimationSource;
  // For Performer - offscreen canvas
  synthVisionCanvas?: HTMLCanvasElement;
  // For Spout sources (FluidGen, Particles3D plugins) - legacy
  spoutSource?: string;
  // For NDI sources routed through the live-source receiver path
  ndiSource?: MediaSource['ndiSource'];
  // For integrated effects (FluidGen, Particles3D running natively in WebGL)
  effectSource?: IntegratedEffectSource;
  // Durable file identity for image/video clips dragged from the media library.
  _assetRef?: import('../storage/assetRegistry').AssetRef;
  // For point cloud / splat clips
  splatContent?: SplatContent;
  // For 3D model clips
  model3dContent?: Model3DContent;
  // For WebGPU shader clips
  gpuLayerContent?: GPULayerContent;
  // For live typography clips
  textContent?: TextContent;
  // For SVG clips (logos, marks): the artwork and its look
  svgContent?: SVGContent;
  // For Lines clips: the drawn or auto-traced lines and their animation
  linesContent?: LinesContent;
  // For Light Painting clips: the strokes and their animation
  lightPaintingContent?: LightPaintingContent;
  // For Color clips: the fill
  colorContent?: ColorContent;
  /** For Map Blocks clips: the clip's own wall (its whole saved Map Blocks
   *  state). Every clip has its own copy; see vj/mapBlocksClip.ts. */
  mapBlocksContent?: MapBlocksContent;
  /** The look (or `user:<preset id>`) the clip was made from, for its picture. */
  mapBlocksLookId?: string;
  // Interactive clips carry their world in effectSource (performer-world
  // or scene3d), as the Interactive layer does.
  /** For 'ghworld' clips: the Forge world they play. A Glass & Liquid preset
   *  id plays as that GPU layer (playableClip); other worlds hold a slot but
   *  put nothing on a deck. */
  forgeWorld?: { id: string; name?: string };
  // Per-clip effects
  effects?: Effect[];
  /** Set on clips Performer launches onto its layer. Their shader params are
   *  edited inside Performer's SHADER tab, so VJ mode hides its own clip
   *  params panel for them instead of showing a second, competing copy that
   *  writes to a grid cell the transient clip does not occupy. */
  _performerOwned?: boolean;
}

// A block contains a named collection of clips (8 columns x 4 layers).
// When the A/B crossfader is enabled the block also carries a parallel
// bankBClipGrid so each block is a self-contained A+B scene that switches
// together when the user activates it. bankBClipGrid is optional — older
// blocks (pre-v0.3.8) won't have it; lazy-init to an empty grid on first
// access.
export interface VJBlock {
  id: string;
  name: string;
  clipGrid: (VJClip | null)[][];
  bankBClipGrid?: (VJClip | null)[][];
}

// VJ Layer state (per layer). Bank A and Bank B each get their own parallel
// VJLayerState array — see `layerStates` (Bank A) and `bankBLayerStates`
// (Bank B) on the launcher state. Per-deck independence is total: opacity,
// solo, mute, blend, effects, and the active clip are all separate.
export interface VJLayerState {
  audioVolume?: number;
  audioPan?: number;
  autopilotPaused?: boolean;
  autopilot?: VJAutopilot;
  /** Restart the current video at trim-in when opacity rises from zero. */
  faderStart?: boolean;
  ignoreColumnTrigger?: boolean;
  locked?: boolean;
  transitionDuration?: number;
  transitionStyle?: CrossfaderTransition;
  opacity: number;
  blendMode: BlendMode;
  solo: boolean;
  mute: boolean;
  activeColumn: number | null; // Which column is currently active (null = none) - used for visual indication in current block
  activeClip: VJClip | null; // The actual clip playing on this layer (persists across block switches)
  effects: Effect[];
}

// Convenience: a deck identifier. Bank A is the default deck and is always
// active. Bank B exists in parallel but only feeds the output when the
// crossfader is enabled.
export type VJDeck = 'A' | 'B';

// All transition shaders the crossfader can use. Order here matters —
// the UI cycles through this array.
export type CrossfaderTransition =
  | 'dissolve'
  | 'wipe'
  | 'rgb-split'
  | 'cube'
  | 'shatter'
  | 'halftone'
  | 'glitch'
  | 'liquid'
  | 'strobe'
  | 'slide';

export type CrossfaderCurve = 'linear' | 'constant-power' | 'sharp-cut';

// Output blend mode for the dual-deck composite. The transition shader
// (dissolve/wipe/etc.) handles the *shape* of the A↔B journey; the blend
// mode determines the *mathematical combination* of A and B at any
// fragment where both contribute. With 'normal' the transition output is
// used verbatim. With multiply/screen/add/etc., the output sweeps
// A → blend(A,B) → B as the fader moves 0 → 0.5 → 1, giving the operator
// a creative knob beyond the transition style.
export type CrossfaderBlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'add'
  | 'difference'
  | 'darken'
  | 'lighten'
  | 'overlay'
  | 'exclusion';

// Quantization grid for clip launch. 'off' = instant trigger (current
// behavior), anything else schedules the trigger to fire on the next
// matching beat boundary.
//   1/4   → next quarter note      (1 beat in 4/4)
//   1/2   → next half note         (2 beats)
//   1bar  → next downbeat          (4 beats)
//   2bar  → next 2-bar boundary    (8 beats)
//   4bar  → next 4-bar boundary    (16 beats)
export type QuantizationGrid = 'off' | '1/4' | '1/2' | '1bar' | '2bar' | '4bar';

// A clip waiting in the quantization queue. When the wall-clock time
// reaches `fireAt`, the launcher pops it and fires immediately.
export interface PendingTrigger {
  id: string;
  kind?: 'clip' | 'column';
  groupId?: string;
  blockId?: string;
  clipIds?: (string | null)[];
  autopilotSource?: string;
  layerIndices?: number[]; // Column participants captured when queued.
  layerIndex: number;
  columnIndex: number;
  bank: VJDeck;
  fireBeat?: number;
  fireAt: number;        // performance.now() target (ms)
  queuedAt: number;      // performance.now() when queued (for UI countdown)
}

// The full clip launcher state
export interface VJClipLauncherState {
  // Dynamic grid dimensions (user can add/remove layers & columns)
  numLayers: number;
  numColumns: number;
  // Blocks - each block has its own clip grid
  blocks: VJBlock[];
  // Currently active block ID
  activeBlockId: string;
  // ===== Bank A (default deck — always active) =====
  // Grid of clips [layerIndex][columnIndex] - computed from active block
  clipGrid: (VJClip | null)[][];
  // State per layer
  layerStates: VJLayerState[];

  // ===== Bank B (parallel deck — only feeds output when crossfaderEnabled) =====
  // Bank B has its own clip grid (separate from Bank A's blocks) and its own
  // per-layer state. State is preserved when the crossfader toggles off so
  // the user can flip back on without losing their B-side setup.
  bankBClipGrid: (VJClip | null)[][];
  bankBLayerStates: VJLayerState[];
  // Which deck the parameter panel / keyframe timeline / clip preview should
  // follow when the crossfader is on. Ignored when crossfader is off.
  selectedDeck: VJDeck;

  // Master opacity
  masterOpacity: number;
  // Whether VJ mode is open
  isOpen: boolean;
  // Whether VJ mode is driving the output (live)
  isLive: boolean;
  // A show takeover samples VJ rows, the mix or a group while the show owns
  // the output: the feeds must run although VJ mode is not live. Session
  // only, never saved (see show/takeover/liveTakeover.ts).
  takeoverLive?: boolean;
  // Composition-level effects (applied to final composite output)
  compositionEffects: Effect[];
  groups?: VJGroup[];
  // Stage mode: bridge VJ layers to mapping layers
  stageMode: boolean;
  stagePresetId: string | null;
  // Map mode: VJ layer slots hold mapping presets or ordinary clips. The
  // output stacks each preset row's layers (per-row opacity + blendMode)
  // over the shared map; rows playing clips feed any mapped surface whose
  // Source is that row, the deck mix or a VJ group.
  // Mutually exclusive with stageMode (setters clear the other).
  mapMode: boolean;
  // Stop-all blackout: when true, all VJ output is suppressed (black)
  // Auto-clears when any clip is launched
  stoppedAll: boolean;
  // Currently selected VJ layer index (for parameter panel + keyframe timeline)
  selectedLayerIndex: number | null;
  // ===== Crossfader (A/B mixing) =====
  // When enabled, the UI shows two complete decks side-by-side. Bank A reads
  // from layerStates + clipGrid; Bank B reads from bankBLayerStates +
  // bankBClipGrid. The render engine composites both banks to separate
  // FBOs and mixes them via the chosen transition shader, controlled by
  // crossfaderValue (0.0 = pure A, 1.0 = pure B).
  crossfaderEnabled: boolean;
  crossfaderValue: number;             // 0..1
  crossfaderTransition: CrossfaderTransition;
  crossfaderCurve: CrossfaderCurve;    // shapes the fader response
  crossfaderBlendMode: CrossfaderBlendMode; // A↔B math at the mix point
  crossfaderFadeDuration: number;      // seconds for Cut A/B glide; 0 = instant

  // ===== Launch quantization =====
  // Schedules clip triggers to land on a beat grid for tight musical
  // launches. 'off' is instant — same behavior the launcher had before
  // quantization existed, so beginners don't get a "why isn't my clip
  // playing?" surprise.
  quantization: QuantizationGrid;
  // Queue of clips waiting to fire on the next matching boundary. Each
  // entry is its own pending trigger (same clip can be queued multiple
  // times — useful for re-arming during a build-up). Click-the-queued-
  // clip-again behaves as "cancel the queued trigger".
  pendingTriggers: PendingTrigger[];
}

// UUID generator with fallback for insecure contexts (mobile HTTP)
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for browsers that don't support crypto.randomUUID (e.g., mobile HTTP)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// Create an empty clip grid with given dimensions
function createEmptyClipGrid(numLayers: number = DEFAULT_VJ_LAYERS, numColumns: number = DEFAULT_VJ_COLUMNS): (VJClip | null)[][] {
  return Array(numLayers).fill(null).map(() => Array(numColumns).fill(null));
}

// Create a new block with default name. Each block carries its own Bank A
// AND Bank B clip grids — switching blocks swaps both banks together so a
// "block" is a complete A+B scene.
function createNewBlock(name: string = 'Block 1', numLayers: number = DEFAULT_VJ_LAYERS, numColumns: number = DEFAULT_VJ_COLUMNS): VJBlock {
  return {
    id: generateUUID(),
    name,
    clipGrid: createEmptyClipGrid(numLayers, numColumns),
    bankBClipGrid: createEmptyClipGrid(numLayers, numColumns),
  };
}

// Create a default layer state
function createDefaultLayerState(): VJLayerState {
  return {
    transitionDuration: 0,
    transitionStyle: 'dissolve',
    opacity: 1,
    blendMode: 'normal' as BlendMode,
    solo: false,
    mute: false,
    activeColumn: null,
    activeClip: null,
    effects: [],
  };
}

// Create default state
function createDefaultState(): VJClipLauncherState {
  const defaultBlock = createNewBlock('Block 1', DEFAULT_VJ_LAYERS, DEFAULT_VJ_COLUMNS);
  return {
    numLayers: DEFAULT_VJ_LAYERS,
    numColumns: DEFAULT_VJ_COLUMNS,
    blocks: [defaultBlock],
    activeBlockId: defaultBlock.id,
    clipGrid: defaultBlock.clipGrid,
    layerStates: Array(DEFAULT_VJ_LAYERS).fill(null).map(() => createDefaultLayerState()),
    // Bank B's clipGrid is the LIVE mirror of the active block's bankBClipGrid
    // (parallel to how `clipGrid` mirrors activeBlock.clipGrid). Block switches
    // re-point this; mutations write through to both.
    bankBClipGrid: defaultBlock.bankBClipGrid!,
    bankBLayerStates: Array(DEFAULT_VJ_LAYERS).fill(null).map(() => createDefaultLayerState()),
    selectedDeck: 'A',
    masterOpacity: 1,
    isOpen: false,
    isLive: false,
    takeoverLive: false,
    compositionEffects: [],
    groups: [],
    stageMode: false,
    mapMode: false,
    stagePresetId: null,
    stoppedAll: false,
    selectedLayerIndex: null,
    crossfaderEnabled: false,
    crossfaderValue: 0,
    crossfaderTransition: 'dissolve',
    crossfaderCurve: 'constant-power',
    crossfaderBlendMode: 'normal',
    crossfaderFadeDuration: 0,
    // Default off so beginners get instant triggers without thinking about
    // beat-sync. Pros switch this on once they're locked to a tempo source.
    quantization: 'off',
    pendingTriggers: [],
  };
}

// ----- Internal helpers: pick the right slice of state for a given deck.
// All bank-aware mutators below funnel through these so we don't duplicate
// the routing logic.
function pickGrid(state: VJClipLauncherState, deck: VJDeck): (VJClip | null)[][] {
  return deck === 'B' ? state.bankBClipGrid : state.clipGrid;
}
function pickLayerStates(state: VJClipLauncherState, deck: VJDeck): VJLayerState[] {
  return deck === 'B' ? state.bankBLayerStates : state.layerStates;
}
// Apply a fresh grid + fresh layerStates back to state, returning a new
// state object. `newGrid` may be null to leave the grid unchanged.
function withDeck(
  state: VJClipLauncherState,
  deck: VJDeck,
  newLayerStates: VJLayerState[],
  newGrid?: (VJClip | null)[][] | null
): VJClipLauncherState {
  if (deck === 'B') {
    return {
      ...state,
      bankBLayerStates: newLayerStates,
      ...(newGrid !== undefined && newGrid !== null ? { bankBClipGrid: newGrid } : {}),
    };
  }
  return {
    ...state,
    layerStates: newLayerStates,
    ...(newGrid !== undefined && newGrid !== null ? { clipGrid: newGrid } : {}),
  };
}

// ----- Grid structure identity.
// The output windows (stateBroadcast.ts) and the phone (App syncVJClips)
// re-send the whole clip grid only when its arrays are new. A value edit on
// a playing clip (a shader slider, the XY pad, a clip effect knob) has to
// copy the grid and blocks too, so the edit is saved, but nothing a
// receiver lays out changed: those copies inherit the structure id of the
// arrays they replace. Any array made any other way gets a new id the
// first time it is asked about, so every other change still re-sends.
//   'values'  shader / script values: in neither the phone's grid nor the
//             output windows' layout.
//   'effects' clip effect params: the phone's grid shows them, so only the
//             output windows keep their id.
type GridEditKind = 'values' | 'effects';
const broadcastStructureIds = new WeakMap<object, number>();
const phoneStructureIds = new WeakMap<object, number>();
let nextStructureId = 1;
function structureIdIn(map: WeakMap<object, number>, value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  let id = map.get(value);
  if (id === undefined) {
    id = nextStructureId++;
    map.set(value, id);
  }
  return id;
}
function inheritStructure(next: unknown, prev: unknown, kind: GridEditKind): void {
  if (!next || !prev || next === prev || typeof next !== 'object' || typeof prev !== 'object') return;
  broadcastStructureIds.set(next, structureIdIn(broadcastStructureIds, prev));
  if (kind === 'values') phoneStructureIds.set(next, structureIdIn(phoneStructureIds, prev));
}
/** Same id = same grid layout for the output windows (see above). */
export function vjGridStructureId(value: unknown): number {
  return structureIdIn(broadcastStructureIds, value);
}
/** Same id = same serialized grid for the phone (see above). */
export function vjPhoneGridStructureId(value: unknown): number {
  return structureIdIn(phoneStructureIds, value);
}
/** A value edit's next state: its grids and blocks keep their structure ids. */
function keepGridStructure(prev: VJClipLauncherState, next: VJClipLauncherState, kind: GridEditKind): VJClipLauncherState {
  inheritStructure(next.blocks, prev.blocks, kind);
  inheritStructure(next.clipGrid, prev.clipGrid, kind);
  inheritStructure(next.bankBClipGrid, prev.bankBClipGrid, kind);
  return next;
}

// Write a fresh deck grid into the active block, updating the right slot
// (clipGrid for Bank A, bankBClipGrid for Bank B). Returns a fresh blocks
// array. Both banks live inside the block so each block is a complete A+B
// scene that swaps together when the user activates it.
function blocksWithDeckGrid(
  state: VJClipLauncherState,
  deck: VJDeck,
  newGrid: (VJClip | null)[][]
): VJBlock[] {
  return state.blocks.map(block => {
    if (block.id !== state.activeBlockId) return block;
    if (deck === 'A') {
      return { ...block, clipGrid: newGrid.map(row => [...row]) };
    }
    return { ...block, bankBClipGrid: newGrid.map(row => [...row]) };
  });
}

// Put an edited copy of a deck's playing clip back into the cells of its row
// that hold it, so the edit is saved and is there when its block is shown.
// The shown block first (live grid and saved block). A clip still playing
// after the user browsed to another block is written into the block(s) it
// came from instead, and the live grid is left alone (`grid` undefined).
// Null when no block holds it (a Performer launch): the edit stays live only.
function placeActiveClipEdit(
  state: VJClipLauncherState,
  deck: VJDeck,
  layerIndex: number,
  clipId: string,
  edited: VJClip,
): { grid?: (VJClip | null)[][]; blocks: VJBlock[] } | null {
  const withEdit = (grid: (VJClip | null)[][] | undefined) => {
    const row = grid?.[layerIndex];
    if (!grid || !row?.some(cell => cell?.id === clipId)) return null;
    const next = [...grid];
    next[layerIndex] = row.map(cell => cell?.id === clipId ? edited : cell);
    return next;
  };
  const shown = withEdit(pickGrid(state, deck));
  if (shown) return { grid: shown, blocks: blocksWithDeckGrid(state, deck, shown) };
  let found = false;
  const blocks = state.blocks.map(block => {
    if (block.id === state.activeBlockId) return block;
    const grid = withEdit(deck === 'A' ? block.clipGrid : block.bankBClipGrid);
    if (!grid) return block;
    found = true;
    return deck === 'A' ? { ...block, clipGrid: grid } : { ...block, bankBClipGrid: grid };
  });
  return found ? { blocks } : null;
}

// Make `block` the shown block: both decks' grids come from it, and each
// playing clip found in it is re-bound to that cell (activeColumn and the
// block's own copy of the clip). A playing clip it does not hold keeps
// playing with no active column.
function withActiveBlock(state: VJClipLauncherState, block: VJBlock): VJClipLauncherState {
  // Lazy-init: older blocks (loaded from pre-v0.3.8 saves) won't have a
  // bankBClipGrid. Materialize an empty one so the dual-deck UI has
  // something to render to.
  const blockBankB = block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns);
  // Re-binding matters: the renderer reads layerState.activeClip, not the
  // grid, so without it edits saved in this block's copy of the clip
  // (shader values, effect chain) would be ignored.
  const reconcile = (layerStates: VJLayerState[], grid: (VJClip | null)[][]) =>
    layerStates.map((layerState, layerIndex) => {
      if (!layerState.activeClip) return { ...layerState, activeColumn: null };
      const row = grid[layerIndex] || [];
      const columnIndex = row.findIndex(clip => clip && clip.id === layerState.activeClip!.id);
      if (columnIndex < 0) return { ...layerState, activeColumn: null };
      return { ...layerState, activeColumn: columnIndex, activeClip: row[columnIndex] || layerState.activeClip };
    });
  return {
    ...state,
    activeBlockId: block.id,
    clipGrid: block.clipGrid.map(row => [...row]),
    bankBClipGrid: blockBankB.map(row => [...row]),
    layerStates: reconcile(state.layerStates, block.clipGrid),
    bankBLayerStates: reconcile(state.bankBLayerStates, blockBankB),
  };
}

// ─── Unsaved-changes counter ─────────────────────────────────────────────
// VJ clip and layer settings are saved with the project but are not undo
// steps, so the project's own dirty check cannot see them. This counts every
// edit to something saved. Performance actions (triggers, stops, live, solo,
// mute, faders, the crossfader position, selection, mode switches) do not
// count, nor does anything run as live control (MIDI, OSC, automation), nor
// loading or resetting a project.
const editVersion = writable(0);
export const vjEditVersion: Readable<number> = { subscribe: editVersion.subscribe };
function markVJEdited(): void {
  if (!isLiveControl()) editVersion.update(version => version + 1);
}

// Video clip fields saved with the project. The rest of what
// updateActiveClipVideoProps carries is transport (play/pause, seeks, the
// native playhead anchor) or metadata.
const SAVED_VIDEO_PROPS = new Set<string>([
  'playbackMode', 'playbackRate', 'playbackSyncBeats', 'trimStart', 'trimEnd',
  'zoom', 'fit', 'anchorX', 'anchorY', 'rotation', 'opacity', 'mirrorX',
  'audioPlayback', 'audioVolume', 'audioPan', 'audioMuted',
]);

// ─── Quantization clock helpers ──────────────────────────────────────────
//
// Three ground truths for "where are we in the bar", in priority order:
//   0) Ableton Link is in a session → anchor to the session's beat phase.
//      Link carries the phase as well as the tempo, and it is the phase
//      the other apps on the network are already agreeing on, so it beats
//      anything derived locally. Without this the app locked to Link's
//      TEMPO but kept its own downbeat: a Traktor user would see the BPM
//      match exactly while clips fired off the beat, with no way to tell
//      whether the phase, the quantum or the offset was at fault.
//   1) Audio is active + has detected beats → anchor to the most recent
//      detected beat using audioStore.beat.timeSinceLastBeat. This stays
//      tight even if BPM drifts because we measure against a real beat.
//   2) Audio is off (or no beats detected yet) → run a virtual clock at
//      the current manual/auto BPM with a fixed epoch. Beginners who tap
//      a tempo without enabling audio still get usable quantization.
//
// `quantClockEpoch` is the wall-clock time the virtual clock started — it
// only matters for branch (2) but stays stable across BPM changes so the
// fader doesn't jump on every tempo tweak.

import { get as getStore } from 'svelte/store';
import { audioStore } from './audio';
import { abletonLink } from '../sync/abletonLink';


/**
 * Clip kinds that accept the per-clip transform (zoom / anchor / rotation /
 * opacity / fit / mirror).
 *
 * The transform is baked into the layer's warp-quad corners, which is media
 * agnostic — but it was gated on 'video' in three separate places, so an
 * image clip could not be resized or repositioned at all. Video and image are
 * both plain 2D media in the quad and behave identically here. The richer
 * types are deliberately left out: splat, model3d and gpu carry their own
 * position/scale controls, and stacking a second transform on top of those
 * would double-apply.
 */
function clipSupportsTransform(clip: { type?: string } | null | undefined): boolean {
  return clip?.type === 'video' || clip?.type === 'image';
}

/** Convert a quantization grid label to its size in beats (4/4 assumed). */
function gridToBeats(grid: QuantizationGrid): number {
  switch (grid) {
    case '1/4':  return 1;
    case '1/2':  return 2;
    case '1bar': return 4;
    case '2bar': return 8;
    case '4bar': return 16;
    default:     return 0;
  }
}

/**
 * Compute the next wall-clock time (performance.now() ms) that aligns to
 * the requested grid. Returns the current time if grid is 'off' so callers
 * can use the same code path for unscheduled triggers.
 */
export function nextQuantumWallTime(grid: QuantizationGrid): number {
  return nextLaunchBoundary(gridToBeats(grid));
}
function launchDeadline(grid: QuantizationGrid) {
  const now = performance.now();
  const { beat, beatMs } = launchClockPosition(now);
  // Bars are the playing show's own bars (3 quarters in 3/4).
  const { size, origin } = launchGrid(gridToBeats(grid), now);
  const fireBeat = size > 0 ? origin + Math.ceil((beat - origin + 0.001) / size) * size : beat;
  return { fireBeat, fireAt: now + (fireBeat - beat) * beatMs };
}

// rAF tick state — only runs when there are pending triggers
let nativeOwnsQueuedTrigger: (id: string) => boolean = () => false;
// Half a frame. Launches fire from fireBeat; the stored deadline only has to
// follow tempo changes, not every jitter of the beat clock.
const QUEUE_RETIME_MS = 8;
let quantTickHandle: number | null = null;
function ensureQuantTickRunning(launcher: { update: any }) {
  if (quantTickHandle !== null) return;
  const tick = () => {
    quantTickHandle = null;
    let firedTriggers: PendingTrigger[] = [];
    const now = performance.now();
    const clock = launchClockPosition(now);
    const fireAtNow = (p: PendingTrigger) => p.fireBeat === undefined
      ? p.fireAt : now + Math.max(0, p.fireBeat - clock.beat) * clock.beatMs;
    const isDue = (p: PendingTrigger) => !nativeOwnsQueuedTrigger(p.id) && fireAtNow(p) <= now + 0.00001;
    // A tempo change moves the beat a launch waits for.
    const retimed = (p: PendingTrigger) => !nativeOwnsQueuedTrigger(p.id) && Math.abs(fireAtNow(p) - p.fireAt) > QUEUE_RETIME_MS;
    // Only write the store when something fires or the tempo moved a
    // deadline. Every write notifies the whole deck (output layers, native
    // sync, the panels), and a queued launch can wait several bars.
    if (getStore(vjClipLauncher).pendingTriggers.some(p => isDue(p) || retimed(p))) {
      launcher.update((s: VJClipLauncherState) => {
        firedTriggers = s.pendingTriggers.filter(isDue);
        return { ...s, pendingTriggers: s.pendingTriggers.flatMap(p =>
          firedTriggers.includes(p) ? [] : [retimed(p) ? { ...p, fireAt: fireAtNow(p) } : p]) };
      });
    }
    // Fire triggers OUTSIDE the update so the immediate trigger path
    // (which itself calls update) doesn't recurse mid-mutation.
    if (firedTriggers.length) {
      for (const t of firedTriggers) {
        const current = getStore(vjClipLauncher);
        if (!queuedTriggerStillMatches(t, current)) continue;
        if (t.kind === 'column') vjClipLauncher.triggerColumnNow(t.columnIndex, t.bank, t.layerIndices);
        else immediateTriggerClip(t.layerIndex, t.columnIndex, t.bank, true);
      }
    }
    // Continue ticking if anything is still queued
    const after = getStore(vjClipLauncher);
    if (after.pendingTriggers.length > 0) {
      quantTickHandle = requestAnimationFrame(tick);
    }
  };
  quantTickHandle = requestAnimationFrame(tick);
}

/** Forward decl — populated below by createVJClipLauncherStore. */
let immediateTriggerClip: (layerIndex: number, columnIndex: number, deck: VJDeck, preserveHold?: boolean) => void = () => {};

// Cache for video elements to persist playback
const videoElementCache = new Map<string, HTMLVideoElement>();

/**
 * Dedicated element cache for clips that opted into audio playback.
 *
 * ELEMENT POLICY — audio-enabled clips NEVER use `videoElementCache`.
 *
 * `AudioContext.createMediaElementSource(el)` is permanent and one-shot: it
 * removes `el` from the default audio output for the rest of its life, and a
 * second call on the same element throws InvalidStateError. Meanwhile
 * `videoElementCache` is a *pool* — `ensureClipVideoElement()` re-`src`s a
 * cached element in place whenever a clip's source changes. Handing a
 * WebAudio-wired element back to that pool would silently route a different
 * file through a gain node the user thinks belongs to the old clip, and any
 * code path that tried to re-wire it would throw.
 *
 * So: audible clips get their own map, their own elements, and an explicit
 * teardown (`releaseAudibleClipElement`) that detaches the bus first. The
 * price is one extra decoder per audible clip, which is exactly the cost of
 * the feature — the native core decodes with `-an` and cannot supply audio.
 */
const audibleVideoElementCache = new Map<string, HTMLVideoElement>();

/** True when this clip has explicitly opted into audio playback. */
function clipWantsAudio(clip: VJClip | null | undefined): boolean {
  return !isDesktopApp && !!clip && clip.type === 'video' && clip.audioPlayback === true;
}

/** Transport snapshot the clip audio bus chases. Mirrors the wrapped
 *  playhead time the VJ panel shows, computed from the same native anchors
 *  the render authority uses. */
function clipAudioTransport(clip: VJClip): ClipAudioTransport | null {
  const duration = Number(clip.durationSeconds ?? clip.videoElement?.duration);
  const hasDuration = Number.isFinite(duration) && duration > 0;
  const nativeTime = Number(clip._nativePlaybackTimeSeconds);
  const elementTime = Number(clip.videoElement?.currentTime);
  let time = Number.isFinite(nativeTime) && nativeTime >= 0
    ? nativeTime
    : Number.isFinite(elementTime) && elementTime >= 0
      ? elementTime
      : 0;
  const anchorMs = Number(clip._nativePlaybackUpdatedAtMs);
  const rate = Number(clip.playbackRate) || 1;
  const paused = clip.isPlaying === false;
  if (!paused && Number.isFinite(anchorMs)) {
    time += Math.max(0, performance.now() - anchorMs) / 1000 * rate;
  }
  const trimStart = hasDuration ? duration * Math.max(0, Math.min(1, clip.trimStart ?? 0)) : 0;
  const trimEnd = hasDuration ? duration * Math.max(0, Math.min(1, clip.trimEnd ?? 1)) : 0;
  const loop = (clip.playbackMode ?? 'loop') !== 'once';
  if (hasDuration) {
    const range = Math.max(0.001, trimEnd - trimStart);
    time = loop
      ? trimStart + (((time - trimStart) % range) + range) % range
      : Math.max(trimStart, Math.min(trimEnd, time));
  }
  return {
    timeSeconds: nativeVideoTransportSnapshot(clip).timeSeconds,
    playbackRate: rate,
    paused: paused || clip.playbackMode === 'bounce',
    loop,
    trimStartSeconds: trimStart,
    trimEndSeconds: trimEnd,
    seekGeneration: Math.max(0, Math.round(Number(clip._nativePlaybackSeekSeq ?? 0))),
    durationSeconds: hasDuration ? duration : undefined,
  };
}

/** Build (once) and wire the dedicated audible element for a clip. */
function ensureAudibleClipElement(clip: VJClip): HTMLVideoElement | undefined {
  if (!clipWantsAudio(clip) || !clip.src || clip.src.startsWith('live://')) return undefined;

  let el = audibleVideoElementCache.get(clip.id);
  if (el && el.src !== clip.src) {
    // Source swap: the old element is permanently bound to WebAudio, so it
    // can never be reused for a different file. Retire it outright.
    releaseAudibleClipElement(clip.id);
    el = undefined;
  }

  if (!el) {
    el = document.createElement('video');
    if (!shouldSkipVideoCors(clip.src)) el.crossOrigin = 'anonymous';
    // The bus owns wrapping (element `loop` would wrap to 0, not to trimStart)
    // and owns un-muting. It starts muted like every other element in the app.
    el.loop = false;
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.src = clip.src;
    audibleVideoElementCache.set(clip.id, el);
  }

  const id = clip.id;
  clipAudioBus.attachClip(id, el, {
    volume: clip.audioVolume ?? 1,
    muted: clip.audioMuted === true,
    provider: () => {
      const current = latestClipById(id);
      return current ? clipAudioTransport(current) : null;
    },
  });
  return el;
}

/** Tear down a clip's audible element (bus first, then the element). */
function releaseAudibleClipElement(clipId: string): void {
  clipAudioBus.detachClip(clipId);
  const el = audibleVideoElementCache.get(clipId);
  if (!el) return;
  try { el.pause(); } catch { /* ignore */ }
  el.removeAttribute('src');
  try { el.load(); } catch { /* ignore */ }
  audibleVideoElementCache.delete(clipId);
}

/** Latest store copy of a clip by id — the transport provider must read
 *  through to current state, not the snapshot captured at attach time
 *  (the store replaces clip objects on every prop update). */
let latestClipById: (id: string) => VJClip | null = () => null;

// Cache for VJ source objects (keeps textures persistent)
const vjSourceCache = new Map<string, MediaSource>();

function releaseVJSourceCacheEntry(key: string): void {
  const source = vjSourceCache.get(key);
  if (source?.texture) {
    try { source.texture.dispose?.(); } catch { /* ignore */ }
    source.texture = undefined;
  }
  vjSourceCache.delete(key);
}

function clearVJSourceCache(): void {
  for (const key of [...vjSourceCache.keys()]) releaseVJSourceCacheEntry(key);
}

function shouldSkipVideoCors(src: string | undefined): boolean {
  // Skip only schemes that are same-origin or in-memory. `ghost-asset://`
  // is served by Electron's custom protocol on a DIFFERENT origin, so the
  // video element MUST set crossOrigin='anonymous' before src — otherwise
  // WebGL throws "SecurityError: ... contains cross-origin data" the
  // moment Three.js tries to upload the frame as a texture. Pair this with
  // the Access-Control-Allow-Origin headers in main.js's protocol handler.
  return !src || /^(blob:|file:|data:)/i.test(src);
}

const forgeWorldClips = new WeakMap<VJClip, VJClip | null>();

/**
 * The clip a deck plays. A Forge world clip whose world is a Glass & Liquid
 * preset plays as that GPU layer (forgeWorldGpuContent; one copy per clip, so
 * its identity holds); any other world holds its slot and plays nothing.
 */
function playableClip(clip: VJClip | null | undefined): VJClip | null {
  if (!clip) return null;
  // The Apparition engine draws Map Blocks; a build without it plays nothing.
  if (clip.type === 'map-blocks') return clip.mapBlocksContent && apparitionAvailable() ? clip : null;
  if (clip.type !== 'ghworld') return clip;
  if (!forgeWorldClips.has(clip)) {
    const content = forgeWorldGpuContent(clip.forgeWorld?.id);
    forgeWorldClips.set(clip, content ? { ...clip, type: 'gpu', gpuLayerContent: content } : null);
  }
  return forgeWorldClips.get(clip) ?? null;
}

function mediaTypeForClip(clip: VJClip): 'shader' | 'video' | 'image' | 'threejs' | 'p5js' | 'color' | 'spout' | 'effect' {
  if (clip.type === 'shader') return 'shader';
  if (clip.type === 'video') return 'video';
  if (clip.type === 'threejs' || clip.type === 'synthvision') return 'threejs';
  if (clip.type === 'jsanimation') return clip.jsAnimation?.animationType === 'p5js' ? 'p5js' : 'threejs';
  if (clip.type === 'p5js') return 'p5js';
  if (clip.type === 'spout') return 'spout';
  if (clip.type === 'effect' || clip.type === 'interactive') return 'effect';
  if (clip.type === 'gpu' || clip.type === 'text' || clip.type === 'svg'
    || clip.type === 'lines' || clip.type === 'lightpainting' || clip.type === 'color' || clip.type === 'ghworld'
    || clip.type === 'map-blocks') return 'color';
  return 'image';
}

function ensureClipVideoElement(clip: VJClip): HTMLVideoElement | undefined {
  if (!clip || clip.type !== 'video') return clip.videoElement;

  // Audio-enabled clips live in their own cache and are the ONLY elements in
  // the app that ever get un-muted. See `audibleVideoElementCache` above for
  // why they must not share the pooled cache.
  if (clipWantsAudio(clip)) {
    const audible = ensureAudibleClipElement(clip);
    if (audible) {
      // Retire any pooled element this clip previously used so we never keep
      // two decoders of the same file alive.
      const pooled = videoElementCache.get(clip.id);
      if (pooled && pooled !== audible) {
        try { pooled.pause(); } catch { /* ignore */ }
        pooled.removeAttribute('src');
        try { pooled.load(); } catch { /* ignore */ }
        videoElementCache.delete(clip.id);
      }
      clip.isPlaying = clip.isPlaying ?? true;
      clip.videoElement = audible;
      return audible;
    }
  } else if (audibleVideoElementCache.has(clip.id)) {
    // Audio was turned off — drop the audible element entirely and fall back
    // to the normal pooled path below.
    releaseAudibleClipElement(clip.id);
    clip.videoElement = undefined;
  }

  if (clip.videoElement && (clip.src?.startsWith('live://') || clip.videoElement.srcObject)) {
    videoElementCache.set(clip.id, clip.videoElement);
    clip.isPlaying = clip.isPlaying ?? true;
    return clip.videoElement;
  }

  // A phone feed reaches the render core by upload; a <video> pointed at its
  // live:// address would only fail to load.
  if (isPhoneFeedUri(clip.src)) return undefined;

  if (!clip.src) return clip.videoElement;

  let videoEl = videoElementCache.get(clip.id);
  if (videoEl && videoEl.src !== clip.src) {
    try { videoEl.pause(); } catch { /* ignore */ }
    videoEl.removeAttribute('src');
    videoElementCache.delete(clip.id);
    videoEl = undefined;
  }

  if (!videoEl) {
    videoEl = document.createElement('video');
    if (!shouldSkipVideoCors(clip.src)) {
      videoEl.crossOrigin = 'anonymous';
    }
    // Every resident grid clip has one of these. Beside the render core it
    // loads metadata only and never plays: the core decodes the clip.
    configureSourceVideoElement(videoEl);
    videoEl.src = clip.src;
    clip.isPlaying = clip.isPlaying ?? true;

    if (!sourceVideoIsMetadataOnly()) {
      const v = videoEl;
      const tryPlay = () => {
        if (clip.isPlaying === false || clip.playbackMode === 'bounce' || (clip.playbackRate ?? 1) < 0) return;
        playSourceVideoElement(v);
      };
      if (v.readyState >= 2) tryPlay();
      else v.addEventListener('loadeddata', tryPlay, { once: true });
    }
    videoElementCache.set(clip.id, videoEl);
  }

  clip.videoElement = videoEl;
  return videoEl;
}

const pendingNativeVideoMetadataArms = new Set<string>();

function knownClipDurationSeconds(
  clip: VJClip,
  video = clip.videoElement,
): number | undefined {
  const candidate = Number(clip.durationSeconds ?? video?.duration);
  return Number.isFinite(candidate) && candidate > 0 ? candidate : undefined;
}

function clipLaunchTimeSeconds(
  clip: VJClip,
  duration = knownClipDurationSeconds(clip),
): number {
  return nativeVideoLaunchTime(clip, duration);
}

function armVJVideoClip(clip: VJClip, force = false): HTMLVideoElement | undefined {
  if (clip.type !== 'video' || !clip.src || clip.src.startsWith('live://')) {
    return ensureClipVideoElement(clip);
  }

  const video = ensureClipVideoElement(clip);
  const duration = knownClipDurationSeconds(clip, video);
  if (duration) clip.durationSeconds = duration;
  const currentSeekGeneration = Number(clip._nativePlaybackSeekSeq);
  const nextSeekGeneration = Number.isFinite(currentSeekGeneration)
    ? Math.max(0, Math.floor(currentSeekGeneration)) + 1
    : 1;

  armNativeLibraryVideo({
    id: clip.id,
    src: clip.src,
    assetRef: clip._assetRef,
    videoElement: video,
    seekGeneration: nextSeekGeneration,
    playbackRate: clip.playbackRate ?? 1,
    playbackMode: clip.playbackMode ?? 'loop',
    durationSeconds: duration,
    videoWidth: clip.videoWidth, videoHeight: clip.videoHeight,
    trimStart: clip.trimStart ?? 0,
    trimEnd: clip.trimEnd ?? 1,
  }, force);

  if (!duration && video && !pendingNativeVideoMetadataArms.has(clip.id)) {
    pendingNativeVideoMetadataArms.add(clip.id);
    video.addEventListener('loadedmetadata', () => {
      pendingNativeVideoMetadataArms.delete(clip.id);
      const nextDuration = knownClipDurationSeconds(clip, video);
      if (nextDuration) clip.durationSeconds = nextDuration;
      armVJVideoClip(clip);
    }, { once: true });
  }

  return video;
}

/**
 * Re-exported so callers that already reach for these keep working; the rule
 * itself lives in nativeTransport, shared with mapping mode so the two cannot
 * drift apart.
 */
export const CLIP_POSITION_SYNC_DRIFT_SECONDS = NATIVE_POSITION_DRIFT_SECONDS;

/** Where this clip's playhead is right now, predicted from the native anchor. */
export function predictedClipPlayheadSeconds(clip: VJClip, nowMs = performance.now()): number {
  return predictNativePlayheadSeconds(clip, nowMs);
}

function triggerNativeVJVideoClip(clip: VJClip, nowMs = performance.now()): number {
  // Trigger is a pure handoff to an already-armed native decoder. Never call
  // ensure/arm here: creating browser media or issuing a prefetch RPC on the
  // click path lets decoder setup race ahead of the urgent native bind.
  const video = clip.videoElement || videoElementCache.get(clip.id);
  const duration = knownClipDurationSeconds(clip, video);
  const timeSeconds = clipLaunchTimeSeconds(clip, duration);
  if (duration) clip.durationSeconds = duration;
  clip.isPlaying = true;
  clip._nativePlaybackDirection = (clip.playbackRate ?? 1) < 0 ? -1 : 1;
  clip._nativePlaybackTimeSeconds = timeSeconds;
  clip._nativePlaybackUpdatedAtMs = nowMs;
  clip._nativePlaybackSeekSeq = Number.isFinite(Number(clip._nativePlaybackSeekSeq))
    ? Math.floor(Number(clip._nativePlaybackSeekSeq)) + 1
    : 1;
  return timeSeconds;
}

function requestImmediateNativeVJSync(clips: Array<VJClip | null | undefined> = []): void {
  if (typeof window === 'undefined') return;
  const videoSourceIds = Array.from(new Set(
    clips
      .filter((clip): clip is VJClip => !!clip && clip.type === 'video')
      .map((clip) => clip.id),
  ));
  window.dispatchEvent(new CustomEvent('ghost:native-vj-layers-sync', {
    detail: {
      urgent: true,
      videoSourceIds,
      triggeredAtMs: performance.now(),
      // Start preparing the next trigger as soon as the core has claimed
      // this one. A fixed 75 ms timer wasted most of a sixteenth note and
      // could also reap the warm session before a delayed handoff claimed it.
      onVideoHandoff: () => {
        for (const clip of clips) {
          if (clip?.type === 'video') armVJVideoClip(clip);
        }
      },
    },
  }));
}

function syncBrowserVideoAfterNativeTrigger(
  incoming: VJClip | null | undefined,
  outgoing: VJClip | null | undefined,
  startSeconds: number,
): void {
  // Browser video elements support metadata and transport UI only in the
  // native build. Keep their seek/play work behind the native handoff so it
  // can never add latency to visible output.
  queueMicrotask(() => {
    const incomingVideo = incoming?.type === 'video'
      ? (incoming.videoElement || videoElementCache.get(incoming.id))
      : undefined;
    if (incomingVideo) {
      try { incomingVideo.currentTime = startSeconds; } catch { /* media may still be loading */ }
      incoming!.isPlaying = true;
      if (incoming!.playbackMode === 'bounce' || (incoming!.playbackRate ?? 1) < 0) incomingVideo.pause();
      else if (incomingVideo.paused) playSourceVideoElement(incomingVideo);
    }

    if (outgoing?.type === 'video' && !vjClipTransitions.referencesClip(outgoing.id)) {
      const outgoingVideo = outgoing.videoElement || videoElementCache.get(outgoing.id);
      if (outgoingVideo && outgoingVideo !== incomingVideo) {
        try { outgoingVideo.pause(); } catch { /* ignore */ }
      }
    }
  });
}

function pauseClipRuntime(clip: VJClip | null | undefined): void {
  if (!clip || clip.type !== 'video') return;
  const videoEl = clip.videoElement || videoElementCache.get(clip.id);
  if (!videoEl) return;
  try { videoEl.pause(); } catch { /* ignore */ }
  clip.isPlaying = false;
}

// Clip ids that may own a hidden page (a built-in Three.js iframe made by
// setClip, or a JS animation page the canvas makes for the clip's source).
// Both are keyed by clip id.
const clipPageIds = new Set<string>();

function clipHasRuntime(clipId: string): boolean {
  if (videoElementCache.has(clipId) || audibleVideoElementCache.has(clipId) || clipPageIds.has(clipId)) return true;
  for (const source of vjSourceCache.values()) if (source.id === clipId) return true;
  return false;
}

/** Every clip id the launcher still holds: live grids, every block's grids,
 *  both decks' playing clips. */
function referencedClipIds(state: VJClipLauncherState): Set<string> {
  const ids = new Set<string>();
  const addGrid = (grid: (VJClip | null)[][] | undefined) => {
    if (!Array.isArray(grid)) return;
    for (const row of grid) if (Array.isArray(row)) for (const clip of row) if (clip?.id) ids.add(clip.id);
  };
  addGrid(state.clipGrid);
  addGrid(state.bankBClipGrid);
  for (const block of state.blocks ?? []) { addGrid(block.clipGrid); addGrid(block.bankBClipGrid); }
  for (const states of [state.layerStates, state.bankBLayerStates]) {
    if (Array.isArray(states)) for (const layer of states) if (layer?.activeClip?.id) ids.add(layer.activeClip.id);
  }
  return ids;
}

/** Drop everything held for a clip: its video elements, cached render
 *  sources and hidden page. */
function releaseClipRuntime(clipId: string): void {
  // Audible clips: detach from the bus BEFORE dropping the element, so the
  // gain node and MediaElementAudioSourceNode go with it.
  releaseAudibleClipElement(clipId);
  const video = videoElementCache.get(clipId);
  videoElementCache.delete(clipId);
  // A live capture element belongs to the media tray, which stops the
  // capture once nothing uses it. Only forget it here.
  if (video && !video.srcObject) {
    try { video.pause(); } catch { /* ignore */ }
    video.removeAttribute('src');
    try { video.load(); } catch { /* ignore */ }
  }
  for (const [key, source] of vjSourceCache) {
    if (source.id === clipId) releaseVJSourceCacheEntry(key);
  }
  if (clipPageIds.delete(clipId)) {
    try { disposeThreeJSIframeContext(clipId); } catch { /* ignore */ }
    try { disposeJSAnimationContext(clipId); } catch { /* ignore */ }
  }
}

/** Release a removed clip's runtime unless the same clip id is still
 *  referenced somewhere else (another cell, the other bank, an inactive
 *  block, an active deck slot, or a running transition — bank copies share
 *  clip ids). Without this, every video clip deleted from the grid left its
 *  HTMLVideoElement (decoder + buffered media) alive in the cache for the
 *  rest of the session. Checked against the NEXT state so the cell being
 *  cleared doesn't count as a reference. */
function releaseClipRuntimeIfOrphaned(nextState: VJClipLauncherState, clipId: string): void {
  if (!clipId || vjClipTransitions.referencesClip(clipId) || !clipHasRuntime(clipId)) return;
  const gridHasClip = (grid: (VJClip | null)[][] | undefined) =>
    Array.isArray(grid) && grid.some(row => Array.isArray(row) && row.some(c => c?.id === clipId));
  const statesHaveClip = (states: VJLayerState[] | undefined) =>
    Array.isArray(states) && states.some(l => l?.activeClip?.id === clipId);
  if (gridHasClip(nextState.clipGrid) || gridHasClip(nextState.bankBClipGrid)) return;
  if (statesHaveClip(nextState.layerStates) || statesHaveClip(nextState.bankBLayerStates)) return;
  if ((nextState.blocks ?? []).some(block => gridHasClip(block.clipGrid) || gridHasClip(block.bankBClipGrid))) return;
  releaseClipRuntime(clipId);
}

/** Release the runtime of every clip nothing references any more. For
 *  removals that drop many clips at once (a block, a row, a column). */
function pruneOrphanedClipRuntimes(state: VJClipLauncherState): void {
  const candidates = new Set<string>([...videoElementCache.keys(), ...audibleVideoElementCache.keys(), ...clipPageIds]);
  for (const source of vjSourceCache.values()) if (source.id) candidates.add(source.id);
  if (!candidates.size) return;
  const referenced = referencedClipIds(state);
  for (const clipId of candidates) {
    if (!referenced.has(clipId) && !vjClipTransitions.referencesClip(clipId)) releaseClipRuntime(clipId);
  }
}

/**
 * The VJ rows' feeds are running: VJ mode is live, or a show takeover is
 * sampling them. Feed work (clip layers, clip transitions, beat-synced video,
 * autopilot, queued native cuts) follows this; choosing the output follows
 * `isLive` alone.
 */
export function vjFeedsRunning(s: Pick<VJClipLauncherState, 'isLive' | 'takeoverLive'>): boolean {
  return s.isLive || !!s.takeoverLive;
}

/** A VJ picture a show takeover is showing: one row, the mix, or a group. */
export type VJTakeoverSample =
  | { kind: 'row'; deck: VJDeck; row: number }
  | { kind: 'mix' }
  | { kind: 'group'; groupId: string };

/** The rows behind the pictures a takeover shows (the mix is every row; a
 *  group is its rows on both decks). */
export function vjTakeoverRows(
  state: Pick<VJClipLauncherState, 'layerStates' | 'bankBLayerStates' | 'groups'>,
  samples: readonly VJTakeoverSample[],
): { A: Set<number>; B: Set<number> } {
  const rows = { A: new Set<number>(), B: new Set<number>() };
  const all = (deck: VJDeck) => pickLayerStates(state as VJClipLauncherState, deck).forEach((_, i) => rows[deck].add(i));
  for (const sample of samples) {
    if (sample.kind === 'mix') { all('A'); all('B'); continue; }
    if (sample.kind === 'row') { rows[sample.deck].add(sample.row); continue; }
    const group = state.groups?.find(g => g.id === sample.groupId);
    if (!group) continue;
    for (let i = group.first; i <= group.last; i++) { rows.A.add(i); rows.B.add(i); }
  }
  return rows;
}

// What the show's takeover is showing (session only, set with takeoverLive).
let takeoverSamples: VJTakeoverSample[] = [];
let takeoverSamplesKey = '[]';
// Told when the rows a takeover shows change (the beat phase follower).
let takeoverSamplesChanged: (() => void) | null = null;
// VJ mode was left while a takeover kept rows playing: they stop when the
// takeover no longer needs them (unless VJ mode is back by then).
let stopWhenTakeoverEnds = false;
// A stop-all kept rows a takeover shows: 'A:1' → the clip it kept there. Each
// stops when the takeover no longer shows its row, if that clip still plays.
const stopWhenUnsampled = new Map<string, string>();

/** Feeds that run the set: live (on screen or in the background while another
 *  workspace is in view), or a takeover sampling them. */
function vjFeedsActive(s: Pick<VJClipLauncherState, 'isLive' | 'takeoverLive'>): boolean {
  return s.isLive || !!s.takeoverLive;
}

/**
 * The Perform set is running: on screen (`isOpen`), or live in the background
 * while Map, Timeline or Studio is in view. Leaving Perform never stops it;
 * only ending the set (or closing the project) does.
 */
export function vjSetRunning(s: Pick<VJClipLauncherState, 'isOpen' | 'isLive'>): boolean {
  return s.isOpen || s.isLive;
}

/** The set is live but Perform is not the workspace in view. */
export function vjSetInBackground(s: Pick<VJClipLauncherState, 'isOpen' | 'isLive'>): boolean {
  return s.isLive && !s.isOpen;
}

// The live set has fired its first clip (see vjOnOutputs).
let vjOnAirLatched = false;

/**
 * The live set owns the outputs. Opening VJ makes the set live at once, but
 * the outputs keep showing Mapping until the first clip is fired (queued or
 * playing). From then until the set ends VJ owns them, so Stop All still
 * blacks them out. A stale Stop All from an earlier set does not count.
 */
export function vjOnOutputs(
  s: Pick<VJClipLauncherState, 'isLive' | 'layerStates' | 'bankBLayerStates' | 'pendingTriggers'>,
): boolean {
  if (!s.isLive) { vjOnAirLatched = false; return false; }
  if (!vjOnAirLatched) {
    vjOnAirLatched = (s.pendingTriggers?.length ?? 0) > 0
      || [s.layerStates, s.bankBLayerStates].some((states) => Array.isArray(states) && states.some((layer) => !!layer?.activeClip));
  }
  return vjOnAirLatched;
}

function vjTransitionRowIsVisible(state: VJClipLauncherState, deck: VJDeck, layerIndex: number): boolean {
  // MAP rows play ordinary clips too (surfaces bound to a row show them),
  // so their clip transitions run exactly as in MIX and STAGE.
  if (!vjFeedsRunning(state) || (deck === 'B' && !state.crossfaderEnabled)) return false;
  const states = pickLayerStates(state, deck);
  const layer = states[layerIndex];
  return !!layer && !layer.mute && (!states.some(entry => entry.solo) || layer.solo);
}

function cancelHiddenVJClipTransitions(state: VJClipLauncherState, deck: VJDeck): void {
  for (const transition of get(vjClipTransitions).values()) {
    if (transition.deck === deck && !vjTransitionRowIsVisible(state, deck, transition.layerIndex)) {
      vjClipTransitions.cancel(deck, transition.layerIndex, transition.token);
    }
  }
}

function beginVJClipTransition(state: VJClipLauncherState, deck: VJDeck, layerIndex: number, incoming: VJClip, launchGroup?: number): void {
  const layer = pickLayerStates(state, deck)[layerIndex];
  if (!layer) return;
  const config = effectiveClipTransition(layer, incoming);
  vjClipTransitions.begin(deck, layerIndex, layer.activeClip, incoming,
    vjTransitionRowIsVisible(state, deck, layerIndex) ? config.duration : 0, config.style, undefined, undefined, launchGroup);
}

// Capture queued content identity, not mutable clip objects. Grid edits and
// block changes must never turn a queued button into a different launch.
function queuedClipIds(state: VJClipLauncherState, bank: VJDeck, column: number, layer?: number): (string | null)[] {
  const grid = pickGrid(state, bank);
  return layer === undefined ? grid.map(row => row[column]?.id ?? null) : [grid[layer]?.[column]?.id ?? null];
}
function queuedTriggerStillMatches(trigger: PendingTrigger, state: VJClipLauncherState): boolean {
  if (trigger.blockId !== undefined && trigger.blockId !== state.activeBlockId) return false;
  if (trigger.columnIndex < 0 || trigger.columnIndex >= state.numColumns) return false;
  if (trigger.kind !== 'column' && (trigger.layerIndex < 0 || trigger.layerIndex >= state.numLayers)) return false;
  if (trigger.kind !== 'column' && pickLayerStates(state, trigger.bank)[trigger.layerIndex]?.locked) return false;
  if (trigger.autopilotSource) {
    if (pickLayerStates(state, trigger.bank)[trigger.layerIndex]?.autopilotPaused) return false;
    const clip = pickLayerStates(state, trigger.bank)[trigger.layerIndex]?.activeClip;
    if (!clip || clip.isPlaying === false || autopilotSourceToken(clip, pickLayerStates(state, trigger.bank)[trigger.layerIndex]?.autopilot) !== trigger.autopilotSource) return false;
  }
  if (!trigger.clipIds) return true;
  const current = queuedClipIds(state, trigger.bank, trigger.columnIndex, trigger.kind === 'column' ? undefined : trigger.layerIndex);
  return current.length === trigger.clipIds.length && current.every((id, index) =>
    (trigger.kind === 'column' && trigger.layerIndices && !trigger.layerIndices.includes(index)) || id === trigger.clipIds![index]);
}

function autopilotSourceToken(clip: VJClip, config?: VJAutopilot): string {
  return JSON.stringify([clip.id, clip._launchGeneration ?? 0, clip._nativePlaybackSeekSeq ?? 0, config, clip.trimStart, clip.trimEnd]);
}
let launchGeneration = 0;

/** Protect the currently playing clip, including empty destination columns. */
function ignoresColumn(row: VJLayerState): boolean {
  return row.activeClip?.ignoreColumnTrigger ?? row.ignoreColumnTrigger ?? false;
}

// ===== Crossfader position =====
// The fader moves every frame while it is ridden. Writing each step into the
// launcher state woke every subscriber of the whole deck (both panels, the
// renderer sync, the audio mix, controller feedback) for a value only a few of
// them show, and the fader stuttered. Its position lives in its own store;
// the launcher state picks it up when the fader comes to rest, or with the
// next change to anything else in the deck.
const crossfaderPosition = writable(0);
export const vjCrossfader = { subscribe: crossfaderPosition.subscribe };
const CROSSFADER_REST_MS = 120;

// Create the store
function createVJClipLauncherStore() {
  const { subscribe, set: setStore, update: updateStore } = writable<VJClipLauncherState>(createDefaultState());
  const holds = new Map<string, { clipId: string; column: number; inputs: Set<string> }>();
  const rowKey = (deck: VJDeck, row: number) => `${deck}:${row}`;
  // True while the fader has moved since the state last carried its position.
  let crossfaderMoved = false;
  let crossfaderRestTimer: ReturnType<typeof setTimeout> | null = null;
  const settleCrossfader = () => {
    crossfaderMoved = false;
    if (crossfaderRestTimer) clearTimeout(crossfaderRestTimer);
    crossfaderRestTimer = null;
  };
  const carryCrossfader = (state: VJClipLauncherState): VJClipLauncherState => {
    if (!crossfaderMoved) return state;
    settleCrossfader();
    const value = get(crossfaderPosition);
    return state.crossfaderValue === value ? state : { ...state, crossfaderValue: value };
  };
  const moveCrossfader = (value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    if (clamped === get(crossfaderPosition)) return;
    crossfaderMoved = true;
    crossfaderPosition.set(clamped);
    if (crossfaderRestTimer) clearTimeout(crossfaderRestTimer);
    crossfaderRestTimer = setTimeout(() => {
      crossfaderRestTimer = null;
      if (crossfaderMoved) update(state => state);
    }, CROSSFADER_REST_MS);
  };
  let crossfaderGlideFrame: number | null = null;
  const cancelCrossfaderGlide = () => {
    if (crossfaderGlideFrame !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(crossfaderGlideFrame);
    crossfaderGlideFrame = null;
  };
  // Anything else that moves the fader (a cut, a snapshot, a project load)
  // goes through the state; the position follows it.
  subscribe(state => {
    if (!crossfaderMoved) crossfaderPosition.set(state.crossfaderValue);
  });
  const set = (state: VJClipLauncherState) => {
    settleCrossfader();
    setStore(state);
  };
  const update = (change: (state: VJClipLauncherState) => VJClipLauncherState) => updateStore(current => {
    const before = carryCrossfader(current);
    let next = change(before);
    if (next.pendingTriggers.some(p => p.kind === 'column')) {
      next = { ...next, pendingTriggers: next.pendingTriggers.flatMap(p => {
        if (p.kind !== 'column') return [p];
        const rows = pickLayerStates(next, p.bank);
        const layerIndices = (p.layerIndices ?? rows.map((_, i) => i))
          .filter(i => rows[i] && !rows[i].locked && !ignoresColumn(rows[i]));
        return layerIndices.length ? [{ ...p, layerIndices }] : [];
      }) };
    }
    if (before.activeBlockId !== next.activeBlockId || before.mapMode !== next.mapMode
      || (vjFeedsRunning(before) && !vjFeedsRunning(next)) || (before.isOpen && !next.isOpen && !vjFeedsRunning(next))) holds.clear();
    for (const [key, hold] of holds) {
      const [deck, row] = key.split(':');
      if (pickGrid(next, deck as VJDeck)[Number(row)]?.[hold.column]?.id !== hold.clipId
        || (deck === 'B' && before.crossfaderEnabled && !next.crossfaderEnabled)) holds.delete(key);
    }
    if (!next.pendingTriggers.length) return next;
    const leaveLive = (vjFeedsRunning(before) && !vjFeedsRunning(next)) || (before.isOpen && !next.isOpen && !vjFeedsRunning(next));
    const changedContext = before.activeBlockId !== next.activeBlockId || before.mapMode !== next.mapMode;
    const pendingTriggers = leaveLive || changedContext ? [] : next.pendingTriggers.filter(trigger =>
      !(trigger.bank === 'B' && before.crossfaderEnabled && !next.crossfaderEnabled)
      && queuedTriggerStillMatches(trigger, next));
    return pendingTriggers.length === next.pendingTriggers.length ? next : { ...next, pendingTriggers };
  });
  // An update that changes something saved with the project.
  const edit = (change: (state: VJClipLauncherState) => VJClipLauncherState) => {
    let changed = false;
    update(state => {
      const next = change(state);
      changed = next !== state;
      return next;
    });
    if (changed) markVJEdited();
  };

  // Patch the playing video and its original grid cells even while another
  // block is browsed. Keep each block's other clip settings intact.
  const patchActiveVideo = (layerIndex: number, deck: VJDeck, patch: Partial<VJClip>, saved = false) => (saved ? edit : update)(state => {
    const rows = pickLayerStates(state, deck);
    const clip = rows[layerIndex]?.activeClip;
    if (!clip || clip.type !== 'video') return state;
    const next = [...rows];
    next[layerIndex] = { ...rows[layerIndex], activeClip: { ...clip, ...patch } };
    const mapGrid = (grid: (VJClip | null)[][]) => grid.map((row, index) => index === layerIndex
      ? row.map(cell => cell?.id === clip.id ? { ...cell, ...patch } : cell) : row);
    const grid = mapGrid(pickGrid(state, deck));
    const blocks = state.blocks.map(block => deck === 'A'
      ? { ...block, clipGrid: mapGrid(block.clipGrid) }
      : { ...block, bankBClipGrid: block.bankBClipGrid ? mapGrid(block.bankBClipGrid) : undefined });
    return { ...withDeck(state, deck, next, grid), blocks };
  });

  // Wire the module-level clip lookup used by the clip-audio transport
  // provider. The store replaces clip OBJECTS on every prop update, so the
  // provider must resolve by id on each tick rather than close over the
  // snapshot it was attached with — otherwise trim/rate/seek edits would
  // never reach the audio element.
  latestClipById = (id: string): VJClip | null => {
    if (!id) return null;
    const state = get({ subscribe });
    for (const states of [state.layerStates, state.bankBLayerStates]) {
      if (!Array.isArray(states)) continue;
      for (const layerState of states) {
        const clip = layerState?.activeClip;
        if (clip && clip.id === id) return clip;
      }
    }
    return null;
  };

  // Wire the module-level immediateTriggerClip closure so triggerClip() can
  // delegate to it AND so the rAF tick can fire queued triggers without
  // needing access to the store closure scope.
  immediateTriggerClip = (layerIndex, columnIndex, deck, preserveHold = false) => {
    if (pickLayerStates(get({ subscribe }), deck)[layerIndex]?.locked) return;
    if (!preserveHold) holds.delete(rowKey(deck, layerIndex));
    let didTrigger = false;
    let isReclick = false;
    let outgoingClip: VJClip | null = null;
    let incomingClip: VJClip | null = null;
    let incomingStartSeconds = 0;
    let presetOnly = false;

    update(state => {
      const targetGrid = pickGrid(state, deck);
      const targetLayerStates = pickLayerStates(state, deck);
      const newLayerStates = [...targetLayerStates];
      const clip = targetGrid[layerIndex]?.[columnIndex];
      if (!clip) return state;
      // Preset clips:
      //   - In MAP mode the preset occupies the VJ layer slot via
      //     activeClip and the Canvas MAP render branch composites it
      //     from the saved preset over the shared map. project.layers
      //     is NOT touched: the editor keeps its unsaved edits and the
      //     sequencer / keyframe transports keep running.
      //   - In MIX / STAGE firing a preset loads it into project.layers
      //     (a side effect; in STAGE it swaps the mapping topology) and
      //     the slot stays available for the user's real VJ content.
      //     Otherwise firing a preset would lock a VJ layer to "no
      //     content" (the preset is filtered out of vjOutputLayers) and
      //     shader/video fires on the same layer would appear to do
      //     nothing visually.
      if (clip.type === 'slide') {
        // A presentation's slide: the deck moves; this layer keeps playing what it was.
        if (clip.deckLayerId) runDeck(clip.deckLayerId, 'go', clip.slide ?? 1, clip.build ?? 0);
        didTrigger = false;
        return state;
      }
      if (clip.type === 'preset') {
        vjClipTransitions.cancel(deck, layerIndex);
        if (clip.presetId && !state.mapMode) {
          void import('./layers').then(({ project }) => {
            project.loadComposition(clip.presetId!, { recordHistory: false });
          }).catch((err) => {
            console.error('[VJ] preset load failed:', err);
          });
        }
        if (!state.mapMode) {
          // Side-effect only — leave the VJ layer slot's activeClip
          // alone so STAGE/MIX VJ workflow is preserved.
          didTrigger = false;
          return state;
        }
        const wasReclick = !!(newLayerStates[layerIndex].activeClip && newLayerStates[layerIndex].activeClip!.id === clip.id);
        if (wasReclick) {
          didTrigger = false;
          return state;
        }
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          activeColumn: columnIndex,
          activeClip: clip,
        };
        didTrigger = true;
        presetOnly = true;
        incomingClip = clip;
        const next = withDeck(state, deck, newLayerStates);
        return { ...next, stoppedAll: false };
      }
      if (clip.type === 'video') {
        incomingStartSeconds = triggerNativeVJVideoClip(clip);
      }

      const current = newLayerStates[layerIndex].activeClip;
      isReclick = !!(current && current.id === clip.id);
      outgoingClip = !isReclick ? current : null;
      // Clone video clips so retriggers publish their new native seek
      // generation even when the same grid cell is already active.
      const triggeredClip = { ...clip, _launchGeneration: ++launchGeneration };
      incomingClip = triggeredClip;
      beginVJClipTransition(state, deck, layerIndex, triggeredClip);

      // A retrigger is a real state transition. The cloned clip carries a
      // fresh native seek generation, allowing the core to present trim-in
      // immediately without rebuilding or rewarming the decoder.
      if (isReclick) {
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          activeColumn: columnIndex,
          activeClip: triggeredClip,
        };
        didTrigger = true;
        const next = withDeck(state, deck, newLayerStates);
        return { ...next, stoppedAll: false };
      }

      newLayerStates[layerIndex] = {
        ...newLayerStates[layerIndex],
        activeColumn: columnIndex,
        activeClip: triggeredClip,
      };
      didTrigger = true;
      const next = withDeck(state, deck, newLayerStates);
      return { ...next, stoppedAll: false };
    });

    const inc = incomingClip as VJClip | null;
    const out = outgoingClip as VJClip | null;

    if (didTrigger) {
      requestImmediateNativeVJSync([inc]);
      syncBrowserVideoAfterNativeTrigger(inc, out, incomingStartSeconds);
      // A MAP preset renders from its saved copy; restarting the editor's
      // keyframe transport would animate project.layers underneath it.
      if (!presetOnly) {
        keyframeTimeline.seek(0);
        keyframeTimeline.play();
      }
    }
  };

  return {
    subscribe,
    set,
    update,

    // Reset to default state
    reset() {
      holds.clear();
      stopWhenTakeoverEnds = false;
      stopWhenUnsampled.clear();
      releaseTempoNudgeInputs('');
      vjClipTransitions.clear();
      // Cleanup video elements
      for (const video of videoElementCache.values()) {
        video.pause();
        video.src = '';
      }
      videoElementCache.clear();
      for (const clipId of Array.from(audibleVideoElementCache.keys())) {
        releaseAudibleClipElement(clipId);
      }
      clearVJSourceCache();
      for (const clipId of clipPageIds) {
        try { disposeThreeJSIframeContext(clipId); } catch { /* ignore */ }
        try { disposeJSAnimationContext(clipId); } catch { /* ignore */ }
      }
      clipPageIds.clear();
      set(createDefaultState());
    },

    // Drop transient renderer-side VJ sources without touching the user's
    // clip grid. Used when exiting VJ so stale shader/canvas textures do
    // not linger behind the main editor.
    clearRuntimeSourceCache() {
      const state = get({ subscribe });
      // Rows a show takeover still shows keep their sources.
      const keep = state.takeoverLive ? vjTakeoverRows(state, takeoverSamples) : null;
      if (!keep) {
        vjClipTransitions.clear();
        clearVJSourceCache();
        return;
      }
      const kept = new Set<string>();
      for (const deck of ['A', 'B'] as const) {
        pickLayerStates(state, deck).forEach((ls, row) => {
          if (keep[deck].has(row) && ls.activeClip) kept.add(`vj-${row}${deck === 'B' ? '-B' : ''}-${ls.activeClip.id}`);
        });
      }
      for (const transition of [...get(vjClipTransitions).values()]) {
        if (!keep[transition.deck].has(transition.layerIndex)) vjClipTransitions.cancel(transition.deck, transition.layerIndex, transition.token);
      }
      for (const key of [...vjSourceCache.keys()]) if (!kept.has(key)) releaseVJSourceCacheEntry(key);
    },

    // Set VJ mode open state. Mirrors into the workspace store so the
    // tri-state activeWorkspace flag ('main' | 'vj' | 'stage') stays
    // consistent — required so a future Stage Designer overlay can
    // open and reliably close any active VJ panel without each call
    // site having to remember.  The `opts.fromWorkspace` escape hatch
    // is used when workspace.setActive() drives the close itself, to
    // avoid bouncing back through workspace and double-firing.
    setOpen(isOpen: boolean, opts?: { fromWorkspace?: boolean }) {
      if (!isOpen) releaseTempoNudgeInputs('');
      if (!isOpen && !vjFeedsRunning(get({ subscribe }))) vjClipTransitions.clear();
      // Open is the view only. A live set keeps its output, transports and
      // feeds when another workspace comes into view (vjFeedsActive follows
      // isLive, so Canvas never presents a stopped VJ frame). Ending the set
      // is setLive(false) plus the panel's teardown (endPerformSet).
      update(state => ({ ...state, isOpen }));
      if (!opts?.fromWorkspace) {
        void import('./workspace').then(({ workspace }) => {
          workspace.setActive(isOpen ? 'vj' : 'main');
        });
      }
    },

    // Set a clip in the grid for the given deck. Bank A also writes through
    // to the active block's persisted grid (Bank B has no block system).
    setClip(layerIndex: number, columnIndex: number, clip: VJClip | null, deck: VJDeck = 'A') {
      edit(state => {
        const protectedLayer = pickLayerStates(state, deck)[layerIndex];
        if (protectedLayer?.locked && protectedLayer.activeClip && protectedLayer.activeClip.id === pickGrid(state, deck)[layerIndex]?.[columnIndex]?.id) return state;
        const targetGrid = pickGrid(state, deck);
        const newGrid = targetGrid.map(row => [...row]);

        // Replacing/clearing an occupied cell: drop the old clip's cached
        // render source, and release its video element if this was the
        // last cell referencing it.
        const replacedClip = targetGrid[layerIndex]?.[columnIndex];
        if (replacedClip && replacedClip.id !== clip?.id) {
          const bankSuffix = deck === 'B' ? '-B' : '';
          releaseVJSourceCacheEntry(`vj-${layerIndex}${bankSuffix}-${replacedClip.id}`);
        }

        // If setting a video, create/get the video element. Match
        // LayerPanel.createMediaSource() — without playsInline + preload + an
        // explicit load-then-play sequence the element starts in HAVE_NOTHING
        // and the first VideoTexture sample comes back as a single black
        // frame. That's the "VJ video shows one stuck frame" bug.
        if (clip && clip.type === 'video') {
          armVJVideoClip(clip);
          let videoEl = videoElementCache.get(clip.id) || clip.videoElement;
          if (!videoEl) {
            videoEl = document.createElement('video');
            // Only set crossOrigin for remote URLs — blob:/file: would log a
            // CORS warning and refuse to load.
            if (!clip.src.startsWith('blob:') && !clip.src.startsWith('file:')) {
              videoEl.crossOrigin = 'anonymous';
            }
            configureSourceVideoElement(videoEl);
            videoEl.src = clip.src;
            // Default isPlaying to true — the layer is being triggered into
            // the deck, so playback should start. UI toggle (pause from the
            // VJ video controls panel) flips this to false later.
            clip.isPlaying = clip.isPlaying ?? true;
            // Wait for the first frame to decode, then play. DON'T call
            // `.load()` here — the `.src=` setter above already initiated
            // the resource selection algorithm. A second load() races the
            // first and, on Electron 42 / Chromium 130, aborts any pending
            // play() with AbortError + leaves the VideoTexture in an
            // INVALID_VALUE state on next upload (= the "horizontal lines /
            // freeze on rapid clip switch" bug).
            // Beside the render core the element stays metadata only.
            if (!sourceVideoIsMetadataOnly()) {
              const v = videoEl;
              const tryPlay = () => playSourceVideoElement(v);
              if (v.readyState >= 2) tryPlay();
              else v.addEventListener('loadeddata', tryPlay, { once: true });
            }
            videoElementCache.set(clip.id, videoEl);
          }
          clip.videoElement = videoEl;
        }

        // Every Map Blocks clip owns its wall: a copy dropped, filled or
        // pasted from another clip never shares the other's content.
        if (clip && clip.type === 'map-blocks') {
          clip = { ...clip, mapBlocksContent: portableMapBlocksContent(clip.mapBlocksContent) };
        }

        // If setting a threejs clip (built-in), create/get the iframe context
        if (clip && clip.type === 'threejs') {
          const context = createThreeJSIframeContext(clip.id, clip.src);
          clip.iframeElement = context.iframe;
          clipPageIds.add(clip.id);
        }

        // If setting an AI-generated JS animation (threejs or p5js with jsAnimation).
        // Under the native engine the sync runs these pages in offscreen hosts
        // while the clip is live; an editor iframe here would run the page a
        // second time, on the editor's own thread, and never be disposed.
        if (clip && (clip.type === 'jsanimation' || clip.type === 'p5js') && clip.jsAnimation && !(NATIVE_ENGINE_ONLY && isDesktopApp)) {
          const context = createJSAnimationContext(clip.id, clip.jsAnimation);
          clip.iframeElement = context.iframe;
          clipPageIds.add(clip.id);
        }

        newGrid[layerIndex][columnIndex] = clip;

        // Persist into the active block — both banks now live inside the
        // block so each block is a complete A+B scene.
        const newBlocks = state.blocks.map(block => {
          if (block.id !== state.activeBlockId) return block;
          if (deck === 'A') {
            const blockGrid = block.clipGrid.map(row => [...row]);
            blockGrid[layerIndex][columnIndex] = clip;
            return { ...block, clipGrid: blockGrid };
          }
          // Bank B
          const blockBankB = (block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns)).map(row => [...row]);
          blockBankB[layerIndex][columnIndex] = clip;
          return { ...block, bankBClipGrid: blockBankB };
        });

        const nextState = deck === 'A'
          ? { ...state, clipGrid: newGrid, blocks: newBlocks }
          : { ...state, bankBClipGrid: newGrid, blocks: newBlocks };
        if (replacedClip && replacedClip.id !== clip?.id) {
          releaseClipRuntimeIfOrphaned(nextState, replacedClip.id);
        }
        return nextState;
      });
    },

    // Clear a clip from the grid for the given deck
    clearClip(layerIndex: number, columnIndex: number, deck: VJDeck = 'A') {
      edit(state => {
        const protectedLayer = pickLayerStates(state, deck)[layerIndex];
        if (protectedLayer?.locked && protectedLayer.activeClip && protectedLayer.activeClip.id === pickGrid(state, deck)[layerIndex]?.[columnIndex]?.id) return state;
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);

        // Remove stale source cache entry for this clip (key includes bank
        // suffix when in dual-bank mode)
        const oldClip = targetGrid[layerIndex]?.[columnIndex];
        if (oldClip) {
          const bankSuffix = deck === 'B' ? '-B' : '';
          releaseVJSourceCacheEntry(`vj-${layerIndex}${bankSuffix}-${oldClip.id}`);
        }

        const newGrid = targetGrid.map(row => [...row]);
        newGrid[layerIndex][columnIndex] = null;

        // If this was the active clip, deactivate it and clear the reference
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeColumn === columnIndex) {
          vjClipTransitions.cancel(deck, layerIndex);
          newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeColumn: null, activeClip: null };
        }

        // Persist into the active block — both banks are part of the block.
        const newBlocks = state.blocks.map(block => {
          if (block.id !== state.activeBlockId) return block;
          if (deck === 'A') {
            const blockGrid = block.clipGrid.map(row => [...row]);
            blockGrid[layerIndex][columnIndex] = null;
            return { ...block, clipGrid: blockGrid };
          }
          const blockBankB = (block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns)).map(row => [...row]);
          blockBankB[layerIndex][columnIndex] = null;
          return { ...block, bankBClipGrid: blockBankB };
        });

        const nextState = deck === 'A'
          ? { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks }
          : { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks };
        if (oldClip) releaseClipRuntimeIfOrphaned(nextState, oldClip.id);
        return nextState;
      });
    },

    /** Clear all synthvision clips from the grid — called when VJ mode closes to prevent stale canvas refs.
     * Sweeps BOTH banks since synthvision clips can exist independently in each deck. */
    clearSynthVisionClips() {
      update(state => {
        let changed = false;

        const newGridA = state.clipGrid.map((row, li) =>
          row.map((clip, ci) => {
            if (clip?.type === 'synthvision') {
              releaseVJSourceCacheEntry(`vj-${li}-${clip.id}`);
              changed = true;
              return null;
            }
            return clip;
          })
        );

        const newGridB = state.bankBClipGrid.map((row, li) =>
          row.map((clip, ci) => {
            if (clip?.type === 'synthvision') {
              releaseVJSourceCacheEntry(`vj-${li}-B-${clip.id}`);
              changed = true;
              return null;
            }
            return clip;
          })
        );

        if (!changed) return state;

        for (const transition of get(vjClipTransitions).values()) {
          if (transition.outgoingClip.type === 'synthvision'
            || pickLayerStates(state, transition.deck)[transition.layerIndex]?.activeClip?.type === 'synthvision') {
            vjClipTransitions.cancel(transition.deck, transition.layerIndex, transition.token);
          }
        }

        const newLayerStatesA = state.layerStates.map((ls) => {
          if (ls.activeClip?.type === 'synthvision') {
            return { ...ls, activeColumn: null, activeClip: null };
          }
          return ls;
        });
        const newLayerStatesB = state.bankBLayerStates.map((ls) => {
          if (ls.activeClip?.type === 'synthvision') {
            return { ...ls, activeColumn: null, activeClip: null };
          }
          return ls;
        });

        // The active block holds the same cells; otherwise they come back
        // with a dead canvas on the next block switch.
        const blocks = state.blocks.map(block => block.id === state.activeBlockId
          ? { ...block, clipGrid: newGridA.map(row => [...row]), bankBClipGrid: newGridB.map(row => [...row]) }
          : block);

        return {
          ...state,
          blocks,
          clipGrid: newGridA,
          layerStates: newLayerStatesA,
          bankBClipGrid: newGridB,
          bankBLayerStates: newLayerStatesB,
        };
      });
    },

    // Launch a Performer source directly into a deck layer without writing it
    // into the user's clip grid. Keyboard cells are instruments, not aliases
    // for VJ grid column 0; persisting them there caused a key assigned on
    // Deck A to be copied into Deck B when B happened to be selected.
    launchTransientClip(layerIndex: number, clip: VJClip, deck: VJDeck = 'A') {
      if (pickLayerStates(get({ subscribe }), deck)[layerIndex]?.locked) return;
      let outgoingClip: VJClip | null = null;
      let didLaunch = false;
      const incomingStartSeconds = clip.type === 'video'
        ? triggerNativeVJVideoClip(clip)
        : 0;
      const launchedClip = { ...clip, _launchGeneration: ++launchGeneration };

      update(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const currentLayer = targetLayerStates[layerIndex];
        if (!currentLayer) return state;

        outgoingClip = currentLayer.activeClip;
        beginVJClipTransition(state, deck, layerIndex, launchedClip);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...currentLayer,
          activeColumn: null,
          activeClip: launchedClip,
        };
        didLaunch = true;
        return {
          ...withDeck(state, deck, newLayerStates),
          stoppedAll: false,
        };
      });

      if (!didLaunch) return;

      const outgoing = outgoingClip as VJClip | null;
      requestImmediateNativeVJSync([launchedClip]);
      syncBrowserVideoAfterNativeTrigger(launchedClip, outgoing, incomingStartSeconds);
      keyframeTimeline.seek(0);
      keyframeTimeline.play();
    },

    // Trigger a clip on the given deck.
    //
    // Behavior depends on `state.quantization`:
    //   'off' → fires instantly (legacy / beginner path, no surprises)
    //   '1/4' .. '4bar' → enqueues to fire on the next matching beat boundary
    //
    // Click-while-already-queued cancels the pending trigger (lets the
    // user re-arm without firing). Bank B triggers work whether or not
    // the crossfader is enabled so users can pre-arm Bank B before flipping.
    triggerClip(layerIndex: number, columnIndex: number, deck: VJDeck = 'A', inputId?: string, automatic = false) {
      const state = get({ subscribe });
      if (pickLayerStates(state, deck)[layerIndex]?.locked) return;
      const grid = state.quantization;
      const clip = pickGrid(state, deck)[layerIndex]?.[columnIndex];
      if (!clip) return;
      const key = rowKey(deck, layerIndex);
      if (!automatic && clip.triggerStyle === 'toggle' && pickLayerStates(state, deck)[layerIndex]?.activeClip?.id === clip.id) {
        this.stopLayer(layerIndex, deck);
        return;
      }
      if (!automatic && clip.triggerStyle === 'piano' && inputId) {
        const existing = holds.get(key);
        if (existing?.clipId === clip.id && existing.column === columnIndex) {
          existing.inputs.add(inputId);
          return;
        }
        holds.set(key, { clipId: clip.id, column: columnIndex, inputs: new Set([inputId]) });
      } else holds.delete(key);

      // Off → instant path
      if (grid === 'off') {
        immediateTriggerClip(layerIndex, columnIndex, deck, true);
        return;
      }

      // Validate the cell exists before queuing
      // Click-the-queued-cell-again unqueues it. Lets the user pre-arm and
      // back out without firing.
      const existingIdx = state.pendingTriggers.findIndex(
        p => p.layerIndex === layerIndex && p.columnIndex === columnIndex && p.bank === deck
      );
      if (existingIdx >= 0) {
        if (clip.triggerStyle === 'piano' && inputId) return;
        update(s => ({
          ...s,
          pendingTriggers: s.pendingTriggers.filter((_, i) => i !== existingIdx),
        }));
        return;
      }

      const { fireAt, fireBeat } = launchDeadline(grid);
      const queuedAt = performance.now();
      update(s => ({
        ...s,
        pendingTriggers: [
          // Latest cell wins its row. A manual cell selection supersedes
          // the deck's pending column as a whole, preserving column atomicity.
          ...s.pendingTriggers.filter(p => p.bank !== deck || (p.kind !== 'column' && p.layerIndex !== layerIndex)),
          { id: generateUUID(), kind: 'clip', blockId: state.activeBlockId,
            clipIds: [clip.id], layerIndex, columnIndex, bank: deck, fireAt, fireBeat, queuedAt,
            ...(automatic && pickLayerStates(state, deck)[layerIndex]?.activeClip ? { autopilotSource: autopilotSourceToken(pickLayerStates(state, deck)[layerIndex].activeClip!, pickLayerStates(state, deck)[layerIndex].autopilot) } : {}) },
        ],
      }));
      ensureQuantTickRunning({ update });
    },

    releaseClip(layerIndex: number, columnIndex: number, deck: VJDeck = 'A', inputId = 'default') {
      const key = rowKey(deck, layerIndex);
      const hold = holds.get(key);
      if (!hold || hold.column !== columnIndex || !hold.inputs.delete(inputId) || hold.inputs.size) return;
      holds.delete(key);
      const state = get({ subscribe });
      update(s => ({ ...s, pendingTriggers: s.pendingTriggers.filter(p =>
        !(p.bank === deck && p.kind !== 'column' && p.layerIndex === layerIndex && p.columnIndex === columnIndex)) }));
      if (pickLayerStates(state, deck)[layerIndex]?.activeClip?.id === hold.clipId) this.stopLayer(layerIndex, deck);
    },

    releaseInputs(prefix: string) {
      for (const [key, hold] of [...holds]) {
        const [deck, row] = key.split(':');
        for (const input of [...hold.inputs]) if (input.startsWith(prefix)) this.releaseClip(Number(row), hold.column, deck as VJDeck, input);
      }
    },

    setActiveClipCuePoint(layerIndex: number, cueIndex: number, seconds: number | null, deck: VJDeck = 'A'): boolean {
      if (!validCueIndex(cueIndex) || (seconds !== null && (!Number.isFinite(seconds) || seconds < 0))) return false;
      const clip = pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip;
      if (!clip || clip.type !== 'video' || clip.src.startsWith('live://')) return false;
      const points = normalizeCuePoints(clip.cuePoints) ?? Array<number | null>(VJ_CUE_POINT_COUNT).fill(null);
      const duration = knownClipDurationSeconds(clip);
      points[cueIndex] = seconds === null ? null : Math.min(seconds, duration ?? Infinity);
      patchActiveVideo(layerIndex, deck, { cuePoints: normalizeCuePoints(points) }, true);
      return true;
    },

    jumpToCuePoint(layerIndex: number, cueIndex: number, deck: VJDeck = 'A'): boolean {
      if (!validCueIndex(cueIndex)) return false;
      const clip = pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip;
      const time = normalizeCuePoints(clip?.cuePoints)?.[cueIndex];
      if (!clip || clip.type !== 'video' || clip.src.startsWith('live://') || time == null || !knownClipDurationSeconds(clip)) return false;
      // Revoke pending mouse scrub/frame-step work before claiming a newer
      // native generation. MIDI scratch also revokes itself on the update.
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ghost:vj-cue-seek', {
        detail: { layerIndex, deck, clipId: clip.id },
      }));
      seekNativeVideoImmediately(clip, time, clip.isPlaying !== false, patch => {
        const current = pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip;
        if (current?.id === clip.id && current.src === clip.src) patchActiveVideo(layerIndex, deck, patch);
      });
      return true;
    },

    pressCuePoint(layerIndex: number, cueIndex: number, deck: VJDeck = 'A'): 'set' | 'jumped' | null {
      if (!validCueIndex(cueIndex)) return null;
      const clip = pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip;
      if (!clip || clip.type !== 'video' || !knownClipDurationSeconds(clip)) return null;
      if (normalizeCuePoints(clip.cuePoints)?.[cueIndex] != null) return this.jumpToCuePoint(layerIndex, cueIndex, deck) ? 'jumped' : null;
      return this.setActiveClipCuePoint(layerIndex, cueIndex, predictedClipPlayheadSeconds(clip), deck) ? 'set' : null;
    },

    resyncBeatClips() {
      const state = get({ subscribe });
      if (!vjFeedsActive(state)) return;
      for (const deck of ['A', 'B'] as const) {
        if (deck === 'B' && !state.crossfaderEnabled) continue;
        pickLayerStates(state, deck).forEach((row, index) => {
          const clip = row.activeClip;
          if (clip?.type !== 'video' || clip.src.startsWith('live://') || !(Number(clip.playbackSyncBeats) > 0)) return;
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ghost:vj-cue-seek', {
            detail: { layerIndex: index, deck, clipId: clip.id },
          }));
          seekNativeVideoImmediately(clip, clipLaunchTimeSeconds(clip), clip.isPlaying !== false,
            patch => patchActiveVideo(index, deck, { ...patch, _launchGeneration: ++launchGeneration }));
        });
      }
      update(current => ({ ...current, pendingTriggers: current.pendingTriggers.map(p => ({ ...p, ...launchDeadline(current.quantization) })) }));
    },

    hasHeldInput(layerIndex: number, deck: VJDeck = 'A') { return holds.has(rowKey(deck, layerIndex)); },

    setClipLaunchOptions(layerIndex: number, columnIndex: number,
      options: { faderStart?: boolean | null; ignoreColumnTrigger?: boolean | null }, deck: VJDeck = 'A') {
      const patch: Partial<VJClip> = {};
      for (const key of ['faderStart', 'ignoreColumnTrigger'] as const) {
        if (key in options) patch[key] = typeof options[key] === 'boolean' ? options[key] : undefined;
      }
      edit(state => {
        const grid = pickGrid(state, deck).map(row => [...row]);
        const clip = grid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        grid[layerIndex][columnIndex] = { ...clip, ...patch };
        const rows = pickLayerStates(state, deck).map(row => row.activeClip?.id === clip.id
          ? { ...row, activeClip: { ...row.activeClip, ...patch } } : row);
        return { ...withDeck(state, deck, rows, grid), blocks: blocksWithDeckGrid(state, deck, grid) };
      });
    },

    toggleLayerAutopilot(layerIndex: number, deck: VJDeck = 'A') {
      update(state => {
        const rows = pickLayerStates(state, deck).map((row, index) => index === layerIndex
          ? { ...row, autopilot: row.autopilot ?? { target: 'next' as const, unit: 'beats' as const, count: 4 },
              autopilotPaused: row.autopilot ? !row.autopilotPaused : false } : row);
        return withDeck(state, deck, rows);
      });
    },

    setLayerAudio(layerIndex: number, patch: { audioVolume?: number; audioPan?: number }, deck: VJDeck = 'A') {
      edit(state => withDeck(state, deck, pickLayerStates(state, deck).map((row, index) => index === layerIndex ? {
        ...row,
        ...(Number.isFinite(patch.audioVolume) ? { audioVolume: Math.max(0, Math.min(1, patch.audioVolume!)) } : {}),
        ...(Number.isFinite(patch.audioPan) ? { audioPan: Math.max(-1, Math.min(1, patch.audioPan!)) } : {}),
      } : row)));
    },

    setLayerAutopilot(layerIndex: number, value: VJAutopilot | undefined, deck: VJDeck = 'A') {
      edit(state => {
        const rows = pickLayerStates(state, deck).map((row, index) => index === layerIndex
          ? { ...row, autopilot: normalizeAutopilot(value), autopilotPaused: false } : row);
        return withDeck(state, deck, rows);
      });
    },

    setClipTriggerStyle(layerIndex: number, columnIndex: number, style: VJTriggerStyle, deck: VJDeck = 'A') {
      if (!['normal', 'toggle', 'piano'].includes(style)) return;
      const hold = holds.get(rowKey(deck, layerIndex));
      if (hold?.column === columnIndex) for (const input of [...hold.inputs]) this.releaseClip(layerIndex, columnIndex, deck, input);
      edit(state => {
        const grid = pickGrid(state, deck).map(row => [...row]);
        const clip = grid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        grid[layerIndex][columnIndex] = { ...clip, triggerStyle: style };
        const states = pickLayerStates(state, deck).map(row => row.activeClip?.id === clip.id
          ? { ...row, activeClip: { ...row.activeClip, triggerStyle: style } } : row);
        return { ...withDeck(state, deck, states, grid), blocks: blocksWithDeckGrid(state, deck, grid) };
      });
    },

    /** Fire a clip immediately, bypassing quantization. Used by both the
     *  'off' path and by the rAF tick when a queued trigger comes due. */
    triggerClipNow(layerIndex: number, columnIndex: number, deck: VJDeck = 'A') {
      if (pickLayerStates(get({ subscribe }), deck)[layerIndex]?.locked) return;
      update(state => ({ ...state, pendingTriggers: state.pendingTriggers.filter(p =>
        p.bank !== deck || (p.kind !== 'column' && p.layerIndex !== layerIndex)) }));
      immediateTriggerClip(layerIndex, columnIndex, deck);
    },

    // Full-column launches replace that deck's column queue. Disjoint group
    // launches coexist; repeat presses cancel their own group. All targeted
    // rows share one deadline and one state update.
    prepareColumn(columnIndex: number, deck: VJDeck = 'A') {
      const state = get({ subscribe });
      for (const row of pickGrid(state, deck)) {
        const clip = row[columnIndex];
        // Intent refreshes preparations evicted by larger grids or memory
        // pressure; it must bypass the library's twenty-second debounce.
        if (clip?.type === 'video') armVJVideoClip(clip, true);
      }
    },

    triggerColumn(columnIndex: number, deck: VJDeck = 'A', groupId?: string) {
      const state = get({ subscribe });
      if (!Number.isInteger(columnIndex) || columnIndex < 0 || columnIndex >= state.numColumns) return;
      const group = groupId ? state.groups?.find(g => g.id === groupId) : undefined;
      if (groupId && !group) return;
      const groupRows = group ? Array.from({ length: group.last - group.first + 1 }, (_, i) => group.first + i) : undefined;
      if (state.quantization === 'off') {
        this.triggerColumnNow(columnIndex, deck, groupRows);
        return;
      }
      const layerIndices = pickLayerStates(state, deck).flatMap((row, index) => row.locked || ignoresColumn(row) || (groupRows && !groupRows.includes(index)) ? [] : [index]);
      if (!layerIndices.length) return;
      const existing = state.pendingTriggers.some(p => p.kind === 'column' && p.bank === deck && p.columnIndex === columnIndex && p.groupId === groupId);
      const entry: PendingTrigger = {
        id: generateUUID(), kind: 'column', groupId, layerIndex: -1, columnIndex, bank: deck, layerIndices,
        blockId: state.activeBlockId, clipIds: queuedClipIds(state, deck, columnIndex),
        ...launchDeadline(state.quantization), queuedAt: performance.now(),
      };
      update(s => ({ ...s, pendingTriggers: [
        ...s.pendingTriggers.filter(p => p.bank !== deck || (p.kind === 'column'
          ? !!groupId && p.groupId !== groupId && !(p.layerIndices ?? []).some(index => layerIndices.includes(index))
          : !layerIndices.includes(p.layerIndex))), ...(existing ? [] : [entry]),
      ] }));
      if (!existing) ensureQuantTickRunning({ update });
    },

    /** Immediate column transaction shared by quantized and direct launches. */
    triggerColumnNow(columnIndex: number, deck: VJDeck = 'A', layerIndices?: number[]) {
      if (!Number.isInteger(columnIndex) || columnIndex < 0 || columnIndex >= get({ subscribe }).numColumns) return;
      const launchedAtMs = performance.now();
      const columnLaunchGroup = ++launchGeneration;
      let didTrigger = false;
      const incomingVideos: Array<{ clip: VJClip; startSeconds: number }> = [];
      const outgoingVideos: VJClip[] = [];
      const touched = new Set<number>();
      update(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = targetLayerStates.map((layerState, layerIndex) => {
          if (layerState.locked || ignoresColumn(layerState) || (layerIndices && !layerIndices.includes(layerIndex))) return layerState;
          touched.add(layerIndex);
          holds.delete(rowKey(deck, layerIndex));
          const clip = targetGrid[layerIndex]?.[columnIndex];
          // The same clip filled across columns (a background under a stack)
          // keeps playing through a column change instead of starting over.
          // Firing the column it is already on still restarts it.
          if (clip && layerState.activeClip?.id === clip.id && layerState.activeColumn !== null && layerState.activeColumn !== columnIndex) {
            return { ...layerState, activeColumn: columnIndex };
          }
          if (clip) {
            let triggeredClip = { ...clip, _launchGeneration: ++launchGeneration };
            if (clip.type === 'video') {
              const startSeconds = triggerNativeVJVideoClip(clip, launchedAtMs);
              triggeredClip = { ...clip, _launchGeneration: triggeredClip._launchGeneration };
              incomingVideos.push({ clip: triggeredClip, startSeconds });
            }
            if (layerState.activeClip && layerState.activeClip.id !== clip.id) {
              outgoingVideos.push(layerState.activeClip);
            }
            beginVJClipTransition(state, deck, layerIndex, triggeredClip, columnLaunchGroup);
            didTrigger = true;
            return { ...layerState, activeColumn: columnIndex, activeClip: triggeredClip };
          }
          // A playing Music Studio is an instrument, not a cue: a column with
          // nothing in its row leaves it playing (Ableton scene links and studio
          // scenes fire columns, and must not cut the Studio off).
          if (isMusicStudioClip(layerState.activeClip)) return layerState;
          if (layerState.activeClip) {
            outgoingVideos.push(layerState.activeClip);
          }
          vjClipTransitions.cancel(deck, layerIndex);
          if (layerState.activeColumn !== null || layerState.activeClip !== null) {
            return { ...layerState, activeColumn: null, activeClip: null };
          }
          return layerState;
        });

        const next = withDeck(state, deck, newLayerStates);
        return { ...next, stoppedAll: touched.size ? false : state.stoppedAll, pendingTriggers: state.pendingTriggers.filter(p => p.bank !== deck || (p.kind !== 'column' && !touched.has(p.layerIndex))) };
      });
      if (didTrigger) {
        requestImmediateNativeVJSync(incomingVideos.map(({ clip }) => clip));
        const incomingIds = new Set(incomingVideos.map(({ clip }) => clip.id));
        for (const { clip, startSeconds } of incomingVideos) {
          syncBrowserVideoAfterNativeTrigger(clip, null, startSeconds);
        }
        for (const clip of outgoingVideos) {
          if (!incomingIds.has(clip.id)) {
            syncBrowserVideoAfterNativeTrigger(null, clip, 0);
          }
        }
        keyframeTimeline.seek(0);
        keyframeTimeline.play();
      } else {
        for (const clip of outgoingVideos) {
          syncBrowserVideoAfterNativeTrigger(null, clip, 0);
        }
      }
    },

    // Stop all clips on a layer for the given deck
    stopLayer(layerIndex: number, deck: VJDeck = 'A') {
      if (pickLayerStates(get({ subscribe }), deck)[layerIndex]?.locked) return;
      holds.delete(rowKey(deck, layerIndex));
      pauseClipRuntime(pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip);
      vjClipTransitions.cancel(deck, layerIndex);
      update(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeColumn: null, activeClip: null };
        return { ...withDeck(state, deck, newLayerStates), pendingTriggers: state.pendingTriggers.filter(p =>
          p.bank !== deck || (p.kind !== 'column' && p.layerIndex !== layerIndex)) };
      });
    },

    // Stop all clips on BOTH decks — suppresses all VJ output to black.
    // Also flushes the pending-trigger queue so a panic STOP doesn't leave
    // queued clips that fire seconds later when the bar boundary lands.
    stopAll() {
      holds.clear();
      releaseTempoNudgeInputs('');
      vjClipTransitions.clear();
      update(state => {
        for (const layerState of state.layerStates) pauseClipRuntime(layerState.activeClip);
        for (const layerState of state.bankBLayerStates) pauseClipRuntime(layerState.activeClip);
        const newLayerStatesA = state.layerStates.map(ls => ({ ...ls, activeColumn: null, activeClip: null }));
        const newLayerStatesB = state.bankBLayerStates.map(ls => ({ ...ls, activeColumn: null, activeClip: null }));
        return {
          ...state,
          layerStates: newLayerStatesA,
          bankBLayerStates: newLayerStatesB,
          stoppedAll: true,
          pendingTriggers: [],
        };
      });
    },

    /** Set the launch quantization grid. 'off' fires triggers instantly
     *  (beginner default). Any other value queues triggers to the next
     *  matching beat boundary using the active BPM source (audio-anchored
     *  when audio is detecting beats, virtual-clock from BPM otherwise).
     *
     *  Switching TO 'off' flushes the pending-trigger queue — otherwise
     *  triggers queued at the previous grid would still fire seconds
     *  later, looking like a ghost. Switching BETWEEN non-off grids
     *  preserves the queue so users can shift from 1bar → 4bar mid-set
     *  without re-arming. */
    setQuantization(grid: QuantizationGrid) {
      edit(state => ({
        ...state,
        quantization: grid,
        pendingTriggers: grid === 'off' ? [] : state.pendingTriggers,
      }));
    },

    /** Cancel every queued trigger. Called by panic shortcuts and by
     *  stopAll above. Pending triggers are non-destructive (no clips
     *  have fired yet) so this is always safe. */
    clearPendingTriggers() {
      update(state => state.pendingTriggers.length === 0 ? state : { ...state, pendingTriggers: [] });
    },

    /** Cancel a specific queued trigger — for the cell-right-click "Cancel
     *  queued" action and as the toggle-off path when the user clicks a
     *  queued cell again (handled inline in triggerClip too). */
    cancelPendingTrigger(layerIndex: number, columnIndex: number, deck: VJDeck = 'A') {
      update(state => ({
        ...state,
        pendingTriggers: state.pendingTriggers.filter(
          p => !(p.layerIndex === layerIndex && p.columnIndex === columnIndex && p.bank === deck)
        ),
      }));
    },

    // Publish the fader and restart anchor together: native output must never
    // see positive opacity with the previous playhead for an intervening frame.
    setLayerOpacity(layerIndex: number, opacity: number, deck: VJDeck = 'A') {
      if (!Number.isFinite(opacity)) return;
      let restarted: VJClip | null = null;
      let startSeconds = 0;
      update(state => {
        const states = pickLayerStates(state, deck);
        const layer = states[layerIndex];
        if (!layer) return state;
        const nextOpacity = Math.max(0, Math.min(1, opacity));
        if (nextOpacity === layer.opacity) return state;
        const nextStates = [...states];
        nextStates[layerIndex] = { ...layer, opacity: nextOpacity };
        const clip = layer.activeClip;
        if (!(clip?.faderStart ?? layer.faderStart) || layer.opacity > 0 || nextOpacity <= 0 || clip?.type !== 'video'
          || clip.src?.startsWith('live://')) return withDeck(state, deck, nextStates);

        // Use the actual playing clip, even when its original block is no
        // longer visible. This is a transport restart, not a pad trigger:
        // retain Piano ownership, queued launches, and the global timeline.
        const nextClip = { ...clip, _launchGeneration: ++launchGeneration };
        startSeconds = triggerNativeVJVideoClip(nextClip);
        restarted = nextClip;
        nextStates[layerIndex].activeClip = nextClip;
        vjClipTransitions.cancel(deck, layerIndex);
        const transport = {
          isPlaying: nextClip.isPlaying,
          durationSeconds: nextClip.durationSeconds,
          _nativePlaybackDirection: nextClip._nativePlaybackDirection,
          _nativePlaybackTimeSeconds: nextClip._nativePlaybackTimeSeconds,
          _nativePlaybackUpdatedAtMs: nextClip._nativePlaybackUpdatedAtMs,
          _nativePlaybackSeekSeq: nextClip._nativePlaybackSeekSeq,
        };
        const syncGrid = (grid: (VJClip | null)[][]) => {
          if (!grid[layerIndex]?.some(cell => cell?.id === clip.id)) return grid;
          const next = [...grid];
          next[layerIndex] = grid[layerIndex].map(cell => cell?.id === clip.id ? { ...cell, ...transport } : cell);
          return next;
        };
        const grid = syncGrid(pickGrid(state, deck));
        const blocks = state.blocks.map(block => deck === 'A'
          ? { ...block, clipGrid: syncGrid(block.clipGrid) }
          : { ...block, bankBClipGrid: block.bankBClipGrid ? syncGrid(block.bankBClipGrid) : undefined });
        return { ...withDeck(state, deck, nextStates, grid), blocks };
      });
      if (restarted) {
        requestImmediateNativeVJSync([restarted]);
        syncBrowserVideoAfterNativeTrigger(restarted, null, startSeconds);
      }
    },

    setLayerLaunchProtection(layerIndex: number, options: { locked?: boolean; ignoreColumnTrigger?: boolean }, deck: VJDeck = 'A') {
      if (options.locked === true) holds.delete(rowKey(deck, layerIndex));
      edit(state => {
        const states = pickLayerStates(state, deck);
        if (!states[layerIndex]) return state;
        const next = [...states];
        const layer = { ...states[layerIndex], ...options };
        next[layerIndex] = layer;
        // Once protected, remove this row from an already queued column.
        // Unlocking before the beat must not resurrect that canceled launch.
        const pendingTriggers = state.pendingTriggers.flatMap(p => {
          if (p.bank !== deck) return [p];
          if (p.kind !== 'column') return layer.locked && p.layerIndex === layerIndex ? [] : [p];
          if (!layer.locked && !ignoresColumn(layer)) return [p];
          const indices = (p.layerIndices ?? states.map((_, index) => index)).filter(index => index !== layerIndex);
          return indices.length ? [{ ...p, layerIndices: indices }] : [];
        });
        return { ...withDeck(state, deck, next), pendingTriggers };
      });
    },

    setLayerFaderStart(layerIndex: number, enabled: boolean, deck: VJDeck = 'A') {
      edit(state => {
        const states = pickLayerStates(state, deck);
        if (!states[layerIndex]) return state;
        const next = [...states];
        next[layerIndex] = { ...next[layerIndex], faderStart: enabled === true };
        return withDeck(state, deck, next);
      });
    },

    setLayerTransition(layerIndex: number, values: { duration?: number | null; style?: CrossfaderTransition | null }, deck: VJDeck = 'A') {
      edit(state => {
        const states = pickLayerStates(state, deck);
        if (!states[layerIndex]) return state;
        const next = [...states];
        next[layerIndex] = { ...next[layerIndex],
          ...(values.duration !== undefined ? { transitionDuration: normalizedTransitionDuration(values.duration) } : {}),
          ...(values.style !== undefined ? { transitionStyle: normalizedTransitionStyle(values.style) } : {}),
        };
        return withDeck(state, deck, next);
      });
    },

    setClipTransition(layerIndex: number, columnIndex: number, values: { duration?: number | null; style?: CrossfaderTransition | null }, deck: VJDeck = 'A') {
      edit(state => {
        const grid = pickGrid(state, deck);
        const clip = grid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        const nextClip = { ...clip };
        if (values.duration === null) delete nextClip.transitionDuration;
        else if (values.duration !== undefined) nextClip.transitionDuration = normalizedTransitionDuration(values.duration);
        if (values.style === null) delete nextClip.transitionStyle;
        else if (values.style !== undefined) nextClip.transitionStyle = normalizedTransitionStyle(values.style);
        const nextGrid = grid.map(row => [...row]);
        nextGrid[layerIndex][columnIndex] = nextClip;
        const nextStates = pickLayerStates(state, deck).map((layer, index) =>
          index === layerIndex && layer.activeClip?.id === clip.id ? { ...layer, activeClip: { ...layer.activeClip, transitionDuration: nextClip.transitionDuration, transitionStyle: nextClip.transitionStyle } } : layer);
        return { ...withDeck(state, deck, nextStates, nextGrid), blocks: blocksWithDeckGrid(state, deck, nextGrid) };
      });
    },

    // Set layer blend mode for the given deck
    setLayerBlendMode(layerIndex: number, blendMode: BlendMode, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], blendMode };
        return withDeck(state, deck, newLayerStates);
      });
    },

    // Toggle layer solo for the given deck
    toggleLayerSolo(layerIndex: number, deck: VJDeck = 'A') {
      update(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], solo: !newLayerStates[layerIndex].solo };
        const next = withDeck(state, deck, newLayerStates);
        cancelHiddenVJClipTransitions(next, deck);
        return next;
      });
    },

    // Toggle layer mute for the given deck
    toggleLayerMute(layerIndex: number, deck: VJDeck = 'A') {
      update(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], mute: !newLayerStates[layerIndex].mute };
        const next = withDeck(state, deck, newLayerStates);
        cancelHiddenVJClipTransitions(next, deck);
        return next;
      });
    },

    // Set master opacity
    setMasterOpacity(opacity: number) {
      update(state => ({ ...state, masterOpacity: Math.max(0, Math.min(1, opacity)) }));
    },

    // Toggle live mode
    toggleLive() {
      const now = get({ subscribe });
      if (now.isLive && !now.takeoverLive) vjClipTransitions.clear();
      update(state => ({ ...state, isLive: !state.isLive }));
    },

    // Set live mode
    setLive(isLive: boolean) {
      if (!isLive && !get({ subscribe }).takeoverLive) vjClipTransitions.clear();
      update(state => ({ ...state, isLive }));
    },

    /** A show takeover needs the VJ feeds (or no longer does). Not an edit,
     *  not saved; VJ mode's own Live is untouched. `samples`: what it shows
     *  (leaving VJ mode keeps those rows playing); left out = the mix. */
    setTakeoverLive(on: boolean, samples?: readonly VJTakeoverSample[]) {
      takeoverSamples = on ? [...(samples ?? [{ kind: 'mix' }])] : [];
      const key = JSON.stringify(takeoverSamples);
      if (key !== takeoverSamplesKey) {
        takeoverSamplesKey = key;
        takeoverSamplesChanged?.();
        if (stopWhenUnsampled.size) this.stopUnsampledRows();
      }
      const state = get({ subscribe });
      if (!!state.takeoverLive === on) return;
      if (!on && !state.isLive) vjClipTransitions.clear();
      update(s => ({ ...s, takeoverLive: on }));
      if (!on && stopWhenTakeoverEnds) {
        stopWhenTakeoverEnds = false;
        const now = get({ subscribe });
        if (!now.isOpen && !now.isLive) this.stopAll();
      }
    },

    /**
     * Leaving VJ mode: stop every clip, except on the rows a show takeover is
     * showing right now, so the taken-over surface keeps its picture. Those
     * stop once the takeover is handed back (if VJ mode is still closed).
     * With nothing taken over this is `stopAll()`.
     */
    stopAllForLeave() {
      if (this.stopAllExceptTakeover()) stopWhenTakeoverEnds = true;
    },

    /**
     * Stop all (vj:stopall, the stop-all button, the cue action): every clip
     * stops except on the rows a show takeover is showing right now, so the
     * taken-over surface keeps its picture. Each of those stops once the
     * takeover no longer shows its row, if the same clip is still playing
     * there. While VJ mode's own output is live the takeover is not on the
     * output, so this is `stopAll()`, as it is with nothing taken over.
     */
    stopAllKeepingTakeover() {
      if (get({ subscribe }).isLive) {
        this.stopAll();
        return;
      }
      const kept = this.stopAllExceptTakeover();
      if (!kept) return;
      for (const [key, clipId] of kept) stopWhenUnsampled.set(key, clipId);
    },

    /** Rows a stop-all kept that the takeover no longer shows stop now (if
     *  the same clip still plays there; one launched since stays). */
    stopUnsampledRows() {
      const keep = vjTakeoverRows(get({ subscribe }), takeoverSamples);
      let stopped = false;
      for (const [key, clipId] of [...stopWhenUnsampled]) {
        const [deck, row] = key.split(':') as [VJDeck, string];
        if (keep[deck].has(Number(row))) continue;
        stopWhenUnsampled.delete(key);
        if (pickLayerStates(get({ subscribe }), deck)[Number(row)]?.activeClip?.id !== clipId) continue;
        this.stopLayer(Number(row), deck);
        stopped = true;
      }
      const now = get({ subscribe });
      if (stopped && !now.layerStates.some(ls => ls.activeClip) && !now.bankBLayerStates.some(ls => ls.activeClip)) {
        update(x => ({ ...x, stoppedAll: true }));
      }
    },

    /**
     * Stop every clip except on the rows a show takeover shows right now.
     * Returns the kept rows ('A:1' → clip id), or null when there were none
     * and this was a plain `stopAll()`.
     */
    stopAllExceptTakeover(): Map<string, string> | null {
      const state = get({ subscribe });
      const keep = state.takeoverLive ? vjTakeoverRows(state, takeoverSamples) : null;
      const kept = (deck: VJDeck, row: number) => !!keep?.[deck].has(row) && !!pickLayerStates(state, deck)[row]?.activeClip;
      const keptRows = new Map<string, string>();
      for (const deck of ['A', 'B'] as const) {
        pickLayerStates(state, deck).forEach((ls, row) => {
          if (kept(deck, row)) keptRows.set(rowKey(deck, row), ls.activeClip!.id);
        });
      }
      if (!keptRows.size) {
        this.stopAll();
        return null;
      }
      for (const key of [...holds.keys()]) {
        const [deck, row] = key.split(':');
        if (!kept(deck as VJDeck, Number(row))) holds.delete(key);
      }
      releaseTempoNudgeInputs('');
      for (const transition of [...get(vjClipTransitions).values()]) {
        if (!kept(transition.deck, transition.layerIndex)) vjClipTransitions.cancel(transition.deck, transition.layerIndex, transition.token);
      }
      update(s => {
        const stop = (deck: VJDeck) => pickLayerStates(s, deck).map((ls, row) => {
          if (kept(deck, row) || !ls.activeClip) return ls;
          pauseClipRuntime(ls.activeClip);
          return { ...ls, activeColumn: null, activeClip: null };
        });
        return { ...s, layerStates: stop('A'), bankBLayerStates: stop('B'), pendingTriggers: [] };
      });
      return keptRows;
    },

    /** Apply a complete preset in one store notification, including the saved block. */
    setEffectChain(scope: 'composition' | 'layer' | 'clip', effects: Effect[], layerIndex = 0, deck: VJDeck = 'A') {
      if (!effects.every(effect => allowNativeOnlyEffect(effect, scope))) return;
      const chain = JSON.parse(JSON.stringify(effects)) as Effect[];
      edit(state => {
        if (scope === 'composition') return { ...state, compositionEffects: chain };
        const rows = [...pickLayerStates(state, deck)];
        const row = rows[layerIndex];
        if (!row) return state;
        if (scope === 'layer') {
          rows[layerIndex] = { ...row, effects: chain };
          return withDeck(state, deck, rows);
        }
        // The playing clip, wherever it came from (the shown block, one the
        // user has browsed away from, or no block at all).
        if (!row.activeClip) return state;
        const nextClip = { ...row.activeClip, effects: chain };
        rows[layerIndex] = { ...row, activeClip: nextClip };
        const placed = placeActiveClipEdit(state, deck, layerIndex, nextClip.id, nextClip);
        const next = withDeck(state, deck, rows, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    // Add effect to layer on the given deck
    addLayerEffect(layerIndex: number, effect: Effect, deck: VJDeck = 'A') {
      if (!allowNativeOnlyEffect(effect, 'layer')) return;
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          effects: [...newLayerStates[layerIndex].effects, effect]
        };
        return withDeck(state, deck, newLayerStates);
      });
    },

    // Remove effect from layer on the given deck
    removeLayerEffect(layerIndex: number, effectId: string, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          effects: newLayerStates[layerIndex].effects.filter(e => e.id !== effectId)
        };
        return withDeck(state, deck, newLayerStates);
      });
    },

    // Toggle effect enabled on the given deck
    toggleLayerEffect(layerIndex: number, effectId: string, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          effects: newLayerStates[layerIndex].effects.map(e =>
            e.id === effectId ? { ...e, enabled: !e.enabled } : e
          )
        };
        return withDeck(state, deck, newLayerStates);
      });
    },

    // ── Active-clip effects (per deck) ────────────────────────────────
    // Layer effects (addLayerEffect etc.) live on the layer ROW, so whatever
    // clip is playing there inherits them. Performer needs the opposite: its
    // effects belong to the Performer clip alone, or they bleed onto every
    // other clip fired on that row. These mutate the active clip's own
    // `effects` array, mirroring the change into the grid cell the clip came
    // from (and the active block) so it survives re-triggering and saving.
    updateActiveClipInPlace(
      layerIndex: number,
      deck: VJDeck,
      mutate: (clip: VJClip) => VJClip,
      saved = true,
    ) {
      (saved ? edit : update)(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const activeClip = targetLayerStates[layerIndex]?.activeClip;
        if (!activeClip) return state;

        const newClip = mutate(activeClip);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    /** Replace the active clip's effect chain wholesale. Performer uses this
     *  to stamp its own chain onto whichever transient clip it is driving.
     *  The chain is saved with Performer, so the stamp is not an edit. */
    setActiveClipEffects(layerIndex: number, effects: Effect[], deck: VJDeck = 'A') {
      this.updateActiveClipInPlace(layerIndex, deck, (clip) => ({
        ...clip,
        effects: [...effects],
      }), false);
    },

    addActiveClipEffect(layerIndex: number, effect: Effect, deck: VJDeck = 'A') {
      if (!allowNativeOnlyEffect(effect, 'clip')) return;
      this.updateActiveClipInPlace(layerIndex, deck, (clip) => ({
        ...clip,
        effects: [...(clip.effects || []), effect],
      }));
    },

    removeActiveClipEffect(layerIndex: number, effectId: string, deck: VJDeck = 'A') {
      this.updateActiveClipInPlace(layerIndex, deck, (clip) => ({
        ...clip,
        effects: (clip.effects || []).filter(e => e.id !== effectId),
      }));
    },

    toggleActiveClipEffect(layerIndex: number, effectId: string, deck: VJDeck = 'A') {
      this.updateActiveClipInPlace(layerIndex, deck, (clip) => ({
        ...clip,
        effects: (clip.effects || []).map(e =>
          e.id === effectId ? { ...e, enabled: !e.enabled } : e
        ),
      }));
    },

    updateActiveClipEffectParams(
      layerIndex: number,
      effectId: string,
      params: Record<string, any>,
      deck: VJDeck = 'A',
    ) {
      this.updateActiveClipInPlace(layerIndex, deck, (clip) => ({
        ...clip,
        effects: (clip.effects || []).map(e =>
          e.id === effectId ? { ...e, params: { ...e.params, ...params } } : e
        ),
      }));
    },

    // Update a single shader uniform value on the active clip of a layer (per
    // deck). `saved` false for values filled in automatically, not edits.
    updateActiveClipShaderValue(layerIndex: number, paramName: string, value: any, deck: VJDeck = 'A', saved = true) {
      (saved ? edit : update)(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip) return state;

        const newClip = {
          ...activeClip,
          shaderValues: { ...(activeClip.shaderValues || {}), [paramName]: value },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        // Also update the clip in the deck's grid and block if it is there
        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return keepGridStructure(state, placed ? { ...next, blocks: placed.blocks } : next, 'values');
      });
      // Auto-record keyframe if track is armed (keyed per-clip so switching clips shows independent keyframes)
      const s = get({ subscribe });
      const ls = deck === 'B' ? s.bankBLayerStates : s.layerStates;
      const activeClipId = ls[layerIndex]?.activeClip?.id;
      if (activeClipId && (typeof value === 'number' || typeof value === 'boolean')) {
        keyframeTimeline.autoRecord(
          `vj-${activeClipId}`,
          `shader:${paramName}`,
          value,
          paramName,
          typeof value === 'boolean' ? 'boolean' : 'number'
        );
      }
    },

    /**
     * Fill in several shader defaults on a row's active clip in one store
     * update: what `updateActiveClipShaderValue(..., saved = false)` does per
     * value (not an edit, armed tracks still auto-record), published once
     * instead of once per input when a clip's params first show.
     */
    fillActiveClipShaderDefaults(layerIndex: number, values: Record<string, any>, deck: VJDeck = 'A') {
      const names = Object.keys(values);
      if (names.length === 0) return;
      update(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const activeClip = targetLayerStates[layerIndex]?.activeClip;
        if (!activeClip) return state;
        const newClip = {
          ...activeClip,
          shaderValues: { ...(activeClip.shaderValues || {}), ...values },
        };
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };
        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return keepGridStructure(state, placed ? { ...next, blocks: placed.blocks } : next, 'values');
      });
      const s = get({ subscribe });
      const ls = deck === 'B' ? s.bankBLayerStates : s.layerStates;
      const activeClipId = ls[layerIndex]?.activeClip?.id;
      if (!activeClipId) return;
      for (const name of names) {
        const value = values[name];
        if (typeof value !== 'number' && typeof value !== 'boolean') continue;
        keyframeTimeline.autoRecord(
          `vj-${activeClipId}`,
          `shader:${name}`,
          value,
          name,
          typeof value === 'boolean' ? 'boolean' : 'number'
        );
      }
    },

    // Update a JS animation parameter on the active VJ clip. The clip owns
    // these values in VJ mode; Mapping's selected-layer editor must not leak
    // into this state.
    updateActiveClipJSAnimationParam(layerIndex: number, paramName: string, value: number | boolean | number[] | string, deck: VJDeck = 'A') {
      let runtimeClipId: string | null = null;
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const activeClip = targetLayerStates[layerIndex]?.activeClip;
        if (
          !activeClip?.jsAnimation ||
          (activeClip.type !== 'jsanimation' && activeClip.type !== 'p5js')
        ) {
          return state;
        }

        runtimeClipId = activeClip.id;
        const newClip: VJClip = {
          ...activeClip,
          jsAnimation: {
            ...activeClip.jsAnimation,
            paramValues: {
              ...(activeClip.jsAnimation.paramValues || {}),
              [paramName]: value,
            },
          },
        };

        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          activeClip: newClip,
        };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return keepGridStructure(state, placed ? { ...next, blocks: placed.blocks } : next, 'values');
      });

      if (runtimeClipId) {
        updateJSAnimationParams(runtimeClipId, { [paramName]: value });
      }

      if (runtimeClipId && (typeof value === 'number' || typeof value === 'boolean')) {
        keyframeTimeline.autoRecord(
          `vj-${runtimeClipId}`,
          `js:${paramName}`,
          value,
          paramName,
          typeof value === 'boolean' ? 'boolean' : 'number'
        );
      }
    },

    // Update a group of native shader uniforms in one store transaction.
    // Performer worlds use this when their six dedicated dials move.
    updateActiveClipShaderValues(layerIndex: number, values: Record<string, any>, deck: VJDeck = 'A') {
      if (Object.keys(values).length === 0) return;
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const activeClip = targetLayerStates[layerIndex]?.activeClip;
        if (!activeClip) return state;

        const newClip: VJClip = {
          ...activeClip,
          shaderValues: { ...(activeClip.shaderValues || {}), ...values },
        };
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          activeClip: newClip,
        };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return keepGridStructure(state, placed ? { ...next, blocks: placed.blocks } : next, 'values');
      });
    },

    /**
     * Set several shader values on a row's active clip at once: the value a
     * paused Auto stopped on, a modulation let go of. Not per frame (the
     * engines hand their moving values to liveParams.ts). A new clip with
     * new values, in its grid cell and block too, published once; nothing
     * when the values are already there.
     */
    batchUpdateShaderValues(layerIndex: number, values: Record<string, number>, deck: VJDeck = 'A') {
      const shown = pickLayerStates(get({ subscribe }), deck)[layerIndex]?.activeClip?.shaderValues ?? {};
      if (Object.entries(values).every(([key, value]) => shown[key] === value)) return;
      edit(state => {
        const rows = pickLayerStates(state, deck);
        const activeClip = rows[layerIndex]?.activeClip;
        if (!activeClip) return state;
        const current = activeClip.shaderValues ?? {};
        if (Object.entries(values).every(([key, value]) => current[key] === value)) return state;
        const newClip = { ...activeClip, shaderValues: { ...current, ...values } };
        const newLayerStates = [...rows];
        newLayerStates[layerIndex] = { ...rows[layerIndex], activeClip: newClip };
        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return keepGridStructure(state, placed ? { ...next, blocks: placed.blocks } : next, 'values');
      });
    },

    // Update splat content on the active clip of a layer (per deck)
    updateActiveClipSplatContent(layerIndex: number, updates: Partial<SplatContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'splat') return state;

        const newClip = {
          ...activeClip,
          splatContent: { ...(activeClip.splatContent || createDefaultSplatContent()), ...updates },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    // Update model3d content on the active clip of a layer (per deck)
    updateActiveClipModel3DContent(layerIndex: number, updates: Partial<Model3DContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'model3d') return state;

        const newClip = {
          ...activeClip,
          model3dContent: { ...(activeClip.model3dContent || createDefaultModel3DContent()), ...updates },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    updateActiveClipGPUContent(layerIndex: number, updates: Partial<GPULayerContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'gpu') return state;

        const newClip = {
          ...activeClip,
          gpuLayerContent: { ...(activeClip.gpuLayerContent || createDefaultGPULayerContent()), ...updates },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    updateActiveClipTextContent(layerIndex: number, updates: Partial<TextContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'text') return state;

        const newClip = {
          ...activeClip,
          textContent: { ...(activeClip.textContent || createDefaultTextContent()), ...updates },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    /** Edit the playing Map Blocks clip's own wall (saved with the clip). */
    updateActiveClipMapBlocksContent(layerIndex: number, updates: Partial<MapBlocksContent>, deck: VJDeck = 'A') {
      edit(state => {
        const newLayerStates = [...pickLayerStates(state, deck)];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'map-blocks') return state;
        const newClip: VJClip = {
          ...activeClip,
          mapBlocksContent: portableMapBlocksContent({ ...normalizeMapBlocksContent(activeClip.mapBlocksContent), ...updates }),
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };
        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    updateActiveClipSVGContent(layerIndex: number, updates: Partial<SVGContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        if (!activeClip || activeClip.type !== 'svg') return state;

        const newClip = {
          ...activeClip,
          svgContent: { ...(activeClip.svgContent || createDefaultSVGContent()), ...updates },
        };
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    // Update video playback props (playbackMode / playbackRate / trimStart /
    // trimEnd / isPlaying) on the active clip of a layer. Mirrors the
    // splat/model3d shape so the VJ video controls panel can write through to
    // the store without touching the live videoElement (the panel does that
    // separately on the DOM node).
    /**
     * Drive the active clip's playhead from an external timeline.
     *
     * This is what a DAW, a show controller, or Beat Link Trigger following a
     * CDJ sends: "the track is at N seconds". The OSC path vj:<layer>:video:
     * position already existed, but it only wrote videoElement.currentTime —
     * and under the native engine that element is not what renders, so the
     * visuals never moved. That is the whole of "Ghost Arcade does not receive
     * the track's timeline position": the message arrived and was applied to
     * the wrong clock.
     *
     * Correcting only past a drift threshold is what makes a continuous stream
     * usable. Seeking on every message would re-arm the decoder tens of times a
     * second; between corrections the anchor already advances the clip at the
     * right rate.
     *
     * Returns true when it actually re-anchored, so callers and tests can see
     * corrections rather than infer them.
     */
    syncActiveClipPosition(
      layerIndex: number,
      seconds: number,
      deck: VJDeck = 'A',
      driftToleranceSeconds = CLIP_POSITION_SYNC_DRIFT_SECONDS,
    ): boolean {
      if (!Number.isFinite(seconds)) return false;
      const state = get({ subscribe });
      const layerStates = deck === 'B' ? state.bankBLayerStates : state.layerStates;
      const clip = layerStates[layerIndex]?.activeClip;
      if (!clip || clip.type !== 'video') return false;

      const duration = knownClipDurationSeconds(clip);
      const target = Math.max(0, duration ? Math.min(duration, seconds) : seconds);
      // Already in step — leave the decoder alone and let it free-run.
      if (!needsNativeReanchor(clip, target, driftToleranceSeconds)) return false;

      this.updateActiveClipVideoProps(layerIndex, buildNativeAnchor(clip, target), deck);

      // Best effort so any audible element follows; the native transport stays
      // authoritative for what is actually on screen.
      const el = clip.videoElement || videoElementCache.get(clip.id);
      if (el) { try { el.currentTime = target; } catch { /* may still be loading */ } }
      return true;
    },

    updateActiveClipVideoProps(layerIndex: number, updates: Partial<Pick<VJClip, 'playbackMode' | 'playbackRate' | 'playbackSyncBeats' | 'durationSeconds' | '_nativePlaybackDirection' | '_nativePlaybackTimeSeconds' | '_nativePlaybackUpdatedAtMs' | '_nativePlaybackSeekSeq' | 'trimStart' | 'trimEnd' | 'isPlaying' | 'zoom' | 'fit' | 'anchorX' | 'anchorY' | 'rotation' | 'opacity' | 'mirrorX' | 'audioPlayback' | 'audioVolume' | 'audioPan' | 'audioMuted'>>, deck: VJDeck = 'A') {
      const saved = Object.keys(updates).some(key => SAVED_VIDEO_PROPS.has(key));
      (saved ? edit : update)(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        if (layerIndex < 0 || layerIndex >= newLayerStates.length) return state;
        const activeClip = newLayerStates[layerIndex]?.activeClip;
        // Video-only would silently drop every image transform edit.
        if (!activeClip || !clipSupportsTransform(activeClip)) return state;

        // Tempo/trim edits can arrive without a time patch. Settle the old
        // clock before adopting a new speed, range or mode.
        if (updates._nativePlaybackTimeSeconds === undefined &&
            ['playbackRate', 'playbackMode', 'trimStart', 'trimEnd', 'isPlaying'].some(key => key in updates)) {
          updates = { ...updates, _nativePlaybackTimeSeconds: nativeVideoTransportSnapshot(activeClip).timeSeconds,
            _nativePlaybackUpdatedAtMs: performance.now() };
        }
        const newClip = { ...activeClip, ...updates };
        if (updates._nativePlaybackTimeSeconds !== undefined) {
          newClip._nativePlaybackDirection = nativeVideoAnchorDirection(activeClip, updates);
        }
        newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };

        // Audio side-effects. `audioPlayback` flipping is the only thing that
        // builds or tears down WebAudio state; volume/mute are cheap gain
        // writes that no-op when the clip was never attached.
        if ('audioPlayback' in updates && updates.audioPlayback !== activeClip.audioPlayback) {
          if (updates.audioPlayback) {
            ensureClipVideoElement(newClip);
          } else {
            releaseAudibleClipElement(newClip.id);
            newClip.videoElement = undefined;
            ensureClipVideoElement(newClip);
          }
        }
        if ('audioVolume' in updates) clipAudioBus.setClipVolume(newClip.id, newClip.audioVolume ?? 1);
        if ('audioMuted' in updates) clipAudioBus.setClipMuted(newClip.id, newClip.audioMuted === true);

        // Mirror the change into every cell of the row that holds this clip
        // (the same source can be filled across columns) and into its saved
        // block, the shown one or the one it is still playing from.
        const placed = placeActiveClipEdit(state, deck, layerIndex, activeClip.id, newClip);
        const next = withDeck(state, deck, newLayerStates, placed?.grid);
        return placed ? { ...next, blocks: placed.blocks } : next;
      });
    },

    // Update splat/model3d content on a specific clip in the grid (for file loading) — per deck.
    // Writes through to the active block so swapping blocks preserves the loaded file.
    updateClipSplatContent(layerIndex: number, columnIndex: number, updates: Partial<SplatContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip || clip.type !== 'splat') return state;

        const newClip = {
          ...clip,
          splatContent: { ...(clip.splatContent || createDefaultSplatContent()), ...updates },
        };
        newGrid[layerIndex][columnIndex] = newClip;

        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex]?.activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };
        }

        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        const next = withDeck(state, deck, newLayerStates, newGrid);
        return { ...next, blocks: newBlocks };
      });
    },

    updateClipModel3DContent(layerIndex: number, columnIndex: number, updates: Partial<Model3DContent>, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip || clip.type !== 'model3d') return state;

        const newClip = {
          ...clip,
          model3dContent: { ...(clip.model3dContent || createDefaultModel3DContent()), ...updates },
        };
        newGrid[layerIndex][columnIndex] = newClip;

        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex]?.activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };
        }

        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        const next = withDeck(state, deck, newLayerStates, newGrid);
        return { ...next, blocks: newBlocks };
      });
    },

    updateClipEffectSource(layerIndex: number, columnIndex: number, effectSource: any, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip || clip.type !== 'effect') return state;

        const newClip = { ...clip, effectSource };
        newGrid[layerIndex][columnIndex] = newClip;

        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex]?.activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = { ...newLayerStates[layerIndex], activeClip: newClip };
        }

        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        const next = withDeck(state, deck, newLayerStates, newGrid);
        return { ...next, blocks: newBlocks };
      });
    },

    // Update effect params on a layer of the given deck
    updateLayerEffectParams(layerIndex: number, effectId: string, params: Record<string, any>, deck: VJDeck = 'A') {
      edit(state => {
        const targetLayerStates = pickLayerStates(state, deck);
        const newLayerStates = [...targetLayerStates];
        newLayerStates[layerIndex] = {
          ...newLayerStates[layerIndex],
          effects: newLayerStates[layerIndex].effects.map(e =>
            e.id === effectId ? { ...e, params: { ...e.params, ...params } } : e
          )
        };
        return withDeck(state, deck, newLayerStates);
      });
      // Auto-record keyframes for any armed effect parameter tracks (keyed per-clip)
      const sFx = get({ subscribe });
      const ls = deck === 'B' ? sFx.bankBLayerStates : sFx.layerStates;
      const activeClipIdFx = ls[layerIndex]?.activeClip?.id;
      if (activeClipIdFx) {
        for (const [paramName, value] of Object.entries(params)) {
          if (typeof value !== 'number' && typeof value !== 'boolean') continue;
          const trackKey = `fx:${effectId}:${paramName}`;
          keyframeTimeline.autoRecord(
            `vj-${activeClipIdFx}`,
            trackKey,
            value,
            paramName,
            typeof value === 'boolean' ? 'boolean' : 'number'
          );
        }
      }
    },

    // ========== Composition Effects ==========

    addCompositionEffect(effect: Effect) {
      if (!allowNativeOnlyEffect(effect, 'composition')) return;
      edit(state => ({
        ...state,
        compositionEffects: [...state.compositionEffects, effect]
      }));
    },

    removeCompositionEffect(effectId: string) {
      edit(state => ({
        ...state,
        compositionEffects: state.compositionEffects.filter(e => e.id !== effectId)
      }));
    },

    toggleCompositionEffect(effectId: string) {
      edit(state => ({
        ...state,
        compositionEffects: state.compositionEffects.map(e =>
          e.id === effectId ? { ...e, enabled: !e.enabled } : e
        )
      }));
    },

    setCompositionEffectParamAuto(effectId: string, paramName: string, auto: import('../types').AutoConfig | null) {
      edit(state => ({ ...state, compositionEffects: state.compositionEffects.map(effect => {
        if (effect.id !== effectId) return effect;
        const paramAuto = { ...effect.paramAuto };
        if (auto === null) delete paramAuto[paramName];
        else paramAuto[paramName] = { ...auto };
        const { paramAuto: _old, ...rest } = effect;
        return Object.keys(paramAuto).length ? { ...rest, paramAuto } : rest;
      }) }));
    },

    updateCompositionEffectParams(effectId: string, params: Record<string, any>) {
      edit(state => ({
        ...state,
        compositionEffects: state.compositionEffects.map(e =>
          e.id === effectId ? { ...e, params: { ...e.params, ...params } } : e
        )
      }));
    },

    // ========== Clip Effects ==========

    addClipEffect(layerIndex: number, columnIndex: number, effect: Effect, deck: VJDeck = 'A') {
      if (!allowNativeOnlyEffect(effect, 'clip')) return;
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        newGrid[layerIndex][columnIndex] = {
          ...clip,
          effects: [...(clip.effects || []), effect]
        };
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = {
            ...newLayerStates[layerIndex],
            activeClip: newGrid[layerIndex][columnIndex]
          };
        }
        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        if (deck === 'A') {
          return { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks };
        }
        return { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks };
      });
    },

    removeClipEffect(layerIndex: number, columnIndex: number, effectId: string, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        newGrid[layerIndex][columnIndex] = {
          ...clip,
          effects: (clip.effects || []).filter(e => e.id !== effectId)
        };
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = {
            ...newLayerStates[layerIndex],
            activeClip: newGrid[layerIndex][columnIndex]
          };
        }
        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        if (deck === 'A') {
          return { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks };
        }
        return { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks };
      });
    },

    toggleClipEffect(layerIndex: number, columnIndex: number, effectId: string, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        newGrid[layerIndex][columnIndex] = {
          ...clip,
          effects: (clip.effects || []).map(e =>
            e.id === effectId ? { ...e, enabled: !e.enabled } : e
          )
        };
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = {
            ...newLayerStates[layerIndex],
            activeClip: newGrid[layerIndex][columnIndex]
          };
        }
        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        if (deck === 'A') {
          return { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks };
        }
        return { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks };
      });
    },

    /**
     * Update a single shader-input value on a grid clip without launching it.
     * Used by the clip preview panel so users can dial in shader params
     * before triggering. Mirrors any matching active layer (same clip id)
     * so the change shows up live if the clip is already playing. Per deck.
     */
    updateClipShaderValue(layerIndex: number, columnIndex: number, name: string, value: any, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        const updatedClip = {
          ...clip,
          shaderValues: { ...(clip.shaderValues || {}), [name]: value },
        };
        newGrid[layerIndex][columnIndex] = updatedClip;
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = {
            ...newLayerStates[layerIndex],
            activeClip: updatedClip,
          };
        }
        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        if (deck === 'A') {
          return { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks };
        }
        return { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks };
      });
    },

    /** Configure the active clip without leaking automation onto its layer. */
    setActiveClipEffectParamAuto(layerIndex: number, effectId: string, paramName: string, auto: import('../types').AutoConfig | null, bank: VJDeck = 'A') {
      const state = get({ subscribe });
      const clip = pickLayerStates(state, bank)[layerIndex]?.activeClip;
      if (!clip?.effects?.some(effect => effect.id === effectId)) return;
      const effects = clip.effects.map(effect => {
        if (effect.id !== effectId) return effect;
        const paramAuto = { ...effect.paramAuto };
        if (auto === null) delete paramAuto[paramName];
        else paramAuto[paramName] = auto;
        const { paramAuto: _old, ...rest } = effect;
        return Object.keys(paramAuto).length ? { ...rest, paramAuto } : rest;
      });
      this.setEffectChain('clip', effects, layerIndex, bank);
    },

    setLayerEffectParamAuto(layerIndex: number, effectId: string, paramName: string, auto: import('../types').AutoConfig | null, bank: VJDeck = 'A') {
      edit(state => {
        const targetStates = bank === 'B' ? state.bankBLayerStates : state.layerStates;
        if (!targetStates[layerIndex]) return state;
        const updatedEffects = targetStates[layerIndex].effects.map(e => {
          if (e.id !== effectId) return e;
          const nextAuto: Record<string, import('../types').AutoConfig> = { ...(e.paramAuto ?? {}) };
          if (auto === null) {
            delete nextAuto[paramName];
          } else {
            nextAuto[paramName] = auto;
          }
          const hasAny = Object.keys(nextAuto).length > 0;
          const { paramAuto: _drop, ...rest } = e;
          return hasAny ? { ...rest, paramAuto: nextAuto } : rest;
        });
        const newStates = [...targetStates];
        newStates[layerIndex] = { ...newStates[layerIndex], effects: updatedEffects };
        if (bank === 'B') {
          return { ...state, bankBLayerStates: newStates };
        }
        return { ...state, layerStates: newStates };
      });
    },

    /** Set or clear the Auto playhead config for a single shader-param
     *  on a clip. Walks every grid + layerState by clip id so the
     *  sidecar updates wherever the clip lives (grid slot, active deck
     *  slot, both decks if duplicated). Caller doesn't need to know
     *  where the clip is sitting — this is paired with the autoEngine
     *  which reads `clip.shaderValueAuto` from active deck slots. */
    setClipShaderValueAuto(clipId: string, paramName: string, auto: import('../types').AutoConfig | null) {
      edit(state => {
        const applyToClip = (clip: VJClip): VJClip => {
          const nextAuto: Record<string, import('../types').AutoConfig> = { ...(clip.shaderValueAuto ?? {}) };
          if (auto === null) {
            delete nextAuto[paramName];
          } else {
            nextAuto[paramName] = auto;
          }
          const hasAny = Object.keys(nextAuto).length > 0;
          const { shaderValueAuto: _drop, ...rest } = clip;
          return hasAny ? { ...rest, shaderValueAuto: nextAuto } : rest;
        };
        const mapGrid = (grid: (VJClip | null)[][]) => grid.map(row =>
          row.map(c => (c && c.id === clipId ? applyToClip(c) : c))
        );
        const mapStates = (states: any[]) => states.map(ls => {
          if (!ls?.activeClip || ls.activeClip.id !== clipId) return ls;
          return { ...ls, activeClip: applyToClip(ls.activeClip) };
        });
        // Every block too: the saved grids are what a save writes and what a
        // block switch restores.
        const blocks = state.blocks.map(block => ({
          ...block,
          clipGrid: mapGrid(block.clipGrid),
          ...(block.bankBClipGrid ? { bankBClipGrid: mapGrid(block.bankBClipGrid) } : {}),
        }));
        return {
          ...state,
          blocks,
          clipGrid: mapGrid(state.clipGrid),
          bankBClipGrid: mapGrid(state.bankBClipGrid),
          layerStates: mapStates(state.layerStates),
          bankBLayerStates: mapStates(state.bankBLayerStates),
        };
      });
    },

    /** Turn Music motion on or off on a shader clip, or change its Amount or params. */
    setClipMusicMotion(clipId: string, settings: import('../audio/musicMotion').MusicMotionSettings | null) {
      const next = settings ? normalizeMusicMotion(settings) : undefined;
      edit(state => {
        const applyToClip = (clip: VJClip): VJClip => {
          const { musicMotion: _drop, ...rest } = clip;
          return next ? { ...rest, musicMotion: next } : rest;
        };
        const mapGrid = (grid: (VJClip | null)[][]) => grid.map(row =>
          row.map(c => (c && c.id === clipId ? applyToClip(c) : c))
        );
        const mapStates = (states: any[]) => states.map(ls => {
          if (!ls?.activeClip || ls.activeClip.id !== clipId) return ls;
          return { ...ls, activeClip: applyToClip(ls.activeClip) };
        });
        // Every block too: the saved grids are what a save writes and what a
        // block switch restores.
        const blocks = state.blocks.map(block => ({
          ...block,
          clipGrid: mapGrid(block.clipGrid),
          ...(block.bankBClipGrid ? { bankBClipGrid: mapGrid(block.bankBClipGrid) } : {}),
        }));
        return {
          ...state,
          blocks,
          clipGrid: mapGrid(state.clipGrid),
          bankBClipGrid: mapGrid(state.bankBClipGrid),
          layerStates: mapStates(state.layerStates),
          bankBLayerStates: mapStates(state.bankBLayerStates),
        };
      });
    },

    /**
     * Change a JavaScript sketch in every clip that holds it, on both decks,
     * in every block, and in the clips playing now. `change` returns the new
     * clip for a clip it wants to change, and null for any other. Used by the
     * sketch editor so a saved edit reaches every copy of the sketch.
     */
    replaceClipSketches(change: (clip: VJClip) => VJClip | null): boolean {
      let changed = false;
      // A clip in the grid is often the same object as the one playing: it
      // stays one object afterwards.
      const done = new Map<VJClip, VJClip>();
      const apply = (clip: VJClip | null): VJClip | null => {
        if (!clip?.jsAnimation) return clip;
        const known = done.get(clip);
        if (known) return known;
        const next = change(clip);
        const result = next && next !== clip ? next : clip;
        if (result !== clip) changed = true;
        done.set(clip, result);
        return result;
      };
      const grid = (rows: (VJClip | null)[][]) => rows.map((row) => row.map(apply));
      const states = (rows: VJLayerState[]) => rows.map((row) => {
        const activeClip = apply(row.activeClip);
        return activeClip === row.activeClip ? row : { ...row, activeClip };
      });
      update((state) => {
        const next: VJClipLauncherState = {
          ...state,
          clipGrid: grid(state.clipGrid),
          layerStates: states(state.layerStates),
          bankBClipGrid: grid(state.bankBClipGrid),
          bankBLayerStates: states(state.bankBLayerStates),
          blocks: state.blocks.map((block) => ({
            ...block,
            clipGrid: grid(block.clipGrid),
            bankBClipGrid: block.bankBClipGrid ? grid(block.bankBClipGrid) : undefined,
          })),
        };
        return changed ? next : state;
      });
      return changed;
    },

    /** Macro routes address clips by identity, including inactive blocks. */
    updateClipEffectParamsById(clipId: string, effectId: string, params: Record<string, number>, deck: VJDeck) {
      edit(state => {
        let changed = false;
        const apply = (clip: VJClip | null): VJClip | null => {
          if (!clip || clip.id !== clipId || !clip.effects?.some(e => e.id === effectId)) return clip;
          changed = true;
          return { ...clip, effects: clip.effects.map(e => e.id === effectId ? { ...e, params: { ...e.params, ...params } } : e) };
        };
        const grid = (rows: (VJClip | null)[][]) => rows.map(row => row.map(apply));
        const states = pickLayerStates(state, deck).map(row => ({ ...row, activeClip: apply(row.activeClip) }));
        const nextGrid = grid(pickGrid(state, deck));
        const blocks = state.blocks.map(block => deck === 'A'
          ? { ...block, clipGrid: grid(block.clipGrid) }
          : { ...block, bankBClipGrid: block.bankBClipGrid ? grid(block.bankBClipGrid) : undefined });
        if (!changed) return state;
        return keepGridStructure(state, { ...withDeck(state, deck, states, nextGrid), blocks }, 'effects');
      });
    },

    updateClipEffectParams(layerIndex: number, columnIndex: number, effectId: string, params: Record<string, any>, deck: VJDeck = 'A') {
      edit(state => {
        const targetGrid = pickGrid(state, deck);
        const targetLayerStates = pickLayerStates(state, deck);
        const newGrid = targetGrid.map(row => [...row]);
        const clip = newGrid[layerIndex]?.[columnIndex];
        if (!clip) return state;
        newGrid[layerIndex][columnIndex] = {
          ...clip,
          effects: (clip.effects || []).map(e =>
            e.id === effectId ? { ...e, params: { ...e.params, ...params } } : e
          )
        };
        const newLayerStates = [...targetLayerStates];
        if (newLayerStates[layerIndex].activeClip?.id === clip.id) {
          newLayerStates[layerIndex] = {
            ...newLayerStates[layerIndex],
            activeClip: newGrid[layerIndex][columnIndex]
          };
        }
        const newBlocks = blocksWithDeckGrid(state, deck, newGrid);
        if (deck === 'A') {
          return keepGridStructure(state, { ...state, clipGrid: newGrid, layerStates: newLayerStates, blocks: newBlocks }, 'effects');
        }
        return keepGridStructure(state, { ...state, bankBClipGrid: newGrid, bankBLayerStates: newLayerStates, blocks: newBlocks }, 'effects');
      });
    },

    // ========== Block Management ==========

    // Add a new block
    addBlock(name?: string) {
      edit(state => {
        const blockNum = state.blocks.length + 1;
        const newBlock = createNewBlock(name || `Block ${blockNum}`, state.numLayers, state.numColumns);
        return {
          ...state,
          blocks: [...state.blocks, newBlock],
        };
      });
    },

    // Switch to a different block (does NOT interrupt playing clips).
    // Restores BOTH Bank A's clipGrid AND Bank B's bankBClipGrid from the
    // block — each block is a complete A+B scene.
    setActiveBlock(blockId: string) {
      update(state => {
        const block = state.blocks.find(b => b.id === blockId);
        if (!block) return state;
        return withActiveBlock(state, block);
      });
    },

    // Rename a block
    renameBlock(blockId: string, newName: string) {
      edit(state => {
        const newBlocks = state.blocks.map(block =>
          block.id === blockId ? { ...block, name: newName } : block
        );
        return { ...state, blocks: newBlocks };
      });
    },

    // Reorder blocks without changing their saved grids. Used by the VJ
    // block tab strip so performers can arrange scenes in show order.
    reorderBlocks(fromIndex: number, toIndex: number) {
      edit(state => {
        if (fromIndex < 0 || fromIndex >= state.blocks.length) return state;
        if (toIndex < 0 || toIndex >= state.blocks.length) return state;
        if (fromIndex === toIndex) return state;
        const nextBlocks = [...state.blocks];
        const [moved] = nextBlocks.splice(fromIndex, 1);
        nextBlocks.splice(toIndex, 0, moved);
        return { ...state, blocks: nextBlocks };
      });
    },

    // Delete a block (cannot delete the last one)
    deleteBlock(blockId: string) {
      edit(state => {
        if (state.blocks.length <= 1) return state; // Keep at least one block

        const newBlocks = state.blocks.filter(b => b.id !== blockId);
        if (newBlocks.length === state.blocks.length) return state;
        const next = { ...state, blocks: newBlocks };

        // Deleting the shown block shows the first remaining one, both decks,
        // exactly as switching to it would. Leaving the deleted block's Bank B
        // grid live let the next Bank B edit write it into the survivor.
        return state.activeBlockId === blockId ? withActiveBlock(next, newBlocks[0]) : next;
      });
      // Its clips that nothing else holds (another block, a playing deck)
      // give up their video elements and render sources.
      pruneOrphanedClipRuntimes(get({ subscribe }));
    },

    /**
     * Merge block `fromId` into block `intoId` (see mergeBlockGrids): its
     * columns go after the target's, adding grid columns as needed. The
     * merged block goes away; if some columns were past the column limit
     * it stays with just those. Returns what happened.
     */
    mergeBlocks(intoId: string, fromId: string): { moved: number; leftOver: number; addedColumns: number } | null {
      let result: { moved: number; leftOver: number; addedColumns: number } | null = null;
      let activate: string | null = null;
      edit(state => {
        if (intoId === fromId) return state;
        const into = state.blocks.find(b => b.id === intoId);
        const from = state.blocks.find(b => b.id === fromId);
        if (!into || !from) return state;
        // The active block's live grids are the mirrors on the state.
        const gridOf = (block: VJBlock, deck: VJDeck) => block.id === state.activeBlockId
          ? (deck === 'A' ? state.clipGrid : state.bankBClipGrid)
          : (deck === 'A' ? block.clipGrid : block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns));
        const merge = mergeBlockGrids({
          targetA: gridOf(into, 'A'), targetB: gridOf(into, 'B'),
          sourceA: gridOf(from, 'A'), sourceB: gridOf(from, 'B'),
          maxColumns: MAX_VJ_COLUMNS,
        });
        const columns = Math.max(state.numColumns, merge.columns);
        const pad = (grid: (VJClip | null)[][]) =>
          grid.map(row => [...row, ...Array(Math.max(0, columns - row.length)).fill(null)]);
        result = { moved: merge.moved, leftOver: merge.leftOver, addedColumns: columns - state.numColumns };
        const blocks = state.blocks
          .map((block) => {
            if (block.id === intoId) return { ...block, clipGrid: pad(merge.gridA), bankBClipGrid: pad(merge.gridB) };
            if (block.id === fromId) return { ...block, clipGrid: pad(merge.restA), bankBClipGrid: pad(merge.restB) };
            return {
              ...block,
              clipGrid: pad(block.clipGrid),
              bankBClipGrid: pad(block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns)),
            };
          })
          .filter((block) => block.id !== fromId || merge.leftOver > 0);
        const activeId = blocks.some((block) => block.id === state.activeBlockId) ? state.activeBlockId : intoId;
        const active = blocks.find((block) => block.id === activeId)!;
        activate = activeId;
        return {
          ...state,
          numColumns: columns,
          blocks,
          activeBlockId: activeId,
          clipGrid: active.clipGrid.map(row => [...row]),
          bankBClipGrid: (active.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, columns)).map(row => [...row]),
        };
      });
      // Re-bind the decks' playing clips to the merged grids.
      if (activate) this.setActiveBlock(activate);
      return result;
    },

    // Duplicate a block — copies BOTH banks so an A+B scene clones intact.
    duplicateBlock(blockId: string) {
      edit(state => {
        const blockToDuplicate = state.blocks.find(b => b.id === blockId);
        if (!blockToDuplicate) return state;

        const sourceBankB = blockToDuplicate.bankBClipGrid
          ?? createEmptyClipGrid(state.numLayers, state.numColumns);

        const newBlock: VJBlock = {
          id: generateUUID(),
          name: `${blockToDuplicate.name} (copy)`,
          clipGrid: blockToDuplicate.clipGrid.map(row => [...row]),
          bankBClipGrid: sourceBankB.map(row => [...row]),
        };

        return {
          ...state,
          blocks: [...state.blocks, newBlock],
        };
      });
    },

    /**
     * Fill a row with one clip: the clip in `fromColumn` is put in every
     * column up to and including `toColumn`, replacing what was there. The
     * copies are the same clip, so a column trigger carries it across without
     * a restart. A cell whose clip is playing on a locked row is left alone.
     * Returns how many cells were filled.
     */
    fillClipAcross(layerIndex: number, fromColumn: number, toColumn: number, deck: VJDeck = 'A'): number {
      const state = get({ subscribe });
      const clip = pickGrid(state, deck)[layerIndex]?.[fromColumn];
      if (!clip) return 0;
      const last = Math.max(0, Math.min(state.numColumns - 1, toColumn));
      const step = last >= fromColumn ? 1 : -1;
      let filled = 0;
      for (let column = fromColumn + step; step > 0 ? column <= last : column >= last; column += step) {
        const before = pickGrid(get({ subscribe }), deck)[layerIndex]?.[column];
        if (before?.id === clip.id) continue;
        this.setClip(layerIndex, column, { ...clip }, deck);
        if (pickGrid(get({ subscribe }), deck)[layerIndex]?.[column]?.id === clip.id) filled += 1;
      }
      return filled;
    },

    /**
     * Point clips at files that moved. `moves` maps each old path to the new
     * one. Every clip using an old path, in either deck and in every block,
     * becomes a new clip on the new file; one that is playing keeps playing
     * from the new file. Returns how many clips changed.
     */
    relinkClipFiles(moves: Record<string, string>): number {
      const relinked = new Map<string, VJClip>();
      const remap = (clip: VJClip | null): VJClip | null => {
        if (!clip) return clip;
        const known = relinked.get(clip.id);
        if (known) return known;
        const from = clipFilePath(clip);
        const to = from ? moves[from] : undefined;
        if (!to || to === from) return clip;
        const { videoElement: _element, ...rest } = clip;
        const next: VJClip = {
          ...rest,
          id: generateUUID(),
          src: pathToFileUrl(to),
          _assetRef: { ...clip._assetRef, kind: 'local-file', originalPath: to, projectPath: undefined },
        };
        relinked.set(clip.id, next);
        return next;
      };
      // The live grids go through setClip, which arms the new file's decoder
      // and releases the old clip's.
      for (const deck of ['A', 'B'] as VJDeck[]) {
        pickGrid(get({ subscribe }), deck).forEach((row, layerIndex) => row.forEach((clip, columnIndex) => {
          const next = remap(clip);
          if (next && next !== clip) this.setClip(layerIndex, columnIndex, next, deck);
        }));
      }
      const remapGrid = (grid: (VJClip | null)[][]) => grid.map(row => row.map(remap));
      const remapLive = (states: VJLayerState[]) => states.map(layer => {
        const next = layer.activeClip ? relinked.get(layer.activeClip.id) : undefined;
        return next ? { ...layer, activeClip: next } : layer;
      });
      edit(state => {
        const blocks = state.blocks.map(block => ({
          ...block,
          clipGrid: remapGrid(block.clipGrid),
          ...(block.bankBClipGrid ? { bankBClipGrid: remapGrid(block.bankBClipGrid) } : {}),
        }));
        if (!relinked.size) return state;
        return {
          ...state,
          blocks,
          clipGrid: remapGrid(state.clipGrid),
          bankBClipGrid: remapGrid(state.bankBClipGrid),
          layerStates: remapLive(state.layerStates),
          bankBLayerStates: remapLive(state.bankBLayerStates),
        };
      });
      // "This clip only" MIDI mappings follow the relinked clips' new ids.
      if (relinked.size) {
        const ids = new Map([...relinked].map(([from, clip]) => [from, clip.id]));
        void import('../midi/midiStore').then(({ midiStore }) => midiStore.remapMappingClips(ids)).catch(() => {});
      }
      return relinked.size;
    },

    // Reorder layers (drag and drop). Layer count is shared between decks
    // so a row swap reorders BOTH banks' layerStates and clip grids in lockstep
    // — across ALL blocks — keeps the visual layout symmetric and predictable.
    reorderLayers(fromIndex: number, toIndex: number) {
      vjClipTransitions.clear();
      edit(state => {
        if (fromIndex === toIndex) return state;
        if (fromIndex < 0 || fromIndex >= state.numLayers) return state;
        if (toIndex < 0 || toIndex >= state.numLayers) return state;

        // Bank A live state
        const newLayerStates = [...state.layerStates];
        const [movedLayerState] = newLayerStates.splice(fromIndex, 1);
        newLayerStates.splice(toIndex, 0, movedLayerState);

        const newClipGrid = [...state.clipGrid];
        const [movedRow] = newClipGrid.splice(fromIndex, 1);
        newClipGrid.splice(toIndex, 0, movedRow);

        // Bank B live state
        const newBankBLayerStates = [...state.bankBLayerStates];
        const [movedB] = newBankBLayerStates.splice(fromIndex, 1);
        newBankBLayerStates.splice(toIndex, 0, movedB);

        const newBankBClipGrid = [...state.bankBClipGrid];
        const [movedBRow] = newBankBClipGrid.splice(fromIndex, 1);
        newBankBClipGrid.splice(toIndex, 0, movedBRow);

        // Reorder each block's BOTH grids so the per-block snapshot stays
        // consistent with the live row order.
        const newBlocks = state.blocks.map(block => {
          const blockA = [...block.clipGrid];
          const [aRow] = blockA.splice(fromIndex, 1);
          blockA.splice(toIndex, 0, aRow);

          const sourceB = block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns);
          const blockB = [...sourceB];
          const [bRow] = blockB.splice(fromIndex, 1);
          blockB.splice(toIndex, 0, bRow);

          return { ...block, clipGrid: blockA, bankBClipGrid: blockB };
        });

        return {
          ...state,
          layerStates: newLayerStates,
          clipGrid: newClipGrid,
          blocks: newBlocks,
          bankBLayerStates: newBankBLayerStates,
          bankBClipGrid: newBankBClipGrid,
        };
      });
    },

    // ========== Dynamic Layer/Column Management ==========

    // Add a new layer (row) to BOTH banks across ALL blocks so the dual-deck
    // UI stays symmetric and switching blocks doesn't surface mismatched dims.
    addLayer() {
      edit(state => {
        if (state.numLayers >= MAX_VJ_LAYERS) return state;

        const newNumLayers = state.numLayers + 1;
        const cols = state.numColumns;

        // Each block grows its A and B grids together.
        const newBlocks = state.blocks.map(block => ({
          ...block,
          clipGrid: [...block.clipGrid, Array(cols).fill(null)],
          bankBClipGrid: [
            ...(block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, cols)),
            Array(cols).fill(null),
          ],
        }));

        const newClipGrid = [...state.clipGrid, Array(cols).fill(null)];
        const newBankBClipGrid = [...state.bankBClipGrid, Array(cols).fill(null)];
        const newLayerStates = [...state.layerStates, createDefaultLayerState()];
        const newBankBLayerStates = [...state.bankBLayerStates, createDefaultLayerState()];

        return {
          ...state,
          numLayers: newNumLayers,
          clipGrid: newClipGrid,
          blocks: newBlocks,
          layerStates: newLayerStates,
          bankBClipGrid: newBankBClipGrid,
          bankBLayerStates: newBankBLayerStates,
        };
      });
    },

    addGroup(first: number, last: number) {
      const id = `group-${crypto.randomUUID()}`;
      edit(state => ({ ...state, groups: normalizeVJGroups([...(state.groups ?? []),
        { id, name: `Group ${(state.groups?.length ?? 0) + 1}`, first, last, opacity: 1, blendMode: 'normal', effects: [] }], state.numLayers) }));
    },
    updateGroup(id: string, patch: Partial<Pick<VJGroup, 'name' | 'opacity' | 'blendMode' | 'effects'>>) {
      // The group level is a fader, like a layer's opacity.
      const saved = Object.keys(patch).some(key => key !== 'opacity');
      (saved ? edit : update)(state => ({ ...state, groups: normalizeVJGroups((state.groups ?? []).map(g => g.id === id ? { ...g, ...patch } : g), state.numLayers) }));
    },
    addGroupEffects(id: string, types: import('../types').EffectType[]): string | null {
      const state = get({ subscribe });
      const group = state.groups?.find(g => g.id === id);
      if (!group) return 'Group is no longer available.';
      if (types.some(type => !isNativeSelectableEffect(type))) return 'Choose effects supported by the native renderer.';
      if (group.effects.filter(effect => effect.enabled !== false).length + types.length > NATIVE_EFFECT_PASS_LIMIT) return `A group supports ${NATIVE_EFFECT_PASS_LIMIT} enabled effects. Disable or remove effects first.`;
      const added: Effect[] = types.map(type => ({ id: crypto.randomUUID(), type, enabled: true, opacity: 1, blendMode: 'normal', params: { ...getDefaultEffectParams(type) } }));
      this.updateGroup(id, { effects: [...group.effects, ...added] });
      return null;
    },
    updateGroupEffect(id: string, effectId: string, patch: Partial<Pick<Effect, 'enabled' | 'opacity' | 'params'>>) {
      const group = get({ subscribe }).groups?.find(g => g.id === id);
      if (!group) return;
      this.updateGroup(id, { effects: group.effects.map(effect => effect.id === effectId
        ? { ...effect, ...patch, params: { ...effect.params, ...patch.params } } : effect) });
    },
    removeGroupEffect(id: string, effectId: string) {
      const group = get({ subscribe }).groups?.find(g => g.id === id);
      if (group) this.updateGroup(id, { effects: group.effects.filter(effect => effect.id !== effectId) });
    },
    moveGroupEffect(id: string, effectId: string, offset: number) {
      const group = get({ subscribe }).groups?.find(g => g.id === id);
      if (!group || (offset !== 1 && offset !== -1)) return;
      const effects = [...group.effects];
      const index = effects.findIndex(effect => effect.id === effectId);
      if (index < 0 || index + offset < 0 || index + offset >= effects.length) return;
      [effects[index], effects[index + offset]] = [effects[index + offset], effects[index]];
      this.updateGroup(id, { effects });
    },

    removeGroup(id: string) {
      edit(state => ({ ...state, groups: (state.groups ?? []).filter(g => g.id !== id), pendingTriggers: state.pendingTriggers.filter(trigger => trigger.groupId !== id) }));
    },

    // Remove a layer (default: last) from BOTH banks across ALL blocks.
    removeLayer(index?: number) {
      const current = get({ subscribe });
      const row = index ?? current.numLayers - 1;
      if (current.layerStates[row]?.locked || current.bankBLayerStates[row]?.locked) return;
      vjClipTransitions.clear();
      edit(state => {
        if (state.numLayers <= 1) return state;

        const removeIdx = index !== undefined ? index : state.numLayers - 1;
        if (removeIdx < 0 || removeIdx >= state.numLayers) return state;

        const newNumLayers = state.numLayers - 1;

        const newBlocks = state.blocks.map(block => ({
          ...block,
          clipGrid: block.clipGrid.filter((_, i) => i !== removeIdx),
          bankBClipGrid: (block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns))
            .filter((_, i) => i !== removeIdx),
        }));

        const newClipGrid = state.clipGrid.filter((_, i) => i !== removeIdx);
        const newBankBClipGrid = state.bankBClipGrid.filter((_, i) => i !== removeIdx);
        const newLayerStates = state.layerStates.filter((_, i) => i !== removeIdx);
        const newBankBLayerStates = state.bankBLayerStates.filter((_, i) => i !== removeIdx);

        return {
          ...state,
          groups: removeVJGroupRow(state.groups ?? [], removeIdx, newNumLayers),
          numLayers: newNumLayers,
          clipGrid: newClipGrid,
          blocks: newBlocks,
          layerStates: newLayerStates,
          bankBClipGrid: newBankBClipGrid,
          bankBLayerStates: newBankBLayerStates,
        };
      });
      pruneOrphanedClipRuntimes(get({ subscribe }));
    },

    // Add a new column to BOTH banks across ALL blocks.
    /**
     * A presentation's slides as a row of pads on deck A: the first empty row
     * (a new one if none is free), one pad per slide, growing the grid to fit.
     * Returns the row (from 0) and how many pads, or null if it could not.
     */
    placeSlides(deckLayerId: string, slides: { name: string; slide: number }[]): { row: number; count: number } | null {
      if (!deckLayerId || !slides.length) return null;
      const grid = () => pickGrid(getStore({ subscribe }), 'A');
      let row = grid().findIndex((r) => r.every((c) => !c));
      if (row < 0) {
        this.addLayer();
        row = grid().findIndex((r) => r.every((c) => !c));
        if (row < 0) return null;
      }
      const wanted = Math.min(slides.length, MAX_VJ_COLUMNS);
      while ((grid()[row]?.length ?? 0) < wanted) {
        const before = grid()[row]?.length ?? 0;
        this.addColumn();
        if ((grid()[row]?.length ?? 0) === before) break;
      }
      const count = Math.min(wanted, grid()[row]?.length ?? 0);
      for (let i = 0; i < count; i++) {
        const s = slides[i];
        this.setClip(row, i, { id: generateUUID(), type: 'slide', name: s.name, src: '', deckLayerId, slide: s.slide, build: 0 }, 'A');
      }
      return { row, count };
    },

    addColumn() {
      edit(state => {
        if (state.numColumns >= MAX_VJ_COLUMNS) return state;

        const newNumColumns = state.numColumns + 1;

        const newBlocks = state.blocks.map(block => ({
          ...block,
          clipGrid: block.clipGrid.map(row => [...row, null]),
          bankBClipGrid: (block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns))
            .map(row => [...row, null]),
        }));

        const newClipGrid = state.clipGrid.map(row => [...row, null]);
        const newBankBClipGrid = state.bankBClipGrid.map(row => [...row, null]);

        return {
          ...state,
          numColumns: newNumColumns,
          clipGrid: newClipGrid,
          blocks: newBlocks,
          bankBClipGrid: newBankBClipGrid,
        };
      });
    },

    // Remove a column (default: last) from BOTH banks across ALL blocks.
    removeColumn(index?: number) {
      edit(state => {
        if (state.numColumns <= 1) return state;

        const removeIdx = index !== undefined ? index : state.numColumns - 1;
        if (removeIdx < 0 || removeIdx >= state.numColumns) return state;

        const newNumColumns = state.numColumns - 1;

        const adjustActiveCol = (ls: VJLayerState): VJLayerState => {
          if (ls.activeColumn === removeIdx) return { ...ls, activeColumn: null };
          if (ls.activeColumn !== null && ls.activeColumn > removeIdx) {
            return { ...ls, activeColumn: ls.activeColumn - 1 };
          }
          return ls;
        };

        const newBlocks = state.blocks.map(block => ({
          ...block,
          clipGrid: block.clipGrid.map(row => row.filter((_, i) => i !== removeIdx)),
          bankBClipGrid: (block.bankBClipGrid ?? createEmptyClipGrid(state.numLayers, state.numColumns))
            .map(row => row.filter((_, i) => i !== removeIdx)),
        }));

        const newClipGrid = state.clipGrid.map(row => row.filter((_, i) => i !== removeIdx));
        const newBankBClipGrid = state.bankBClipGrid.map(row => row.filter((_, i) => i !== removeIdx));
        const newLayerStates = state.layerStates.map(adjustActiveCol);
        const newBankBLayerStates = state.bankBLayerStates.map(adjustActiveCol);

        return {
          ...state,
          numColumns: newNumColumns,
          clipGrid: newClipGrid,
          blocks: newBlocks,
          layerStates: newLayerStates,
          bankBClipGrid: newBankBClipGrid,
          bankBLayerStates: newBankBLayerStates,
        };
      });
      pruneOrphanedClipRuntimes(get({ subscribe }));
    },

    // ========== Sub-modes (MIX / STAGE / MAP) ==========
    // Mutually exclusive — setting STAGE or MAP true clears the other.
    // MIX is the implicit default (both flags false).

    toggleStageMode() {
      update(state => ({ ...state, stageMode: !state.stageMode, mapMode: false }));
    },

    setStageMode(enabled: boolean) {
      update(state => ({ ...state, stageMode: enabled, mapMode: enabled ? false : state.mapMode }));
    },

    toggleMapMode() {
      vjClipTransitions.clear();
      update(state => ({ ...state, mapMode: !state.mapMode, stageMode: false }));
    },

    setMapMode(enabled: boolean) {
      vjClipTransitions.clear();
      update(state => ({ ...state, mapMode: enabled, stageMode: enabled ? false : state.stageMode }));
    },

    /** Convenience: set the active sub-mode by name. */
    setSubMode(mode: 'mix' | 'stage' | 'map') {
      vjClipTransitions.clear();
      update(state => ({
        ...state,
        stageMode: mode === 'stage',
        mapMode: mode === 'map',
      }));
    },

    setStagePreset(presetId: string | null) {
      edit(state => ({ ...state, stagePresetId: presetId }));
    },

    setSelectedLayerIndex(idx: number | null) {
      update(state => ({ ...state, selectedLayerIndex: idx }));
    },

    // Which deck the parameter panel / clip preview should track when the
    // crossfader is on. Ignored when the crossfader is off (Bank A is
    // always the canonical deck in single-deck mode).
    setSelectedDeck(deck: VJDeck) {
      update(state => ({ ...state, selectedDeck: deck }));
    },

    // ===== Crossfader actions =====

    setCrossfaderEnabled(enabled: boolean) {
      // Canonical row ids change between single- and dual-deck modes.
      // Finish their current handoff before replacing that graph topology.
      if (get({ subscribe }).crossfaderEnabled !== enabled) vjClipTransitions.clear();
      update(state => {
        // Toggling preserves both decks' state. We just snap the fader back
        // to 0 (full Bank A) on disable so the user has a defined starting
        // point next time they enable it. Bank B clipGrid + activeClips
        // persist so flipping back on returns the user to where they were.
        if (!enabled) {
          return {
            ...state,
            crossfaderEnabled: false,
            crossfaderValue: 0,
            // Reset deck focus so panels go back to following Bank A.
            selectedDeck: 'A' as VJDeck,
          };
        }
        return { ...state, crossfaderEnabled: true };
      });
    },

    setCrossfaderValue(value: number) {
      // A hand on the fader takes over from a cut that is still gliding.
      cancelCrossfaderGlide();
      moveCrossfader(value);
    },

    /**
     * Move the fader to `target` over the TIME set beside it (Cut A / Cut B
     * from the buttons, MIDI, OSC or a cue), or at once when TIME is 0s.
     */
    glideCrossfaderTo(target: number) {
      cancelCrossfaderGlide();
      const end = Math.max(0, Math.min(1, target));
      const start = get(crossfaderPosition);
      const seconds = Math.max(0, Math.min(8, get({ subscribe }).crossfaderFadeDuration ?? 0));
      if (seconds <= 0 || Math.abs(start - end) < 0.0005 || typeof requestAnimationFrame === 'undefined') {
        update(state => ({ ...state, crossfaderValue: end }));
        return;
      }
      const started = performance.now();
      const tick = (now: number) => {
        const t = Math.max(0, Math.min(1, (now - started) / (seconds * 1000)));
        const eased = t * t * (3 - 2 * t);
        moveCrossfader(start + (end - start) * eased);
        if (t < 1) {
          crossfaderGlideFrame = requestAnimationFrame(tick);
        } else {
          crossfaderGlideFrame = null;
          update(state => ({ ...state, crossfaderValue: end }));
        }
      };
      crossfaderGlideFrame = requestAnimationFrame(tick);
    },

    setCrossfaderTransition(transition: CrossfaderTransition) {
      edit(state => ({ ...state, crossfaderTransition: transition }));
    },

    setCrossfaderCurve(curve: CrossfaderCurve) {
      edit(state => ({ ...state, crossfaderCurve: curve }));
    },

    setCrossfaderBlendMode(mode: CrossfaderBlendMode) {
      edit(state => ({ ...state, crossfaderBlendMode: mode }));
    },

    setCrossfaderFadeDuration(duration: number) {
      const clamped = Math.max(0, Math.min(8, Number(duration) || 0));
      edit(state => ({ ...state, crossfaderFadeDuration: clamped }));
    },

    // Cut A / Cut B: glide over the fader's TIME, like the buttons beside it.
    cutToA() {
      this.glideCrossfaderTo(0);
    },

    cutToB() {
      this.glideCrossfaderTo(1);
    },
  };
}

export const vjClipLauncher = createVJClipLauncherStore();
// Track every change, so a clip fired and stopped between two frames still
// puts the set on air.
vjClipLauncher.subscribe((state) => { vjOnOutputs(state); });

/** The launcher state with the crossfader where it is right now. */
export function vjClipLauncherNow(): VJClipLauncherState {
  const state = get(vjClipLauncher);
  const value = get(crossfaderPosition);
  return state.crossfaderValue === value ? state : { ...state, crossfaderValue: value };
}

/**
 * One part of the launcher state as its own store, notifying only when that
 * part is replaced. Every launcher update replaces the state object, so a
 * component reading `$vjClipLauncher.clipGrid` re-renders the whole grid
 * when a fader moves; reading a slice re-renders it only when the grid
 * itself changes.
 */
export function vjSlice<T>(pick: (state: VJClipLauncherState) => T): Readable<T> {
  const subscribers = new Set<(value: T) => void>();
  let value: T;
  let stop: (() => void) | null = null;
  return {
    subscribe(run) {
      if (!stop) {
        let first = true;
        stop = vjClipLauncher.subscribe((state) => {
          const next = pick(state);
          if (!first && next === value) return;
          first = false;
          value = next;
          for (const subscriber of subscribers) subscriber(value);
        });
      }
      subscribers.add(run);
      run(value);
      return () => {
        subscribers.delete(run);
        if (subscribers.size === 0 && stop) {
          stop();
          stop = null;
        }
      };
    },
  };
}

// A single scheduler for both decks; dormant when nothing is following.
const autopilotClock = new VJAutopilotClock();
let autopilotFrame: number | null = null;
function autopilotSamples(state: VJClipLauncherState): AutopilotSample[] {
  // Mirrored simulator/output windows must never become another show clock.
  if (typeof window !== 'undefined' && new URLSearchParams(window.location?.search ?? '').has('mode')) return [];
  if (!vjFeedsActive(state) || state.stoppedAll) return [];
  const bpm = launchClockTempo();
  const samples: AutopilotSample[] = [];
  for (const deck of ['A', 'B'] as const) {
    if (deck === 'B' && !state.crossfaderEnabled) continue;
    pickLayerStates(state, deck).forEach((row, index) => {
      const clip = row.activeClip;
      const config = normalizeAutopilot(row.autopilot);
      if (!clip || !config || row.autopilotPaused) return;
      // Presets only fire in MAP, where rows may mix presets and clips.
      const usable = (cell: VJClip | null | undefined) => cell && (state.mapMode || cell.type !== 'preset') ? cell.id : null;
      const ids = (pickGrid(state, deck)[index] ?? []).map(usable);
      let cells: { blockId: string; column: number }[] | undefined;
      if (config.allBlocks && state.blocks.length > 1) {
        // This block's row first, then the same row of every other block in
        // tab order: Next plays on through them, Random draws from all.
        cells = ids.map((_, column) => ({ blockId: state.activeBlockId, column }));
        for (const block of state.blocks) {
          if (block.id === state.activeBlockId) continue;
          const row = (deck === 'A' ? block.clipGrid : block.bankBClipGrid)?.[index] ?? [];
          row.forEach((cell, column) => {
            ids.push(usable(cell));
            cells!.push({ blockId: block.id, column });
          });
        }
      }
      const current = ids.indexOf(clip.id);
      // Don't jump from a playing clip in an old block into unrelated content.
      if (current < 0) return;
      const pending = state.pendingTriggers.some(p => p.bank === deck && (p.kind === 'column'
        ? (!ignoresColumn(row) && (!p.layerIndices || p.layerIndices.includes(index))) : p.layerIndex === index));
      const duration = knownClipDurationSeconds(clip) ?? 0;
      samples.push({ key: `${deck}:${index}`, scope: `${cells ? 'all' : state.activeBlockId}:${deck}:${index}`, cells,
        token: `${get(launchClock).resyncedAt}:${state.activeBlockId}:${autopilotSourceToken(clip, config)}`, config, ids, current,
        running: !row.locked && !pending && !vjClipLauncher.hasHeldInput(index, deck) && clip.isPlaying !== false,
        bpm, rate: clip.playbackRate ?? 1,
        rangeSeconds: duration * Math.max(0, (clip.trimEnd ?? 1) - (clip.trimStart ?? 0)) * (clip.playbackMode === 'bounce' ? 2 : 1),
        initialLoopProgress: nativeVideoLoopProgress(clip),
        video: clip.type === 'video' && !clip.src.startsWith('live://'), once: clip.playbackMode === 'once' });
    });
  }
  return samples;
}
function scheduleAutopilot() {
  if (autopilotFrame !== null || !autopilotClock.active || typeof requestAnimationFrame === 'undefined') return;
  autopilotFrame = requestAnimationFrame(() => {
    autopilotFrame = null;
    autopilotClock.sync(autopilotSamples(get(vjClipLauncher)), engineNowMs());
    for (const action of autopilotClock.takeDue()) {
      const current = autopilotSamples(get(vjClipLauncher)).find(s => s.key === action.key);
      if (!current?.running || current.token !== action.token) continue;
      const [deck, row] = action.key.split(':');
      const cell = current.cells?.[action.column];
      const state = get(vjClipLauncher);
      if (cell && cell.blockId !== state.activeBlockId) {
        // A clip from another block plays on the layer without switching
        // the block on screen.
        const block = state.blocks.find(b => b.id === cell.blockId);
        const clip = (deck === 'B' ? block?.bankBClipGrid : block?.clipGrid)?.[Number(row)]?.[cell.column];
        if (clip) vjClipLauncher.launchTransientClip(Number(row), clip, deck as VJDeck);
        continue;
      }
      vjClipLauncher.triggerClip(Number(row), cell ? cell.column : action.column, deck as VJDeck, undefined, true);
    }
    scheduleAutopilot();
  });
}
vjClipLauncher.subscribe(state => {
  autopilotClock.sync(autopilotSamples(state), engineNowMs());
  if (!autopilotClock.active && autopilotFrame !== null) {
    cancelAnimationFrame(autopilotFrame); autopilotFrame = null;
  }
  scheduleAutopilot();
});
onLaunchClockResync(() => {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location?.search ?? '').has('mode')) return;
  vjClipLauncher.resyncBeatClips();
});
launchClock.subscribe(() => { autopilotClock.sync(autopilotSamples(get(vjClipLauncher)), performance.now()); scheduleAutopilot(); });
// Settle the interval at the old tempo before following a new one.
audioStore.subscribe(() => { autopilotClock.sync(autopilotSamples(get(vjClipLauncher)), performance.now()); scheduleAutopilot(); });
abletonLink.subscribe(() => { autopilotClock.sync(autopilotSamples(get(vjClipLauncher)), performance.now()); scheduleAutopilot(); });

// A clip that leaves both decks' slots (replaced, stopped, or its row
// removed) and that no grid, block or transition holds gives up its video
// elements, render sources and page. Performer and autopilot launches get a
// fresh id each time and are in no grid; with a 0 s transition nothing else
// would ever release them.
let watchedLayerStates: VJLayerState[] | null = null;
let watchedBankBLayerStates: VJLayerState[] | null = null;
let playingClipIds = new Set<string>();
vjClipLauncher.subscribe(state => {
  if (state.layerStates === watchedLayerStates && state.bankBLayerStates === watchedBankBLayerStates) return;
  watchedLayerStates = state.layerStates;
  watchedBankBLayerStates = state.bankBLayerStates;
  const playing = new Set<string>();
  for (const states of [state.layerStates, state.bankBLayerStates]) {
    for (const layer of states ?? []) if (layer?.activeClip?.id) playing.add(layer.activeClip.id);
  }
  const left = [...playingClipIds].filter(id => !playing.has(id));
  playingClipIds = playing;
  if (!left.length) return;
  queueMicrotask(() => {
    const latest = get(vjClipLauncher);
    for (const id of left) releaseClipRuntimeIfOrphaned(latest, id);
  });
});

let previousTransitionClips = new Map<string, VJClip>();
vjClipTransitions.subscribe(transitions => {
  const retained = new Map(Array.from(transitions.values())
    .filter(entry => !entry.frozenSourceId).map(entry => [entry.outgoingClip.id, entry.outgoingClip]));
  const released = Array.from(previousTransitionClips.entries()).filter(([id]) => !retained.has(id));
  previousTransitionClips = retained;
  if (!released.length) return;
  queueMicrotask(() => {
    const state = get(vjClipLauncher);
    for (const [id, clip] of released) {
      const active = [...state.layerStates, ...state.bankBLayerStates].some(layer => layer.activeClip?.id === id);
      if (active || vjClipTransitions.referencesClip(id)) continue;
      pauseClipRuntime(clip);
      releaseClipRuntimeIfOrphaned(state, id);
    }
  });
});


// A clip that is resident in either VJ deck must already be warm before it is
// triggered. Keep the native decoder arm signature aligned with the exact
// playback contract so trigger only claims a prepared session.
const residentVideoArmSignatures = new Map<string, string>();
if (typeof window !== 'undefined') {
  vjClipLauncher.subscribe((state) => {
    const seen = new Set<string>();
    for (const grid of [state.clipGrid, state.bankBClipGrid]) {
      for (const row of grid) {
        for (const clip of row) {
          if (!clip || clip.type !== 'video' || !clip.src || clip.src.startsWith('live://')) {
            continue;
          }
          seen.add(clip.id);
          const signature = [
            clip.src,
            clip.playbackRate ?? 1,
            clip.playbackMode ?? 'loop',
            clip.durationSeconds ?? '',
            clip.trimStart ?? 0,
            clip.trimEnd ?? 1,
          ].join('|');
          if (residentVideoArmSignatures.get(clip.id) !== signature) {
            residentVideoArmSignatures.set(clip.id, signature);
            armVJVideoClip(clip);
          }
        }
      }
    }
    for (const id of residentVideoArmSignatures.keys()) {
      if (!seen.has(id)) residentVideoArmSignatures.delete(id);
    }
  });
}

// ─── Beat/bar video playback sync (store-side clock application) ─────────
// Release v1.9.96 applied `playbackSyncBeats` inside Canvas.svelte's
// per-frame browser <video> loop. In the native tree video plays in the
// core decoder, so the clock is applied here instead: whenever the master
// BPM or an active clip changes, recompute the beat-locked rate — trim
// span divided by (beats × 60/bpm), clamped 0.05..8, same math as release
// — and write it onto the active clip's playbackRate. The existing native
// video-playback sync path (resident arm signatures above + renderer
// sync) then delivers the new rate to the core decoder. Writes are
// rate-limited: only when the effective rate moves by more than floating-point tolerance,
// which also terminates the store-update → recompute feedback loop.
if (typeof window !== 'undefined') {
  let playbackBeatSyncScheduled = false;

  const applyPlaybackBeatSync = () => {
    playbackBeatSyncScheduled = false;
    const state = getStore(vjClipLauncher);
    const bpm = launchClockTempo();
    if (!bpm || bpm <= 0) return;
    const decks: Array<{ deck: VJDeck; layers: VJLayerState[] }> = [
      { deck: 'A', layers: state.layerStates },
      { deck: 'B', layers: state.bankBLayerStates },
    ];
    for (const { deck, layers } of decks) {
      for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
        const clip = layers[layerIndex]?.activeClip;
        if (!clip || clip.type !== 'video') continue;
        const syncBeats = clip.playbackSyncBeats ?? null;
        if (!syncBeats || syncBeats <= 0) continue;
        const duration = clip.durationSeconds || clip.videoElement?.duration || 0;
        if (!Number.isFinite(duration) || duration <= 0) continue;
        const trimS = clip.trimStart ?? 0;
        const trimE = clip.trimEnd ?? 1;
        const fit = videoBeatFit(duration, trimS, trimE, syncBeats, bpm,
          clip.playbackMode === 'bounce', clip.playbackRate ?? 1);
        if (!fit) continue;
        const rate = fit.rate;
        // Preserve fine tempo changes: a 0.001 rate deadband accumulates
        // visible phase error over a long set, especially at slow speeds.
        if (Math.abs((clip.playbackRate ?? 1) - rate) <= 1e-9) continue;
        // Follows the tempo on its own; not an edit to the project.
        runAsLiveControl(() => vjClipLauncher.updateActiveClipVideoProps(layerIndex, { playbackRate: rate }, deck));
      }
    }
  };

  // Defer off the subscribe callback (no reentrant store writes) and
  // coalesce bursts — audioStore ticks per animation frame.
  const schedulePlaybackBeatSync = () => {
    if (playbackBeatSyncScheduled) return;
    playbackBeatSyncScheduled = true;
    queueMicrotask(applyPlaybackBeatSync);
  };

  vjClipLauncher.subscribe(schedulePlaybackBeatSync);
  audioStore.subscribe(schedulePlaybackBeatSync);
  launchClock.subscribe(schedulePlaybackBeatSync);
  abletonLink.subscribe(schedulePlaybackBeatSync);
}

// One native mixer owns desktop sound; library previews remain silent.
if (typeof window !== 'undefined' && isDesktopApp) {
  let signature = '';
  let scheduled = false;
  const publishAudio = () => {
    if (scheduled || new URLSearchParams(window.location?.search ?? '').has('mode')) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const command = nativeClipAudioMix(vjClipLauncherNow(), get(nativeAudioMaster), get(vjClipTransitions));
      const audible = command.voices.some(voice => voice.gain > 0);
      if (get(nativeClipAudioAudible) !== audible) nativeClipAudioAudible.set(audible);
      const next = JSON.stringify(command);
      if (signature === next) return;
      signature = next;
      void submitNativeRendererCommands([command]).catch(() => { signature = ''; });
    });
  };
  vjClipLauncher.subscribe(publishAudio);
  vjCrossfader.subscribe(publishAudio);
  nativeAudioMaster.subscribe(publishAudio);
  // Clip transitions fade the audio too: the core follows each fade's clock.
  vjClipTransitions.subscribe(publishAudio);
  let wasRunning = false;
  nativeRendererRuntime.subscribe(runtime => {
    if (runtime.running && !wasRunning) { signature = ''; publishAudio(); }
    wasRunning = runtime.running;
  });
}

// Phase targets are a separate, bounded control channel: no project writes,
// seek generations, or per-frame graph rebuilds. The core expires corrections
// after 500 ms if the mixer closes or the frontend stops publishing.
if (typeof window !== 'undefined') {
  const follower = new VideoBeatPhase();
  let phaseTimer: ReturnType<typeof setTimeout> | null = null;
  let sending = false;
  let phaseSources = new Set<string>();
  const eligible = () => {
    const state = get(vjClipLauncher);
    if (!isDesktopApp || !vjFeedsActive(state) || state.stoppedAll
      || new URLSearchParams(window.location?.search ?? '').has('mode')) return [];
    // A show takeover with VJ mode not live renders only the rows it shows;
    // the others have no picture to keep in phase.
    const shown = !state.isLive && state.takeoverLive ? vjTakeoverRows(state, takeoverSamples) : null;
    return (['A', 'B'] as const).flatMap(deck => deck === 'B' && !state.crossfaderEnabled ? [] :
      pickLayerStates(state, deck).flatMap((row, index) => {
        if (shown && !shown[deck].has(index)) return [];
        const clip = row.activeClip;
        return clip?.type === 'video' && !clip.src.startsWith('live://') && clip.isPlaying !== false
          && clip.playbackMode !== 'once' && Number(clip.playbackSyncBeats) > 0
          ? [{ key: `${deck}:${index}`, clip }] : [];
      }));
  };
  const publish = async () => {
    phaseTimer = null;
    const clips = eligible();
    follower.retain(new Set(clips.map(item => item.key)));
    const commands: RendererCommand[] = [];
    const currentSources = new Set<string>();
    const now = performance.now();
    const beat = launchClockPosition(now).beat;
    const link = get(abletonLink);
    for (const { key, clip } of clips) {
      const fit = videoBeatFit(Number(clip.durationSeconds ?? clip.videoElement?.duration),
        clip.trimStart ?? 0, clip.trimEnd ?? 1, Number(clip.playbackSyncBeats), launchClockTempo(),
        clip.playbackMode === 'bounce', clip.playbackRate ?? 1);
      if (!fit || fit.limited) continue;
      const target = follower.sample(key, clip, beat, get(launchClock).resyncedAt, now);
      if (target) { currentSources.add(clip.id); commands.push({ type: 'set_media_source_phase', source_id: clip.id, uri: clip.src,
        seek_generation: clip._nativePlaybackSeekSeq ?? 0, time_seconds: target.timeSeconds, reverse: target.reverse,
        ...(link.enabled && link.peers > 0 ? { clock: 'link', beat_position: beat, beats_per_cycle: Number(clip.playbackSyncBeats) } : {}),
      }); }
    }
    for (const id of phaseSources) if (!currentSources.has(id)) commands.push({ type: 'set_media_source_phase', source_id: id, enabled: false });
    phaseSources = currentSources;
    if (commands.length) {
      sending = true;
      try { await submitNativeRendererCommands(commands); }
      catch { /* Renderer recovery owns connection errors; stale corrections expire. */ }
      finally { sending = false; }
    }
    schedule();
  };
  const schedule = () => {
    const clips = eligible();
    follower.retain(new Set(clips.map(item => item.key)));
    if (!clips.length) {
      if (phaseTimer !== null) clearTimeout(phaseTimer);
      phaseTimer = null; follower.clear();
      if (phaseSources.size) {
        const commands: RendererCommand[] = [...phaseSources].map(source_id => ({ type: 'set_media_source_phase', source_id, enabled: false }));
        phaseSources.clear(); void submitNativeRendererCommands(commands).catch(() => {});
      }
      return;
    }
    if (phaseTimer === null && !sending) phaseTimer = setTimeout(publish, 100);
  };
  vjClipLauncher.subscribe(schedule);
  takeoverSamplesChanged = schedule;
}

// Derived store: Get the active clip for each layer.
//
// When the crossfader is OFF: Bank A is the only deck. Each layer with an
// active clip emits one entry tagged bank=null (engine treats it as the
// single canonical bank).
//
// When the crossfader is ON: BOTH decks contribute entries. Bank A pulls
// from layerStates, Bank B from bankBLayerStates — each fully independent
// (separate opacity, blend, mute, solo, effects). The render engine
// composites them to separate FBOs and crossfades between them via the
// chosen transition shader.
export const activeVJLayers = derived(
  vjClipLauncher,
  ($vjClipLauncher) => {
    const cfOn = $vjClipLauncher.crossfaderEnabled;

    // Solo gates ONLY apply within their own deck — soloing layer 2 on
    // Bank A doesn't mute layer 2 on Bank B.
    const hasSoloA = $vjClipLauncher.layerStates.some(ls => ls.solo);
    const hasSoloB = cfOn && $vjClipLauncher.bankBLayerStates.some(ls => ls.solo);

    const out: Array<{
      clip: VJClip;
      opacity: number;
      blendMode: BlendMode;
      effects: Effect[];
      layerIndex: number;
      bank: 'A' | 'B' | null;
    }> = [];

    // Bank A pass — always runs.
    for (let i = 0; i < $vjClipLauncher.layerStates.length; i++) {
      const ls = $vjClipLauncher.layerStates[i];
      if (ls.mute) continue;
      if (hasSoloA && !ls.solo) continue;
      const clip = playableClip(ls.activeClip);
      if (!clip) continue;
      // Preset clips are side-effect-only (load mapping on fire); they
      // don't feed content into a VJ layer. Skip them so the engine
      // doesn't try to source pixels from a preset. Slide pads likewise.
      if (clip.type === 'preset' || clip.type === 'slide') continue;
      out.push({
        clip,
        opacity: ls.opacity,
        blendMode: ls.blendMode,
        effects: [...(clip.effects || []), ...ls.effects],
        layerIndex: i,
        bank: cfOn ? 'A' : null,
      });
    }

    // Bank B pass — only when crossfader is on.
    if (cfOn) {
      for (let i = 0; i < $vjClipLauncher.bankBLayerStates.length; i++) {
        const ls = $vjClipLauncher.bankBLayerStates[i];
        if (ls.mute) continue;
        if (hasSoloB && !ls.solo) continue;
        const clip = playableClip(ls.activeClip);
        if (!clip) continue;
        if (clip.type === 'preset' || clip.type === 'slide') continue;
        out.push({
          clip,
          opacity: ls.opacity,
          blendMode: ls.blendMode,
          effects: [...(clip.effects || []), ...ls.effects],
          layerIndex: i,
          bank: 'B',
        });
      }
    }

    return out;
  }
);

export interface ActiveVJLayer {
  clip: VJClip;
  opacity: number;
  blendMode: BlendMode;
  effects: Effect[];
  layerIndex: number;
  bank: VJDeck | null;
}

/** Shared conversion preserves each outgoing clip's exact source and geometry. */
const launchedMapBlocks = new WeakMap<VJClip, MapBlocksContent>();

/**
 * The wall a launched Map Blocks clip plays. A Once wall plays from the start
 * at every launch (its trigger token moves with the launch); the others run
 * on as they are. One object per launched clip, so its identity holds frame
 * to frame.
 */
function launchedMapBlocksContent(clip: VJClip): MapBlocksContent | null {
  if (!clip.mapBlocksContent) return null;
  let content = launchedMapBlocks.get(clip);
  if (!content) {
    const c = clip.mapBlocksContent;
    content = c.playMode === 'once' && c.playing
      ? { ...c, playOrigin: (Math.round(c.playOrigin) + (clip._launchGeneration ?? 0)) % 1e6 }
      : c;
    launchedMapBlocks.set(clip, content);
  }
  return content;
}

export function buildVJClipLayer(activeLayer: ActiveVJLayer, launcherState: VJClipLauncherState, sequencerState: VJLayerSequencerState): Layer {
  const vjLayerIndex = activeLayer.layerIndex;
  const clip = activeLayer.clip;
  const sequenceOverrides = activeLayer.bank === 'B'
    ? (sequencerState.bankBOpacityOverrides ?? {})
    : sequencerState.opacityOverrides;
  const sequenceOpacity = sequencerState.isPlaying
    ? (sequenceOverrides[vjLayerIndex] ?? 1)
    : 1;
  const vjLayerOpacity = activeLayer.opacity * sequenceOpacity * launcherState.masterOpacity;
  if (clip.type === 'video') {
    ensureClipVideoElement(clip);
  }

  // Cache key includes the bank so Bank A and Bank B clips on the same
  // row don't collide. In single-bank mode bank is null and the key
  // matches the original vj-{layer}-{clipId} shape.
  const bankSuffix = activeLayer.bank ? `-${activeLayer.bank}` : '';
  const cacheKey = `vj-${vjLayerIndex}${bankSuffix}-${clip.id}`;
  let source = vjSourceCache.get(cacheKey);
  // The canvas makes this source's page under the clip id.
  if (clip.type === 'threejs' || clip.type === 'jsanimation' || clip.type === 'p5js') clipPageIds.add(clip.id);

  if (!source) {
    // Map VJClip type to MediaSource type
    const mediaType = mediaTypeForClip(clip);

    source = {
      id: clip.id,
      type: mediaType,
      name: clip.name,
      src: clip.src,
      _assetRef: clip._assetRef,
      shaderCode: clip.shaderCode,
      shaderInputs: getShaderInputs(clip.shaderCode),
      shaderValues: clip.shaderValues || {},
      musicMotion: clip.musicMotion,
      jsAnimation: clip.jsAnimation,
      videoElement: clip.videoElement,
      iframeElement: clip.iframeElement,
      // Forward video playback props so Canvas.svelte's updateTexturesSync
      // sees them. Canvas already has trim-aware loop/clamp/once logic
      // (`source.trimStart/trimEnd/playbackMode/playbackRate/isPlaying`)
      // — without these forwards the playhead ignores the trim handles
      // and just plays the whole file end-to-end on loop.
      playbackMode: clip.playbackMode || 'loop',
      playbackRate: clip.playbackRate ?? 1,
      playbackSyncBeats: clip.playbackSyncBeats ?? null,
      trimStart: clip.trimStart ?? 0,
      trimEnd: clip.trimEnd ?? 1,
      isPlaying: clip.isPlaying !== false,
      durationSeconds: clip.durationSeconds,
      videoWidth: clip.videoWidth, videoHeight: clip.videoHeight,
      _nativePlaybackDirection: clip._nativePlaybackDirection,
      _nativePlaybackTimeSeconds: clip._nativePlaybackTimeSeconds,
      _nativePlaybackUpdatedAtMs: clip._nativePlaybackUpdatedAtMs,
      _nativePlaybackSeekSeq: clip._nativePlaybackSeekSeq,
    };

    // For threejs clips, get the canvas from the iframe context
    if (clip.type === 'threejs') {
      const context = getThreeJSIframeContext(clip.id);
      if (context) {
        source.threejsCanvas = context.canvas;
      }
    }

    // For synthvision clips, use the provided offscreen canvas
    if (clip.type === 'synthvision' && clip.synthVisionCanvas) {
      source.threejsCanvas = clip.synthVisionCanvas;
    }

    // For live network clips, route to the correct renderer receiver.
    // NDI reuses the legacy 'spout' clip type for compatibility, but
    // Canvas distinguishes it by ndiSource vs spoutSource.
    if (clip.type === 'spout' && clip.ndiSource) {
      source.ndiSource = clip.ndiSource;
    } else if (clip.type === 'spout' && clip.spoutSource) {
      source.spoutSource = {
        senderName: clip.spoutSource,
        name: clip.spoutSource, // Legacy compatibility
        width: 1920,
        height: 1080,
      };
    }

    // For effect clips, set the effectSource property for integrated WebGL effects
    if ((clip.type === 'effect' || clip.type === 'interactive') && clip.effectSource) {
      source.effectSource = clip.effectSource;
    }

    vjSourceCache.set(cacheKey, source);
  } else {
    // Update dynamic properties
    const mediaType = mediaTypeForClip(clip);
    const srcChanged = source.src !== clip.src;
    source.id = clip.id;
    source.type = mediaType;
    source.name = clip.name;
    source.src = clip.src;
    source.jsAnimation = clip.jsAnimation;
    if (srcChanged) {
      source.texture?.dispose?.();
      source.texture = undefined;
      source.videoElement = undefined;
    }
    source.shaderValues = clip.shaderValues || {};
    source.musicMotion = clip.musicMotion;
    if (clip.videoElement) {
      source.videoElement = clip.videoElement;
    }
    source._assetRef = clip._assetRef;
    if (clip.iframeElement) {
      source.iframeElement = clip.iframeElement;
    }
    // For video clips: refresh trim/playback props every recompute so
    // the trim handles in the VJ video controls panel feed live values
    // into Canvas.svelte's per-frame trim clamp / loop logic. Without
    // this refresh the cached source freezes its trim values at
    // first-trigger time and the playhead ignores subsequent drags.
    if (clip.type === 'video') {
      source.playbackMode = clip.playbackMode || 'loop';
      source.playbackRate = clip.playbackRate ?? 1;
      source.playbackSyncBeats = clip.playbackSyncBeats ?? null;
      source.trimStart = clip.trimStart ?? 0;
      source.trimEnd = clip.trimEnd ?? 1;
      source.isPlaying = clip.isPlaying !== false;
      source.durationSeconds = clip.durationSeconds;
      source.videoWidth = clip.videoWidth; source.videoHeight = clip.videoHeight;
      source._nativePlaybackDirection = clip._nativePlaybackDirection;
      source._nativePlaybackTimeSeconds = clip._nativePlaybackTimeSeconds;
      source._nativePlaybackUpdatedAtMs = clip._nativePlaybackUpdatedAtMs;
      source._nativePlaybackSeekSeq = clip._nativePlaybackSeekSeq;
    }
    // For threejs clips, get the canvas from the iframe context
    if (clip.type === 'threejs') {
      const context = getThreeJSIframeContext(clip.id);
      if (context) {
        source.threejsCanvas = context.canvas;
      }
    }
    // For synthvision clips, update the canvas reference
    if (clip.type === 'synthvision' && clip.synthVisionCanvas) {
      source.threejsCanvas = clip.synthVisionCanvas;
    }
    // For live network clips, refresh receiver metadata and clear the
    // opposite transport so cached sources cannot flip stale routes.
    if (clip.type === 'spout' && clip.ndiSource) {
      source.ndiSource = clip.ndiSource;
      source.spoutSource = undefined;
    } else if (clip.type === 'spout' && clip.spoutSource) {
      source.spoutSource = {
        senderName: clip.spoutSource,
        name: clip.spoutSource,
        width: 1920,
        height: 1080,
      };
      source.ndiSource = undefined;
    } else {
      source.spoutSource = undefined;
      source.ndiSource = undefined;
    }
    // For effect clips, update the effectSource (for parameter changes)
    if ((clip.type === 'effect' || clip.type === 'interactive') && clip.effectSource) {
      source.effectSource = clip.effectSource;
    }
  }

  // Map clip type to layer type (splat/model3d get their own layer types for proper rendering)
  let layerType: Layer['type'] = 'media';
  if (clip.type === 'splat') layerType = 'splat';
  else if (clip.type === 'model3d') layerType = 'model3d';
  else if (clip.type === 'gpu') layerType = layerTypeForShader(clip.gpuLayerContent?.shaderId);
  else if (clip.type === 'text') layerType = 'text';
  else if (clip.type === 'svg') layerType = 'svg';
  // Mapping-layer clips are drawn as the layer kind they came from, so the
  // native core runs the same graph for them (lines, light painting, the
  // interactive world, the fill).
  else if (clip.type === 'lines') layerType = 'lines';
  else if (clip.type === 'lightpainting') layerType = 'lightpainting';
  else if (clip.type === 'interactive') layerType = 'interactive';
  else if (clip.type === 'color') layerType = 'color';
  // A Map Blocks clip is drawn by the same Forge route as a Map Blocks layer.
  else if (clip.type === 'map-blocks') layerType = 'map-blocks';

  // Create Layer object with all required properties.
  // ID includes the bank suffix when in dual-bank mode so the render
  // engine treats Bank A and Bank B clips on the same row as
  // distinct layers (they'll otherwise collide in renderPlan
  // dedup / texture caches).
  const layerIdSuffix = activeLayer.bank ? `-${activeLayer.bank}` : '';

  // Per-clip transforms — applied by REWRITING THE CORNERS of
  // the layer's warp quad. The engine renders VJ layers through
  // the warp-quad pipeline; layer.position/scale/rotation are
  // bypassed for layers in 'corners' warp mode. So we bake the
  // transforms into the corners directly:
  //   1. Start with default unit-rect corners at ±0.5 from center
  //   2. Scale by zoom (uniform scale around center)
  //   3. Rotate by rotation degrees (around center)
  //   4. Translate by (anchor - 0.5)
  //   5. Re-anchor to (0.5, 0.5) and convert to corner format
  // contentFit + opacity are still consumed via the existing
  // shader uniforms (they're UV-based and per-layer-multiply,
  // not corner-based).
  const transformable = clipSupportsTransform(clip);
  const clipZoom = transformable ? (clip.zoom ?? 1) : 1;
  const clipRotation = transformable ? (clip.rotation ?? 0) : 0;
  const clipOpacity = transformable ? (clip.opacity ?? 1) : 1;
  const clipMirrorX = transformable ? !!clip.mirrorX : false;
  const ax = transformable ? (clip.anchorX ?? 0.5) : 0.5;
  const ay = transformable ? (clip.anchorY ?? 0.5) : 0.5;
  // Map VJ-friendly fit names to engine ContentFitMode.
  let clipContentFit: 'stretch' | 'fill' | 'crop' | undefined;
  if (transformable) {
    const f = clip.fit ?? 'cover';
    clipContentFit = f === 'cover' ? 'fill' : f === 'contain' ? 'crop' : 'stretch';
  }

  // Corner computation. Engine corner space is [0,1]² with
  // y=1 at top. We work in centered space (-0.5..0.5) for the
  // matrix math, then re-translate to [0,1] for the engine.
  const cosR = Math.cos((clipRotation * Math.PI) / 180);
  const sinR = Math.sin((clipRotation * Math.PI) / 180);
  // Anchor maps user 0..1 → quad offset from center in [-0.5..0.5].
  // anchorX=0 means "anchor at left edge" → quad shifts LEFT by 0.5
  // (so the right edge ends up at x=0.5 of canvas? actually that's
  // "anchor at left edge of source maps to center of canvas"; for
  // a more intuitive pan-the-content semantics we shift the OPPOSITE
  // way so anchorX=1 reveals the left side of source).
  const offX = (ax - 0.5);
  const offY = (ay - 0.5);
  const transformCorner = (cx: number, cy: number) => {
    // cx,cy are corner positions in centered space ±0.5
    // Apply zoom, rotate around center, translate by anchor
    const sx = cx * clipZoom;
    const sy = cy * clipZoom;
    const rx = sx * cosR - sy * sinR;
    const ry = sx * sinR + sy * cosR;
    return { x: rx + 0.5 + offX, y: ry + 0.5 + offY };
  };
  // Default unit corners in centered space (-0.5..0.5). The
  // top corners have cy=+0.5 because engine corner space has
  // y=1 at the top, y=0 at the bottom — transformCorner adds
  // 0.5 at the end so cy=+0.5 → y=1 (top) for identity. Hand-
  // off into the engine's corner format is now direct.
  const clipCorners = {
    topLeft:     transformCorner(-0.5,  0.5),
    topRight:    transformCorner( 0.5,  0.5),
    bottomLeft:  transformCorner(-0.5, -0.5),
    bottomRight: transformCorner( 0.5, -0.5),
  };

  const layer: Layer = {
    id: `vj-layer-${vjLayerIndex}${layerIdSuffix}`,
    name: clip.name,
    type: layerType,
    visible: true,
    locked: false,
    opacity: vjLayerOpacity * clipOpacity,
    blendMode: activeLayer.blendMode,
    source,
    linesContent: clip.type === 'lines' ? (clip.linesContent ?? null) : null,
    svgContent: clip.type === 'svg' ? (clip.svgContent || createDefaultSVGContent()) : null,
    colorContent: clip.type === 'color' ? (clip.colorContent ?? null) : null,
    lightPaintingContent: clip.type === 'lightpainting' ? (clip.lightPaintingContent ?? null) : null,
    mapBlocksContent: clip.type === 'map-blocks' ? launchedMapBlocksContent(clip) : null,
    advLightPaintingContent: null,
    textContent: clip.type === 'text' ? (clip.textContent || createDefaultTextContent()) : null,
    splatContent: clip.type === 'splat' ? (clip.splatContent || createDefaultSplatContent()) : null,
    model3dContent: clip.type === 'model3d' ? (clip.model3dContent || createDefaultModel3DContent()) : null,
    pixelFXContent: null,
    gpuLayerContent: clip.type === 'gpu' ? (clip.gpuLayerContent || createDefaultGPULayerContent()) : null,
    arcadeContent: null,
    // Transform identity — per-clip transforms are baked into
    // `corners` below so the engine's warp pipeline applies them
    // uniformly. position/scale/rotation are bypassed by the
    // corner pipeline anyway.
    position: { x: 0, y: 0 },
    scale: { x: 1, y: 1 },
    rotation: 0,
    flipH: clipMirrorX,
    flipV: false,
    contentFit: clipContentFit,
    // Warping - corners computed from per-clip zoom/anchor/rotation
    // above; defaults to a full-screen unit quad when all transforms
    // are at identity (zoom=1, anchor=0.5/0.5, rotation=0).
    warpMode: 'corners',
    corners: clipCorners,
    meshGrid: null,
    // No mask or crop
    mask: null,
    cropRegion: null,
    layerShape: null,
    edgeEffects: null,
    // Effects from VJ layer state
    effects: activeLayer.effects,
    // Bank tag — read by engine.render() to route to A or B FBO when crossfader is on.
    bank: activeLayer.bank ?? undefined,
  };

  return layer;
}

// Normal output stays unchanged; retained outgoing clips have a separate feed.
export const vjOutputLayers = derived(
  [vjClipLauncher, activeVJLayers, vjLayerSequencer, vjClipTransitions],
  ([state, active, sequencer, transitions]) => {
    if (!vjFeedsRunning(state)) return null;
    const output = active.map(entry => {
      const prepared=transitions.get(`${entry.bank??'A'}:${entry.layerIndex}`);
      if (prepared?.queuedTriggerId && prepared.preparedIncoming && prepared.outgoingClip.id===entry.clip.id
        && prepared.outgoingClip._nativePlaybackSeekSeq===entry.clip._nativePlaybackSeekSeq) {
        const layer=buildVJClipLayer({...entry,clip:prepared.preparedIncoming},state,sequencer);
        return {...layer,source:layer.source?{...layer.source,_nativeLaunchPreparation:true}:layer.source};
      }
      return buildVJClipLayer(entry,state,sequencer);
    });
    return output.length ? output : null;
  },
);

export const vjTransitionOutputLayers = derived(
  [vjClipLauncher, vjClipTransitions, vjLayerSequencer],
  ([state, transitions, sequencer]) => {
    if (!vjFeedsRunning(state)) return [];
    return Array.from(transitions.values()).flatMap(transition => {
      const layerState = pickLayerStates(state, transition.deck)[transition.layerIndex];
      if (!layerState || (transition.deck === 'B' && !state.crossfaderEnabled)) return [];
      return [{ transition, layer: buildVJClipLayer({
        clip: transition.outgoingClip,
        opacity: layerState.opacity,
        blendMode: layerState.blendMode,
        effects: [...(transition.outgoingClip.effects ?? []), ...layerState.effects],
        layerIndex: transition.layerIndex,
        bank: state.crossfaderEnabled ? transition.deck : null,
      }, state, sequencer) }];
    });
  },
);

// Helper to get current state
export function getVJClipLauncherState(): VJClipLauncherState {
  return get(vjClipLauncher);
}

// Don't clear source cache when VJ mode toggles - let textures persist
// This was causing issues because textures need to be reloaded each time
// The cache is small and keyed by vj-layer-index + clip-id, so it won't grow unbounded

// Prepared video cuts on either deck. Columns are admitted as one transaction;
// if any participating row needs another route, the whole column stays there.
type NativeCutRow = { layerIndex: number; incoming: VJClip; outgoing: VJClip; layerId: string; start: number; transition: ReturnType<typeof effectiveClipTransition>; fadeToken?:number; signature: string };
type NativeCutPlan = { trigger: PendingTrigger; rows: NativeCutRow[]; lane: string; dualDeck: boolean; signature: string };
export function buildNativeQueuedCutPlan(trigger: PendingTrigger, state: VJClipLauncherState): NativeCutPlan | null {
  if (trigger.autopilotSource || (trigger.bank === 'B' && !state.crossfaderEnabled)
    || !vjFeedsActive(state) || state.stoppedAll || !queuedTriggerStillMatches(trigger,state)
    || !get(nativeRendererRuntime).running || get(vjLayerSequencer).isPlaying
    || Object.values(get(keyframeTimeline).timelines).some(timeline=>timeline.tracks.length>0)) return null;
  if (!launchClockFollowsLink() && (get(audioStore).isActive || get(launchClock).nudge !== 0)) return null;
  const deck=trigger.bank;
  const deckRows=pickLayerStates(state,deck), grid=pickGrid(state,deck);
  const column=trigger.kind==='column';
  const participants=column
    ? (trigger.layerIndices??deckRows.map((_,index)=>index)).filter(index=> {
      const row=deckRows[index]; return row && !row.locked && !ignoresColumn(row);
    }) : [trigger.layerIndex];
  if (!participants.length || new Set(participants).size!==participants.length) return null;
  const rows: NativeCutRow[]=[];
  const incomingIds=new Set<string>();
  for (const layerIndex of participants) {
    const row=deckRows[layerIndex];
    const incoming=grid[layerIndex]?.[trigger.columnIndex];
    const outgoing=row?.activeClip;
    if (!incoming || !outgoing || incoming.triggerStyle==='piano' || incoming.id===outgoing.id || row.locked || row.mute
      || deckRows.some(r=>r.solo) || row.effects.length || [...get(vjClipTransitions).values()].some(value=>value.queuedTriggerId!==trigger.id)
      || vjClipLauncher.hasHeldInput(layerIndex,deck)) return null;
    for (const clip of [incoming,outgoing]) {
      if (clip.type!=='video' || clip.src.startsWith('live://') || clip.audioPlayback || clip.effects?.length
        || clip.playbackSyncBeats || clip.playbackMode==='bounce' || clip.playbackMode==='once'
        || (clip.playbackRate??1)<=0 || !knownClipDurationSeconds(clip)
        || !(clip.videoWidth && clip.videoHeight)) return null;
    }
    const geometry=(clip:VJClip)=>JSON.stringify([clip.zoom??1,clip.rotation??0,clip.opacity??1,!!clip.mirrorX,
      clip.anchorX??0.5,clip.anchorY??0.5,clip.fit??'cover',clip.videoWidth!/clip.videoHeight!]);
    if (geometry(incoming)!==geometry(outgoing) || incomingIds.has(incoming.id)) return null;
    if ([...state.layerStates,...state.bankBLayerStates].some(r=>r.activeClip?.id===incoming.id)) return null;
    if ([...state.layerStates,...state.bankBLayerStates].filter(r=>r.activeClip?.id===outgoing.id).length>1) return null;
    incomingIds.add(incoming.id);
    const start=clipLaunchTimeSeconds(incoming,knownClipDurationSeconds(incoming));
    const signature=JSON.stringify([layerIndex,outgoing.id,outgoing._nativePlaybackSeekSeq,
      incoming.id,incoming.src,incoming.playbackRate,incoming.trimStart,incoming.trimEnd,incoming.durationSeconds,
      incoming._nativePlaybackSeekSeq,geometry(incoming),row.opacity,row.blendMode,effectiveClipTransition(row,incoming)]);
    rows.push({layerIndex,incoming:{...incoming},outgoing:{...outgoing},layerId:`vj-layer-${layerIndex}${state.crossfaderEnabled?`-${deck}`:''}`,start,transition:effectiveClipTransition(row,incoming),signature});
  }
  return {trigger,rows,dualDeck:state.crossfaderEnabled,lane:column?`vj-column:${deck}`:`vj-cut:${deck}:${trigger.layerIndex}`,
    signature:JSON.stringify([trigger.id,deck,state.crossfaderEnabled,state.activeBlockId,rows.map(row=>row.signature),state.masterOpacity,
      launchClockFollowsLink(),launchClockFollowsLink()?null:launchClockTempo(),get(launchClock).resyncedAt])};
}
/** Resolve only the steady graph shape Canvas installs. Active transition
 * helpers and foreign/mapped layers keep the whole launch on the old route. */
export function resolveNativeQueuedCutBindings(plan: NativeCutPlan, layers: Array<{layer_id:string;source_id?:string|null}>): Map<number,string> | null {
  const canonical = plan.dualDeck ? /^vj-layer-\d+-[AB]$/ : /^vj-layer-\d+$/;
  const allowed = (id:string) => plan.rows.some(row=>row.fadeToken!==undefined && (id===vjClipTransitionInputId(row.layerId,'in',row.fadeToken) || id===vjClipTransitionInputId(row.layerId,'out',row.fadeToken))) || canonical.test(id) || id==='__vj-mix__'
    || (plan.dualDeck && /^vj-xfade-\d+$/.test(id))
    || (id.startsWith('__vj-clip:') && id.endsWith(':steady:in') && canonical.test(id.slice('__vj-clip:'.length,-':steady:in'.length)));
  if (layers.some(layer=>!allowed(layer.layer_id))) return null;
  const result=new Map<number,string>();
  for (const row of plan.rows) {
    const outer=layers.find(layer=>layer.layer_id===row.layerId);
    if (row.fadeToken!==undefined) {
      const outgoing=vjClipTransitionInputId(row.layerId,'out',row.fadeToken);
      const incoming=vjClipTransitionInputId(row.layerId,'in',row.fadeToken);
      if (outer?.source_id!==vjClipTransitionSourceId(row.layerId)
        || layers.find(layer=>layer.layer_id===outgoing)?.source_id!==row.outgoing.id
        || layers.find(layer=>layer.layer_id===incoming)?.source_id!==row.incoming.id) return null;
      result.set(row.layerIndex,outgoing);continue;
    }
    if (outer?.source_id===row.outgoing.id) { result.set(row.layerIndex,row.layerId); continue; }
    const inputId=vjClipTransitionInputId(row.layerId,'in','steady');
    const input=layers.find(layer=>layer.layer_id===inputId);
    if (outer?.source_id!==vjClipTransitionSourceId(row.layerId) || input?.source_id!==row.outgoing.id) return null;
    result.set(row.layerIndex,inputId);
  }
  return result;
}
if (typeof window !== 'undefined' && isDesktopApp && !new URLSearchParams(window.location?.search??'').has('mode')) {
  type PreparedCut = {row:NativeCutRow; bindingLayerId:string; uri:string; incoming:VJClip};
  const manager=createNativeQueuedLaunches<NativeCutPlan>({
    resources: plan=>plan.rows.flatMap(row=>[`layer:${row.layerId}`,`source:${row.incoming.id}`]),
    release: plan=> {
      for (const row of plan.rows) {
        if (row.fadeToken===undefined) continue;
        const entry=get(vjClipTransitions).get(`${plan.trigger.bank}:${row.layerIndex}`);
        if (entry?.queuedTriggerId===plan.trigger.id) vjClipTransitions.cancel(plan.trigger.bank,row.layerIndex,row.fadeToken);
      }
    },
    prepare: async (plan,isCurrent) => {
      const sync=getActiveNativeRendererSync(); if (!sync) return null;
      const capabilities=await getNativeRendererCapabilities();
      if (!capabilities?.implemented_methods?.includes('schedule_launch') || !capabilities.features?.native_launch_resource_fences) return null;
      const fade=plan.rows.some(row=>row.transition.duration>0);
      if (fade && !capabilities.features?.native_prepared_fade_playback) return null;
      if (fade && plan.rows.some(row=>row.transition.duration===0) && !capabilities.features?.native_mixed_column_launch) return null;
      const snapshot=await getNativeRendererLayersSnapshot();
      const bindings=resolveNativeQueuedCutBindings(plan,snapshot.layers);
      if (!bindings) return null;
      if (!isCurrent() || buildNativeQueuedCutPlan(plan.trigger,get(vjClipLauncher))?.signature!==plan.signature) return null;
      // Wait for every preparation response before releasing ownership; a late
      // paused-source write must not race a fallback column trigger.
      const results=await Promise.allSettled(plan.rows.map(async row=> {
        const incoming={...row.incoming,isPlaying:false,_nativePlaybackTimeSeconds:row.start,
          _nativePlaybackUpdatedAtMs:performance.now(),_nativePlaybackSeekSeq:(row.incoming._nativePlaybackSeekSeq??0)+1};
        const source={...incoming,type:'video',durationSeconds:knownClipDurationSeconds(incoming),
          videoElement:incoming.videoElement??videoElementCache.get(incoming.id)} as MediaSource;
        if (!isCurrent()) return null;
        const command=await sync.prepareScheduledVideo(source);
        return command?.type==='set_media_source_playback'?{row,bindingLayerId:bindings.get(row.layerIndex)!,uri:command.uri,incoming}:null;
      }));
      if (!isCurrent() || results.some(result=>result.status==='rejected' || !result.value)) return null;
      const cuts=results.map(result=>(result as PromiseFulfilledResult<PreparedCut>).value);
      if (fade) {
        for (const {row,incoming} of cuts.filter(cut=>cut.row.transition.duration>0)) {
          if (!isCurrent() || buildNativeQueuedCutPlan(plan.trigger,get(vjClipLauncher))?.signature!==plan.signature) return null;
          const transition=vjClipTransitions.begin(plan.trigger.bank,row.layerIndex,row.outgoing,incoming,row.transition.duration,row.transition.style,undefined,plan.trigger.id);
          if (!transition) return null;
          row.fadeToken=transition.token;
        }
      }
      const deadline=performance.now()+Math.min(1500,Math.max(0,plan.trigger.fireAt-performance.now()-50));
      while (isCurrent() && performance.now()<deadline) {
        const ready=await Promise.allSettled(cuts.map(cut=>getNativeSourceFrameReadiness(cut.incoming.id,cut.incoming._nativePlaybackSeekSeq)));
        if (ready.every(result=>result.status==='fulfilled' && result.value.ready)) {
          if (!fade) return cuts;
          const graphReady=await Promise.all(cuts.filter(cut=>cut.row.fadeToken!==undefined).flatMap(({row,incoming})=>[
            getNativeLayerSourceReadiness(row.layerId,vjClipTransitionSourceId(row.layerId)),
            getNativeLayerSourceReadiness(vjClipTransitionInputId(row.layerId,'in',row.fadeToken!),incoming.id,incoming._nativePlaybackSeekSeq),
            getNativeLayerSourceReadiness(vjClipTransitionInputId(row.layerId,'out',row.fadeToken!),row.outgoing.id,row.outgoing._nativePlaybackSeekSeq??0),
          ]));
          if (graphReady.every(value=>value.ready)) return cuts;
        }
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      return null;
    },
    submit: async (plan,prepared,revision) => {
      const cuts=prepared as PreparedCut[];
      if (buildNativeQueuedCutPlan(plan.trigger,get(vjClipLauncher))?.signature!==plan.signature) throw new Error('Queued clips changed');
      const bindings=resolveNativeQueuedCutBindings(plan,(await getNativeRendererLayersSnapshot()).layers);
      if (!bindings || cuts.some(({row,bindingLayerId})=>row.fadeToken===undefined
        ? bindings.get(row.layerIndex)!==bindingLayerId
        : get(vjClipTransitions).get(`${plan.trigger.bank}:${row.layerIndex}`)?.token!==row.fadeToken)) {
        throw new Error('Queued render route changed');
      }
      const clock=launchClockPosition(performance.now());
      const delay=plan.trigger.fireBeat===undefined?plan.trigger.fireAt-performance.now():(plan.trigger.fireBeat-clock.beat)*clock.beatMs;
      if (delay<20) throw new Error('Native preparation missed the launch deadline');
      // The deadline on the system clock too: the core counts delay_ms from
      // receipt, which put a quantised cut late by the time in transit.
      await scheduleNativeLaunch({id:plan.trigger.id,lane:plan.lane,revision,delay_ms:delay,due_epoch_ms:Date.now()+delay,
        ...(launchClockFollowsLink()?{beat:plan.trigger.fireBeat}:{}),
        expected_sources:Object.fromEntries(cuts.map(({row,bindingLayerId})=>[row.fadeToken===undefined?bindingLayerId:vjClipTransitionInputId(row.layerId,'out',row.fadeToken),{source_id:row.outgoing.id,seek_generation:row.outgoing._nativePlaybackSeekSeq??0}])),
        commands:cuts.flatMap(({row,bindingLayerId,incoming,uri})=>[
          {type:'set_media_source_playback' as const,source_id:incoming.id,uri,paused:false,time_seconds:row.start,seek_generation:incoming._nativePlaybackSeekSeq},
          ...(row.fadeToken===undefined
            ? [{type:'bind_media_source' as const,layer_id:bindingLayerId,source_id:incoming.id,uri,source_type:'video'}]
            : [{type:'start_prepared_transition' as const,layer_id:row.layerId,token:row.fadeToken,sources:[
                {source_id:row.outgoing.id,seek_generation:row.outgoing._nativePlaybackSeekSeq??0},
                {source_id:incoming.id,seek_generation:incoming._nativePlaybackSeekSeq}]}])])});
    },
    cancel: async (plan,revision) => (await cancelNativeLaunch(plan.lane,revision)).receipts,
    receipts: async () => (await getNativeLaunchStatus()).receipts,
    applied: (plan,receipt:LaunchReceipt) => {
      const applied:Array<{incoming:VJClip;outgoing:VJClip}>=[];
      const restoreRows:number[]=[];
      vjClipLauncher.update(state=> {
        const rows=[...pickLayerStates(state,plan.trigger.bank)];
        const grid=pickGrid(state,plan.trigger.bank);
        for (const cut of plan.rows) {
          const current=rows[cut.layerIndex]?.activeClip;
          if (!vjFeedsActive(state) || state.stoppedAll || state.crossfaderEnabled!==plan.dualDeck
            || state.activeBlockId!==plan.trigger.blockId || current?.id!==cut.outgoing.id
            || current?.src!==cut.outgoing.src || current?._nativePlaybackSeekSeq!==cut.outgoing._nativePlaybackSeekSeq
            || grid[cut.layerIndex]?.[plan.trigger.columnIndex]?.id!==cut.incoming.id) {
            restoreRows.push(cut.layerIndex); continue;
          }
          const duration=knownClipDurationSeconds(cut.incoming)!;
          const lo=duration*(cut.incoming.trimStart??0), span=duration*((cut.incoming.trimEnd??1)-(cut.incoming.trimStart??0));
          const time=lo+((cut.start-lo+(receipt.age_ms??0)/1000*(cut.incoming.playbackRate??1))%Math.max(span,0.001));
          const incoming:VJClip={...grid[cut.layerIndex][plan.trigger.columnIndex]!,isPlaying:true,_launchGeneration:++launchGeneration,
            _nativePlaybackTimeSeconds:time,_nativePlaybackUpdatedAtMs:performance.now(),_nativePlaybackDirection:1,
            _nativePlaybackSeekSeq:(cut.incoming._nativePlaybackSeekSeq??0)+1};
          applied.push({incoming,outgoing:cut.outgoing});
          rows[cut.layerIndex]={...rows[cut.layerIndex],activeClip:incoming,activeColumn:plan.trigger.columnIndex};
        }
        return {...withDeck(state,plan.trigger.bank,rows),pendingTriggers:state.pendingTriggers.filter(p=>p.id!==plan.trigger.id)};
      });
      const startedAt=performance.now()-(receipt.age_ms??0);
      for (const row of plan.rows) if (row.fadeToken!==undefined && applied.some(value=>value.incoming.id===row.incoming.id)) {
        vjClipTransitions.confirmScheduled(plan.trigger.bank,row.layerIndex,row.fadeToken,startedAt);
      }
      for (const {incoming,outgoing} of applied) syncBrowserVideoAfterNativeTrigger(incoming,outgoing,incoming._nativePlaybackTimeSeconds??0);
      if (restoreRows.length) requestImmediateNativeVJSync(restoreRows.map(index=>pickLayerStates(get(vjClipLauncher),plan.trigger.bank)[index]?.activeClip));
    },
    failed: (plan,message) => {
      vjClipLauncher.update(state=>({...state,pendingTriggers:state.pendingTriggers.filter(p=>p.id!==plan.trigger.id)}));
      console.warn('[Native launch]',message);
      showToast(plan.trigger.kind==='column'?'Queued column could not launch. Trigger it again.':'Queued clip could not launch. Trigger it again.', 'error');
    },
  });
  nativeOwnsQueuedTrigger=manager.owns;
  const refresh=()=> {
    const state=get(vjClipLauncher);
    manager.sync(state.pendingTriggers.flatMap(trigger=> {
      const plan=buildNativeQueuedCutPlan(trigger,state);return plan?[{id:trigger.id,signature:plan.signature,value:plan}]:[];
    }));
  };
  vjClipLauncher.subscribe(refresh);
  launchClock.subscribe(refresh); audioStore.subscribe(refresh); abletonLink.subscribe(refresh);
  keyframeTimeline.subscribe(refresh);
  vjClipTransitions.subscribe(refresh);
  nativeRendererRuntime.subscribe(refresh);
}
