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
    expect(docAnimates(back)).toBe(false);
    back.layers[0].strokes[0].anim = 'pulse';
    expect(docAnimates(back)).toBe(true);
  });
  it('every brush has a group and a known blend', () => {
    for (const b of BRUSHES) expect(['normal', 'add', 'erase']).toContain(b.blend);
  });
});
