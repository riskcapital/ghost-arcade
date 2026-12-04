import type { Layer, Point2D, WarpCorners } from '../types';

/**
 * Mapping precision helpers that look across layers.
 *
 * Shared corners: two surfaces built against one architectural corner
 * usually have a corner each snapped onto the same spot. Dragging one of
 * them used to tear the seam open; with linked corners on, every other
 * corner sitting on that spot moves with it.
 *
 * Layers here: the stack of surfaces under one point, topmost first, so an
 * overlapped surface can be picked without hiding the ones above it.
 *
 * Corners are in canvas units (0..1, y up). Distances are measured in
 * output pixels, so "the same spot" means the same pixel at any aspect.
 */

export type CornerKey = keyof WarpCorners;
export interface CornerRef {
  layerId: string;
  corner: CornerKey;
}

export const CORNER_KEYS: readonly CornerKey[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

/** Corners closer than this (output pixels) count as one shared corner. */
export const SHARED_CORNER_TOLERANCE_PX = 1.5;

type SeamLayer = Pick<Layer, 'id' | 'visible' | 'locked' | 'corners'> &
  Partial<Pick<Layer, 'warpMode' | 'type'>>;

/** Layers whose four corners are drawn and can be dragged as corners. */
function hasCornerHandles(layer: SeamLayer): boolean {
  return !!layer.corners && layer.warpMode !== 'mesh' && layer.type !== 'group';
}

function pixelDistance(a: Point2D, b: Point2D, width: number, height: number): number {
  return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
}

/**
 * The other corners sitting on the same spot as `layerId`'s `corner`, on
 * visible, unlocked layers that are edited by their corners. `exclude`
 * leaves out layers that move anyway (the rest of a multi-selection).
 */
export function sharedCornerRefs(
  layers: readonly SeamLayer[],
  layerId: string,
  corner: CornerKey,
  width: number,
  height: number,
  exclude: ReadonlySet<string> = new Set(),
  tolerancePx = SHARED_CORNER_TOLERANCE_PX,
): CornerRef[] {
  const owner = layers.find((l) => l.id === layerId);
  const at = owner?.corners?.[corner];
  if (!at || width <= 0 || height <= 0) return [];
  const out: CornerRef[] = [];
  for (const layer of layers) {
    if (layer.id === layerId || exclude.has(layer.id)) continue;
    if (!layer.visible || layer.locked || !hasCornerHandles(layer)) continue;
    let best: CornerKey | null = null;
    let bestDist = tolerancePx;
    for (const key of CORNER_KEYS) {
      const d = pixelDistance(layer.corners[key], at, width, height);
      if (d <= bestDist) {
        best = key;
        bestDist = d;
      }
    }
    if (best) out.push({ layerId: layer.id, corner: best });
  }
  return out;
}

/** Every shared corner moved onto `point`, as per-layer corner sets ready
 *  for project.setCornersBatch. */
export function moveSharedCorners(
  layers: readonly SeamLayer[],
  refs: readonly CornerRef[],
  point: Point2D,
): Map<string, WarpCorners> {
  const out = new Map<string, WarpCorners>();
  for (const ref of refs) {
    const layer = layers.find((l) => l.id === ref.layerId);
    if (!layer?.corners) continue;
    const corners = out.get(ref.layerId) ?? { ...layer.corners };
    corners[ref.corner] = { x: point.x, y: point.y };
    out.set(ref.layerId, corners);
  }
  return out;
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function pointInTriangle(p: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
  const d1 = cross(a, b, p);
  const d2 = cross(b, c, p);
  const d3 = cross(c, a, p);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

export function pointInCorners(p: Point2D, c: WarpCorners): boolean {
  return pointInTriangle(p, c.topLeft, c.topRight, c.bottomRight)
    || pointInTriangle(p, c.topLeft, c.bottomRight, c.bottomLeft);
}

/**
 * The visible surfaces whose quad covers `point`, topmost first (layers[0]
 * draws on top). Locked layers are listed too, so they can be found and
 * unlocked; groups are not surfaces and are left out.
 */
export function layersAtPoint<T extends SeamLayer & Pick<Layer, 'name'>>(
  layers: readonly T[],
  point: Point2D,
): T[] {
  return layers.filter((layer) => layer.visible && layer.type !== 'group' && !!layer.corners && pointInCorners(point, layer.corners));
}

/**
 * A corner of `layerId` moved from `before` to `after` (an arrow-key nudge):
 * the rest of the corner group moves by the same amount, and with `link`
 * every other surface's corner that sat on a moved corner goes to where it
 * landed. Returns the new corners per layer, `layerId` included.
 */
export function followCornerMove(
  layers: readonly SeamLayer[],
  layerId: string,
  corner: CornerKey,
  before: WarpCorners,
  after: WarpCorners,
  group: readonly CornerKey[],
  link: boolean,
  width: number,
  height: number,
  exclude: ReadonlySet<string> = new Set(),
): Map<string, WarpCorners> {
  const dx = after[corner].x - before[corner].x;
  const dy = after[corner].y - before[corner].y;
  const own: WarpCorners = { ...after };
  const moved: CornerKey[] = [corner];
  if (group.includes(corner)) {
    for (const other of group) {
      if (other === corner) continue;
      own[other] = { x: before[other].x + dx, y: before[other].y + dy };
      moved.push(other);
    }
  }
  const out = new Map<string, WarpCorners>([[layerId, own]]);
  if (!link) return out;
  // Shared corners are found where the corners were before the move.
  const beforeLayers = layers.map((l) => (l.id === layerId ? { ...l, corners: before } : l));
  const skip = new Set(exclude);
  skip.add(layerId);
  for (const c of moved) {
    for (const ref of sharedCornerRefs(beforeLayers, layerId, c, width, height, skip)) {
      const target = layers.find((l) => l.id === ref.layerId);
      if (!target) continue;
      const next = out.get(ref.layerId) ?? { ...target.corners };
      next[ref.corner] = { ...own[c] };
      out.set(ref.layerId, next);
    }
  }
  return out;
}
