/**
 * Goo on the layer: every setting worth playing live, as layer controls.
 *
 * These are scene settings (the render core reads them from the producer),
 * so they cost none of the 16 kernel slots, and they modulate like any
 * layer parameter. A setting the Studio already publishes as a kernel
 * control (an Expose or Color Control wired to it) is left to that control;
 * a setting hidden in the node's layer-control preferences is left out, and
 * a label there renames it.
 */
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';
import type { GooDecl, Ref } from './schema';

export const GOO_FINISH_OPTIONS: Array<[string, string]> = [
  ['milk', 'Milk'], ['gloss', 'Gloss paint'], ['chrome', 'Chrome'], ['iridescent', 'Iridescent'], ['glass', 'Glass'], ['glow', 'Glow'],
];
export const GOO_MOTION_OPTIONS: Array<[string, string]> = [['cloud', 'Drifting cloud'], ['vortex', 'Vortex'], ['tendrils', 'Tendrils']];
export const GOO_BACKGROUND_OPTIONS: Array<[string, string]> = [['stage', 'Stage'], ['sweep', 'Studio sweep'], ['transparent', 'Transparent']];
export const GOO_CENTRE_OPTIONS: Array<[string, string]> = [
  ['none', 'None'], ['sphere', 'Sphere'], ['mirrorBall', 'Mirror ball'], ['blob', 'Liquid blob'],
  ['crystal', 'Crystal'], ['knot', 'Torus knot'], ['gyroid', 'Gyroid orb'], ['star', 'Star'],
  ['cycle', 'Shape cycle'], ['atom', 'Atom'],
];
export const GOO_CENTRE_FINISH_OPTIONS: Array<[string, string]> = [
  ['auto', 'As designed'], ['mirror', 'Mirror'], ['gold', 'Gold'], ['lacquer', 'Black lacquer'], ['pearl', 'Pearl'],
  ['glass', 'Glass'], ['iridescent', 'Iridescent'], ['goo', 'Goo colors'],
];

type Group = 'Goo look' | 'Goo shape' | 'Goo motion' | 'Balls' | 'Background' | 'Center object';
type Show = Record<string, string[]>;
interface NumberRow { key: string; label: string; group: Group; min: number; max: number; def: number; step?: number; show?: Show }
interface ColorRow { key: string; label: string; group: Group; def: [number, number, number]; show?: Show }
interface SelectRow { key: string; label: string; group: Group; options: Array<[string, string]>; def: string; show?: Show }

const CENTRE_ON: Show = { goo_centre: GOO_CENTRE_OPTIONS.map(([v]) => v).filter((v) => v !== 'none') };
const SWEEP: Show = { goo_background: ['sweep'] };

/** The settings the layer shows, in panel order (groups appear in this order). */
export const GOO_SELECTS: SelectRow[] = [
  { key: 'finish', label: 'Finish', group: 'Goo look', options: GOO_FINISH_OPTIONS, def: 'milk' },
  { key: 'motion', label: 'Motion', group: 'Goo motion', options: GOO_MOTION_OPTIONS, def: 'cloud' },
  { key: 'background', label: 'Background', group: 'Background', options: GOO_BACKGROUND_OPTIONS, def: 'stage' },
  { key: 'centre', label: 'Object', group: 'Center object', options: GOO_CENTRE_OPTIONS, def: 'none' },
  { key: 'centreFinish', label: 'Finish', group: 'Center object', options: GOO_CENTRE_FINISH_OPTIONS, def: 'auto', show: CENTRE_ON },
];
export const GOO_COLOR_ROWS: ColorRow[] = [
  { key: 'colorA', label: 'Color A', group: 'Goo look', def: [245, 92, 172] },
  { key: 'colorB', label: 'Color B', group: 'Goo look', def: [72, 150, 255] },
  { key: 'beadColor', label: 'Ball color', group: 'Balls', def: [70, 165, 180] },
  { key: 'backdropTop', label: 'Top color', group: 'Background', def: [190, 200, 215], show: SWEEP },
  { key: 'backdropLow', label: 'Bottom color', group: 'Background', def: [90, 100, 120], show: SWEEP },
  { key: 'centreColor', label: 'Color', group: 'Center object', def: [255, 255, 255], show: CENTRE_ON },
];
export const GOO_NUMBER_ROWS: NumberRow[] = [
  { key: 'swirl', label: 'Marbling', group: 'Goo look', min: 0, max: 3, def: 0.6 },
  { key: 'swirlScale', label: 'Marbling scale', group: 'Goo look', min: 0.1, max: 8, def: 1.6 },
  { key: 'roughness', label: 'Roughness', group: 'Goo look', min: 0.01, max: 1, def: 0.08 },
  { key: 'glow', label: 'Glow', group: 'Goo look', min: 0, max: 8, def: 0 },
  { key: 'ior', label: 'Glass bend', group: 'Goo look', min: 1, max: 2.5, def: 1.33, show: { goo_finish: ['glass'] } },
  { key: 'count', label: 'Blobs', group: 'Goo shape', min: 4, max: 256, def: 72, step: 1 },
  { key: 'sizeMax', label: 'Largest (m)', group: 'Goo shape', min: 0.02, max: 1, def: 0.22, step: 0.005 },
  { key: 'sizeMin', label: 'Smallest (m)', group: 'Goo shape', min: 0.01, max: 0.5, def: 0.05, step: 0.005 },
  { key: 'stretch', label: 'Strand length', group: 'Goo shape', min: 0, max: 1.5, def: 0.35 },
  { key: 'tip', label: 'Strand tip', group: 'Goo shape', min: 0.02, max: 1, def: 0.12 },
  { key: 'flatten', label: 'Sheets', group: 'Goo shape', min: 0, max: 1, def: 0 },
  { key: 'merge', label: 'Merge', group: 'Goo shape', min: 0.01, max: 0.5, def: 0.12, step: 0.005 },
  { key: 'wobble', label: 'Wobble', group: 'Goo shape', min: 0, max: 2, def: 0.6 },
  { key: 'cohesion', label: 'Clumping', group: 'Goo shape', min: 0, max: 6, def: 0.9 },
  { key: 'speed', label: 'Speed', group: 'Goo motion', min: 0, max: 4, def: 1 },
  { key: 'flow', label: 'Current', group: 'Goo motion', min: 0, max: 6, def: 1.2 },
  { key: 'flowScale', label: 'Current scale', group: 'Goo motion', min: 0.1, max: 6, def: 1.3 },
  { key: 'spread', label: 'Spread (m)', group: 'Goo motion', min: 0.2, max: 4, def: 1.1 },
  { key: 'vortexWidth', label: 'Vortex width', group: 'Goo motion', min: 0.2, max: 3, def: 1, show: { goo_motion: ['vortex'] } },
  { key: 'gravity', label: 'Gravity (m/s²)', group: 'Goo motion', min: -20, max: 20, def: 0 },
  { key: 'drag', label: 'Drag', group: 'Goo motion', min: 0, max: 8, def: 0.9 },
  { key: 'splash', label: 'Beat splash', group: 'Goo motion', min: 0, max: 12, def: 3 },
  { key: 'react', label: 'Kick reaction', group: 'Goo motion', min: 0, max: 2, def: 0.6 },
  // `beads` is a share of the blobs; the layer shows it as a number of balls.
  { key: 'beads', label: 'Balls', group: 'Balls', min: 0, max: 1, def: 0, step: 1 },
  { key: 'beadSize', label: 'Ball size', group: 'Balls', min: 0.2, max: 5, def: 1.3 },
  { key: 'beadVariety', label: 'Size variety', group: 'Balls', min: 0, max: 1, def: 0 },
  { key: 'beadMetal', label: 'Metal balls', group: 'Balls', min: 0, max: 1, def: 0.5 },
  { key: 'backdrop', label: 'Brightness', group: 'Background', min: 0, max: 4, def: 1, show: SWEEP },
  { key: 'centreSize', label: 'Size (m)', group: 'Center object', min: 0.05, max: 3, def: 0.55, show: CENTRE_ON },
  { key: 'centreHeight', label: 'Height (m)', group: 'Center object', min: -2, max: 3, def: 0, show: CENTRE_ON },
  { key: 'centreSpin', label: 'Spin', group: 'Center object', min: -6, max: 6, def: 0.3, show: CENTRE_ON },
  { key: 'centreReact', label: 'Beat response', group: 'Center object', min: 0, max: 2, def: 0.8, show: CENTRE_ON },
  { key: 'centreGlow', label: 'Glow', group: 'Center object', min: 0, max: 8, def: 0, show: CENTRE_ON },
];

/** The Goo's layer sections, in panel order. */
export const GOO_GROUP_ORDER: Group[] = ['Goo look', 'Goo shape', 'Goo motion', 'Balls', 'Background', 'Center object'];
const GROUP_ORDER = GOO_GROUP_ORDER;

const isRef = (v: unknown) => typeof v === 'string' && v.startsWith('$');
const toSrgb = (rgb: unknown, def: [number, number, number]): [number, number, number] => Array.isArray(rgb) && rgb.length >= 3
  ? [0, 1, 2].map((i) => Math.round(Math.pow(Math.min(1, Math.max(0, Number(rgb[i]) || 0)), 1 / 2.2) * 255)) as [number, number, number]
  : def;

/** The background a goo plays on: as set, or (older bundles) a sweep when it has one. */
export function gooBackground(g: GooDecl): string {
  return g.background ?? (Number(g.backdrop) > 0 ? 'sweep' : 'stage');
}

/** The Goo's layer controls (none for a manifest without goo). `taken`: keys already published as controls. */
export function gooStageControls(g: GooDecl | undefined, taken: Set<string>): ParamControl[] {
  if (!g) return [];
  const hide = new Set(g.layer?.hide ?? []);
  const labels = g.layer?.labels ?? {};
  const free = (key: string) => !hide.has(key) && !isRef(g[key]) && !taken.has('goo_' + key);
  const label = (key: string, fallback: string) => labels[key]?.trim().slice(0, 40) || fallback;
  const count = Math.max(1, Math.round(Number(isRef(g.count) ? 72 : g.count ?? 72)));
  const out: Array<ParamControl & { order: number }> = [];
  const order = (group: Group) => GROUP_ORDER.indexOf(group);
  const value = (key: string) => key === 'background' ? gooBackground(g) : g[key];
  for (const r of GOO_SELECTS) {
    if (!free(r.key)) continue;
    const v = value(r.key);
    out.push({ kind: 'select', key: 'goo_' + r.key, group: r.group, label: label(r.key, r.label), order: order(r.group),
      default: typeof v === 'string' && r.options.some(([o]) => o === v) ? v : r.def,
      options: r.options.map(([value, l]) => ({ value, label: l })), ...(r.show ? { showWhen: r.show } : {}) } as ParamControl & { order: number });
  }
  for (const r of GOO_COLOR_ROWS) {
    if (!free(r.key)) continue;
    out.push({ kind: 'color', key: 'goo_' + r.key, group: r.group, label: label(r.key, r.label), order: order(r.group),
      default: g[r.key] !== undefined ? toSrgb(g[r.key], r.def) : r.def, ...(r.show ? { showWhen: r.show } : {}) } as ParamControl & { order: number });
  }
  for (const r of GOO_NUMBER_ROWS) {
    if (!free(r.key)) continue;
    let def = Number(g[r.key] ?? r.def);
    if (!Number.isFinite(def)) def = r.def;
    let max = r.max;
    if (r.key === 'beads') {
      def = Math.round(def * count);
      max = count;
    }
    if (r.key === 'backdrop' && !(def > 0)) def = r.def;
    out.push({ kind: 'slider', key: 'goo_' + r.key, group: r.group, label: label(r.key, r.label), order: order(r.group),
      min: r.min, max, step: r.step ?? 0.01, default: Math.min(max, Math.max(r.min, def)), ...(r.show ? { showWhen: r.show } : {}) } as ParamControl & { order: number });
  }
  // Stable by group, then the table's order.
  return out.map((c, i) => ({ c, i })).sort((a, b) => a.c.order - b.c.order || a.i - b.i)
    .map(({ c }) => { const { order: _, ...rest } = c; return rest as ParamControl; });
}

/** Reads a goo setting's value for the producer. */
export interface GooReader {
  /** A kernel control's value (`$key`) or the literal. */
  resolve<T>(v: Ref<T> | undefined, fallback: T): T;
  /** A layer control's value, if the layer has that control. */
  layer(key: string): unknown;
}

/**
 * The goo producer's settings: each from its layer control when the layer
 * has one, from a kernel control when it follows one, or as authored.
 */
export function gooSettings(g: GooDecl, read: GooReader): Record<string, unknown> & { background: string } {
  const pick = (key: string, fallback: unknown) => {
    if (isRef(g[key])) return read.resolve(g[key] as Ref<unknown>, fallback);
    const live = read.layer('goo_' + key);
    if (live !== undefined) return live;
    return g[key] ?? fallback;
  };
  const out: Record<string, unknown> = {};
  for (const r of GOO_NUMBER_ROWS) {
    const v = Number(pick(r.key, r.def));
    if (Number.isFinite(v)) out[r.key] = v;
  }
  // The layer counts balls; the core takes a share of the blobs.
  const count = Math.max(1, Math.round(Number(out.count ?? 72)));
  if (!isRef(g.beads) && read.layer('goo_beads') !== undefined) out.beads = Math.min(1, Number(read.layer('goo_beads')) / count);
  for (const r of GOO_COLOR_ROWS) {
    const v = pick(r.key, undefined);
    if (Array.isArray(v)) out[r.key] = v;
  }
  for (const r of GOO_SELECTS) {
    const v = r.key === 'background' ? (read.layer('goo_background') ?? gooBackground(g)) : pick(r.key, r.def);
    out[r.key] = typeof v === 'string' && r.options.some(([o]) => o === v) ? v : r.def;
  }
  return out as Record<string, unknown> & { background: string };
}
