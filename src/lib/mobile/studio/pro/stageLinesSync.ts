/**
 * Stage lines on the desktop follow the painting on the iPad: after any change (Undo, Redo, delete,
 * a moved selection, a hidden layer, a stroke snapped to a line), the strokes that went away are
 * removed from the desktop's light-painting layer and the ones that came (or changed) are sent whole.
 * Pure: two versions of the painting in, the messages' contents out.
 *
 * Strokes keep the iPad's own ids on the desktop, so sending one again replaces it there.
 */
import type { PaintDoc, Stroke } from './paint/paintDoc';
import { streamsToDesktop } from './desktopLink';

export type DesktopPoint = { x: number; y: number; pressure: number; timestamp: number };
export type LinesDiff = { remove: string[]; add: Stroke[] };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** A stroke's samples as the desktop takes them (0..1 of the painting, y down, as streamed). */
export const desktopPoints = (s: Stroke): DesktopPoint[] => s.samples.map((q) => ({ x: r4(clamp01(q.x)), y: r4(clamp01(q.y)), pressure: r4(clamp01(q.p)), timestamp: Math.round(q.t) }));

/** A short fingerprint of what the desktop draws for a stroke: its look and its points. */
export function strokeSig(s: Pick<Stroke, 'brush' | 'color' | 'size' | 'opacity'>, points: readonly { x: number; y: number }[]): string {
  let sx = 0, sy = 0;
  for (const p of points) { sx += p.x; sy += p.y; }
  const a = points[0], b = points[points.length - 1];
  return [s.brush, s.color.map((c) => r4(c)).join(','), r4(s.size), r4(s.opacity), points.length, a ? `${r4(a.x)},${r4(a.y)}` : '', b ? `${r4(b.x)},${r4(b.y)}` : '', r4(sx), r4(sy)].join('|');
}

/** The strokes the desktop should have: every light stroke on a shown layer. */
export function linesOnDesktop(doc: PaintDoc): Map<string, Stroke> {
  const out = new Map<string, Stroke>();
  for (const l of doc.layers) if (l.visible) for (const s of l.strokes) if (streamsToDesktop(s.brush)) out.set(s.id, s);
  return out;
}

/**
 * What changed between two versions of the painting, for the desktop. `streamed`: strokes already
 * drawn there live (id → fingerprint of what was streamed); one that arrives unchanged is not sent again.
 */
export function linesDiff(prev: PaintDoc, next: PaintDoc, streamed: ReadonlyMap<string, string> = new Map()): LinesDiff {
  const was = linesOnDesktop(prev), now = linesOnDesktop(next);
  const remove = [...was.keys()].filter((id) => !now.has(id));
  const add: Stroke[] = [];
  for (const [id, s] of now) {
    const before = was.get(id);
    if (before === s) continue;
    const sig = strokeSig(s, desktopPoints(s));
    if (before && strokeSig(before, desktopPoints(before)) === sig) continue;
    if (!before && streamed.get(id) === sig) continue;
    add.push(s);
  }
  return { remove, add };
}
