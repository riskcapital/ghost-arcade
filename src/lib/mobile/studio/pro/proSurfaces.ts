/**
 * Surface edits and list helpers for the iPad pro workspace: the grouped surfaces list, and the
 * edits the keyboard and the context menu make. Built on the 1.2 mapping functions, so a surface
 * edited here is the same as one edited on the iPhone.
 */
import { maxSurfaces, type Point, type Surface } from '../model';
import { duplicateSurface, nudge, pointAt, pruneWelds, reorderSurfaces, weldCount } from '../mapping/edit';
import { kindLabel } from '../mapping/surfaceKinds';

/** Surfaces in one set: 16, or the device tier's limit in Ghost Arcade Pro (model.ts maxSurfaces). */
export const MAX_SURFACES = 16;
export { maxSurfaces };

export type SurfaceListEntry =
  | { kind: 'surface'; index: number }
  | { kind: 'group'; id: string; name: string; indices: number[] };

/**
 * The surfaces list, in drawing order (the first is drawn first, as numbered on the canvas). Grouped
 * surfaces sit together under one row named after the group's place, where its first member is.
 */
export function surfaceList(surfaces: Surface[]): SurfaceListEntry[] {
  const out: SurfaceListEntry[] = [];
  const seen = new Map<string, Extract<SurfaceListEntry, { kind: 'group' }>>();
  surfaces.forEach((s, index) => {
    if (!s.group) {
      out.push({ kind: 'surface', index });
      return;
    }
    const known = seen.get(s.group);
    if (known) {
      known.indices.push(index);
      return;
    }
    const group = { kind: 'group' as const, id: s.group, name: `Group ${seen.size + 1}`, indices: [index] };
    seen.set(s.group, group);
    out.push(group);
  });
  // A "group" of one (the others were deleted) is just that surface.
  return out.map((e) => (e.kind === 'group' && e.indices.length < 2 ? { kind: 'surface', index: e.indices[0] } : e));
}

/** The second line of a surface's row: its kind and what marks it. */
export function surfaceDetail(surfaces: Surface[], index: number): string {
  const s = surfaces[index];
  if (!s) return '';
  const marks = [kindLabel(s)];
  const masks = s.masks?.length ?? 0;
  if (masks) marks.push(masks === 1 ? '1 mask' : `${masks} masks`);
  if (weldCount(surfaces, index)) marks.push('welded');
  return marks.join(' · ');
}

/** A copy of the surface just above it in the list, selected. Null when the set is full. */
export function duplicateAt(surfaces: Surface[], index: number): { surfaces: Surface[]; index: number } | null {
  const s = surfaces[index];
  if (!s || surfaces.length >= maxSurfaces()) return null;
  const next = [...surfaces.slice(0, index + 1), duplicateSurface(s), ...surfaces.slice(index + 1)];
  return { surfaces: next, index: index + 1 };
}

/** The set without surface `index`, and which surface to select next. */
export function removeAt(surfaces: Surface[], index: number): { surfaces: Surface[]; index: number } {
  if (!surfaces[index]) return { surfaces, index: Math.max(0, Math.min(index, surfaces.length - 1)) };
  return { surfaces: pruneWelds(surfaces.filter((_, i) => i !== index)), index: Math.max(0, index - 1) };
}

/** Move a surface up or down the drawing order; the moved surface stays selected. */
export function moveAt(surfaces: Surface[], index: number, by: number): { surfaces: Surface[]; index: number } {
  const to = index + by;
  if (to < 0 || to >= surfaces.length) return { surfaces, index };
  return { surfaces: reorderSurfaces(surfaces, index, to), index: to };
}

/** The next (or previous) surface, wrapping round. */
export function cycleIndex(index: number, count: number, step: 1 | -1): number {
  if (count <= 0) return 0;
  return (((index + step) % count) + count) % count;
}

type Basis = { width: number; height: number };

/** Nudge by output pixels (the keyboard's units) instead of fractions of the output. */
export function nudgePixels(surfaces: Surface[], index: number, point: number, dx: number, dy: number, basis: Basis, selection: number[] = []): Surface[] {
  const s = surfaces[index];
  if (!s || (s.locked && selection.length < 2)) return surfaces;
  return nudge(surfaces, index, point, dx / basis.width, dy / basis.height, selection);
}

/** Put a point at exact output pixels (the X and Y fields). Welded neighbours follow, as when dragged. */
export function placePoint(surfaces: Surface[], index: number, point: number, to: Partial<Point>, basis: Basis): Surface[] {
  const s = surfaces[index];
  const at = pointAt(s, point);
  if (!s || !at || s.locked) return surfaces;
  const x = to.x === undefined || !Number.isFinite(to.x) ? at.x : to.x / basis.width;
  const y = to.y === undefined || !Number.isFinite(to.y) ? at.y : to.y / basis.height;
  if (Math.abs(x - at.x) < 1e-9 && Math.abs(y - at.y) < 1e-9) return surfaces;
  return nudge(surfaces, index, point, x - at.x, y - at.y);
}
