/**
 * The Paint studio's brushes. A brush is a stamp (a small fragment shader, `shape`) laid along the
 * stroke at `spacing`, and how the Pencil shapes it: pressure to size and opacity, tilt to size and
 * softness, azimuth or the direction of travel to its angle. Light brushes add light (the projector's
 * way of mixing); shader brushes move on their own (fire, aurora, glitter).
 */
import type { StrokeAnim } from './paintDoc';

export type BrushGroup = 'Sketch' | 'Ink' | 'Paint' | 'Blend' | 'Light' | 'Shader' | 'Erase';
export type BrushBlend = 'normal' | 'add' | 'erase' | 'smudge' | 'blur';

export type BrushDef = {
  id: string;
  name: string;
  group: BrushGroup;
  /** Stamp shape in the brush shader. */
  shape: number;
  /** Distance between stamps, as a fraction of the stamp's size. */
  spacing: number;
  /** Size at no pressure and at full pressure, as fractions of the stroke size. */
  pressureSize: [number, number];
  /** Opacity at no pressure and at full pressure. */
  pressureOpacity: [number, number];
  /** Each stamp's alpha (low flow builds up like an airbrush). */
  flow: number;
  /** Edge hardness 0 (soft) .. 1 (hard). */
  hardness: number;
  /** Lying the Pencil flat makes the stamp this many times bigger (pencil shading). */
  tiltSize: number;
  /** Lying the Pencil flat softens the edge by this much. */
  tiltSoft: number;
  /** Stamp angle: along the stroke, from the Pencil's azimuth, or random. */
  angle: 'travel' | 'azimuth' | 'random';
  /** Stamp aspect (1 round; < 1 a flat nib). */
  aspect: number;
  /** Random size, angle (rad), sideways scatter (× size) and hue per stamp. */
  jitter: { size: number; angle: number; scatter: number; hue: number };
  /** Fade in and out over this fraction of the stroke's length. */
  taper: number;
  /** Pull towards a steadier line, 0..1. */
  smoothing: number;
  /** Pressure response: pressure^curve (below 1 light touches reach further; above 1 it takes a firm press). */
  curve: number;
  blend: BrushBlend;
  /** Default size and the animation a new stroke gets. */
  size: number;
  anim?: StrokeAnim;
};

const b = (d: Partial<BrushDef> & Pick<BrushDef, 'id' | 'name' | 'group' | 'shape'>): BrushDef => ({
  spacing: 0.12, pressureSize: [0.25, 1], pressureOpacity: [1, 1], flow: 1, hardness: 0.9, tiltSize: 0, tiltSoft: 0,
  angle: 'travel', aspect: 1, jitter: { size: 0, angle: 0, scatter: 0, hue: 0 }, taper: 0.06, smoothing: 0.35, curve: 0.85, blend: 'normal', size: 12, ...d,
});

/** Stamp shapes (the shader's switch). */
export const SHAPE = { soft: 0, hard: 1, graphite: 2, chalk: 3, nib: 4, neon: 5, glow: 6, fire: 7, aurora: 8, glitter: 9, wash: 10 } as const;

export const BRUSHES: readonly BrushDef[] = [
  b({ id: 'pencil', name: 'Graphite', group: 'Sketch', shape: SHAPE.graphite, size: 6, spacing: 0.08, pressureSize: [0.55, 1], pressureOpacity: [0.15, 0.9], flow: 0.55, hardness: 0.6, tiltSize: 4, tiltSoft: 0.7, smoothing: 0.2 }),
  b({ id: 'charcoal', name: 'Charcoal', group: 'Sketch', shape: SHAPE.chalk, size: 18, spacing: 0.1, pressureSize: [0.6, 1], pressureOpacity: [0.2, 1], flow: 0.7, hardness: 0.4, tiltSize: 2.5, tiltSoft: 0.5, angle: 'random', jitter: { size: 0.15, angle: 3.14, scatter: 0.05, hue: 0 } }),
  b({ id: 'ink', name: 'Ink pen', group: 'Ink', shape: SHAPE.hard, size: 8, spacing: 0.06, pressureSize: [0.15, 1], taper: 0.1, smoothing: 0.5 }),
  b({ id: 'fineliner', name: 'Fineliner', group: 'Ink', shape: SHAPE.hard, size: 3, spacing: 0.08, pressureSize: [0.85, 1], taper: 0, smoothing: 0.45 }),
  b({ id: 'brushpen', name: 'Brush pen', group: 'Ink', shape: SHAPE.nib, size: 16, spacing: 0.05, pressureSize: [0.08, 1], aspect: 0.55, angle: 'azimuth', taper: 0.15, smoothing: 0.5 }),
  b({ id: 'marker', name: 'Marker', group: 'Paint', shape: SHAPE.nib, size: 26, spacing: 0.06, pressureSize: [0.9, 1], pressureOpacity: [0.7, 0.85], flow: 0.35, hardness: 0.8, aspect: 0.35, angle: 'azimuth', taper: 0 }),
  b({ id: 'airbrush', name: 'Airbrush', group: 'Paint', shape: SHAPE.soft, size: 80, spacing: 0.05, pressureSize: [0.7, 1], pressureOpacity: [0.02, 0.5], flow: 0.12, hardness: 0, taper: 0, smoothing: 0.2 }),
  b({ id: 'wash', name: 'Wash', group: 'Paint', shape: SHAPE.wash, size: 60, spacing: 0.08, pressureSize: [0.5, 1], pressureOpacity: [0.15, 0.6], flow: 0.3, hardness: 0.2, tiltSize: 1.5, taper: 0.1, jitter: { size: 0.1, angle: 0, scatter: 0, hue: 0 } }),
  b({ id: 'smudge', name: 'Smudge', group: 'Blend', shape: SHAPE.soft, size: 40, spacing: 0.05, pressureSize: [0.6, 1], pressureOpacity: [0.25, 0.95], hardness: 0.25, blend: 'smudge', taper: 0, smoothing: 0.4 }),
  b({ id: 'blur', name: 'Blur', group: 'Blend', shape: SHAPE.soft, size: 60, spacing: 0.08, pressureSize: [0.6, 1], pressureOpacity: [0.2, 0.8], hardness: 0.1, blend: 'blur', taper: 0, smoothing: 0.3 }),
  b({ id: 'neon', name: 'Neon tube', group: 'Light', shape: SHAPE.neon, size: 14, spacing: 0.08, pressureSize: [0.5, 1], blend: 'add', taper: 0.04, smoothing: 0.55 }),
  b({ id: 'glow', name: 'Glow', group: 'Light', shape: SHAPE.glow, size: 60, spacing: 0.1, pressureSize: [0.4, 1], pressureOpacity: [0.25, 0.8], flow: 0.35, hardness: 0, blend: 'add', taper: 0.08 }),
  b({ id: 'lightline', name: 'Light line', group: 'Light', shape: SHAPE.glow, size: 10, spacing: 0.06, pressureSize: [0.3, 1], flow: 0.9, hardness: 0.5, blend: 'add', taper: 0.12, smoothing: 0.6, anim: 'draw' }),
  b({ id: 'fire', name: 'Fire', group: 'Shader', shape: SHAPE.fire, size: 40, spacing: 0.1, pressureSize: [0.4, 1], hardness: 0.2, blend: 'add', taper: 0.1, anim: 'flow' }),
  b({ id: 'aurora', name: 'Aurora', group: 'Shader', shape: SHAPE.aurora, size: 70, spacing: 0.08, pressureSize: [0.5, 1], pressureOpacity: [0.4, 0.9], flow: 0.5, hardness: 0, blend: 'add', taper: 0.15, anim: 'flow' }),
  b({ id: 'glitter', name: 'Glitter', group: 'Shader', shape: SHAPE.glitter, size: 30, spacing: 0.35, pressureSize: [0.5, 1], blend: 'add', angle: 'random', jitter: { size: 0.6, angle: 3.14, scatter: 0.8, hue: 0.08 }, taper: 0, anim: 'shimmer' }),
  b({ id: 'erase-soft', name: 'Soft eraser', group: 'Erase', shape: SHAPE.soft, size: 60, spacing: 0.08, pressureSize: [0.6, 1], pressureOpacity: [0.3, 1], flow: 0.5, hardness: 0, blend: 'erase', taper: 0 }),
  b({ id: 'erase-hard', name: 'Hard eraser', group: 'Erase', shape: SHAPE.hard, size: 24, spacing: 0.08, pressureSize: [0.6, 1], blend: 'erase', taper: 0 }),
];

export const BRUSH_GROUPS: readonly BrushGroup[] = ['Sketch', 'Ink', 'Paint', 'Blend', 'Light', 'Shader', 'Erase'];
export const brushById = (id: string): BrushDef => BRUSHES.find((x) => x.id === id) ?? BRUSHES.find((x) => x.id === 'ink')!;

/**
 * A painter's own settings for a brush (the brush settings sheet). Kept on each stroke, so a painting
 * draws the same after the brush is changed again. Every field is optional: unset keeps the brush's own.
 */
export type BrushTune = {
  spacing?: number; smoothing?: number; taper?: number; curve?: number;
  /** Size and opacity at the lightest touch (full pressure stays the brush's). */
  lightSize?: number; lightOpacity?: number;
  tiltSize?: number; jitterSize?: number; scatter?: number;
};
export const TUNE_RANGES: Record<keyof BrushTune, [number, number]> = {
  spacing: [0.02, 1.5], smoothing: [0, 1], taper: [0, 0.5], curve: [0.3, 3], lightSize: [0, 1], lightOpacity: [0, 1], tiltSize: [0, 6], jitterSize: [0, 1], scatter: [0, 2],
};

/** The brush with a painter's settings on it. */
export function tunedBrush(b: BrushDef, t?: BrushTune): BrushDef {
  if (!t) return b;
  return {
    ...b,
    spacing: t.spacing ?? b.spacing, smoothing: t.smoothing ?? b.smoothing, taper: t.taper ?? b.taper, curve: t.curve ?? b.curve,
    pressureSize: [t.lightSize ?? b.pressureSize[0], b.pressureSize[1]],
    pressureOpacity: [t.lightOpacity ?? b.pressureOpacity[0], b.pressureOpacity[1]],
    tiltSize: t.tiltSize ?? b.tiltSize,
    jitter: { ...b.jitter, size: t.jitterSize ?? b.jitter.size, scatter: t.scatter ?? b.jitter.scatter },
  };
}

/** The settings a brush has now (its own where the painter has not changed it). */
export const tuneOf = (b: BrushDef): Required<BrushTune> => ({
  spacing: b.spacing, smoothing: b.smoothing, taper: b.taper, curve: b.curve, lightSize: b.pressureSize[0], lightOpacity: b.pressureOpacity[0],
  tiltSize: b.tiltSize, jitterSize: b.jitter.size, scatter: b.jitter.scatter,
});

/** Only valid, in-range fields that differ from the brush; undefined when nothing does. */
export function normalizeTune(v: unknown, b?: BrushDef): BrushTune | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const own = b ? tuneOf(b) : undefined;
  const out: BrushTune = {};
  for (const k of Object.keys(TUNE_RANGES) as (keyof BrushTune)[]) {
    const x = (v as Record<string, unknown>)[k];
    if (typeof x !== 'number' || !Number.isFinite(x)) continue;
    const [lo, hi] = TUNE_RANGES[k];
    const c = Math.min(hi, Math.max(lo, x));
    if (own && Math.abs(own[k] - c) < 1e-4) continue;
    out[k] = Math.round(c * 1e4) / 1e4;
  }
  return Object.keys(out).length ? out : undefined;
}
