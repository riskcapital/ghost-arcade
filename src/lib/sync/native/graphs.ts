import { inkParams } from '$lib/forge/ink';
import { isInk } from '$lib/forge/inkIds';
import { hasShaderContent } from '$lib/types';
import { reelParams } from '$lib/forge/particleReel';
import { isReel } from '$lib/forge/particleForms';
import { choreographParams } from '$lib/forge/choreograph';
import { isChoreo } from '$lib/forge/choreographIds';
import { stageParams } from '$lib/forge/apparitionStage';
import { orreryParams } from '$lib/forge/chronoOrrery';
import { opticalLensParams } from '$lib/forge/opticalLens';
import { eternalBloomParams } from '$lib/forge/eternalBloom';
import { lumenFloraParams } from '$lib/forge/lumenFlora';
import { planetSceneParams } from '$lib/forge/planetScene';
import { volumetricNodesSceneParams } from '$lib/forge/volumetricNodesScene';
import { particleFieldSceneParams } from '$lib/forge/particleFieldScene';
import { inkCloudSceneParams } from '$lib/forge/inkCloudScene';
import { smoke3dSceneParams } from '$lib/forge/smoke3dScene';
import { flythroughSceneParams } from '$lib/forge/flythroughScene';
import { floraParams } from '$lib/forge/obsidianFlora';
import { tectonicParams } from '$lib/forge/fractureEngine';
import { loomParams } from '$lib/forge/cathedralLoom';
import { millParams } from '$lib/forge/moltingMill';
import { mercurialParams } from '$lib/forge/mercurial';
import { showAudioMotion, specterAudioMotion, withAudioMotion } from '$lib/audio/audioMotion';
import { getVisualAudioSnapshot } from '$lib/audio/visualAudio';
import { apparitionLayerParams } from '$lib/apparition/registry';
import { creative3dLayerParams } from '$lib/forge/creative3dLive';
import { creative3dOn } from '$lib/forge/creative3d';
import { apparitionFxKind, apparitionFxLayerParams, apparitionOutputAspect, liveApparitionFxHands } from '$lib/forge/apparitionFxLayer';
import { applyDancerFields } from '$lib/dancer/dancerField';
// Native compute graphs: route requirements, buffers, plugin graphs and graph params.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import { liveEmittersFor } from '../../control/liveEmitters';
import { type InteractiveGraphBuildResult, type InteractiveGraphMeta } from '../../renderer/nativeInteractiveGraph';
import type { Layer } from '$lib/types';
import { CLOUD_INSTRUMENT_IDS } from '$lib/music/engineVoices';
import { DEFAULT_NATIVE_GRAPH_QUALITY, resolveNativeGraphInstrumentParams, type NativeGraphQualityState } from '$lib/renderer/nativeGraphQuality';
import { shaderIsMusicMotionReady, withMusicFlow, withMusicTime } from '$lib/audio/musicMotion';
import { getMusicTimeOffset, getMusicTimeRate, hasMusicTime } from '$lib/audio/musicMotionEngine';
import { type PlanetNativeGraphState } from '$lib/renderer/shaders/webgpuPlanet';
import { type LinesNativeUploads } from '$lib/renderer/linesNative';
import { type Smoke3DNativeGraphState } from '$lib/renderer/webgpu3DSmoke';
import { type InkCloudNativeGraphState } from '$lib/renderer/webgpuInkCloud';
import { type ParticleFieldNativeGraphState } from '$lib/renderer/webgpuParticleField';
import { type PixelParticlesNativeGraphState } from '$lib/renderer/webgpuPixelParticles';
import { type PointCloudFXNativeGraphState } from '$lib/renderer/webgpuPointCloudFX';
import { type FlythroughNativeGraphState } from '$lib/renderer/webgpuFlythrough';
import { type SmokeRidersNativeGraphState } from '$lib/renderer/shaders/webgpuSmokeRidersShader';
import { type VolumetricSpheresNativeGraphState } from '$lib/renderer/shaders/webgpuVolumetricSpheresShader';
import { buildNativePluginGraph, type NativePluginGraphState } from '$lib/renderer/nativePluginGraphs';
import { type NativeRendererCapabilities } from '$lib/api/native-renderer';
import { buildScene3DGraph } from '$lib/renderer/scene3dNative';
import { validateScene3D } from '$lib/scene3d/sceneModel';
import { buildVideoSynthGraph } from '$lib/videosynth/graph';
import { videosynthIdPrefix } from '$lib/videosynth/ids';
import { hashString } from './shared';
import { forgeLayerBelow, forgeMatterParams } from '$lib/forge/forgeMatter';
import { forgeSculptureParams } from '$lib/forge/forgeSculpture';
import { forgeRoomParams } from '$lib/forge/forgeRoom';
import { mapBlocksForgeParams } from '$lib/forge/mapBlocks';
import { interactiveFlatLayerId, interactiveFlatScene, interactiveStageForgeParams, stageMusic, usesInteractiveStage } from '$lib/forge/interactiveStage';
import { liveWorldInput } from '$lib/interactive/interactiveLive';
import { dataHubLayout } from '$lib/datahub/store';
import { get } from 'svelte/store';
import { splatForgeParams } from '$lib/splat/splatForge';
import { model3dApparitionParams } from '$lib/renderer/model3dApparition';
import { engineNowMs } from '$lib/recording/renderClock';
import { cloudScanPath, drawableDimensions, splatForgeLayerPath, nativeIpcProbe, type NativeLayerSource, textureDrawableElement, warnCloudScanOnce } from './media';
import { musicTimeCodeCache, type NativeEffectPassRuntime } from './effects';
import { layerBackgroundOpacity, specterParamsAtBackgroundOpacity, withForgeBackgroundOpacity } from './backgroundOpacity';

export type NativeGraphRouteKind = 'strands' | 'cloud-pulse' | 'cloud-flock' | 'depth-lights' | 'ribbon-field' | 'shockwave-rings' | 'fluid-ink' | 'lightning-arcs' | 'spectral-terrain' | 'mesh-shatter' | 'depth-fx' | 'planet' | 'fluid-riders' | 'smoke-3d' | 'particle-field' | 'volumetric-spheres' | 'smoke-riders' | 'ink-cloud' | 'flythrough' | 'pixel-particles' | 'point-cloud-fx' | 'ghostfx' | 'handfx' | 'performer-world' | 'scene3d' | 'videosynth' | 'vj-crossfade' | 'vj-mix' | 'effect-pass' | 'lines' | 'svg' | 'light-painting' | 'text' | 'splat' | 'model3d' | 'forge';
export type NativeGraphRouteRequirement = {
  kind: NativeGraphRouteKind;
  feature: string;
  instrument: string;
  shaderIds: readonly string[];
};

export const NATIVE_CORE_OWNED_GRAPH_KINDS = new Set<NativeGraphRouteKind>([
  'strands',
  'cloud-pulse',
  'cloud-flock',
  'depth-lights',
  'ribbon-field',
  'shockwave-rings',
  'fluid-ink',
  'lightning-arcs',
  'spectral-terrain',
  'mesh-shatter',
  'depth-fx',
  'planet',
  'particle-field',
  'pixel-particles',
  'flythrough',
  'point-cloud-fx',
  'smoke-riders',
  'fluid-riders',
  'ink-cloud',
  'smoke-3d',
  'volumetric-spheres',
  'ghostfx',
  'handfx',
  'performer-world',
  'scene3d',
  'videosynth',
  'vj-crossfade',
  'vj-mix',
  // Apparition renders its scene description in the core every frame.
  'forge',
]);

export const NATIVE_EXTERNALLY_QUEUED_GRAPH_KINDS = new Set<NativeGraphRouteKind>([
  'lines',
  'svg',
  'light-painting',
  'text',
  'splat',
  'model3d',
]);

export function isNativeCoreOwnedGraphKind(kind: string): boolean {
  return NATIVE_CORE_OWNED_GRAPH_KINDS.has(kind as NativeGraphRouteKind);
}

export function isNativeExternallyQueuedGraphKind(kind: string): boolean {
  return NATIVE_EXTERNALLY_QUEUED_GRAPH_KINDS.has(kind as NativeGraphRouteKind);
}

const NATIVE_GRAPH_ROUTE_REQUIREMENTS: ReadonlyArray<NativeGraphRouteRequirement> = [
  { kind: 'strands', feature: 'native_strands_graph', instrument: 'strands', shaderIds: ['strands/sim-v2', 'strands/draw-v2'] },
  { kind: 'cloud-pulse', feature: 'native_cloud_pulse_graph', instrument: 'cloud-pulse', shaderIds: ['cloud-pulse/light-v2'] },
  { kind: 'cloud-flock', feature: 'native_cloud_flock_graph', instrument: 'cloud-flock', shaderIds: ['cloud-flock/sim-v3'] },
  { kind: 'depth-lights', feature: 'native_depth_lights_graph', instrument: 'depth-lights', shaderIds: ['depth-lights/light-v2'] },
  { kind: 'ribbon-field', feature: 'native_ribbon_field_graph', instrument: 'ribbon-field', shaderIds: ['ribbon-field/sim-v1', 'ribbon-field/draw-v1'] },
  { kind: 'shockwave-rings', feature: 'native_shockwave_rings_graph', instrument: 'shockwave-rings', shaderIds: ['shockwave-rings/draw-v1', 'shockwave-rings/refract-v1'] },
  { kind: 'fluid-ink', feature: 'native_fluid_ink_graph', instrument: 'fluid-ink', shaderIds: ['fluid-ink/solve-v1'] },
  { kind: 'lightning-arcs', feature: 'native_lightning_arcs_graph', instrument: 'lightning-arcs', shaderIds: ['arcs/draw-v1'] },
  { kind: 'spectral-terrain', feature: 'native_spectral_terrain_graph', instrument: 'spectral-terrain', shaderIds: ['spectral-terrain/row-v1', 'spectral-terrain/draw-v1'] },
  { kind: 'mesh-shatter', feature: 'native_mesh_shatter_graph', instrument: 'mesh-shatter', shaderIds: ['mesh-shatter/shards-v1', 'mesh-shatter/points-v1', 'mesh-shatter/draw-v2'] },
  { kind: 'depth-fx', feature: 'native_depth_fx_graph', instrument: 'depth-fx', shaderIds: ['depth-fx/smoke-sim-v1', 'depth-fx/smoke-draw-v1', 'depth-fx/mesh-v1'] },
  { kind: 'planet', feature: 'native_planet_graph', instrument: 'planet', shaderIds: ['planet/render'] },
  { kind: 'lines', feature: 'native_lines_graph', instrument: 'lines', shaderIds: ['lines/render-v4', 'lines/trail-v1'] },
  { kind: 'svg', feature: 'native_svg_graph', instrument: 'svg', shaderIds: ['svg/render-v6', 'svg/transform-v6'] },
  { kind: 'light-painting', feature: 'native_light_painting_graph', instrument: 'light-painting', shaderIds: ['light-painting/render-v9'] },
  { kind: 'text', feature: 'native_text_graph', instrument: 'text', shaderIds: ['text/render-v1'] },
  { kind: 'splat', feature: 'native_splat_graph', instrument: 'splat', shaderIds: ['splat/render-v1', 'splat/shadowvol-v1'] },
  { kind: 'model3d', feature: 'native_model3d_graph', instrument: 'model3d', shaderIds: ['model3d/render-v1'] },
  { kind: 'forge', feature: 'native_forge_graph', instrument: 'forge', shaderIds: ['forge/matter-v1', 'forge/splat-4d-v1'] },
  {
    kind: 'smoke-3d',
    feature: 'native_3d_smoke_graph',
    instrument: 'smoke-3d',
    shaderIds: [
      '3d-smoke/splat',
      '3d-smoke/advect-velocity',
      '3d-smoke/divergence',
      '3d-smoke/jacobi',
      '3d-smoke/subtract-gradient',
      '3d-smoke/advect-density',
      '3d-smoke/render',
    ],
  },
  {
    kind: 'particle-field',
    feature: 'native_particle_field_graph',
    instrument: 'particle-field',
    shaderIds: [
      'particle-field/behavior',
      'particle-field/edges',
      'particle-field/fog',
      'particle-field/render',
      'particle-field/lines',
    ],
  },
  {
    kind: 'volumetric-spheres',
    feature: 'native_volumetric_spheres_graph',
    instrument: 'volumetric-spheres',
    shaderIds: [
      'volumetric-spheres/sim',
      'volumetric-spheres/links',
      'volumetric-spheres/tiles',
      'volumetric-spheres/shadow',
      'volumetric-spheres/render',
    ],
  },
  {
    kind: 'fluid-riders',
    feature: 'native_smoke_riders_graph',
    instrument: 'fluid-riders',
    shaderIds: [
      '3d-smoke/splat',
      '3d-smoke/advect-velocity',
      '3d-smoke/divergence',
      '3d-smoke/jacobi',
      '3d-smoke/subtract-gradient',
      '3d-smoke/advect-density',
      'fluid-riders/vorticity',
      'fluid-riders/pressure',
      'fluid-riders/advect',
      'fluid-riders/surface',
      'fluid-riders/riders',
      'fluid-riders/tiles',
      'fluid-riders/shadowvol',
      'fluid-riders/render',
    ],
  },
  {
    kind: 'smoke-riders',
    feature: 'native_smoke_riders_graph',
    instrument: 'smoke-riders',
    // Reuses the 3D fluid chain (minus its raymarch — Smoke Riders owns
    // the single unified render pass) and adds the coupled rider passes.
    shaderIds: [
      '3d-smoke/splat',
      '3d-smoke/advect-velocity',
      '3d-smoke/divergence',
      '3d-smoke/jacobi',
      '3d-smoke/subtract-gradient',
      '3d-smoke/advect-density',
      'smoke-riders/vorticity',
      'smoke-riders/pressure',
      'smoke-riders/advect',
      'smoke-riders/surface',
      'smoke-riders/riders',
      'smoke-riders/tiles',
      'smoke-riders/shadowvol',
      'smoke-riders/render',
    ],
  },
  {
    kind: 'ink-cloud',
    feature: 'native_ink_cloud_graph',
    instrument: 'ink-cloud',
    shaderIds: ['ink-cloud/sim', 'ink-cloud/render', 'ink-cloud/background'],
  },
  {
    kind: 'flythrough',
    feature: 'native_flythrough_graph',
    instrument: 'flythrough',
    shaderIds: ['flythrough/compute', 'flythrough/render'],
  },
  {
    kind: 'pixel-particles',
    feature: 'native_pixel_particles_graph',
    instrument: 'pixel-particles',
    shaderIds: ['pixel-particles/compute', 'pixel-particles/render'],
  },
  {
    kind: 'point-cloud-fx',
    feature: 'native_point_cloud_fx_graph',
    instrument: 'point-cloud-fx',
    shaderIds: [
      'point-cloud-fx/compute',
      'point-cloud-fx/sort-fill',
      'point-cloud-fx/sort-step',
      'point-cloud-fx/render',
    ],
  },
  {
    kind: 'ghostfx',
    feature: 'native_ghostfx_graph',
    instrument: 'ghostfx',
    shaderIds: [
      'ghostfx/drift-compute',
      'ghostfx/drift-render',
      'ghostfx/ribbons-compute',
      'ghostfx/ribbons-render',
      'ghostfx/spheres-compute',
      'ghostfx/spheres-render',
      'ghostfx/liquid-splat',
      'ghostfx/liquid-advect-vel',
      'ghostfx/liquid-divergence',
      'ghostfx/liquid-jacobi',
      'ghostfx/liquid-subtract',
      'ghostfx/liquid-advect-dye',
      'ghostfx/liquid-render',
      'ghostfx/liquid-bubbles-sim',
      'ghostfx/liquid-bubbles-render',
      'ghostfx/post',
    ],
  },
  {
    kind: 'handfx',
    feature: 'native_handfx_graph',
    instrument: 'handfx',
    shaderIds: ['handfx/compute', 'handfx/render'],
  },
  {
    kind: 'performer-world',
    feature: 'native_performer_world_graph',
    instrument: 'performer-world',
    shaderIds: ['performer-world/render'],
  },
  {
    // A scene brings its own shaders (precompiled by the app), none built in.
    kind: 'scene3d',
    feature: 'native_scene3d_graph',
    instrument: 'scene3d',
    shaderIds: [],
  },
  {
    kind: 'videosynth',
    feature: 'native_videosynth_graph',
    instrument: 'videosynth',
    shaderIds: [],
  },
  {
    kind: 'vj-crossfade',
    feature: 'native_vj_crossfade_graph',
    instrument: 'vj-crossfade',
    shaderIds: ['vj-crossfade/render'],
  },
  {
    kind: 'vj-mix',
    feature: 'native_vj_mix_graph',
    instrument: 'vj-mix',
    shaderIds: ['vj-mix/render'],
  },
] as const;

export function nativeGraphRouteRequirements(): ReadonlyArray<NativeGraphRouteRequirement> {
  return NATIVE_GRAPH_ROUTE_REQUIREMENTS;
}

type NativeGraphRouteSimulationState =
  | PlanetNativeGraphState
  | Smoke3DNativeGraphState
  | InkCloudNativeGraphState
  | ParticleFieldNativeGraphState
  | VolumetricSpheresNativeGraphState
  | SmokeRidersNativeGraphState
  | FlythroughNativeGraphState
  | PixelParticlesNativeGraphState
  | PointCloudFXNativeGraphState
  | NativePluginGraphState;

export type NativeGraphLayerRoute = {
  kind: NativeGraphRouteKind;
  key: string;
  baseSource?: NativeLayerSource;
  source: NativeLayerSource;
  inputSource: NativeLayerSource | null;
  effectPasses?: NativeEffectPassRuntime[];
  /** Binding id the graph should sample for the input, when it differs from
   *  inputSource.id — core-rendered shader layers bind `layer-frame:<id>`. */
  inputBindingId?: string;
  /** Input pixels are produced BY the core (FS/ISF shader render), not by an
   *  upload/decode pipeline — readiness checks on uploads don't apply. */
  inputCoreRendered?: boolean;
};

/** A layer's graph route for one flush: `possible` ignores the failure kill
 *  switch, `active` honours it. */
export type NativeGraphRoutePair = {
  possible: NativeGraphLayerRoute | null;
  active: NativeGraphLayerRoute | null;
};

export function nativeGraphCompositeSourceId(
  route: Pick<NativeGraphLayerRoute, 'source'>,
): string {
  return route.source.id;
}

export function nativeGraphInstrumentSourceId(
  route: Pick<NativeGraphLayerRoute, 'source' | 'baseSource'>,
): string {
  return (route.baseSource ?? route.source).id;
}

export type NativeGraphRouteState = {
  /** The layer the route draws (its buffers go when the route does). */
  layerId?: string;
  inFlight: boolean;
  seq: number;
  warnings: number;
  state: NativeGraphRouteSimulationState | null;
  bufferPrefixes: string[];
  lastGraphFrameIndex?: number;
  lastManualClockKey?: string;
  lastHandFrameTimestamp?: number;
  lastVJCrossfadeTopologySig?: string;
  lastVJCrossfadeUniformSig?: string;
  lastVJMixTopologySig?: string;
  lastVJMixUniformSig?: string;
  /** Group effect uniforms last sent (VJ Mix groups), by buffer id. */
  vjGroupFxUniforms?: Map<string, string>;
  /** The grouped mix built without audio, as JSON, and what it was built
   *  from: the topology key, rebuilt only when its inputs change. */
  vjGroupStructureInputs?: string;
  vjGroupStructureJson?: string;
  lastQueuedClockFrame?: number;
  queuedThisClockFrame?: number;
  lastQueuedAtMs?: number;
  routeFingerprint?: string;
  lastFailureAtMs?: number;
  /** Interactive scenes: the structure that is installed in the core, the
   *  value buffers it was last sent, and the effects that own GPU buffers. */
  interactiveTopology?: string;
  interactiveValueKeys?: Map<string, string>;
  interactiveEffectIds?: string[];
  /** The installed build's live values (touches, Orbit view, throws), and
   *  the live input they were last sent for. */
  interactiveLive?: InteractiveGraphMeta['live'];
  interactiveLiveSig?: string;
  /** Live params (Auto on the scene's effect params) are on what the core holds. */
  interactiveParamsLive?: boolean;
  /** Message of the build failure already reported for this route. */
  reportedBuildFailure?: string;
  /** Lines: the storage tables the core holds (sent again only on change). */
  linesUploads?: LinesNativeUploads;
};

type NativeGraphManifestEntry = NonNullable<NativeRendererCapabilities['native_graph_instrument_manifest']>[number];

export function nativeGraphInstrumentIds(capabilities: NativeRendererCapabilities | null | undefined): string[] {
  const ids = new Set<string>();
  for (const id of capabilities?.native_graph_instruments ?? []) {
    const normalized = String(id).trim().toLowerCase();
    if (normalized) ids.add(normalized);
  }
  for (const entry of capabilities?.native_graph_instrument_manifest ?? []) {
    const normalized = String(entry?.id ?? '').trim().toLowerCase();
    if (normalized) ids.add(normalized);
  }
  return Array.from(ids);
}

export function nativeGraphManifestById(
  capabilities: NativeRendererCapabilities | null | undefined,
): Map<string, NativeGraphManifestEntry> {
  const entries = new Map<string, NativeGraphManifestEntry>();
  for (const entry of capabilities?.native_graph_instrument_manifest ?? []) {
    const normalized = String(entry?.id ?? '').trim().toLowerCase();
    if (normalized) entries.set(normalized, entry);
  }
  return entries;
}

export function missingNativeGraphRouteRequirements(
  features: Record<string, boolean>,
  instruments: ReadonlySet<string>,
  manifest: ReadonlyMap<string, NativeGraphManifestEntry>,
): string[] {
  const missing: string[] = [];
  for (const requirement of NATIVE_GRAPH_ROUTE_REQUIREMENTS) {
    missing.push(...nativeGraphRouteRequirementErrors(requirement, features, instruments, manifest));
  }
  return missing;
}

export function nativeGraphReadyRouteKinds(
  features: Record<string, boolean>,
  instruments: ReadonlySet<string>,
  manifest: ReadonlyMap<string, NativeGraphManifestEntry>,
): Set<NativeGraphRouteKind> {
  return new Set(
    NATIVE_GRAPH_ROUTE_REQUIREMENTS
      .filter((requirement) =>
        nativeGraphRouteRequirementErrors(requirement, features, instruments, manifest).length === 0,
      )
      .map((requirement) => requirement.kind),
  );
}

function nativeGraphRouteRequirementErrors(
  requirement: (typeof NATIVE_GRAPH_ROUTE_REQUIREMENTS)[number],
  features: Record<string, boolean>,
  instruments: ReadonlySet<string>,
  manifest: ReadonlyMap<string, NativeGraphManifestEntry>,
): string[] {
  const missing: string[] = [];
  if (!features[requirement.feature]) missing.push(`${requirement.kind}:feature:${requirement.feature}`);
  if (!instruments.has(requirement.instrument)) {
    missing.push(`${requirement.kind}:instrument:${requirement.instrument}`);
  }
  const entry = manifest.get(requirement.instrument);
  if (!entry) {
    missing.push(`${requirement.kind}:manifest:${requirement.instrument}`);
    return missing;
  }
  if (entry.render_target !== 'source_frame') {
    missing.push(`${requirement.kind}:render_target:source_frame`);
  }
  if (entry.source_uri_prefix !== `native-graph://${requirement.instrument}/`) {
    missing.push(`${requirement.kind}:source_uri_prefix:${requirement.instrument}`);
  }
  const manifestFeatures = new Set((entry.features ?? []).map(String));
  if (!manifestFeatures.has(requirement.feature)) {
    missing.push(`${requirement.kind}:manifest_feature:${requirement.feature}`);
  }
  const manifestShaderIds = new Set((entry.shader_ids ?? []).map(String));
  for (const shaderId of requirement.shaderIds) {
    if (!manifestShaderIds.has(shaderId)) missing.push(`${requirement.kind}:shader:${shaderId}`);
  }
  return missing;
}

/** Native graph instruments that read the audio packet (audioVisualData.ts). */
export const NATIVE_AUDIO_VISUAL_KINDS: ReadonlySet<string> = new Set([
  'strands', 'cloud-pulse', 'cloud-flock', 'depth-lights',
  'ribbon-field', 'shockwave-rings', 'fluid-ink', 'lightning-arcs', 'spectral-terrain', 'mesh-shatter',
]);
export const NATIVE_POINT_CLOUD_MAX_POINTS = 500_000;

const GENERATED_LAYER_TEXTURE_KEYS = [
  '_textTexture',
  '_model3dTexture',
  '_lightPaintingGPUTexture',
  '_lightPaintingTexture',
  '_svgTexture',
  '_linesTexture',
  '_splatTexture',
] as const;

export const GENERATED_LAYER_TYPES = new Set([
  'text',
  'model3d',
  'lightpainting',
  'svg',
  'lines',
  'splat',
]);

export function generatedLayerPreview(layer: Layer): { key: string; element: CanvasImageSource; signature: string; sourceType: string } | null {
  const anyLayer = layer as any;
  for (const key of GENERATED_LAYER_TEXTURE_KEYS) {
    const element = textureDrawableElement(anyLayer[key]);
    if (!element) continue;
    const dims = drawableDimensions(element);
    if (!dims) continue;
    const sourceLabel = key.replace(/^_/, '').replace(/Texture$/, '').toLowerCase();
    return {
      key,
      element,
      signature: `generated:${layer.type}:${key}:${dims.width}x${dims.height}`,
      sourceType: `generated:${layer.type}:${sourceLabel}`,
    };
  }
  return null;
}

// A page's text and control list, hashed once per page rather than copied
// and hashed on every flush (pages can be tens of kilobytes).
const javascriptStructureSignatures = new WeakMap<object, { html: unknown; params: string; signature: string }>();

function javascriptStructureSignature(js: NonNullable<NonNullable<Layer['source']>['jsAnimation']>): string {
  const params = JSON.stringify(js.params ?? []);
  const cached = javascriptStructureSignatures.get(js);
  if (cached && cached.html === js.htmlCode && cached.params === params) return cached.signature;
  const signature = hashString(`${js.htmlCode}:${params}`);
  javascriptStructureSignatures.set(js, { html: js.htmlCode, params, signature });
  return signature;
}

/** What the layer's source is. A change rebinds it. Shader and JS param
 *  values are kept apart in sourceValuesSignature. */
export function sourceSignature(layer: Layer): string {
  const s = layer.source;
  if (!s && hasShaderContent(layer.type) && layer.gpuLayerContent) {
    const c = layer.gpuLayerContent;
    return `gpu:${c.shaderId || 'gpu'}`;
  }
  if (!s) {
    return generatedLayerPreview(layer)?.signature ?? 'none';
  }
  const javascriptSignature = s.jsAnimation
    ? javascriptStructureSignature(s.jsAnimation)
    : 'no-js';
  const imageInputsSignature = s.shaderImageInputs && Object.keys(s.shaderImageInputs).length
    ? hashString(JSON.stringify(s.shaderImageInputs))
    : 'no-image-inputs';
  return `${s.type}:${s.id}:${s.src}:${s.name}:${s.shaderCode ? hashString(nativeShaderCode(s)!) : 'no-shader'}:${javascriptSignature}:${imageInputsSignature}`;
}

/** Shader and JS param values. Keyframes, sliders and macros change these
 *  every frame; that needs new uniforms, not a new source binding. */
export function sourceValuesSignature(layer: Layer): string {
  const s = layer.source;
  if (!s) return 'none';
  const shaderValuesSignature = s.shaderValues
    ? hashString(stableNativeGraphKey(s.shaderValues))
    : 'no-shader-values';
  const javascriptValuesSignature = s.jsAnimation
    ? hashString(JSON.stringify(s.jsAnimation.paramValues ?? {}))
    : 'no-js';
  // A show clip's shader time: a new anchor goes out with the uniforms.
  const shaderTime = s._nativeShaderTime ? `:t${s._nativeShaderTime.seq}` : '';
  // The core runs the music clock on its own between updates: a new anchor
  // goes out when the rate moves or the drift passes a tenth of a second, not
  // every frame the offset creeps on.
  const musicTime = hasMusicTime(s.id) ? `:mt${Math.round(getMusicTimeOffset(s.id) * 10)}:${Math.round(getMusicTimeRate(s.id) * 50)}` : '';
  return `${shaderValuesSignature}:${javascriptValuesSignature}${shaderTime}${musicTime}`;
}

export function nativeShaderCode(s: Pick<NonNullable<Layer['source']>, 'shaderCode' | 'musicMotion' | 'type'>): string | undefined {
  const code = s.shaderCode;
  if (!code || !s.musicMotion?.on || s.type !== 'shader') return code;
  let out = musicTimeCodeCache.get(code);
  if (out === undefined) {
    // A shader made for Music motion keeps its TIME; only its mmFlow runs on the music clock.
    out = shaderIsMusicMotionReady(code) ? withMusicFlow(code) : withMusicTime(code);
    if (musicTimeCodeCache.size > 32) musicTimeCodeCache.clear();
    musicTimeCodeCache.set(code, out);
  }
  return out;
}

/** A graph buffer's data as the core holds it (f32 values clamped like its
 *  JSON reader), base64, sized to the buffer. Null when it carries none. */
export function nativeGraphBufferBase64(buffer: Record<string, any>): string | null {
  const byteLength = Math.round(Number(buffer?.byte_length));
  if (!(byteLength > 0)) return null;
  if (typeof buffer.initial_b64 === 'string') return buffer.initial_b64;
  // A graph builder may hand over its Float32Array as is.
  const source: ArrayLike<number> | null = Array.isArray(buffer.initial_f32) || buffer.initial_f32 instanceof Float32Array
    ? buffer.initial_f32
    : null;
  if (!source) return null;
  const floats = new Float32Array(Math.ceil(byteLength / 4));
  const count = Math.min(floats.length, source.length);
  for (let index = 0; index < count; index++) {
    const value = Number(source[index]);
    floats[index] = Number.isFinite(value) ? Math.max(-1e20, Math.min(1e20, value)) : 0;
  }
  const bytes = new Uint8Array(floats.buffer, 0, byteLength);
  let binary = '';
  for (let index = 0; index < bytes.length; index++) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

export function stableNativeGraphKey(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Number(value.toFixed(5)).toString() : '0';
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableNativeGraphKey).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableNativeGraphKey(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(String(value));
}

export function nativeGraphOutputSource(layer: Layer, kind: NativeGraphRouteKind): NativeLayerSource {
  const pluginKind = kind === 'ghostfx'
    || kind === 'handfx'
    || kind === 'performer-world'
    || kind === 'scene3d'
    || kind === 'videosynth'
    || kind === 'vj-crossfade'
    || kind === 'vj-mix';
  const effectType = String(layer.source?.effectSource?.effectType ?? kind).trim().toLowerCase();
  const shaderId = layer.gpuLayerContent?.shaderId || 'gpu';
  // Lines and SVG layers have no gpuLayerContent shader id. A generic `gpu`
  // suffix lets the core reuse a stale source frame when one graph-backed
  // layer replaces another, so keep their source identities kind-specific.
  const ownerId = kind === 'forge' && layer._sharedGraphId ? layer._sharedGraphId : layer.id;
  const graphSourceId = kind === 'lines' || kind === 'svg' || kind === 'light-painting' || kind === 'text' || kind === 'splat' || kind === 'model3d' || kind === 'forge'
    ? `gpu:${ownerId}:${kind}`
    : `gpu:${layer.id}:${shaderId}`;
  return {
    id: pluginKind ? `plugin:${layer.id}:${effectType}` : graphSourceId,
    uri: `native-graph://${kind}/${ownerId}`,
    sourceType: `gpu:${kind}`,
    source: null,
    shouldPrefetch: false,
    shouldPreview: false,
    previewElement: null,
  };
}

export function timedNativePluginGraph(options: Parameters<typeof buildNativePluginGraph>[0]) {
  const probe = nativeIpcProbe();
  if (!probe) return buildNativePluginGraph(options);
  const started = performance.now();
  try {
    return buildNativePluginGraph(options);
  } finally {
    probe.graphBuilds = (probe.graphBuilds ?? 0) + 1;
    probe.graphBuildMs = (probe.graphBuildMs ?? 0) + (performance.now() - started);
  }
}

export function nativeGraphBufferSafeId(value: string): string {
  return String(value || 'source').replace(/[^a-zA-Z0-9:_-]+/g, '_').slice(0, 160);
}

export function nativeGraphRenderSource(route: NativeGraphLayerRoute): NativeLayerSource {
  return route.baseSource ?? route.source;
}

export function nativeGraphBufferPrefixesForRoute(route: NativeGraphLayerRoute): string[] {
  const sourceId = String(nativeGraphRenderSource(route).id || '');
  const safeSourceId = nativeGraphBufferSafeId(sourceId);
  let prefixes: string[];
  switch (route.kind) {
    case 'planet':
      prefixes = [`planet:${safeSourceId}`];
      break;
    case 'lines':
      prefixes = [`lines:${safeSourceId}`];
      break;
    case 'svg':
      prefixes = [`svg:${safeSourceId}`];
      break;
    case 'light-painting':
      prefixes = [`light-painting:${safeSourceId}`];
      break;
    case 'text':
      prefixes = [`text:${safeSourceId}`];
      break;
    case 'splat':
      prefixes = [`splat:${safeSourceId}`];
      break;
    case 'model3d':
      prefixes = [`model3d:${safeSourceId}`];
      break;
    case 'smoke-3d':
      prefixes = [`3d-smoke:${safeSourceId}`];
      break;
    case 'particle-field':
      prefixes = [`particle-field:${safeSourceId}`];
      break;
    case 'volumetric-spheres':
      prefixes = [`volumetric-spheres:${safeSourceId}`];
      break;
    case 'smoke-riders':
      prefixes = [`3d-smoke:${safeSourceId}`, `volumetric-spheres:${safeSourceId}`];
      break;
    case 'depth-fx':
      prefixes = [`depth-fx:${safeSourceId}`];
      break;
    case 'ink-cloud':
      prefixes = [`ink-cloud:${safeSourceId}`];
      break;
    case 'flythrough':
      prefixes = [`flythrough:${safeSourceId}`];
      break;
    case 'pixel-particles':
      prefixes = [`pixel-particles:${safeSourceId}`];
      break;
    case 'point-cloud-fx':
      prefixes = [`${sourceId}:point-cloud-fx:`];
      break;
    case 'ghostfx':
      prefixes = [`ghostfx:${safeSourceId}`];
      break;
    case 'handfx':
      prefixes = [`handfx:${safeSourceId}`];
      break;
    case 'performer-world':
      prefixes = [`performer-world:${safeSourceId}`];
      break;
    case 'scene3d':
      prefixes = [`scene3d:${safeSourceId}`];
      break;
    case 'videosynth':
      prefixes = [videosynthIdPrefix(sourceId)];
      break;
    case 'vj-crossfade':
      prefixes = [`vjxfade:${safeSourceId}`];
      break;
    case 'vj-mix':
      prefixes = [`vjmix:${safeSourceId}`];
      break;
    case 'effect-pass':
      prefixes = [`effect-pass:${safeSourceId}`];
      break;
    default:
      prefixes = [];
      break;
  }
  if (route.effectPasses?.length) {
    prefixes.push(`effect-pass:${nativeGraphBufferSafeId(route.source.id)}`);
  }
  return prefixes;
}

/**
 * An Interactive 3D layer's graph, shaped like an interactive scene's result
 * so the same install-once, update-values path carries it. A scene that does
 * not validate throws, and its layer reports the message.
 */
export function scene3dPluginGraph(params: Record<string, any>, sourceId: string, width: number, height: number): InteractiveGraphBuildResult {
  const scene = validateScene3D(params.scene3d);
  const bursts = params.scene3dBursts && typeof params.scene3dBursts === 'object' ? params.scene3dBursts : undefined;
  const graph = buildScene3DGraph({ scene, sourceId, width, height, bursts });
  return {
    config: graph.config,
    state: { scene: 'scene3d', prevFrameTime: 0, historyHead: 0 },
    interactive: {
      topology: graph.topology,
      values: graph.values.map((v) => ({ ...v, key: v.initial_b64 })),
      effectIds: [],
      bufferPrefix: () => `scene3d:${nativeGraphBufferSafeId(sourceId)}:`,
    },
  } as InteractiveGraphBuildResult;
}

/** Analog Synth's graph, carried by the same install-once, update-values path. */
function videosynthPluginGraph(params: Record<string, any>, sourceId: string, width: number, height: number): InteractiveGraphBuildResult {
  const graph = buildVideoSynthGraph({ params, sourceId, width, height });
  return {
    config: graph.config,
    state: { scene: 'videosynth', prevFrameTime: 0, historyHead: 0 },
    interactive: {
      topology: graph.topology,
      values: graph.values.map((v) => ({ ...v, key: v.initial_b64 })),
      effectIds: [],
      bufferPrefix: () => videosynthIdPrefix(sourceId),
    },
  } as InteractiveGraphBuildResult;
}

/** Analog Synth's graph. A locked synth never gets here: its layers are
 *  blocked before routing (nativePluginUnavailableReason). */
export const analogSynthGraph = videosynthPluginGraph;

/** Resolved effect-graph params per effectSource object (one per scene revision) and quality. */
const effectGraphParamsMemo = new WeakMap<object, { quality: string; params: Record<string, any> }>();
/** `stableNativeGraphKey` per params object: an unchanged scene is not walked again every frame. */
const graphParamsKeyMemo = new WeakMap<object, string>();

export function graphParamsKey(params: Record<string, any>): string {
  let key = graphParamsKeyMemo.get(params);
  if (key === undefined) {
    key = stableNativeGraphKey(params);
    graphParamsKeyMemo.set(params, key);
  }
  return key;
}

/** Perfect Loop export: the loop every Apparition scene snaps its motion to
 *  (`ForgeSceneDesc.loopPeriod`, seconds). 0 while live: nothing changes. */
let forgeLoopPeriodSeconds = 0;
export function setForgeLoopPeriod(seconds: number): void {
  forgeLoopPeriodSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.min(600, seconds) : 0;
}
export function forgeLoopPeriod(): number {
  return forgeLoopPeriodSeconds;
}
/** An offline render (any export) in progress: every Apparition scene renders
 *  at native scale with the Offline cinema lighting (ghost_forge cinema.rs). */
let forgeOfflineRender = false;
export function setForgeOfflineRender(on: boolean): void {
  forgeOfflineRender = on;
}
/** Settings → Render resolution: Full renders every live Apparition scene at
 *  native size (no automatic scale, no resolution governor). */
let forgeFullResolution = false;
export function setForgeFullResolution(on: boolean): void {
  forgeFullResolution = on;
}
/** The export's loop camera (`ForgeSceneDesc.loopCamera`); `scene` leaves the
 *  scene's own motion. Only read while a loop period is set. */
let forgeLoopCameraMode = 'scene';
export function setForgeLoopCamera(mode: string | undefined): void {
  forgeLoopCameraMode = mode === 'static' || mode === 'turntable' || mode === 'sway' ? mode : 'scene';
}

/** The export's loop period on a forge scene (none while live). */
function withLoopPeriod<T>(params: T): T {
  const forge = (params as { forge?: Record<string, unknown> } | null)?.forge;
  if (forge && typeof forge === 'object') {
    if (forgeLoopPeriodSeconds > 0) forge.loopPeriod = forgeLoopPeriodSeconds;
    else delete forge.loopPeriod;
    if (forgeLoopPeriodSeconds > 0 && forgeLoopCameraMode !== 'scene') forge.loopCamera = forgeLoopCameraMode;
    else delete forge.loopCamera;
    if (forgeOfflineRender) forge.offlineRender = true;
    else delete forge.offlineRender;
  }
  return params;
}

/** The app's quality tier on a forge scene, so `optics.caustics: "auto"`
 *  can follow it (full on High and Ultra, floor only on Balanced), and the
 *  export's loop period. */
function withQualityTier<T>(params: T, quality: NativeGraphQualityState): T {
  const forge = (params as { forge?: Record<string, unknown> } | null)?.forge;
  if (forge && typeof forge === 'object') forge.qualityTier = quality.tier;
  return withLoopPeriod(params);
}

/** A GPU layer's Forge scene description (forgeMatter.ts and friends). */
function forgeShaderLayerParams(
  layer: Layer,
  quality: NativeGraphQualityState,
  layers?: readonly Layer[],
): Record<string, any> {
  // A Data Sculpture GPU layer: fields resolve to their DataHub history rows.
  const forgeShader = String(layer.gpuLayerContent?.shaderId || '').toLowerCase();
  // Music motion / an Audio Lab voice: the smooth-music payload on the Specter's producers.
  const motion = specterAudioMotion(layer.gpuLayerContent);
  if (isInk(forgeShader)) return withQualityTier(inkParams(forgeShader, layer.gpuLayerContent?.params, motion), quality);
  if (isReel(forgeShader)) {
    const scene = reelParams(forgeShader, layer.gpuLayerContent?.params, motion, quality.tier);
    return withQualityTier(scene, quality);
  }
  // A dancer Specter: this frame's skeleton on the output's stage.
  if (isChoreo(forgeShader)) {
    const scene = choreographParams(layer.gpuLayerContent?.params, motion, quality.tier, { time: engineNowMs() / 1000, aspect: apparitionOutputAspect(), key: layer.id });
    return withQualityTier(scene, quality);
  }
  if (forgeShader === 'planet') return withQualityTier(withAudioMotion(planetSceneParams(layer.gpuLayerContent?.params), motion), quality);
  if (forgeShader === 'volumetric-balls') return withQualityTier(withAudioMotion(volumetricNodesSceneParams(layer.gpuLayerContent?.params), motion), quality);
  if (forgeShader === 'particle-field' || forgeShader === 'gravity-wells') return withQualityTier(withAudioMotion(particleFieldSceneParams(layer.gpuLayerContent?.params, forgeShader), motion), quality);
  if (forgeShader === 'ink-cloud') return withQualityTier(withAudioMotion(inkCloudSceneParams(layer.gpuLayerContent?.params), motion), quality);
  // 3D Smoke's grid and shadow steps are real budget knobs: the tier's caps apply as on its old graph.
  if (forgeShader === 'smoke-3d') return withQualityTier(withAudioMotion(smoke3dSceneParams(resolveNativeGraphInstrumentParams('smoke-3d', 'smoke-3d', layer.gpuLayerContent?.params ?? {}, quality).params), motion), quality);
  if (forgeShader === 'flythrough') return withQualityTier(withAudioMotion(flythroughSceneParams(layer.gpuLayerContent?.params), motion), quality);
  if (forgeShader === 'forge-orrery') return withQualityTier(withAudioMotion(orreryParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-lens') {
    const belowId = forgeLayerBelow(layer.id, layers);
    return withQualityTier(withAudioMotion(opticalLensParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id), belowId ? `layer-frame:${belowId}` : undefined), motion), quality);
  }
  if (forgeShader === 'forge-bloom') return withQualityTier(withAudioMotion(floraParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-eternal-bloom') return withQualityTier(withAudioMotion(eternalBloomParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-lumen-flora') return withQualityTier(withAudioMotion(lumenFloraParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-tectonic') return withQualityTier(withAudioMotion(tectonicParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-loom') return withQualityTier(withAudioMotion(loomParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader === 'forge-mill') return withQualityTier(withAudioMotion(millParams(layer.gpuLayerContent?.params), motion), quality);
  if (forgeShader === 'forge-mercurial') return withQualityTier(withAudioMotion(mercurialParams(layer.gpuLayerContent?.params), motion), quality);
  if (forgeShader === 'apparition-stage') return withQualityTier(withAudioMotion(stageParams(layer.gpuLayerContent?.params, liveEmittersFor(layer.id)), motion), quality);
  if (forgeShader.startsWith('apparition:')) {
    const params = specterParamsAtBackgroundOpacity(layer.gpuLayerContent?.params, layerBackgroundOpacity(layer));
    // A Dancer node's field: this frame's skeleton (dancer/dancerField.ts).
    const now = engineNowMs() / 1000;
    const scene = applyDancerFields(apparitionLayerParams(forgeShader, params, liveEmittersFor(layer.id), motion, { key: layer.id, time: now }), {
      time: engineNowMs() / 1000, aspect: apparitionOutputAspect(), key: layer.id, pulse: motion?.pulse ?? 0,
    });
    // A Live picture names a layer: its current frame.
    const post = (scene as { forge?: { post?: { picture?: string } } }).forge?.post;
    if (post?.picture?.startsWith('layer:')) {
      const name = post.picture.slice(6);
      const other = layers?.find((l) => l.id !== layer.id && (l.id === name || l.name === name));
      post.picture = other ? `layer-frame:${other.id}` : undefined;
    }
    return withQualityTier(withAudioMotion(scene, motion), quality);
  }
  if (forgeShader === 'forge-sculpture' || forgeShader === 'forge-room') {
    const signals = get(dataHubLayout).signals;
    const rowOf = (name: string) => signals.find((s) => s.name === name)?.index ?? -1;
    return withQualityTier(forgeShader === 'forge-room'
      ? forgeRoomParams(layer.gpuLayerContent?.params, rowOf)
      : forgeSculptureParams(layer.gpuLayerContent?.params, rowOf), quality);
  }
  return withQualityTier(withAudioMotion(forgeMatterParams(layer.gpuLayerContent?.params, forgeLayerBelow(layer.id, layers), layers, liveEmittersFor(layer.id)), motion), quality);
}

export function nativeGraphParamsForLayer(
  layer: Layer,
  kind: NativeGraphRouteKind,
  quality: NativeGraphQualityState = DEFAULT_NATIVE_GRAPH_QUALITY,
  /** The stack the layer sits in: Glass refracts the layer below it. */
  layers?: readonly Layer[],
): Record<string, any> {
  const params = graphParamsForLayer(layer, kind, quality, layers);
  // Read beside the scene by the core (layer.rs `fullResolution`), whatever its shape.
  if (kind === 'forge' && forgeFullResolution && params && typeof params === 'object') params.fullResolution = true;
  return params;
}

function graphParamsForLayer(
  layer: Layer,
  kind: NativeGraphRouteKind,
  quality: NativeGraphQualityState,
  layers?: readonly Layer[],
): Record<string, any> {
  // A GhostFX or HandFX look drawn by Apparition (apparitionFx.ts): tracked
  // hands or body, or the music, as a lit 3D scene. GhostFX scenes move with
  // the show's smooth music like the Specters.
  const fxKind = kind === 'forge' ? apparitionFxKind(layer.source?.effectSource) : null;
  if (fxKind) {
    const effect = layer.source!.effectSource as unknown as Record<string, unknown>;
    const visual = getVisualAudioSnapshot();
    const live = fxKind === 'handfx' ? liveApparitionFxHands() : null;
    const sensitivity = Math.min(4, Math.max(0.25, Number(effect.ghostfxSensitivity ?? 1.4) || 1.4));
    const params = apparitionFxLayerParams(layer.id, effect, {
      time: engineNowMs() / 1000,
      audio: visual.isActive ? { bass: visual.bass * sensitivity, mid: visual.mid * sensitivity, treble: visual.treble * sensitivity, energy: visual.energy * sensitivity, beatPulse: visual.beat } : null,
      handFrame: live?.frame ?? null,
      mirror: live?.mirror ?? true,
    });
    const motion = fxKind === 'ghostfx' && visual.isActive ? showAudioMotion(visual, Math.min(1, sensitivity / 1.4 * 0.8)) : null;
    return withQualityTier(withAudioMotion(params, motion), quality);
  }
  // A GPU layer drawn by Apparition (a Specter, Glass & Liquid, the orrery
  // family): its Forge scene, its background at the layer's Background opacity.
  if (kind === 'forge' && hasShaderContent(layer.type)) {
    return withForgeBackgroundOpacity(forgeShaderLayerParams(layer, quality, layers), layerBackgroundOpacity(layer));
  }
  // A Map Blocks wall: its scene, its room a layer's frame (mapBlocks.ts), with optional smooth Music motion.
  if (kind === 'forge' && layer.type === 'map-blocks') {
    const mm = layer.mapBlocksContent?.musicMotion;
    const motion = mm?.on ? showAudioMotion(getVisualAudioSnapshot(), mm.amount) : null;
    return withLoopPeriod(withAudioMotion(mapBlocksForgeParams(layer, layers ?? []), motion));
  }
  // An Interactive scene's 3D world on the Apparition stage (interactiveStage.ts), with smooth Music motion.
  const interactiveScene = layer.source?.effectSource?.interactiveScene;
  if (kind === 'forge' && interactiveScene && usesInteractiveStage(interactiveScene)) {
    const visual = getVisualAudioSnapshot();
    const music = stageMusic(interactiveScene);
    const flat = interactiveFlatScene(interactiveScene);
    return interactiveStageForgeParams(interactiveScene, visual.isActive && music.on ? showAudioMotion(visual, music.amount) : null, liveWorldInput(layer.id), {
      qualityTier: quality.tier,
      loopPeriod: forgeLoopPeriodSeconds,
      // The flat effects' frame: the companion's graph output (withInteractiveFlatCompanions).
      ...(flat ? { flatSource: nativeGraphOutputSource({ ...layer, id: interactiveFlatLayerId(layer.id) } as Layer, 'performer-world').id } : {}),
    });
  }
  // A Lines, Light Painting, Text or SVG layer in Apparition 3D (creative3d.ts).
  if (kind === 'forge' && creative3dOn(layer)) return withQualityTier(creative3dLayerParams(layer), quality);
  // A 3D model layer drawn by Apparition (model3dApparition.ts).
  if (kind === 'forge' && layer.type === 'model3d') {
    if (!layer.model3dContent) return {};
    const audio = getVisualAudioSnapshot();
    const band = String(layer.model3dContent.audio?.audioBand ?? 'all');
    const bands = audio as unknown as Record<string, number | undefined>;
    return withQualityTier(model3dApparitionParams(layer, {
      level: band === 'all' ? (audio.level ?? Math.max(audio.bass, audio.treble)) : bands[band] ?? 0,
      beat: audio.beat,
      // Animations play on the show clock (an offline render's own clock too).
      time: engineNowMs() / 1000,
    }), quality);
  }
  // A Splat layer in Forge mode: its scene description (splatForge.ts).
  if (kind === 'forge') {
    const path = layer.splatContent ? splatForgeLayerPath(layer.splatContent) : null;
    if (!layer.splatContent || !path) return {};
    // The point graph's live values ride along (splatForge.ts `splatForgeClassicUniforms`).
    const audio = getVisualAudioSnapshot();
    return splatForgeParams(layer.splatContent, path, liveEmittersFor(layer.id), {
      layerId: layer.id,
      time: engineNowMs() / 1000,
      audio: {
        level: audio.level ?? Math.max(audio.bass, audio.treble),
        bands: { sub: audio.sub, bass: audio.bass, lowMid: audio.lowMid, mid: audio.mid, highMid: audio.highMid, high: audio.high },
        beat: audio.beat,
        beatPhase: audio.beatPhase,
      },
    });
  }
  const isEffectGraphKind = kind === 'ghostfx'
    || kind === 'handfx'
    || kind === 'performer-world'
    || kind === 'scene3d'
    || kind === 'videosynth'
    || kind === 'vj-crossfade'
    || kind === 'vj-mix';
  const params: Record<string, any> = isEffectGraphKind
    ? layer.source?.effectSource ?? {}
    : layer.gpuLayerContent?.params ?? {};
  // The store hands out a new effectSource object for every edit, so the
  // same object is the same scene: resolve it (and key it) once.
  const qualityKey = isEffectGraphKind ? `${kind}|${quality.tier}|${quality.capsTier}|${quality.adaptive}|${quality.qualityScale}` : '';
  if (isEffectGraphKind) {
    const memo = effectGraphParamsMemo.get(params);
    if (memo && memo.quality === qualityKey) return memo.params;
  }
  // Everything instrument-shaped goes through the shared funnel in
  // `nativeGraphQuality`: instrument defaults, colour-preset expansion,
  // the declared per-tier budget (the SAME function the browser runner
  // uses), numeric coercion for select-backed params, and finally the
  // continuous overload trim. Effect-graph kinds have no shader def and
  // fall through it unchanged.
  const resolved = resolveNativeGraphInstrumentParams(
    // Effect graphs read their params off `source.effectSource` and have
    // no shader def; passing the layer's shaderId here would let an
    // instrument budget clamp keys that mean something else entirely.
    isEffectGraphKind ? null : layer.gpuLayerContent?.shaderId,
    kind,
    params,
    quality,
  ).params;
  if (isEffectGraphKind) effectGraphParamsMemo.set(params, { quality: qualityKey, params: resolved });
  if (CLOUD_INSTRUMENT_IDS.has(kind)) {
    // The core reads the scan itself: hand it the picked file's absolute path
    // (the broker drops any path the user did not grant).
    const path = cloudScanPath(params.path);
    if (params.path && !path) warnCloudScanOnce(layer.id, params.path);
    return { ...resolved, path: path ?? '' };
  }
  // Riders with Music motion or as an Audio Lab voice: smooth music in place of the raw bands.
  if (!isEffectGraphKind) return withAudioMotion(resolved, specterAudioMotion(layer.gpuLayerContent), layer.gpuLayerContent?.shaderId);
  return resolved;
}

/** Audio-reactive instruments, routed straight from their gpu shader id. */
export const AUDIO_REACTIVE_ROUTE_KINDS = new Set<string>([
  'strands', 'cloud-pulse', 'cloud-flock', 'depth-lights',
  'ribbon-field', 'shockwave-rings', 'fluid-ink', 'lightning-arcs', 'spectral-terrain', 'mesh-shatter',
]);

export function nativePointCloudBufferBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export { splatForgeLayerPath };
