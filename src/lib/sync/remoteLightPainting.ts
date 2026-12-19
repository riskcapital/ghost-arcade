/**
 * Light-painting strokes from a paired iPad: the live ones (stroke_start / point / end), the whole
 * ones Ghost Arcade Pro sends again after an Undo or Redo there (stroke_add / stroke_remove), and a
 * whole painting sent at once (strokes_add, "Send to desktop"). All finish the same way, so a stroke
 * sent again looks exactly as it did when it was drawn.
 */
import {
  createDefaultLightPaintingBrush,
  type LightPaintingBrush,
  type LightPaintingContent,
  type LightPaintingLoopMode,
  type LightPaintingSequenceMode,
  type LightPaintingStroke,
} from '../types';

export type RemotePoint = { x: number; y: number; pressure: number; timestamp: number };

/** Points a finished stroke keeps on the desktop. */
export const REMOTE_STROKE_MAX_POINTS = 800;
/** Strokes one `lightpainting_strokes_add` may carry. */
export const REMOTE_BATCH_MAX_STROKES = 2000;
/** Raw points taken from one stroke before smoothing and the 800-point cap. */
export const REMOTE_RAW_MAX_POINTS = 20000;

/** Desktop Link protocol: 2 = tagged edits need an open gesture, owned drawing streams, desktop history. */
export const DESKTOP_LINK_PROTOCOL = 2;

/** What a desktop tells a linked device it understands, in its `sync` (released desktops drop unknown types). */
export const DESKTOP_LINK_CAPABILITIES = [
  'lightpainting-stroke-ids',
  'mesh-curves',
  'layer-mask',
  'output-preview',
  'lightpainting-bulk',
  'ipad-link',
  // mapping_edit_begin/commit: one undo step per iPad gesture, with conflicts (remoteGestures.ts).
  'map-gestures',
  // studio_live_input: the Touch Stage's Pencil, fingers and tilt (control/liveInput.ts).
  'live-input',
  // lightpainting_bounce: Light Bounce for a light painting, relief from the iPad's depth feed (remoteLightBounce.ts).
  'light-bounce',
  // instrument_param: the Touch Stage moves a control the layer's instrument lists (layerInstrument.ts).
  'instrument-params',
  // paint_mask_stroke / _remove / _set: the iPad's paint-mask brush, one stroke per gesture (layer.paintMask).
  'paint-mask',
  // desktop_history: Undo / Redo on this desktop; the sync's link block says what is available.
  'desktop-history',
  // ink_begin / ink_samples / ink_end / ink_cancel, ink_layer_new, link_ping (protocol 2).
  'ink-streams',
  // desktop_save, desktop_catalog_request, lines_add / lines_trace / lines_style, lightpainting_stroke_style.
  'desktop-save',
  'ipad-lines',
  // layer_content_set: a Map Blocks look, shader or Specter onto a desktop surface (layer_content_done).
  'layer-content',
] as const;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The iPad's own stroke id (kept on the desktop so the iPad can remove or replace the stroke), or null. */
export const remoteStrokeId = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(v) ? v : null);

/** Points from the iPad: finite, x and y in 0..1, at most `max`. */
export function sanitizeRemotePoints(v: unknown, max = REMOTE_RAW_MAX_POINTS): RemotePoint[] {
  if (!Array.isArray(v)) return [];
  const out: RemotePoint[] = [];
  for (const p of v.slice(0, max)) {
    if (!p || typeof p !== 'object' || !finite(p.x) || !finite(p.y)) continue;
    out.push({
      x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)),
      pressure: finite(p.pressure) ? Math.max(0, Math.min(1, p.pressure)) : 0.5,
      timestamp: finite(p.timestamp) ? p.timestamp : 0,
    });
  }
  return out;
}

/** A stroke's brush from the iPad: older iPads named the pressure switch `pressureSensitivity`. */
export function remoteBrush(sent: unknown) {
  return sent && typeof sent === 'object'
    ? { ...(sent as Record<string, unknown>), pressureSensitive: (sent as Record<string, unknown>).pressureSensitive ?? (sent as Record<string, unknown>).pressureSensitivity ?? false }
    : sent;
}

/** A whole brush: the iPad's fields over the desktop's defaults, so a stroke never lacks one the renderers read. */
export function completeRemoteBrush(sent: unknown): LightPaintingBrush {
  const b = remoteBrush(sent);
  return { ...createDefaultLightPaintingBrush(), ...(b && typeof b === 'object' ? (b as Partial<LightPaintingBrush>) : {}) };
}

/**
 * Chaikin smoothing (passes from the brush's smoothing 0..1), the same as the desktop's own
 * strokes: both ends stay where the pen went down and lifted, pressure and time blend along.
 * Then at most 800 points.
 */
export function finishRemotePoints(points: readonly RemotePoint[], smoothing = 0.5): RemotePoint[] {
  let out = [...points];
  const passes = Math.ceil(Math.max(0, Math.min(1, finite(smoothing) ? smoothing : 0.5)) * 3);
  for (let p = 0; p < passes && out.length >= 3; p++) {
    const next: RemotePoint[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i], b = out[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25, pressure: a.pressure * 0.75 + b.pressure * 0.25, timestamp: a.timestamp * 0.75 + b.timestamp * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75, pressure: a.pressure * 0.25 + b.pressure * 0.75, timestamp: a.timestamp * 0.25 + b.timestamp * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return capRemotePoints(out);
}

/** At most 800 points, evenly picked, the last point kept. */
export function capRemotePoints<T>(points: readonly T[], max = REMOTE_STROKE_MAX_POINTS): T[] {
  if (points.length <= max) return [...points];
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/** A finished desktop stroke from the iPad's brush and points. */
export function remoteStroke(id: string, brush: unknown, points: readonly RemotePoint[], duration: number): LightPaintingStroke {
  const b = completeRemoteBrush(brush);
  return {
    id,
    points: finishRemotePoints(points, b.smoothing),
    brush: b,
    duration: finite(duration) && duration >= 0 ? duration : 0,
    visible: true,
    locked: false,
    drawMode: 'freehand',
  };
}

const LOOP_MODES: readonly LightPaintingLoopMode[] = ['forward', 'reverse', 'pingpong', 'once'];
const SEQUENCE_MODES: readonly LightPaintingSequenceMode[] = ['recorded', 'random', 'alternating', 'bottomUp', 'topDown', 'centerOut', 'outsideIn'];

export type RemotePlayback = Partial<Pick<LightPaintingContent, 'sequenceMode' | 'staggerStrokes' | 'staggerDelay' | 'loopMode'>>;

/** The playback fields a "Send to desktop" carries; anything unknown or out of range is left out. */
export function sanitizeRemotePlayback(v: unknown): RemotePlayback {
  if (!v || typeof v !== 'object') return {};
  const p = v as Record<string, unknown>;
  const out: RemotePlayback = {};
  if (SEQUENCE_MODES.includes(p.sequenceMode as LightPaintingSequenceMode)) out.sequenceMode = p.sequenceMode as LightPaintingSequenceMode;
  if (typeof p.staggerStrokes === 'boolean') out.staggerStrokes = p.staggerStrokes;
  if (finite(p.staggerDelay)) out.staggerDelay = Math.max(0, Math.min(10000, p.staggerDelay));
  if (LOOP_MODES.includes(p.loopMode as LightPaintingLoopMode)) out.loopMode = p.loopMode as LightPaintingLoopMode;
  return out;
}

/**
 * The strokes of a `lightpainting_strokes_add`, finished as desktop strokes. A stroke with a bad id,
 * or fewer than two points, is left out; a repeated id keeps the last one sent. `newId` names
 * strokes sent without an id.
 */
export function remoteStrokeBatch(v: unknown, newId: () => string): LightPaintingStroke[] {
  if (!Array.isArray(v)) return [];
  const byId = new Map<string, LightPaintingStroke>();
  for (const s of v.slice(0, REMOTE_BATCH_MAX_STROKES)) {
    if (!s || typeof s !== 'object') continue;
    const raw = s as Record<string, unknown>;
    const id = raw.strokeId === undefined || raw.strokeId === null ? newId() : remoteStrokeId(raw.strokeId);
    if (!id) continue;
    const points = sanitizeRemotePoints(raw.points);
    if (points.length < 2) continue;
    const duration = finite(raw.duration) ? raw.duration : points[points.length - 1].timestamp - points[0].timestamp;
    byId.delete(id);
    byId.set(id, remoteStroke(id, raw.brush, points, duration));
  }
  return [...byId.values()];
}
