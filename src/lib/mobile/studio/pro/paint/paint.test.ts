import { describe, expect, it } from 'vitest';
import { brushById, BRUSHES } from './brushes';
import { docAnimates, newPaintDoc, normalizePaintDoc, type PaintSample, type Stroke } from './paintDoc';
import { buildStamps, STAMP_FLOATS } from './strokeBuilder';

const line = (n: number, p: (i: number) => number, alt = Math.PI / 2): PaintSample[] =>
  Array.from({ length: n }, (_, i) => ({ x: 0.1 + (0.8 * i) / (n - 1), y: 0.5, p: p(i), alt, az: 0, t: i * 8 }));
const stroke = (samples: PaintSample[], brush = 'ink', size = 20): Stroke => ({ id: 's', brush, color: [1, 1, 1], size, opacity: 1, samples, anim: 'none', beats: 4, seed: 3 });
const at = (a: Float32Array, i: number, f: number) => a[i * STAMP_FLOATS + f];

describe('stroke builder', () => {
  it('lays stamps along the line at the brush spacing', () => {
    const st = buildStamps(stroke(line(50, () => 1)), brushById('fineliner'), 1000, 500);
    const n = st.length / STAMP_FLOATS;
    // 800 px at 20 px × 0.08 spacing ≈ 500 stamps (the fineliner barely tapers), in order along the line.
    expect(n).toBeGreaterThan(420);
    expect(n).toBeLessThan(620);
    expect(at(st, 0, 0)).toBeCloseTo(100, 0);
    expect(at(st, n - 1, 0)).toBeGreaterThan(890);
    expect(at(st, n - 1, 5)).toBeGreaterThan(0.99); // u reaches the end
  });
  it('pressure sets the size; the ends taper', () => {
    const ink = brushById('ink');
    const st = buildStamps(stroke(line(40, (i) => (i < 20 ? 0.1 : 1))), ink, 1000, 500);
    const n = st.length / STAMP_FLOATS;
    const light = at(st, Math.floor(n * 0.3), 2), heavy = at(st, Math.floor(n * 0.7), 2);
    expect(heavy).toBeGreaterThan(light * 2);
    expect(at(st, 0, 2)).toBeLessThan(heavy * 0.5);
  });
  it('lying the Pencil flat widens a graphite stroke', () => {
    const g = brushById('pencil');
    const up = buildStamps(stroke(line(20, () => 0.5), 'pencil', 6), g, 1000, 500);
    const flat = buildStamps(stroke(line(20, () => 0.5, 0.2), 'pencil', 6), g, 1000, 500);
    expect(at(flat, 10, 2)).toBeGreaterThan(at(up, 10, 2) * 2.5);
  });
  it('is the same every time (seeded), and a tap is one stamp', () => {
    const s = stroke(line(30, () => 0.6), 'glitter');
    expect(Array.from(buildStamps(s, brushById('glitter'), 800, 450))).toEqual(Array.from(buildStamps(s, brushById('glitter'), 800, 450)));
    expect(buildStamps(stroke([{ x: 0.5, y: 0.5, p: 0.5, alt: 1.5, az: 0, t: 0 }]), brushById('ink'), 800, 450).length).toBe(STAMP_FLOATS);
  });
});

describe('painting document', () => {
  it('keeps what it can read and clamps the rest', () => {
    const doc = newPaintDoc('Wall');
    doc.layers[0].strokes.push(stroke(line(5, () => 0.5), 'neon'));
    const back = normalizePaintDoc(JSON.parse(JSON.stringify({ ...doc, width: 99999, layers: [...doc.layers, { strokes: [{ samples: [{ x: 'no' }] }] }] })))!;
    expect(back.width).toBe(8192);
    expect(back.layers[0].strokes[0].samples).toHaveLength(5);
    expect(back.layers[1].strokes).toHaveLength(0);
    expect(normalizePaintDoc({ format: 'other' })).toBeNull();
    expect(back.audioReact).toBeUndefined();
    expect(normalizePaintDoc({ ...doc, audioReact: 4 })!.audioReact).toBe(1);
    expect(normalizePaintDoc({ ...doc, audioReact: 0 })!.audioReact).toBeUndefined();
    expect(docAnimates(back)).toBe(false);
    back.layers[0].strokes[0].anim = 'pulse';
    expect(docAnimates(back)).toBe(true);
  });
  it('every brush has a group and a known blend', () => {
    for (const b of BRUSHES) expect(['normal', 'add', 'erase', 'smudge', 'blur']).toContain(b.blend);
  });
});

import { quickShape } from './quickShape';
describe('quick shape (hold at the end)', () => {
  const W = 1000, H = 500;
  const at = (x: number, y: number, i: number) => ({ x: x / W, y: y / H, p: 0.5, alt: 1.5, az: 0, t: i * 8 });
  it('a wobbly line becomes straight between its ends', () => {
    const s = Array.from({ length: 40 }, (_, i) => at(100 + i * 10, 200 + Math.sin(i) * 4, i));
    const q = quickShape(s, W, H)!;
    expect(q.kind).toBe('line');
    expect(q.samples[0].x * W).toBeCloseTo(100, 3);
    expect(q.samples[q.samples.length - 1].x * W).toBeCloseTo(490, 3);
    expect(q.samples.every((p) => Math.abs(p.y * H - (200 + ((p.x * W - 100) / 390) * (200 + Math.sin(39) * 4 - 200))) < 0.01)).toBe(true);
  });
  it('a rough loop becomes an ellipse', () => {
    const s = Array.from({ length: 60 }, (_, i) => { const a = (i / 59) * Math.PI * 2; return at(500 + Math.cos(a) * (200 + (i % 3) * 3), 250 + Math.sin(a) * (100 + (i % 2) * 3), i); });
    const q = quickShape(s, W, H)!;
    expect(q.kind).toBe('ellipse');
    const xs = q.samples.map((p) => p.x * W);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(395);
  });
  it('a scribble stays a scribble', () => {
    const s = Array.from({ length: 40 }, (_, i) => at(100 + i * 10, 200 + (i % 2) * 80, i));
    expect(quickShape(s, W, H)).toBeNull();
  });
});

import { seamlessBars } from './paintExport';
describe('export: a loop that repeats cleanly', () => {
  it('is long enough for every moving stroke (draw on counts twice its beats)', () => {
    const doc = newPaintDoc();
    const s = (anim: Stroke['anim'], beats: number): Stroke => ({ ...stroke(line(3, () => 0.5)), anim, beats });
    expect(seamlessBars(doc)).toBe(1);
    doc.layers[0].strokes = [s('pulse', 2), s('flow', 8)];
    expect(seamlessBars(doc)).toBe(2);
    doc.layers[0].strokes.push(s('draw', 8));
    expect(seamlessBars(doc)).toBe(4);
    doc.layers[0].strokes.push(s('pulse', 3));
    expect(seamlessBars(doc)).toBe(12);
  });
});

describe('brush settings', () => {
  it('a stroke keeps the settings it was painted with', async () => {
    const { tunedBrush, normalizeTune } = await import('./brushes');
    const ink = brushById('ink');
    const plain = buildStamps(stroke(line(50, () => 1)), ink, 1000, 500).length / STAMP_FLOATS;
    const wide = buildStamps(stroke(line(50, () => 1)), tunedBrush(ink, { spacing: 0.24 }), 1000, 500).length / STAMP_FLOATS;
    expect(wide).toBeLessThan(plain * 0.4);
    // A firm curve keeps a light touch thinner.
    const light = (curve: number) => at(buildStamps(stroke(line(40, () => 0.3)), tunedBrush(ink, { curve, taper: 0 }), 1000, 500), 10, 2);
    expect(light(2.5)).toBeLessThan(light(0.5));
    // Only what differs from the brush, in range, is kept.
    expect(normalizeTune({ spacing: 99, taper: ink.taper, curve: 'x' }, ink)).toEqual({ spacing: 1.5 });
    expect(normalizeTune({ taper: ink.taper }, ink)).toBeUndefined();
    const doc = normalizePaintDoc({ format: 'ghost-arcade-painting', layers: [{ strokes: [{ brush: 'ink', samples: line(3, () => 1), tune: { smoothing: 0.9 } }] }], reference: { opacity: 3, mode: 'over' } });
    expect(doc?.layers[0].strokes[0].tune).toEqual({ smoothing: 0.9 });
    expect(doc?.reference).toEqual({ visible: true, opacity: 1, mode: 'over', fit: 'cover' });
  });
});

describe('selection', () => {
  it('lassos, moves, turns and flips strokes; alpha lock and duplicates survive a save', async () => {
    const { lassoSelect, selectionBox, transformLayer, transformBox, duplicateIn, inBox } = await import('./selection');
    const a = { ...stroke(line(10, () => 1)), id: 'a' }; // y 0.5, x 0.1..0.9
    const b = { ...stroke(line(10, () => 1).map((q) => ({ ...q, y: 0.9 }))), id: 'b' };
    const layer = { id: 'l', name: 'L', visible: true, opacity: 1, blend: 'normal' as const, strokes: [a, b] };
    // A lasso around the middle band (painting 1000 × 500) takes only stroke a.
    expect(lassoSelect(layer, [{ x: 0, y: 200 }, { x: 1000, y: 200 }, { x: 1000, y: 300 }, { x: 0, y: 300 }], 1000, 500)).toEqual(['a']);
    const box = selectionBox([a], 1000, 500)!;
    expect(box.cx).toBeCloseTo(500, 0);
    expect(inBox(box, { x: 500, y: 250 })).toBe(true);
    // Half a turn about the centre puts the first sample where the last was; double size doubles the brush.
    const t = { dx: 0, dy: 10, scale: 2, angle: Math.PI, about: { x: box.cx, y: box.cy } };
    const moved = transformLayer(layer, new Set(['a']), t, 1000, 500);
    expect(moved.strokes[0].samples[0].x * 1000).toBeCloseTo(500 + 400 * 2, 3);
    expect(moved.strokes[0].samples[0].y * 500).toBeCloseTo(260, 3);
    expect(moved.strokes[0].size).toBe(40);
    expect(moved.strokes[1]).toBe(b);
    expect(transformBox(box, t).cy).toBeCloseTo(260, 3);
    const flipped = transformLayer(layer, new Set(['a']), { dx: 0, dy: 0, scale: 1, angle: 0, flipX: true, about: { x: 500, y: 250 } }, 1000, 500);
    expect(flipped.strokes[0].samples[0].x).toBeCloseTo(0.9, 6);
    const dup = duplicateIn(layer, new Set(['a']));
    expect(dup.layer.strokes).toHaveLength(3);
    expect(dup.ids[0]).not.toBe('a');
    const doc = normalizePaintDoc({ format: 'ghost-arcade-painting', layers: [{ alphaLock: true, strokes: [{ ...a, atop: true }] }] });
    expect(doc?.layers[0].alphaLock).toBe(true);
    expect(doc?.layers[0].strokes[0].atop).toBe(true);
  });
});

describe('clipping layers', async () => {
  const { normalizePaintDoc, newPaintDoc, newLayer } = await import('./paintDoc');
  it('keeps clip on layers above the first, never on the bottom one', () => {
    const d = newPaintDoc('c');
    const doc = normalizePaintDoc({ ...d, layers: [{ ...newLayer('a'), clip: true }, { ...newLayer('b'), clip: true }, { ...newLayer('c'), clip: 'yes' }] })!;
    expect(doc.layers.map((l) => !!l.clip)).toEqual([false, true, false]);
  });
});

describe('selection: stretch and pinch', () => {
  it('a side handle stretches along that side only, the opposite side staying put', async () => {
    const { edgeStretch, transformBox, boxPoints, transformStroke } = await import('./selection');
    const box = { cx: 500, cy: 250, w: 200, h: 100, angle: 0 };
    const t = edgeStretch(box, 1, { x: 600, y: 250 }, { x: 700, y: 260 });
    const nb = transformBox(box, t);
    expect(nb.w).toBeCloseTo(300);
    expect(nb.h).toBeCloseTo(100);
    expect(boxPoints(nb).edges[3].x).toBeCloseTo(400);
    const s = { id: 's', brush: 'ink', color: [1, 1, 1] as [number, number, number], size: 10, opacity: 1, samples: [{ x: 0.6, y: 0.5, p: 1, alt: 1.5, az: 0, t: 0 }], anim: 'none' as const, beats: 4, seed: 1 };
    const out = transformStroke(s, t, 1000, 500);
    expect(out.samples[0].x * 1000).toBeCloseTo(700);
    expect(out.samples[0].y * 500).toBeCloseTo(250);
    expect(out.size).toBeCloseTo(10 * Math.sqrt(1.5));
  });
  it('stretches along a turned box\'s own side', async () => {
    const { edgeStretch, transformBox } = await import('./selection');
    const box = { cx: 0, cy: 0, w: 100, h: 50, angle: Math.PI / 2 };
    // The top side of a box turned 90° faces +x; dragging it 25 px further out stretches h only.
    const t = edgeStretch(box, 0, { x: 25, y: 0 }, { x: 50, y: 0 });
    const nb = transformBox(box, t);
    expect(nb.h).toBeCloseTo(75);
    expect(nb.w).toBeCloseTo(100);
    expect(nb.cx).toBeCloseTo(12.5);
  });
  it('two fingers move, scale and turn about where they landed', async () => {
    const { pinchXform, transformBox } = await import('./selection');
    const t = pinchXform({ x: 100, y: 100 }, 100, 0, { x: 150, y: 120 }, 200, Math.PI / 4);
    const nb = transformBox({ cx: 100, cy: 100, w: 40, h: 20, angle: 0 }, t);
    expect(nb).toMatchObject({ cx: 150, cy: 120, w: 80, h: 40 });
    expect(nb.angle).toBeCloseTo(Math.PI / 4);
  });
});

describe('Pencil in Paint', () => {
  it('follows Settings → Apple Pencil', async () => {
    const { paintPencil } = await import('./paintPencil');
    const st = { brush: 'neon', previous: 'ink', lastPaint: 'neon', lastEraser: 'erase-hard' };
    expect(paintPencil({ kind: 'tap', action: 'switchEraser' }, st)).toEqual({ kind: 'brush', id: 'erase-hard' });
    expect(paintPencil({ kind: 'tap', action: 'switchEraser' }, { ...st, brush: 'erase-hard' })).toEqual({ kind: 'brush', id: 'neon' });
    expect(paintPencil({ kind: 'tap', action: 'switchPrevious' }, st)).toEqual({ kind: 'brush', id: 'ink' });
    expect(paintPencil({ kind: 'tap', action: 'switchPrevious' }, { ...st, previous: null })).toEqual({ kind: 'brush', id: 'erase-hard' });
    expect(paintPencil({ kind: 'tap', action: 'showColorPalette' }, st)).toEqual({ kind: 'tray', tray: 'color' });
    expect(paintPencil({ kind: 'tap', action: 'showInkAttributes' }, st)).toEqual({ kind: 'tray', tray: 'brush-settings' });
    expect(paintPencil({ kind: 'squeeze', action: 'showContextualPalette', x: 10, y: 20 }, st)).toEqual({ kind: 'palette', x: 10, y: 20 });
    expect(paintPencil({ kind: 'squeeze', action: 'other' }, st)).toBeNull();
  });
  it('reads the plugin event; an older build (kind only) switches to the previous tool', async () => {
    const { pencilGesture } = await import('../proNative');
    expect(pencilGesture({ kind: 'tap' })).toEqual({ kind: 'tap', action: 'switchPrevious' });
    expect(pencilGesture({ kind: 'squeeze', action: 'showContextualPalette', x: 4, y: 5 })).toEqual({ kind: 'squeeze', action: 'showContextualPalette', x: 4, y: 5 });
    expect(pencilGesture({ kind: 'tap', action: 'somethingNew' }).action).toBe('other');
  });
  it('puts the palette beside the tip, inside the canvas', async () => {
    const { palettePlace } = await import('./paintPencil');
    expect(palettePlace({ x: 100, y: 100 }, { w: 300, h: 260 }, { w: 1000, h: 700 })).toEqual({ x: 118, y: 118 });
    expect(palettePlace({ x: 900, y: 650 }, { w: 300, h: 260 }, { w: 1000, h: 700 })).toEqual({ x: 582, y: 372 });
    expect(palettePlace(null, { w: 300, h: 260 }, { w: 1000, h: 700 })).toEqual({ x: 688, y: 12 });
  });
});
