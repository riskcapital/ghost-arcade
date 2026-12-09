/**
 * Light-painting strokes from a paired iPad: the live ones (stroke_start / point / end) and the
 * whole ones Ghost Arcade Pro sends again after an Undo or Redo there (stroke_add / stroke_remove).
 * Both finish the same way, so a stroke sent again looks exactly as it did when it was drawn.
 */
export type RemotePoint = { x: number; y: number; pressure: number; timestamp: number };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The iPad's own stroke id (kept on the desktop so the iPad can remove or replace the stroke), or null. */
export const remoteStrokeId = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(v) ? v : null);

/** Points from the iPad: finite, x and y in 0..1, at most `max`. */
export function sanitizeRemotePoints(v: unknown, max = 20000): RemotePoint[] {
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

/** Chaikin smoothing (passes from the brush's smoothing 0..1), then at most 800 points. */
export function finishRemotePoints(points: readonly RemotePoint[], smoothing = 0.5): RemotePoint[] {
  let out = [...points];
  const passes = Math.ceil(Math.max(0, Math.min(1, smoothing)) * 3);
  for (let p = 0; p < passes; p++) {
    const next: RemotePoint[] = [];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i], b = out[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25, pressure: a.pressure, timestamp: a.timestamp });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75, pressure: b.pressure, timestamp: b.timestamp });
    }
    out = next;
  }
  if (out.length > 800) {
    const step = out.length / 800;
    out = Array.from({ length: 800 }, (_, i) => out[Math.floor(i * step)]);
  }
  return out;
}
