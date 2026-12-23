/**
 * 3D Spatial Light Painting & Sculpting Engine (v2):
 * VR-ready 3D brush engine inspired by OpenBrush (Tilt Brush), Meta Quill,
 * Blender Grease Pencil 3D, and Gravity Sketch — powered natively by GhostForge
 * on Apple Metal.
 *
 * Features:
 * - 12 Cutting-Edge 3D Brushes across 4 GPU families:
 *   - Volumetric Tubes & Foils: Neon Plasma, Calligraphy Foil, Liquid Chrome,
 *     Double Helix Braid, Prism Crystal Facet
 *   - 3D Particle & Energy Emitters: Starlight Particle Trail (multi-strand GPU sparks),
 *     Rising Fire & Embers, Aurora Mist Veil, Lichtenberg Lightning Arc, Audio Spectrum Ribbon
 *   - Organic / Goo / Living: Liquid Goo Metaballs, Bioluminescent Tentacle
 * - 4 Desktop 3D Plane Placement Modes: View-Aligned, Front XY, Side YZ, Floor XZ
 * - Visible 3D Floating Paint Canvas Grid & Radial Symmetry Cage projection helpers
 * - VR-Ready Spatial Stroke Schema (`[x, y, z]` + optional per-point pressure/speed)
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
  // Legacy aliases kept for backwards compatibility with saved projects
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

/** How many GPU sub-strands each stroke spawns for multi-filament / particle / braid brushes. */
export function brushSubStrands(style: LightPaintBrushStyle): number {
  if (style === 'particle-sparks' || style === 'starlight') return 4;
  if (style === 'fire-embers' || style === 'lightning-arc') return 3;
  if (style === 'braided-helix' || style === 'aurora-veil') return 2;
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

/** Compute camera orthonormal basis matching GhostForge's perspective camera. */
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

/** Construct a world-space ray from normalized viewport coordinates (`u`, `v` in 0..1). */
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

/**
 * Unproject normalized viewport coordinates (`u`, `v` in 0..1) onto the active
 * 3D painting plane (`view`, `front` XY, `side` YZ, or `floor` XZ).
 */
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
    // Camera is nearly edge-on to the locked axis plane — gracefully fall back to view plane.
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

/** Generate 3D line segments for the visible floating Paint Canvas Grid (Blender Grease Pencil / Gravity Sketch UX). */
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

/** Project a 3D world point to 2D viewport pixel coordinates (returns null if behind camera). */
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

/** Uniformly resample a raw polyline in 3D space to `targetCount` points by arc length. */
export function resampleStroke3D(points: Vec3[], targetCount = LIGHT_PAINT_POINTS_PER_STROKE): Vec3[] {
  if (points.length === 0) {
    return Array.from({ length: targetCount }, () => [0, 1.0, 0] as Vec3);
  }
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

/** Generate ready-to-render 3D sculptural light painting stroke presets. */
export function makeLightPaintPreset(preset: LightPaintPresetId): LightPaintStroke3D[] {
  const N = LIGHT_PAINT_POINTS_PER_STROKE;
  const pts = (fn: (t: number) => Vec3): Vec3[] =>
    Array.from({ length: N }, (_, i) => {
      const p = fn(i / (N - 1));
      return [
        Math.round(p[0] * 1000) / 1000,
        Math.round(p[1] * 1000) / 1000,
        Math.round(p[2] * 1000) / 1000,
      ];
    });

  if (preset === 'dna-ribbons') {
    return [
      {
        id: 'lp-dna-1',
        color: [42, 236, 255],
        width: 0.032,
        points: pts((t) => {
          const a = t * Math.PI * 3.2;
          const r = 0.72 * (0.7 + 0.3 * Math.sin(t * Math.PI));
          return [Math.cos(a) * r, 0.25 + t * 1.9, Math.sin(a) * r];
        }),
      },
      {
        id: 'lp-dna-2',
        color: [255, 72, 186],
        width: 0.032,
        points: pts((t) => {
          const a = t * Math.PI * 3.2 + Math.PI;
          const r = 0.72 * (0.7 + 0.3 * Math.sin(t * Math.PI));
          return [Math.cos(a) * r, 0.25 + t * 1.9, Math.sin(a) * r];
        }),
      },
      {
        id: 'lp-dna-3',
        color: [255, 206, 92],
        width: 0.018,
        points: pts((t) => {
          const a = t * Math.PI * 6.4;
          const r = 0.35 + 0.55 * Math.sin(t * Math.PI);
          return [Math.cos(a) * r, 0.35 + t * 1.7, Math.sin(a) * r];
        }),
      },
    ];
  }

  if (preset === 'neon-crown') {
    return [
      {
        id: 'lp-crown-1',
        color: [255, 192, 68],
        width: 0.036,
        points: pts((t) => {
          const a = t * Math.PI * 2.0;
          const r = 1.05 + 0.24 * Math.cos(a * 3.0);
          return [Math.cos(a) * r, 1.15 + 0.42 * Math.sin(a * 3.0), Math.sin(a) * r];
        }),
      },
      {
        id: 'lp-crown-2',
        color: [86, 224, 255],
        width: 0.024,
        points: pts((t) => {
          const a = t * Math.PI * 2.0 + 0.5;
          const r = 0.76 + 0.18 * Math.sin(a * 4.0);
          return [Math.cos(a) * r, 1.05 + 0.32 * Math.cos(a * 4.0), Math.sin(a) * r];
        }),
      },
    ];
  }

  if (preset === 'calligraphy-wave') {
    return [
      {
        id: 'lp-cal-1',
        color: [255, 92, 54],
        width: 0.052,
        points: pts((t) => {
          const x = (t - 0.5) * 3.2;
          const y = 1.15 + Math.sin(t * Math.PI * 2.5) * 0.58 + Math.cos(t * Math.PI * 5.0) * 0.14;
          const z = Math.cos(t * Math.PI * 2.0) * 0.65;
          return [x, y, z];
        }),
      },
      {
        id: 'lp-cal-2',
        color: [248, 240, 224],
        width: 0.024,
        points: pts((t) => {
          const x = (t - 0.5) * 2.8;
          const y = 1.1 + Math.cos(t * Math.PI * 3.0) * 0.44;
          const z = Math.sin(t * Math.PI * 2.5) * 0.72;
          return [x, y, z];
        }),
      },
    ];
  }

  // Default: 'spiral-halo'
  return [
    {
      id: 'lp-halo-1',
      color: [54, 232, 255],
      width: 0.036,
      points: pts((t) => {
        const a = t * Math.PI * 2.7;
        const r = 0.55 + 0.62 * Math.sin(t * Math.PI);
        return [Math.cos(a) * r, 0.48 + t * 1.45, Math.sin(a) * r];
      }),
    },
    {
      id: 'lp-halo-2',
      color: [255, 86, 178],
      width: 0.028,
      points: pts((t) => {
        const a = -t * Math.PI * 2.4 + 1.4;
        const r = 0.78 + 0.35 * Math.cos(t * Math.PI * 2.0);
        return [Math.cos(a) * r, 0.72 + Math.sin(t * Math.PI) * 0.92, Math.sin(a) * r];
      }),
    },
    {
      id: 'lp-halo-3',
      color: [255, 206, 98],
      width: 0.022,
      points: pts((t) => {
        const a = t * Math.PI * 2.0 + 0.6;
        const r = 1.12;
        return [Math.cos(a) * r, 1.12 + 0.34 * Math.sin(a * 2.0), Math.sin(a) * r];
      }),
    },
  ];
}

/** Compact JSON encoding for storing 3D strokes inside a node param (and `.apparition` manifest). */
export function serializeLightPaintStrokes(strokes: LightPaintStroke3D[]): string {
  const clean = strokes.slice(0, LIGHT_PAINT_MAX_STROKES).map((st) => ({
    id: st.id,
    c: st.color.map((v) => Math.max(0, Math.min(255, Math.round(v)))),
    w: Math.round(Math.max(0.004, Math.min(0.2, st.width)) * 10000) / 10000,
    p: resampleStroke3D(st.points, LIGHT_PAINT_POINTS_PER_STROKE),
  }));
  return JSON.stringify(clean);
}

/** Parse serialized strokes JSON (falls back to `spiral-halo` if empty or malformed). */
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
 * Emit module-level WGSL control-point / color / width tables + Catmull-Rom spline sampler
 * for a set of 3D light-painted strokes.
 */
export function buildLightPaintHelpers(strokesRaw: LightPaintStroke3D[]): string {
  const strokes = strokesRaw.length > 0 ? strokesRaw.slice(0, LIGHT_PAINT_MAX_STROKES) : makeLightPaintPreset('spiral-halo');
  const count = strokes.length;
  const ptsPerStroke = LIGHT_PAINT_POINTS_PER_STROKE;
  const totalPts = count * ptsPerStroke;

  const ptLiterals: string[] = [];
  const colLiterals: string[] = [];
  const widthLiterals: string[] = [];

  for (const st of strokes) {
    const resampled = resampleStroke3D(st.points, ptsPerStroke);
    for (const p of resampled) {
      ptLiterals.push(`vec3f(${f32(p[0])}, ${f32(p[1])}, ${f32(p[2])})`);
    }
    const lin = srgbToLin(st.color);
    colLiterals.push(`vec3f(${f32(lin[0])}, ${f32(lin[1])}, ${f32(lin[2])})`);
    widthLiterals.push(f32(st.width));
  }

  return `
const LP_STROKE_COUNT: u32 = ${count}u;
const LP_PTS_PER_STROKE: u32 = ${ptsPerStroke}u;
const LP_POINTS: array<vec3f, ${totalPts}> = array<vec3f, ${totalPts}>(
  ${ptLiterals.join(',\n  ')}
);
const LP_COLORS: array<vec3f, ${count}> = array<vec3f, ${count}>(
  ${colLiterals.join(', ')}
);
const LP_WIDTHS: array<f32, ${count}> = array<f32, ${count}>(
  ${widthLiterals.join(', ')}
);

fn lp_pt(stroke_i: u32, idx: i32) -> vec3f {
    let clamped = u32(clamp(idx, 0, i32(LP_PTS_PER_STROKE) - 1));
    return LP_POINTS[stroke_i * LP_PTS_PER_STROKE + clamped];
}

fn lp_catmull(stroke_i: u32, t_in: f32) -> vec3f {
    let segs = f32(LP_PTS_PER_STROKE - 1u);
    let ft = clamp(t_in, 0.0, 1.0) * segs;
    let i1 = i32(floor(ft));
    let u = ft - f32(i1);
    let p0 = lp_pt(stroke_i, i1 - 1);
    let p1 = lp_pt(stroke_i, i1);
    let p2 = lp_pt(stroke_i, i1 + 1);
    let p3 = lp_pt(stroke_i, i1 + 2);
    let u2 = u * u;
    let u3 = u2 * u;
    return 0.5 * (
        (2.0 * p1) +
        (-p0 + p2) * u +
        (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2 +
        (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
    );
}

fn lp_rot_y(p: vec3f, a: f32) -> vec3f {
    let c = cos(a); let s = sin(a);
    return vec3f(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
`;
}

/** Emit the `weave()` WGSL body for a `lightPaint3d` node (100% `loopSpin` loop-exact). */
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
  const subs = brushSubStrands(opts.brushStyle);
  const style = opts.brushStyle === 'starlight' ? 'particle-sparks'
    : opts.brushStyle === 'iridescent-silk' ? 'aurora-veil'
    : opts.brushStyle;

  const animBlock =
    opts.animMode === 'draw-loop'
      ? `
    let stagger = f32(st_idx) / max(f32(LP_STROKE_COUNT), 1.0);
    let cyc = fract(ph * 0.15915494 + stagger * 0.35);
    let head = smoothstep(0.0, 0.72, cyc);
    let tail = smoothstep(0.76, 1.0, cyc);
    let t_draw = mix(tail, head, t);
    let vis = smoothstep(0.0, 0.06, head - tail);
    let lead_spark = exp(-abs(t - 0.98) * 18.0) * smoothstep(0.02, 0.15, head) * (1.0 - tail);
    let t_eval = t_draw;`
      : `
    let vis = 1.0;
    let lead_spark = 0.0;
    let t_eval = t;`;

  const floatBlock =
    opts.animMode === 'float-curl'
      ? `
    pos += vec3f(
        sin(ph + t_eval * 4.2 + f32(st_idx) * 1.7),
        cos(ph * 2.0 + t_eval * 3.1 + f32(sym_idx) * 1.1) * 0.65,
        cos(ph + t_eval * 3.8 - f32(st_idx) * 2.1)
    ) * (0.065 + 0.045 * beat);`
      : `
    pos += vec3f(0.0, sin(ph + t_eval * 3.0 + f32(st_idx)) * 0.01 * (0.35 + beat), 0.0);`;

  // Per-brush cutting-edge 3D geometry + shading displacement (OpenBrush / GhostForge hybrid!)
  let brushBody = '';
  if (style === 'particle-sparks') {
    brushBody = `
    // Multi-strand 3D Starlight Particle Swarm orbiting & bursting off the stroke path!
    let seed_p = f32(sub_idx) * 1.91 + f32(st_idx) * 3.7;
    let orb_r = base_w * (1.6 + 2.6 * f32(sub_idx) * 0.45) * (1.0 + 0.55 * beat);
    let orb_a = t_eval * 16.0 - ph * 2.0 + seed_p;
    let drift_p = vec3f(
      cos(orb_a) * orb_r + sin(t_eval * 9.0 + ph + seed_p) * 0.04,
      sin(orb_a * 1.3 + seed_p) * orb_r + 0.03 * sin(ph * 2.0 + t_eval * 11.0),
      sin(orb_a) * orb_r + cos(t_eval * 8.0 - ph + seed_p) * 0.04
    );
    pos += drift_p;
    let spark_cell = pow(0.5 + 0.5 * sin(t_eval * 46.0 - ph * 3.0 + seed_p * 4.0), 6.0);
    s.radius = base_w * (0.08 + 1.35 * spark_cell) * vis;
    s.flat = 0.08;
    let brush_col = mix(col, vec3f(1.0, 0.96, 0.88), spark_cell * 0.65);
    let brush_gain = 0.55 + 2.6 * spark_cell + 1.1 * hi;`;
  } else if (style === 'fire-embers') {
    brushBody = `
    // Buoyant Rising Fire & Embers: flickering flame tongues + rising glowing sparks!
    let sub_f = f32(sub_idx);
    let flick = sin(t_eval * 18.0 - ph * 4.0 + sub_f * 2.3 + f32(st_idx));
    let lift_y = (0.04 + 0.14 * sub_f) * (0.5 + 0.5 * sin(t_eval * 9.0 - ph * 2.0 + sub_f * 1.7)) * (1.0 + 0.6 * beat);
    pos += vec3f(flick * base_w * (0.6 + sub_f * 0.5), lift_y, cos(t_eval * 14.0 - ph * 3.0 + sub_f * 2.1) * base_w * 0.7);
    let ember = pow(0.5 + 0.5 * sin(t_eval * 34.0 - ph * 4.0 + sub_f * 3.1), 4.0);
    let taper_f = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.35);
    s.radius = base_w * select(0.22 + 1.1 * ember, 0.35 + 1.15 * taper_f, sub_idx == 0u) * vis;
    s.flat = select(0.15, 0.55, sub_idx == 0u);
    let fire_grad = mix(vec3f(1.0, 0.18, 0.02), vec3f(1.0, 0.82, 0.25), clamp(ember * 0.75 + 0.35 * beat, 0.0, 1.0));
    let brush_col = mix(col, fire_grad, 0.72);
    let brush_gain = 1.25 + 1.9 * ember + 0.9 * beat;`;
  } else if (style === 'aurora-veil') {
    brushBody = `
    // Tall undulating Aurora Borealis curtain ribbons shimmering upward in 3D space!
    let sub_f = f32(sub_idx);
    let ripple = sin(t_eval * 10.0 - ph * 2.0 + sub_f * 2.4 + f32(st_idx) * 1.3);
    let curtain_h = (0.14 + 0.22 * sub_f) * (0.7 + 0.3 * sin(t_eval * 5.0 + ph));
    pos += vec3f(ripple * 0.06, curtain_h + 0.05 * cos(t_eval * 7.0 - ph), cos(t_eval * 8.0 + ph + sub_f) * 0.06);
    let shimmer = 0.5 + 0.5 * sin(t_eval * 22.0 - ph * 2.0 + sub_f * 1.9);
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.45);
    s.radius = base_w * (1.8 + 1.6 * end_taper) * vis;
    s.flat = 0.92;
    let prism_a = 0.5 + 0.5 * cos(vec3f(0.0, 2.094, 4.188) + t_eval * 4.5 - ph + sub_f * 1.4);
    let brush_col = mix(col, prism_a, 0.52);
    let brush_gain = 0.95 + 1.35 * shimmer + 0.65 * hi;`;
  } else if (style === 'lightning-arc') {
    brushBody = `
    // High-voltage Lichtenberg Plasma Lightning crackling & branching along the 3D stroke!
    let sub_f = f32(sub_idx);
    let seg_q = floor(t_eval * 20.0);
    let amp_j = base_w * (1.4 + 1.8 * sub_f) * (0.75 + 0.95 * beat + 0.5 * hi);
    let jag = vec3f(
      sin(seg_q * 11.7 + ph * 4.0 + sub_f * 5.3 + f32(st_idx) * 2.1),
      cos(seg_q * 13.3 - ph * 4.0 + sub_f * 3.7 + f32(st_idx) * 1.9),
      sin(seg_q * 17.1 + ph * 3.0 + sub_f * 4.1)
    ) * amp_j * sin(clamp(t, 0.0, 1.0) * PI);
    pos += jag;
    let flash = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(ph * 6.0 + sub_f * 2.7 + t_eval * 12.0), 2.0);
    s.radius = base_w * select(0.32, 0.68, sub_idx == 0u) * (0.55 + 0.75 * flash) * vis;
    s.flat = 0.12;
    let brush_col = mix(col, vec3f(0.72, 0.92, 1.0), 0.58 * flash);
    let brush_gain = 1.65 + 2.4 * flash + 1.6 * beat;`;
  } else if (style === 'braided-helix') {
    brushBody = `
    // Sculptural Double-Helix Energy Braid spiraling around the painted 3D spine!
    let helix_a = t_eval * 24.0 - ph * 2.0 + f32(sub_idx) * PI;
    let r_hx = base_w * (1.55 + 0.55 * beat) * sin(clamp(t, 0.0, 1.0) * PI);
    let tangent = normalize(nxt - pos + vec3f(0.0, 0.001, 0.0));
    let up_ref = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(tangent.y) > 0.92);
    let b_u = normalize(cross(tangent, up_ref));
    let b_v = normalize(cross(tangent, b_u));
    pos += (b_u * cos(helix_a) + b_v * sin(helix_a)) * r_hx;
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.32);
    s.radius = base_w * (0.25 + 0.72 * end_taper) * vis;
    s.flat = 0.22;
    let brush_col = select(col, col.gbr * 1.15, sub_idx == 1u);
    let brush_gain = 1.25 + 0.75 * pow(0.5 + 0.5 * sin(t_eval * 12.0 - ph * 2.0), 3.0);`;
  } else if (style === 'goo-metaballs') {
    brushBody = `
    // Organic Zero-G Liquid Goo Beads swelling, pinching & merging along the 3D spline!
    let blob = pow(0.5 + 0.5 * sin(t_eval * 20.0 - ph * 2.0 + f32(st_idx) * 2.1), 1.8);
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.4);
    let wobble = vec3f(sin(t_eval * 14.0 + ph), cos(t_eval * 12.0 - ph * 2.0), sin(t_eval * 16.0 - ph)) * base_w * 0.45 * (0.4 + beat);
    pos += wobble;
    s.radius = base_w * (0.28 + 1.85 * blob) * (0.35 + 0.75 * end_taper) * vis;
    s.flat = 0.02;
    let brush_col = col;
    let brush_gain = 0.55 + 0.95 * blob + 0.5 * beat;`;
  } else if (style === 'bio-tentacle') {
    brushBody = `
    // Living Bioluminescent Sea Tentacle undulating with traveling glow waves!
    let wave_s = sin(t_eval * 10.0 - ph * 2.0 + f32(st_idx) * 1.7);
    let whip = pow(t_eval, 1.35) * 0.14 * (0.65 + 0.55 * beat);
    pos += vec3f(wave_s * whip, cos(t_eval * 8.0 - ph) * whip * 0.65, sin(t_eval * 9.0 + ph) * whip);
    let bio_pulse = pow(0.5 + 0.5 * sin(t_eval * 16.0 - ph * 3.0 + f32(st_idx)), 4.0);
    s.radius = base_w * (1.25 - 0.88 * pow(t_eval, 0.75)) * (0.85 + 0.35 * bio_pulse) * vis;
    s.flat = 0.14;
    let brush_col = mix(col, vec3f(0.16, 0.96, 1.0), bio_pulse * 0.65);
    let brush_gain = 0.45 + 2.2 * bio_pulse + 0.8 * hi;`;
  } else if (style === 'audio-ribbon') {
    brushBody = `
    // Audio Spectrum Kinetic Ribbon: width & waveform dance directly to Bass, Mids & Highs!
    let eq = (0.35 + 1.45 * beat) * sin(t_eval * 26.0 - ph * 3.0) + (0.25 + 1.2 * hi) * cos(t_eval * 44.0 + ph * 2.0);
    pos += vec3f(0.0, eq * base_w * 1.15, 0.0);
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.3);
    s.radius = base_w * (0.3 + 1.45 * abs(eq) * 0.45 + 0.65 * end_taper) * vis;
    s.flat = 0.85;
    let brush_col = mix(col, vec3f(1.0, 0.42, 0.88), clamp(abs(eq) * 0.45, 0.0, 1.0));
    let brush_gain = 1.05 + 1.4 * beat + 0.9 * hi;`;
  } else if (style === 'calligraphy') {
    brushBody = `
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.38);
    s.radius = base_w * (0.18 + 1.25 * end_taper) * vis;
    s.flat = 0.88;
    let brush_col = col;
    let brush_gain = 1.15;`;
  } else if (style === 'chrome-tube' || style === 'prism-crystal') {
    brushBody = `
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.32);
    let rib = 1.0 + 0.22 * sin(t_eval * 28.0 - ph * 2.0);
    s.radius = base_w * (0.2 + 0.98 * end_taper) * rib * vis;
    s.flat = ${style === 'prism-crystal' ? '0.42' : '0.05'};
    let brush_col = col;
    let brush_gain = ${style === 'prism-crystal' ? '0.78' : '0.35'};`;
  } else {
    // 'neon-plasma'
    brushBody = `
    let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.32);
    s.radius = base_w * (0.18 + 0.98 * end_taper) * vis;
    s.flat = 0.28;
    let brush_col = col;
    let brush_gain = 1.38;`;
  }

  const pulseExpr =
    opts.animMode === 'pulse-chase'
      ? `let wave = pow(0.5 + 0.5 * sin(t_eval * 14.0 - ph * 3.0 + f32(st_idx) * 1.9), 4.0);
    let glow_mult = 0.42 + wave * (1.85 + 1.35 * beat) + 0.45 * hi;`
      : opts.animMode === 'draw-loop'
        ? `let glow_mult = (0.78 + 0.45 * beat + 2.4 * lead_spark) * vis;`
        : `let glow_mult = 0.88 + 0.48 * beat + 0.35 * hi * pow(0.5 + 0.5 * sin(t_eval * 10.0 - ph * 2.0), 3.0);`;

  return `
    let sub_count = ${subs}u;
    let sub_idx = strip % sub_count;
    let stroke_and_sym = strip / sub_count;
    let st_idx = stroke_and_sym % LP_STROKE_COUNT;
    let sym_idx = stroke_and_sym / LP_STROKE_COUNT;
    let sym_a = (f32(sym_idx) / ${f32(sym)}) * TAU;
    let spd = ${opts.speedExpr};
    let ph = loopSpin(spd);
    let beat = min(1.5, ${opts.audioDriveExpr} * (0.48 * u.audio.y + 0.55 * kick() + 0.3 * u.strain));
    let hi = min(1.5, ${opts.audioDriveExpr} * (0.6 * u.audio.w + 0.45 * snare()));
    ${animBlock}
    let p_cur = lp_catmull(st_idx, t_eval);
    let p_nxt = lp_catmull(st_idx, min(1.0, t_eval + 0.02));
    var pos = lp_rot_y(p_cur, sym_a);
    let nxt = lp_rot_y(p_nxt, sym_a);
    ${floatBlock}
    let col = LP_COLORS[st_idx];
    let base_w = LP_WIDTHS[st_idx] * ${opts.widthScaleExpr} * (1.0 + 0.18 * beat);
    ${brushBody}
    s.root = lp_rot_y(lp_pt(st_idx, 0), sym_a);
    s.p = pos;
    s.dir = normalize(nxt - pos + vec3f(0.0, 0.001, 0.0));
    ${pulseExpr}
    s.glow = brush_col * (${opts.glowExpr} * brush_gain * glow_mult);`;
}
