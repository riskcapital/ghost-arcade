/**
 * 3D Light Painting in Space: VR-style sculptural light ribbons authored directly
 * in the 3D viewport and compiled into portable, loop-exact `.apparition` GPU strip
 * geometry (stored inside the graph/manifest so it round-trips through Node Studio,
 * `.gha` projects, `.zip` export packages, Stage mode, and VJ decks).
 */
import type { Vec3 } from '../forge/stageLighting';

export type LightPaintBrushStyle =
  | 'neon-plasma'
  | 'calligraphy'
  | 'starlight'
  | 'chrome-tube'
  | 'iridescent-silk'
  | 'prism-crystal'
  | 'fire-embers';

export type LightPaintAnimMode = 'static' | 'draw-loop' | 'pulse-chase' | 'float-curl';

export type LightPaintPresetId = 'spiral-halo' | 'dna-ribbons' | 'neon-crown' | 'calligraphy-wave';

export interface LightPaintStroke3D {
  id: string;
  /** sRGB 0..255 */
  color: [number, number, number];
  /** Base ribbon half-width in meters (0.008..0.14). */
  width: number;
  /** Resampled 3D world-space control points. */
  points: Vec3[];
}

export const LIGHT_PAINT_MAX_STROKES = 16;
export const LIGHT_PAINT_POINTS_PER_STROKE = 16;

export const LIGHT_PAINT_BRUSH_OPTIONS: ReadonlyArray<{ value: LightPaintBrushStyle; label: string }> = [
  { value: 'neon-plasma', label: 'Neon Plasma Ribbon' },
  { value: 'calligraphy', label: 'Calligraphy Light Blade' },
  { value: 'starlight', label: 'Starlight Beads' },
  { value: 'chrome-tube', label: 'Liquid Chrome Tube' },
  { value: 'iridescent-silk', label: 'Iridescent Silk Trail' },
  { value: 'prism-crystal', label: 'Prism Crystal Facet' },
  { value: 'fire-embers', label: 'Solar Fire Embers' },
];

export const LIGHT_PAINT_ANIM_OPTIONS: ReadonlyArray<{ value: LightPaintAnimMode; label: string; hint: string }> = [
  { value: 'static', label: 'Static Sculpture', hint: 'Frozen in 3D space (gentle audio breath)' },
  { value: 'draw-loop', label: 'Draw-On Loop', hint: 'Progressively draws each stroke through 3D space & loops cleanly' },
  { value: 'pulse-chase', label: 'Pulse Chase', hint: 'Traveling waves of bioluminescent light race along your strokes' },
  { value: 'float-curl', label: 'Zero-G Float', hint: 'Strokes breathe & undulate smoothly in 3D space' },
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

/**
 * Unproject normalized viewport coordinates (`u`, `v` in 0..1, top-left origin)
 * onto a 3D painting plane perpendicular to the camera at `depthDist` meters.
 */
export function unprojectToPaintPlane(
  u: number,
  v: number,
  basis: PaintCameraBasis,
  depthDist: number,
): Vec3 {
  const ndcX = u * 2 - 1;
  const ndcY = 1 - v * 2;
  const d = Math.max(0.6, Math.min(18, depthDist));
  const halfH = d * basis.tanHalfY;
  const halfW = halfH * basis.aspect;
  const px = basis.eye[0] + basis.forward[0] * d + basis.right[0] * (ndcX * halfW) + basis.up[0] * (ndcY * halfH);
  const py = basis.eye[1] + basis.forward[1] * d + basis.right[1] * (ndcX * halfW) + basis.up[1] * (ndcY * halfH);
  const pz = basis.eye[2] + basis.forward[2] * d + basis.right[2] * (ndcX * halfW) + basis.up[2] * (ndcY * halfH);
  return [
    Math.round(px * 1000) / 1000,
    Math.round(py * 1000) / 1000,
    Math.round(pz * 1000) / 1000,
  ];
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
  const isCallig = opts.brushStyle === 'calligraphy' || opts.brushStyle === 'iridescent-silk';
  const isStarlight = opts.brushStyle === 'starlight' || opts.brushStyle === 'fire-embers';
  const isChrome = opts.brushStyle === 'chrome-tube' || opts.brushStyle === 'prism-crystal';

  const animBlock =
    opts.animMode === 'draw-loop'
      ? `
    // Progressive draw-on & smooth fade-out loop (100% loopSpin exact).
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
    let drift = vec3f(
        sin(ph + t_eval * 4.2 + f32(st_idx) * 1.7),
        cos(ph * 2.0 + t_eval * 3.1 + f32(sym_idx) * 1.1) * 0.65,
        cos(ph + t_eval * 3.8 - f32(st_idx) * 2.1)
    ) * (0.065 + 0.045 * beat);
    pos += drift;`
      : `
    pos += vec3f(0.0, sin(ph + t_eval * 3.0 + f32(st_idx)) * 0.012 * (0.4 + beat), 0.0);`;

  const pulseExpr =
    opts.animMode === 'pulse-chase'
      ? `let wave = pow(0.5 + 0.5 * sin(t_eval * 14.0 - ph * 3.0 + f32(st_idx) * 1.9), 4.0);
    let glow_mult = 0.38 + wave * (1.85 + 1.35 * beat) + 0.45 * hi;`
      : opts.animMode === 'draw-loop'
        ? `let glow_mult = (0.75 + 0.45 * beat + 2.4 * lead_spark) * vis;`
        : `let glow_mult = 0.85 + 0.48 * beat + 0.35 * hi * pow(0.5 + 0.5 * sin(t_eval * 10.0 - ph * 2.0), 3.0);`;

  const shapeExpr = isStarlight
    ? `let bead = 0.25 + 0.95 * pow(0.5 + 0.5 * sin(t_eval * 38.0 - ph * 2.0 + f32(st_idx) * 2.1), 3.0);
    let end_taper = sin(clamp(t, 0.0, 1.0) * PI);
    s.radius = base_w * (0.2 + 0.95 * pow(end_taper, 0.45)) * bead * vis;
    s.flat = 0.15;`
    : isCallig
      ? `let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.38);
    s.radius = base_w * (0.18 + 1.15 * end_taper) * vis;
    s.flat = 0.82;`
      : `let end_taper = pow(max(0.0, sin(clamp(t, 0.0, 1.0) * PI)), 0.32);
    s.radius = base_w * (0.15 + 0.95 * end_taper) * vis;
    s.flat = ${isChrome ? '0.08' : '0.32'};`;

  const glowBase = isChrome ? '0.38' : '1.35';

  return `
    let st_idx = strip % LP_STROKE_COUNT;
    let sym_idx = strip / LP_STROKE_COUNT;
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
    s.root = lp_rot_y(lp_pt(st_idx, 0), sym_a);
    s.p = pos;
    s.dir = normalize(nxt - pos + vec3f(0.0, 0.001, 0.0));
    ${shapeExpr}
    ${pulseExpr}
    s.glow = col * (${opts.glowExpr} * ${glowBase} * glow_mult);`;
}
