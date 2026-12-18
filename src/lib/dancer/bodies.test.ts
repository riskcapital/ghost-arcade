import { describe, expect, it } from 'vitest';
import { BODY_BONES, BODY_MODELS, restJoints, skinNuclei, skinPoint, type BodyVec } from './bodies';

const near = (a: number[], b: number[], eps = 1e-3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], -Math.log10(eps)));

describe('dancer bodies (skinning from joint positions)', () => {
  it.each(BODY_MODELS)('%s at rest: every bone leaves the skin where it is', (model) => {
    const j = restJoints(model);
    const n = skinNuclei(j, model);
    expect(n).toHaveLength(48);
    const probe: BodyVec = [0.1, 1.2, 0.05];
    for (let b = 0; b < BODY_BONES.length; b += 1) near(skinPoint(n, b, probe), probe);
  });

  it('turns and moves rigidly with the whole body, and scales to a smaller dancer', () => {
    const model = 'athletic-male';
    const a = 0.7, c = Math.cos(a), s = Math.sin(a), k = 0.6;
    const move = (p: BodyVec): BodyVec => [k * (p[0] * c + p[2] * s) + 0.4, k * p[1] + 1, k * (-p[0] * s + p[2] * c) - 0.2];
    const n = skinNuclei(restJoints(model).map(move), model);
    const probe: BodyVec = [0.3, 1.1, 0.1];
    for (let b = 0; b < BODY_BONES.length; b += 1) near(skinPoint(n, b, probe), move(probe), 1e-2);
  });

  it('bends a forearm about the elbow: the wrist follows, the elbow stays', () => {
    const model = 'slim-dancer';
    const j = restJoints(model);
    const el = j[8];
    // Forearm straight up from the elbow, the hand above it.
    const posed = j.map((p) => [...p] as BodyVec);
    const fl = Math.hypot(j[1][0] - el[0], j[1][1] - el[1], j[1][2] - el[2]);
    posed[1] = [el[0], el[1] + fl, el[2]];
    posed[16] = [el[0], el[1] + fl + 0.1, el[2]];
    const n = skinNuclei(posed, model);
    near(skinPoint(n, 4, j[8]), el);
    near(skinPoint(n, 4, j[1]), posed[1], 1e-2);
    // No candy-wrap: a point beside the forearm stays beside it (its distance to the bone kept).
    const mid: BodyVec = [(el[0] + j[1][0]) / 2 + 0.03, (el[1] + j[1][1]) / 2, (el[2] + j[1][2]) / 2];
    const q = skinPoint(n, 4, mid);
    expect(Math.hypot(q[0] - el[0], q[2] - el[2])).toBeCloseTo(0.03, 1);
  });

  it('has no body without joints', () => {
    expect(skinNuclei(null, 'athletic-female').every((v) => v.every((x) => x === 0))).toBe(true);
  });
});

describe('dancer bodies on every bundled loop', () => {
  it('never wrings a limb between frames (no twist pops), and keeps every bone a proper turn', async () => {
    const { DANCER_LIBRARY } = await import('./catalog');
    const { loadDancerClip } = await import('./library');
    const { dancerBody, dancerSpec } = await import('./dancerField');
    const worst: Array<[string, number, number]> = [];
    for (const d of DANCER_LIBRARY) {
      await loadDancerClip(d.id);
      const spec = dancerSpec({ dancer: d.id, tempo: 'free' }, 'world');
      let last: number[][] | null = null;
      let max = 0, at = 0;
      for (let f = 0; f < 60 * 12; f += 1) {
        const body = dancerBody(spec, f / 60, 16 / 9)!;
        const n = skinNuclei(body.joints, d.body);
        for (let b = 0; b < BODY_BONES.length; b += 1) {
          const m = [0, 1, 2].map((r) => n[3 + b * 3 + r].slice(0, 3));
          const det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
          expect(det, `${d.id} bone ${b}`).toBeGreaterThan(0);
          if (last) {
            // Twist between frames: the bone's side axis, carried by the smallest
            // swing from last frame's direction to this one, against this frame's.
            const col = (mm: number[][], c: number) => { const v = [mm[0][c], mm[1][c], mm[2][c]]; const l = Math.hypot(...v); return v.map((x) => x / l); };
            const prev = [0, 1, 2].map((r) => last![3 + b * 3 + r].slice(0, 3));
            const y0 = col(prev, 1), y1 = col(m, 1), x0 = col(prev, 0), x1 = col(m, 0);
            const c = y0[0] * y1[0] + y0[1] * y1[1] + y0[2] * y1[2];
            const v = [y0[1] * y1[2] - y0[2] * y1[1], y0[2] * y1[0] - y0[0] * y1[2], y0[0] * y1[1] - y0[1] * y1[0]];
            const cr = (a: number[], q: number[]) => [a[1] * q[2] - a[2] * q[1], a[2] * q[0] - a[0] * q[2], a[0] * q[1] - a[1] * q[0]];
            const vx = cr(v, x0), vvx = cr(v, vx);
            const carried = x0.map((x, i) => x + vx[i] + vvx[i] / (1 + c));
            const l = Math.hypot(...carried);
            const ang = Math.acos(Math.min(1, Math.max(-1, (carried[0] * x1[0] + carried[1] * x1[1] + carried[2] * x1[2]) / l))) * 180 / Math.PI;
            if (ang > max) { max = ang; at = b; }
          }
        }
        last = n;
      }
      worst.push([d.id, at, Math.round(max)]);
    }
    if (process.env.GA_BODY_TWIST) (await import('node:fs')).writeFileSync(process.env.GA_BODY_TWIST, worst.map((w) => w.join(' ')).join('\n'));
    // The fastest AIST++ arm moves turn a forearm about 25° in a frame; the springs smooth it.
    for (const [id, , deg] of worst) expect(deg, id).toBeLessThan(30);
  }, 60_000);
});
