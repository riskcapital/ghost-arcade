/**
 * A painting made in code: what the Paint studio can do, for a first look (Paint's home) and for
 * tests on a device. A neon flower in six-way symmetry, a glow heart, an aurora sky, a fire line on
 * the floor, glitter that shimmers, and a light line that draws itself on the beat.
 */
import { newLayer, newPaintDoc, type PaintDoc, type PaintSample, type Stroke, type StrokeAnim, type Symmetry } from './paintDoc';

const path = (n: number, f: (t: number) => [number, number, number]): PaintSample[] =>
  Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const [x, y, p] = f(t);
    return { x, y, p, alt: 1.2, az: 0.5, t: i * 8 };
  });

let seed = 11;
const stroke = (brush: string, color: [number, number, number], size: number, samples: PaintSample[], anim: StrokeAnim = 'none', beats = 4, sym?: Symmetry): Stroke =>
  ({ id: `sample-${brush}-${seed}`, brush, color, size, opacity: 1, samples, anim, beats, seed: seed++, ...(sym ? { sym } : {}) });

export function samplePainting(): PaintDoc {
  seed = 11;
  const doc = newPaintDoc('Sample: neon garden');
  const sky = { ...newLayer('Sky'), strokes: [
    stroke('aurora', [0.1, 0.8, 1], 160, path(60, (t) => [0.02 + 0.96 * t, 0.16 + 0.05 * Math.sin(t * 7), 0.8]), 'flow', 8),
    stroke('aurora', [0.7, 0.4, 1], 120, path(60, (t) => [0.98 - 0.96 * t, 0.26 + 0.04 * Math.sin(t * 5 + 1), 0.6]), 'flow', 16),
  ] };
  const flower = { ...newLayer('Flower'), strokes: [
    stroke('neon', [1, 0.31, 0.85], 16, path(70, (t) => [0.5 + 0.09 * t + 0.03 * Math.sin(t * 5), 0.52 - 0.3 * t, 0.35 + 0.65 * Math.sin(t * Math.PI)]), 'pulse', 4, { kind: 'radial', n: 6 }),
    stroke('glow', [0.1, 0.8, 1], 46, path(24, (t) => [0.5 + 0.03 * t, 0.46 - 0.1 * t, 0.8]), 'pulse', 2, { kind: 'radial', n: 6 }),
    stroke('glitter', [1, 0.88, 0.3], 30, path(40, (t) => [0.53 + 0.12 * t, 0.5 - 0.12 * t, 1]), 'shimmer', 4, { kind: 'kaleido', n: 6 }),
  ] };
  const floor = { ...newLayer('Floor'), strokes: [
    stroke('fire', [1, 0.47, 0.35], 70, path(80, (t) => [0.04 + 0.92 * t, 0.9 + 0.01 * Math.sin(t * 30), 0.7 + 0.3 * Math.sin(t * Math.PI)]), 'flow', 2),
    stroke('lightline', [0.27, 0.82, 0.54], 10, path(90, (t) => [0.1 + 0.8 * t, 0.78 + 0.04 * Math.sin(t * Math.PI * 6), 0.4 + 0.6 * Math.sin(t * Math.PI)]), 'draw', 8),
  ] };
  return { ...doc, layers: [sky, flower, floor] };
}
