/**
 * The APPARITION word in the Ghost Arcade wordmark's lettering
 * (src/lib/brand/wordmark.svg): wide, monoline capitals 67 units tall with a
 * 12-unit stroke, rounded bowls, an A without a crossbar, square node marks at
 * stroke ends. Drawn as centerlines so the loader can trace them and then
 * thicken them, the way the main splash traces its outline and fills it.
 */

/** Letter height and stroke, matched to the wordmark's caps and bars. */
export const WM_HEIGHT = 67;
export const WM_STROKE = 12;
const GAP = 14;
const T = WM_STROKE / 2; // centerline inset from the letter box
const B = WM_HEIGHT - T; // baseline centerline
const R = 9; // corner radius of bowls, as on O, C and D

type Glyph = { width: number; d: (x: number) => string; nodes: (x: number) => Array<[number, number]> };

const rounded = (x0: number, y0: number, x1: number, y1: number, r: number) =>
  `M ${x0 + r} ${y0} H ${x1 - r} Q ${x1} ${y0} ${x1} ${y0 + r} V ${y1 - r} Q ${x1} ${y1} ${x1 - r} ${y1} H ${x0 + r} Q ${x0} ${y1} ${x0} ${y1 - r} V ${y0 + r} Q ${x0} ${y0} ${x0 + r} ${y0} Z`;

/** P's and R's bowl: stem side open, right side rounded, closing at mid height. */
const bowl = (x: number, w: number) => {
  const mid = 36;
  return `M ${x + T} ${T} H ${x + w - T - R} Q ${x + w - T} ${T} ${x + w - T} ${T + R} V ${mid - R} Q ${x + w - T} ${mid} ${x + w - T - R} ${mid} H ${x + T}`;
};

const GLYPHS: Record<string, Glyph> = {
  A: {
    width: 84,
    d: (x) => `M ${x + T} ${B} L ${x + 42} ${T} L ${x + 84 - T} ${B}`,
    nodes: (x) => [[x + T, B], [x + 84 - T, B]],
  },
  P: {
    width: 76,
    d: (x) => `M ${x + T} ${B} V ${T} ${bowl(x, 76)}`,
    nodes: (x) => [[x + T, B]],
  },
  R: {
    width: 78,
    d: (x) => `M ${x + T} ${B} V ${T} ${bowl(x, 78)} M ${x + 40} 36 L ${x + 78 - T} ${B}`,
    nodes: (x) => [[x + T, B], [x + 78 - T, B]],
  },
  I: {
    width: WM_STROKE,
    d: (x) => `M ${x + T} ${T} V ${B}`,
    nodes: (x) => [[x + T, T], [x + T, B]],
  },
  T: {
    width: 84,
    d: (x) => `M ${x} ${T} H ${x + 84} M ${x + 42} ${T} V ${B}`,
    nodes: (x) => [[x + 42, B]],
  },
  O: {
    width: 98,
    d: (x) => rounded(x + T, T, x + 98 - T, B, R),
    nodes: () => [],
  },
  N: {
    width: 82,
    d: (x) => `M ${x + T} ${B} V ${T} L ${x + 82 - T} ${B} V ${T}`,
    nodes: (x) => [[x + T, B], [x + 82 - T, T]],
  },
};

export type Wordmark = { width: number; height: number; d: string; nodes: Array<[number, number]> };

/** Pairs set closer than the plain gap: an A under P's open bowl looks loose. */
const KERN: Record<string, number> = { PA: -16 };

/** Lay out a word in the wordmark's lettering (only the letters APPARITION needs). */
export function wordmark(word = 'APPARITION'): Wordmark {
  let x = 0;
  const d: string[] = [];
  const nodes: Array<[number, number]> = [];
  let prev = '';
  for (const ch of word) {
    const glyph = GLYPHS[ch];
    if (!glyph) continue;
    x += KERN[prev + ch] ?? 0;
    prev = ch;
    d.push(glyph.d(x));
    nodes.push(...glyph.nodes(x));
    x += glyph.width + GAP;
  }
  return { width: Math.max(0, x - GAP), height: WM_HEIGHT, d: d.join(' '), nodes };
}
