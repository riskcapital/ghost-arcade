/**
 * 3D Spatial Light Painting & Sculpting Engine (v2.1):
 * - Per-stroke independent color, width, brush style, glow, and animation mode
 * - Real 3D GPU particle/ember/droplet/crystal scatter (`lightPaintParticles`, `kind: 'blocks'`)
 *   so particle, fire, aurora, lightning, and goo brushes emit real disconnected 3D particles
 * - Full GhostForge Specter PBR materials & GPU Strand Hair compatibility
 * - 4 Desktop 3D Plane Placement Modes + Floating 3D Paint Canvas Grid
 * - 100% `loopSpin` loop-exact WGSL generation for Perfect Loop video export
 */
import type { Vec3 } from '../forge/stageLighting';

export type LightPaintBrushStyle =
  | 'neon-plasma'
  | 'calligraphy'
  | 'chrome-tube'
  | 'braided-helix'
  | 'prism-crystal'
  | 'particle-sparks'
  | 'fire-embers'
  | 'aurora-veil'
  | 'lightning-arc'
  | 'audio-ribbon'
  | 'goo-metaballs'
  | 'bio-tentacle'
  // Legacy aliases
  | 'starlight'
  | 'iridescent-silk';

export type LightPaintAnimMode = 'static' | 'draw-loop' | 'pulse-chase' | 'float-curl';

export type LightPaintPlaneMode = 'view' | 'front' | 'side' | 'floor';

export type LightPaintPresetId = 'spiral-halo' | 'dna-ribbons' | 'neon-crown' | 'calligraphy-wave';

export interface LightPaintStroke3D {
  id: string;
  /** sRGB 0..255 */
  color: [number, number, number];
  /** Base ribbon half-width in meters (0.008..0.14). */
  width: number;
  /** Resampled 3D world-space control points. */
  points: Vec3[];
  /** Independent per-stroke brush style (overrides item default when set). */
  brushStyle?: LightPaintBrushStyle;
  /** Independent per-stroke glow multiplier (0.1..6.0). */
  glow?: number;
  /** Independent per-stroke animation mode. */
  animMode?: LightPaintAnimMode;
  /** Optional per-point stylus/VR trigger pressure (0.2..2.0). */
  pressures?: number[];
}

export const LIGHT_PAINT_MAX_STROKES = 16;
export const LIGHT_PAINT_POINTS_PER_STROKE = 16;

export const LIGHT_PAINT_BRUSH_OPTIONS: ReadonlyArray<{
  value: LightPaintBrushStyle;
  label: string;
  group: 'Volumetric' | 'Particle & Energy' | 'Goo & Organic';
}> = [
  { value: 'neon-plasma', label: 'Neon Plasma Glass', group: 'Volumetric' },
  { value: 'calligraphy', label: 'Calligraphy Light Foil', group: 'Volumetric' },
  { value: 'chrome-tube', label: 'Liquid Chrome Tube', group: 'Volumetric' },
  { value: 'braided-helix', label: 'Double Helix Energy Braid', group: 'Volumetric' },
  { value: 'prism-crystal', label: 'Prism Crystal Facet', group: 'Volumetric' },
  { value: 'particle-sparks', label: 'Starlight Particle Swarm', group: 'Particle & Energy' },
  { value: 'fire-embers', label: 'Rising Fire & Embers', group: 'Particle & Energy' },
  { value: 'aurora-veil', label: 'Aurora Mist Curtain', group: 'Particle & Energy' },
  { value: 'lightning-arc', label: 'Lichtenberg Lightning Arc', group: 'Particle & Energy' },
  { value: 'audio-ribbon', label: 'Audio Spectrum Ribbon', group: 'Particle & Energy' },
  { value: 'goo-metaballs', label: 'Zero-G Liquid Goo Beads', group: 'Goo & Organic' },
  { value: 'bio-tentacle', label: 'Bioluminescent Tentacle', group: 'Goo & Organic' },
];

export const LIGHT_PAINT_PLANE_OPTIONS: ReadonlyArray<{ value: LightPaintPlaneMode; label: string }> = [
  { value: 'view', label: 'View Plane (Faces Camera)' },
  { value: 'front', label: 'Front Wall (XY Plane)' },
  { value: 'side', label: 'Side Wall (YZ Plane)' },
  { value: 'floor', label: 'Floor / Table (XZ Plane)' },
];

export const LIGHT_PAINT_ANIM_OPTIONS: ReadonlyArray<{ value: LightPaintAnimMode; label: string; hint: string }> = [
  { value: 'pulse-chase', label: 'Pulse Chase', hint: 'Traveling waves of bioluminescent light race along your strokes' },
  { value: 'draw-loop', label: 'Draw-On Loop', hint: 'Progressively draws each stroke through 3D space & loops cleanly' },
  { value: 'float-curl', label: 'Zero-G Float', hint: 'Strokes breathe & undulate smoothly in 3D space' },
  { value: 'static', label: 'Static Sculpture', hint: 'Frozen in 3D space (gentle audio breath)' },
];

export const LIGHT_PAINT_SYMMETRY_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: '1× Freehand' },
  { value: 2, label: '2× Mirror' },
  { value: 4, label: '4× Mandala' },
  { value: 6, label: '6× Hexa' },
  { value: 8, label: '8× Kaleido' },
];

export const LIGHT_PAINT_PRESET_OPTIONS: ReadonlyArray<{ value: LightPaintPresetId; label: string }> = [
  { value: 'spiral-halo', label: 'Spiral Halo' },
  { value: 'dna-ribbons', label: 'DNA Ribbons' },
  { value: 'neon-crown', label: 'Neon Crown' },
  { value: 'calligraphy-wave', label: 'Calligraphy Wave' },
];

const STYLE_CODE: Record<LightPaintBrushStyle, number> = {
  'neon-plasma': 0,
  calligraphy: 1,
  'chrome-tube': 2,
  'braided-helix': 3,
  'prism-crystal': 4,
  'particle-sparks': 5,
  'fire-embers': 6,
  'aurora-veil': 7,
  'lightning-arc': 8,
  'audio-ribbon': 9,
  'goo-metaballs': 10,
  'bio-tentacle': 11,
  starlight: 5,
  'iridescent-silk': 7,
};

const ANIM_CODE: Record<LightPaintAnimMode, number> = {
  static: 0,
  'draw-loop': 1,
  'pulse-chase': 2,
  'float-curl': 3,
};

export function strokeNeedsParticles(style: LightPaintBrushStyle | undefined): boolean {
  return style === 'particle-sparks' || style === 'starlight' || style === 'fire-embers' || style === 'aurora-veil' || style === 'lightning-arc' || style === 'goo-metaballs';
}

export function brushSubStrands(style: LightPaintBrushStyle): number {
  if (style === 'braided-helix' || style === 'aurora-veil' || style === 'lightning-arc') return 2;
  return 1;
}

export interface PaintCameraBasis {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  tanHalfY: number;
  aspect: number;
}

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm3 = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

export function buildPaintCameraBasis(
  cam: {
    orbit: number;
    distance: number;
    height: number;
    targetX?: number;
    targetY: number;
    targetZ?: number;
    lens: number;
    sensorWidth?: number;
    roll?: number;
  },
  aspect: number,
): PaintCameraBasis {
  const target: Vec3 = [cam.targetX ?? 0, cam.targetY, cam.targetZ ?? 0];
  const eye: Vec3 = [
    target[0] + cam.distance * Math.sin(cam.orbit),
    target[1] + cam.height,
    target[2] + cam.distance * Math.cos(cam.orbit),
  ];
  const forward = norm3(sub3(target, eye));
  const worldUp: Vec3 = Math.abs(forward[1]) > 0.985 ? [0, 0, -1] : [0, 1, 0];
  let right = norm3(cross3(forward, worldUp));
  let up = norm3(cross3(right, forward));
  const rollRad = ((cam.roll ?? 0) * Math.PI) / 180;
  if (Math.abs(rollRad) > 1e-5) {
    const c = Math.cos(rollRad);
    const s = Math.sin(rollRad);
    const r0 = right;
    const u0 = up;
    right = [r0[0] * c + u0[0] * s, r0[1] * c + u0[1] * s, r0[2] * c + u0[2] * s];
    up = [-r0[0] * s + u0[0] * c, -r0[1] * s + u0[1] * c, -r0[2] * s + u0[2] * c];
  }
  const sensorW = cam.sensorWidth ?? 36;
  const sensorH = sensorW / Math.max(0.2, aspect);
  const tanHalfY = sensorH / (2 * Math.max(10, cam.lens));
  return { eye, right, up, forward, tanHalfY, aspect };
}

export function viewportRay(u: number, v: number, basis: PaintCameraBasis): { origin: Vec3; dir: Vec3 } {
  const ndcX = u * 2 - 1;
  const ndcY = 1 - v * 2;
  const halfH = basis.tanHalfY;
  const halfW = halfH * basis.aspect;
  const dir = norm3([
    basis.forward[0] + basis.right[0] * (ndcX * halfW) + basis.up[0] * (ndcY * halfH),
    basis.forward[1] + basis.right[1] * (ndcX * halfW) + basis.up[1] * (ndcY * halfH),
    basis.forward[2] + basis.right[2] * (ndcX * halfW) + basis.up[2] * (ndcY * halfH),
  ]);
  return { origin: basis.eye, dir };
}

export function unprojectToPaintPlane(
  u: number,
  v: number,
  basis: PaintCameraBasis,
  depthDist: number,
  planeMode: LightPaintPlaneMode = 'view',
  anchor: Vec3 = [0, 1.0, 0],
): Vec3 {
  const d = Math.max(0.6, Math.min(18, depthDist));
  if (planeMode === 'view') {
    const ndcX = u * 2 - 1;
    const ndcY = 1 - v * 2;
    const halfH = d * basis.tanHalfY;
    const halfW = halfH * basis.aspect;
    const px = basis.eye[0] + basis.forward[0] * d + basis.right[0] * (ndcX * halfW) + basis.up[0] * (ndcY * halfH);
    const py = basis.eye[1] + basis.forward[1] * d + basis.right[1] * (ndcX * halfW) + basis.up[1] * (ndcY * halfH);
    const pz = basis.eye[2] + basis.forward[2] * d + basis.right[2] * (ndcX * halfW) + basis.up[2] * (ndcY * halfH);
    return [Math.round(px * 1000) / 1000, Math.round(py * 1000) / 1000, Math.round(pz * 1000) / 1000];
  }
  const ray = viewportRay(u, v, basis);
  const offset = d - 3.6;
  const planePoint: Vec3 =
    planeMode === 'front' ? [anchor[0], anchor[1], anchor[2] + offset * 0.5]
      : planeMode === 'side' ? [anchor[0] + offset * 0.5, anchor[1], anchor[2]]
      : [anchor[0], Math.max(0.05, anchor[1] + offset * 0.4), anchor[2]];
  const planeNormal: Vec3 =
    planeMode === 'front' ? [0, 0, 1]
      : planeMode === 'side' ? [1, 0, 0]
      : [0, 1, 0];
  const denom = dot3(ray.dir, planeNormal);
  if (Math.abs(denom) < 0.08) {
    return unprojectToPaintPlane(u, v, basis, d, 'view', anchor);
  }
  const tHit = Math.max(0.4, Math.min(16, dot3(sub3(planePoint, ray.origin), planeNormal) / denom));
  const hit: Vec3 = [
    Math.max(-6, Math.min(6, ray.origin[0] + ray.dir[0] * tHit)),
    Math.max(-2, Math.min(6, ray.origin[1] + ray.dir[1] * tHit)),
    Math.max(-6, Math.min(6, ray.origin[2] + ray.dir[2] * tHit)),
  ];
  return [Math.round(hit[0] * 1000) / 1000, Math.round(hit[1] * 1000) / 1000, Math.round(hit[2] * 1000) / 1000];
}

export function buildPaintCanvasGrid(
  basis: PaintCameraBasis,
  depthDist: number,
  planeMode: LightPaintPlaneMode = 'view',
  anchor: Vec3 = [0, 1.0, 0],
): Array<{ a: Vec3; b: Vec3; major?: boolean }> {
  const d = Math.max(0.6, Math.min(18, depthDist));
  const offset = d - 3.6;
  let center: Vec3;
  let axisU: Vec3;
  let axisV: Vec3;
  if (planeMode === 'front') {
    center = [anchor[0], anchor[1], anchor[2] + offset * 0.5];
    axisU = [1, 0, 0];
    axisV = [0, 1, 0];
  } else if (planeMode === 'side') {
    center = [anchor[0] + offset * 0.5, anchor[1], anchor[2]];
    axisU = [0, 0, 1];
    axisV = [0, 1, 0];
  } else if (planeMode === 'floor') {
    center = [anchor[0], Math.max(0.05, anchor[1] + offset * 0.4), anchor[2]];
    axisU = [1, 0, 0];
    axisV = [0, 0, 1];
  } else {
    center = [
      basis.eye[0] + basis.forward[0] * d,
      basis.eye[1] + basis.forward[1] * d,
      basis.eye[2] + basis.forward[2] * d,
    ];
    axisU = basis.right;
    axisV = basis.up;
  }
  const extent = 1.8;
  const steps = 6;
  const step = (extent * 2) / steps;
  const segs: Array<{ a: Vec3; b: Vec3; major?: boolean }> = [];
  const pt = (u: number, v: number): Vec3 => [
    center[0] + axisU[0] * u + axisV[0] * v,
    center[1] + axisU[1] * u + axisV[1] * v,
    center[2] + axisU[2] * u + axisV[2] * v,
  ];
  for (let i = 0; i <= steps; i++) {
    const c = -extent + i * step;
    const major = i === steps / 2;
    segs.push({ a: pt(c, -extent), b: pt(c, extent), major });
    segs.push({ a: pt(-extent, c), b: pt(extent, c), major });
  }
  return segs;
}

export function projectPoint3D(
  pt: Vec3,
  basis: PaintCameraBasis,
  width: number,
  height: number,
): { x: number; y: number; depth: number } | null {
  const rel = sub3(pt, basis.eye);
  const z = dot3(rel, basis.forward);
  if (z <= 0.1) return null;
  const xCam = dot3(rel, basis.right);
  const yCam = dot3(rel, basis.up);
  const halfH = z * basis.tanHalfY;
  const halfW = halfH * basis.aspect;
  const ndcX = xCam / Math.max(1e-5, halfW);
  const ndcY = yCam / Math.max(1e-5, halfH);
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
    depth: z,
  };
}

export function resampleStroke3D(points: Vec3[], targetCount = LIGHT_PAINT_POINTS_PER_STROKE): Vec3[] {
  if (points.length === 0) return Array.from({ length: targetCount }, () => [0, 1.0, 0] as Vec3);
  if (points.length === 1) {
    const p = points[0];
    return Array.from({ length: targetCount }, (_, i) => [p[0] + i * 0.002, p[1], p[2]] as Vec3);
  }
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = cum[cum.length - 1];
  if (total < 1e-4) {
    const p = points[0];
    return Array.from({ length: targetCount }, (_, i) => [p[0] + (i / targetCount) * 0.05, p[1], p[2]] as Vec3);
  }
  const out: Vec3[] = [];
  let seg = 0;
  for (let i = 0; i < targetCount; i++) {
    const d = (i / Math.max(1, targetCount - 1)) * total;
    while (seg < cum.length - 2 && cum[seg + 1] < d) seg++;
    const segLen = Math.max(1e-6, cum[seg + 1] - cum[seg]);
    const frac = Math.max(0, Math.min(1, (d - cum[seg]) / segLen));
    const a = points[seg];
    const b = points[seg + 1];
    out.push([
      Math.round((a[0] + (b[0] - a[0]) * frac) * 1000) / 1000,
      Math.round((a[1] + (b[1] - a[1]) * frac) * 1000) / 1000,
      Math.round((a[2] + (b[2] - a[2]) * frac) * 1000) / 1000,
    ]);
  }
  return out;
}

export function makeLightPaintPreset(preset: LightPaintPresetId): LightPaintStroke3D[] {
  const N = LIGHT_PAINT_POINTS_PER_STROKE;
  const pts = (fn: (t: number) => Vec3): Vec3[] =>
    Array.from({ length: N }, (_, i) => {
      const p = fn(i / (N - 1));
      return [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000, Math.round(p[2] * 1000) / 1000];
    });

  if (preset === 'dna-ribbons') {
    return [
      {
        id: 'lp-dna-1', color: [42, 236, 255], width: 0.032, brushStyle: 'braided-helix',
        points: pts((t) => { const a = t * Math.PI * 3.2; const r = 0.72 * (0.7 + 0.3 * Math.sin(t * Math.PI)); return [Math.cos(a) * r, 0.25 + t * 1.9, Math.sin(a) * r]; }),
      },
      {
        id: 'lp-dna-2', color: [255, 72, 186], width: 0.032, brushStyle: 'particle-sparks',
        points: pts((t) => { const a = t * Math.PI * 3.2 + Math.PI; const r = 0.72 * (0.7 + 0.3 * Math.sin(t * Math.PI)); return [Math.cos(a) * r, 0.25 + t * 1.9, Math.sin(a) * r]; }),
      },
      {
        id: 'lp-dna-3', color: [255, 206, 92], width: 0.022, brushStyle: 'chrome-tube',
        points: pts((t) => { const a = t * Math.PI * 6.4; const r = 0.35 + 0.55 * Math.sin(t * Math.PI); return [Math.cos(a) * r, 0.35 + t * 1.7, Math.sin(a) * r]; }),
      },
    ];
  }
  if (preset === 'neon-crown') {
    return [
      {
        id: 'lp-crown-1', color: [255, 192, 68], width: 0.036, brushStyle: 'fire-embers',
        points: pts((t) => { const a = t * Math.PI * 2.0; const r = 1.05 + 0.24 * Math.cos(a * 3.0); return [Math.cos(a) * r, 1.15 + 0.42 * Math.sin(a * 3.0), Math.sin(a) * r]; }),
      },
      {
        id: 'lp-crown-2', color: [86, 224, 255], width: 0.024, brushStyle: 'lightning-arc',
        points: pts((t) => { const a = t * Math.PI * 2.0 + 0.5; const r = 0.76 + 0.18 * Math.sin(a * 4.0); return [Math.cos(a) * r, 1.05 + 0.32 * Math.cos(a * 4.0), Math.sin(a) * r]; }),
      },
    ];
  }
  if (preset === 'calligraphy-wave') {
    return [
      {
        id: 'lp-cal-1', color: [255, 92, 54], width: 0.052, brushStyle: 'calligraphy',
        points: pts((t) => [(t - 0.5) * 3.2, 1.15 + Math.sin(t * Math.PI * 2.5) * 0.58 + Math.cos(t * Math.PI * 5.0) * 0.14, Math.cos(t * Math.PI * 2.0) * 0.65]),
      },
      {
        id: 'lp-cal-2', color: [248, 240, 224], width: 0.024, brushStyle: 'particle-sparks',
        points: pts((t) => [(t - 0.5) * 2.8, 1.1 + Math.cos(t * Math.PI * 3.0) * 0.44, Math.sin(t * Math.PI * 2.5) * 0.72]),
      },
    ];
  }
  return [
    {
      id: 'lp-halo-1', color: [54, 232, 255], width: 0.036, brushStyle: 'neon-plasma',
      points: pts((t) => { const a = t * Math.PI * 2.7; const r = 0.55 + 0.62 * Math.sin(t * Math.PI); return [Math.cos(a) * r, 0.48 + t * 1.45, Math.sin(a) * r]; }),
    },
    {
      id: 'lp-halo-2', color: [255, 86, 178], width: 0.028, brushStyle: 'particle-sparks',
      points: pts((t) => { const a = -t * Math.PI * 2.4 + 1.4; const r = 0.78 + 0.35 * Math.cos(t * Math.PI * 2.0); return [Math.cos(a) * r, 0.72 + Math.sin(t * Math.PI) * 0.92, Math.sin(a) * r]; }),
    },
    {
      id: 'lp-halo-3', color: [255, 206, 98], width: 0.024, brushStyle: 'chrome-tube',
      points: pts((t) => { const a = t * Math.PI * 2.0 + 0.6; const r = 1.12; return [Math.cos(a) * r, 1.12 + 0.34 * Math.sin(a * 2.0), Math.sin(a) * r]; }),
    },
  ];
}

export function serializeLightPaintStrokes(strokes: LightPaintStroke3D[]): string {
  const clean = strokes.slice(0, LIGHT_PAINT_MAX_STROKES).map((st) => ({
    id: st.id,
    c: st.color.map((v) => Math.max(0, Math.min(255, Math.round(v)))),
    w: Math.round(Math.max(0.004, Math.min(0.2, st.width)) * 10000) / 10000,
    ...(st.brushStyle ? { st: st.brushStyle } : {}),
    ...(st.glow !== undefined ? { g: Math.round(st.glow * 100) / 100 } : {}),
    ...(st.animMode ? { a: st.animMode } : {}),
    p: resampleStroke3D(st.points, LIGHT_PAINT_POINTS_PER_STROKE),
  }));
  return JSON.stringify(clean);
}

export function parseLightPaintStrokes(raw: unknown): LightPaintStroke3D[] {
  if (typeof raw !== 'string' || !raw.trim()) return makeLightPaintPreset('spiral-halo');
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length === 0) return makeLightPaintPreset('spiral-halo');
    const out: LightPaintStroke3D[] = [];
    for (let i = 0; i < Math.min(arr.length, LIGHT_PAINT_MAX_STROKES); i++) {
      const item = arr[i];
      if (!item || !Array.isArray(item.p) || item.p.length < 2) continue;
      const pts: Vec3[] = [];
      for (const pt of item.p) {
        if (Array.isArray(pt) && pt.length >= 3 && pt.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))) {
          pts.push([pt[0], pt[1], pt[2]]);
        }
      }
      if (pts.length < 2) continue;
      const col: [number, number, number] =
        Array.isArray(item.c) && item.c.length >= 3
          ? [Number(item.c[0]) || 0, Number(item.c[1]) || 0, Number(item.c[2]) || 0]
          : [54, 232, 255];
      out.push({
        id: typeof item.id === 'string' ? item.id : `lp-${i}`,
        color: col,
        width: typeof item.w === 'number' && Number.isFinite(item.w) ? Math.max(0.004, Math.min(0.2, item.w)) : 0.032,
        ...(typeof item.st === 'string' ? { brushStyle: item.st as LightPaintBrushStyle } : {}),
        ...(typeof item.g === 'number' && Number.isFinite(item.g) ? { glow: Math.max(0.05, Math.min(8, item.g)) } : {}),
        ...(typeof item.a === 'string' ? { animMode: item.a as LightPaintAnimMode } : {}),
        points: resampleStroke3D(pts, LIGHT_PAINT_POINTS_PER_STROKE),
      });
    }
    return out.length > 0 ? out : makeLightPaintPreset('spiral-halo');
  } catch {
    return makeLightPaintPreset('spiral-halo');
  }
}

const f32 = (n: number): string => {
  if (!Number.isFinite(n)) return '0.0';
  const s = String(Math.round(n * 1e5) / 1e5);
  return /[.e]/.test(s) ? s : `${s}.0`;
};

const srgbToLin = (c: [number, number, number]): [number, number, number] => [
  Math.pow(Math.max(0, Math.min(255, c[0])) / 255, 2.2),
  Math.pow(Math.max(0, Math.min(255, c[1])) / 255, 2.2),
  Math.pow(Math.max(0, Math.min(255, c[2])) / 255, 2.2),
];

/**
 * Emit module-level WGSL per-stroke tables (points, colors, widths, brush styles,
 * glows, animation modes) + Catmull-Rom spline sampler. Prefixable so both strip
 * and particle-block meshes can coexist cleanly in the same compiled WGSL module!
 */
export function buildLightPaintHelpers(
  strokesRaw: LightPaintStroke3D[],
  fallbackStyle: LightPaintBrushStyle = 'neon-plasma',
  fallbackAnim: LightPaintAnimMode = 'pulse-chase',
  prefix = 'LP',
): string {
  const strokes = strokesRaw.length > 0 ? strokesRaw.slice(0, LIGHT_PAINT_MAX_STROKES) : makeLightPaintPreset('spiral-halo');
  const count = strokes.length;
  const ptsPerStroke = LIGHT_PAINT_POINTS_PER_STROKE;
  const totalPts = count * ptsPerStroke;

  const ptLiterals: string[] = [];
  const colLiterals: string[] = [];
  const widthLiterals: string[] = [];
  const styleLiterals: string[] = [];
  const glowLiterals: string[] = [];
  const animLiterals: string[] = [];

  for (const st of strokes) {
    const resampled = resampleStroke3D(st.points, ptsPerStroke);
    for (const p of resampled) ptLiterals.push(`vec3f(${f32(p[0])}, ${f32(p[1])}, ${f32(p[2])})`);
    const lin = srgbToLin(st.color);
    colLiterals.push(`vec3f(${f32(lin[0])}, ${f32(lin[1])}, ${f32(lin[2])})`);
    widthLiterals.push(f32(st.width));
    styleLiterals.push(`${STYLE_CODE[st.brushStyle ?? fallbackStyle] ?? 0}u`);
    glowLiterals.push(f32(st.glow ?? 1.0));
    animLiterals.push(`${ANIM_CODE[st.animMode ?? fallbackAnim] ?? 2}u`);
  }

  return `
const ${prefix}_STROKE_COUNT: u32 = ${count}u;
const ${prefix}_PTS_PER_STROKE: u32 = ${ptsPerStroke}u;
const ${prefix}_POINTS: array<vec3f, ${totalPts}> = array<vec3f, ${totalPts}>(
  ${ptLiterals.join(',\n  ')}
);
const ${prefix}_COLORS: array<vec3f, ${count}> = array<vec3f, ${count}>(
  ${colLiterals.join(', ')}
);
const ${prefix}_WIDTHS: array<f32, ${count}> = array<f32, ${count}>(
  ${widthLiterals.join(', ')}
);
const ${prefix}_STYLES: array<u32, ${count}> = array<u32, ${count}>(
  ${styleLiterals.join(', ')}
);
const ${prefix}_GLOWS: array<f32, ${count}> = array<f32, ${count}>(
  ${glowLiterals.join(', ')}
);
const ${prefix}_ANIMS: array<u32, ${count}> = array<u32, ${count}>(
  ${animLiterals.join(', ')}
);

fn ${prefix}_pt(stroke_i: u32, idx: i32) -> vec3f {
    let clamped = u32(clamp(idx, 0, i32(${prefix}_PTS_PER_STROKE) - 1));
    return ${prefix}_POINTS[stroke_i * ${prefix}_PTS_PER_STROKE + clamped];
}

fn ${prefix}_catmull(stroke_i: u32, t_in: f32) -> vec3f {
    let segs = f32(${prefix}_PTS_PER_STROKE - 1u);
    let ft = clamp(t_in, 0.0, 1.0) * segs;
    let i1 = i32(floor(ft));
    let u = ft - f32(i1);
    let p0 = ${prefix}_pt(stroke_i, i1 - 1);
    let p1 = ${prefix}_pt(stroke_i, i1);
    let p2 = ${prefix}_pt(stroke_i, i1 + 1);
    let p3 = ${prefix}_pt(stroke_i, i1 + 2);
    let u2 = u * u;
    let u3 = u2 * u;
    return 0.5 * (
        (2.0 * p1) +
        (-p0 + p2) * u +
        (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2 +
        (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
    );
}

fn ${prefix}_rot_y(p: vec3f, a: f32) -> vec3f {
    let c = cos(a); let s = sin(a);
    return vec3f(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
`;
}

/**
 * Emit the per-stroke-aware `weave()` WGSL body so every stroke renders its own
 * independent brush style, color, width, glow, and animation mode simultaneously!
 */
export function buildLightPaintStrandWgsl(opts: {
  brushStyle: LightPaintBrushStyle;
  animMode: LightPaintAnimMode;
  symmetry: number;
  widthScaleExpr: string;
  glowExpr: string;
  speedExpr: string;
  audioDriveExpr: string;
}): string {
  const sym = Math.max(1, Math.min(8, Math.round(opts.symmetry)));
  return `
    let sub_count = 2u;
    let sub_idx = strip % sub_count;
    let stroke_and_sym = strip / sub_count;
    let st_idx = stroke_and_sym % LP_STROKE_COUNT;
    let sym_idx = stroke_and_sym / LP_STROKE_COUNT;
    let sym_a = (f32(sym_idx) / ${f32(sym)}) * TAU;
    let st_style = LP_STYLES[st_idx];
    let st_anim = LP_ANIMS[st_idx];
    let st_glow = LP_GLOWS[st_idx];
    let spd = ${opts.speedExpr};
    let ph = loopSpin(spd);
    let beat = min(1.5, ${opts.audioDriveExpr} * (0.48 * u.audio.y + 0.55 * kick() + 0.3 * u.strain));
    let hi = min(1.5, ${opts.audioDriveExpr} * (0.6 * u.audio.w + 0.45 * snare()));

    // Per-stroke animation mode (0=static, 1=draw-loop, 2=pulse-chase, 3=float-curl)
    let stagger = f32(st_idx) / max(f32(LP_STROKE_COUNT), 1.0);
    let cyc = fract(ph * 0.15915494 + stagger * 0.35);
    let head = smoothstep(0.0, 0.72, cyc);
    let tail = smoothstep(0.76, 1.0, cyc);
    let t_eval = select(t, mix(tail, head, t), st_anim == 1u);
    let vis = select(1.0, smoothstep(0.0, 0.06, head - tail), st_anim == 1u);
    let lead_spark = select(0.0, exp(-abs(t - 0.98) * 18.0) * smoothstep(0.02, 0.15, head) * (1.0 - tail), st_anim == 1u);

    let p_cur = LP_catmull(st_idx, t_eval);
    let p_nxt = LP_catmull(st_idx, min(1.0, t_eval + 0.02));
    var pos = LP_rot_y(p_cur, sym_a);
    let nxt = LP_rot_y(p_nxt, sym_a);
    if (st_anim == 3u) {
      pos += vec3f(
        sin(ph + t_eval * 4.2 + f32(st_idx) * 1.7),
        cos(ph * 2.0 + t_eval * 3.1 + f32(sym_idx) * 1.1) * 0.65,
        cos(ph + t_eval * 3.8 - f32(st_idx) * 2.1)
      ) * (0.065 + 0.045 * beat);
    }

    let col = LP_COLORS[st_idx];
    let base_w = LP_WIDTHS[st_idx] * ${opts.widthScaleExpr} * (1.0 + 0.16 * beat);
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.34);
    var rad = base_w * (0.18 + 0.96 * end_taper) * vis;
    var flat_v = 0.25;
    var brush_col = col;
    var brush_gain = 1.25;
    let is_sub1 = sub_idx == 1u;

    if (st_style == 1u) {
      // Calligraphy Light Foil
      rad = select(base_w * (0.18 + 1.25 * end_taper) * vis, 0.0002, is_sub1);
      flat_v = 0.88;
      brush_gain = 1.1;
    } else if (st_style == 2u || st_style == 4u) {
      // Liquid Chrome Tube / Prism Crystal Facet (lets Specter PBR material shine!)
      let rib = 1.0 + 0.2 * sin(t_eval * 26.0 - ph * 2.0);
      rad = select(base_w * (0.22 + 0.98 * end_taper) * rib * vis, 0.0002, is_sub1);
      flat_v = select(0.04, 0.42, st_style == 4u);
      brush_gain = select(0.28, 0.72, st_style == 4u);
    } else if (st_style == 3u) {
      // Double Helix Energy Braid (uses both sub-strands!)
      let helix_a = t_eval * 24.0 - ph * 2.0 + f32(sub_idx) * PI;
      let r_hx = base_w * (1.55 + 0.55 * beat) * sin(clamp(t, 0.0, 1.0) * PI);
      let tangent = normalize(nxt - pos + vec3f(0.0, 0.001, 0.0));
      let up_ref = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(tangent.y) > 0.92);
      let b_u = normalize(cross(tangent, up_ref));
      let b_v = normalize(cross(tangent, b_u));
      pos += (b_u * cos(helix_a) + b_v * sin(helix_a)) * r_hx;
      rad = base_w * (0.24 + 0.72 * end_taper) * vis;
      flat_v = 0.2;
      brush_col = select(col, col.gbr * 1.15, is_sub1);
      brush_gain = 1.15;
    } else if (st_style == 5u) {
      // Starlight Particle Swarm: subtle energy core filament (real 3D particles are emitted by lightPaintParticles!)
      rad = select(base_w * 0.18 * end_taper * vis, 0.0002, is_sub1);
      brush_gain = 0.75 + 0.8 * hi;
    } else if (st_style == 6u) {
      // Rising Fire & Embers core + flickering tongue
      let flick = sin(t_eval * 18.0 - ph * 4.0 + f32(sub_idx) * 2.3 + f32(st_idx));
      let lift_y = select(0.02, 0.14, is_sub1) * (0.5 + 0.5 * sin(t_eval * 9.0 - ph * 2.0)) * (1.0 + 0.6 * beat);
      pos += vec3f(flick * base_w * 0.7, lift_y, cos(t_eval * 14.0 - ph * 3.0) * base_w * 0.6);
      rad = base_w * select(0.55, 0.3, is_sub1) * end_taper * vis;
      flat_v = 0.48;
      brush_col = mix(col, vec3f(1.0, 0.45, 0.06), 0.65);
      brush_gain = 1.45 + 0.9 * beat;
    } else if (st_style == 7u) {
      // Aurora Mist Curtain (twin shimmering veils)
      let sub_f = f32(sub_idx);
      let ripple = sin(t_eval * 10.0 - ph * 2.0 + sub_f * 2.4 + f32(st_idx));
      pos += vec3f(ripple * 0.06, (0.12 + 0.18 * sub_f), cos(t_eval * 8.0 + ph + sub_f) * 0.06);
      rad = base_w * (1.65 + 1.4 * end_taper) * vis;
      flat_v = 0.94;
      let prism_a = 0.5 + 0.5 * cos(vec3f(0.0, 2.094, 4.188) + t_eval * 4.5 - ph + sub_f * 1.4);
      brush_col = mix(col, prism_a, 0.55);
      brush_gain = 1.05 + 0.85 * hi;
    } else if (st_style == 8u) {
      // Lichtenberg Lightning Arc (twin jagged plasma bolts)
      let sub_f = f32(sub_idx);
      let seg_q = floor(t_eval * 22.0);
      let amp_j = base_w * (1.5 + 1.6 * sub_f) * (0.75 + 0.95 * beat + 0.5 * hi);
      pos += vec3f(
        sin(seg_q * 11.7 + ph * 4.0 + sub_f * 5.3 + f32(st_idx) * 2.1),
        cos(seg_q * 13.3 - ph * 4.0 + sub_f * 3.7 + f32(st_idx) * 1.9),
        sin(seg_q * 17.1 + ph * 3.0 + sub_f * 4.1)
      ) * amp_j * sin(clamp(t, 0.0, 1.0) * PI);
      rad = base_w * select(0.55, 0.28, is_sub1) * vis;
      flat_v = 0.1;
      brush_col = mix(col, vec3f(0.76, 0.94, 1.0), 0.6);
      brush_gain = 1.85 + 1.8 * beat;
    } else if (st_style == 9u) {
      // Audio Spectrum Ribbon
      let eq = (0.35 + 1.45 * beat) * sin(t_eval * 26.0 - ph * 3.0) + (0.25 + 1.2 * hi) * cos(t_eval * 44.0 + ph * 2.0);
      pos += vec3f(0.0, eq * base_w * 1.15, 0.0);
      rad = select(base_w * (0.3 + 1.4 * abs(eq) * 0.45 + 0.65 * end_taper) * vis, 0.0002, is_sub1);
      flat_v = 0.85;
      brush_col = mix(col, vec3f(1.0, 0.42, 0.88), clamp(abs(eq) * 0.45, 0.0, 1.0));
      brush_gain = 1.1 + 1.4 * beat;
    } else if (st_style == 10u) {
      // Zero-G Liquid Goo Beads (bulging liquid spine + floating goo droplets from lightPaintParticles!)
      let blob = pow(0.5 + 0.5 * sin(t_eval * 18.0 - ph * 2.0 + f32(st_idx) * 2.1), 1.6);
      rad = select(base_w * (0.25 + 1.75 * blob) * (0.35 + 0.75 * end_taper) * vis, 0.0002, is_sub1);
      flat_v = 0.02;
      brush_gain = 0.45 + 0.85 * blob;
    } else if (st_style == 11u) {
      // Bioluminescent Tentacle
      let whip = pow(t_eval, 1.35) * 0.14 * (0.65 + 0.55 * beat);
      pos += vec3f(sin(t_eval * 10.0 - ph * 2.0 + f32(st_idx)) * whip, cos(t_eval * 8.0 - ph) * whip * 0.65, sin(t_eval * 9.0 + ph) * whip);
      let bio_pulse = pow(0.5 + 0.5 * sin(t_eval * 16.0 - ph * 3.0 + f32(st_idx)), 4.0);
      rad = select(base_w * (1.25 - 0.88 * pow(t_eval, 0.75)) * (0.85 + 0.35 * bio_pulse) * vis, 0.0002, is_sub1);
      flat_v = 0.12;
      brush_col = mix(col, vec3f(0.16, 0.96, 1.0), bio_pulse * 0.65);
      brush_gain = 0.5 + 2.2 * bio_pulse + 0.8 * hi;
    } else {
      // Neon Plasma Glass (default)
      rad = select(base_w * (0.18 + 0.98 * end_taper) * vis, 0.0002, is_sub1);
      flat_v = 0.24;
      brush_gain = 1.35;
    }

    let wave_p = pow(0.5 + 0.5 * sin(t_eval * 14.0 - ph * 3.0 + f32(st_idx) * 1.9), 4.0);
    let glow_mult = select(
      select(0.88 + 0.48 * beat + 0.35 * hi, (0.78 + 0.45 * beat + 2.4 * lead_spark) * vis, st_anim == 1u),
      0.42 + wave_p * (1.85 + 1.35 * beat) + 0.45 * hi,
      st_anim == 2u
    );

    s.root = LP_rot_y(LP_pt(st_idx, 0), sym_a);
    s.p = pos;
    s.dir = normalize(nxt - pos + vec3f(0.0, 0.001, 0.0));
    s.radius = rad;
    s.flat = flat_v;
    s.glow = brush_col * (${opts.glowExpr} * st_glow * brush_gain * glow_mult);`;
}

/**
 * Emit REAL disconnected 3D GPU Particles (`kind: 'blocks'`, 2400 micro-sparks/embers/droplets/crystals)
 * erupting & swirling off every particle/fire/aurora/lightning/goo stroke in 3D space!
 */
export function buildLightPaintParticlesWgsl(opts: {
  symmetry: number;
  widthScaleExpr: string;
  glowExpr: string;
  speedExpr: string;
  audioDriveExpr: string;
}): string {
  const sym = Math.max(1, Math.min(8, Math.round(opts.symmetry)));
  return `
    let fi = f32(index);
    let h1 = hashU(index * 7u + 3u);
    let h2 = hashU(index * 13u + 11u);
    let h3 = hashU(index * 23u + 19u);
    let h4 = hashU(index * 31u + 29u);
    let st_idx = index % LPP_STROKE_COUNT;
    let sym_idx = (index / LPP_STROKE_COUNT) % ${sym}u;
    let sym_a = (f32(sym_idx) / ${f32(sym)}) * TAU;
    let st_style = LPP_STYLES[st_idx];
    let st_glow = LPP_GLOWS[st_idx];
    let spd = ${opts.speedExpr};
    let ph = loopSpin(spd);
    let beat = min(1.5, ${opts.audioDriveExpr} * (0.48 * u.audio.y + 0.55 * kick() + 0.3 * u.strain));
    let hi = min(1.5, ${opts.audioDriveExpr} * (0.6 * u.audio.w + 0.45 * snare()));

    // Only emit real 3D particles for strokes using Particle(5), Fire(6), Aurora(7), Lightning(8), or Goo(10).
    let active_p = (st_style == 5u || st_style == 6u || st_style == 7u || st_style == 8u || st_style == 10u);
    let t_p = fract(h1 + ph * 0.07957747 * select(0.35, 1.0, st_style == 5u || st_style == 6u));
    let spine = LPP_rot_y(LPP_catmull(st_idx, t_p), sym_a);
    let col = LPP_COLORS[st_idx];
    let bw = LPP_WIDTHS[st_idx] * ${opts.widthScaleExpr};

    // 3D volumetric scatter cloud around the painted spline (looks like genuine floating 3D particles!)
    let ang_o = h2 * TAU + ph * (0.5 + h3 * 1.5) * select(1.0, -1.0, (index & 1u) == 1u);
    let elev_o = (h3 * 2.0 - 1.0) * 1.5;
    let spread = bw * (1.2 + 5.5 * h4) * (1.0 + 0.65 * beat);
    var offset = vec3f(cos(ang_o) * spread, sin(elev_o) * spread * 0.85, sin(ang_o) * spread);
    if (st_style == 6u) {
      // Rising fire embers float upward with curl flicker
      let rise = fract(h4 + ph * 0.15915494);
      offset = vec3f(cos(ang_o + rise * 4.0) * spread * 0.55, rise * 0.72 * (0.8 + 0.5 * beat), sin(ang_o + rise * 4.0) * spread * 0.55);
    } else if (st_style == 7u) {
      // Aurora mist motes shimmer vertically in curtains
      offset = vec3f(cos(ang_o) * spread * 0.45, h4 * 0.65 + 0.08 * sin(ph * 2.0 + h2 * TAU), sin(ang_o) * spread * 0.45);
    } else if (st_style == 10u) {
      // Zero-G Goo droplets orbit close to the liquid spine
      offset *= 0.62;
    }

    let twinkle = pow(0.5 + 0.5 * sin(ph * 3.0 + fi * 1.37), 3.0);
    let sz_base = select(0.008 + 0.018 * h3, 0.016 + 0.032 * h3, st_style == 10u) * ${opts.widthScaleExpr} * (0.75 + 0.65 * twinkle + 0.35 * beat);
    let p_sz = select(0.0, sz_base, active_p);
    let p_col = select(col, mix(vec3f(1.0, 0.25, 0.02), vec3f(1.0, 0.88, 0.32), h4), st_style == 6u);

    b.center = spine + offset;
    b.size = vec3f(p_sz, p_sz * select(1.0, 1.8, st_style == 8u), p_sz);
    b.rotation = vec3f(ph + h1 * TAU, ph * 1.5 + h2 * TAU, h3 * TAU);
    b.glow = select(vec3f(0.0), p_col * (${opts.glowExpr} * st_glow * (0.85 + 2.2 * twinkle + 1.2 * hi)), active_p);
    b.root = spine;`;
}
