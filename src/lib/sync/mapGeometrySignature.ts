/**
 * A short fingerprint of a layer's mapping geometry (warp mode, corners, mesh points), the same on
 * the desktop and a linked iPad, so an iPad gesture can say which geometry it started from and the
 * desktop can tell when someone else changed the layer meanwhile. Shared by both apps: keep the
 * desktop's and the iPad's copies of this file identical.
 */
type P = { x?: unknown; y?: unknown };
type RawLayer = { warpMode?: unknown; corners?: Record<string, P> | null; meshGrid?: { rows?: unknown; cols?: unknown; points?: P[][] } | null };

const CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
/** A ten-thousandth of the output: far below a visible change, above float noise from rounding. */
const q = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e4) : 'n');

export function mapGeometrySignature(layer: RawLayer | null | undefined): string {
  if (!layer) return '';
  let text = String(layer.warpMode === 'mesh' ? 'm' : 'c');
  for (const k of CORNERS) { const p = layer.corners?.[k]; text += `|${q(p?.x)},${q(p?.y)}`; }
  const g = layer.meshGrid;
  if (layer.warpMode === 'mesh' && g && Array.isArray(g.points)) {
    text += `#${q(g.rows)}x${q(g.cols)}`;
    for (const row of g.points) for (const p of Array.isArray(row) ? row : []) text += `|${q(p?.x)},${q(p?.y)}`;
  }
  // FNV-1a, 32 bits twice (two seeds): short to send, collisions not a practical concern here.
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}
