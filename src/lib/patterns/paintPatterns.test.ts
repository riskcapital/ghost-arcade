import { describe, expect, it } from 'vitest';
import { strokesAsElements } from './patternHost';
import { linesLeftToRight, lineArrow } from './patternLabels';
import { packPatternStroke, patternBrush } from '../renderer/lightPaintingPatterns';
import { buildLightPaintingNativeComputeGraph, LIGHT_PAINTING_HEADER_VEC4S } from '../renderer/lightPaintingNative';
import { createDefaultLightPaintingBrush, type LightPaintingContent, type LightPaintingStroke } from '../types';

const stroke = (id: string, x: number, y0: number, y1: number): LightPaintingStroke => ({
  id, brush: createDefaultLightPaintingBrush(), duration: 1000, visible: true, locked: false, drawMode: 'freehand',
  points: [{ x, y: y0, pressure: 1, timestamp: 0 }, { x, y: y1, pressure: 1, timestamp: 1000 }],
});

describe('Light Paint patterns', () => {
  it('shows strokes as rows, y-up, in their own order', () => {
    const strokes = [stroke('b', 0.8, 0.9, 0.1), stroke('a', 0.2, 0.1, 0.9)];
    const rows = strokesAsElements(strokes);
    expect(rows.map((r) => r.name)).toEqual(['Stroke 1', 'Stroke 2']);
    expect(strokesAsElements(strokes)).toBe(rows);
    expect(linesLeftToRight(rows)).toEqual(['a', 'b']);
    // Painted bottom to top (screen y falling) reads as going up.
    expect(lineArrow(rows[0] as never, false)).toBe('↑');
  });

  it('swaps the brush for a move\'s look and packs the lit stretch', () => {
    const b = patternBrush(createDefaultLightPaintingBrush(), { from: 0.2, to: 0.7, opacity: 0.5, reverse: true, feather: 0, look: { type: 'laser', color: [1, 0, 0, 1], width: 40 } as never });
    expect([b.type, b.color, b.size]).toEqual(['laser', [255, 0, 0], 40]);
    const data = new Float32Array(64);
    data[16] = 0.8;
    packPatternStroke(data, 0, { from: 0.2, to: 0.7, opacity: 0.5, reverse: true, feather: 0, look: null });
    expect([data[20], data[24], data[26], data[16]].map((v) => +v.toFixed(3))).toEqual([0, 0.7, 2.2, 0.4]);
  });

  it('leaves a dark stroke out of the frame', () => {
    const content = { strokes: [stroke('a', 0.2, 0.1, 0.9), stroke('b', 0.8, 0.1, 0.9)], isPlaying: true, backgroundColor: [0, 0, 0, 0] } as unknown as LightPaintingContent;
    const dark = { from: 0, to: 0, opacity: 0, reverse: false, feather: 0, look: null };
    const lit = { from: 0, to: 0.5, opacity: 1, reverse: false, feather: 0, look: null };
    const g = buildLightPaintingNativeComputeGraph({ sourceId: 's', content, width: 320, height: 200, time: 1, frameDelta: 0.016, frameIndex: 1, patternStates: new Map([['a', dark], ['b', lit]]) });
    const data = (g as unknown as { uniforms?: Float32Array }).uniforms ?? findData(g);
    const e = LIGHT_PAINTING_HEADER_VEC4S * 4;
    expect(data[e + 24]).toBeCloseTo(0.5);
    expect(data[e + 20]).toBe(0);
  });
});

function findData(g: unknown): Float32Array {
  const seen = new Set<unknown>();
  const walk = (v: unknown): Float32Array | null => {
    if (v instanceof Float32Array) return v.length > 100 ? v : null;
    if (!v || typeof v !== 'object' || seen.has(v)) return null;
    seen.add(v);
    for (const x of Object.values(v as object)) { const r = walk(x); if (r) return r; }
    return null;
  };
  const r = walk(g);
  if (!r) throw new Error('no uniform data in graph');
  return r;
}
