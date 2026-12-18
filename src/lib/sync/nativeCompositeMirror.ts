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
 *
 * Two taps share the core's already-rendered output, each with its own
 * size, rate, canvas and in-flight slot, so one consumer never changes
 * another's cost or colour path:
 * - display: human previews (Stage Sim, VJ and output previews). Large
 *   frames travel as JPEG.
 * - exact: lighting senders (pixel map, WLED) that need exact colours. Always
 *   small raw pixels, whatever size the display previews ask for.
 * Each consumer is called back at its own rate, not the fastest consumer's.
 */
import { invoke } from '$lib/bridge';
import { epochNow } from '$lib/utils/epochClock';

export interface CompositeMirrorHandle {
  canvas: HTMLCanvasElement;
  release(): void;
  /** Change this consumer's rate or size. `highRate` lets a large mirror run
   *  past 30 fps (Stage Sim rehearsing a playing show). */
  update(options: { fps?: number; maxDim?: number; highRate?: boolean }): void;
  /** The picture on this handle's canvas as RGBA pixels, when its last frame
   *  came raw (always, for an exact tap). Read it in `onFrame`. */
  pixels(): ImageData | null;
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
/** Largest frame an exact (raw, exact-colour) consumer reads. */
const EXACT_MAX_DIM = 512;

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

type SnapReply = SnapshotPixels & { jpeg_b64?: string; jpeg_bytes?: Uint8Array; unchanged?: boolean; frame_seq?: number };

interface Consumer {
  fps: number;
  maxDim: number;
  highRate: boolean;
  onFrame?: () => void;
  /** When this consumer was last called back (performance ms). */
  lastDelivered: number;
}

/** One shared read of the core's output: its own canvas, pump and slot. */
class MirrorTap {
  canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private consumers = new Set<Consumer>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private pumpMaxDim = DEFAULT_MAX_DIM;
  private pumpFps = 0;
  private inFlight = false;
  private failureStreak = 0;
  private scratch: ImageData | null = null;
  rawFrame: ImageData | null = null;
  frameInfo: CompositeMirrorFrameInfo | null = null;
  private lastPumpStart = 0;
  private pumpRequestSeq = 0;
  private drawnRequestSeq = 0;
  private lastFrameIndex: number | null = null;
  private lastFrameDim = 0;

  constructor(readonly kind: 'display' | 'exact') {}

  private useJpeg(maxDim: number): boolean {
    // Large frames travel as JPEG: raw pixels at 30 fps were ~150 MB/s of
    // base64 through the broker and slowed every window. Exact consumers
    // (LED and pixel-map sampling) always get raw pixels.
    return this.kind === 'display' && maxDim > 512;
  }

  private async pumpOnce(maxDim: number): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    this.lastPumpStart = performance.now();
    const requestedAt = epochMs();
    const requestSeq = ++this.pumpRequestSeq;
    let snap: SnapReply | null = null;
    try {
      snap = await invoke('native_renderer_get_frame_snapshot', {
        include_pixels: true,
        max_dim: maxDim,
        live_output: true,
        // Its own in-flight slot in the core: the other tap never drops it.
        tap: this.kind,
        // Pixels as bytes, not base64, where the broker and core support it.
        reply_bytes: true,
        // The core answers "unchanged" (no readback) when it has not drawn since.
        ...(this.lastFrameIndex !== null && maxDim === this.lastFrameDim ? { since_frame: this.lastFrameIndex } : {}),
        ...(this.useJpeg(maxDim) ? { encoding: 'jpeg', quality: 82 } : {}),
      }) as SnapReply | null;
    } catch (err) {
      this.failureStreak += 1;
      // Transient during core restarts; only worth a log line early on.
      if (this.failureStreak <= 2) console.warn('[CompositeMirror] snapshot unavailable:', err);
    } finally {
      // The next request may start while this frame decodes.
      this.inFlight = false;
      // A large frame can take longer than one tick at a high rate; then the
      // next one starts as soon as this lands instead of waiting a whole tick.
      if (this.timer && this.hasHighRate() && this.pumpFps > 30 && performance.now() - this.lastPumpStart >= 1000 / this.pumpFps) {
        setTimeout(() => { if (this.timer) void this.pumpOnce(this.pumpMaxDim); }, 0);
      }
    }
    if (!snap || snap.unchanged) return;
    try {
      const decoded = snap.jpeg_bytes || snap.jpeg_b64
        ? await this.decodeJpegIfNewer(snap, requestSeq)
        : requestSeq > this.drawnRequestSeq && this.decodeRaw(snap);
      if (!decoded) return;
      this.drawnRequestSeq = requestSeq;
      this.lastFrameIndex = typeof snap.frame_seq === 'number' ? snap.frame_seq : null;
      this.lastFrameDim = maxDim;
      this.failureStreak = 0;
      // Lets a consumer that draws every animation frame skip re-uploading
      // a picture it already has (the pump runs slower than the display).
      const canvas = this.canvas as (HTMLCanvasElement & { __gaFrameSeq?: number }) | null;
      if (canvas) canvas.__gaFrameSeq = (canvas.__gaFrameSeq ?? 0) + 1;
      this.frameInfo = { seq: canvas?.__gaFrameSeq ?? 0, requestedAt, receivedAt: epochMs() };
      this.deliver();
    } catch (err) {
      this.failureStreak += 1;
      if (this.failureStreak <= 2) console.warn('[CompositeMirror] frame decode failed:', err);
    }
  }

  /** Call each consumer back at its own rate: a slow consumer (an 8 fps
   *  remote preview) is not driven at a fast one's rate. */
  private deliver(): void {
    const now = performance.now();
    for (const consumer of this.consumers) {
      if (!consumer.onFrame) continue;
      // A little slack so a consumer at the pump's own rate never skips.
      if (now - consumer.lastDelivered < (1000 / consumer.fps) * 0.85) continue;
      consumer.lastDelivered = now;
      try { consumer.onFrame(); } catch (error) { console.warn('[CompositeMirror] consumer failed:', error); }
    }
  }

  /** JPEG frames decode off the main thread and draw in one call (unless a
   *  newer frame was drawn while this one decoded). */
  private async decodeJpegIfNewer(snap: SnapReply, requestSeq: number): Promise<boolean> {
    if (!this.canvas || !this.ctx || (!snap.jpeg_bytes && !snap.jpeg_b64)) return false;
    const jpeg = snap.jpeg_bytes ?? base64Bytes(snap.jpeg_b64 as string);
    const bitmap = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
    if (requestSeq <= this.drawnRequestSeq || !this.canvas || !this.ctx) {
      bitmap.close();
      return false;
    }
    try {
      if (this.canvas.width !== bitmap.width) this.canvas.width = bitmap.width;
      if (this.canvas.height !== bitmap.height) this.canvas.height = bitmap.height;
      this.ctx.drawImage(bitmap, 0, 0);
      this.rawFrame = null;
    } finally {
      bitmap.close();
    }
    return true;
  }

  private decodeRaw(snap: SnapshotPixels): boolean {
    if (!this.canvas || !this.ctx) return false;
    const image = drawSnapshotToCanvas(snap, this.canvas, this.ctx, this.scratch);
    if (!image) return false;
    this.scratch = image;
    this.rawFrame = image;
    return true;
  }

  private hasHighRate(): boolean {
    for (const c of this.consumers) if (c.highRate) return true;
    return false;
  }

  /** Re-time the pump to the fastest consumer and size it to the largest.
   *  Small snapshots may run up to 60 fps; large ones stay at 30. */
  private rearm(): void {
    if (this.consumers.size === 0) return;
    const consumers = [...this.consumers];
    this.pumpMaxDim = Math.max(...consumers.map((c) => c.maxDim));
    const cap = this.pumpMaxDim > 512 && !this.hasHighRate() ? 30 : 60;
    const fps = Math.min(cap, Math.max(...consumers.map((c) => c.fps)));
    if (this.timer && fps === this.pumpFps) return;
    if (this.timer) clearInterval(this.timer);
    this.pumpFps = fps;
    this.timer = setInterval(() => void this.pumpOnce(this.pumpMaxDim), Math.round(1000 / fps));
  }

  acquire(options: { maxDim?: number; fps?: number; onFrame?: () => void }): CompositeMirrorHandle {
    const clampDim = (v: number) => Math.max(64, Math.min(this.kind === 'exact' ? EXACT_MAX_DIM : 2048, Math.round(v)));
    const maxDim = clampDim(options.maxDim ?? DEFAULT_MAX_DIM);
    const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? DEFAULT_FPS)));
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = maxDim;
      this.canvas.height = Math.round((maxDim * 9) / 16);
      this.ctx = this.canvas.getContext('2d');
    }
    const consumer: Consumer = { fps, maxDim, highRate: false, onFrame: options.onFrame, lastDelivered: -Infinity };
    this.consumers.add(consumer);
    if (!this.timer) {
      this.pumpMaxDim = maxDim;
      void this.pumpOnce(maxDim);
    }
    this.rearm();
    let released = false;
    const canvas = this.canvas;
    return {
      canvas,
      pixels: () => (released ? null : this.rawFrame),
      update: (next) => {
        if (released) return;
        if (next.fps !== undefined) consumer.fps = Math.max(1, Math.min(60, Math.round(next.fps)));
        if (next.maxDim !== undefined) consumer.maxDim = clampDim(next.maxDim);
        if (next.highRate !== undefined) consumer.highRate = next.highRate;
        this.rearm();
      },
      release: () => {
        if (released) return;
        released = true;
        this.consumers.delete(consumer);
        if (this.consumers.size === 0 && this.timer) {
          clearInterval(this.timer);
          this.timer = null;
          this.pumpFps = 0;
          this.rawFrame = null;
        } else {
          this.rearm();
        }
      },
    };
  }
}

const displayTap = new MirrorTap('display');
const exactTap = new MirrorTap('exact');

/** The shared display mirror canvas, or null before anyone asked for it. */
export function compositeMirrorCanvas(): HTMLCanvasElement | null {
  return displayTap.canvas;
}

/**
 * The picture currently on the display mirror canvas as RGBA pixels (top
 * row first), or null when the last frame came as JPEG. Exact-colour
 * consumers hold an exact tap and read its handle's `pixels()` instead.
 */
export function compositeMirrorPixels(): ImageData | null {
  return displayTap.rawFrame;
}

/** The raw pixels of whichever tap draws `canvas` (null after a JPEG frame,
 *  or for a canvas that is not a mirror). */
export function compositeMirrorPixelsFor(canvas: HTMLCanvasElement | null | undefined): ImageData | null {
  if (!canvas) return null;
  if (canvas === exactTap.canvas) return exactTap.rawFrame;
  if (canvas === displayTap.canvas) return displayTap.rawFrame;
  return null;
}

/** Timing of the picture currently on the display mirror canvas, or null before the first. */
export function compositeMirrorFrameInfo(): CompositeMirrorFrameInfo | null {
  return displayTap.frameInfo;
}

/** Hold a live mirror of the native composite. Call `release()` when done —
 *  the snapshot pump stops as soon as the last consumer of its tap lets go.
 *  `exact`: a lighting sender that needs exact colours (small raw frames on
 *  their own tap, never JPEG). */
export function acquireNativeCompositeMirror(
  options: { maxDim?: number; fps?: number; onFrame?: () => void; exact?: boolean } = {},
): CompositeMirrorHandle {
  return (options.exact ? exactTap : displayTap).acquire(options);
}
