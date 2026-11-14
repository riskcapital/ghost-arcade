/**
 * Regions of the iPad pro workspace for a window size. One function decides, so the component, its
 * CSS and the tests agree on what goes where. Sizes are CSS pixels (points) of the app window.
 *
 * Landscape (the main way to work): surfaces list on the left, the picture in the middle with the
 * library under it, the inspector on the right. Portrait: the picture across the full width with
 * the library under it, the inspector below that, and the surfaces list sliding in from the left.
 */

export type ProSize = '11' | '13';

export type ProRegions = {
  orientation: 'landscape' | 'portrait';
  /** Which iPad class the window is closest to (11-inch: 1194 × 834, 13-inch: 1376 × 1032). */
  size: ProSize;
  /** Width of the left panel, or 0 when the list slides over the picture (portrait). */
  left: number;
  /** Width of the inspector beside the picture, or 0 when it sits under the picture (portrait). */
  inspector: number;
  /** One row of pictures (11-inch) or a two-row drawer with search (13-inch). */
  library: 'strip' | 'drawer';
  /** Inspector tabs: four on the 11-inch (Shape, Content, Mask, Look); Shape and Content share one on the 13-inch. */
  tabs: 'four' | 'three';
};

export const TOP_BAR = 48;
export const STATUS_BAR = 26;

/** The long side from which a window counts as a 13-inch iPad. */
const THIRTEEN = 1300;

export function proRegions(width: number, height: number): ProRegions {
  const w = Math.max(0, Math.round(width)),
    h = Math.max(0, Math.round(height));
  const landscape = w > h;
  const size: ProSize = Math.max(w, h) >= THIRTEEN ? '13' : '11';
  if (!landscape) return { orientation: 'portrait', size, left: 0, inspector: 0, library: size === '13' ? 'drawer' : 'strip', tabs: 'four' };
  // A window narrower than a full-screen 11-inch (Stage Manager) keeps the 11-inch column widths.
  return {
    orientation: 'landscape',
    size,
    left: size === '13' ? 300 : 260,
    inspector: size === '13' ? 340 : 300,
    library: size === '13' ? 'drawer' : 'strip',
    tabs: size === '13' ? 'three' : 'four',
  };
}

/** The picture's size inside a box (16:9 program, letterboxed to fit). */
export function fitProgram(boxWidth: number, boxHeight: number, aspect = 16 / 9): { width: number; height: number } {
  const w = Math.max(0, boxWidth),
    h = Math.max(0, boxHeight);
  if (!w || !h) return { width: 0, height: 0 };
  return w / h > aspect ? { width: Math.round(h * aspect), height: Math.round(h) } : { width: Math.round(w), height: Math.round(w / aspect) };
}
