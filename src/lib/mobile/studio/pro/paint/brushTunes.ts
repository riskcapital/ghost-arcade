/**
 * The painter's own brush settings, per brush, kept on this iPad (and on every stroke painted with
 * them), and the rows of the brush settings sheet.
 */
import { BRUSHES, normalizeTune, TUNE_RANGES, type BrushTune } from './brushes';

const TUNES = 'ga-pro-brush-tunes-v1';

export function loadTunes(): Record<string, BrushTune> {
  try {
    const raw = JSON.parse(localStorage.getItem(TUNES) ?? '{}');
    const out: Record<string, BrushTune> = {};
    for (const b of BRUSHES) { const t = normalizeTune(raw?.[b.id], b); if (t) out[b.id] = t; }
    return out;
  } catch { return {}; }
}

export function saveTunes(t: Record<string, BrushTune>) {
  try { localStorage.setItem(TUNES, JSON.stringify(t)); } catch { /* settings stay for this session */ }
}

// The pressure curve slider: 0..1 ↔ curve 0.3..3 (log), left soft, right firm.
const CURVE = TUNE_RANGES.curve;
export const curveToSlider = (c: number) => Math.log(c / CURVE[0]) / Math.log(CURVE[1] / CURVE[0]);
export const sliderToCurve = (v: number) => CURVE[0] * Math.pow(CURVE[1] / CURVE[0], v);
export const curvePath = (c: number) => Array.from({ length: 21 }, (_, i) => { const x = i / 20; return `${i ? 'L' : 'M'}${(x * 100).toFixed(1)},${(100 - Math.pow(x, c) * 100).toFixed(1)}`; }).join('');

export type TuneRow = { k: keyof BrushTune; name: string; hint: string; show: (v: number) => string };
export const TUNE_ROWS: TuneRow[] = [
  { k: 'smoothing', name: 'Streamline', hint: 'Steadies the line behind the Pencil', show: (v) => `${Math.round(v * 100)}%` },
  { k: 'spacing', name: 'Spacing', hint: 'Gap between dabs; wide spacing makes dotted lines', show: (v) => `${Math.round(v * 100)}%` },
  { k: 'taper', name: 'Taper', hint: 'Thin ends at the start and finish', show: (v) => `${Math.round(v * 200)}%` },
  { k: 'lightSize', name: 'Light touch: size', hint: 'How big a stroke is at the lightest pressure', show: (v) => `${Math.round(v * 100)}%` },
  { k: 'lightOpacity', name: 'Light touch: opacity', hint: 'How strong a stroke is at the lightest pressure', show: (v) => `${Math.round(v * 100)}%` },
  { k: 'tiltSize', name: 'Tilt shading', hint: 'Lay the Pencil flat for a broader mark', show: (v) => `×${(1 + v).toFixed(1)}` },
  { k: 'jitterSize', name: 'Size jitter', hint: 'Each dab a different size', show: (v) => `${Math.round(v * 100)}%` },
  { k: 'scatter', name: 'Scatter', hint: 'Dabs thrown off the line', show: (v) => `${Math.round(v * 100)}%` },
];
