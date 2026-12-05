/**
 * Where the SVG layer's transform gizmo sits, and whether it shows. A UI
 * preference (kept on this computer), not part of the project.
 *
 * - `anchor: 'artwork'` puts the gizmo on the artwork's centre, where it
 *   follows the picture as it moves; `'corner'` keeps it in the canvas's
 *   bottom-right corner, out of the way of the picture.
 * - `visible: false` hides it; the SVG panel's Position section shows it
 *   again.
 */
import { writable } from 'svelte/store';
import { quadPoint } from '../utils/layerQuad';
import type { Point2D, WarpCorners } from '../types';

export type SvgGizmoPrefs = { visible: boolean; anchor: 'artwork' | 'corner' };

const KEY = 'ga.svgGizmo';
export const SVG_GIZMO_DEFAULTS: SvgGizmoPrefs = { visible: true, anchor: 'artwork' };

export function readSvgGizmoPrefs(raw: string | null): SvgGizmoPrefs {
  try {
    const v = raw ? JSON.parse(raw) : null;
    return {
      visible: typeof v?.visible === 'boolean' ? v.visible : SVG_GIZMO_DEFAULTS.visible,
      anchor: v?.anchor === 'corner' || v?.anchor === 'artwork' ? v.anchor : SVG_GIZMO_DEFAULTS.anchor,
    };
  } catch {
    return { ...SVG_GIZMO_DEFAULTS };
  }
}

function load(): SvgGizmoPrefs {
  try {
    return readSvgGizmoPrefs(typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null);
  } catch {
    return { ...SVG_GIZMO_DEFAULTS };
  }
}

export const svgGizmoPrefs = writable<SvgGizmoPrefs>(load());
svgGizmoPrefs.subscribe((value) => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the preference lasts this session only.
  }
});

/** The gizmo's bottom-right corner spot, as it has always been. */
export function svgGizmoCornerSpot(width: number, height: number): Point2D {
  return { x: Math.max(76, width - 112), y: Math.max(86, height - 104) };
}

/**
 * The artwork's centre on the canvas, in canvas pixels (y down). The SVG
 * is drawn centred in its layer and panned by half a layer per unit (pan
 * +1 puts the centre on the right / bottom edge), and the layer is pinned
 * by its corners (canvas space, y up). Kept inside the canvas with a margin
 * so the gizmo stays reachable when the picture is panned off screen.
 */
export function svgGizmoArtworkSpot(
  corners: WarpCorners,
  panX: number,
  panY: number,
  width: number,
  height: number,
  perspective = false,
): Point2D {
  const u = 0.5 + (Number.isFinite(panX) ? panX : 0) * 0.5;
  const v = 0.5 - (Number.isFinite(panY) ? panY : 0) * 0.5;
  const p = quadPoint(corners, u, v, perspective);
  const margin = 40;
  const clampTo = (value: number, size: number) =>
    size <= margin * 2 ? size / 2 : Math.max(margin, Math.min(size - margin, value));
  return { x: clampTo(p.x * width, width), y: clampTo((1 - p.y) * height, height) };
}
