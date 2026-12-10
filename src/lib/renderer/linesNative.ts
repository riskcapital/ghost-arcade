// Native Lines layer — renders the whole LinesContent as a single WGSL pass
// on the render core. Geometry (element transforms, warps, smoothing, arc
// lengths) is baked CPU-side into read-only storage buffers that are sent
// only when they change; a small uniform carries what moves every frame
// (clock, audio, beat step). Every stroke look and draw animation is
// evaluated per-pixel on the GPU against the core clock, so line animations
// stay silky even when the UI thread is busy.
import { LINES_ORDER_LIST, beatsPerDivision, lineOrderRanks, lineStepStates, normalizeLinesSequence, sequenceBeat } from '../lines/sequence';
import { LINES_BORDER_MODE_LIST, LINE_LOOK_DEFAULTS, LINE_STYLE_CONTROLS } from '../lines/types';
import type { LinesBorderMode, LinesContent, LineElement, LineStroke, LineMotionFxMode } from '../lines/types';
import type { Point2D } from '../types';
import { lineRenderEdges, lineShapeRenderPoints } from '../lines/geometry';

export const LINES_NATIVE_SHADER_ID = 'lines/render-v4';

// Lines and points live in storage buffers (no 64 KB uniform cap): up to
// 1,024 lines and 131,072 points per layer, about 2.2 MB when full.
export const LINES_MAX_ELEMENTS = 1024;
export const LINES_ELEMENT_VEC4S = 17;

/**
 * Whether a line's corners join sharp (mitred, bevelled when very acute)
 * rather than round. A point-click line set to Sharp or Chamfer; Rounded
 * and freehand lines keep round joins. (The corner geometry itself, the arc
 * or the cut, is made on the points: lines/geometry.ts.)
 */
export function lineHasSharpJoins(element: { shape: { type: string; cornerStyle?: string } }): boolean {
  return element.shape.type === 'pointClick' && (element.shape.cornerStyle ?? 'sharp') !== 'rounded';
}
export const LINES_MAX_POINTS = 131072;
export const LINES_SHADER_MAPPING_LIST = ['window', 'stretch', 'repeat', 'crop'] as const;
export const LINES_SHADER_ACROSS_LIST = ['fit', 'strip', 'mirror'] as const;
export const LINES_SHADER_COMBINE_LIST = ['replace', 'glow', 'mask'] as const;
/** The per-frame uniform: 9 vec4s (clock, audio, Light Up, Border, shader on line). */
export const LINES_HEADER_VEC4S = 9;
export const LINES_UNIFORM_BYTES = LINES_HEADER_VEC4S * 16;
/**
 * Per line, the values the step sequencer moves every frame, kept out of the
 * element table so it is only re-sent when the shape or style changes:
 * x = draw animation on, y = draw progress, z = opacity.
 */
export const LINES_LIVE_VEC4S = 1;

// Element slots 16 (draw on), 20 (draw progress) and 23 (opacity) moved to
// the live table. Slot 16 now holds where the line's chunk boxes start and
// slot 20 its culling-box padding (-1 when the box is unbounded).

// Reused packing space; only the used part is copied out when it is sent.
let scratchElements: Float32Array | null = null;
let scratchPoints: Float32Array | null = null;
let scratchLive: Float32Array | null = null;

/** A 64-bit content key of the first `count` floats (bit patterns). */
function hashFloats(values: Float32Array, count: number): string {
  const words = new Uint32Array(values.buffer, values.byteOffset, count);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9 ^ count;
  for (let i = 0; i < count; i++) {
    const w = words[i];
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ (w >>> 16) ^ (w << 16), 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  return `${count}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

// Border edge numbers cost O(rendered x placed points) per line; with
// hundreds of lines that is most of a frame. They only change with the
// line's shape (or the output size), so keep them per line, keyed by an
// exact hash of everything they are worked out from.
const edgeMemo = new Map<string, { key: string; edges: number[] }>();
const hashF64 = new Float64Array(1);
const hashU32 = new Uint32Array(hashF64.buffer);
function shapeEdgeKey(element: LineElement, rendered: readonly Point2D[], closed: boolean, width: number, height: number): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x27d4eb2f;
  const add = (v: number) => {
    hashF64[0] = v;
    h1 = Math.imul(h1 ^ hashU32[0], 0x01000193);
    h1 = Math.imul(h1 ^ hashU32[1], 0x01000193);
    h2 = Math.imul(h2 ^ hashU32[1] ^ (hashU32[0] >>> 7), 0x85ebca6b);
    h2 ^= h2 >>> 13;
  };
  const shape = element.shape;
  for (const p of shape.points) { add(p.x); add(p.y); }
  add(-1);
  for (const p of rendered) { add(p.x); add(p.y); }
  add(-2);
  const corners = (shape as { corners?: unknown }).corners;
  if (Array.isArray(corners)) for (const c of corners) add(Number(c));
  return `${shape.type}|${closed ? 1 : 0}|${width}x${height}|${shape.points.length}|${rendered.length}|${Array.isArray(corners) ? corners.length : -1}|${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}
function memoLineRenderEdges(element: LineElement, rendered: Point2D[], closed: boolean, width: number, height: number): number[] {
  const id = String(element.id ?? '');
  const key = shapeEdgeKey(element, rendered, closed, width, height);
  const hit = edgeMemo.get(id);
  if (hit && hit.key === key) return hit.edges;
  const edges = lineRenderEdges(element, rendered, closed, width, height);
  if (edgeMemo.size > 8192) edgeMemo.clear();
  edgeMemo.set(id, { key, edges });
  return edges;
}

/** Segments per culling chunk: the nearest-segment search skips whole chunks. */
export const LINES_CHUNK_SEGMENTS = 16;
/** Screen tiles (pixels) for binning lines by their culling boxes. */
export const LINES_TILE_PX = 64;

/** Storage sizes grow in powers of two so small edits keep the same buffer. */
function storageBytes(floats: number, minBytes: number): number {
  let bytes = minBytes;
  while (bytes < floats * 4) bytes *= 2;
  return bytes;
}

/**
 * What a layer's storage buffers last received, by buffer id + content key.
 * Hand back what the previous build returned (`uploads`) and unchanged
 * tables are referenced without their data; with none, everything is sent.
 */
export interface LinesNativeUploads {
  geometry: string;
  live: string;
}

const STROKE_CODES: Record<LineStroke['type'], number> = {
  solid: 0, dashed: 1, dotted: 2, glow: 3, neon: 4, electric: 5, fire: 6,
  snake: 7, multiTail: 8, pulse: 9, scanner: 10, rainbow: 11, laser: 12, pipe: 13,
  neonTube: 14, fiber: 15, comet: 16, ribbon: 17, blueprint: 18, dataStream: 19, chromatic: 20, chrome: 21,
};

// Canonical control enums (index = packed code; the arrays also feed the
// layer-param audit's enum probe pool).
export const LINES_LOOP_MODE_LIST = ['once', 'loop', 'pingpong', 'continuous'];
export const LINES_EASING_LIST = ['linear', 'easeIn', 'easeOut', 'easeInOut'];
export const LINES_BLEND_MODE_LIST = ['normal', 'add', 'multiply', 'screen'];
export const LINES_MOTION_FX_LIST = ['none', 'wave', 'breathe', 'shimmer', 'spin', 'orbit', 'audioPulse'];
export const LINES_STAGGER_MODE_LIST = ['simultaneous', 'sequential', 'cascade', 'solo', 'random', 'wave'];
export const LINES_REVEAL_MODE_LIST = ['off', 'waveRight', 'waveLeft', 'wavePingPong', 'random'];
const codeMap = (list: string[]): Record<string, number> =>
  Object.fromEntries(list.map((key, i) => [key, i]));
const LOOP_CODES = codeMap(LINES_LOOP_MODE_LIST);
const EASE_CODES = codeMap(LINES_EASING_LIST);
const BLEND_CODES = codeMap(LINES_BLEND_MODE_LIST);
const MOTION_CODES = codeMap(LINES_MOTION_FX_LIST) as Record<LineMotionFxMode, number>;

/** A stable 0-1 value per line, so Random keeps each line's timing. */
function lineSeed(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 4294967296;
}

function finite(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bilinearWarp(p: Point2D, corners: LineElement['warpCorners']): Point2D {
  const top = {
    x: corners.topLeft.x + (corners.topRight.x - corners.topLeft.x) * p.x,
    y: corners.topLeft.y + (corners.topRight.y - corners.topLeft.y) * p.x,
  };
  const bottom = {
    x: corners.bottomLeft.x + (corners.bottomRight.x - corners.bottomLeft.x) * p.x,
    y: corners.bottomLeft.y + (corners.bottomRight.y - corners.bottomLeft.y) * p.x,
  };
  return { x: top.x + (bottom.x - top.x) * p.y, y: top.y + (bottom.y - top.y) * p.y };
}

function meshWarp(p: Point2D, mesh: LineElement['meshWarp']): Point2D {
  const rows = mesh.rows;
  const cols = mesh.cols;
  if (rows < 2 || cols < 2 || !mesh.points?.length) return p;
  const gx = Math.min(cols - 2, Math.max(0, Math.floor(p.x * (cols - 1))));
  const gy = Math.min(rows - 2, Math.max(0, Math.floor(p.y * (rows - 1))));
  const fx = Math.min(1, Math.max(0, p.x * (cols - 1) - gx));
  const fy = Math.min(1, Math.max(0, p.y * (rows - 1) - gy));
  const p00 = mesh.points[gy]?.[gx] ?? p;
  const p10 = mesh.points[gy]?.[gx + 1] ?? p;
  const p01 = mesh.points[gy + 1]?.[gx] ?? p;
  const p11 = mesh.points[gy + 1]?.[gx + 1] ?? p;
  return {
    x: (p00.x * (1 - fx) + p10.x * fx) * (1 - fy) + (p01.x * (1 - fx) + p11.x * fx) * fy,
    y: (p00.y * (1 - fx) + p10.y * fx) * (1 - fy) + (p01.y * (1 - fx) + p11.y * fx) * fy,
  };
}

/**
 * Dashed / dotted sizes arrive in tenths of the line's length (the units the
 * panel shows and the WebGL path uses); the shader works in pixels along the
 * line. Dotted: p0 = dot diameter, p1 = dot-to-dot period. p3 = scroll speed
 * in pixels per second (WebGL scrolls a tenth of the line per second per
 * unit of speed).
 */
export function packDashUnits(type: LineStroke['type'], p: number[], totalLenPx: number): void {
  if (type !== 'dashed' && type !== 'dotted') return;
  const unit = Math.max(1, totalLenPx) / 10;
  const on = p[0] * unit;
  const off = p[1] * unit;
  p[0] = on;
  p[1] = type === 'dotted' ? on + off : off;
  p[3] = p[3] * 0.1 * Math.max(1, totalLenPx);
}

function strokeParams(stroke: LineStroke): { color: number[]; width: number; p: number[] } {
  const p = [0, 0, 0, 0, 0, 0, 0, 0];
  const anyStroke = stroke as any;
  const color = Array.isArray(anyStroke.color) ? anyStroke.color.slice(0, 4) : [1, 1, 1, 1];
  const width = Math.max(0.5, finite(anyStroke.width, 3));
  switch (stroke.type) {
    // Dash/dot sizes are in the panel's units (tenths of the line's length,
    // as the WebGL path reads them); packDashUnits() turns them into pixels
    // once the line's length is known.
    case 'dashed':
      p[0] = Math.max(0, finite(stroke.dashLength, 0.3)); p[1] = Math.max(0, finite(stroke.gapLength, 0.2));
      p[2] = stroke.animated ? 1 : 0; p[3] = finite(stroke.animationSpeed, 1);
      break;
    case 'dotted':
      p[0] = Math.max(0, finite(stroke.dotSize, 0.1)); p[1] = Math.max(0, finite(stroke.spacing, 0.15));
      p[2] = stroke.animated ? 1 : 0; p[3] = finite(stroke.animationSpeed, 1);
      break;
    case 'glow':
      p[0] = Math.max(1, finite(stroke.glowSize, 15)); p[1] = finite(stroke.glowIntensity, 1);
      p[2] = finite(stroke.pulseSpeed, 0);
      break;
    case 'neon':
      p[0] = Math.max(1, finite(stroke.glowSize, 12)); p[1] = finite(stroke.flickerSpeed, 4);
      p[2] = finite(stroke.flickerIntensity, 0.3);
      break;
    case 'electric':
      p[0] = finite(stroke.arcIntensity, 0.5); p[1] = finite(stroke.speed, 1);
      p[2] = Math.max(0, Math.min(4, Math.round(finite(stroke.branches, 2))));
      break;
    case 'fire':
      p[0] = finite(stroke.intensity, 1); p[1] = finite(stroke.speed, 1);
      break;
    case 'snake':
      p[0] = Math.max(0.02, finite(stroke.length, 0.3)); p[1] = finite(stroke.speed, 1);
      p[2] = stroke.tailFade ? 1 : 0; p[3] = stroke.headGlow ? 1 : 0;
      p[4] = stroke.bidirectional ? 1 : 0;
      p[5] = Math.max(1, Math.min(8, Math.round(finite(stroke.snakeCount, 1))));
      break;
    case 'multiTail':
      p[0] = Math.max(2, Math.min(12, Math.round(finite(stroke.tailCount, 4))));
      p[1] = Math.max(0.02, finite(stroke.tailLength, 0.2));
      p[2] = Math.max(0, finite(stroke.spacing, 0.2));
      p[3] = finite(stroke.speed, 1);
      p[4] = stroke.tailFade ? 1 : 0; p[5] = stroke.headGlow ? 1 : 0;
      p[6] = stroke.colorShift ? 1 : 0; p[7] = finite(stroke.colorShiftAmount, 0.3);
      break;
    case 'pulse':
      p[0] = Math.max(1, Math.min(12, Math.round(finite(stroke.pulseCount, 3))));
      p[1] = finite(stroke.speed, 1); p[2] = Math.max(0.01, finite(stroke.fadeLength, 0.2));
      p[3] = stroke.direction === 'backward' ? 1 : stroke.direction === 'both' ? 2 : 0;
      break;
    case 'scanner':
      p[0] = Math.max(0.01, finite(stroke.beamWidth, 0.1)); p[1] = finite(stroke.speed, 1);
      p[2] = finite(stroke.trail, 0.3);
      break;
    case 'rainbow':
      p[0] = finite(stroke.saturation, 1); p[1] = finite(stroke.brightness, 1);
      p[2] = finite(stroke.speed, 0.5); p[3] = Math.max(1, finite(stroke.segments, 3));
      color[0] = 1; color[1] = 1; color[2] = 1; color[3] = 1;
      break;
    case 'laser':
      p[0] = Math.max(0.1, finite(stroke.intensity, 1.5)); p[1] = finite(stroke.scatter, 0.4);
      p[2] = finite(stroke.flicker, 0.2);
      break;
    case 'neonTube':
      p[0] = finite(stroke.gap, 0.35); p[1] = Math.max(1, finite(stroke.glowSize, 14));
      p[2] = Math.max(0, finite(stroke.clipSpacing, 0)); p[3] = finite(stroke.buzz, 0.3);
      break;
    case 'fiber':
      p[0] = finite(stroke.sheath, 2); p[1] = finite(stroke.shimmer, 0.5); p[2] = finite(stroke.leak, 0.8);
      break;
    case 'comet':
      p[0] = finite(stroke.speed, 1); p[1] = finite(stroke.tail, 0.35); p[2] = finite(stroke.sparks, 0.5);
      break;
    case 'ribbon':
      p[0] = finite(stroke.twists, 3); p[1] = finite(stroke.taper, 0.3); p[2] = finite(stroke.speed, 0.5);
      break;
    case 'blueprint':
      p[0] = finite(stroke.tickSpacing, 16); p[1] = finite(stroke.tickLength, 6); p[2] = finite(stroke.scanSpeed, 1);
      break;
    case 'dataStream':
      p[0] = finite(stroke.bitLength, 10); p[1] = finite(stroke.speed, 1); p[2] = finite(stroke.density, 0.5);
      break;
    case 'chromatic':
      p[0] = finite(stroke.split, 4); p[1] = finite(stroke.speed, 1); p[2] = finite(stroke.glow, 0.5);
      break;
    case 'chrome':
      p[0] = finite(stroke.ripple, 0.4); p[1] = finite(stroke.speed, 0.6); p[2] = finite(stroke.tint, 0.3);
      break;
    case 'pipe': {
      p[0] = finite(stroke.depth, 0.7); p[1] = finite(stroke.edgeLight, 1);
      p[2] = finite(stroke.specular, 0.6); p[3] = finite(stroke.roughness, 0.3);
      const edge = Array.isArray(stroke.edgeLightColor) ? stroke.edgeLightColor : [1, 1, 1, 1];
      p[4] = finite(edge[0], 1); p[5] = finite(edge[1], 1); p[6] = finite(edge[2], 1);
      break;
    }
    default:
      break;
  }
  // Each style's own controls (lines/types.ts LINE_STYLE_CONTROLS) fill
  // their free slots; a line saved before a control existed gets its default.
  for (const control of LINE_STYLE_CONTROLS[stroke.type] ?? []) {
    const value = finite(anyStroke[control.key], control.default);
    p[control.slot] = Math.max(control.min, Math.min(control.max, value));
  }
  return { color, width, p };
}

export interface LinesNativeGraphOptions {
  sourceId: string;
  content: LinesContent;
  width: number;
  height: number;
  time: number;
  frameDelta: number;
  frameIndex: number;
  audioBass?: number;
  audioTreble?: number;
  audioBeat?: number;
  includeSnapshot?: boolean;
  shaderId?: string;
  passName?: string;
  uniformPrefix?: string;
  /**
   * Shader Mask: the layer whose picture shows through the lines. The
   * lines keep their shape and coverage; their colour comes from it.
   */
  maskLayerId?: string | null;
  /** The app's beat (launch clock), for the step sequencer. */
  beat?: number;
  /** What the core already holds for this layer (the last build's `uploads`). */
  uploaded?: LinesNativeUploads | null;
}

export function buildLinesNativeComputeGraph(options: LinesNativeGraphOptions) {
  const width = Math.max(2, Math.round(options.width || 1920));
  const height = Math.max(2, Math.round(options.height || 1080));
  const time = Math.max(0, finite(options.time, 0));
  const content = options.content;
  const data = new Float32Array(LINES_HEADER_VEC4S * 4);
  scratchElements ??= new Float32Array(LINES_MAX_ELEMENTS * LINES_ELEMENT_VEC4S * 4);
  scratchPoints ??= new Float32Array(LINES_MAX_POINTS * 4);
  scratchLive ??= new Float32Array(LINES_MAX_ELEMENTS * LINES_LIVE_VEC4S * 4);
  const elements = scratchElements;
  const points = scratchPoints;
  const live = scratchLive;

  const visible = (content.elements ?? [])
    .filter((element) => element.visible !== false && (element.shape?.points?.length ?? 0) >= 2)
    .slice()
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
    .slice(0, LINES_MAX_ELEMENTS);

  // Order and Steps (lines/sequence.ts).
  const lineOrder = (LINES_ORDER_LIST as readonly string[]).includes(String(content.sequenceOrder)) ? content.sequenceOrder! : 'drawn';
  const drawnIndex = new Map((content.elements ?? []).map((el, i) => [el.id, i]));
  const byDrawn = visible.map((el, i) => ({ el, i })).sort((a, b) => (drawnIndex.get(a.el.id) ?? a.i) - (drawnIndex.get(b.el.id) ?? b.i));
  const ranks = new Map<string, number>();
  if (lineOrder !== 'steps') {
    const centreOf = (el: LineElement): Point2D => {
      const pts = el.shape.points;
      let x = 0; let y = 0;
      for (const p of pts) { x += p.x; y += p.y; }
      return { x: x / pts.length + finite(el.position?.x, 0), y: y / pts.length + finite(el.position?.y, 0) };
    };
    const r = lineOrderRanks(lineOrder, byDrawn.map((d) => d.el.id), byDrawn.map((d) => centreOf(d.el)), content.sequenceOrigin ?? { x: 0.5, y: 0.5 });
    byDrawn.forEach((d, k) => ranks.set(d.el.id, r[k]));
  }
  const sequence = lineOrder === 'steps' ? normalizeLinesSequence(content.sequence) : null;
  const stepStates = sequence ? lineStepStates(sequence, visible, sequenceBeat(sequence, finite(options.beat, 0), time)) : null;

  let pointCursor = 0;
  let chunkCursor = 0;
  let packedCount = 0;
  // Shader on line, one path through all: where each line starts on it.
  let pathCursor = 0;
  // Border: edges numbered through all lines in drawn order.
  let edgeCursor = 0;
  // Each packed line's horizontal centre (pixels), for Light Up's wave order.
  const centres: number[] = [];
  for (let index = 0; index < visible.length; index++) {
    const element = visible[index];
    const step = stepStates?.get(element.id);
    if (step && (step.progress <= 0.0005 || step.opacity <= 0.002)) continue;
    const rank = ranks.get(element.id) ?? packedCount;
    const closed = element.shape.type === 'pointClick' && !!element.shape.closed;
    // Freehand smoothing and point-click corners, shared with WebGL.
    let pts: Point2D[] = lineShapeRenderPoints(element, width, height);
    // Which of the placed edges each rendered segment belongs to (Border).
    let edges = memoLineRenderEdges(element, pts, closed, width, height);
    // Bake element transform: scale/rotate around center, then offset.
    const rot = (finite(element.rotation, 0) * Math.PI) / 180;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const sx = finite(element.scale?.x, 1);
    const sy = finite(element.scale?.y, 1);
    const ox = finite(element.position?.x, 0);
    const oy = finite(element.position?.y, 0);
    pts = pts.map((point) => {
      let x = (point.x - 0.5) * sx;
      let y = (point.y - 0.5) * sy;
      const rx = x * cosR - y * sinR;
      const ry = x * sinR + y * cosR;
      x = rx + 0.5 + ox;
      y = ry + 0.5 + oy;
      let out: Point2D = { x, y };
      if (element.warpEnabled) out = bilinearWarp(out, element.warpCorners);
      if (element.meshWarpEnabled) out = meshWarp(out, element.meshWarp);
      return out;
    });

    // Downsample into the shared pool budget.
    const remainingElements = visible.length - index;
    const budget = Math.max(4, Math.floor((LINES_MAX_POINTS - pointCursor) / remainingElements));
    if (pts.length > budget) {
      const sampled: Point2D[] = [];
      const sampledEdges: number[] = [];
      for (let i = 0; i < budget; i++) {
        const src = Math.min(pts.length - 1, Math.floor((i * pts.length) / budget));
        sampled.push(pts[src]);
        sampledEdges.push(edges[src]);
      }
      sampled[budget - 1] = pts[pts.length - 1];
      sampledEdges[budget - 1] = edges[pts.length - 1];
      pts = sampled;
      edges = sampledEdges;
    }
    if (pts.length < 2 || pointCursor + pts.length > LINES_MAX_POINTS) continue;

    // Pixel-space points + cumulative arc length.
    let cum = 0;
    const pointStart = pointCursor;
    for (let i = 0; i < pts.length; i++) {
      const px = pts[i].x * width;
      const py = (1 - pts[i].y) * height;
      if (i > 0) {
        const qx = pts[i - 1].x * width;
        const qy = (1 - pts[i - 1].y) * height;
        cum += Math.hypot(px - qx, py - qy);
      }
      const base = pointCursor * 4;
      points[base] = px;
      points[base + 1] = py;
      points[base + 2] = cum;
      points[base + 3] = edgeCursor + (edges[i] ?? 0);
      pointCursor += 1;
    }
    let totalLen = cum;
    if (closed && pts.length >= 3) {
      totalLen += Math.hypot(
        (pts[0].x - pts[pts.length - 1].x) * width,
        (pts[0].y - pts[pts.length - 1].y) * height,
      );
    }

    const { color, width: strokeWidth, p } = strokeParams(element.stroke);
    packDashUnits(element.stroke.type, p, totalLen);
    const anim = element.drawAnimation;
    const stagger = String(content.staggerMode ?? 'simultaneous');
    const staggerDelaySec = Math.max(0, finite(content.staggerDelay, 200)) / 1000;
    const globalSpeed = Math.max(0.05, finite(content.globalDrawSpeed, 1));
    // Phase offsets are in animation cycles (raw = t * speed * global * 0.25),
    // so convert the per-element delay from seconds using this element's rate.
    const cycleRate = Math.max(0.05, finite(anim?.drawSpeed, 1)) * globalSpeed * 0.25;
    let phaseOffset = 0;
    let animEnabledOverride: boolean | null = null;
    if (stagger === 'cascade') {
      phaseOffset = -rank * staggerDelaySec * cycleRate;
    } else if (stagger === 'wave') {
      const windowSize = Math.max(1, Math.round(finite(content.waveWindowSize, 3)));
      phaseOffset = -(rank % windowSize) * staggerDelaySec * cycleRate;
    } else if (stagger === 'random') {
      const seed = Math.abs(Math.sin((rank + 1) * 12.9898) * 43758.5453) % 1;
      phaseOffset = -seed * Math.max(staggerDelaySec, 0.05) * 8 * cycleRate;
    } else if (stagger === 'solo') {
      // Solo: only the selected line animates; the rest hold fully drawn.
      animEnabledOverride = element.id === content.selectedElementId;
    }

    const e = packedCount * LINES_ELEMENT_VEC4S * 4;
    elements.fill(0, e, e + LINES_ELEMENT_VEC4S * 4);
    // Slot 16: where this line's chunk boxes start (the shader skips a whole
    // chunk of segments that cannot hold the nearest one).
    elements[e + 16] = chunkCursor;
    chunkCursor += Math.ceil((pts.length - 1 + (closed ? 1 : 0)) / LINES_CHUNK_SEGMENTS);
    elements[e] = STROKE_CODES[element.stroke.type] ?? 0;
    elements[e + 1] = strokeWidth;
    elements[e + 2] = pointStart;
    elements[e + 3] = pts.length;
    elements[e + 4] = finite(color[0], 1);
    elements[e + 5] = finite(color[1], 1);
    elements[e + 6] = finite(color[2], 1);
    elements[e + 7] = finite(color[3], 1);
    for (let i = 0; i < 8; i++) elements[e + 8 + i] = p[i];
    const lv = packedCount * LINES_LIVE_VEC4S * 4;
    live[lv] = step ? 0 : (animEnabledOverride === null ? !!anim?.enabled : (!!anim?.enabled && animEnabledOverride)) ? 1 : 0;
    elements[e + 17] = Math.max(0.05, finite(anim?.drawSpeed, 1));
    elements[e + 18] = LOOP_CODES[String(anim?.loopMode ?? 'loop')] ?? 1;
    elements[e + 19] = EASE_CODES[String(anim?.easing ?? 'linear')] ?? 0;
    live[lv + 1] = step ? step.progress : Math.max(0, Math.min(1, finite(anim?.drawProgress, 1)));
    elements[e + 21] = Math.max(0, Math.min(1, finite(anim?.trailLength, 0)));
    elements[e + 22] = anim?.reverse ? 1 : 0;
    live[lv + 2] = Math.max(0, Math.min(1, finite(element.opacity, 1))) * (step ? step.opacity : 1);
    live[lv + 3] = 0;
    elements[e + 24] = BLEND_CODES[String(element.blendMode ?? 'add')] ?? 1;
    elements[e + 25] = closed ? 1 : 0;
    elements[e + 26] = Math.max(1, totalLen);
    elements[e + 27] = phaseOffset;
    // Motion FX
    const motion = element.motionFx ?? { mode: 'none' as const, amount: 0.5, speed: 1 };
    const motionMode = MOTION_CODES[motion.mode] ?? 0;
    elements[e + 32] = motionMode;
    elements[e + 33] = Math.max(0, Math.min(1, finite(motion.amount, 0.5)));
    elements[e + 34] = Math.max(0, Math.min(4, finite(motion.speed, 1)));
    // Sharp corners (and Chamfer's cut corners) join mitred, not round.
    elements[e + 35] = lineHasSharpJoins(element) ? 1 : 0;
    // e9: Light Up position (set below, once every centre is known), seed,
    // and the draw animation's head feather and taper.
    elements[e + 37] = lineSeed(String(element.id ?? index));
    elements[e + 38] = Math.max(0, Math.min(1, finite(anim?.headFeather, 0)));
    elements[e + 39] = Math.max(0, Math.min(1, finite(anim?.headTaper, 0)));
    // e10: where this line starts on the joined shader path.
    elements[e + 40] = pathCursor;
    elements[e + 41] = rank;
    const motion2 = String(anim?.motion ?? 'draw');
    const motionCode = motion2 === 'boomerang' ? 1 : motion2 === 'chase' ? 2 : motion2 === 'yoyo' ? 3 : 0;
    elements[e + 42] = motionCode + 4 * Math.max(1, Math.min(32, Math.round(finite(anim?.chaseCount, 4))));
    elements[e + 43] = Math.max(0.02, Math.min(0.98, finite(anim?.segment, 0.25)));
    // e11-e12: effects (flicker amount/rate, jitter amount/rate; width by
    // audio, hue cycle speed, strobe rate/amount).
    const fx = (type: string) => (element.effects ?? []).find((f) => f.type === type);
    const fxAmt = (type: string) => Math.max(0, Math.min(1, finite(fx(type)?.amount, 0)));
    const fxSpd = (type: string) => Math.max(0.1, Math.min(8, finite(fx(type)?.speed, 1)));
    elements[e + 44] = fxAmt('flicker'); elements[e + 45] = fxSpd('flicker');
    elements[e + 46] = fxAmt('jitter'); elements[e + 47] = fxSpd('jitter');
    elements[e + 48] = fxAmt('audioWidth') * fxSpd('audioWidth');
    elements[e + 49] = fx('hueCycle') ? fxSpd('hueCycle') * (0.25 + fxAmt('hueCycle')) : 0;
    elements[e + 50] = fx('strobe') ? fxSpd('strobe') : 0; elements[e + 51] = fxAmt('strobe');
    // e13-e14: the Look (edge feather, glow gain, taper start/end; end colour
    // and how far the colour blends toward it along the line).
    const look = element.look ?? {};
    const unit = (v: unknown, d: number) => Math.max(0, Math.min(1, finite(v, d)));
    elements[e + 52] = unit(look.feather, LINE_LOOK_DEFAULTS.feather);
    elements[e + 53] = Math.max(0, Math.min(3, finite(look.glow, LINE_LOOK_DEFAULTS.glow)));
    elements[e + 54] = unit(look.taperStart, 0);
    elements[e + 55] = unit(look.taperEnd, 0);
    const end = Array.isArray(look.endColor) ? look.endColor : LINE_LOOK_DEFAULTS.endColor;
    elements[e + 56] = unit(end[0], 1); elements[e + 57] = unit(end[1], 0.2); elements[e + 58] = unit(end[2], 0.8);
    elements[e + 59] = unit(look.gradient, 0);
    // e15-e16: ripple, sparkle and heartbeat effects (amount, rate).
    elements[e + 60] = fxAmt('ripple'); elements[e + 61] = fxSpd('ripple');
    elements[e + 62] = fxAmt('sparkle'); elements[e + 63] = fxSpd('sparkle');
    elements[e + 64] = fxAmt('heartbeat'); elements[e + 65] = fxSpd('heartbeat');
    pathCursor += Math.max(1, totalLen);
    let lastEdge = 0;
    for (let i = 0; i < pts.length && i < edges.length; i++) lastEdge = Math.max(lastEdge, edges[i]);
    edgeCursor += lastEdge + 1;
    // Bounding box (pixels), padded by stroke reach for early-out culling.
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const point of pts) {
      minX = Math.min(minX, point.x * width);
      minY = Math.min(minY, (1 - point.y) * height);
      maxX = Math.max(maxX, point.x * width);
      maxY = Math.max(maxY, (1 - point.y) * height);
    }
    const styleReach = element.stroke.type === 'neonTube' ? p[1] * 4 : element.stroke.type === 'fiber' ? strokeWidth * 8 : element.stroke.type === 'comet' ? strokeWidth * 8 : 0;
    const reach = strokeWidth * 2 * (1 + 2 * fxAmt('audioWidth')) + Math.max(element.stroke.type === 'neonTube' ? 0 : p[0], 24) + styleReach + finite(content.bloom, 0) * 40 + 24
      + finite(motion.amount, 0) * 80;
    // Spin/orbit/wave move the whole line — disable culling for them.
    if (motionMode === 1 || motionMode === 4 || motionMode === 5) {
      elements[e + 28] = -1e6; elements[e + 29] = -1e6; elements[e + 30] = 1e6; elements[e + 31] = 1e6;
      elements[e + 20] = -1;
    } else {
      elements[e + 28] = minX - reach;
      elements[e + 29] = minY - reach;
      elements[e + 30] = maxX + reach;
      elements[e + 31] = maxY + reach;
      // Slot 20: the padding, so the shader has the box round the points too.
      elements[e + 20] = reach;
    }
    centres.push((minX + maxX) / 2);
    packedCount += 1;
  }

  // Light Up runs across the lines left to right by their centres, spread
  // evenly by rank so a cluster of lines still lights one after another.
  const order = centres.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x || a.i - b.i);
  order.forEach(({ i }, rank) => {
    elements[i * LINES_ELEMENT_VEC4S * 4 + 36] = order.length > 1 ? rank / (order.length - 1) : 0.5;
  });

  const bg = Array.isArray(content.backgroundColor) ? content.backgroundColor : [0, 0, 0, 0];
  data[0] = width;
  data[1] = height;
  data[2] = time;
  data[3] = Math.max(0, Math.min(0.1, finite(options.frameDelta, 1 / 60)));
  data[4] = packedCount;
  data[5] = Math.max(0, Math.min(1, finite(content.bloom, 0)));
  data[6] = Math.max(0, Math.min(1.5, finite(options.audioBass, 0)));
  data[7] = Math.max(0, Math.min(1.5, finite(options.audioTreble, 0)));
  data[8] = Math.max(0, Math.min(1.5, finite(options.audioBeat, 0)));
  data[9] = Math.max(0.05, finite(content.globalDrawSpeed, 1));
  data[10] = String(content.staggerMode ?? 'simultaneous') === 'sequential' ? 1 : 0;
  data[11] = Math.max(0, finite(content.staggerDelay, 200)) / 1000;
  data[12] = Math.max(0, Math.min(1, finite(content.afterglow, 0)));
  data[13] = Math.max(1, Math.round(finite(content.waveWindowSize, 3)));
  data[14] = Math.max(0, LINES_STAGGER_MODE_LIST.indexOf(String(content.staggerMode ?? 'simultaneous')));
  const maskLayerId = content.sharedShaderMode ? String(options.maskLayerId ?? '').trim() : '';
  data[15] = maskLayerId ? 1 : 0;
  data[16] = finite(bg[0], 0);
  data[17] = finite(bg[1], 0);
  data[18] = finite(bg[2], 0);
  data[19] = finite(bg[3], 0);
  // Light Up: mode, speed, share lit at once, fade softness; dim level.
  data[20] = Math.max(0, LINES_REVEAL_MODE_LIST.indexOf(String(content.revealMode ?? 'off')));
  data[21] = Math.max(0.01, Math.min(4, finite(content.revealSpeed, 0.25)));
  data[22] = Math.max(0.02, Math.min(1, finite(content.revealWidth, 0.3)));
  data[23] = Math.max(0, Math.min(1, finite(content.revealFade, 0.6)));
  data[24] = Math.max(0, Math.min(1, finite(content.revealFloor, 0)));
  // Border: mode, the step it is on (from the app's beat), unlit brightness.
  const borderMode = Math.max(0, LINES_BORDER_MODE_LIST.indexOf(String(content.borderMode ?? 'off') as LinesBorderMode));
  data[25] = borderMode;
  data[26] = borderMode ? Math.floor(finite(options.beat, 0) / beatsPerDivision(content.borderRate ?? '1/4') + 1e-6) : 0;
  data[27] = Math.max(0, Math.min(1, finite(content.borderDim, 0)));
  // Shader on line (header 7-8): mapping, tile px, scroll, across; combine, joined, joined length.
  data[28] = Math.max(0, (LINES_SHADER_MAPPING_LIST as readonly string[]).indexOf(String(content.shaderMapping ?? 'window')));
  data[29] = Math.max(20, Math.min(4000, finite(content.shaderTile, 240)));
  data[30] = Math.max(-2, Math.min(2, finite(content.shaderScroll, 0)));
  data[31] = Math.max(0, (LINES_SHADER_ACROSS_LIST as readonly string[]).indexOf(String(content.shaderAcross ?? 'fit')));
  data[32] = Math.max(0, (LINES_SHADER_COMBINE_LIST as readonly string[]).indexOf(String(content.shaderCombine ?? 'replace')));
  data[33] = content.shaderPath === 'joined' ? 1 : 0;
  data[34] = Math.max(1, pathCursor);
  // Afterglow trails: how much of the last frame stays, per 60th of a second.
  const afterglow = Math.max(0, Math.min(1, finite(content.afterglow, 0)));
  data[35] = afterglow > 0.001 ? Math.pow(0.8 + 0.19 * Math.sqrt(afterglow), Math.max(0.25, Math.min(6, finite(options.frameDelta, 1 / 60) * 60))) : 0;

  const sourceId = String(options.sourceId || 'lines-native-source');
  const uniformPrefix = String(options.uniformPrefix || 'lines');
  const uniformId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:uniform`;
  const elementsId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:elements`;
  const pointsId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:points`;
  const liveId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:live`;
  // Storage tables: sent only when their content (or the buffer) changed.
  const elementFloats = Math.max(4, packedCount * LINES_ELEMENT_VEC4S * 4);
  const pointFloats = Math.max(4, pointCursor * 4);
  const liveFloats = Math.max(4, packedCount * LINES_LIVE_VEC4S * 4);
  const tilesId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:tiles`;
  const chunksId = `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:chunks`;
  if (packedCount === 0) { elements.fill(0, 0, 4); live.fill(0, 0, 4); }
  if (pointCursor === 0) points.fill(0, 0, 4);
  const elementBytes = storageBytes(elementFloats, 4096);
  const pointBytes = storageBytes(pointFloats, 4096);
  const liveBytes = storageBytes(liveFloats, 256);
  // Tiles and chunk boxes follow from the tables and the output size.
  const geometryKey = `${width}x${height}|${elementsId}@${elementBytes}|${pointsId}@${pointBytes}|${hashFloats(elements, elementFloats)}|${hashFloats(points, pointFloats)}`;
  const liveKey = `${liveId}@${liveBytes}|${hashFloats(live, liveFloats)}`;
  const sendGeometry = options.uploaded?.geometry !== geometryKey;
  const sendLive = options.uploaded?.live !== liveKey;
  const storage = (id: string, bytes: number, values: Float32Array, floats: number, send: boolean): Record<string, unknown> => ({
    id,
    kind: 'storage-read',
    byte_length: bytes,
    persistent: true,
    ...(send ? { initial_f32: values.slice(0, floats) } : {}),
  });
  const binned = binLines(elements, points, packedCount, chunkCursor, width, height, sendGeometry);
  const tilesBuffer: Record<string, unknown> = { id: tilesId, kind: 'storage-read', byte_length: binned.tileBytes, persistent: true };
  if (binned.tiles) tilesBuffer.initial_u32 = binned.tiles;
  const chunksBuffer: Record<string, unknown> = { id: chunksId, kind: 'storage-read', byte_length: binned.chunkBytes, persistent: true };
  if (binned.chunks) chunksBuffer.initial_f32 = binned.chunks;
  const trails = afterglow > 0.001;
  const tex = (name: string) => `${uniformPrefix}:${sourceId.replace(/[^a-zA-Z0-9:_-]+/g, '_')}:${name}`;
  const frameIndex = Math.max(0, Math.round(options.frameIndex ?? 0));
  const cur = frameIndex % 2 === 0 ? tex('trail-a') : tex('trail-b');
  const prev = frameIndex % 2 === 0 ? tex('trail-b') : tex('trail-a');
  const linesPass: Record<string, unknown> = {
    name: String(options.passName || 'lines-render'),
    shader_id: String(options.shaderId || LINES_NATIVE_SHADER_ID),
    vertex_entry: 'vs_full',
    fragment_entry: 'fs_lines',
    ...(trails ? { target: 'texture', texture: tex('fresh') } : { target: 'source_frame', source_id: sourceId, include_snapshot: !!options.includeSnapshot }),
    seq: frameIndex,
    clear: true,
    clear_color: [0, 0, 0, 0],
    blend: 'replace',
    primitive: 'triangle-list',
    vertex_count: 3,
    instance_count: 1,
    bindings: [
      { binding: 0, resource: uniformId, kind: 'uniform' },
      // Shader Mask source: what that layer displays, or an empty frame.
      maskLayerId
        ? { binding: 1, kind: 'source-frame-texture', source_id: `layer-frame:${maskLayerId}`, allow_missing: true }
        : { binding: 1, kind: 'source-frame-texture', allow_missing: true },
      { binding: 2, kind: 'source-frame-sampler' },
      { binding: 3, resource: elementsId, kind: 'read-only-storage' },
      { binding: 4, resource: pointsId, kind: 'read-only-storage' },
      { binding: 5, resource: liveId, kind: 'read-only-storage' },
      { binding: 6, resource: tilesId, kind: 'read-only-storage' },
      { binding: 7, resource: chunksId, kind: 'read-only-storage' },
    ],
  };
  const renderPasses: Record<string, unknown>[] = [linesPass];
  if (trails) {
    // Afterglow: this frame's lines over the last trail, faded; then shown.
    renderPasses.push({
      name: 'lines-trail', shader_id: LINES_TRAIL_SHADER_ID, vertex_entry: 'vs_full', fragment_entry: 'fs_trail',
      target: 'texture', texture: cur, seq: frameIndex, clear: true, clear_color: [0, 0, 0, 0], blend: 'replace',
      primitive: 'triangle-list', vertex_count: 3, instance_count: 1,
      bindings: [
        { binding: 0, resource: uniformId, kind: 'uniform' },
        { binding: 1, kind: 'graph-texture', texture: tex('fresh') },
        { binding: 2, kind: 'graph-texture', texture: prev },
        { binding: 3, kind: 'source-frame-sampler' },
      ],
    }, {
      name: 'lines-trail-show', shader_id: LINES_TRAIL_SHADER_ID, vertex_entry: 'vs_full', fragment_entry: 'fs_show',
      target: 'source_frame', source_id: sourceId, include_snapshot: !!options.includeSnapshot, seq: frameIndex,
      clear: true, clear_color: [0, 0, 0, 0], blend: 'replace', primitive: 'triangle-list', vertex_count: 3, instance_count: 1,
      bindings: [
        { binding: 1, kind: 'graph-texture', texture: cur },
        { binding: 3, kind: 'source-frame-sampler' },
      ],
    });
  }
  return {
    state: null as null,
    config: {
      ...(trails ? { textures: ['fresh', 'trail-a', 'trail-b'].map((n) => ({ id: tex(n), width, height, format: 'rgba16float' })) } : {}),
      buffers: [
        { id: uniformId, kind: 'uniform', byte_length: LINES_UNIFORM_BYTES, initial_f32: data },
        storage(elementsId, elementBytes, elements, elementFloats, sendGeometry),
        storage(pointsId, pointBytes, points, pointFloats, sendGeometry),
        storage(liveId, liveBytes, live, liveFloats, sendLive),
        tilesBuffer,
        chunksBuffer,
      ],
      passes: [],
      render_passes: renderPasses,
      readbacks: [],
    },
    sourceId,
    passCount: renderPasses.length,
    /** Hand back as `uploaded` next frame so unchanged tables are not re-sent. */
    uploads: { geometry: geometryKey, live: liveKey } as LinesNativeUploads,
  };
}

/**
 * Culling tables, built only when the geometry is sent:
 * - tiles: per screen tile of LINES_TILE_PX, the lines whose culling box
 *   reaches it, in drawing order. Layout (u32): tileCount + 1 offsets into
 *   this same array, then the line indices. A pixel only visits its tile's
 *   lines; every line it skips would have failed its box test anyway, so
 *   the picture is the same as visiting them all.
 * - chunks: per line, one box (min x, min y, max x, max y) per
 *   LINES_CHUNK_SEGMENTS segments, from the very f32 points the shader reads.
 * Sizes are reported either way so the buffers keep their size.
 */
function binLines(
  elements: Float32Array,
  points: Float32Array,
  count: number,
  chunkCount: number,
  width: number,
  height: number,
  build: boolean,
): { tiles: Uint32Array | null; tileBytes: number; chunks: Float32Array | null; chunkBytes: number } {
  const tilesX = Math.ceil(width / LINES_TILE_PX);
  const tilesY = Math.ceil(height / LINES_TILE_PX);
  const tileCount = tilesX * tilesY;
  // Each line's tile range (or none).
  const ranges = new Int32Array(count * 4);
  let listLength = 0;
  for (let i = 0; i < count; i++) {
    const b = i * LINES_ELEMENT_VEC4S * 4 + 28;
    const minX = Math.fround(elements[b]);
    const minY = Math.fround(elements[b + 1]);
    const maxX = Math.fround(elements[b + 2]);
    const maxY = Math.fround(elements[b + 3]);
    let x0 = 0; let y0 = 0; let x1 = tilesX - 1; let y1 = tilesY - 1;
    const finiteBox = Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY);
    if (finiteBox) {
      if (maxX < 0 || maxY < 0 || minX > width || minY > height || minX > maxX || minY > maxY) {
        ranges[i * 4] = 1; ranges[i * 4 + 2] = 0; // empty
        continue;
      }
      x0 = Math.max(0, Math.min(tilesX - 1, Math.floor(minX / LINES_TILE_PX)));
      y0 = Math.max(0, Math.min(tilesY - 1, Math.floor(minY / LINES_TILE_PX)));
      x1 = Math.max(0, Math.min(tilesX - 1, Math.floor(maxX / LINES_TILE_PX)));
      y1 = Math.max(0, Math.min(tilesY - 1, Math.floor(maxY / LINES_TILE_PX)));
    }
    ranges[i * 4] = x0; ranges[i * 4 + 1] = y0; ranges[i * 4 + 2] = x1; ranges[i * 4 + 3] = y1;
    if (x1 >= x0) listLength += (x1 - x0 + 1) * (y1 - y0 + 1);
  }
  const tileWords = tileCount + 1 + listLength;
  const tileBytes = storageBytes(tileWords, 4096);
  const chunkFloats = Math.max(4, chunkCount * 4);
  const chunkBytes = storageBytes(chunkFloats, 4096);
  if (!build) return { tiles: null, tileBytes, chunks: null, chunkBytes };

  const tiles = new Uint32Array(tileWords);
  // Count, then offsets, then fill in drawing order.
  for (let i = 0; i < count; i++) {
    const x0 = ranges[i * 4]; const y0 = ranges[i * 4 + 1]; const x1 = ranges[i * 4 + 2]; const y1 = ranges[i * 4 + 3];
    if (x1 < x0) continue;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) tiles[ty * tilesX + tx + 1] += 1;
  }
  tiles[0] = tileCount + 1;
  for (let t = 1; t <= tileCount; t++) tiles[t] += tiles[t - 1];
  const fill = tiles.slice(0, tileCount);
  for (let i = 0; i < count; i++) {
    const x0 = ranges[i * 4]; const y0 = ranges[i * 4 + 1]; const x1 = ranges[i * 4 + 2]; const y1 = ranges[i * 4 + 3];
    if (x1 < x0) continue;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) tiles[fill[ty * tilesX + tx]++] = i;
  }

  const chunks = new Float32Array(chunkFloats);
  for (let i = 0; i < count; i++) {
    const e = i * LINES_ELEMENT_VEC4S * 4;
    const pointStart = Math.round(elements[e + 2]);
    const pointCount = Math.round(elements[e + 3]);
    const closed = elements[e + 25] > 0.5;
    const chunkStart = Math.round(elements[e + 16]);
    const segCount = pointCount - 1 + (closed ? 1 : 0);
    for (let c = 0; c * LINES_CHUNK_SEGMENTS < segCount; c++) {
      const j0 = c * LINES_CHUNK_SEGMENTS;
      const j1 = Math.min(segCount, j0 + LINES_CHUNK_SEGMENTS);
      let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
      // Segment j runs from point j to point j + 1 (the closing one to point 0).
      for (let j = j0; j <= j1; j++) {
        const k = pointStart + (j >= pointCount ? 0 : j);
        const x = points[k * 4]; const y = points[k * 4 + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      const o = (chunkStart + c) * 4;
      chunks[o] = minX; chunks[o + 1] = minY; chunks[o + 2] = maxX; chunks[o + 3] = maxY;
    }
  }
  return { tiles, tileBytes, chunks, chunkBytes };
}

/**
 * The layer a Lines layer's Shader Mask shows through its lines. The panel
 * stores the source's file (or its id for generated sources); the first
 * other layer whose source matches is the one.
 */
export function linesShaderMaskLayerId(
  linesLayer: { id: string; linesContent?: Partial<LinesContent> | null },
  layers: ReadonlyArray<{ id: string; source?: { src?: string; id?: string; name?: string } | null }>,
): string | null {
  const content = linesLayer.linesContent;
  const wanted = String(content?.sharedShaderSourceId ?? '').trim();
  if (!content?.sharedShaderMode || !wanted) return null;
  for (const other of layers) {
    if (other.id === linesLayer.id || !other.source) continue;
    const { src, id, name } = other.source;
    if (src === wanted || id === wanted || name === wanted) return other.id;
  }
  return null;
}

export const LINES_TRAIL_SHADER_ID = 'lines/trail-v1';
export const LINES_TRAIL_WGSL = /* wgsl */`
struct TrailHeader { h: array<vec4<f32>, 9> }
@group(0) @binding(0) var<uniform> hdr: TrailHeader;
@group(0) @binding(1) var fresh_tex: texture_2d<f32>;
@group(0) @binding(2) var prev_tex: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex
fn vs_full(@builtin(vertex_index) vertex_index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(vec2<f32>(-1.0, -3.0), vec2<f32>(-1.0, 1.0), vec2<f32>(3.0, 1.0));
  let pos = positions[vertex_index];
  var out: VsOut;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = vec2<f32>(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  return out;
}

// This frame's lines over the last trail, which fades a little each frame.
@fragment
fn fs_trail(in: VsOut) -> @location(0) vec4<f32> {
  let decay = hdr.h[8].w;
  let now = textureSampleLevel(fresh_tex, samp, in.uv, 0.0);
  let before = textureSampleLevel(prev_tex, samp, in.uv, 0.0) * decay;
  // Cut the last faint tail to zero so it never sits as a stain.
  let kept = select(before, vec4<f32>(0.0), before.a < 0.004);
  return max(now, kept);
}

@fragment
fn fs_show(in: VsOut) -> @location(0) vec4<f32> {
  return clamp(textureSampleLevel(fresh_tex, samp, in.uv, 0.0), vec4<f32>(0.0), vec4<f32>(1.0));
}
`;

export function getLinesNativeShaderSource() {
  return {
    shaderId: LINES_NATIVE_SHADER_ID,
    stage: 'render' as const,
    entry: 'fs_lines',
    source: LINES_NATIVE_WGSL,
  };
}

export function buildLinesNativePrecompileCommands() {
  const shader = getLinesNativeShaderSource();
  return [{
    type: 'precompile_shader' as const,
    shader_id: shader.shaderId,
    stage: shader.stage,
    entry: shader.entry,
    source: shader.source,
  }, {
    type: 'precompile_shader' as const,
    shader_id: LINES_TRAIL_SHADER_ID,
    stage: 'render' as const,
    entry: 'fs_trail',
    source: LINES_TRAIL_WGSL,
  }];
}

export const LINES_NATIVE_WGSL = /* wgsl */`
struct LinesData {
  header0: vec4<f32>, // width, height, time, delta
  header1: vec4<f32>, // elementCount, bloom, bass, treble
  header2: vec4<f32>, // beat, globalSpeed, sequentialFlag, staggerDelay
  header3: vec4<f32>, // afterglow, waveWindow, staggerMode, shaderMask
  bg: vec4<f32>,
  reveal0: vec4<f32>, // Light Up: mode, speed, share lit, fade
  reveal1: vec4<f32>, // Light Up: dim level; Border: mode, step, dim
  map0: vec4<f32>, // shader on line: mapping, tile px, scroll, across
  map1: vec4<f32>, // shader on line: combine, joined, joined length; afterglow decay
}

@group(0) @binding(0) var<uniform> lines: LinesData;
@group(0) @binding(1) var mask_tex: texture_2d<f32>;
@group(0) @binding(2) var mask_sampler: sampler;
// ${LINES_ELEMENT_VEC4S} vec4s per line (shape, stroke, animation, culling box).
@group(0) @binding(3) var<storage, read> elements: array<vec4<f32>>;
// Per point: x, y (pixels), arc length to here, Border edge number.
@group(0) @binding(4) var<storage, read> points: array<vec4<f32>>;
// Per line: draw animation on, draw progress, opacity (the step sequencer's).
@group(0) @binding(5) var<storage, read> live: array<vec4<f32>>;
// Per ${LINES_TILE_PX} px screen tile: offsets, then the lines whose culling box reaches it.
@group(0) @binding(6) var<storage, read> tiles: array<u32>;
// Per ${LINES_CHUNK_SEGMENTS} segments of a line: the box round their points.
@group(0) @binding(7) var<storage, read> chunks: array<vec4<f32>>;

// Every caller feeds these hashes the clock (flicker ticks, Light Up and
// electric/fire/sparkle noise). sin() of a huge argument keeps no fraction in
// f32 and differs per GPU, so after hours of uptime they freeze or pattern.
// Below the bound the old sin hash is kept bit-for-bit, so the look is
// unchanged; above it an integer PCG hash of the tick / lattice point takes
// over. The bounds clear the largest argument at t = 10 s with max speeds
// (ln_hash ~51k, ln_hash2 ~210k with an 8k px path).
// A seven-segment digit (0-15, hex) in a cell: p.x along -1..1, p.y across -1..1 (up).
fn ln_seven_seg(p: vec2<f32>, value: i32) -> f32 {
  var masks = array<u32, 16>(0x3Fu, 0x06u, 0x5Bu, 0x4Fu, 0x66u, 0x6Du, 0x7Du, 0x07u, 0x7Fu, 0x6Fu, 0x77u, 0x7Cu, 0x39u, 0x5Eu, 0x79u, 0x71u);
  let m = masks[clamp(value, 0, 15)];
  let x = p.x / 0.55;
  let y = p.y / 0.8;
  let th = 0.16;
  var on = 0.0;
  // a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle.
  if ((m & 1u) != 0u && abs(y - 1.0) < th && abs(x) < 0.8) { on = 1.0; }
  if ((m & 2u) != 0u && abs(x - 0.8) < th && y > 0.0 && y < 1.0) { on = 1.0; }
  if ((m & 4u) != 0u && abs(x - 0.8) < th && y < 0.0 && y > -1.0) { on = 1.0; }
  if ((m & 8u) != 0u && abs(y + 1.0) < th && abs(x) < 0.8) { on = 1.0; }
  if ((m & 16u) != 0u && abs(x + 0.8) < th && y < 0.0 && y > -1.0) { on = 1.0; }
  if ((m & 32u) != 0u && abs(x + 0.8) < th && y > 0.0 && y < 1.0) { on = 1.0; }
  if ((m & 64u) != 0u && abs(y) < th && abs(x) < 0.8) { on = 1.0; }
  return on;
}

fn ln_pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn ln_hash(n: f32) -> f32 {
  let a = n * 127.1;
  let k = ln_pcg(bitcast<u32>(i32(n)));
  return select(f32(k >> 8u) * (1.0 / 16777216.0), fract(sin(a) * 43758.5453), abs(a) < 131072.0);
}

fn ln_hash2(p: vec2<f32>) -> f32 {
  let a = dot(p, vec2<f32>(127.1, 311.7));
  let k = ln_pcg(bitcast<u32>(i32(p.x)) ^ ln_pcg(bitcast<u32>(i32(p.y))));
  return select(f32(k >> 8u) * (1.0 / 16777216.0), fract(sin(a) * 43758.5453), abs(a) < 1048576.0);
}

fn ln_noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = ln_hash2(i);
  let b = ln_hash2(i + vec2<f32>(1.0, 0.0));
  let c = ln_hash2(i + vec2<f32>(0.0, 1.0));
  let d = ln_hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn ln_hsv(h: f32, s: f32, v: f32) -> vec3<f32> {
  let p = abs(fract(vec3<f32>(h) + vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3<f32>(3.0));
  return v * mix(vec3<f32>(1.0), clamp(p - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), s);
}

fn ln_value_noise1(x: f32) -> f32 {
  let i = floor(x);
  let f = fract(x);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(ln_hash(i), ln_hash(i + 1.0), u);
}

// Light Up: how lit a line is now. pos is the line's 0-1 place from left to
// right, seed its own random value. The waves sweep a lit band across the
// lines; Random lights each line while its own slow noise is high.
fn ln_light_up(pos: f32, seed: f32, t: f32) -> f32 {
  let mode = i32(floor(lines.reveal0.x + 0.5));
  if (mode == 0) { return 1.0; }
  let speed = lines.reveal0.y;
  let width = lines.reveal0.z;
  let fade = lines.reveal0.w;
  let dim = lines.reveal1.x;
  var lit = 0.0;
  if (mode == 4) {
    let n = ln_value_noise1(t * speed * 2.0 + seed * 113.0);
    let threshold = 1.0 - width;
    let soft = 0.02 + fade * 0.3;
    lit = smoothstep(threshold - soft, threshold + soft, n);
  } else {
    var u = pos;
    if (mode == 2) { u = 1.0 - pos; }
    var g = fract(t * speed);
    if (mode == 3) { g = 1.0 - abs(1.0 - 2.0 * fract(t * speed * 0.5)); }
    let half_band = width * 0.5;
    let front = -half_band + g * (1.0 + 2.0 * half_band);
    let d = abs(u - front);
    let soft = max(0.001, half_band * fade);
    lit = 1.0 - smoothstep(half_band - soft, half_band, d);
  }
  return dim + (1.0 - dim) * lit;
}

// Draw head: fade (feather) and thin (taper) the line just behind the
// leading edge. behind is how far back from the head, as a share of the line.
fn ln_head_alpha(behind: f32, feather: f32) -> f32 {
  if (feather <= 0.001) { return 1.0; }
  return smoothstep(0.0, feather * 0.35, behind);
}

fn ln_head_width(behind: f32, taper: f32) -> f32 {
  if (taper <= 0.001) { return 1.0; }
  return mix(0.08, 1.0, smoothstep(0.0, taper * 0.35, behind));
}

// Whether a line whose points are all at least near_d from the pixel gives
// it nothing: a segment is never nearer than near_d, and a mitred corner's
// distance is at least (distance to its corner - 3 half widths) / 2.5.
// Past half the width + the 1.5 px edge the hard-edged styles have exactly
// no coverage, and the glow, neon and laser halos are bounded under the
// 0.0015 cut-off the line loop skips at. So skipping changes nothing.
fn ln_beyond_line(near_d: f32, width: f32, sharp: bool, hard_edge: bool, stroke_type: i32, e1: vec4<f32>, e2: vec4<f32>,
  opacity: f32, light: f32, beat: f32, motion_mode: i32, motion_amt: f32) -> bool {
  var lb = near_d;
  if (sharp) { lb = min(lb, (near_d - 1.5 * width) / 2.5); }
  lb = lb - 0.1;
  if (!(lb >= width * 0.5 + 1.5)) { return false; }
  if (hard_edge) { return true; }
  var gain = max(opacity, 1.0) * max(light, 1.0);
  if (motion_mode == 6) { gain = gain * (1.0 + max(beat * motion_amt * 0.6, 0.0)); }
  var upper = 1.0;
  if (stroke_type == 3) {
    let g = max(1.0, e2.x) * (1.0 + beat * 0.35);
    upper = max(e1.a, 0.0) * max(e2.y, 0.0) * exp(-lb * lb / (2.0 * g * g)) * gain;
  } else if (stroke_type == 4) {
    let g = max(1.0, e2.x);
    upper = max(e1.a, 0.0) * 0.8 * exp(-lb * lb / (2.0 * g * g)) * max(1.0, 1.0 - e2.z) * (1.0 + max(beat * 0.2, 0.0)) * gain;
  } else {
    upper = max(e1.a, 0.0) * max(e2.y, 0.0) * exp(-lb / max(2.0, width * 4.0)) * gain;
  }
  return upper < 0.00147;
}

fn ln_ease(p: f32, mode: i32) -> f32 {
  if (mode == 1) { return p * p; }
  if (mode == 2) { return 1.0 - (1.0 - p) * (1.0 - p); }
  if (mode == 3) { return p * p * (3.0 - 2.0 * p); }
  return p;
}

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex
fn vs_full(@builtin(vertex_index) vertex_index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(3.0, 1.0)
  );
  let pos = positions[vertex_index];
  var out: VsOut;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = vec2<f32>(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  return out;
}

@fragment
fn fs_lines(in: VsOut) -> @location(0) vec4<f32> {
  let res = lines.header0.xy;
  let t = lines.header0.z;
  let element_count = i32(floor(lines.header1.x + 0.5));
  let bloom = lines.header1.y;
  let bass = lines.header1.z;
  let treble = lines.header1.w;
  let beat = lines.header2.x;
  let global_speed = lines.header2.y;
  let afterglow = lines.header3.x;
  let p = in.uv * res;

  var col = lines.bg.rgb * lines.bg.a;
  var acc_a = lines.bg.a;
  // Shader Mask: lines are windows onto another layer's picture.
  let mask_on = lines.header3.w > 0.5;
  let map_mode = i32(floor(lines.map0.x + 0.5));
  let window_px = textureSampleLevel(mask_tex, mask_sampler, in.uv, 0.0);

  // Only the lines binned to this pixel's tile, in drawing order.
  let tiles_x = u32(ceil(res.x / ${LINES_TILE_PX}.0));
  let tiles_y = u32(ceil(res.y / ${LINES_TILE_PX}.0));
  let tile = min(u32(max(p.y, 0.0) / ${LINES_TILE_PX}.0), tiles_y - 1u) * tiles_x
    + min(u32(max(p.x, 0.0) / ${LINES_TILE_PX}.0), tiles_x - 1u);
  let tile_end = tiles[tile + 1u];
  for (var ti = tiles[tile]; ti < tile_end; ti = ti + 1u) {
    let e = i32(tiles[ti]);
    let base = e * ${LINES_ELEMENT_VEC4S};
    let e7 = elements[base + 7];
    if (p.x < e7.x || p.y < e7.y || p.x > e7.z || p.y > e7.w) { continue; }
    let e9 = elements[base + 9];
    let light = ln_light_up(e9.x, e9.y, t);
    if (light <= 0.001) { continue; }
    let lv = live[e];
    let e0 = elements[base];
    let e1 = elements[base + 1];
    let e2 = elements[base + 2];
    let e3 = elements[base + 3];
    let e4 = elements[base + 4];
    let e5 = elements[base + 5];
    let e6 = elements[base + 6];
    let e8 = elements[base + 8];
    let stroke_type = i32(floor(e0.x + 0.5));
    let motion_mode = i32(floor(e8.x + 0.5));
    let motion_amt = e8.y;
    let motion_speed = max(0.05, e8.z);
    var width = max(0.5, e0.y);
    // Whole-line motion: transform the query point so the entire stroke
    // (any type) moves as one — wave ripples, spin rotates, orbit drifts.
    var q = p;
    if (motion_mode == 1) {
      q.x = q.x + sin(q.y * 0.014 * (0.5 + motion_speed) + t * motion_speed * 2.2) * motion_amt * 46.0;
      q.y = q.y + cos(q.x * 0.011 * (0.5 + motion_speed) + t * motion_speed * 1.7) * motion_amt * 30.0;
    } else if (motion_mode == 2) {
      width = width * (1.0 + motion_amt * 0.7 * sin(t * motion_speed * 2.4));
    } else if (motion_mode == 4) {
      let center = res * 0.5;
      let ang = t * motion_speed * 0.6;
      let ca = cos(-ang); let sa = sin(-ang);
      let rel = q - center;
      q = center + vec2<f32>(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
    } else if (motion_mode == 5) {
      let orbit_r = motion_amt * 120.0;
      q = q - vec2<f32>(cos(t * motion_speed * 1.3), sin(t * motion_speed * 1.3)) * orbit_r;
    } else if (motion_mode == 6) {
      width = width * (1.0 + bass * motion_amt * 1.2);
    }
    // Effects (e11, e12).
    let e11 = elements[base + 11];
    let e12 = elements[base + 12];
    if (e12.x > 0.001) { width = width * (1.0 + bass * e12.x * 1.5); }
    let point_start = i32(floor(e0.z + 0.5));
    let point_count = i32(floor(e0.w + 0.5));
    let closed = e6.y > 0.5;
    let sharp_joins = e8.w > 0.5;
    let total_len = max(1.0, e6.z);
    if (point_count < 2) { continue; }

    // Nearest segment: distance + arc position at projection.
    var best_d = 1e9;
    var best_s = 0.0;
    var best_side = 1.0;
    var best_edge = 0.0;
    let seg_count = point_count - 1 + select(0, 1, closed);
    // The search ends on the first segment at the smallest distance, so a
    // segment farther than that can be skipped without changing anything.
    // Whole chunks are skipped when their box is farther (by a margin that
    // covers rounding) than the nearest found so far, or than a point of
    // the line: a round-ended segment is never farther than its own start.
    // (Sharp lines cut their segment ends flat, so only the first test.)
    let chunk_start = i32(floor(e4.x + 0.5));
    let chunk_count = (seg_count + ${LINES_CHUNK_SEGMENTS - 1}) / ${LINES_CHUNK_SEGMENTS};
    var reach_d = 1e9;
    // Nothing of this line can reach the pixel: skip it before the search
    // (ln_beyond_line). Not with Bloom, whose halo has no edge.
    let hard_edge = stroke_type <= 2 || (stroke_type >= 7 && stroke_type <= 11) || stroke_type == 13 || stroke_type == 17 || stroke_type == 21;
    let can_cull = bloom <= 0.001 && (hard_edge || stroke_type == 3 || stroke_type == 4 || stroke_type == 12);
    if (can_cull) {
      // First the box round all the points (the culling box less its
      // padding), then, if that is not enough, the chunk boxes.
      var near_d = 0.0;
      if (e5.x >= 0.0) {
        let tight = e7 + vec4<f32>(e5.x, e5.x, -e5.x, -e5.x);
        near_d = length(max(max(tight.xy - q, q - tight.zw), vec2<f32>(0.0)));
      }
      var gone = ln_beyond_line(near_d, width, sharp_joins, hard_edge, stroke_type, e1, e2, lv.z, light, beat, motion_mode, motion_amt);
      if (!gone && chunk_count > 1) {
        near_d = 1e9;
        for (var c = 0; c < chunk_count; c = c + 1) {
          let box = chunks[chunk_start + c];
          near_d = min(near_d, length(max(max(box.xy - q, q - box.zw), vec2<f32>(0.0))));
        }
        gone = ln_beyond_line(near_d, width, sharp_joins, hard_edge, stroke_type, e1, e2, lv.z, light, beat, motion_mode, motion_amt);
      }
      if (gone) { continue; }
    }
    if (!sharp_joins && chunk_count > 1) {
      for (var c = 0; c < chunk_count; c = c + 1) {
        reach_d = min(reach_d, length(q - points[point_start + c * ${LINES_CHUNK_SEGMENTS}].xy));
      }
    }
    for (var c = 0; c < chunk_count; c = c + 1) {
      let box = chunks[chunk_start + c];
      let out_d = max(max(box.xy - q, q - box.zw), vec2<f32>(0.0));
      if (length(out_d) > min(best_d, reach_d) + 0.05) { continue; }
      let j_end = min(seg_count, (c + 1) * ${LINES_CHUNK_SEGMENTS});
      for (var j = c * ${LINES_CHUNK_SEGMENTS}; j < j_end; j = j + 1) {
        let ia = point_start + j;
        var ib = ia + 1;
        if (j == point_count - 1) { ib = point_start; }
        let pa = points[ia];
        let pb = points[ib];
        let a = pa.xy;
        let b = pb.xy;
        let ab = b - a;
        let seg_len = max(length(ab), 0.0001);
        let h_raw = dot(q - a, ab) / (seg_len * seg_len);
        let h = clamp(h_raw, 0.0, 1.0);
        var d = length(q - a - ab * h);
        if (sharp_joins) {
          // Flat ends where segments meet (the join below fills the corner);
          // round ends only at an open line's own two ends.
          let start_joint = closed || j > 0;
          let end_joint = closed || j < seg_count - 1;
          if ((h_raw < 0.0 && start_joint) || (h_raw > 1.0 && end_joint)) { d = 1e9; }
        }
        if (d < best_d) {
          best_d = d;
          best_side = select(-1.0, 1.0, ab.x * (q.y - a.y) - ab.y * (q.x - a.x) >= 0.0);
          best_edge = pa.w;
          var seg_end_cum = pb.z;
          if (j == point_count - 1) { seg_end_cum = total_len; }
          best_s = pa.z + h * (seg_end_cum - pa.z + select(0.0, seg_len, seg_end_cum < pa.z));
          if (j == point_count - 1) { best_s = pa.z + h * seg_len; }
        }
      }
    }

    if (sharp_joins) {
      // Mitred corners: the outer wedge between the two segments, out to the
      // point where their outer edges meet, cut flat (bevel) beyond four half
      // widths so a very acute corner does not spike.
      let half_join = width * 0.5;
      let joints = select(point_count - 2, point_count, closed);
      for (var k = 0; k < joints; k = k + 1) {
        var vi = k + 1;
        if (closed) { vi = k; }
        let iv = point_start + vi;
        var ip = iv - 1;
        if (vi == 0) { ip = point_start + point_count - 1; }
        var inx = iv + 1;
        if (vi == point_count - 1) { inx = point_start; }
        let corner = points[iv].xy;
        let u = normalize(corner - points[ip].xy + vec2<f32>(1e-6, 0.0));
        let v = normalize(points[inx].xy - corner + vec2<f32>(1e-6, 0.0));
        let r = q - corner;
        if (dot(r, u) >= 0.0 && dot(r, v) <= 0.0) {
          let perp = max(abs(u.x * r.y - u.y * r.x), abs(v.x * r.y - v.y * r.x));
          let bis = normalize(u - v + vec2<f32>(1e-6, 0.0));
          let dj = max(perp, dot(r, bis) - 3.0 * half_join);
          if (dj < best_d) { best_d = dj; best_s = points[iv].z; }
        }
      }
    }

    var s_norm = clamp(best_s / total_len, 0.0, 1.0);
    // Look: taper toward the drawn start and end (open lines).
    let e13 = elements[base + 13];
    if (!closed && (e13.z > 0.001 || e13.w > 0.001)) {
      var taper = 1.0;
      if (e13.z > 0.001) { taper = min(taper, smoothstep(0.0, e13.z, s_norm)); }
      if (e13.w > 0.001) { taper = min(taper, smoothstep(0.0, e13.w, 1.0 - s_norm)); }
      width = width * mix(0.06, 1.0, taper);
    }
    if (e5.z > 0.5) { s_norm = 1.0 - s_norm; }

    // Draw animation window.
    var vis = 1.0;
    var head_width = 1.0;
    let anim_enabled = lv.x > 0.5;
    let loop_mode = i32(floor(e4.z + 0.5));
    let sequential = lines.header2.z > 0.5;
    if (anim_enabled && sequential) {
      // One line draws at a time: the timeline is sliced into per-element
      // slots (draw duration + stagger delay). Lines before their slot are
      // hidden, the active slot draws on, completed slots hold fully drawn.
      let n = max(1.0, f32(element_count));
      let draw_dur = 4.0 / max(0.1, e4.y * global_speed);
      let slot_len = draw_dur + lines.header2.w;
      let total = slot_len * n;
      let local = t - floor(t / total) * total;
      let slot = i32(floor(local / slot_len));
      // This line's place in the order (Order: drawn, left to right, ...).
      let rank = i32(floor(elements[base + 10].y + 0.5));
      if (slot < rank) {
        vis = 0.0;
      } else if (slot == rank) {
        let in_slot = local - f32(rank) * slot_len;
        var prog = clamp(in_slot / draw_dur, 0.0, 1.0);
        prog = ln_ease(prog, i32(floor(e4.w + 0.5)));
        if (s_norm > prog) {
          vis = 0.0;
        } else {
          let trail = e5.y;
          if (trail > 0.001) {
            let window = max(0.03, 1.0 - trail) * (1.0 + afterglow * 3.0);
            vis = 1.0 - clamp((prog - s_norm) / window, 0.0, 1.0);
          }
          if (prog < 0.999) {
            vis = vis * ln_head_alpha(prog - s_norm, e9.z);
            head_width = ln_head_width(prog - s_norm, e9.w);
          }
        }
      }
    } else if (anim_enabled) {
      // An animated line draws from its start. Draw Progress (live y) is the
      // static amount; adding it here left a Once animation (Draw Progress
      // defaults to 1) finished before it began.
      let raw = (t * e4.y * global_speed * 0.25) + e6.w;
      var prog = lv.y;
      // Motion along the line (e10.z: kind + 4 x count, e10.w: segment).
      let e10m = elements[base + 10];
      let move_code = i32(floor(e10m.z + 0.5));
      let move_mode = move_code % 4;
      let move_count = f32(max(1, move_code / 4));
      let seg = clamp(e10m.w, 0.02, 0.98);
      let soft = max(0.003, e9.z * seg * 0.5);
      if (move_mode == 1) {
        // Boomerang: a lit piece runs from end to end and back.
        var pos = 1.0 - abs(1.0 - 2.0 * fract(raw * 0.5));
        if (loop_mode == 0) { pos = clamp(raw, 0.0, 1.0); }
        if (loop_mode == 1 || loop_mode == 3) { pos = fract(raw); }
        pos = ln_ease(pos, i32(floor(e4.w + 0.5)));
        let centre = mix(seg * 0.5, 1.0 - seg * 0.5, pos);
        vis = 1.0 - smoothstep(-soft, soft, abs(s_norm - centre) - seg * 0.5);
      } else if (move_mode == 3) {
        // Yoyo: draws on from the start, then wipes off into the end; with
        // ping-pong it then comes back the other way. Always on the line.
        var p = fract(raw * 0.5) * 4.0;
        if (loop_mode == 0) { p = clamp(raw, 0.0, 1.0) * 2.0; }
        if (loop_mode == 1 || loop_mode == 3) { p = fract(raw) * 2.0; }
        let phase = min(3, i32(floor(p)));
        let q = ln_ease(clamp(p - f32(phase), 0.0, 1.0), i32(floor(e4.w + 0.5)));
        var a = 0.0;
        var b = q;
        if (phase == 1) { a = q; b = 1.0; }
        if (phase == 2) { a = 1.0 - q; b = 1.0; }
        if (phase == 3) { a = 0.0; b = 1.0 - q; }
        if (p >= 2.0 && loop_mode != 2) { a = 1.0; b = 1.0; }
        let ys = max(0.003, e9.z * 0.15);
        var lo = 1.0;
        if (a > 0.0) { lo = smoothstep(a - ys, a, s_norm); }
        var hi = 1.0;
        if (b < 1.0) { hi = 1.0 - smoothstep(b, b + ys, s_norm); }
        vis = lo * hi;
        if (b - a < 0.0005) { vis = 0.0; }
      } else if (move_mode == 2) {
        // Chase: evenly spaced pieces travelling along the line.
        let u = fract(s_norm * move_count - raw);
        vis = (1.0 - smoothstep(seg - soft * move_count, seg, u)) * smoothstep(0.0, soft * move_count, u);
      } else if (loop_mode == 0) {
        prog = clamp(raw, 0.0, 1.0);
      } else if (loop_mode == 2) {
        prog = 1.0 - abs(1.0 - 2.0 * fract(raw * 0.5));
      } else {
        prog = fract(raw);
      }
      prog = ln_ease(prog, i32(floor(e4.w + 0.5)));
      if (move_mode != 0) {
        // vis set by the motion above
      } else if (s_norm > prog) {
        vis = 0.0;
      } else {
        var trail = e5.y;
        if (loop_mode == 3 && trail < 0.05) { trail = 0.6; }
        if (trail > 0.001) {
          let window = max(0.03, 1.0 - trail) * (1.0 + afterglow * 3.0);
          vis = 1.0 - clamp((prog - s_norm) / window, 0.0, 1.0);
        }
        if (prog < 0.999) {
          vis = vis * ln_head_alpha(prog - s_norm, e9.z);
          head_width = ln_head_width(prog - s_norm, e9.w);
        }
      }
    } else {
      if (s_norm > lv.y) { vis = 0.0; }
    }
    // Border: edges lit in a pattern on the beat.
    let border_mode = i32(floor(lines.reveal1.y + 0.5));
    if (border_mode > 0) {
      let bstep = i32(floor(lines.reveal1.z + 0.5));
      let edge = i32(floor(best_edge + 0.5));
      var lit = true;
      if (border_mode == 1) { lit = (bstep % 2) == 0; }
      if (border_mode == 2) { lit = ((edge + bstep) % 2) == 0; }
      if (border_mode == 3) { lit = (((edge - bstep) % 4) + 4) % 4 == 0; }
      if (!lit) { vis = vis * clamp(lines.reveal1.w, 0.0, 1.0); }
    }
    if (vis <= 0.001 && stroke_type != 7 && stroke_type != 8) { continue; }

    let aa = 1.5;
    width = width * head_width;
    let half_w = width * 0.5;
    let d = best_d;
    var cov = 1.0 - smoothstep(half_w - aa, half_w + aa, d);
    var out_rgb = e1.rgb;
    var out_a = e1.a * cov;

    if (stroke_type == 1) {
      // dashed
      let cycle = max(1.0, e2.x + e2.y);
      let phase = best_s + select(0.0, t * e2.w, e2.z > 0.5);
      let dash_len = e2.x * mix(1.0, 0.25 + 1.5 * ln_hash(floor(phase / cycle) * 7.3 + e9.y * 13.0), clamp(e3.y, 0.0, 1.0));
      let in_cycle = fract(phase / cycle) * cycle;
      let soft = max(aa * 0.5, e3.x * dash_len * 0.5);
      let on_dash = select(step(in_cycle, dash_len), smoothstep(0.0, soft, in_cycle) * (1.0 - smoothstep(dash_len - soft, dash_len, in_cycle)), e3.x > 0.001);
      out_a = out_a * on_dash;
    } else if (stroke_type == 2) {
      // dotted
      let spacing = max(1.0, e2.y);
      let phase = best_s + select(0.0, t * e2.w, e2.z > 0.5);
      let local = fract(phase / spacing) * spacing - spacing * 0.5;
      // Each dot is e2.x long along the line and as thick as the stroke
      // (round-ended), like the WebGL path; never shorter than round.
      let dot_i = floor(phase / spacing);
      let size_k = mix(1.0, 0.35 + 1.0 * ln_hash(dot_i * 5.1 + e9.y * 17.0), clamp(e3.x, 0.0, 1.0));
      let dot_hw = half_w * size_k;
      let half_len = max(0.0, e2.x * 0.5 * size_k - dot_hw);
      let dot_d = length(vec2<f32>(max(abs(local) - half_len, 0.0), d));
      let twinkle = mix(1.0, 0.25 + 0.75 * ln_hash(dot_i * 3.3 + floor(t * 6.0 + ln_hash(dot_i) * 6.0)), clamp(e3.y, 0.0, 1.0));
      out_a = e1.a * (1.0 - smoothstep(dot_hw - aa, dot_hw + aa, dot_d)) * twinkle;
    } else if (stroke_type == 3) {
      // glow (audio: beat swells the halo)
      let pulse = select(1.0, 0.75 + 0.25 * sin(t * e2.z * 6.28318), e2.z > 0.01);
      let glow_size = max(1.0, e2.x) * (1.0 + beat * 0.35);
      let gauss = exp(-d * d / (2.0 * glow_size * glow_size));
      let tail = 1.0 / (1.0 + d * d / (glow_size * glow_size));
      let halo = e2.y * pulse * mix(gauss, tail, clamp(e3.x, 0.0, 1.0));
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), cov * clamp(e2.w, 0.0, 1.0));
      out_a = clamp(e1.a * (cov + halo), 0.0, 1.0);
    } else if (stroke_type == 4) {
      // neon with flicker
      let flick = 1.0 - e2.z * step(0.72, ln_hash(floor(t * max(0.5, e2.y) * 8.0)));
      let halo = exp(-d * d / (2.0 * max(1.0, e2.x) * max(1.0, e2.x)));
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), cov * e2.w);
      out_a = clamp(e1.a * (cov + halo * e3.x) * flick * (1.0 + beat * e3.y), 0.0, 1.0);
    } else if (stroke_type == 5) {
      // electric: jittered arcs + branches (treble-charged)
      let arc = e2.x * (1.0 + treble * 0.8);
      var energy = 0.0;
      let branch_count = i32(floor(e2.z + 0.5)) + 1;
      for (var k = 0; k < 5; k = k + 1) {
        if (k >= branch_count) { break; }
        let n = ln_noise(vec2<f32>(best_s * 0.02 * max(0.2, e2.w) + f32(k) * 13.7, t * max(0.2, e2.y) * 3.0));
        let offset = (n - 0.5) * arc * width * 6.0;
        let dd = abs(d - abs(offset));
        let arc_w = max(0.8, width * e3.y);
        energy = energy + exp(-dd * dd / (2.0 * arc_w * arc_w));
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), clamp(energy * e3.x, 0.0, min(1.0, e3.x * 1.5)));
      out_a = clamp(e1.a * energy, 0.0, 1.0);
    } else if (stroke_type == 6) {
      // fire: rising flame noise above the line (bass-fed)
      let speed = max(0.2, e2.y);
      let turb = max(0.2, e2.z);
      let n = ln_noise(vec2<f32>(best_s * 0.03 * turb, d * 0.08 * turb - t * speed * 4.0));
      let n2 = ln_noise(vec2<f32>(best_s * 0.09 * turb + 40.0, d * 0.16 * turb - t * speed * 7.0));
      let flame_h = width * (2.0 + e2.x * 4.0) * (0.5 + n * 0.8 + n2 * 0.4) * (1.0 + bass * 0.6) * max(0.2, e2.w);
      let flame = clamp(1.0 - d / max(flame_h, 1.0), 0.0, 1.0);
      let heat = flame * flame;
      out_rgb = mix(mix(e1.rgb, vec3<f32>(1.0, 0.9, 0.35), clamp(e3.x, 0.0, 1.0)), e1.rgb, clamp(1.0 - heat, 0.0, 1.0));
      out_a = clamp(e1.a * (cov + heat * e2.x), 0.0, 1.0);
    } else if (stroke_type == 7) {
      // snake(s)
      let count = max(1.0, e3.y);
      var energy = 0.0;
      var head = 0.0;
      for (var k = 0; k < 8; k = k + 1) {
        if (f32(k) >= count) { break; }
        let head_pos = fract(t * e2.y * global_speed * 0.15 + f32(k) / count + e6.w);
        var rel = head_pos - s_norm;
        rel = rel - floor(rel);
        if (rel < e2.x) {
          var seg = 1.0;
          if (e2.z > 0.5) { seg = 1.0 - rel / e2.x; }
          energy = max(energy, seg);
          if (e2.w > 0.5 && rel < e3.z) { head = max(head, 1.0 - rel / max(0.001, e3.z)); }
        }
        if (e3.x > 0.5) {
          var rel2 = s_norm - (1.0 - head_pos);
          rel2 = rel2 - floor(rel2);
          if (rel2 < e2.x) { energy = max(energy, select(1.0, 1.0 - rel2 / e2.x, e2.z > 0.5)); }
        }
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), head * e3.w);
      out_a = clamp(e1.a * cov * energy + head * cov, 0.0, 1.0);
    } else if (stroke_type == 8) {
      // multi-tail with per-tail hue shift
      let count = max(2.0, e2.x);
      var energy = 0.0;
      var tail_rgb = e1.rgb;
      for (var k = 0; k < 12; k = k + 1) {
        if (f32(k) >= count) { break; }
        let head_pos = fract(t * e2.w * global_speed * 0.15 + f32(k) * max(0.02, e2.z) + e6.w);
        var rel = head_pos - s_norm;
        rel = rel - floor(rel);
        if (rel < e2.y) {
          var seg = 1.0;
          if (e3.x > 0.5) { seg = 1.0 - rel / e2.y; }
          if (seg > energy) {
            energy = seg;
            if (e3.z > 0.5) {
              tail_rgb = ln_hsv(fract(f32(k) * e3.w * 0.25), 0.85, 1.0);
            }
          }
          if (e3.y > 0.5 && rel < 0.02) { energy = max(energy, 1.3 - rel * 15.0); }
        }
      }
      out_rgb = tail_rgb;
      out_a = clamp(e1.a * cov * energy, 0.0, 1.0);
    } else if (stroke_type == 9) {
      // pulse: travelling gaussians
      let count = max(1.0, e2.x);
      var energy = e3.x;
      for (var k = 0; k < 12; k = k + 1) {
        if (f32(k) >= count) { break; }
        var center = fract(t * e2.y * 0.2 + f32(k) / count);
        if (i32(floor(e2.w + 0.5)) == 1) { center = 1.0 - center; }
        var dd = abs(s_norm - center);
        dd = min(dd, 1.0 - dd);
        energy = max(energy, exp(-dd * dd / (2.0 * e2.z * e2.z * 0.25)));
        if (i32(floor(e2.w + 0.5)) == 2) {
          var dd2 = abs(s_norm - (1.0 - center));
          dd2 = min(dd2, 1.0 - dd2);
          energy = max(energy, exp(-dd2 * dd2 / (2.0 * e2.z * e2.z * 0.25)));
        }
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), clamp((energy - e3.x) * e3.y, 0.0, 1.0));
      out_a = clamp(e1.a * cov * energy, 0.0, 1.0);
    } else if (stroke_type == 10) {
      // scanner beam sweep
      let pos = select(1.0 - abs(1.0 - 2.0 * fract(t * e2.y * 0.25)), fract(t * e2.y * 0.25), e3.y > 0.5);
      let dd = s_norm - pos;
      var energy = exp(-dd * dd / (2.0 * e2.x * e2.x * 0.25));
      if (dd < 0.0) { energy = max(energy, e2.z * exp(dd * 8.0 / max(0.05, e2.z))); }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), energy * e3.x);
      out_a = clamp(e1.a * cov * (e2.w + energy), 0.0, 1.0);
    } else if (stroke_type == 11) {
      // rainbow along path
      var hue = fract(s_norm * e2.w + t * e2.z);
      if (e3.x >= 1.0) { hue = floor(hue * e3.x) / e3.x; }
      out_rgb = ln_hsv(hue, e2.x, e2.y);
      out_a = cov;
    } else if (stroke_type == 12) {
      // laser: hot core + atmospheric scatter (beat boost)
      let flick = 1.0 - e2.z * 0.5 * ln_hash(floor(t * 24.0));
      let intensity = e2.x * flick * (1.0 + beat * 0.4);
      let core = 1.0 - smoothstep(half_w * e2.w - aa, half_w * e2.w + aa, d);
      let scatter = e2.y * exp(-d / max(2.0, width * 4.0));
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), core * e3.x);
      out_a = clamp(e1.a * (core * intensity + scatter), 0.0, 1.0);
    } else if (stroke_type == 13) {
      // pipe: 3D tube illusion
      let h = clamp(d / half_w, 0.0, 1.0);
      let body = sqrt(max(0.0, 1.0 - h * h));
      let depth_shade = mix(1.0, body, e2.x);
      let spec_pos = e3.w;
      let spec_pow = mix(24.0, 4.0, clamp(e2.w, 0.0, 1.0));
      let spec = e2.z * pow(max(0.0, 1.0 - abs(h - spec_pos) * 2.2), spec_pow);
      let edge = e2.y * smoothstep(0.62, 0.98, h);
      let edge_rgb = vec3<f32>(e3.x, e3.y, e3.z);
      out_rgb = clamp(e1.rgb * depth_shade + vec3<f32>(spec) + edge_rgb * edge * 0.6, vec3<f32>(0.0), vec3<f32>(1.0));
      out_a = e1.a * cov;
    } else if (stroke_type == 14) {
      // neon tube: two glass rails with a dark gap, mounting clips, gas buzz
      let gap = clamp(e2.x, 0.1, 0.8) * half_w;
      let rail_w = max(0.75, (half_w - gap) * 0.5);
      let rail_c = gap + rail_w;
      let rd = abs(d - rail_c);
      let rail = 1.0 - smoothstep(rail_w - aa, rail_w + aa, rd);
      let glow_size = max(1.0, e2.y);
      let halo = exp(-rd * rd / (2.0 * glow_size * glow_size)) * e3.y;
      let buzz = 1.0 - e2.w * 0.35 * step(0.8, ln_hash(floor(t * 30.0) + e9.y * 97.0));
      var clip = 1.0;
      if (e2.z > 1.0) {
        let local = abs(fract(best_s / e2.z) - 0.5) * e2.z;
        clip = smoothstep(width * 0.3, width * 0.42, local);
      }
      // Clips: short dark sleeves over the glass; the glow carries on behind them.
      let sleeve = (1.0 - clip) * (1.0 - smoothstep(half_w + 1.0, half_w + 2.5, d));
      out_rgb = mix(mix(e1.rgb, vec3<f32>(1.0), rail * e3.x), vec3<f32>(0.04), sleeve);
      out_a = clamp(e1.a * (rail * (1.0 - sleeve) + halo * (1.0 - sleeve * 0.6) + sleeve * 0.9) * buzz, 0.0, 1.0);
    } else if (stroke_type == 15) {
      // fiber optic: white-hot filament in a soft glass sheath, light leaking at bends and ends
      let core_w = max(0.6, half_w * e2.w);
      let core = exp(-d * d / (2.0 * core_w * core_w));
      let sheath = (1.0 - smoothstep(half_w * 0.6, half_w * max(1.2, e2.x), d)) * 0.35;
      let shimmer = 1.0 + e2.y * 0.5 * (ln_noise(vec2<f32>(best_s * 0.04 - t * 1.5, t * 0.7)) - 0.5);
      // Light leaking out of the two cut ends (an open line only), round from each end point.
      var leak = 0.0;
      if (!closed) {
        let sigma = max(3.0, width * 1.6);
        let r0 = q - points[point_start].xy;
        let r1 = q - points[point_start + point_count - 1].xy;
        leak = e2.z * (exp(-dot(r0, r0) / (2.0 * sigma * sigma)) + exp(-dot(r1, r1) / (2.0 * sigma * sigma)));
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), clamp(core * e3.x + leak * 0.5, 0.0, 1.0));
      out_a = clamp(e1.a * (core * 1.2 + sheath) * shimmer + leak, 0.0, 1.0);
    } else if (stroke_type == 16) {
      // comet: a head running along the line, a fading tail, sparks thrown off behind it
      let speed = e2.x;
      let head_s = fract(t * speed * 0.25 + e9.y) * total_len;
      var behind = head_s - best_s;
      if (closed && behind < 0.0) { behind = behind + total_len; }
      let tail_len = max(4.0, e2.y * total_len);
      var tail = 0.0;
      if (behind >= 0.0) { tail = exp(-behind / tail_len * 3.0); }
      let head_r = width * max(0.3, e2.w);
      let head = exp(-(behind * behind + d * d) / (2.0 * head_r * head_r));
      var sparks = 0.0;
      if (e2.z > 0.001 && behind >= 0.0 && behind < tail_len) {
        // One possible spark per 7 px of tail: thrown sideways, drifting out and fading.
        let cell = floor(best_s / 7.0);
        let age = clamp(behind / tail_len, 0.0, 1.0);
        let alive = step(1.0 - e2.z * 0.6, ln_hash(cell * 3.7 + e9.y * 41.0));
        let side = select(-1.0, 1.0, ln_hash(cell * 5.3 + 2.0) > 0.5);
        let throw_out = side * (half_w + age * width * (2.0 + 4.0 * ln_hash(cell * 7.1 + 5.0)) * max(0.2, e3.x));
        let along = (fract(best_s / 7.0) - 0.5) * 7.0 - (ln_hash(cell * 9.7) - 0.5) * 4.0;
        let across = best_side * d - throw_out;
        let r = 0.9 + 0.8 * (1.0 - age);
        sparks = alive * exp(-(along * along + across * across) / (2.0 * r * r)) * (1.0 - age) * 1.6;
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), clamp(head * e3.y + sparks * 0.5, 0.0, 1.0));
      out_a = clamp(e1.a * (cov * tail + head * 1.5 + sparks), 0.0, 1.0);
    } else if (stroke_type == 17) {
      // ribbon: a flat band that twists along the line, with a sheen where it faces you
      let turns = e2.x;
      let phase = (best_s / total_len) * turns * 6.28318 + t * e2.z * 2.0;
      let facing = cos(phase);
      let taper = mix(1.0, 1.0 - abs(s_norm * 2.0 - 1.0), clamp(e2.y, 0.0, 1.0));
      let band = max(0.08, abs(facing)) * half_w * taper;
      let rc = 1.0 - smoothstep(band - aa, band + aa, d);
      let side = select(e3.x, 1.0, facing > 0.0);
      let sheen = pow(abs(facing), 8.0) * (1.0 - clamp(d / max(band, 0.5), 0.0, 1.0));
      out_rgb = clamp(e1.rgb * side + vec3<f32>(sheen * e2.w), vec3<f32>(0.0), vec3<f32>(1.0));
      out_a = e1.a * rc;
    } else if (stroke_type == 18) {
      // blueprint: hairline, ruler ticks across it and crosshairs at the corners, a scan running along
      let hair = 1.0 - smoothstep(0.5, 0.5 + aa, d);
      let spacing = max(4.0, e2.x);
      // A tick every tick-spacing px across the line; every fifth one longer.
      let every = max(2.0, e2.w);
      let major = 1.0 - step(0.5 / every, fract(best_s / (spacing * every) + 0.5 / every));
      let tick_len = max(2.0, e2.y) * mix(1.0, 1.8, major);
      let tick = (1.0 - smoothstep(0.4, 0.4 + aa, abs(fract(best_s / spacing + 0.5) - 0.5) * spacing)) * (1.0 - smoothstep(tick_len - aa, tick_len, d));
      var marks = 0.0;
      for (var k = 0; k < point_count; k = k + 1) {
        let r = q - points[point_start + k].xy;
        let arm = (width * 2.5 + 6.0) * e3.x;
        if (e3.x > 0.01 && abs(r.x) < arm && abs(r.y) < arm) {
          marks = max(marks, (1.0 - smoothstep(0.4, 0.4 + aa, min(abs(r.x), abs(r.y)))));
          let ring = abs(length(r) - arm * 0.45);
          marks = max(marks, 1.0 - smoothstep(0.4, 0.4 + aa, ring));
        }
      }
      let scan_s = fract(t * e2.z * 0.2) * total_len;
      let scan = exp(-pow(best_s - scan_s, 2.0) / (2.0 * 400.0)) * (1.0 - smoothstep(0.0, tick_len * 2.0, d));
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), scan * 0.6);
      out_a = clamp(e1.a * (hair + tick * 0.85 + marks * 0.9 + scan * 0.8), 0.0, 1.0);
    } else if (stroke_type == 19) {
      // data stream: bits along the line, short and long, flowing at a set rate
      let bit_len = max(2.0, e2.x);
      let flow = best_s - t * e2.y * 60.0;
      let cell = floor(flow / bit_len);
      let in_cell = fract(flow / bit_len);
      // Scramble: each cell's value changes this many times a second.
      let tick = floor(t * e3.y * 4.0 + ln_hash(cell * 2.9) * 4.0) * step(0.001, e3.y);
      let pick = ln_hash(cell + e9.y * 131.0 + tick * 17.0);
      let on = step(1.0 - clamp(e2.z, 0.05, 0.95), pick);
      let mode = i32(floor(e2.w + 0.5));
      let header = step(1.0 - e3.x, ln_hash(floor(flow / (bit_len * 16.0)) + 7.0)) * step(0.001, e3.x);
      var mark = 0.0;
      var glyph_cov = cov;
      if (mode == 0) {
        let long_bit = step(0.6, ln_hash(cell * 1.7 + 11.0 + tick * 3.0));
        let fill = select(0.45, 0.88, long_bit > 0.5);
        mark = on * step(in_cell, fill) * step(0.04, in_cell);
      } else {
        // Glyphs: x along the cell, y across the line (up on the line's left), both -1..1.
        let gh = max(1.0, half_w * e3.z);
        let gx = in_cell * 2.0 - 1.0;
        let gy = clamp(best_side * d / gh, -1.5, 1.5);
        glyph_cov = 1.0 - smoothstep(gh - aa, gh + aa, d);
        if (mode == 1 || mode == 2 || mode == 3) {
          var value = 0;
          if (mode == 1) { value = select(0, 1, pick > 0.5); }
          if (mode == 2) { value = i32(floor(pick * 9.999)); }
          if (mode == 3) { value = i32(floor(pick * 15.999)); }
          // The line's side runs opposite to screen up here: flip y so digits stand upright.
          mark = ln_seven_seg(vec2<f32>(gx, -gy), value);
        } else if (mode == 4) {
          // Characters: a 3 x 5 pixel glyph per cell, its pixels set by the cell's value.
          let ux = (gx * 0.5 + 0.5 - 0.15) / 0.7;
          let uy = (gy * 0.5 + 0.5 - 0.08) / 0.84;
          if (ux >= 0.0 && ux < 1.0 && uy >= 0.0 && uy < 1.0) {
            let px = floor(ux * 3.0);
            let py = floor(uy * 5.0);
            mark = step(0.45, ln_hash(pick * 977.0 + px * 7.0 + py * 13.0)) * on;
          }
        } else {
          // Bars: one bar per cell, its height the cell's value.
          let bar_h = 0.15 + 0.85 * pick;
          mark = step(abs(gy), bar_h) * step(0.15, in_cell) * step(in_cell, 0.75);
        }
      }
      out_rgb = mix(e1.rgb, vec3<f32>(1.0), header * 0.6);
      out_a = e1.a * glyph_cov * clamp(mark + header * 0.6, 0.0, 1.0) + e1.a * e3.w * (1.0 - smoothstep(0.5, 0.5 + aa, d));
    } else if (stroke_type == 20) {
      // chromatic: the line split into red, green and blue side by side, the split breathing
      let glitch_k = 1.0 + e3.x * 3.0 * step(0.75, ln_hash(floor(t * 12.0) + floor(best_s / 40.0) * 3.3)) * (ln_hash(floor(t * 12.0) * 1.7) - 0.3);
      let split = e2.x * (1.0 + 0.5 * sin(t * e2.y * 3.0) * step(0.001, e2.y)) * (1.0 + bass * 0.5) * glitch_k;
      let ds = best_side * d;
      let r = 1.0 - smoothstep(half_w - aa, half_w + aa, abs(ds - split));
      let g = 1.0 - smoothstep(half_w - aa, half_w + aa, abs(ds));
      let b = 1.0 - smoothstep(half_w - aa, half_w + aa, abs(ds + split));
      let glow = e2.z * exp(-d * d / (2.0 * pow(half_w + split, 2.0) * 4.0));
      let rgb = vec3<f32>(r, g, b) * mix(vec3<f32>(1.0), e1.rgb * 1.5, e2.w);
      out_rgb = clamp(rgb + e1.rgb * glow * 0.5, vec3<f32>(0.0), vec3<f32>(1.0));
      out_a = clamp(max(max(r, g), b) * e1.a + glow * 0.5, 0.0, 1.0);
    } else if (stroke_type == 21) {
      // chrome: a mirrored tube reflecting a glowing horizon, ripples running along it
      let h = clamp(best_side * d / max(half_w, 0.5), -1.0, 1.0);
      let facing = sqrt(max(0.0, 1.0 - h * h));
      // What the tube reflects: sky above the horizon, dark ground below.
      let r = h + e2.x * 0.3 * sin(best_s * 0.06 - t * e2.y * 4.0) * facing;
      let glow_col = mix(vec3<f32>(1.0, 0.35, 0.8), e1.rgb, clamp(e2.z, 0.0, 1.0));
      let sky = mix(glow_col * 0.9 + vec3<f32>(0.25), vec3<f32>(0.12, 0.22, 0.55), smoothstep(0.1, 0.85, r));
      let ground = mix(glow_col * 0.25, vec3<f32>(0.02, 0.02, 0.05), smoothstep(-0.05, -0.6, r));
      var env = select(ground, sky, r > e2.w);
      env = env + glow_col * exp(-pow((r - e2.w) * 18.0, 2.0)) * 1.2;
      env = env + vec3<f32>(1.0) * pow(max(0.0, 1.0 - abs(r - 0.6) * 4.0), 3.0) * e3.x;
      // Edges of a curved mirror go dark.
      out_rgb = clamp(env * mix(e3.y, 1.0, pow(facing, 0.6)), vec3<f32>(0.0), vec3<f32>(1.0));
      out_a = e1.a * cov;
    }

    // Afterglow: real trails from the previous frames (the trail passes below).
    if (motion_mode == 3) {
      let sparkle = 0.55 + 0.45 * ln_noise(vec2<f32>(best_s * 0.05, t * motion_speed * 6.0));
      out_a = out_a * mix(1.0, sparkle, motion_amt);
    } else if (motion_mode == 6) {
      out_a = clamp(out_a * (1.0 + beat * motion_amt * 0.6), 0.0, 1.0);
    }
    if (e11.x > 0.001) {
      // Flicker: random drop-outs, more of them as the amount rises.
      let tick = floor(t * e11.y * 14.0) + e9.y * 57.0;
      let drop = step(1.0 - e11.x * 0.6, ln_hash(tick));
      out_a = out_a * (1.0 - drop * mix(0.5, 1.0, e11.x)) * (1.0 - e11.x * 0.15 * ln_hash(tick * 1.7));
    }
    if (e11.z > 0.001) {
      // Glitch: pieces of the line cut out or flash, the line itself stays put.
      let tick = floor(t * e11.w * 10.0);
      let block = floor(best_s / (6.0 + 34.0 * ln_hash(tick * 1.9 + e9.y * 7.0)));
      let h = ln_hash(block * 3.1 + tick * 17.0 + e9.y * 29.0);
      let cut = step(1.0 - e11.z * 0.45, h);
      let flash = step(1.0 - e11.z * 0.12, ln_hash(block * 5.7 + tick * 3.0));
      out_a = out_a * (1.0 - cut);
      out_rgb = mix(out_rgb, vec3<f32>(1.0), flash * 0.8);
    }
    if (e12.y > 0.001) {
      // Hue cycle: turn the colour round the wheel along the line and over time.
      let k = vec3<f32>(0.57735);
      let ang = (s_norm + t * e12.y * 0.2) * 6.28318;
      out_rgb = clamp(out_rgb * cos(ang) + cross(k, out_rgb) * sin(ang) + k * dot(k, out_rgb) * (1.0 - cos(ang)), vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (e12.z > 0.001) {
      out_a = out_a * mix(1.0, step(0.5, fract(t * e12.z)), e12.w);
    }
    // Look: colour along the line toward the end colour (the style's own
    // light and dark kept), edge feather, glow gain outside the core.
    let e14 = elements[base + 14];
    if (e14.w > 0.001) {
      let lum_w = vec3<f32>(0.299, 0.587, 0.114);
      let ratio = clamp(dot(out_rgb, lum_w) / max(dot(e1.rgb, lum_w), 0.05), 0.0, 2.0);
      out_rgb = mix(out_rgb, clamp(e14.xyz * ratio, vec3<f32>(0.0), vec3<f32>(1.0)), s_norm * e14.w);
    }
    let look_hw = width * 0.5;
    if (e13.x > 0.001) {
      out_a = out_a * (1.0 - smoothstep(look_hw * (1.0 - e13.x), look_hw * (1.0 + e13.x * 1.5), d));
    }
    if (abs(e13.y - 1.0) > 0.001) {
      out_a = clamp(out_a * mix(1.0, e13.y, smoothstep(look_hw * 0.7, look_hw * 1.3, d)), 0.0, 1.0);
    }
    // Ripple, sparkle, heartbeat.
    let e15 = elements[base + 15];
    let e16 = elements[base + 16];
    if (e15.x > 0.001) {
      out_a = out_a * mix(1.0, 0.5 + 0.5 * sin((s_norm * 8.0 - t * e15.y * 1.5) * 6.28318), e15.x);
    }
    if (e15.z > 0.001) {
      let cell = floor(best_s / 9.0);
      let tw = step(1.0 - e15.z * 0.3, ln_hash(cell * 3.1 + floor(t * e15.w * 6.0 + ln_hash(cell + e9.y * 7.0) * 8.0) * 1.3));
      out_rgb = mix(out_rgb, vec3<f32>(1.0), tw * 0.85);
      out_a = clamp(out_a + tw * cov * 0.8, 0.0, 1.0);
    }
    if (e16.x > 0.001) {
      let ph = fract(t * e16.y * 0.8);
      let beat2 = exp(-pow(ph * 14.0, 2.0)) + 0.65 * exp(-pow((ph - 0.2) * 14.0, 2.0)) + exp(-pow((ph - 1.0) * 14.0, 2.0));
      out_a = clamp(out_a * mix(1.0, 0.3 + 1.1 * beat2, e16.x), 0.0, 1.0);
    }
    out_a = out_a * vis * lv.z * light;
    if (bloom > 0.001) {
      out_a = clamp(out_a + bloom * 0.5 * exp(-d * d / (2.0 * width * width * 16.0)) * vis * lv.z * light, 0.0, 1.0);
    }
    if (out_a <= 0.0015) { continue; }
    if (mask_on) {
      var mask_px = window_px;
      if (map_mode > 0) {
        // Shader on line: u runs along the line, v across it.
        let e10 = elements[base + 10];
        let joined = lines.map1.y > 0.5;
        let s_px = select(best_s, best_s + e10.x, joined);
        let path_len = select(total_len, max(1.0, lines.map1.z), joined);
        let scroll = lines.map0.z * t;
        var u = 0.0;
        if (map_mode == 1) {
          u = s_px / path_len;
          if (abs(scroll) > 0.0) { u = fract(u + scroll); }
        } else if (map_mode == 2) {
          u = fract(s_px / max(1.0, lines.map0.y) + scroll);
        } else {
          u = s_px / res.x + scroll;
          if (abs(scroll) > 0.0) { u = fract(u); }
        }
        let across = i32(floor(lines.map0.w + 0.5));
        let ds = best_side * d;
        var v = 0.5 + ds / max(1.0, width);
        if (across == 1) { v = 0.5 + ds / res.y; }
        if (across == 2) { v = 0.5 + abs(ds) / max(1.0, width); }
        mask_px = textureSampleLevel(mask_tex, mask_sampler, vec2<f32>(clamp(u, 0.0, 1.0), clamp(v, 0.0, 1.0)), 0.0);
        if (map_mode == 3 && u > 1.0) { mask_px = vec4<f32>(0.0); }
      }
      let combine = i32(floor(lines.map1.x + 0.5));
      if (combine == 1) {
        // The style's brightness, tinted by the shader; its white core stays white.
        let luma = dot(out_rgb, vec3<f32>(0.299, 0.587, 0.114));
        out_rgb = clamp(mask_px.rgb * luma * 1.6 + vec3<f32>(max(luma - 0.8, 0.0) * 2.5), vec3<f32>(0.0), vec3<f32>(1.0));
      } else if (combine == 2) {
        // The line's solid shape only, no glow.
        out_rgb = mask_px.rgb;
        out_a = (1.0 - smoothstep(width * 0.5 - 0.75, width * 0.5 + 0.75, d)) * vis * lv.z * light;
      } else {
        out_rgb = mask_px.rgb;
      }
      out_a = out_a * mask_px.a;
      if (out_a <= 0.0015) { continue; }
    }

    let blend_mode = i32(floor(e6.x + 0.5));
    if (blend_mode == 1) {
      col = col + out_rgb * out_a;
    } else if (blend_mode == 2) {
      col = mix(col, col * out_rgb, out_a);
    } else if (blend_mode == 3) {
      col = mix(col, vec3<f32>(1.0) - (vec3<f32>(1.0) - col) * (vec3<f32>(1.0) - out_rgb), out_a);
    } else {
      col = mix(col, out_rgb, out_a);
    }
    acc_a = acc_a + out_a * (1.0 - acc_a);
  }

  return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(acc_a, 0.0, 1.0));
}
`;
