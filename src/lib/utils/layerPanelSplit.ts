/**
 * How the left panel shares its height between the Layers list and the
 * Properties inspector.
 *
 * Normally the two sit one above the other with a draggable divider whose
 * spot is kept between sessions. When a bottom tray (or a large interface
 * size) leaves too little room for both to be usable, the panel becomes an
 * accordion: one of the two is open and the other folds to its title bar.
 */

/** Space kept for the layer rows: two and a half rows, so a third is clearly there. */
export const LAYERS_LIST_MIN = 96;
/** The least height the Properties inspector is useful at. */
export const PROPERTIES_MIN = 150;
/** The divider's own height. */
export const SPLITTER_H = 6;
export const DEFAULT_SPLIT = 0.5;

export type SplitFocus = 'layers' | 'properties';

export interface SplitLayout {
  /** Too little room for both: one is open, the other folds to its title bar. */
  tight: boolean;
  /** Height of the Layers section (header + list) when not tight. */
  layersPx: number;
}

/** Keep a stored or dragged ratio inside the range the panel can honour. */
export function clampRatio(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SPLIT;
  return Math.max(0.1, Math.min(0.9, n));
}

/**
 * @param panelH   the whole panel's height
 * @param chromeH  the Layers section's fixed rows (title, Composition, selection bar)
 * @param ratio    the Layers section's share of the room above and below the divider
 */
export function splitLayout(panelH: number, chromeH: number, ratio: number): SplitLayout {
  const avail = Math.max(0, panelH - SPLITTER_H);
  const layersMin = chromeH + LAYERS_LIST_MIN;
  if (avail < layersMin + PROPERTIES_MIN) return { tight: true, layersPx: avail };
  const want = Math.round(clampRatio(ratio) * avail);
  return { tight: false, layersPx: Math.max(layersMin, Math.min(avail - PROPERTIES_MIN, want)) };
}

/** The ratio a divider dragged to `y` (from the panel's top) stands for. */
export function ratioAt(y: number, panelH: number): number {
  const avail = Math.max(1, panelH - SPLITTER_H);
  return clampRatio((y - SPLITTER_H / 2) / avail);
}

const RATIO_KEY = 'ghostarcade-layer-panel-split';
const FOCUS_KEY = 'ghostarcade-layer-panel-focus';

export function loadSplitRatio(): number {
  try {
    const saved = localStorage.getItem(RATIO_KEY);
    return saved === null ? DEFAULT_SPLIT : clampRatio(saved);
  } catch {
    return DEFAULT_SPLIT;
  }
}

export function saveSplitRatio(ratio: number): void {
  try { localStorage.setItem(RATIO_KEY, String(clampRatio(ratio))); } catch { /* optional storage */ }
}

export function loadSplitFocus(): SplitFocus {
  try {
    return localStorage.getItem(FOCUS_KEY) === 'properties' ? 'properties' : 'layers';
  } catch {
    return 'layers';
  }
}

export function saveSplitFocus(focus: SplitFocus): void {
  try { localStorage.setItem(FOCUS_KEY, focus); } catch { /* optional storage */ }
}
