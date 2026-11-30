import { describe, expect, it } from 'vitest';
import { newPaintDoc, type PaintDoc, type Stroke } from './paint/paintDoc';
import { desktopPoints, linesDiff, strokeSig } from './stageLinesSync';
import { finishRemotePoints, remoteStrokeId, sanitizeRemotePoints } from '../../../sync/remoteLightPainting';

const stroke = (id: string, brush = 'neon', dx = 0): Stroke => ({ id, brush, color: [1, 0.5, 0], size: 10, opacity: 1, anim: 'none', beats: 4, seed: 1,
  samples: Array.from({ length: 5 }, (_, i) => ({ x: 0.1 + i * 0.1 + dx, y: 0.5, p: 0.5, alt: 1, az: 0, t: i * 10 })) });
const withStrokes = (doc: PaintDoc, strokes: Stroke[], visible = true): PaintDoc => ({ ...doc, layers: [{ ...doc.layers[0], visible, strokes }] });

describe('stage lines follow the iPad on the desktop', () => {
  const base = newPaintDoc('Lines');
  const a = stroke('a'), b = stroke('b');
  it('an undone stroke leaves; a redone one comes back whole', () => {
    const two = withStrokes(base, [a, b]), one = withStrokes(base, [a]);
    expect(linesDiff(two, one)).toEqual({ remove: ['b'], add: [] });
    expect(linesDiff(one, two)).toEqual({ remove: [], add: [b] });
  });
  it('a stroke already streamed live is not sent again, unless it changed (snapped to a line)', () => {
    const one = withStrokes(base, [a]), two = withStrokes(base, [a, b]);
    const streamed = new Map([['b', strokeSig(b, desktopPoints(b))]]);
    expect(linesDiff(one, two, streamed).add).toEqual([]);
    const snapped = { ...b, samples: b.samples.slice(0, 2) };
    expect(linesDiff(one, withStrokes(base, [a, snapped]), streamed).add).toEqual([snapped]);
  });
  it('moved strokes are sent again; a hidden layer takes its strokes away; erasers never go', () => {
    const one = withStrokes(base, [a]);
    const moved = { ...a, samples: a.samples.map((q) => ({ ...q, x: q.x + 0.1 })) };
    expect(linesDiff(one, withStrokes(base, [moved])).add).toEqual([moved]);
    expect(linesDiff(one, withStrokes(base, [{ ...a }])).add).toEqual([]); // a copy that draws the same
    expect(linesDiff(one, withStrokes(base, [a], false))).toEqual({ remove: ['a'], add: [] });
    expect(linesDiff(one, withStrokes(base, [a, stroke('e', 'erase-soft')])).add).toEqual([]);
  });
});

describe('the desktop takes iPad strokes', () => {
  it('ids, points and smoothing', () => {
    expect(remoteStrokeId('stroke-abc_1')).toBe('stroke-abc_1');
    expect(remoteStrokeId('../x y')).toBeNull();
    expect(remoteStrokeId(5)).toBeNull();
    const pts = sanitizeRemotePoints([{ x: 2, y: 0.5, pressure: 9 }, { x: NaN, y: 0 }, 'x', { x: 0.2, y: 0.2, timestamp: 4 }]);
    expect(pts).toEqual([{ x: 1, y: 0.5, pressure: 1, timestamp: 0 }, { x: 0.2, y: 0.2, pressure: 0.5, timestamp: 4 }]);
    expect(finishRemotePoints(pts, 0)).toHaveLength(2);
    expect(finishRemotePoints([...pts, { x: 0.5, y: 0.9, pressure: 1, timestamp: 9 }], 1)).toHaveLength(10); // 3 → 4 → 6 → 10
    expect(finishRemotePoints(Array.from({ length: 2000 }, (_, i) => ({ x: i / 2000, y: 0, pressure: 1, timestamp: i })), 0)).toHaveLength(800);
  });
});
