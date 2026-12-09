import { DEFAULT_PLAYBACK, LOOP_MODES, SEQUENCE_ORDERS, type PaintPlayback } from './sequence';
/**
 * A painting (Ghost Arcade Pro's Paint studio): layers of Pencil strokes, kept as the samples the
 * Pencil gave (not pixels), so a painting stays sharp at any output size and every stroke can be
 * animated on its own (draw on, pulse, flow, shimmer, wiggle).
 *
 * Coordinates: x 0..1 across the painting, y 0..1 down it; the painting has the output's aspect.
 * Sizes are in painting pixels at `width` (a 1920-wide painting draws a 12 px brush 12 px wide).
 */
import { brushById, normalizeTune, type BrushTune } from './brushes';

export type StrokeAnim = 'none' | 'draw' | 'pulse' | 'flow' | 'shimmer' | 'wiggle';
export type LayerBlend = 'normal' | 'add' | 'screen' | 'multiply';

/** One Pencil (or finger) sample: position, pressure 0..1, altitude 0..π/2 (π/2 upright), azimuth (rad), ms since the stroke began. */
export type PaintSample = { x: number; y: number; p: number; alt: number; az: number; t: number };

export type Stroke = {
  id: string;
  brush: string;
  /** Linear-ish sRGB 0..1. */
  color: [number, number, number];
  /** Brush size in painting pixels at full pressure. */
  size: number;
  /** 0..1 */
  opacity: number;
  samples: PaintSample[];
  anim: StrokeAnim;
  /** Beats for one cycle of the animation (draw on: beats to draw; pulse/flow/shimmer/wiggle: beats per cycle). */
  beats: number;
  /** Stable random seed (grain, glitter). */
  seed: number;
  /** Painted with symmetry about the painting's centre: mirrored, turned n times, or both. */
  sym?: Symmetry;
  /** The painter's brush settings when this stroke was painted (see BrushTune). */
  tune?: BrushTune;
  /** Painted with the layer's alpha locked: lands only where the layer already had paint. */
  atop?: boolean;
};

export type Symmetry = { kind: 'mirror' | 'radial' | 'kaleido'; n: number };
export const SYMMETRIES: readonly (Symmetry | null)[] = [null, { kind: 'mirror', n: 2 }, { kind: 'radial', n: 4 }, { kind: 'radial', n: 6 }, { kind: 'radial', n: 8 }, { kind: 'kaleido', n: 6 }];

/** The 2 × 2 matrices (a, b, c, d: x' = a·x + b·y, y' = c·x + d·y) a symmetry draws a stroke with, the stroke itself first. */
export function symmetryMatrices(sym: Symmetry | undefined): [number, number, number, number][] {
  if (!sym) return [[1, 0, 0, 1]];
  if (sym.kind === 'mirror') return [[1, 0, 0, 1], [-1, 0, 0, 1]];
  const out: [number, number, number, number][] = [];
  for (let k = 0; k < sym.n; k++) {
    const a = (k / sym.n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    out.push([c, -s, s, c]);
    if (sym.kind === 'kaleido') out.push([-c, -s, -s, c]); // the turn, mirrored across its own axis
  }
  return out;
}

/**
 * `alphaLock`: new strokes on the layer only colour paint already there (each stroke keeps `atop`).
 * `clip`: the layer shows only where the layer it rests on has paint (the nearest unclipped layer
 * below; clipped layers stack on the same one), so colour and glow can be laid over a shape.
 */
export type PaintLayer = { id: string; name: string; visible: boolean; opacity: number; blend: LayerBlend; strokes: Stroke[]; alphaLock?: boolean; clip?: boolean };

/**
 * A photo to paint over (a venue, a stage set, a sketch): shown only in the Paint studio, never on the
 * output or in an export. The image is in the media store (paintStore's referenceAssetId).
 */
export type PaintReference = { visible: boolean; opacity: number; mode: 'behind' | 'over'; fit: 'cover' | 'contain' };

export type PaintDoc = {
  format: 'ghost-arcade-painting';
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  /** Paper colour behind the layers; [0,0,0,0] for none (the projector shows black as no light). */
  background: [number, number, number, number];
  layers: PaintLayer[];
  reference?: PaintReference;
  /** How draw-on strokes play together (the desktop's draw modes). Absent: each draws and holds alone. */
  playback?: PaintPlayback;
  /** How strongly the painting pulses with the music on the program (0..1; absent: not at all). */
  audioReact?: number;
};

export const PAINT_CAPS = { layers: 16, strokesPerLayer: 4000, samplesPerStroke: 20000, sizeMax: 800 } as const;
export const STROKE_ANIMS: readonly StrokeAnim[] = ['none', 'draw', 'pulse', 'flow', 'shimmer', 'wiggle'];
const BLENDS: readonly LayerBlend[] = ['normal', 'add', 'screen', 'multiply'];

let counter = 0;
export const paintId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export function newLayer(name = 'Layer 1'): PaintLayer {
  return { id: paintId('layer'), name, visible: true, opacity: 1, blend: 'normal', strokes: [] };
}

export function newPaintDoc(name = 'Painting', width = 1920, height = 1080): PaintDoc {
  return { format: 'ghost-arcade-painting', version: 1, id: paintId('paint'), name, width, height, background: [0, 0, 0, 0], layers: [newLayer()] };
}

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, d: string, max = 80) => (typeof v === 'string' && v ? v.slice(0, max) : d);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function normalizeSample(v: unknown): PaintSample | null {
  if (!isObj(v)) return null;
  const x = num(v.x, -1, 2, NaN), y = num(v.y, -1, 2, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, p: num(v.p, 0, 1, 0.5), alt: num(v.alt, 0, Math.PI / 2, Math.PI / 2), az: num(v.az, -Math.PI * 2, Math.PI * 2, 0), t: num(v.t, 0, 1e9, 0) };
}

export function normalizeStroke(v: unknown): Stroke | null {
  if (!isObj(v) || !Array.isArray(v.samples)) return null;
  const samples = v.samples.slice(0, PAINT_CAPS.samplesPerStroke).map(normalizeSample).filter((s): s is PaintSample => !!s);
  if (!samples.length) return null;
  const c = Array.isArray(v.color) ? v.color : [];
  return {
    id: str(v.id, paintId('stroke')), brush: str(v.brush, 'ink', 40),
    color: [num(c[0], 0, 1, 1), num(c[1], 0, 1, 1), num(c[2], 0, 1, 1)],
    size: num(v.size, 0.5, PAINT_CAPS.sizeMax, 12), opacity: num(v.opacity, 0, 1, 1), samples,
    anim: (STROKE_ANIMS as readonly unknown[]).includes(v.anim) ? (v.anim as StrokeAnim) : 'none',
    beats: num(v.beats, 0.25, 64, 4), seed: Math.round(num(v.seed, 0, 1e6, 0)),
    ...(() => { const t = normalizeTune(v.tune, brushById(str(v.brush, 'ink', 40))); return t ? { tune: t } : {}; })(),
    ...(v.atop === true ? { atop: true } : {}),
    ...(isObj(v.sym) && ['mirror', 'radial', 'kaleido'].includes(v.sym.kind as string) ? { sym: { kind: v.sym.kind as Symmetry['kind'], n: Math.round(num(v.sym.n, 2, 16, 6)) } } : {}),
  };
}

function normalizePlayback(v: Record<string, unknown>): PaintPlayback {
  const d = DEFAULT_PLAYBACK;
  return {
    stagger: v.stagger !== false,
    order: SEQUENCE_ORDERS.some((o) => o.id === v.order) ? (v.order as PaintPlayback['order']) : d.order,
    gapBeats: num(v.gapBeats, 0, 16, d.gapBeats),
    loop: LOOP_MODES.some((o) => o.id === v.loop) ? (v.loop as PaintPlayback['loop']) : d.loop,
    holdBeats: num(v.holdBeats, 0, 32, d.holdBeats),
    seed: Math.round(num(v.seed, 0, 1e9, d.seed)),
  };
}

export function normalizePaintDoc(v: unknown): PaintDoc | null {
  if (!isObj(v) || v.format !== 'ghost-arcade-painting') return null;
  const bg = Array.isArray(v.background) ? v.background : [];
  const layers = (Array.isArray(v.layers) ? v.layers : []).slice(0, PAINT_CAPS.layers).filter(isObj).map((l, i): PaintLayer => ({
    id: str(l.id, paintId('layer')), name: str(l.name, `Layer ${i + 1}`), visible: l.visible !== false, opacity: num(l.opacity, 0, 1, 1),
    blend: (BLENDS as readonly unknown[]).includes(l.blend) ? (l.blend as LayerBlend) : 'normal',
    strokes: (Array.isArray(l.strokes) ? l.strokes : []).slice(0, PAINT_CAPS.strokesPerLayer).map(normalizeStroke).filter((s): s is Stroke => !!s),
    ...(l.alphaLock === true ? { alphaLock: true } : {}),
    ...(l.clip === true && i > 0 ? { clip: true } : {}),
  }));
  return {
    format: 'ghost-arcade-painting', version: 1, id: str(v.id, paintId('paint')), name: str(v.name, 'Painting'),
    width: Math.round(num(v.width, 64, 8192, 1920)), height: Math.round(num(v.height, 64, 8192, 1080)),
    background: [num(bg[0], 0, 1, 0), num(bg[1], 0, 1, 0), num(bg[2], 0, 1, 0), num(bg[3], 0, 1, 0)],
    layers: layers.length ? layers : [newLayer()],
    ...(isObj(v.playback) ? { playback: normalizePlayback(v.playback) } : {}),
    ...(typeof v.audioReact === 'number' && v.audioReact > 0 ? { audioReact: num(v.audioReact, 0, 1, 0) } : {}),
    ...(isObj(v.reference) ? { reference: {
      visible: v.reference.visible !== false, opacity: num(v.reference.opacity, 0.05, 1, 0.5),
      mode: v.reference.mode === 'over' ? 'over' as const : 'behind' as const, fit: v.reference.fit === 'contain' ? 'contain' as const : 'cover' as const,
    } } : {}),
  };
}

/** True when any visible stroke moves (the renderer then draws every frame instead of once). */
export const docAnimates = (doc: PaintDoc) => doc.layers.some((l) => l.visible && l.strokes.some((s) => s.anim !== 'none'));
