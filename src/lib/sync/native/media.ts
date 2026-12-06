// Media sources for the render core: readable URIs, shared textures, live capture, decode state, library video prerolls.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import type { Layer, SplatContent } from '$lib/types';
import { LIVE_CAPTURE_NOTICE_INTERVAL_MS, type LiveCaptureKind } from '$lib/renderer/liveCaptureImportNotice';
import { resolveAssetRefForRuntime } from '$lib/storage/assetRegistry';
import { type SpoutSharedTextureInfo } from '$lib/renderer/spoutCanvasReceiver';
import { releaseNativeRendererLibraryPrerolls, type RendererCommand } from '$lib/api/native-renderer';
import { clampNumber } from './shared';

export type NativeLayerSource = {
  id: string;
  uri: string;
  sourceType: string;
  source: NonNullable<Layer['source']> | null;
  shouldPrefetch: boolean;
  shouldPreview: boolean;
  previewElement?: CanvasImageSource | null;
  aspect?: number;
};

type NativeLiveSourceType = 'webcam' | 'capture' | 'syphon' | 'ndi' | 'depth';

export type SharedTextureInfoCacheEntry = {
  info: SpoutSharedTextureInfo;
  updatedAt: number;
  /** Host-side receive count; see NativeRendererSync.sharedTextureRevision. */
  revision: number;
};

export type SharedTextureUploadState = {
  sourceId: string;
  signature: string;
  seq: number;
  previousSignature: string | undefined;
  previousSeq: number | undefined;
  submittedAt: number;
  /** Set for a camera or screen capture, so a rejection can be explained. */
  liveCapture?: { kind: LiveCaptureKind; adapterLuid: string | null };
  /** Camera / screen capture session (any platform), for MediaTray's status. */
  liveSessionId?: string;
  liveSessionKind?: LiveCaptureKind;
  /** What was sent, so a rejected source is backed off until it changes. */
  infoKey: string;
  handle: string;
  width: number;
  height: number;
};

/** A shared-texture source the core rejected: not re-sent until `until`
 *  (performance.now() ms) unless its texture changes. */
export type SharedTextureRejectBackoff = {
  until: number;
  delayMs: number;
  handle: string;
  width: number;
  height: number;
};

/** First retry of a rejected shared-texture source, doubling to the notice
 *  interval while it keeps failing. */
const SHARED_TEXTURE_REJECT_RETRY_MIN_MS = 1000;
/** While backed off, how often to check whether its texture changed. */
export const SHARED_TEXTURE_REJECT_POLL_MS = 1000;
/** A camera or screen capture the render core runs itself: how often the
 *  editor checks it is still the core's (restart, fallback to the addon). */
export const CORE_CAPTURE_POLL_MS = 500;
/** Backed-off sources remembered at once; the oldest is dropped first. */
export const SHARED_TEXTURE_REJECT_BACKOFF_MAX = 64;

/**
 * Backoff after a rejection: 1 s, doubling, capped at the notice interval.
 * A different texture (new handle or size) is a fresh start.
 */
export function nextSharedTextureRejectBackoff(
  previous: SharedTextureRejectBackoff | undefined,
  sent: { handle: string; width: number; height: number },
  nowMs: number,
  maxMs = LIVE_CAPTURE_NOTICE_INTERVAL_MS,
): SharedTextureRejectBackoff {
  const sameTexture = !!previous && previous.handle === sent.handle
    && previous.width === sent.width && previous.height === sent.height;
  const delayMs = sameTexture
    ? Math.min(previous!.delayMs * 2, maxMs)
    : Math.min(SHARED_TEXTURE_REJECT_RETRY_MIN_MS, maxMs);
  return { until: nowMs + delayMs, delayMs, handle: sent.handle, width: sent.width, height: sent.height };
}

export type NativeImageDecodeState = {
  sourceId: string;
  signature: string;
  seq: number;
  previousSignature: string | undefined;
  previousSeq: number | undefined;
  submittedAt: number;
};

export type NativeVideoDecodeState = {
  sourceId: string;
  signature: string;
  seq: number;
  previousSignature: string | undefined;
  previousSeq: number | undefined;
  submittedAt: number;
};

export type NativeVideoPlaybackSyncState = {
  signature: string;
  timeSeconds: number;
  clockTimeSeconds: number;
  playbackRate: number;
  paused: boolean;
  seekGeneration: number;
};

export const SOURCE_PREVIEW_SIZE = 256;
export const SOURCE_FRAME_SIZE_FALLBACK = 2048;
export const SOURCE_FRAME_SIZE_OVERLOAD = 1536;
export const SOURCE_FRAME_DYNAMIC_CAPTURE_MAX = 2048;
export const STATIC_PREVIEW_RETRY_MS = 1000;
export const VIDEO_PREVIEW_REFRESH_MS = 360;
export const LIVE_SHARED_TEXTURE_REFRESH_MS = 16;
// Live WebGL performance canvases (SynthVision, THREE.js) — 30fps capture:
// full rate costs a GPU readback + IPC upload per frame, and 30 stays smooth
// for projection while leaving headroom for the sim itself.
export const LIVE_CANVAS_REFRESH_MS = 33;
const NATIVE_VIDEO_PREFETCH_REFRESH_MS = 750;
const NATIVE_VIDEO_PREFETCH_OVERLOAD_REFRESH_MS = 1200;
const NATIVE_VIDEO_PREFETCH_WINDOW_FRAMES = 1;
export const NATIVE_VIDEO_PREFETCH_WINDOW_FPS = 30;
export const GPU_PREVIEW_REFRESH_MS = 700;
// Per-source caches (prefetch marks, frame-ready seqs, aspects, decode sizes)
// keep a source this long after the last layer stops using it, so a clip
// that comes straight back, or a group toggled off and on, keeps its warm
// state. Past that, a returning source starts fresh (preroll, decode).
export const SOURCE_CACHE_GRACE_MS = 30_000;
export const SOURCE_CACHE_PRUNE_INTERVAL_MS = 5_000;

export type PreviewFlushBudget = {
  staticRemaining: number;
  dynamicRemaining: number;
};

export function drawableDimensions(element: CanvasImageSource): { width: number; height: number } | null {
  if (typeof HTMLVideoElement !== 'undefined' && element instanceof HTMLVideoElement) {
    const width = element.videoWidth || element.clientWidth;
    const height = element.videoHeight || element.clientHeight;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (typeof HTMLImageElement !== 'undefined' && element instanceof HTMLImageElement) {
    const width = element.naturalWidth || element.width;
    const height = element.naturalHeight || element.height;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (typeof HTMLCanvasElement !== 'undefined' && element instanceof HTMLCanvasElement) {
    return element.width > 0 && element.height > 0
      ? { width: element.width, height: element.height }
      : null;
  }
  if (typeof ImageBitmap !== 'undefined' && element instanceof ImageBitmap) {
    return element.width > 0 && element.height > 0
      ? { width: element.width, height: element.height }
      : null;
  }
  if (typeof OffscreenCanvas !== 'undefined' && element instanceof OffscreenCanvas) {
    return element.width > 0 && element.height > 0
      ? { width: element.width, height: element.height }
      : null;
  }
  return null;
}

function asDrawableElement(value: unknown): CanvasImageSource | null {
  if (!value) return null;
  const candidate = value as CanvasImageSource;
  return drawableDimensions(candidate) ? candidate : null;
}

export function textureDrawableElement(texture: unknown): CanvasImageSource | null {
  const tex = texture as any;
  const candidates = [
    tex?.image,
    tex?.source?.data,
    tex?.canvas,
  ];
  for (const candidate of candidates) {
    const drawable = asDrawableElement(candidate);
    if (drawable) return drawable;
  }
  return null;
}

export interface NativeUnsupportedSourceOptions {
  nativeVideoDecodePumpReady?: boolean;
  /** True when this layer's graph route was permanently disabled by the
   *  3-failure kill switch — a different situation from the transient
   *  route-unavailable window during startup warm-up, and one the operator
   *  must be able to see. */
  routeDisabledByFailures?: boolean;
}

function gpuNativeSourceType(shaderId: string | undefined | null): string {
  const id = String(shaderId || 'gpu').trim().toLowerCase();
  return `gpu:${id || 'gpu'}`;
}

// Resolved per layer per frame; keyed on the source object and checked
// against the fields it reads, since runtime code attaches fields to sources.
type ReadableUriInputs = { src: string; ref: unknown; originalPath: unknown; projectPath: unknown; url: unknown; dataUrl: unknown };
const readableMediaUriMemo = new WeakMap<object, ReadableUriInputs & { uri: string }>();

export function nativeReadableMediaUri(src: NonNullable<Layer['source']>): string {
  const fallbackSrc = String(src.src ?? '');
  const ref = (src as any)._assetRef ?? (src as any).assetRef;
  const inputs: ReadableUriInputs = {
    src: fallbackSrc, ref,
    originalPath: ref?.originalPath, projectPath: ref?.projectPath, url: ref?.url, dataUrl: ref?.dataUrl,
  };
  const hit = readableMediaUriMemo.get(src);
  if (hit && hit.src === inputs.src && hit.ref === inputs.ref && hit.originalPath === inputs.originalPath
    && hit.projectPath === inputs.projectPath && hit.url === inputs.url && hit.dataUrl === inputs.dataUrl) {
    return hit.uri;
  }
  const uri = resolveAssetRefForRuntime(ref, undefined, fallbackSrc) ?? fallbackSrc;
  readableMediaUriMemo.set(src, { ...inputs, uri });
  return uri;
}

export function nativeReadableFileParamUri(src: Record<string, any>): string {
  const fallbackSrc = typeof src.url === 'string' ? src.url : '';
  const ref = src.assetRef ?? src._assetRef;
  return resolveAssetRefForRuntime(ref, undefined, fallbackSrc) ?? fallbackSrc;
}

export function isNativeLocalMediaUri(uri: string | undefined | null): boolean {
  const value = String(uri ?? '').trim();
  if (!value) return false;
  if (/^(blob:|data:|https?:)/i.test(value)) return false;
  if (/^(ghost-asset:\/\/|file:\/\/)/i.test(value)) return true;
  if (value.startsWith('/')) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return false;
}

export function nativeLiveSourceType(
  src: NonNullable<Layer['source']>,
): NativeLiveSourceType | null {
  const explicit = String((src as any).liveSourceType ?? '').trim().toLowerCase();
  if (explicit === 'webcam' || explicit === 'capture' || explicit === 'syphon' || explicit === 'ndi' || explicit === 'depth') {
    return explicit;
  }
  if (String(src.src ?? '').trim().toLowerCase().startsWith('live://depth/')) return 'depth';
  if ((src as any).ndiSource) return 'ndi';
  if ((src as any).spoutSource || src.type === 'spout' || isSharedTextureUri(src.src)) return 'syphon';
  const uri = String(src.src ?? '').trim().toLowerCase();
  if (uri.startsWith('live://webcam/')) return 'webcam';
  if (uri.startsWith('live://capture/')) return 'capture';
  return null;
}

/** Animated GIFs ride the native VIDEO pipeline: FFmpeg decodes them like
 *  any other looping clip, which gives full animation everywhere (preview,
 *  output, recording) instead of the static first frame the image path
 *  uploads. Unset playback state defaults to playing + looping, which is
 *  exactly GIF semantics; a single-frame GIF just loops its one frame. */
export function isAnimatedGifUri(uri: string | null | undefined): boolean {
  return typeof uri === 'string' && /\.gif(\?|#|$)/i.test(uri);
}

export function nativeFileSourceParamUnsupportedReason(src: Record<string, any>): string | null {
  const uri = nativeReadableFileParamUri(src);
  return isNativeLocalMediaUri(uri) ? null : 'file:native-readable-uri-required';
}

export function nativeLayerSourceAspectHint(source: NativeLayerSource): number | undefined {
  const previewDims = source.previewElement ? drawableDimensions(source.previewElement) : null;
  if (previewDims) return clampNumber(previewDims.width / previewDims.height, 0.001, 128);
  const src = source.source as any;
  const candidates: Array<CanvasImageSource | null | undefined> = [
    src?.videoElement,
    src?.synthVisionCanvas,
    src?.threejsCanvas,
    src?.texture?.image as CanvasImageSource | undefined,
  ];
  for (const candidate of candidates) {
    const dims = candidate ? drawableDimensions(candidate) : null;
    if (dims) return clampNumber(dims.width / dims.height, 0.001, 128);
  }
  const width = Number(src?.width ?? src?.videoWidth ?? src?.naturalWidth ?? 0);
  const height = Number(src?.height ?? src?.videoHeight ?? src?.naturalHeight ?? 0);
  if (width > 0 && height > 0) return clampNumber(width / height, 0.001, 128);
  return undefined;
}

/**
 * Opt-in measurement of what the frame sync sends to the render core.
 * Set `globalThis.__gaNativeIpcProbe = {}` (dev tools or a test) and read it
 * back: bytes are the JSON length of each command, grouped by command type.
 * Costs nothing while the probe is unset.
 */
export type NativeIpcProbe = {
  batches?: number;
  bytes?: number;
  types?: Record<string, { count: number; bytes: number }>;
  graphBuilds?: number;
  graphBuildMs?: number;
};
export function nativeIpcProbe(): NativeIpcProbe | null {
  const probe = (globalThis as { __gaNativeIpcProbe?: NativeIpcProbe }).__gaNativeIpcProbe;
  return probe && typeof probe === 'object' ? probe : null;
}
export function noteNativeIpcProbe(commands: RendererCommand[]) {
  const probe = nativeIpcProbe();
  if (!probe) return;
  probe.batches = (probe.batches ?? 0) + 1;
  probe.types ??= {};
  for (const command of commands) {
    const bytes = JSON.stringify(command).length;
    probe.bytes = (probe.bytes ?? 0) + bytes;
    const entry = (probe.types[command.type] ??= { count: 0, bytes: 0 });
    entry.count += 1;
    entry.bytes += bytes;
  }
}

export function nativeSourceIdentity(source: NativeLayerSource | null | undefined): string {
  if (!source) return 'none';
  const src = source.source;
  if (src) return `${source.sourceType}:${src.id}:${src.src}:${src.name}`;
  return `${source.sourceType}:${source.id}:${source.uri}`;
}

/** A cloud instrument's scan as an absolute local path, from the picked file
 *  (or an already plain path); null when there is none the core can read. */
const warnedCloudScans = new Set<string>();
export function warnCloudScanOnce(layerId: string, value: unknown): void {
  const key = `${layerId}|${JSON.stringify(value)}`;
  if (warnedCloudScans.has(key) || warnedCloudScans.size > 64) return;
  warnedCloudScans.add(key);
  console.warn('[NativeRendererSync] cloud scan has no readable path; the default scan draws instead', layerId, value);
}

export function cloudScanPath(value: unknown): string | null {
  let uri: string | null = null;
  if (typeof value === 'string') uri = value;
  else if (value && typeof value === 'object' && (value as any).type === 'file') {
    // A picked file's own absolute path first: in the app the runtime URL is
    // ghost-asset://, which the core cannot read.
    const original = (value as any).assetRef?.originalPath;
    uri = typeof original === 'string' && original ? original : nativeReadableFileParamUri(value as Record<string, any>);
  }
  if (!uri) return null;
  let path = uri.trim();
  if (/^ghost-asset:\/\/localhost\//i.test(path)) path = `file://${path.slice('ghost-asset://localhost'.length)}`;
  if (/^file:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      path = decodeURIComponent(url.pathname);
      // file:///C:/x -> C:/x
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    } catch {
      return null;
    }
  }
  if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) return path;
  return null;
}

export function isSharedTextureUri(uri: string | undefined | null): boolean {
  if (!uri) return false;
  const u = String(uri).trim().toLowerCase();
  return u.startsWith('sharedtex:') || u.startsWith('sharedtex://');
}

export function isNativeSharedTextureSource(
  src: NonNullable<Layer['source']>,
  sourceType: string,
): boolean {
  if (nativeLiveSourceType(src)) return true;
  return (
    src.type === 'spout' ||
    sourceType === 'spout' ||
    sourceType === 'syphon' ||
    isSharedTextureUri(src.src)
  );
}

/** Feed a layer source from a capture the render core runs itself. */
export function buildNativeLiveCaptureBindCommand(args: {
  sourceId: string;
  sessionId: string;
  seq: number;
}): RendererCommand {
  return {
    type: 'bind_live_capture_source',
    source_id: args.sourceId,
    session_id: args.sessionId,
    seq: args.seq,
  };
}

export function buildNativeSharedTextureSourceFrameCommand(args: {
  sourceId: string;
  width: number;
  height: number;
  info: SpoutSharedTextureInfo & { handle: string };
  senderName?: string;
  seq: number;
  /** Camera / screen capture: names the texture behind the handle (session
   *  and the addon's own handle), so the core opens it once per session. */
  cacheKey?: string;
}): RendererCommand {
  return {
    type: 'upload_source_gpu_shared_texture',
    source_id: args.sourceId,
    width: args.width,
    height: args.height,
    shared_handle: args.info.handle,
    platform: args.info.platform,
    format: args.info.format ?? undefined,
    handle_encoding: args.info.handleEncoding ?? 'base64',
    handle_byte_length: args.info.handleByteLength,
    frame: args.info.frame ?? undefined,
    sender_name: (args.info.senderName ?? args.senderName) || undefined,
    seq: args.seq,
    ...(args.cacheKey ? { shared_texture_cache_key: args.cacheKey } : {}),
  };
}

export function isDynamicSourceFrameSource(
  src: NonNullable<Layer['source']>,
  sourceType: string,
): boolean {
  return sourceType === 'video' || isNativeSharedTextureSource(src, sourceType);
}

export function isNativeStaticImageDecodeUri(uri: string | undefined | null): boolean {
  const value = String(uri ?? '').trim();
  if (!value) return false;
  const lower = value.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('blob:') ||
    lower.startsWith('data:')
  ) {
    return false;
  }
  return (
    lower.startsWith('ghost-asset://') ||
    lower.startsWith('file://') ||
    value.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(value)
  );
}

export type NativeLibraryVideoArmRequest = {
  id: string;
  src: string;
  /** Asset registry ref — REQUIRED to resolve a core-readable uri for
   *  imported media whose `src` is a browser blob: URL. */
  assetRef?: unknown;
  videoElement?: HTMLVideoElement | null;
  seekGeneration?: number;
  playbackRate?: number;
  playbackMode?: 'loop' | 'once' | 'bounce';
  durationSeconds?: number;
  videoWidth?: number;
  videoHeight?: number;
  trimStart?: number;
  trimEnd?: number;
};

/** Arms replayed when a core starts, newest last. Every hovered tray item
 *  used to stay here for the whole session and was re-prerolled on each
 *  core restart. */
export const pendingLibraryVideoArms = new Map<string, NativeLibraryVideoArmRequest>();
/** The core keeps at most 16 library sessions warm (NATIVE_LIBRARY_SESSION_CAP),
 *  so replaying older requests would only have them evicted again. */
export const PENDING_LIBRARY_ARM_LIMIT = 16;
export const armedLibraryVideoAt = new Map<string, number>();
export const armedLibraryVideoSignatures = new Map<string, string>();
export const LIBRARY_ARM_REFRESH_MS = 20_000;
export const NATIVE_LIBRARY_TRIGGER_SEEK_GENERATION = 1;

/** The request as kept for replay: plain fields only, so it does not hold
 *  the clip's video element alive. Metadata the element already has is
 *  copied, so a replayed arm gets the same decode size as the first one. */
export function pendingLibraryArmRequest(item: NativeLibraryVideoArmRequest): NativeLibraryVideoArmRequest {
  const { videoElement, ...rest } = item;
  const duration = Number(item.durationSeconds ?? videoElement?.duration);
  const width = Number(videoElement?.videoWidth) || Number(item.videoWidth ?? 0);
  const height = Number(videoElement?.videoHeight) || Number(item.videoHeight ?? 0);
  return {
    ...rest,
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    videoWidth: width > 0 ? width : undefined,
    videoHeight: height > 0 ? height : undefined,
  };
}

export function nativeLibraryArmGeneration(item: NativeLibraryVideoArmRequest): number {
  const generation = Number(item.seekGeneration ?? NATIVE_LIBRARY_TRIGGER_SEEK_GENERATION);
  return Number.isFinite(generation) ? Math.max(0, Math.floor(generation)) : 1;
}

export function nativeLibraryArmKey(item: NativeLibraryVideoArmRequest): string {
  return `${item.id}\u0000${nativeLibraryArmGeneration(item)}`;
}

export function nativeLibraryArmSignature(item: NativeLibraryVideoArmRequest): string {
  const trimStart = Math.max(0, Math.min(1, Number(item.trimStart ?? 0)));
  const trimEnd = Math.max(trimStart, Math.min(1, Number(item.trimEnd ?? 1)));
  const duration = Number(item.durationSeconds ?? item.videoElement?.duration);
  return JSON.stringify([
    item.src,
    Number(item.playbackRate ?? 1) || 1,
    item.playbackMode ?? 'loop',
    Number.isFinite(duration) && duration > 0 ? duration : null,
    item.videoWidth ?? null,
    item.videoHeight ?? null,
    trimStart,
    trimEnd,
    nativeLibraryArmGeneration(item),
  ]);
}

/** The arm requests a core start would replay (for tests). */
export function pendingNativeLibraryVideoArms(): NativeLibraryVideoArmRequest[] {
  return [...pendingLibraryVideoArms.values()];
}

/**
 * File > New and opening a project: forget the media tray's arm requests (a
 * core start would replay them) and have the core release its pre-rolled
 * library videos that no layer is using (up to 16, ~100 MB of decoded
 * frames). Hovering a tray item arms it again.
 */
export function releaseNativeLibraryPrerolls(): void {
  pendingLibraryVideoArms.clear();
  armedLibraryVideoAt.clear();
  armedLibraryVideoSignatures.clear();
  void releaseNativeRendererLibraryPrerolls().catch(() => { /* no core running */ });
}

// Read incrementally so a missing/incorrect Content-Length cannot bypass admission.
export async function readNativeAssetBounded(response: Response, cap: number): Promise<ArrayBuffer> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > cap) throw new Error('Native asset exceeds load budget');
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) { await reader.cancel(); throw new Error('Native asset exceeds load budget'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result.buffer;
}

/**
 * The scan a Splat layer in Forge mode hands the core: the picked file's own
 * absolute path (its asset's original path first, as for cloud scans), or
 * null when only a blob or a URL is known — that layer keeps the point graph.
 */
export function splatForgeLayerPath(content: Pick<SplatContent, 'filePath' | '_assetRef'>): string | null {
  const original = content._assetRef?.originalPath;
  return cloudScanPath(typeof original === 'string' && original ? original : content.filePath);
}
