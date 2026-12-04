// Lines traced from mapped layers. A traced line keeps a link to its layer
// and is rebuilt from that layer's outline when the layer is re-pinned, so
// lines drawn along a building's edges stay on them.
import type { Layer, Point2D, WarpCorners } from '../types';
import { layerSnapOutline } from '../utils/mappingSnap';
import { inverseCornerQuad } from '../utils/paintMask';
import { createDefaultPointClickLine, createLineElement, type LineElement, type LinesContent, type PointClickLine } from './types';

type OutlineLayer = Parameters<typeof layerSnapOutline>[0];

export interface LayerSides {
  /** The corners, in canvas units (y up). */
  corners: Point2D[];
  /** Each side from corner i to corner i+1 (the last side closes it), with every point along it. */
  sides: Point2D[][];
}

const near = (a: Point2D, b: Point2D) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/** A layer's outline split into its sides, or null if it has none to trace. */
export function layerSides(layer: OutlineLayer): LayerSides | null {
  const outline = layerSnapOutline(layer);
  if (!outline || outline.corners.length < 3) return null;
  const { corners, path } = outline;
  // Where each corner sits on the path (the path starts every side at its corner).
  const at: number[] = [];
  let from = 0;
  for (const c of corners) {
    let k = from;
    while (k < path.length && !near(path[k], c)) k++;
    if (k >= path.length) return null;
    at.push(k);
    from = k + 1;
  }
  const sides = corners.map((_, i) => {
    const start = at[i];
    const end = i + 1 < at.length ? at[i + 1] : path.length;
    const pts = path.slice(start, end).map((p) => ({ x: p.x, y: p.y }));
    pts.push({ ...corners[(i + 1) % corners.length] });
    return pts;
  });
  return { corners: corners.map((p) => ({ ...p })), sides };
}

const IDENTITY: WarpCorners = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 } };

function isIdentity(c: WarpCorners | undefined): boolean {
  if (!c) return true;
  return (Object.keys(IDENTITY) as (keyof WarpCorners)[]).every((k) => Math.abs(c[k].x - IDENTITY[k].x) < 1e-6 && Math.abs(c[k].y - IDENTITY[k].y) < 1e-6);
}

/** Canvas point -> where it is in the lines layer's own picture (its corner pin undone). */
export function canvasToLinesLayer(p: Point2D, linesCorners: WarpCorners | undefined): Point2D {
  if (isIdentity(linesCorners)) return p;
  const uv = inverseCornerQuad(p, linesCorners!);
  return uv ? { x: uv.x, y: 1 - uv.y } : p;
}

/** The shape a link asks for, or null if its layer has no such side. */
export function linkedShape(link: NonNullable<LineElement['link']>, sides: LayerSides, linesCorners?: WarpCorners): PointClickLine | null {
  const map = (p: Point2D) => canvasToLinesLayer(p, linesCorners);
  if (link.edge === 'outline') {
    const points: Point2D[] = [];
    const corners: number[] = [];
    for (const side of sides.sides) {
      corners.push(points.length);
      points.push(...side.slice(0, -1).map(map));
    }
    return { ...createDefaultPointClickLine(points), closed: true, cornerStyle: 'sharp', corners };
  }
  const side = sides.sides[link.edge];
  if (!side) return null;
  return { ...createDefaultPointClickLine(side.map(map)), closed: false, cornerStyle: 'sharp', corners: [0] };
}

export type TraceMode = 'edges' | 'outline';

/** New lines traced from `layers`: one per side, or one closed outline per layer. */
export function traceLayers(layers: OutlineLayer[], mode: TraceMode, linesCorners?: WarpCorners, follow = true): LineElement[] {
  const out: LineElement[] = [];
  for (const layer of layers) {
    const sides = layerSides(layer);
    if (!sides) continue;
    const name = (layer as Partial<Layer>).name ?? 'Layer';
    const links: NonNullable<LineElement['link']>[] = mode === 'outline'
      ? [{ layerId: layer.id, edge: 'outline' }]
      : sides.sides.map((_, i) => ({ layerId: layer.id, edge: i }));
    for (const link of links) {
      const shape = linkedShape(link, sides, linesCorners);
      if (!shape) continue;
      const el = createLineElement(shape);
      el.name = link.edge === 'outline' ? `${name} outline` : `${name} edge ${(link.edge as number) + 1}`;
      el.group = name;
      if (follow) el.link = link;
      out.push(el);
    }
  }
  return out;
}

function samePoints(a: readonly Point2D[], b: readonly Point2D[]): boolean {
  return a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i].x) < 1e-7 && Math.abs(p.y - b[i].y) < 1e-7);
}

/**
 * Linked lines brought up to date with their layers. Returns the new content,
 * or null when nothing moved. A line whose layer is gone keeps its last shape.
 */
export function refreshLinkedLines(content: LinesContent, layers: readonly OutlineLayer[], linesCorners?: WarpCorners): LinesContent | null {
  if (!content.elements.some((e) => e.link)) return null;
  const byId = new Map(layers.map((l) => [l.id, l]));
  const sidesCache = new Map<string, LayerSides | null>();
  let changed = false;
  const elements = content.elements.map((el) => {
    if (!el.link) return el;
    const layer = byId.get(el.link.layerId);
    if (!layer) return el;
    if (!sidesCache.has(layer.id)) sidesCache.set(layer.id, layerSides(layer));
    const sides = sidesCache.get(layer.id);
    if (!sides) return el;
    const shape = linkedShape(el.link, sides, linesCorners);
    if (!shape || el.shape.type !== 'pointClick') return el;
    if (samePoints(el.shape.points, shape.points)) return el;
    changed = true;
    // Keep the user's corner style and Closed on the traced points.
    return { ...el, shape: { ...el.shape, points: shape.points, corners: shape.corners } };
  });
  return changed ? { ...content, elements } : null;
}

/** Every lines layer with linked lines, refreshed: [layerId, new content] pairs. */
export function linkedLinesUpdates(layers: readonly Layer[]): Array<[string, LinesContent]> {
  const out: Array<[string, LinesContent]> = [];
  for (const layer of layers) {
    if (layer.type !== 'lines' || !layer.linesContent) continue;
    const next = refreshLinkedLines(layer.linesContent, layers as unknown as OutlineLayer[], layer.corners);
    if (next) out.push([layer.id, next]);
  }
  return out;
}

/** Lines that trace layer edges follow those layers as this frame shows
 *  them, so corners moved by keyframes, the Timeline or live values carry
 *  their lines along (the stored lines follow only stored corners). Only
 *  this frame's copies change; nothing is written back. */
export function followLinkedLines(layers: Layer[]): Layer[] {
  if (!layers.some((l) => l.type === 'lines' && l.linesContent?.elements.some((e) => e.link))) return layers;
  const updates = linkedLinesUpdates(layers);
  if (!updates.length) return layers;
  const byId = new Map(updates);
  return layers.map((l) => (byId.has(l.id) ? { ...l, linesContent: byId.get(l.id)! } : l));
}

/** Keeps linked lines on their layers while the app runs. Returns a stop function. */
export function startLinkedLinesSync(store: {
  subscribe: (fn: (p: { layers: Layer[] }) => void) => () => void;
  updateLayer: (id: string, updates: Partial<Layer>, options?: { history?: boolean }) => void;
}): () => void {
  let busy = false;
  let lastLayers: Layer[] | null = null;
  return store.subscribe((p) => {
    if (busy || p.layers === lastLayers) return;
    lastLayers = p.layers;
    const updates = linkedLinesUpdates(p.layers);
    if (!updates.length) return;
    busy = true;
    try {
      for (const [id, linesContent] of updates) store.updateLayer(id, { linesContent }, { history: false });
    } finally {
      busy = false;
    }
  });
}
