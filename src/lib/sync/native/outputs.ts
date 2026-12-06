// Output geometry: layer shapes and masks, crop, warp corners and meshes, screen masks, stage tint.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

import { get } from 'svelte/store';
import type { Layer, MeshWarpGrid } from '$lib/types';
import { meshGridHasTangents } from '$lib/utils/meshWarp';
import { nativePaintStroke } from '$lib/utils/paintMask';
import { project } from '$lib/stores/layers';
import { clampNumber, type NativeVec4, sigNum } from './shared';
import { quantizeNative } from './effects';

type NativeLayerShapeState = {
  shape: NativeVec4;
  shape2: NativeVec4;
  shapeMeta: NativeVec4;
  shapePoints: NativeVec4[];
  signature: string;
};

type NativeLayerMaskState = {
  info: NativeVec4;
  points: NativeVec4[];
  signature: string;
};

export type PresentPolicyProfile = 'vsync-live' | 'low-latency-safe' | 'low-latency-aggressive';

/** Screen FX colour chase tint as the core takes it; white = no tint. */
export function stageTintRgba(layer: Pick<Layer, '_stageTint'>): [number, number, number, number] {
  const t = layer._stageTint;
  if (!t) return [1, 1, 1, 1];
  const c = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);
  return [c(t[0]), c(t[1]), c(t[2]), 1];
}

export function stageTintSignature(layer: Layer): string {
  return layer._stageTint ? stageTintRgba(layer).slice(0, 3).map((v) => v.toFixed(3)).join(':') : 'none';
}

export function contentFitCode(value: Layer['contentFit']): number {
  if (value === 'fill') return 1;
  if (value === 'crop') return 2;
  return 0;
}

export function normalizedCropRegion(layer: Layer): { x: number; y: number; width: number; height: number } | null {
  const crop = layer.cropRegion;
  if (!crop) return null;
  const width = clampNumber(Number(crop.width), 0.001, 1);
  const height = clampNumber(Number(crop.height), 0.001, 1);
  const x = clampNumber(Number(crop.x), 0, 1 - width);
  const y = clampNumber(Number(crop.y), 0, 1 - height);
  return { x, y, width, height };
}

export function layerAspectFromCorners(layer: Layer, outputWidth: number, outputHeight: number): number {
  const c = layer.corners;
  if (!c) return Math.max(0.001, outputWidth / Math.max(1, outputHeight));
  const minX = Math.min(c.topLeft.x, c.bottomLeft.x, c.topRight.x, c.bottomRight.x);
  const maxX = Math.max(c.topLeft.x, c.bottomLeft.x, c.topRight.x, c.bottomRight.x);
  const minY = Math.min(c.topLeft.y, c.bottomLeft.y, c.topRight.y, c.bottomRight.y);
  const maxY = Math.max(c.topLeft.y, c.bottomLeft.y, c.topRight.y, c.bottomRight.y);
  const width = (maxX - minX) * Math.max(1, outputWidth);
  const height = (maxY - minY) * Math.max(1, outputHeight);
  return height > 0 ? clampNumber(width / height, 0.001, 128) : 1;
}

// Layer Content Fit drives how content maps into an active shape:
//   stretch -> content stretches/follows the shape surface
//   fill    -> the shape is a pure mask over layer-filling content
//   crop    -> content letterboxed (aspect-preserving) within the shape
function shapeContentModeFromFit(fit: Layer['contentFit']): 'follow' | 'mask' | 'contain' {
  if (fit === 'fill') return 'mask';
  if (fit === 'crop') return 'contain';
  return 'follow';
}

/** Stage templates encode plain rectangles as four-point custom outlines.
 *  Their outline is the entire local quad, so retaining a second polygon
 *  mask needlessly clips a corner/mesh warp against that authored rectangle.
 *  As soon as an operator edits an outline point, it stops taking this path. */
export function isFullQuadStageShape(layer: Layer): boolean {
  if (layer.type !== 'screen' || !layer.layerShape?.enabled || layer.layerShape.type !== 'custom') return false;
  const { customPoints, customClosed } = layer.layerShape.params;
  if (!customClosed || customPoints?.length !== 4 || layer.layerShape.params.invert) return false;
  const corners = new Set<string>();
  for (const point of customPoints) {
    if (point.cpIn || point.cpOut) return false;
    const x = Math.abs(point.x) < 0.0001 ? 0 : Math.abs(point.x - 1) < 0.0001 ? 1 : -1;
    const y = Math.abs(point.y) < 0.0001 ? 0 : Math.abs(point.y - 1) < 0.0001 ? 1 : -1;
    if (x < 0 || y < 0) return false;
    corners.add(`${x}:${y}`);
  }
  return corners.size === 4;
}

// The expanded quad and outline per (shape, corners) pair. Reusing them keeps
// their identity across flushes, so the edge effect cache can hit.
const expandedScreenBounds = new WeakMap<object, { corners: unknown; result: Pick<Layer, 'corners' | 'layerShape'> }>();

/** A custom stage outline can extend outside its original corner quad when a
 * vertex is dragged. Reframe the render quad around the whole outline while
 * keeping the authored base points in source UV space. Otherwise the native
 * compositor rejects the expanded area before it evaluates the shape mask. */
export function expandCustomScreenRenderBounds(layer: Layer): Layer {
  if (layer.type !== 'screen' || layer.layerShape?.type !== 'custom' || !layer.layerShape.enabled) return layer;
  const points = layer.layerShape.params.customPoints;
  if (!points?.length || !layer.corners) return layer;
  const cached = expandedScreenBounds.get(layer.layerShape);
  if (cached && cached.corners === layer.corners) return { ...layer, ...cached.result };
  let minX = 0, maxX = 1, minY = 0, maxY = 1;
  for (const point of points) {
    for (const candidate of [point, point.cpIn, point.cpOut]) {
      if (!candidate || !Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) continue;
      minX = Math.min(minX, candidate.x);
      maxX = Math.max(maxX, candidate.x);
      minY = Math.min(minY, candidate.y);
      maxY = Math.max(maxY, candidate.y);
    }
  }
  if (minX === 0 && maxX === 1 && minY === 0 && maxY === 1) return layer;
  const c = layer.corners;
  const project = (u: number, v: number) => ({
    x: (c.bottomLeft.x + (c.bottomRight.x - c.bottomLeft.x) * u) * (1 - v)
      + (c.topLeft.x + (c.topRight.x - c.topLeft.x) * u) * v,
    y: (c.bottomLeft.y + (c.bottomRight.y - c.bottomLeft.y) * u) * (1 - v)
      + (c.topLeft.y + (c.topRight.y - c.topLeft.y) * u) * v,
  });
  const width = maxX - minX;
  const height = maxY - minY;
  const normalize = (point: { x: number; y: number }) => ({
    x: (point.x - minX) / width,
    y: (point.y - minY) / height,
  });
  const result: Pick<Layer, 'corners' | 'layerShape'> = {
    corners: {
      topLeft: project(minX, maxY), topRight: project(maxX, maxY),
      bottomLeft: project(minX, minY), bottomRight: project(maxX, minY),
    },
    layerShape: {
      ...layer.layerShape,
      params: {
        ...layer.layerShape.params,
        customPoints: points.map(point => ({
          ...normalize(point),
          cpIn: point.cpIn ? normalize(point.cpIn) : undefined,
          cpOut: point.cpOut ? normalize(point.cpOut) : undefined,
        })),
      },
    },
  };
  expandedScreenBounds.set(layer.layerShape, { corners: layer.corners, result });
  return { ...layer, ...result };
}

export function nativeLayerShapeState(layer: Layer): NativeLayerShapeState {
  const shape = layer.layerShape;
  const activeType = shape?.enabled && !isFullQuadStageShape(layer) ? shape.type : 'rectangle';
  const params = shape?.params ?? {};
  const invert = params.invert ? 1 : 0;

  if (activeType === 'custom') {
    const customPoints = params.customPoints ?? [];
    if (params.customClosed && customPoints.length >= 3) {
      // Flatten beziers, downsample to the 32-point budget, flip y once at
      // the boundary (editor y-up -> compositor local-UV y-down). The packed
      // array carries the CURRENT (dragged) outline in vec4 slots 0-15 and
      // the BASE outline in slots 16-31 so the compositor can content-follow
      // via mean-value coordinates.
      const flattenOutline = (source: typeof customPoints): Array<{ x: number; y: number }> => {
        const tessellated = tessellateNativeMaskShape(source as any);
        const count = Math.min(32, tessellated.length);
        const flat: Array<{ x: number; y: number }> = [];
        for (let index = 0; index < count; index++) {
          const sourceIndex = count === tessellated.length
            ? index
            : Math.min(tessellated.length - 1, Math.floor(index * tessellated.length / count));
          const point = tessellated[sourceIndex];
          flat.push({
            x: quantizeNative(clampNumber(Number(point.x), -1, 2)),
            y: quantizeNative(clampNumber(1 - Number(point.y), -1, 2)),
          });
        }
        return flat;
      };
      const flat = flattenOutline(customPoints);
      const basePoints = params.customBasePoints;
      let base = basePoints?.length ? flattenOutline(basePoints) : flat;
      // Topology changed (points added/removed, beziers bent): re-anchor the
      // content mapping to the current outline.
      if (base.length !== flat.length) base = flat;
      let bbMinX = 1; let bbMinY = 1; let bbMaxX = 0; let bbMaxY = 0;
      for (const point of flat) {
        bbMinX = Math.min(bbMinX, point.x);
        bbMinY = Math.min(bbMinY, point.y);
        bbMaxX = Math.max(bbMaxX, point.x);
        bbMaxY = Math.max(bbMaxY, point.y);
      }
      const packOutline = (points: Array<{ x: number; y: number }>): NativeVec4[] => {
        const packed: NativeVec4[] = [];
        for (let index = 0; index < points.length; index += 2) {
          const a = points[index];
          const b = points[index + 1] ?? points[index];
          packed.push([a.x, a.y, b.x, b.y]);
        }
        while (packed.length < 16) packed.push([0, 0, 0, 0]);
        return packed;
      };
      const contentMode = shapeContentModeFromFit(layer.contentFit);
      const fit = contentMode === 'mask' ? 0 : contentMode === 'contain' ? 2 : 1;
      const contentFollow = contentMode === 'follow';
      // Stretch puts the whole picture inside the shape: the base outline is
      // packed relative to its own bounds, so at rest each point of the
      // shape shows the matching point of the content (its bounding box is
      // the full frame), and dragging a vertex still pulls the content with
      // it. Packed as drawn on the layer it only cut a window out of a
      // full-layer picture, which is what Fill (a plain mask) is for.
      let baseMinX = Infinity, baseMinY = Infinity, baseMaxX = -Infinity, baseMaxY = -Infinity;
      for (const point of base) {
        baseMinX = Math.min(baseMinX, point.x); baseMaxX = Math.max(baseMaxX, point.x);
        baseMinY = Math.min(baseMinY, point.y); baseMaxY = Math.max(baseMaxY, point.y);
      }
      const baseWidth = Math.max(0.0001, baseMaxX - baseMinX);
      const baseHeight = Math.max(0.0001, baseMaxY - baseMinY);
      const contentBase = base.map((point) => ({
        x: quantizeNative((point.x - baseMinX) / baseWidth),
        y: quantizeNative((point.y - baseMinY) / baseHeight),
      }));
      const shapePoints: NativeVec4[] = [
        ...packOutline(flat),
        ...(contentFollow ? packOutline(contentBase) : []),
      ];
      const feather = quantizeNative(clampNumber(Number(params.feather ?? 0), 0, 1));
      const payload: NativeVec4 = [6, feather, 0, 1];
      const payload2: NativeVec4 = [
        quantizeNative(bbMinX),
        quantizeNative(bbMinY),
        quantizeNative(Math.max(0.0001, bbMaxX - bbMinX)),
        quantizeNative(Math.max(0.0001, bbMaxY - bbMinY)),
      ];
      const shapeMeta: NativeVec4 = [flat.length, invert, fit, contentFollow ? 3 : 0];
      return {
        shape: payload,
        shape2: payload2,
        shapeMeta,
        shapePoints,
        signature: [
          ...payload,
          ...payload2,
          ...shapeMeta,
          ...shapePoints.flat(),
        ].map((value) => Number(value).toFixed(5)).join(':'),
      };
    }
    // Open/incomplete custom shapes render as plain rectangles.
    return {
      shape: [0, 0, 0, 1],
      shape2: [1, 0.7, 6, 0.4],
      shapeMeta: [0, 0, 0, 0],
      shapePoints: [],
      signature: 'rect',
    };
  }

  // Polygon (hexagon) with vertex handles: the handles ARE the polygon's
  // vertices — render through the MVC surface path so mask and content
  // deform together per-vertex (same feel as the triangle).
  if (activeType === 'polygon' && (shape?.controlPoints?.length ?? 0) >= 3) {
    const vertices = shape!.controlPoints!;
    const n = Math.min(12, vertices.length);
    const current: Array<{ x: number; y: number }> = [];
    for (let index = 0; index < n; index++) {
      current.push({
        x: quantizeNative(clampNumber(Number(vertices[index].x), -1, 2)),
        y: quantizeNative(clampNumber(1 - Number(vertices[index].y), -1, 2)),
      });
    }
    if (current.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
      // Base outline: the regular polygon the content was authored against.
      const rotationRad = (Number(params.rotation ?? 0) * Math.PI) / 180;
      const scale = clampNumber(Number(params.scale ?? 1), 0.0001, 8);
      const circumradius = (0.4 / Math.cos(Math.PI / n)) * scale;
      const base: Array<{ x: number; y: number }> = [];
      for (let index = 0; index < n; index++) {
        const angle = ((2 * index + 1) * Math.PI) / n + rotationRad;
        base.push({
          x: quantizeNative(0.5 + circumradius * Math.cos(angle)),
          y: quantizeNative(1 - (0.5 + circumradius * Math.sin(angle))),
        });
      }
      let bbMinX = 1; let bbMinY = 1; let bbMaxX = 0; let bbMaxY = 0;
      for (const point of current) {
        bbMinX = Math.min(bbMinX, point.x);
        bbMinY = Math.min(bbMinY, point.y);
        bbMaxX = Math.max(bbMaxX, point.x);
        bbMaxY = Math.max(bbMaxY, point.y);
      }
      const packOutline = (points: Array<{ x: number; y: number }>): NativeVec4[] => {
        const packed: NativeVec4[] = [];
        for (let index = 0; index < points.length; index += 2) {
          const a = points[index];
          const b = points[index + 1] ?? points[index];
          packed.push([a.x, a.y, b.x, b.y]);
        }
        while (packed.length < 16) packed.push([0, 0, 0, 0]);
        return packed;
      };
      const feather = quantizeNative(clampNumber(Number(params.feather ?? 0), 0, 1));
      const payload: NativeVec4 = [6, feather, 0, 1];
      const payload2: NativeVec4 = [
        quantizeNative(bbMinX),
        quantizeNative(bbMinY),
        quantizeNative(Math.max(0.0001, bbMaxX - bbMinX)),
        quantizeNative(Math.max(0.0001, bbMaxY - bbMinY)),
      ];
      const contentMode = shapeContentModeFromFit(layer.contentFit);
      const polyFit = contentMode === 'mask' ? 0 : contentMode === 'contain' ? 2 : 1;
      const polyFollow = contentMode === 'follow';
      const shapeMeta: NativeVec4 = [n, invert, polyFit, polyFollow ? 3 : 0];
      const shapePoints = [...packOutline(current), ...(polyFollow ? packOutline(base) : [])];
      return {
        shape: payload,
        shape2: payload2,
        shapeMeta,
        shapePoints,
        signature: [...payload, ...payload2, ...shapeMeta, ...shapePoints.flat()]
          .map((value) => sigNum(Number(value))).join(':'),
      };
    }
  }

  const unsupported =
    activeType === 'line' ||
    activeType === 'polyline';
  const shapeType =
    unsupported ? 0 :
    activeType === 'circle' ? 1 :
    activeType === 'triangle' ? 2 :
    activeType === 'ellipse' ? 3 :
    activeType === 'polygon' ? 4 :
    activeType === 'star' ? 5 :
    0;
  const feather = shapeType > 0 ? clampNumber(Number(params.feather ?? 0), 0, 1) : 0;
  const rotation = shapeType > 0 ? (Number(params.rotation ?? 0) * Math.PI) / 180 : 0;
  const scale = shapeType > 0 ? clampNumber(Number(params.scale ?? 1), 0.0001, 8) : 1;
  const payload: NativeVec4 = [
    shapeType,
    quantizeNative(feather),
    quantizeNative(rotation),
    quantizeNative(scale),
  ];
  // Shape geometry params (mirrors the WebGL shape-mask uniforms):
  // [radiusX, radiusY, sides, innerRadius]
  const payload2: NativeVec4 = [
    quantizeNative(clampNumber(Number(params.radiusX ?? 1), 0.01, 4)),
    quantizeNative(clampNumber(Number(params.radiusY ?? 0.7), 0.01, 4)),
    clampNumber(Math.round(Number(params.sides ?? 6)), 3, 12),
    quantizeNative(clampNumber(Number(params.innerRadius ?? 0.4), 0.05, 1)),
  ];
  // Control-point warp (canvas warp handles). Circle uses 5 points
  // (quad corners + center focus); triangle uses its 3 vertices. Points are
  // layer-local with y up in the editor — flip once to compositor space.
  let warpKind = 0;
  const shapePoints: NativeVec4[] = [];
  const controlPoints = shape?.enabled ? shape.controlPoints : undefined;
  const quadWarpFamily =
    activeType === 'circle' || activeType === 'ellipse' || activeType === 'star';
  const requiredPoints = quadWarpFamily ? 5 : activeType === 'triangle' ? 3 : 0;
  if (requiredPoints > 0 && (controlPoints?.length ?? 0) >= requiredPoints) {
    const flat = controlPoints!.slice(0, requiredPoints).map((point) => ({
      x: quantizeNative(clampNumber(Number(point.x), -1, 2)),
      y: quantizeNative(clampNumber(1 - Number(point.y), -1, 2)),
    }));
    if (flat.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
      warpKind = quadWarpFamily ? 1 : 2;
      for (let index = 0; index < flat.length; index += 2) {
        const a = flat[index];
        const b = flat[index + 1] ?? flat[index];
        shapePoints.push([a.x, a.y, b.x, b.y]);
      }
    }
  }
  const parametricFollow = shapeContentModeFromFit(layer.contentFit) !== 'mask';
  const shapeMeta: NativeVec4 = [0, shapeType > 0 ? invert : 0, parametricFollow ? 1 : 0, warpKind];
  return {
    shape: payload,
    shape2: payload2,
    shapeMeta,
    shapePoints,
    signature: [...payload, ...payload2, ...shapeMeta, ...shapePoints.flat()]
      .map((value) => sigNum(Number(value)))
      .join(':'),
  };
}

const NATIVE_EDGE_BLEND_CODES: Record<string, number> = {
  normal: 0, add: 1, multiply: 2, screen: 3, overlay: 4, subtract: 5,
  difference: 6, lighten: 7, darken: 8, average: 9, hardlight: 10,
  softlight: 11, exclusion: 12, 'color-dodge': 13, 'color-burn': 14,
  hue: 15, saturation: 16, color: 17, luminosity: 18, divide: 19,
  negation: 20, phoenix: 21, 'linear-light': 22, 'hard-mix': 23,
  'vivid-light': 24, 'pin-light': 25,
};

function tessellateNativeMaskShape(points: NonNullable<Layer['mask']>['shapes'][number]['points']): Array<{ x: number; y: number }> {
  const output: Array<{ x: number; y: number }> = [];
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    output.push({ x: current.x, y: current.y });
    if (!current.cpOut && !next.cpIn) continue;
    const cp1 = current.cpOut ?? current;
    const cp2 = next.cpIn ?? next;
    for (let step = 1; step < 12; step++) {
      const t = step / 12;
      const mt = 1 - t;
      output.push({
        x: mt * mt * mt * current.x + 3 * mt * mt * t * cp1.x + 3 * mt * t * t * cp2.x + t * t * t * next.x,
        y: mt * mt * mt * current.y + 3 * mt * mt * t * cp1.y + 3 * mt * t * t * cp2.y + t * t * t * next.y,
      });
    }
  }
  return output;
}

/** The painted mask as the core takes it (set_layer_paint_mask). Strokes
 *  are immutable once committed and carry unique ids, so the signature is
 *  the flags plus the id list, cached per strokes array. */
const paintStrokeIdsCache = new WeakMap<object, string>();
export function nativeLayerPaintMaskState(layer: Layer): {
  signature: string;
  command: { enabled: boolean; inverted: boolean; strokes: Array<Record<string, unknown>> };
} {
  const mask = layer.paintMask;
  const strokes = mask?.strokes ?? [];
  let ids = paintStrokeIdsCache.get(strokes);
  if (ids === undefined) {
    ids = strokes.map((stroke) => stroke.id).join(',');
    paintStrokeIdsCache.set(strokes, ids);
  }
  const enabled = mask?.enabled !== false;
  const inverted = mask?.inverted === true;
  return {
    signature: `${enabled ? 1 : 0}:${inverted ? 1 : 0}:${strokes.length}:${ids}`,
    // Built only when read: the flush reads it only when the signature changed.
    get command() {
      return { enabled, inverted, strokes: strokes.map(nativePaintStroke) };
    },
  };
}

export function nativeLayerMaskState(layer: Layer): NativeLayerMaskState {
  const mask = layer.mask;
  // A polygon of >= 3 points has an implicit last-to-first edge on the native
  // path, so `closed` is treated as the default rather than a hard requirement.
  // The mask editor UI omits the flag entirely, so requiring it here silently
  // stripped every mask shape and made the mask layer a translucent no-op.
  const shapes = mask?.enabled
    ? (mask.shapes ?? []).filter((shape) => shape.closed !== false && shape.points.length >= 3).slice(0, 8)
    : [];
  if (!mask?.enabled || shapes.length === 0) {
    return { info: [0, 0, 0, 0], points: [], signature: 'none' };
  }

  const packed: NativeVec4[] = [];
  for (let shapeIndex = 0; shapeIndex < shapes.length && packed.length < 64; shapeIndex++) {
    const tessellated = tessellateNativeMaskShape(shapes[shapeIndex].points);
    const remainingShapes = shapes.length - shapeIndex;
    const shapeBudget = Math.max(3, Math.floor((64 - packed.length) / remainingShapes));
    const count = Math.min(shapeBudget, tessellated.length);
    const start = packed.length;
    for (let index = 0; index < count; index++) {
      const sourceIndex = count === tessellated.length
        ? index
        : Math.min(tessellated.length - 1, Math.floor(index * tessellated.length / count));
      const point = tessellated[sourceIndex];
      const nextIndex = index + 1 < count ? start + index + 1 : start;
      packed.push([
        quantizeNative(point.x),
        // Mask anchors are stored in the editor's canvas coordinates, where
        // y=1 is the top edge. The compositor's layer-local UV uses y=0 at
        // the top, so convert exactly once at this boundary.
        quantizeNative(1 - point.y),
        nextIndex,
        shapeIndex,
      ]);
    }
  }
  const info: NativeVec4 = [
    packed.length >= 3 ? 1 : 0,
    mask.inverted ? 1 : 0,
    quantizeNative(clampNumber(Number(mask.feather ?? 0), 0, 1)),
    packed.length,
  ];
  const signature = `${info.join(':')}:${packed.map((point) => point.join(',')).join(';')}`;
  return { info, points: packed, signature };
}

/* Output-stage geometry crosses one coordinate boundary. Screens and the
   master output stage are authored in canvas space — `OutputSlice.cropY` is
   the TOP edge, `cornersFromRect` puts topLeft at the smallest y, and the
   Screens overlays draw with y growing downward. The core's output stage
   samples with y growing upward. Sent raw, a crop showed the band mirrored
   about the canvas middle and the top warp handles moved the bottom of the
   projected image. Layer corners do NOT pass through here: those are already
   authored y-up. */
type NativeWarpPoint = { x: number; y: number };
type NativeWarpCornerSet = {
  topLeft: NativeWarpPoint;
  topRight: NativeWarpPoint;
  bottomLeft: NativeWarpPoint;
  bottomRight: NativeWarpPoint;
};
type NativeWarpTangents = Partial<Record<'right' | 'down' | 'left' | 'up', NativeWarpPoint>>;
type NativeWarpMesh = {
  rows: number;
  cols: number;
  points: NativeWarpPoint[][];
  bezier?: boolean;
  tangents?: (NativeWarpTangents | null | undefined)[][];
};

export function nativeOutputCropY(y: number, height: number): number {
  return clampNumber(1 - y - height, 0, 1);
}

/** Flip y and swap the edges, so the corners the operator drags as "top"
 *  land on the top of the projected image. Identity stays identity. */
export function nativeWarpCorners(
  corners: NativeWarpCornerSet | null | undefined,
): NativeWarpCornerSet | null {
  if (!corners) return null;
  const flip = (point: NativeWarpPoint): NativeWarpPoint => ({ x: point.x, y: 1 - point.y });
  return {
    topLeft: flip(corners.bottomLeft),
    topRight: flip(corners.bottomRight),
    bottomLeft: flip(corners.topLeft),
    bottomRight: flip(corners.topRight),
  };
}

/** Screen masks get the same flip: their vertices are authored in the
 *  screen's content space with y=0 at the top, and the core cuts them in
 *  its y-up screen UV. Curve handles are positions in that same space, so
 *  they flip too; a vertex without handles is sent as a bare point, as
 *  before. Disabled masks and ones that cannot form a polygon are left out
 *  so the core never sees a mask it would have to ignore. */
type NativeMaskPoint = NativeWarpPoint & { cpIn?: NativeWarpPoint; cpOut?: NativeWarpPoint };
export function nativeScreenMasks(
  masks: Array<{ enabled?: boolean; invert?: boolean; feather?: number; points?: NativeMaskPoint[] }> | null | undefined,
): Array<{ invert: boolean; feather: number; points: NativeMaskPoint[] }> {
  if (!Array.isArray(masks)) return [];
  const flip = (point: NativeWarpPoint): NativeWarpPoint => ({ x: point.x, y: 1 - point.y });
  return masks
    .filter((mask) => mask && mask.enabled !== false && Array.isArray(mask.points) && mask.points.length >= 3)
    .map((mask) => ({
      invert: mask.invert === true,
      feather: clampNumber(Number(mask.feather) || 0, 0, 1),
      points: mask.points!.map((point) => {
        const out: NativeMaskPoint = flip(point);
        if (point.cpIn) out.cpIn = flip(point.cpIn);
        if (point.cpOut) out.cpOut = flip(point.cpOut);
        return out;
      }),
    }));
}

/** Same conversion for a warp mesh: the row the operator sees first is the
 *  top one, which is the LAST row in the core's y-up grid. A Bezier mesh's
 *  tangents follow their points: rows reverse, y offsets negate, and the
 *  handle toward the next row (down) becomes the one toward the previous
 *  row in the core's order (up), and the other way round. A mesh with
 *  Bezier off, or no tangents, is sent bare, exactly as before. */
export function nativeWarpMeshGrid(
  grid: NativeWarpMesh | null | undefined,
): NativeWarpMesh | null {
  if (!grid || !Array.isArray(grid.points)) return null;
  const out: NativeWarpMesh = {
    rows: grid.rows,
    cols: grid.cols,
    points: [...grid.points]
      .reverse()
      .map((row) => (Array.isArray(row) ? row.map((point) => ({ x: point.x, y: 1 - point.y })) : row)),
  };
  if (meshGridHasTangents(grid as MeshWarpGrid)) {
    const flip = (t: NativeWarpPoint | undefined) =>
      t && Number.isFinite(t.x) && Number.isFinite(t.y) ? { x: t.x, y: -t.y } : undefined;
    out.bezier = true;
    out.tangents = Array.from({ length: grid.rows }, (_, row) => {
      const source = grid.tangents?.[grid.rows - 1 - row];
      return Array.from({ length: grid.cols }, (_, col) => {
        const entry = source?.[col];
        if (!entry) return null;
        const next: NativeWarpTangents = {};
        const right = flip(entry.right), left = flip(entry.left), down = flip(entry.up), up = flip(entry.down);
        if (right) next.right = right;
        if (left) next.left = left;
        if (down) next.down = down;
        if (up) next.up = up;
        return Object.keys(next).length ? next : null;
      });
    });
  }
  return out;
}

export function getProjectOutputSize() {
  const p = get(project) as any;
  return {
    width: p.width || 1920,
    height: p.height || 1080,
  };
}
