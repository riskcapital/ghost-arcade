/**
 * Human bodies for the dancer particle fields: MakeHuman (MPFB) body
 * models, CC0, skinned to 15 bones (scripts/dancer/build_bodies.py). The
 * render core keeps the meshes and puts each particle on the skin once
 * (particle_field_skin.rs); every frame this file turns a body's 18 tracked
 * joints (apparitionFx.ts `trackBody` order, a dancer loop's or the camera's)
 * into the bones' rest-to-posed transforms the field blends
 * (particle_field_sim.wgsl `skin_target`).
 *
 * The joints are positions only, so each bone's turn is found from them:
 * the hips and chest from their own left-right lines, every limb as the
 * smallest swing from its parent's frame (no twist of its own, so a limb
 * never wrings), and the feet kept level, turned with the hips. Limbs
 * stretch along their length to the dancer's, so the skin meets every joint.
 */

import { DANCER_LIBRARY } from './catalog';

export type BodyVec = [number, number, number];

export const BODY_MODELS = ['athletic-male', 'athletic-female', 'slim-dancer'] as const;
export type BodyModel = (typeof BODY_MODELS)[number];
export const isBodyModel = (id: unknown): id is BodyModel => BODY_MODELS.some((b) => b === id);

/** The Body choices: a dancer's own, a model, or the earlier particle skeleton. */
export const BODY_CHOICES: Array<{ value: string; label: string }> = [
  { value: 'auto', label: "Dancer's own" },
  { value: 'athletic-male', label: 'Athletic, male' },
  { value: 'athletic-female', label: 'Athletic, female' },
  { value: 'slim-dancer', label: 'Slim dancer' },
  { value: 'skeleton', label: 'Particle skeleton' },
];
export const BODY_OPTIONS: Array<[string, string]> = BODY_CHOICES.map((c) => [c.value, c.label]);

/** The credit shown with the bodies (also in the dancer credits). */
export const BODY_CREDIT = 'Body models made with MakeHuman (MPFB), CC0';

/** Rest joints of each model (metres, y up, facing +z; the 18 tracked joints). */
const REST: Record<BodyModel, number[][]> = {
  'athletic-male': [[0, 1.3601, 0.0093], [0.5175, 1.0964, 0.2135], [-0.5175, 1.0964, 0.2135], [0, 1.7073, 0.0439], [0, 1.5825, 0.0214], [0, 0.9661, 0.0036], [0.2091, 1.4241, 0.0185], [-0.2091, 1.4241, 0.0185], [0.3799, 1.2281, 0.017], [-0.3799, 1.2281, 0.017], [0.1106, 0.9597, -0.007], [-0.1106, 0.9597, -0.007], [0.1499, 0.5222, 0.0276], [-0.1499, 0.5222, 0.0276], [0.2023, 0.0737, 0.0138], [-0.2023, 0.0737, 0.0138], [0.5663, 1.0413, 0.3019], [-0.5663, 1.0413, 0.3019]],
  'athletic-female': [[0, 1.1971, 0.0052], [0.4247, 0.9691, 0.1622], [-0.4247, 0.9691, 0.1622], [0, 1.5275, 0.0368], [0, 1.4025, 0.0102], [0, 0.8427, 0.0201], [0.1559, 1.2628, 0.0207], [-0.1559, 1.2628, 0.0207], [0.314, 1.0913, 0.0244], [-0.314, 1.0913, 0.0244], [0.0913, 0.8297, 0.0162], [-0.0913, 0.8297, 0.0162], [0.1326, 0.4688, 0.0476], [-0.1326, 0.4688, 0.0476], [0.1591, 0.0661, 0.0253], [-0.1591, 0.0661, 0.0253], [0.4631, 0.9218, 0.2261], [-0.4631, 0.9218, 0.2261]],
  'slim-dancer': [[0, 1.2904, 0.0069], [0.4695, 1.0389, 0.187], [-0.4695, 1.0389, 0.187], [0, 1.6285, 0.0389], [0, 1.5022, 0.0146], [0, 0.9227, 0.0133], [0.1784, 1.3533, 0.0196], [-0.1784, 1.3533, 0.0196], [0.3468, 1.1663, 0.0221], [-0.3468, 1.1663, 0.0221], [0.0979, 0.9096, 0.0092], [-0.0979, 0.9096, 0.0092], [0.1391, 0.4984, 0.0419], [-0.1391, 0.4984, 0.0419], [0.1754, 0.0691, 0.0162], [-0.1754, 0.0691, 0.0162], [0.5116, 0.9889, 0.2606], [-0.5116, 0.9889, 0.2606]],
};

// Tracked joints (apparitionFx.ts trackBody).
const CHEST = 0, L_WRIST = 1, R_WRIST = 2, HEAD = 3, NECK = 4, PELVIS = 5, L_SH = 6, R_SH = 7, L_EL = 8, R_EL = 9;
const L_HIP = 10, R_HIP = 11, L_KN = 12, R_KN = 13, L_AN = 14, R_AN = 15, L_HAND = 16, R_HAND = 17;

type Bone = {
  /** The joint it turns about, and the joint it points to. */
  from: number;
  to: number;
  /** Its parent bone (-1: the hips and chest, which have frames of their own). */
  parent: number;
  /** Its direction at no swing, in its parent's frame. */
  canonical: BodyVec;
  /** It stretches to the dancer's length (limbs) or keeps the body's (hands, head). */
  stretch: boolean;
};

/** The 15 body bones, in the order the core's weights use (particle_field_skin.rs). */
export const BODY_BONES: Bone[] = [
  { from: PELVIS, to: CHEST, parent: -1, canonical: [0, 1, 0], stretch: false },
  { from: CHEST, to: NECK, parent: -1, canonical: [0, 1, 0], stretch: false },
  { from: NECK, to: HEAD, parent: 1, canonical: [0, 1, 0], stretch: false },
  { from: L_SH, to: L_EL, parent: 1, canonical: [1, 0, 0], stretch: true },
  { from: L_EL, to: L_WRIST, parent: 3, canonical: [0, 1, 0], stretch: true },
  { from: L_WRIST, to: L_HAND, parent: 4, canonical: [0, 1, 0], stretch: false },
  { from: R_SH, to: R_EL, parent: 1, canonical: [-1, 0, 0], stretch: true },
  { from: R_EL, to: R_WRIST, parent: 6, canonical: [0, 1, 0], stretch: true },
  { from: R_WRIST, to: R_HAND, parent: 7, canonical: [0, 1, 0], stretch: false },
  { from: L_HIP, to: L_KN, parent: 0, canonical: [0, -1, 0], stretch: true },
  { from: L_KN, to: L_AN, parent: 9, canonical: [0, 1, 0], stretch: true },
  { from: L_AN, to: L_AN, parent: 0, canonical: [0, 1, 0], stretch: false },
  { from: R_HIP, to: R_KN, parent: 0, canonical: [0, -1, 0], stretch: true },
  { from: R_KN, to: R_AN, parent: 12, canonical: [0, 1, 0], stretch: true },
  { from: R_AN, to: R_AN, parent: 0, canonical: [0, 1, 0], stretch: false },
];
const FEET = new Set([11, 14]);

// 3x3 matrices as three columns (x: the body's left, y: along / up, z: forward).
type Mat = [BodyVec, BodyVec, BodyVec];
const sub = (a: ArrayLike<number>, b: ArrayLike<number>): BodyVec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: BodyVec, b: BodyVec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: BodyVec, b: BodyVec): BodyVec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: BodyVec, k: number): BodyVec => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: BodyVec) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: BodyVec, fb: BodyVec = [0, 1, 0]): BodyVec => { const l = len(a); return l > 1e-9 ? scale(a, 1 / l) : fb; };
/** M v (columns). */
const apply = (m: Mat, v: BodyVec): BodyVec => [
  m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
  m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
  m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
];
/** Mᵀ v. */
const applyT = (m: Mat, v: BodyVec): BodyVec => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const mul = (a: Mat, b: Mat): Mat => [apply(a, b[0]), apply(a, b[1]), apply(a, b[2])];

/** An upright frame: y along `up`, x toward `left` (made square to y). */
function frame(up: BodyVec, left: BodyVec): Mat {
  const y = unit(up);
  let x = sub(left, scale(y, dot(left, y)));
  x = len(x) > 1e-6 ? unit(x) : unit(cross(y, [0, 0, 1]), [1, 0, 0]);
  return [x, y, cross(x, y)];
}

/** The smallest rotation taking unit `a` to unit `b`. */
function swing(a: BodyVec, b: BodyVec): Mat {
  const c = dot(a, b);
  if (c < -0.9999) {
    // Half a turn about any axis square to a.
    const axis = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const r = (v: BodyVec) => sub(scale(axis, 2 * dot(axis, v)), v);
    return [r([1, 0, 0]), r([0, 1, 0]), r([0, 0, 1])];
  }
  const v = cross(a, b);
  const k = 1 / (1 + c);
  const col = (e: BodyVec): BodyVec => {
    // R e = e + v×e + v×(v×e)/(1+c)
    const ve = cross(v, e);
    const vve = cross(v, ve);
    return [e[0] + ve[0] + vve[0] * k, e[1] + ve[1] + vve[1] * k, e[2] + ve[2] + vve[2] * k];
  };
  return [col([1, 0, 0]), col([0, 1, 0]), col([0, 0, 1])];
}

/** A fixed frame whose y is `c` (any unit vector). */
function alongFrame(c: BodyVec): Mat {
  const helper: BodyVec = Math.abs(c[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
  const x = unit(cross(c, helper));
  return [x, c, cross(x, c)];
}

/** Every bone's frame (its y along the bone) for 18 joints. */
function boneFrames(j: ArrayLike<number>[]): Mat[] {
  const left = (a: number, b: number) => sub(j[a], j[b]);
  const hips = frame(sub(j[CHEST], j[PELVIS]), left(L_HIP, R_HIP));
  const chest = frame(sub(j[NECK], j[CHEST]), left(L_SH, R_SH));
  const frames: Mat[] = [];
  BODY_BONES.forEach((bone, b) => {
    if (b === 0) { frames.push(hips); return; }
    if (b === 1) { frames.push(chest); return; }
    const parent = frames[bone.parent];
    if (FEET.has(b)) {
      // Level, facing where the hips face.
      const fwd = unit([parent[2][0], 0, parent[2][2]], [0, 0, 1]);
      frames.push([cross([0, 1, 0], fwd), [0, 1, 0], fwd]);
      return;
    }
    const d = applyT(parent, unit(sub(j[bone.to], j[bone.from]), apply(parent, bone.canonical)));
    frames.push(mul(parent, mul(swing(bone.canonical, unit(d)), alongFrame(bone.canonical))));
  });
  return frames;
}

const restCache = new Map<BodyModel, { frames: Mat[]; lengths: number[]; spine: number }>();
function rest(model: BodyModel) {
  let r = restCache.get(model);
  if (!r) {
    const j = REST[model];
    r = {
      frames: boneFrames(j),
      lengths: BODY_BONES.map((b) => len(sub(j[b.to], j[b.from]))),
      spine: len(sub(j[NECK], j[PELVIS])),
    };
    restCache.set(model, r);
  }
  return r;
}

const round = (v: number) => Math.round(v * 100000) / 100000;

/**
 * The field's nuclei for a body (particle_field_sim.wgsl `skin_target`):
 * the chest (xyz, size), then each wrist, then three rows of each bone's
 * rest-to-posed transform. `thickness` widens or slims the body round its
 * bones (1 = as modelled). All zero when there is no body.
 */
export function skinNuclei(joints: ArrayLike<number>[] | null, model: BodyModel, thickness = 1, offset: BodyVec = [0, 0, 0]): number[][] {
  const out: number[][] = Array.from({ length: 3 + BODY_BONES.length * 3 }, () => [0, 0, 0, 0]);
  if (!joints || joints.length < 18) return out;
  const j = joints.map((p) => [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]]);
  const r = rest(model);
  const posed = boneFrames(j);
  const k = len(sub(j[NECK], j[PELVIS])) / r.spine;
  const radial = Math.max(0.3, 0.55 + 0.45 * thickness);
  out[0] = [round(j[CHEST][0]), round(j[CHEST][1]), round(j[CHEST][2]), round(0.12 * k)];
  out[1] = [round(j[L_WRIST][0]), round(j[L_WRIST][1]), round(j[L_WRIST][2]), round(0.04 * k)];
  out[2] = [round(j[R_WRIST][0]), round(j[R_WRIST][1]), round(j[R_WRIST][2]), round(0.04 * k)];
  const restJ = REST[model];
  BODY_BONES.forEach((bone, b) => {
    const axial = bone.stretch && r.lengths[b] > 1e-6 ? len(sub(j[bone.to], j[bone.from])) / r.lengths[b] : k;
    const F = posed[b];
    const R = r.frames[b];
    // L = F diag(k·radial, axial, k·radial) Rᵀ.
    const s: BodyVec = [k * radial, axial, k * radial];
    const L = (row: number) => [0, 1, 2].map((col) => F[0][row] * s[0] * R[0][col] + F[1][row] * s[1] * R[1][col] + F[2][row] * s[2] * R[2][col]);
    const o = restJ[bone.from];
    for (let row = 0; row < 3; row += 1) {
      const m = L(row);
      const t = j[bone.from][row] - (m[0] * o[0] + m[1] * o[1] + m[2] * o[2]);
      out[3 + b * 3 + row] = [round(m[0]), round(m[1]), round(m[2]), round(t)];
    }
  });
  return out;
}

/** Where a rest point lands (CPU check of the core's skinning, one bone). */
export function skinPoint(nuclei: number[][], bone: number, p: BodyVec): BodyVec {
  const r = (row: number) => { const n = nuclei[3 + bone * 3 + row]; return n[0] * p[0] + n[1] * p[1] + n[2] * p[2] + n[3]; };
  return [r(0), r(1), r(2)];
}

/** The model's rest joints (tests, look development). */
export function restJoints(model: BodyModel): BodyVec[] {
  return REST[model].map((p) => [p[0], p[1], p[2]]);
}

/**
 * The body a layer's choice means: a model, or null for the particle
 * skeleton. 'auto' (and anything unknown) is the dancer's own body, or the
 * slim dancer for a camera or an imported loop.
 */
export function resolveBodyModel(choice: unknown, dancerId?: unknown): BodyModel | null {
  if (choice === 'skeleton') return null;
  if (isBodyModel(choice)) return choice;
  return DANCER_LIBRARY.find((d) => d.id === dancerId)?.body ?? 'slim-dancer';
}

/**
 * A tracked particle field put on a body: on a model it is skinned (topology
 * 4, the core's `skin`), else it keeps its skeleton nuclei. `joints` are the
 * 18 tracked joints (null: no body this frame).
 */
export function onBody<T extends Record<string, unknown>>(field: T, joints: ArrayLike<number>[] | null, model: BodyModel | null, thickness = 1, offset: BodyVec = [0, 0, 0]): T {
  if (!model) return field;
  const target = Array.isArray(field.target) ? [...field.target] : [4, 8, 1, 0];
  target[3] = 4;
  return { ...field, target, skin: model, nuclei: skinNuclei(joints, model, thickness, offset) };
}
