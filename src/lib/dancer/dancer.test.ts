import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseBvh, splitJointName, toDancerJoints, MotionFileError } from './bvh';
import { buildClip, findLoop, makeLoop, normalise, resample, seamError, type RawJoints } from './loop';
import {
  J, JOINT_COUNT, beatLockRate, bodyJointsOf, decodeClip, encodeClip, lockedBars, loopTime, placePose, samplePose,
  type DancerClip,
} from './motion';
import { DANCER_LIBRARY } from './catalog';

/** A small BVH: hips, a spine to the head, two arms and two legs, waving and stepping. */
function testBvh(frames = 240, fps = 60, units = 100): string {
  const o = (x: number, y: number, z: number) => `OFFSET ${x * units} ${y * units} ${z * units}`;
  const arm = (side: 'Left' | 'Right', s: number) => `
    JOINT ${side}Shoulder { ${o(s * 0.05, 0.2, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT ${side}Arm { ${o(s * 0.13, 0, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT ${side}ForeArm { ${o(s * 0.28, 0, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
          JOINT ${side}Hand { ${o(s * 0.25, 0, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
            End Site { ${o(s * 0.1, 0, 0)} } } } } }`;
  const leg = (side: 'Left' | 'Right', s: number) => `
  JOINT ${side}UpLeg { ${o(s * 0.1, -0.05, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT ${side}Leg { ${o(0, -0.43, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT ${side}Foot { ${o(0, -0.42, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { ${o(0, -0.05, 0.12)} } } } }`;
  const hierarchy = `HIERARCHY
ROOT Hips { ${o(0, 0, 0)} CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine { ${o(0, 0.1, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Spine1 { ${o(0, 0.25, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT Neck { ${o(0, 0.22, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT Head { ${o(0, 0.1, 0)} CHANNELS 3 Zrotation Xrotation Yrotation
          End Site { ${o(0, 0.18, 0)} } } }
      ${arm('Left', 1)} ${arm('Right', -1)} } }
  ${leg('Left', 1)} ${leg('Right', -1)}
}
MOTION
Frames: ${frames}
Frame Time: ${1 / fps}
`;
  // 22 joints with channels: root 6 + 21 * 3.
  const rows: string[] = [];
  for (let f = 0; f < frames; f += 1) {
    const t = f / fps;
    const w = Math.sin(t * Math.PI * 2); // one wave a second
    const v: number[] = [0.3 * Math.sin(t * Math.PI) * units, (0.95 + 0.03 * Math.abs(w)) * units, 0, 0, 0, 0];
    v.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); // spine, spine1, neck, head
    for (const s of [1, -1]) v.push(0, 0, 0, s * (40 + 40 * w), 0, 0, s * 30 * w, 0, 0, 0, 0, 0); // shoulder, arm, forearm, hand
    for (const s of [1, -1]) v.push(0, 25 * w * s, 0, 0, Math.max(0, -30 * w * s), 0, 0, 0, 0); // upleg, leg, foot
    rows.push(v.map((x) => x.toFixed(4)).join(' '));
  }
  return hierarchy + rows.join('\n') + '\n';
}

const at = (j: Float32Array, f: number, joint: number) => [j[(f * JOINT_COUNT + joint) * 3], j[(f * JOINT_COUNT + joint) * 3 + 1], j[(f * JOINT_COUNT + joint) * 3 + 2]];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('BVH import', () => {
  it('reads the hierarchy and works out world positions', () => {
    const motion = parseBvh(testBvh(10, 60, 1));
    expect(motion.frames).toBe(10);
    expect(motion.fps).toBeCloseTo(60, 3);
    expect(motion.names).toContain('LeftForeArm');
    expect(motion.names).toContain('Head_end');
    const joints = toDancerJoints(motion);
    // Frame 0: arms raised 40 degrees about z from the T pose.
    const shoulder = at(joints, 0, J.lShoulder);
    const elbow = at(joints, 0, J.lElbow);
    expect(dist(shoulder, elbow)).toBeCloseTo(0.28, 4);
    expect(elbow[1] - shoulder[1]).toBeCloseTo(0.28 * Math.sin((40 * Math.PI) / 180), 3);
    // The legs hang below the hips, the head above the neck.
    expect(at(joints, 0, J.lAnkle)[1]).toBeLessThan(at(joints, 0, J.lKnee)[1]);
    expect(at(joints, 0, J.head)[1]).toBeGreaterThan(at(joints, 0, J.neck)[1]);
  });

  it('names sides and parts across rigs', () => {
    expect(splitJointName('mixamorig:LeftForeArm')).toEqual({ side: 'l', part: 'forearm' });
    expect(splitJointName('lShldr')).toEqual({ side: 'l', part: 'shldr' });
    expect(splitJointName('RightUpLeg')).toEqual({ side: 'r', part: 'upleg' });
    expect(splitJointName('rhumerus')).toEqual({ side: 'r', part: 'humerus' });
    expect(splitJointName('thigh_L')).toEqual({ side: 'l', part: 'thigh' });
    expect(splitJointName('lowerneck')).toEqual({ side: '', part: 'lowerneck' });
  });

  it('explains files it cannot use', () => {
    expect(() => parseBvh('hello')).toThrow(MotionFileError);
    const noArms = testBvh(4).replace(/LeftForeArm/g, 'LeftThing').replace(/RightForeArm/g, 'RightThing');
    expect(() => toDancerJoints(parseBvh(noArms))).toThrow(/lElbow/);
  });

  it('scales any unit to the same stature, upright and on the floor', () => {
    const a = normalise(resample({ fps: 60, frames: 240, joints: toDancerJoints(parseBvh(testBvh(240, 60, 100))) }, 30));
    const b = normalise(resample({ fps: 60, frames: 240, joints: toDancerJoints(parseBvh(testBvh(240, 60, 1))) }, 30));
    for (const j of [J.head, J.lHand, J.rAnkle]) expect(dist(at(a.joints, 7, j), at(b.joints, 7, j))).toBeLessThan(1e-3);
    let floor = Infinity;
    for (let f = 0; f < a.frames; f += 1) floor = Math.min(floor, at(a.joints, f, J.lAnkle)[1], at(a.joints, f, J.rAnkle)[1]);
    expect(floor).toBeCloseTo(0.08, 3);
    expect(at(a.joints, 0, J.head)[1]).toBeGreaterThan(1.3);
  });
});

/** Synthetic joints: a dancer swinging (period `period` s) while turning and walking forward. */
function swinging(seconds: number, fps: number, period: number, turn = 0, walk = 0): RawJoints {
  const frames = Math.round(seconds * fps);
  const joints = new Float32Array(frames * JOINT_COUNT * 3);
  const rest: Record<number, number[]> = {
    [J.head]: [0, 1.6, 0], [J.neck]: [0, 1.42, 0], [J.lShoulder]: [0.18, 1.4, 0], [J.rShoulder]: [-0.18, 1.4, 0],
    [J.lElbow]: [0.3, 1.15, 0], [J.rElbow]: [-0.3, 1.15, 0], [J.lWrist]: [0.35, 0.92, 0], [J.rWrist]: [-0.35, 0.92, 0],
    [J.lHand]: [0.37, 0.84, 0], [J.rHand]: [-0.37, 0.84, 0], [J.pelvis]: [0, 0.95, 0], [J.lHip]: [0.1, 0.92, 0], [J.rHip]: [-0.1, 0.92, 0],
    [J.lKnee]: [0.11, 0.5, 0.02], [J.rKnee]: [-0.11, 0.5, 0.02], [J.lAnkle]: [0.11, 0.08, 0], [J.rAnkle]: [-0.11, 0.08, 0],
  };
  for (let f = 0; f < frames; f += 1) {
    const t = f / fps;
    const ph = (t / period) * Math.PI * 2;
    const yaw = turn * t;
    for (let j = 0; j < JOINT_COUNT; j += 1) {
      const p = [...rest[j]];
      if (j === J.lWrist || j === J.lHand || j === J.lElbow) { p[1] += 0.3 * Math.sin(ph) * (j === J.lElbow ? 0.5 : 1); p[2] += 0.2 * Math.cos(ph); }
      if (j === J.rWrist || j === J.rHand || j === J.rElbow) { p[1] += 0.3 * Math.sin(ph + 1) * (j === J.rElbow ? 0.5 : 1); }
      p[1] += 0.04 * Math.abs(Math.sin(ph));
      const x = p[0] * Math.cos(yaw) + p[2] * Math.sin(yaw);
      const z = -p[0] * Math.sin(yaw) + p[2] * Math.cos(yaw) + walk * t;
      joints.set([x, p[1], z], (f * JOINT_COUNT + j) * 3);
    }
  }
  return { fps, frames, joints };
}

describe('Seamless loops', () => {
  it('finds a window whose ends match: a whole number of the movement\'s repeats', () => {
    const r = swinging(12, 30, 0.75);
    const choice = findLoop(r, { minSeconds: 3, maxSeconds: 6 });
    const repeats = choice.length / (0.75 * 30);
    expect(Math.abs(repeats - Math.round(repeats))).toBeLessThan(0.06);
    expect(choice.cost).toBeLessThan(0.05);
  });

  it('crossfades the ends so the last frame runs into the first', () => {
    // A window that does not match on its own: 3.3 s of a 0.75 s swing.
    const r = normalise(swinging(10, 30, 0.75));
    const loop = makeLoop(r, 15, 99, 15);
    const { seam, step } = seamError(loop);
    expect(seam).toBeLessThan(step * 1.6);
    // Without the crossfade the wrap jumps much more than a frame step.
    const raw = { fps: 30, frames: 99, joints: r.joints.slice(15 * JOINT_COUNT * 3, (15 + 99) * JOINT_COUNT * 3) };
    expect(seamError(raw).seam).toBeGreaterThan(step * 4);
  });

  it('spreads a turn and a walk over the loop instead of a jump back', () => {
    const r = normalise(swinging(12, 30, 0.75, 0.4, 0.3));
    const loop = makeLoop(r, 20, 90, 15);
    const { seam, step } = seamError(loop);
    expect(seam).toBeLessThan(step * 1.6);
  });

  it('builds a clip that round-trips through its compact form', () => {
    const raw = toDancerJoints(parseBvh(testBvh(480, 60, 100)));
    const clip = buildClip({ fps: 60, frames: 480, joints: raw }, { name: 'Test', minSeconds: 2, maxSeconds: 5 });
    expect(clip.fps).toBe(30);
    // One wave a second: the loop is whole seconds, the tempo found from it.
    expect(Math.abs(clip.frames / 30 - Math.round(clip.frames / 30))).toBeLessThan(0.05);
    const encoded = encodeClip(clip);
    expect(encoded.data.length).toBeLessThan(clip.frames * JOINT_COUNT * 3 * 2 * 1.4);
    const back = decodeClip(JSON.parse(JSON.stringify(encoded)))!;
    expect(back.frames).toBe(clip.frames);
    let worst = 0;
    for (let i = 0; i < clip.joints.length; i += 1) worst = Math.max(worst, Math.abs(back.joints[i] - clip.joints[i]));
    expect(worst).toBeLessThanOrEqual(0.0006);
  });
});

function clipOf(seconds: number, bpm = 120): DancerClip {
  const r = swinging(seconds, 30, 0.5);
  return { name: 't', fps: 30, frames: r.frames, joints: r.joints, bpm, beats: Math.round((seconds * bpm) / 60) };
}

describe('Beat lock', () => {
  it('stretches the loop to whole bars at the song tempo', () => {
    const clip = clipOf(4); // 8 beats at 120
    expect(lockedBars(clip, 120)).toBe(2);
    expect(beatLockRate(clip, 120)).toBeCloseTo(1, 6);
    // At 100 BPM two bars take 4.8 s: the loop plays slower.
    expect(lockedBars(clip, 100)).toBe(2);
    expect(beatLockRate(clip, 100)).toBeCloseTo(4 / 4.8, 6);
    // A fast song: the nearest count of bars wins (4 bars at 200 BPM = 4.8 s).
    expect(lockedBars(clip, 200)).toBe(4);
    expect(lockedBars(clip, 120, 8)).toBe(8);
  });

  it('starts the loop on a bar line and follows the song\'s beat', () => {
    const clip = clipOf(4);
    expect(loopTime(clip, 99, 1, { bpm: 100, beat: 16, bars: 0 })).toBeCloseTo(0, 6);
    // Half way through the 8 beats of 2 bars is half way through the loop.
    expect(loopTime(clip, 0, 1, { bpm: 100, beat: 20, bars: 0 })).toBeCloseTo(2, 6);
    expect(loopTime(clip, 0, 1, { bpm: 100, beat: -4, bars: 0 })).toBeCloseTo(2, 6);
    // Free: the show clock at its own speed.
    expect(loopTime(clip, 5, 1, null)).toBeCloseTo(1, 6);
    expect(loopTime(clip, 5, 0.5, null)).toBeCloseTo(2.5, 6);
  });
});

describe('Placement', () => {
  it('stands the dancer in the frame, turned and mirrored as set', () => {
    const clip = clipOf(2);
    const pose = samplePose(clip, 0);
    const p = placePose(pose, { aspect: 16 / 9, x: 0, y: 0, size: 0.85, facing: 0, mirror: false });
    // Head near the top of the stage, ankles near the bottom (stage spans y 0.6..2.6).
    expect(p[J.head][1]).toBeGreaterThan(2.1);
    expect(p[J.lAnkle][1]).toBeLessThan(1.0);
    // Facing the audience: the dancer's left on the picture's right (+x).
    expect(p[J.lShoulder][0]).toBeGreaterThan(p[J.rShoulder][0]);
    const m = placePose(pose, { aspect: 16 / 9, x: 0, y: 0, size: 0.85, facing: 0, mirror: true });
    expect(m[J.lShoulder][0]).toBeGreaterThan(0);
    expect(m[J.lShoulder][0]).toBeCloseTo(-p[J.rShoulder][0], 5);
    const turned = placePose(pose, { aspect: 16 / 9, x: 0, y: 0, size: 0.85, facing: 90, mirror: false });
    expect(Math.abs(turned[J.lShoulder][0] - turned[J.rShoulder][0])).toBeLessThan(0.05);
    const right = placePose(pose, { aspect: 16 / 9, x: 0.5, y: 0, size: 0.85, facing: 0, mirror: false });
    expect(right[J.pelvis][0] - p[J.pelvis][0]).toBeCloseTo(0.5 * (16 / 9), 4);
    expect(bodyJointsOf(p)).toHaveLength(18);
  });
});

describe('Bundled library', () => {
  const dir = join(__dirname, 'library');
  it('has every catalogued loop, small, seamless and decodable', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files.sort()).toEqual(DANCER_LIBRARY.map((d) => `${d.id}.json`).sort());
    let total = 0;
    for (const d of DANCER_LIBRARY) {
      const text = readFileSync(join(dir, `${d.id}.json`), 'utf8');
      total += text.length;
      const clip = decodeClip(JSON.parse(text))!;
      expect(clip, d.id).not.toBeNull();
      const { seam, step } = seamError(clip);
      expect(seam, d.id).toBeLessThan(Math.max(0.15, step * 1.6));
    }
    expect(total).toBeLessThan(400 * 1024);
  });
});

describe('Import motion (BVH)', () => {
  it('turns a user\'s file into a loop of whole movement repeats', async () => {
    const { motionFromBvhText } = await import('./importMotion');
    const motion = motionFromBvhText(testBvh(600, 60, 100), 'My move');
    expect(motion.name).toBe('My move');
    // One wave a second: a whole number of seconds.
    expect(Math.abs(motion.seconds - Math.round(motion.seconds))).toBeLessThan(0.05);
    expect(decodeClip(motion)!.frames).toBe(Math.round(motion.seconds * 30));
  });
});
