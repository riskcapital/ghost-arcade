/**
 * Draw modes for light paintings, the same as the desktop's Light Painting layer: strokes draw all
 * at once or one after another, in an order (as drawn, random, alternating, bottom up, top down,
 * centre out, outside in), and the whole timeline loops forward, in reverse, there and back, or
 * plays once. `sequenceSlots` and `strokeProgress` are copied from the desktop
 * (src/lib/renderer/lightPaintingNative.ts: lightPaintingSequenceSlots, lightPaintingStrokeProgress)
 * so a painting sent to the desktop plays the same; sequence.test.ts pins them.
 *
 * On the iPad time is in beats (a stroke's `beats` is its draw length), on the desktop milliseconds;
 * the maths does not care.
 */

export type SequenceOrder = 'recorded' | 'random' | 'alternating' | 'bottomUp' | 'topDown' | 'centerOut' | 'outsideIn';
export type LoopMode = 'forward' | 'reverse' | 'pingpong' | 'once';

/** The desktop panel's labels. */
export const SEQUENCE_ORDERS: { id: SequenceOrder; label: string }[] = [
  { id: 'recorded', label: 'Recorded' }, { id: 'random', label: 'Random' }, { id: 'alternating', label: 'Alternating' },
  { id: 'bottomUp', label: 'Bottom up' }, { id: 'topDown', label: 'Top down' }, { id: 'centerOut', label: 'Center out' },
  { id: 'outsideIn', label: 'Outside in' },
];
export const LOOP_MODES: { id: LoopMode; label: string; long: string }[] = [
  { id: 'forward', label: 'Fwd', long: 'Forward' }, { id: 'reverse', label: 'Rev', long: 'Reverse' },
  { id: 'pingpong', label: 'PP', long: 'There and back' }, { id: 'once', label: '1x', long: 'Once' },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Playback order for sequential strokes: the stroke at index i animates during slot slots[i]. */
export function sequenceSlots(centers: ReadonlyArray<{ x: number; y: number }>, mode: string, seedBase: number, cycleIndex: number): number[] {
  const n = centers.length;
  const order = centers.map((_, i) => i);
  switch (mode) {
    case 'random': {
      let s = (((seedBase >>> 0) + cycleIndex * 1013904223) >>> 0) || 1;
      const rand = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let z = s;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
      };
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      break;
    }
    case 'alternating': {
      const interleaved: number[] = [];
      let left = 0;
      let right = n - 1;
      while (left <= right) {
        interleaved.push(left++);
        if (left <= right) interleaved.push(right--);
      }
      order.length = 0;
      order.push(...interleaved);
      break;
    }
    case 'bottomUp': order.sort((a, b) => centers[b].y - centers[a].y); break;
    case 'topDown': order.sort((a, b) => centers[a].y - centers[b].y); break;
    case 'centerOut':
    case 'outsideIn': {
      const dist = (i: number) => (centers[i].x - 0.5) ** 2 + (centers[i].y - 0.5) ** 2;
      order.sort((a, b) => (mode === 'centerOut' ? dist(a) - dist(b) : dist(b) - dist(a)));
      break;
    }
    default: break;
  }
  const slots = new Array<number>(n).fill(0);
  order.forEach((strokeIndex, slot) => { slots[strokeIndex] = slot; });
  return slots;
}

/** Where each stroke's draw has got to, 0..1 (same rules as the desktop). */
export function strokeProgress(options: { durations: readonly number[]; order: readonly number[]; stagger: boolean; gap: number; loop: string; hold: number; time: number }): number[] {
  const { durations, order, stagger, loop } = options;
  const delay = Math.max(0, options.gap);
  const hold = Math.max(0, options.hold);
  const n = durations.length;
  const starts = new Array<number>(n).fill(0);
  let total = 0;
  if (stagger) {
    for (const index of order) { starts[index] = total; total += durations[index] + delay; }
  } else {
    for (const d of durations) total = Math.max(total, d);
  }
  let t = Math.max(0, options.time);
  if (total > 0) {
    if (loop === 'once') t = Math.min(t, total);
    else if (loop === 'reverse') t = total - (t % total);
    else if (loop === 'pingpong') {
      const cycle = total * 2 + hold * 2;
      const c = t % cycle;
      if (c < total) t = c;
      else if (c < total + hold) t = total;
      else if (c < total * 2 + hold) t = total - (c - total - hold);
      else t = 0;
    } else t = t % total;
  }
  return durations.map((d, i) => (d <= 0 ? 1 : clamp((t - starts[i]) / d, 0, 1)));
}

/** Length of one loop of the timeline. */
export function loopLength(total: number, loop: string, hold: number): number {
  if (total <= 0) return 1;
  return loop === 'pingpong' ? total * 2 + Math.max(0, hold) * 2 : total;
}

/** How a painting's draw-on strokes play (absent: each stroke draws and holds on its own, as before). */
export type PaintPlayback = { stagger: boolean; order: SequenceOrder; gapBeats: number; loop: LoopMode; holdBeats: number; seed: number };

export const DEFAULT_PLAYBACK: PaintPlayback = { stagger: true, order: 'recorded', gapBeats: 0.5, loop: 'forward', holdBeats: 2, seed: 1 };

/**
 * Each draw-on stroke's progress at this beat, by stroke id. The strokes are the visible draw-on
 * strokes in painting order (layer by layer); centres are 0..1.
 */
export function playbackProgress(strokes: ReadonlyArray<{ id: string; beats: number; samples: ReadonlyArray<{ x: number; y: number }> }>, p: PaintPlayback, beat: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!strokes.length) return out;
  const centers = strokes.map((s) => {
    let x = 0, y = 0;
    for (const q of s.samples) { x += q.x; y += q.y; }
    const n = Math.max(1, s.samples.length);
    return { x: x / n, y: y / n };
  });
  const durations = strokes.map((s) => Math.max(0.25, s.beats));
  let total = 0;
  if (p.stagger) total = durations.reduce((a, d) => a + d + Math.max(0, p.gapBeats), 0);
  else total = Math.max(...durations);
  const cycle = Math.floor(Math.max(0, beat) / loopLength(total, p.loop, p.holdBeats));
  const slots = sequenceSlots(centers, p.order, p.seed, p.order === 'random' ? cycle : 0);
  const order = slots.map((slot, i) => ({ slot, i })).sort((a, b) => a.slot - b.slot).map((o) => o.i);
  const prog = strokeProgress({ durations, order, stagger: p.stagger, gap: p.gapBeats, loop: p.loop, hold: p.holdBeats, time: beat });
  strokes.forEach((s, i) => out.set(s.id, prog[i]));
  return out;
}
