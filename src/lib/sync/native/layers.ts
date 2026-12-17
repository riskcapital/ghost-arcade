// Layer state for the render core: snapshots, sources, unsupported reasons, signatures.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import { hasShaderContent } from '$lib/types';
import { safetyList } from '../../community/blocklist';
import { get } from 'svelte/store';
import type { Layer } from '$lib/types';
import { layerRenderMeshGrid, meshGridHasTangents, meshHasRest, resolveMeshTangents } from '$lib/utils/meshWarp';
import { project } from '$lib/stores/layers';
import { mediaLibrary, type MediaItem } from '$lib/stores/media';
import { isNativeReadyGpuShaderId } from '$lib/renderer/gpuShaderCatalog';
import { CLOUD_INSTRUMENT_IDS } from '$lib/music/engineVoices';
import { cameraLayerSource } from '$lib/renderer/cameraLiveSource';
import { nativeShaderSourceFromJavascript } from '$lib/renderer/nativeJsShaderSource';
import { isNativeJsCanvasSource, nativeJsCanvasUri } from '$lib/renderer/nativeJsCanvasHosts';
import { nativePluginUnavailableReason } from '$lib/renderer/nativePluginInventory';
import { isPhoneFeedUri, phoneFeedAspect, phoneFeedCoreSourceId, phoneFeedCoreUri, phoneFeedKeyFromUri } from '$lib/mobile/phoneFeeds';
import { hashString, type NativeVec4, sigNum } from './shared';
import { isAnimatedGifUri, isNativeLocalMediaUri, isSharedTextureUri, nativeFileSourceParamUnsupportedReason, type NativeLayerSource, nativeLiveSourceType, nativeReadableFileParamUri, nativeReadableMediaUri, type NativeUnsupportedSourceOptions, type SharedTextureRejectBackoff } from './media';
import { depthSourceTarget } from './sensors';
import { nativeEffectPassesForLayer, nativeGpuParams, nativeUnsupportedEffectTypes } from './effects';
import { GENERATED_LAYER_TYPES, generatedLayerPreview } from './graphs';

export type LayerSnapshot = {
  id: string;
  z: number;
  vjIndex: number | null;
  visible: boolean;
  blend: string;
  opacity: number;
  /** Background opacity the compositor keys (1: the picture as it is). */
  bgOpacity: number;
  renderQuality: number | null;
  geometrySig: string;
  deckMonitorSig: string;
  uvSig: string;
  shapeSig: string;
  maskSig: string;
  paintMaskSig: string;
  sourceSig: string;
  /** Shader / JS param values. A change only sends new uniforms. */
  valuesSig: string;
  /** Graph instrument params (GPU layer or plugin params). A change re-sends
   *  the graph layer, which keeps its simulation, but rebinds nothing. */
  graphParamsSig: string;
  /** Effect pass param values. A change only rewrites their uniforms. */
  effectValuesSig: string;
  nativeParamsSig: string;
  effectsSig: string;
  edgeEffectsSig: string;
  colorSig: string;
  tintSig: string;
  /** Where the layer sits on the dome ('none' when it isn't placed). */
  domeSig: string;
};

export type NativeLayerUvState = {
  uvTransform: NativeVec4;
  uvFlags: NativeVec4;
  signature: string;
};

/** True while a rejected source should not be re-sent: still inside its
 *  backoff and still the same texture. */
export function sharedTextureRejectBackoffActive(
  backoff: SharedTextureRejectBackoff | undefined,
  current: { handle?: string | null; width: number; height: number },
  nowMs: number,
): boolean {
  return !!backoff && nowMs < backoff.until && backoff.handle === (current.handle ?? '')
    && backoff.width === current.width && backoff.height === current.height;
}

export type NativeRenderClockCommand = {
  type: 'set_render_clock';
  mode: 'live' | 'manual' | 'reset';
  time?: number;
  time_delta?: number;
  frame_index?: number;
};

/** Shader clocks wrap here (about 9 h 6 min). A uniform holds time as an
 *  f32, whose step grows with the value: 2 ms at 9 h, 4 ms at 12 h, 62 ms
 *  after a week, so animation stuttered on long installs and ran at about
 *  16 fps after a week. Below the wrap the value is exactly the live clock,
 *  so nothing changes in a show shorter than that; past it time restarts
 *  from 0 (the step never exceeds 2 ms). The render core wraps its own
 *  shader time at the same value. Bookkeeping (video anchors, beat clock,
 *  manual export seeks) keeps the unwrapped clock. */
export const NATIVE_SHADER_CLOCK_WRAP_SECONDS = 32768;

/** The clock time a shader uniform is given: see NATIVE_SHADER_CLOCK_WRAP_SECONDS. */
export function nativeShaderClockSeconds(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return time < NATIVE_SHADER_CLOCK_WRAP_SECONDS ? time : time % NATIVE_SHADER_CLOCK_WRAP_SECONDS;
}

const NATIVE_READY_LAYER_TYPES = new Set(['interactive', 'media', 'gpu', 'apparition', 'color', 'lines', 'svg', 'lightpainting', 'text', 'splat', 'model3d', 'screen', 'group', 'mask', 'map-blocks']);

function nativeUnsupportedGeometryReason(layer: Layer): string | null {
  const warpMode = String(layer.warpMode || 'corners').trim().toLowerCase();
  if (warpMode && warpMode !== 'corners' && warpMode !== 'none' && warpMode !== 'mesh') {
    return `warp:${warpMode}:native-compositor-pending`;
  }
  if (warpMode === 'mesh') {
    const grid = layer.meshGrid;
    if (!grid || grid.rows < 2 || grid.cols < 2 || grid.rows > 16 || grid.cols > 16) {
      return 'warp:mesh:invalid-grid';
    }
  }

  const shape = layer.layerShape;
  if (shape?.enabled) {
    const type = String(shape.type || 'rectangle').trim().toLowerCase();
    const nativeShapeTypes = ['rectangle', 'circle', 'triangle', 'ellipse', 'polygon', 'star', 'custom'];
    if (!nativeShapeTypes.includes(type)) {
      return `layer-shape:${type || 'unknown'}:not-native`;
    }
  }

  return null;
}

function nativeGpuSourceParamUnsupportedReason(
  layer: Layer,
  options: NativeUnsupportedSourceOptions = {},
): string | null {
  if (!hasShaderContent(layer.type) || !layer.gpuLayerContent) return null;
  const shaderId = String(layer.gpuLayerContent.shaderId || 'gpu').trim().toLowerCase();
  const params = layer.gpuLayerContent.params ?? {};
  // Cloud instruments read the picked scan, or the core's default scan.
  if (CLOUD_INSTRUMENT_IDS.has(shaderId)) return null;
  const sourceParam = params.source;
  const requiresSource =
    shaderId === 'pixel-particles' ||
    shaderId === 'flythrough' ||
    shaderId === 'point-cloud-fx' ||
    (
      (shaderId === 'particle-field' || shaderId === 'gravity-wells') &&
      String(params.mode ?? '').trim().toLowerCase() === 'media'
    );
  if (!sourceParam || typeof sourceParam !== 'object') {
    return requiresSource ? `gpu-shader:${shaderId || 'gpu'}:source-required` : null;
  }

  if (sourceParam.type === 'media') {
    if (!sourceParam.mediaId) return `gpu-source:media:missing-id`;
    const item = get(mediaLibrary).find((media: MediaItem) => media.id === sourceParam.mediaId);
    if (!item) return `gpu-source:media:${sourceParam.mediaId}:missing`;
    const source = mediaItemToNativeLayerSource(item).source;
    return source ? nativeMediaSourceUnsupportedReason(source, options) : `gpu-source:media:${sourceParam.mediaId}:invalid`;
  }

  if (sourceParam.type === 'layer') {
    if (!sourceParam.layerId) return `gpu-source:layer:missing-id`;
    const sourceLayer = get(project).layers.find((candidate) => candidate.id === sourceParam.layerId);
    if (!sourceLayer?.source) return `gpu-source:layer:${sourceParam.layerId}:no-native-source`;
    return nativeMediaSourceUnsupportedReason(sourceLayer.source, options);
  }

  if (sourceParam.type === 'file') {
    return nativeFileSourceParamUnsupportedReason(sourceParam);
  }

  if (sourceParam.type === 'camera') {
    /* Only the two instruments whose ingest is actually wired. The rest still
       have no camera path, and claiming otherwise would render them black
       instead of telling the user why. */
    if (shaderId === 'flythrough' || shaderId === 'pixel-particles') return null;
    return 'gpu-source:camera:native-ingest-pending';
  }

  if (sourceParam.type === 'spout') {
    return 'gpu-source:shared-texture:graph-input-pending';
  }

  return `gpu-source:${String(sourceParam.type || 'unknown')}:native-ingest-pending`;
}

export function nativeUnsupportedSourceReason(
  layer: Layer,
  hasNativeGraphRoute = false,
  options: NativeUnsupportedSourceOptions = {},
): string | null {
  if (!NATIVE_READY_LAYER_TYPES.has(String(layer.type))) {
    return `layer-type:${String(layer.type || 'unknown')}:not-native`;
  }
  const geometryReason = nativeUnsupportedGeometryReason(layer);
  if (geometryReason) return geometryReason;

  if (hasShaderContent(layer.type) && layer.gpuLayerContent) {
    if (hasNativeGraphRoute) return null;
    const shaderId = String(layer.gpuLayerContent.shaderId || 'gpu').trim().toLowerCase();
    if (!isNativeReadyGpuShaderId(shaderId)) return `gpu-shader:${shaderId || 'unknown'}:not-native`;
    const sourceReason = nativeGpuSourceParamUnsupportedReason(layer, options);
    if (sourceReason) return sourceReason;
    if (options.routeDisabledByFailures) {
      return `gpu-shader:${shaderId || 'unknown'}:route-failed`;
    }
    return `gpu-shader:${shaderId || 'unknown'}:route-unavailable`;
  }

  // A native graph route replaces the source ingest path. Integrated plugins
  // are represented as effect media in the project model, but their pixels are
  // produced directly by the core graph rather than decoded from source.src.
  if (hasNativeGraphRoute) return null;

  const pluginReason = nativePluginUnavailableReason(layer.source?.effectSource);
  if (pluginReason) return pluginReason;

  if (layer.source) {
    return nativeMediaSourceUnsupportedReason(layer.source, options);
  }

  if (layer.type === 'mask') {
    // Hierarchy mask layers carry no source by design — the core clips
    // the composite below them from mask_info/mask_points alone.
    return null;
  }
  if (!layer.source && generatedLayerPreview(layer)) {
    return `generated-layer:${layer.type}:not-native-source`;
  }

  return null;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(1, s / 100));
  const ll = Math.max(0, Math.min(1, l / 100));
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) {
    r = c; g = x; b = 0;
  } else if (hh < 120) {
    r = x; g = c; b = 0;
  } else if (hh < 180) {
    r = 0; g = c; b = x;
  } else if (hh < 240) {
    r = 0; g = x; b = c;
  } else if (hh < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }
  return [r + m, g + m, b + m];
}

export function layerRgba(layer: Layer): [number, number, number, number] | null {
  if (!layer.colorContent || (layer.type !== 'color' && layer.type !== 'media')) return null;
  const c = layer.colorContent;
  const [r, g, b] = hslToRgb(c.hue, c.saturation, c.lightness);
  // A media layer's colour is its fill while it has no content (Map Sim
  // auto-map faces): the core draws it instead of the alignment card, and
  // content replaces it. Its alpha must not fade the content later.
  if (layer.type === 'media') return [r, g, b, 1];
  const a = Math.max(0, Math.min(1, c.alpha));
  return [r, g, b, a];
}

export function colorSignature(layer: Layer): string {
  const rgba = layerRgba(layer);
  if (!rgba) return 'none';
  return `${sigNum(rgba[0])}:${sigNum(rgba[1])}:${sigNum(rgba[2])}:${sigNum(rgba[3])}`;
}

export function geometrySignature(layer: Layer): string {
  const c = layer.corners;
  if (!c) return 'none';
  const corners = [
    c.topLeft.x, c.topLeft.y,
    c.topRight.x, c.topRight.y,
    c.bottomRight.x, c.bottomRight.y,
    c.bottomLeft.x, c.bottomLeft.y,
  ].map(sigNum).join(':');
  const grid = layerRenderMeshGrid(layer);
  if (!grid) return `corners:${corners}`;
  const points = grid.points
    .flatMap((row) => row.flatMap((point) => [point.x, point.y]))
    .map(sigNum)
    .join(':');
  // Bezier tangents change the surface without moving a point.
  const tangents = meshGridHasTangents(grid)
    ? ':' + grid.points.flatMap((row, r) => row.flatMap((_, c) => {
      const t = resolveMeshTangents(grid, r, c);
      return [t.right.x, t.right.y, t.down.x, t.down.y, t.left.x, t.left.y, t.up.x, t.up.y];
    })).map(sigNum).join(':')
    : '';
  // A mesh fitted to a shape shows another part of the layer at rest.
  const rest = meshHasRest(grid)
    ? ':rest:' + grid.rest!.flatMap((row) => row.flatMap((point) => [point.x, point.y])).map(sigNum).join(':')
    : '';
  return `mesh:${corners}:${grid.rows}x${grid.cols}:${points}${tangents}${rest}`;
}

export function nativeParamsSignature(layer: Layer): string {
  const params = nativeGpuParams(layer);
  return params ? params.map((value) => value.toFixed(4)).join(':') : 'none';
}

function toSourceType(layer: Layer): string {
  return nativeLayerSource(layer).sourceType;
}

export function nativeLiveSourceIdentity(src: NonNullable<Layer['source']>): string {
  const kind = nativeLiveSourceType(src);
  if (kind === 'depth') {
    const { device, view } = depthSourceTarget(src);
    return `${device}/${view}`;
  }
  if (kind === 'webcam' || kind === 'capture') {
    // The addon session id is carried in the URI (`live://webcam/<session>`).
    // Prefer it over `src.id`: a VJ clip's `id` is the CLIP uuid, not the
    // capture session, so reading src.id there polls a session that does not
    // exist and the layer renders empty.
    const uri = String(src.src ?? '').trim();
    const match = /^live:\/\/(?:webcam|capture)\/(.+)$/i.exec(uri);
    const fromUri = match ? decodeURIComponent(match[1]).trim() : '';
    return String((src as any).liveSourceSessionId ?? fromUri ?? src.id ?? '').trim()
      || fromUri
      || String(src.id ?? '').trim();
  }
  if (kind === 'ndi') {
    const ndiSource = (src as any).ndiSource;
    if (typeof ndiSource === 'string') return ndiSource.trim();
    if (ndiSource && typeof ndiSource === 'object') {
      return String(ndiSource.sourceName ?? ndiSource.senderName ?? ndiSource.name ?? '').trim();
    }
    return '';
  }
  if (kind === 'syphon') return sharedTextureSenderName(src);
  return '';
}

export function nativeMediaSourceUnsupportedReason(
  layerSource: NonNullable<Layer['source']>,
  options: NativeUnsupportedSourceOptions = {},
): string | null {
  // A file blocked for safety plays as its placeholder, never as itself.
  const src = safetyList.safeSource(layerSource);
  // A paired phone's camera / depth feed: frames arrive by upload under the
  // feed's own source id (phoneFeedPump). A feed that is not connected shows
  // nothing, never another layer's picture.
  if (isPhoneFeedUri(src.src)) return null;
  const liveSourceType = nativeLiveSourceType(src);
  if (liveSourceType) {
    return nativeLiveSourceIdentity(src)
      ? null
      : `${liveSourceType}:native-source-identity-required`;
  }
  const sourceType = isSharedTextureUri(src.src) ? 'video' : String(src.type || 'none').trim().toLowerCase();
  if (src.type === 'spout' || isSharedTextureUri(src.src)) return null;
  if (sourceType === 'shader') {
    return typeof src.shaderCode === 'string' && src.shaderCode.trim().length > 0
      ? null
      : 'shader:source-required';
  }
  if (sourceType === 'threejs' || sourceType === 'p5js' || sourceType === 'javascript' || sourceType === 'plugin') {
    // A page that reduces to one fragment shader renders in the core; any
    // other page runs in an offscreen host and arrives as frames.
    return nativeShaderSourceFromJavascript(src.jsAnimation) || isNativeJsCanvasSource(src)
      ? null
      : `${sourceType}:native-scene-graph-required`;
  }
  if (sourceType === 'image' || sourceType === 'video') {
    const uri = nativeReadableMediaUri(src);
    if (!isNativeLocalMediaUri(uri)) return `${sourceType}:native-readable-uri-required`;
    const decodesAsVideo = sourceType === 'video' || (sourceType === 'image' && isAnimatedGifUri(uri));
    if (decodesAsVideo && !options.nativeVideoDecodePumpReady) {
      return 'video:native-decode-pump-required';
    }
    return null;
  }
  return `${sourceType || 'source'}:native-ingest-pending`;
}

export function nativeLayerSourceFromMediaSource(
  layerSource: NonNullable<Layer['source']>,
  previewElement: CanvasImageSource | null = null,
): NativeLayerSource {
  // A file blocked for safety plays as its placeholder, never as itself.
  const src = safetyList.safeSource(layerSource);
  const phoneFeed = phoneFeedKeyFromUri(src.src);
  if (phoneFeed) {
    // Every layer and deck cell showing this feed reads the one upload; the
    // URI names the feed, not a session, so a reconnect needs no rebind.
    return {
      id: phoneFeedCoreSourceId(phoneFeed),
      uri: phoneFeedCoreUri(phoneFeed),
      sourceType: 'image',
      source: src,
      shouldPrefetch: false,
      shouldPreview: false,
      previewElement: null,
      aspect: phoneFeedAspect(phoneFeed),
    };
  }
  const liveSourceType = nativeLiveSourceType(src);
  if (liveSourceType) {
    const identity = nativeLiveSourceIdentity(src);
    return {
      id: src.id,
      uri: `native-live://${liveSourceType}/${encodeURIComponent(identity)}`,
      sourceType: `live:${liveSourceType}`,
      source: src,
      shouldPrefetch: false,
      shouldPreview: true,
      previewElement: null,
    };
  }
  if (isNativeJsCanvasSource(src)) {
    // Frames come from the page's offscreen host under this source id. The
    // core samples them like a still image; nothing here decodes or captures.
    return {
      id: src.id,
      uri: nativeJsCanvasUri(src),
      sourceType: 'image',
      source: src,
      shouldPrefetch: false,
      shouldPreview: false,
      previewElement: null,
    };
  }
  const nativeJavascript = nativeShaderSourceFromJavascript(src.jsAnimation);
  const javascriptSource = nativeJavascript
    ? {
        ...src,
        type: 'shader' as const,
        src: `native-js://${src.id}/${hashString(nativeJavascript.shaderCode)}`,
        shaderCode: nativeJavascript.shaderCode,
        shaderValues: nativeJavascript.shaderValues,
      }
    : src;
  const uri = nativeReadableMediaUri(javascriptSource);
  const normalizedSrc = uri !== javascriptSource.src ? { ...javascriptSource, src: uri } : javascriptSource;
  const rawType = javascriptSource.type || 'none';
  const sourceType = isSharedTextureUri(uri)
    ? 'video'
    : rawType === 'image' && isAnimatedGifUri(uri)
      ? 'video'
      : rawType;
  const shouldPrefetch = sourceType === 'image' || sourceType === 'video';
  const shouldPreview = shouldPrefetch || !!previewElement;
  return {
    id: src.id,
    uri,
    sourceType,
    source: normalizedSrc,
    shouldPrefetch,
    shouldPreview,
    previewElement,
  };
}

/**
 * Input source for a webcam.
 *
 * Returns null while the addon session is still opening, which leaves the
 * instrument blank for the moment it takes.
 */
export function cameraNativeLayerSource(deviceId: string): NativeLayerSource | null {
  const source = cameraLayerSource(deviceId);
  if (!source) return null;
  return nativeLayerSourceFromMediaSource(source);
}

export function mediaItemToNativeLayerSource(item: MediaItem): NativeLayerSource {
  const previewElement =
    item.videoElement ??
    ((item.texture?.image ?? null) as CanvasImageSource | null);
  const source = {
    id: item.id,
    src: item.src,
    name: item.name,
    type: item.type,
    videoElement: item.videoElement,
    durationSeconds: item.durationSeconds,
    videoWidth: item.videoWidth, videoHeight: item.videoHeight,
    texture: item.texture,
    _assetRef: item._assetRef,
  } as NonNullable<Layer['source']>;
  return nativeLayerSourceFromMediaSource(source, previewElement);
}

export function fileSourceParamToNativeLayerSource(layer: Layer, src: Record<string, any>): NativeLayerSource | null {
  const url = nativeReadableFileParamUri(src);
  if (!url) return null;
  const mime = String(src.mime ?? '');
  const filename = String(src.name ?? url);
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(filename);
  const isPointCloud = /\.(ply|splat)(\?|$)/i.test(filename);
  const sourceType = isPointCloud ? 'point-cloud' : (isVideo ? 'video' : 'image');
  const source = {
    id: `gpu-file:${layer.id}:${hashString(String(src.assetRef?.id ?? src.assetRef?.path ?? url))}`,
    src: url,
    name: filename || 'GPU media source',
    type: sourceType,
  } as NonNullable<Layer['source']>;
  if (isPointCloud) {
    return {
      id: source.id,
      uri: source.src,
      sourceType,
      source,
      shouldPrefetch: false,
      shouldPreview: false,
    };
  }
  return nativeLayerSourceFromMediaSource(source);
}

export function nativeLayerSource(layer: Layer): NativeLayerSource {
  const src = layer.source;
  if (src) {
    return nativeLayerSourceFromMediaSource(src);
  }

  if (hasShaderContent(layer.type) && layer.gpuLayerContent) {
    const shaderId = layer.gpuLayerContent.shaderId || 'gpu';
    // Supported GPU layers are routed through nativeGraphOutputSource before
    // this point. Unsupported GPU shaders intentionally stay blank in native
    // output instead of smuggling in the WebGPU preview canvas.
    return {
      id: `gpu:${layer.id}:${shaderId}`,
      uri: '',
      sourceType: 'none',
      source: null,
      shouldPrefetch: false,
      shouldPreview: false,
      previewElement: null,
    };
  }

  const generated = generatedLayerPreview(layer);
  if (generated) {
    return {
      id: `generated:${layer.id}:${generated.key}`,
      uri: `generated://${layer.type}/${layer.id}/${generated.key.replace(/^_/, '')}`,
      sourceType: generated.sourceType,
      source: null,
      shouldPrefetch: false,
      shouldPreview: true,
      previewElement: generated.element,
    };
  }

  return {
    id: `none:${layer.id}`,
    uri: '',
    sourceType: 'none',
    source: null,
    shouldPrefetch: false,
    shouldPreview: false,
  };
}

export function nativeLayerNeedsContinuousSync(layer: Layer): boolean {
  if (!layer.visible) return false;
  if (nativeUnsupportedEffectTypes(layer).length > 0) return false;
  // The decoder advances local videos inside the core, but effect-pass
  // graphs are still queued by this sync heartbeat. Keep every supported
  // effect chain ticking so it consumes newly decoded source textures rather
  // than preserving a black first pass submitted before pre-roll completed.
  if (nativeEffectPassesForLayer(layer)?.length) return true;
  if (hasShaderContent(layer.type) && layer.gpuLayerContent) {
    const shaderId = String(layer.gpuLayerContent.shaderId || '').trim().toLowerCase();
    if (isNativeReadyGpuShaderId(shaderId)) return true;
  }
  if (layer.source?.type === 'shader' && layer.source?.shaderCode) return true;
  if (hasShaderContent(layer.type) && !!layer.gpuLayerContent) {
    return true;
  }

  const src = layer.source;
  if (src && nativeLiveSourceType(src)) return true;
  if (src && isPhoneFeedUri(src.src)) return true;
  if (src?.jsAnimation && (nativeShaderSourceFromJavascript(src.jsAnimation) || isNativeJsCanvasSource(src))) return true;
  if (src?.type === 'video' && isNativeLocalMediaUri(nativeReadableMediaUri(src))) return true;
  if (
    src?.type === 'spout' ||
    isSharedTextureUri(src?.src) ||
    !!src?.videoElement ||
    !!src?.threejsCanvas ||
    !!src?.synthVisionCanvas
  ) {
    return true;
  }

  if (generatedLayerPreview(layer)) return true;
  return GENERATED_LAYER_TYPES.has(String(layer.type));
}

export function sharedTextureSenderName(src: NonNullable<Layer['source']>): string {
  if (nativeLiveSourceType(src) !== 'syphon') return '';
  const spoutSource = (src as any).spoutSource;
  if (typeof spoutSource === 'string') return spoutSource.trim();
  if (spoutSource && typeof spoutSource === 'object') {
    return String(spoutSource.senderName ?? spoutSource.name ?? '').trim();
  }
  if (src.type === 'spout') {
    const raw = String(src.src ?? '').trim();
    if (raw && !raw.toLowerCase().startsWith('live://')) return raw;
  }
  return '';
}

/*
 * A layer's own render scale, or null to inherit the global quality tier.
 * Sent explicitly as null rather than omitted so clearing the override on a
 * layer actually reaches the core -- an absent key means "leave as is" there.
 */
export function nativeLayerRenderQuality(layer: Pick<Layer, 'renderQuality'>): number | null {
  const raw = Number((layer as any).renderQuality);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(1, Math.max(0.2, raw));
}
