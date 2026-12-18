/**
 * Media on LED rows: a shader, video or image played across a fixture's LEDs
 * as a picture, so a grid of LEDs works like a small screen.
 *
 * While a media block plays, a hidden layer renders its content in the core
 * (`ledMediaLayers`, appended to the scene by the native sync at a near-zero
 * opacity so it never shows on a projector or Screen). A reader pulls that
 * layer's picture back at LED size (`frame_snapshot` with the layer id, one
 * request in flight per block), and the LED sender lays the picture across
 * the fixture's own LED positions (`sampleLedMedia`), stretched, filling or
 * fitting inside the box round them.
 */
import { writable, get } from 'svelte/store';
import type { Layer, MediaSource } from '../../types';
import { createLayer } from '../../types';
import { staticClipSource } from '../../show/tracks/showClipSources';
import { ledClipGain, type LedMediaFit, type TimelineLedClip } from './ledClips';

export const LED_MEDIA_LAYER_PREFIX = 'ledmedia::';
/** Low enough that the layer adds nothing a projector can show; not zero, so the core keeps drawing it. */
const HIDDEN_OPACITY = 0.002;
/** The picture read back for LEDs, longest side, px (the core's minimum is 64). */
const READ_SIZE = 96;
/** How often each block's picture is read, ms (the LED senders run at 20 fps). */
const READ_EVERY_MS = 45;
/** Blocks start rendering this long before they begin, so the first frames are there. */
const PREROLL_SECONDS = 0.6;

export function ledMediaLayerId(clipId: string): string {
  return `${LED_MEDIA_LAYER_PREFIX}${clipId}`;
}

export function isLedMediaLayerId(id: string): boolean {
  return id.startsWith(LED_MEDIA_LAYER_PREFIX);
}

/** A block's picture, RGBA, top row first. */
export interface LedMediaFrame { width: number; height: number; rgba: Uint8Array }

/** The hidden layers the scene carries for media blocks playing now. */
export const ledMediaLayers = writable<Layer[]>([]);
const frames = new Map<string, LedMediaFrame>();
const inFlight = new Set<string>();
const lastRead = new Map<string, number>();
/** Each playing block's media revision. A read answers only the revision
 *  it was asked for: a removed block, or one whose media was replaced under
 *  the same id, never gets the old picture back from a late reply. */
const revisions = new Map<string, string>();
let layerKey = '';

const mediaRevision = (c: TimelineLedClip) => `${c.media?.src}:${c.media?.kind}:${JSON.stringify(c.media?.shaderValues ?? null)}`;

/** Media blocks that play (or are about to) at show time `t`. */
export function activeLedMediaClips(clips: readonly TimelineLedClip[], t: number): TimelineLedClip[] {
  return clips.filter((c) => c.kind === 'media' && c.media && t >= c.startTime - PREROLL_SECONDS && t < c.startTime + c.duration);
}

function mediaSource(clip: TimelineLedClip): MediaSource | null {
  const media = clip.media!;
  const sourceId = `${LED_MEDIA_LAYER_PREFIX}src::${clip.id}`;
  if (media.kind === 'video') {
    return { id: sourceId, type: 'video', src: media.src, name: media.name, loop: true, _assetRef: media._assetRef } as unknown as MediaSource;
  }
  return staticClipSource(media, sourceId);
}

/** The hidden render layer for one media block. */
export function ledMediaLayer(clip: TimelineLedClip): Layer | null {
  const source = mediaSource(clip);
  if (!source) return null;
  const layer = createLayer(ledMediaLayerId(clip.id), `LED: ${clip.media?.name ?? 'media'}`, 'media');
  return { ...layer, source, opacity: HIDDEN_OPACITY, blendMode: 'normal', locked: true };
}

/**
 * Keep the hidden layers in step with the blocks playing at `t`. Returns true
 * when the set changed (the scene must be sent again).
 */
export function updateLedMediaLayers(clips: readonly TimelineLedClip[], t: number): boolean {
  const active = activeLedMediaClips(clips, t);
  const key = active.map((c) => `${c.id}:${mediaRevision(c)}`).join('|');
  if (key === layerKey) return false;
  layerKey = key;
  const layers = active.map(ledMediaLayer).filter((l): l is Layer => !!l);
  ledMediaLayers.set(layers);
  const next = new Map(active.map((c) => [c.id, mediaRevision(c)]));
  // Gone or replaced: drop the picture, the read time and the revision, so
  // nothing about the old media outlives it.
  for (const id of new Set([...frames.keys(), ...lastRead.keys(), ...revisions.keys()])) {
    if (next.get(id) === revisions.get(id) && next.has(id)) continue;
    frames.delete(id);
    lastRead.delete(id);
  }
  revisions.clear();
  for (const [id, rev] of next) revisions.set(id, rev);
  return true;
}

/** The scene with the hidden LED media layers at its end (any stale copies dropped). */
export function withLedMediaLayers(layers: Layer[]): Layer[] {
  const extra = get(ledMediaLayers);
  const own = layers.some((l) => isLedMediaLayerId(l.id)) ? layers.filter((l) => !isLedMediaLayerId(l.id)) : layers;
  return extra.length ? [...own, ...extra] : own;
}

type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pull the latest picture of every playing media block (call every LED tick). */
export function readLedMediaFrames(invoke: Invoke | null, nowMs: number): void {
  if (!invoke) return;
  for (const layer of get(ledMediaLayers)) {
    const clipId = layer.id.slice(LED_MEDIA_LAYER_PREFIX.length);
    if (inFlight.has(clipId) || nowMs - (lastRead.get(clipId) ?? -1e9) < READ_EVERY_MS) continue;
    inFlight.add(clipId);
    lastRead.set(clipId, nowMs);
    const revision = revisions.get(clipId);
    void invoke('native_renderer_get_frame_snapshot', { layer_id: layer.id, max_dim: READ_SIZE, include_pixels: true })
      .then((raw) => {
        // Removed or replaced while this read was out: not its picture any more.
        if (revision === undefined || revisions.get(clipId) !== revision) return;
        const r = raw as { width?: number; height?: number; rgba_b64?: string } | null;
        if (r?.rgba_b64 && r.width && r.height) frames.set(clipId, { width: r.width, height: r.height, rgba: decode(r.rgba_b64) });
      })
      .catch(() => {})
      .finally(() => inFlight.delete(clipId));
  }
}

export function ledMediaFrame(clipId: string): LedMediaFrame | null {
  return frames.get(clipId) ?? null;
}

/** What the reader holds, for leak checks (tests). */
export function ledMediaReaderSizes(): { frames: number; lastRead: number; revisions: number } {
  return { frames: frames.size, lastRead: lastRead.size, revisions: revisions.size };
}

/** For tests. */
export function setLedMediaFrame(clipId: string, frame: LedMediaFrame | null): void {
  if (frame) frames.set(clipId, frame); else frames.delete(clipId);
}

/**
 * Lay `frame` across LEDs at `points` (normalized x, y per LED; y down) and
 * write RGB into `px`. The picture covers the box round the points: stretched
 * to it, filling it (cropped to keep its shape), or fitted inside (black bars).
 */
export function sampleLedMedia(
  frame: LedMediaFrame,
  points: readonly { x: number; y: number }[],
  fit: LedMediaFit,
  px: Uint8Array,
  gain = 1,
  /** The composition's width / height (the points are normalized to it). */
  aspect = 1,
): void {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const bw = Math.max(1e-6, x1 - x0), bh = Math.max(1e-6, y1 - y0);
  // A single row or column of LEDs: the picture's middle line runs along it.
  const boxAspect = (bw * aspect) / bh, picAspect = frame.width / frame.height;
  let sx = 1, sy = 1;
  if (fit !== 'stretch' && Number.isFinite(boxAspect) && bw > 1e-5 && bh > 1e-5) {
    if (fit === 'fill') { if (boxAspect > picAspect) sy = picAspect / boxAspect; else sx = boxAspect / picAspect; }
    else { if (boxAspect > picAspect) sx = boxAspect / picAspect; else sy = picAspect / boxAspect; }
  }
  const { width: w, height: h, rgba } = frame;
  points.forEach((p, i) => {
    const u = ((bw > 1e-5 ? (p.x - x0) / bw : 0.5) - 0.5) * sx + 0.5;
    const v = ((bh > 1e-5 ? (p.y - y0) / bh : 0.5) - 0.5) * sy + 0.5;
    const o = i * 3;
    if (u < 0 || u > 1 || v < 0 || v > 1) { px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; return; }
    // Bilinear.
    const fx = u * (w - 1), fy = v * (h - 1);
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const ix1 = Math.min(w - 1, ix + 1), iy1 = Math.min(h - 1, iy + 1);
    for (let c = 0; c < 3; c++) {
      const a = rgba[(iy * w + ix) * 4 + c], b = rgba[(iy * w + ix1) * 4 + c];
      const d = rgba[(iy1 * w + ix) * 4 + c], e = rgba[(iy1 * w + ix1) * 4 + c];
      px[o + c] = Math.round(((a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty) * gain);
    }
  });
}

/** For the LED row renderer: the block's gain at `t` (fades), 0 outside it. */
export function ledMediaGain(clip: TimelineLedClip, t: number): number {
  return ledClipGain(clip, t);
}
