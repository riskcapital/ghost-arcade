/**
 * Native composite mirror — a live canvas copy of the core's composited
 * output for CPU consumers that cannot read GPU frames directly.
 *
 * Under the native driver the browser canvas is a cleared underlay, so
 * anything that used to sample it — the projection simulator's projected
 * texture, WLED content-aware sampling, the VJ panel's output preview —
 * saw black (or, for native `live://` webcam/capture sources, nothing at
 * all, since those never had a browser videoElement to begin with).
 *
 * This module pumps `native_renderer_get_frame_snapshot` with the core's
 * `max_dim` downscale (GPU blit before readback — ~590KB per frame at 512px
 * instead of ~8MB at 1080p) into one shared canvas. Consumers ref-count it:
 * the pump only runs while someone is holding a handle, so an idle app pays
 * nothing.
 *
 * The mirror carries the TRUE native composite — including live capture
 * sources, GPU graphs and effect chains — because it reads the same
 * snapshot texture the screenshot path uses.
 */
import { invoke } from '$lib/bridge';
import { epochNow } from '$lib/utils/epochClock';

export interface CompositeMirrorHandle {
  canvas: HTMLCanvasElement;
  release(): void;
  /** Change this consumer's rate or size. `highRate` lets a large mirror run
   *  past 30 fps (Stage Sim rehearsing a playing show). */
  update(options: { fps?: number; maxDim?: number; highRate?: boolean }): void;
}

/** When the frame on the mirror canvas was asked for and arrived (epoch ms),
 *  so a consumer can tell how old the picture it draws is. */
export interface CompositeMirrorFrameInfo {
  seq: number;
  requestedAt: number;
  receivedAt: number;
}

/** Same clock as the Stage Sim's rehearsal messages (see utils/epochClock). */
const epochMs = epochNow;

const DEFAULT_MAX_DIM = 512;
const DEFAULT_FPS = 15;

let mirrorCanvas: HTMLCanvasElement | null = null;
let mirrorCtx: CanvasRenderingContext2D | null = null;
let consumers = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let pumpMaxDim = DEFAULT_MAX_DIM;
let pumpFps = 0;
// Each consumer's requested rate; the pump runs at the fastest one.
const fpsRequests = new Map<object, number>();
// Each live consumer's size (from acquire, replaced by its own `update()`);
// the pump reads at the largest. Recomputed on every acquire, update and
// release, so a large consumer letting go drops the pump back to the small
// raw frames the LED senders read without a GPU readback.
const dimRequests = new Map<object, number>();
// Consumers allowed past the 30 fps cap of large frames.
const highRateRequests = new Set<object>();
let frameInfo: CompositeMirrorFrameInfo | null = null;

/** The shared mirror canvas, or null before anyone asked for it. */
export function compositeMirrorCanvas(): HTMLCanvasElement | null {
  return mirrorCanvas;
}

/**
 * The picture currently on the mirror canvas as RGBA pixels (top row first),
 * or null when the last frame came as JPEG. A CPU consumer (LED sampling)
 * reads these instead of reading the canvas back from the GPU, which is a
 * synchronous round trip that stalls the page whenever the GPU is busy. Read
 * it in an `onFrame` callback: the next raw frame overwrites it.
 */
export function compositeMirrorPixels(): ImageData | null {
  return rawFrame;
}

/** Timing of the picture currently on the mirror canvas, or null before the first. */
export function compositeMirrorFrameInfo(): CompositeMirrorFrameInfo | null {
  return frameInfo;
}
let inFlight = false;
let failureStreak = 0;
let scratch: ImageData | null = null;
/** The picture on the mirror canvas as decoded pixels, when the last frame
 *  drawn came as raw pixels (null after a JPEG frame). */
let rawFrame: ImageData | null = null;
const frameListeners = new Set<() => void>();

/** The pixel payload of a core frame snapshot. */
export interface SnapshotPixels {
  /** Raw pixels, when the request asked for `reply_bytes` and the core sent them so. */
  rgba_bytes?: Uint8Array;
  rgba_b64?: string;
  width?: number;
  height?: number;
  format?: string;
  bytes_per_row?: number;
  padded_bytes_per_row?: number;
}

/**
 * Draw a core snapshot into `canvas`, resizing it to the snapshot. `scratch`
 * is the ImageData from the previous call (or null); the one used is
 * returned so a pump allocates only when the size changes. Returns null when
 * the snapshot carries no pixels.
 */
export function drawSnapshotToCanvas(
  snap: SnapshotPixels | null | undefined,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  scratch: ImageData | null,
): ImageData | null {
  if ((!snap?.rgba_bytes && !snap?.rgba_b64) || !snap.width || !snap.height) return null;
  // Raw bytes when the core sent them (`reply_bytes`), else base64 from an
  // older core or JSON transport. A 1024px mirror frame is ~4MB of base64,
  // and the obvious atob-then-charCodeAt-per-byte decode showed up in a live
  // profile at 13% of renderer samples with another 6% in atob itself.
  // Uint8Array.fromBase64 does it in native code; the loop stays as the
  // fallback for runtimes without it.
  const bytes = snap.rgba_bytes ?? base64Bytes(snap.rgba_b64 as string);
  const w = snap.width;
  const h = snap.height;
  // The core sends rows already stripped of GPU padding, so the padded
  // stride only describes the copy it made, not these bytes.
  const stride = snap.bytes_per_row || w * 4;
  if (bytes.length < stride * (h - 1) + w * 4) return null;
  const bgra = /bgra/i.test(String(snap.format ?? ''));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const image = scratch && scratch.width === w && scratch.height === h ? scratch : new ImageData(w, h);
  const out = image.data;
  for (let y = 0; y < h; y++) {
    const src = y * stride;
    const dst = y * w * 4;
    for (let x = 0; x < w; x++) {
      const si = src + x * 4;
      const di = dst + x * 4;
      out[di] = bytes[bgra ? si + 2 : si];
      out[di + 1] = bytes[si + 1];
      out[di + 2] = bytes[bgra ? si : si + 2];
      out[di + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return image;
}

function base64Bytes(b64: string): Uint8Array {
  const fromBase64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (typeof fromBase64 === 'function') return fromBase64(b64);
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** JPEG frames decode off the main thread and draw in one call (unless a
 *  newer frame was drawn while this one decoded). */
async function decodeJpegIntoIfNewer(snap: { jpeg_b64?: string; jpeg_bytes?: Uint8Array }, requestSeq: number): Promise<boolean> {
  if (!mirrorCanvas || !mirrorCtx || (!snap.jpeg_bytes && !snap.jpeg_b64)) return false;
  const jpeg = snap.jpeg_bytes ?? base64Bytes(snap.jpeg_b64 as string);
  const bitmap = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
  if (requestSeq <= drawnRequestSeq || !mirrorCanvas || !mirrorCtx) {
    bitmap.close();
    return false;
  }
  try {
    if (mirrorCanvas.width !== bitmap.width) mirrorCanvas.width = bitmap.width;
    if (mirrorCanvas.height !== bitmap.height) mirrorCanvas.height = bitmap.height;
    mirrorCtx.drawImage(bitmap, 0, 0);
    rawFrame = null;
  } finally {
    bitmap.close();
  }
  return true;
}

function decodeSnapshotInto(snap: SnapshotPixels): boolean {
  if (!mirrorCanvas || !mirrorCtx) return false;
  const image = drawSnapshotToCanvas(snap, mirrorCanvas, mirrorCtx, scratch);
  if (!image) return false;
  scratch = image;
  rawFrame = image;
  return true;
}

/** Start of the last snapshot request (performance ms). */
let lastPumpStart = 0;
/** Request counter: a JPEG that finishes decoding after a newer frame was
 *  drawn is dropped, so frames never go backwards. */
let pumpRequestSeq = 0;
let drawnRequestSeq = 0;
/** The core frame the mirror last drew, and at what size (for `since_frame`). */
let lastFrameIndex: number | null = null;
let lastFrameDim = 0;

async function pumpOnce(maxDim: number): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  lastPumpStart = performance.now();
  const requestedAt = epochMs();
  const requestSeq = ++pumpRequestSeq;
  let snap: (Parameters<typeof decodeSnapshotInto>[0] & { jpeg_b64?: string; jpeg_bytes?: Uint8Array }) | null = null;
  try {
    // Large frames travel as JPEG: raw pixels at 30 fps were ~150 MB/s of
    // base64 through the broker and slowed every window. Small ones (LED
    // and pixel-map sampling) stay raw, since they need exact colours.
    const useJpeg = maxDim > 512;
    snap = await invoke('native_renderer_get_frame_snapshot', {
      include_pixels: true,
      max_dim: maxDim,
      live_output: true,
      // Pixels as bytes, not base64, where the broker and core support it.
      reply_bytes: true,
      // The core answers "unchanged" (no readback) when it has not drawn since.
      ...(lastFrameIndex !== null && maxDim === lastFrameDim ? { since_frame: lastFrameIndex } : {}),
      ...(useJpeg ? { encoding: 'jpeg', quality: 82 } : {}),
    }) as (Parameters<typeof decodeSnapshotInto>[0] & { jpeg_b64?: string; jpeg_bytes?: Uint8Array }) | null;
  } catch (err) {
    failureStreak += 1;
    // Transient during core restarts; only worth a log line early on.
    if (failureStreak <= 2) {
      console.warn('[CompositeMirror] snapshot unavailable:', err);
    }
  } finally {
    // The next request may start while this frame decodes.
    inFlight = false;
    // A large frame can take longer than one tick at a high rate; then the
    // next one starts as soon as this lands instead of waiting a whole tick.
    if (timer && highRateRequests.size > 0 && pumpFps > 30 && performance.now() - lastPumpStart >= 1000 / pumpFps) {
      setTimeout(() => { if (timer) void pumpOnce(pumpMaxDim); }, 0);
    }
  }
  if (!snap) return;
  const snapMeta = snap as { unchanged?: boolean; frame_seq?: number };
  if (snapMeta.unchanged) return;
  try {
    let decoded: boolean;
    if (snap.jpeg_bytes || snap.jpeg_b64) {
      decoded = await decodeJpegIntoIfNewer(snap, requestSeq);
    } else {
      decoded = requestSeq > drawnRequestSeq && decodeSnapshotInto(snap);
    }
    if (decoded) {
      drawnRequestSeq = requestSeq;
      lastFrameIndex = typeof snapMeta.frame_seq === 'number' ? snapMeta.frame_seq : null;
      lastFrameDim = maxDim;
      failureStreak = 0;
      // Lets a consumer that draws every animation frame skip re-uploading
      // a picture it already has (the pump runs slower than the display).
      if (mirrorCanvas) (mirrorCanvas as any).__gaFrameSeq = ((mirrorCanvas as any).__gaFrameSeq ?? 0) + 1;
      frameInfo = { seq: (mirrorCanvas as any)?.__gaFrameSeq ?? 0, requestedAt, receivedAt: epochMs() };
      for (const listener of frameListeners) {
        try { listener(); } catch (error) { console.warn('[CompositeMirror] consumer failed:', error); }
      }
    }
  } catch (err) {
    failureStreak += 1;
    if (failureStreak <= 2) console.warn('[CompositeMirror] frame decode failed:', err);
  }
}

/** Re-time the pump to the fastest consumer. Small snapshots (LED and
 *  pixel-map sampling) may run up to 60fps; large ones stay at 30. */
function rearmPump(): void {
  if (fpsRequests.size === 0) return;
  pumpMaxDim = dimRequests.size > 0 ? Math.max(...dimRequests.values()) : DEFAULT_MAX_DIM;
  const cap = pumpMaxDim > 512 && highRateRequests.size === 0 ? 30 : 60;
  const fps = Math.min(cap, Math.max(...fpsRequests.values()));
  if (timer && fps === pumpFps) return;
  if (timer) clearInterval(timer);
  pumpFps = fps;
  timer = setInterval(() => void pumpOnce(pumpMaxDim), Math.round(1000 / fps));
}

/** Hold a live mirror of the native composite. Call `release()` when done —
 *  the snapshot pump stops as soon as the last consumer lets go. */
export function acquireNativeCompositeMirror(
  options: { maxDim?: number; fps?: number; onFrame?: () => void } = {},
): CompositeMirrorHandle {
  const maxDim = Math.max(64, Math.min(2048, Math.round(options.maxDim ?? DEFAULT_MAX_DIM)));
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? DEFAULT_FPS)));
  if (!mirrorCanvas) {
    mirrorCanvas = document.createElement('canvas');
    mirrorCanvas.width = maxDim;
    mirrorCanvas.height = Math.round((maxDim * 9) / 16);
    mirrorCtx = mirrorCanvas.getContext('2d');
  }
  consumers += 1;
  if (options.onFrame) frameListeners.add(options.onFrame);
  const request = {};
  dimRequests.set(request, maxDim);
  if (!timer) {
    pumpMaxDim = maxDim;
    void pumpOnce(maxDim);
  }
  fpsRequests.set(request, fps);
  rearmPump();
  let released = false;
  return {
    canvas: mirrorCanvas,
    update(next) {
      if (released) return;
      if (next.fps !== undefined) fpsRequests.set(request, Math.max(1, Math.min(60, Math.round(next.fps))));
      if (next.maxDim !== undefined) dimRequests.set(request, Math.max(64, Math.min(2048, Math.round(next.maxDim))));
      if (next.highRate !== undefined) {
        if (next.highRate) highRateRequests.add(request);
        else highRateRequests.delete(request);
      }
      rearmPump();
    },
    release() {
      if (released) return;
      released = true;
      if (options.onFrame) frameListeners.delete(options.onFrame);
      fpsRequests.delete(request);
      dimRequests.delete(request);
      highRateRequests.delete(request);
      consumers = Math.max(0, consumers - 1);
      if (consumers === 0 && timer) {
        clearInterval(timer);
        timer = null;
        pumpFps = 0;
        rawFrame = null;
      } else {
        rearmPump();
      }
    },
  };
}
