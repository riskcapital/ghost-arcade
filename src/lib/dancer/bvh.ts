/**
 * Motion capture files to dancer joints: BVH (any rig with recognisable
 * joint names), and the named-point motions the library tools read (an
 * ASF/AMC skeleton, COCO 17 keypoints).
 *
 * Everything lands as a `NamedMotion`: each named point's world position a
 * frame. `toDancerJoints` then picks the 17 dancer joints out of it.
 */
import { DANCER_JOINTS, J, JOINT_COUNT } from './motion';

export type NamedMotion = {
  fps: number;
  frames: number;
  names: string[];
  /** frames * names.length * 3 */
  positions: Float32Array;
};

type M3 = number[]; // row-major 3x3

const ident = (): M3 => [1, 0, 0, 0, 1, 0, 0, 0, 1];
function mul(a: M3, b: M3): M3 {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
const apply = (m: M3, v: number[]): number[] => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
function rot(axis: string, degrees: number): M3 {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
const transpose = (m: M3): M3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

// ------------------------------------------------------------------ BVH

type BvhJoint = { name: string; parent: number; offset: number[]; channels: string[]; end: boolean };

export class MotionFileError extends Error {}

/** A BVH file to world positions: every joint at its origin, end sites as `<parent>_end`. */
export function parseBvh(text: string): NamedMotion {
  const tokens = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const next = () => {
    if (i >= tokens.length) throw new MotionFileError('The file ends early.');
    return tokens[i++];
  };
  const num = () => {
    const v = Number(next());
    if (!Number.isFinite(v)) throw new MotionFileError('A number in the file could not be read.');
    return v;
  };
  if (next().toUpperCase() !== 'HIERARCHY') throw new MotionFileError('Not a BVH file (no HIERARCHY).');
  const joints: BvhJoint[] = [];
  const stack: number[] = [];
  let channelCount = 0;
  while (i < tokens.length) {
    const t = next();
    const u = t.toUpperCase();
    if (u === 'ROOT' || u === 'JOINT') {
      const name = next();
      joints.push({ name, parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], channels: [], end: false });
      if (next() !== '{') throw new MotionFileError(`Expected { after ${name}.`);
      stack.push(joints.length - 1);
    } else if (u === 'END') {
      next(); // Site
      const parent = stack[stack.length - 1];
      joints.push({ name: `${joints[parent]?.name ?? 'joint'}_end`, parent, offset: [0, 0, 0], channels: [], end: true });
      if (next() !== '{') throw new MotionFileError('Expected { after End Site.');
      stack.push(joints.length - 1);
    } else if (u === 'OFFSET') {
      joints[stack[stack.length - 1]].offset = [num(), num(), num()];
    } else if (u === 'CHANNELS') {
      const n = num();
      const j = joints[stack[stack.length - 1]];
      for (let k = 0; k < n; k += 1) j.channels.push(next().toLowerCase());
      channelCount += n;
    } else if (t === '}') {
      stack.pop();
    } else if (u === 'MOTION') {
      break;
    } else {
      throw new MotionFileError(`Unexpected "${t.slice(0, 20)}" in the hierarchy.`);
    }
  }
  if (!joints.length) throw new MotionFileError('No joints in the file.');
  if (next().toUpperCase() !== 'FRAMES:') throw new MotionFileError('Expected Frames:.');
  const frames = Math.floor(num());
  if (next().toUpperCase() !== 'FRAME' || next().toUpperCase() !== 'TIME:') throw new MotionFileError('Expected Frame Time:.');
  const frameTime = num();
  if (!(frames > 0)) throw new MotionFileError('The file has no frames.');
  const fps = frameTime > 0 ? 1 / frameTime : 30;
  const available = Math.min(frames, Math.floor((tokens.length - i) / Math.max(1, channelCount)));
  if (available < 2) throw new MotionFileError('The file has no motion data.');
  const positions = new Float32Array(available * joints.length * 3);
  const rots: M3[] = new Array(joints.length);
  const pos: number[][] = new Array(joints.length);
  for (let f = 0; f < available; f += 1) {
    for (let j = 0; j < joints.length; j += 1) {
      const joint = joints[j];
      const t = [...joint.offset];
      let r = ident();
      for (const ch of joint.channels) {
        const v = num();
        if (ch === 'xposition') t[0] = joint.offset[0] + v;
        else if (ch === 'yposition') t[1] = joint.offset[1] + v;
        else if (ch === 'zposition') t[2] = joint.offset[2] + v;
        else if (ch.endsWith('rotation')) r = mul(r, rot(ch[0], v));
      }
      if (joint.parent < 0) {
        rots[j] = r;
        pos[j] = t;
      } else {
        const pr = rots[joint.parent];
        const d = apply(pr, t);
        const pp = pos[joint.parent];
        pos[j] = [pp[0] + d[0], pp[1] + d[1], pp[2] + d[2]];
        rots[j] = mul(pr, r);
      }
      positions.set(pos[j], (f * joints.length + j) * 3);
    }
  }
  return { fps, frames: available, names: joints.map((j) => j.name), positions };
}

// ------------------------------------------------------------- ASF / AMC

type AsfBone = { name: string; dir: number[]; length: number; axis: M3; axisInv: M3; dof: string[]; parent: string };

/**
 * An ASF skeleton and AMC motion (the CMU library's own format) to world
 * positions: each bone's start as `<bone>`, its end as `<bone>_end`.
 */
export function parseAsfAmc(asf: string, amc: string, fps = 120): NamedMotion {
  const bones = new Map<string, AsfBone>();
  const lines = asf.split(/\r?\n/);
  let section = '';
  let cur: Partial<AsfBone> & { axisDeg?: number[]; order?: string } | null = null;
  let rootOrder = ['tx', 'ty', 'tz', 'rx', 'ry', 'rz'];
  const children = new Map<string, string[]>();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith(':')) { section = line.split(/\s+/)[0]; continue; }
    const parts = line.split(/\s+/);
    if (section === ':root') {
      if (parts[0] === 'order') rootOrder = parts.slice(1).map((p) => p.toLowerCase());
    } else if (section === ':bonedata') {
      if (parts[0] === 'begin') cur = { dof: [] };
      else if (parts[0] === 'end' && cur) {
        const deg = cur.axisDeg ?? [0, 0, 0];
        const order = (cur.order ?? 'XYZ').toLowerCase();
        // C = Rx Ry Rz applied in the listed order (CMU: "axis a b c XYZ").
        let c = ident();
        for (const ch of order.split('')) c = mul(rot(ch, deg['xyz'.indexOf(ch)]), c);
        bones.set(cur.name!, { name: cur.name!, dir: cur.dir ?? [0, 0, 0], length: cur.length ?? 0, axis: c, axisInv: transpose(c), dof: cur.dof ?? [], parent: '' });
        cur = null;
      } else if (cur) {
        if (parts[0] === 'name') cur.name = parts[1];
        else if (parts[0] === 'direction') cur.dir = parts.slice(1, 4).map(Number);
        else if (parts[0] === 'length') cur.length = Number(parts[1]);
        else if (parts[0] === 'axis') { cur.axisDeg = parts.slice(1, 4).map(Number); cur.order = parts[4]; }
        else if (parts[0] === 'dof') cur.dof = parts.slice(1).map((p) => p.toLowerCase());
      }
    } else if (section === ':hierarchy') {
      if (parts[0] === 'begin' || parts[0] === 'end') continue;
      children.set(parts[0], parts.slice(1));
    }
  }
  for (const [parent, kids] of children) for (const k of kids) { const b = bones.get(k); if (b) b.parent = parent; }
  // Bones in an order where each parent comes first.
  const order: string[] = [];
  const walk = (name: string) => { for (const k of children.get(name) ?? []) { if (bones.has(k)) { order.push(k); walk(k); } } };
  walk('root');
  const names = ['root', ...order.flatMap((n) => [n, `${n}_end`])];
  const index = new Map(names.map((n, k) => [n, k]));
  // Frames.
  const frames: Array<Map<string, number[]>> = [];
  let frame: Map<string, number[]> | null = null;
  for (const raw of amc.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(':')) continue;
    if (/^\d+$/.test(line)) { frame = new Map(); frames.push(frame); continue; }
    if (!frame) continue;
    const parts = line.split(/\s+/);
    frame.set(parts[0], parts.slice(1).map(Number));
  }
  if (frames.length < 2) throw new MotionFileError('The AMC file has no frames.');
  const positions = new Float32Array(frames.length * names.length * 3);
  frames.forEach((fr, f) => {
    const world = new Map<string, { r: M3; p: number[] }>();
    const rv = fr.get('root') ?? [0, 0, 0, 0, 0, 0];
    const t = [0, 0, 0];
    let r = ident();
    rootOrder.forEach((ch, k) => {
      if (ch[0] === 't') t['xyz'.indexOf(ch[1])] = rv[k] ?? 0;
    });
    // The listed rotations applied first to last: M = ... R(second) R(first).
    for (const ch of rootOrder.filter((c) => c[0] === 'r')) r = mul(rot(ch[1], rv[rootOrder.indexOf(ch)] ?? 0), r);
    world.set('root', { r, p: t });
    positions.set(t, (f * names.length + 0) * 3);
    for (const name of order) {
      const b = bones.get(name)!;
      const parent = world.get(b.parent) ?? world.get('root')!;
      const v = fr.get(name) ?? [];
      let m = ident();
      // The AMC values follow the ASF's "dof rx ry rz": L = C Rz Ry Rx C^-1 (x applied first).
      const rotVals: Array<[string, number]> = b.dof.map((d, k) => [d, v[k] ?? 0]);
      for (const [d, val] of rotVals) if (d[0] === 'r') m = mul(rot(d[1], val), m);
      const local = mul(mul(b.axis, m), b.axisInv);
      const g = mul(parent.r, local);
      const start = parent.p;
      const d = apply(g, b.dir.map((x) => x * b.length));
      const end = [start[0] + d[0], start[1] + d[1], start[2] + d[2]];
      world.set(name, { r: g, p: end });
      positions.set(start, (f * names.length + index.get(name)!) * 3);
      positions.set(end, (f * names.length + index.get(`${name}_end`)!) * 3);
    }
  });
  return { fps, frames: frames.length, names, positions };
}

// --------------------------------------------------------------- COCO 17

const COCO = ['nose', 'lEye', 'rEye', 'lEar', 'rEar', 'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist', 'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle'];

/** COCO 17-point 3D keypoints (frames * 17 * 3) as a named motion. */
export function cocoMotion(points: Float32Array, frames: number, fps: number): NamedMotion {
  return { fps, frames, names: [...COCO], positions: points };
}

// ------------------------------------------------------------- mapping

type Side = 'l' | 'r' | '';

/** A joint name to its side and its part (lower case, side and rig prefixes removed). */
export function splitJointName(name: string): { side: Side; part: string } {
  let n = name.replace(/^.*[:|]/, '').replace(/^(bip0?1|character\d*|cc_base|def|mixamorig)[_\s.-]*/i, '');
  let side: Side = '';
  const take = (re: RegExp, s: Side) => {
    if (side || !re.test(n)) return;
    side = s;
    n = n.replace(re, '');
  };
  take(/left/i, 'l');
  take(/right/i, 'r');
  take(/^l(?=[A-Z_.\s-])/, 'l');
  take(/^r(?=[A-Z_.\s-])/, 'r');
  take(/^l(?=(humerus|radius|wrist|hand|fingers|thumb|femur|tibia|foot|toes|clavicle|collar|shldr|forearm|thigh|shin|hip|knee|ankle|elbow|sho|elb|wri|ank|ear|eye|uparm|loarm|upleg|leg|arm))/i, 'l');
  take(/^r(?=(humerus|radius|wrist|hand|fingers|thumb|femur|tibia|foot|toes|clavicle|collar|shldr|forearm|thigh|shin|hip|knee|ankle|elbow|sho|elb|wri|ank|ear|eye|uparm|loarm|upleg|leg|arm))/i, 'r');
  take(/[_.\s-]l(?=$|_end$)/i, 'l');
  take(/[_.\s-]r(?=$|_end$)/i, 'r');
  return { side, part: n.toLowerCase().replace(/[_.\s-]+/g, '') };
}

/** Each dancer joint's candidates by part name, best first (`*_end` = the bone's end). */
const PARTS: Record<string, { side: boolean; parts: RegExp[] }> = {
  pelvis: { side: false, parts: [/^(hips?|pelvis)$/, /^root$/] },
  neck: { side: false, parts: [/^neck1?$/, /^lowerneck$/, /^upperneck$/] },
  head: { side: false, parts: [/^head_?end$/, /^headtop(end)?$/, /^head$/] },
  Shoulder: { side: true, parts: [/^(up(per)?arm|humerus|shldr|arm|uparm)$/, /^(shoulder|sho)$/] },
  Elbow: { side: true, parts: [/^(fore_?arm|lowerarm|radius|loarm|elbow|elb)$/] },
  Wrist: { side: true, parts: [/^(hand|wrist|wri)$/] },
  Hand: { side: true, parts: [/^(handindex1|index1|fingers|fingerbase|handmiddle1|middle1|handend|handtip)$/, /^(hand|wrist)end$/, /^fingers?end$/] },
  Hip: { side: true, parts: [/^(up_?leg|upperleg|thigh|femur|hip|upleg)$/] },
  Knee: { side: true, parts: [/^(leg|lowerleg|shin|tibia|calf|knee|loleg)$/] },
  Ankle: { side: true, parts: [/^(foot|ankle|ank)$/] },
};

function findJoint(motion: NamedMotion, key: string, side: Side): number {
  const spec = PARTS[key];
  const split = motion.names.map(splitJointName);
  for (const re of spec.parts) {
    for (let k = 0; k < split.length; k += 1) {
      const s = split[k];
      if ((spec.side ? s.side === side : s.side === '') && re.test(s.part)) return k;
    }
  }
  return -1;
}

/**
 * The 17 dancer joints a frame from a named motion (frames * 17 * 3, the
 * motion's own units and axes). Missing ends are worked out from the limb.
 */
export function toDancerJoints(motion: NamedMotion): Float32Array {
  const n = motion.names.length;
  const at = (f: number, k: number): number[] => [motion.positions[(f * n + k) * 3], motion.positions[(f * n + k) * 3 + 1], motion.positions[(f * n + k) * 3 + 2]];
  const mid = (a: number[], b: number[], t = 0.5) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const isCoco = motion.names.length === COCO.length && motion.names.every((x, k) => x === COCO[k]);
  const out = new Float32Array(motion.frames * JOINT_COUNT * 3);
  const set = (f: number, joint: number, p: number[]) => out.set(p, (f * JOINT_COUNT + joint) * 3);
  if (isCoco) {
    const C = Object.fromEntries(COCO.map((x, k) => [x, k]));
    for (let f = 0; f < motion.frames; f += 1) {
      const P = (name: string) => at(f, C[name]);
      const shoulders = mid(P('lShoulder'), P('rShoulder'));
      const hips = mid(P('lHip'), P('rHip'));
      const ears = mid(P('lEar'), P('rEar'));
      const up = [shoulders[0] - hips[0], shoulders[1] - hips[1], shoulders[2] - hips[2]];
      set(f, J.head, mid(ears, [ears[0] + up[0], ears[1] + up[1], ears[2] + up[2]], 0.08));
      set(f, J.neck, mid(shoulders, ears, 0.18));
      set(f, J.pelvis, hips);
      for (const s of ['l', 'r'] as const) {
        const elbow = P(`${s}Elbow`);
        const wrist = P(`${s}Wrist`);
        set(f, J[`${s}Shoulder`], P(`${s}Shoulder`));
        set(f, J[`${s}Elbow`], elbow);
        set(f, J[`${s}Wrist`], wrist);
        set(f, J[`${s}Hand`], mid(elbow, wrist, 1.35));
        set(f, J[`${s}Hip`], P(`${s}Hip`));
        set(f, J[`${s}Knee`], P(`${s}Knee`));
        set(f, J[`${s}Ankle`], P(`${s}Ankle`));
      }
    }
    return out;
  }
  const idx: Record<string, number> = {};
  for (const name of DANCER_JOINTS) {
    const side = /^[lr][A-Z]/.test(name) ? (name[0] as Side) : '';
    const key = side ? name.slice(1) : name;
    idx[name] = findJoint(motion, key, side);
  }
  const head0 = motion.names.findIndex((x) => /^head$/i.test(splitJointName(x).part));
  const required = ['pelvis', 'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist', 'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle'];
  const missing = required.filter((r) => idx[r] < 0);
  if (missing.length) throw new MotionFileError(`These joints were not found: ${missing.join(', ')}.`);
  for (let f = 0; f < motion.frames; f += 1) {
    const P = (name: string) => at(f, idx[name]);
    const shoulders = mid(P('lShoulder'), P('rShoulder'));
    const pelvis = P('pelvis');
    set(f, J.pelvis, idx.pelvis >= 0 ? mid(pelvis, mid(P('lHip'), P('rHip')), 0.5) : pelvis);
    const neck = idx.neck >= 0 ? P('neck') : shoulders;
    set(f, J.neck, neck);
    let head: number[];
    if (idx.head >= 0 && head0 >= 0 && idx.head !== head0) head = mid(at(f, head0), P('head'), 0.5);
    else if (idx.head >= 0) {
      const h = P('head');
      head = [h[0] + (h[0] - neck[0]) * 0.6, h[1] + (h[1] - neck[1]) * 0.6, h[2] + (h[2] - neck[2]) * 0.6];
    } else {
      const up = [shoulders[0] - pelvis[0], shoulders[1] - pelvis[1], shoulders[2] - pelvis[2]];
      head = [shoulders[0] + up[0] * 0.45, shoulders[1] + up[1] * 0.45, shoulders[2] + up[2] * 0.45];
    }
    set(f, J.head, head);
    for (const s of ['l', 'r'] as const) {
      const elbow = P(`${s}Elbow`);
      const wrist = P(`${s}Wrist`);
      set(f, J[`${s}Shoulder`], P(`${s}Shoulder`));
      set(f, J[`${s}Elbow`], elbow);
      set(f, J[`${s}Wrist`], wrist);
      set(f, J[`${s}Hand`], idx[`${s}Hand`] >= 0 && idx[`${s}Hand`] !== idx[`${s}Wrist`] ? P(`${s}Hand`) : mid(elbow, wrist, 1.35));
      set(f, J[`${s}Hip`], P(`${s}Hip`));
      set(f, J[`${s}Knee`], P(`${s}Knee`));
      set(f, J[`${s}Ankle`], P(`${s}Ankle`));
    }
  }
  return out;
}
