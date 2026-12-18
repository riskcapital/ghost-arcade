import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { allControls, apparitionParams } from '../scene';
import { PARTICLE_LOOKS } from './particleTemplates';
import { applyDancerFields, dancerBody, dancerSpec } from '$lib/dancer/dancerField';
import { loadDancerClip } from '$lib/dancer/library';
import { skinNuclei } from '$lib/dancer/bodies';

type Field = Record<string, any>;
const fieldOf = (scene: { forge: Record<string, unknown> }) => (scene.forge.producers as Field[]).find((p) => p.kind === 'particleField')!;

describe('Dancer node', () => {
  it('compiles without an emitter and puts the dancer on the layer', () => {
    const graph = PARTICLE_LOOKS.dancer();
    const r = compileGraph(graph);
    expect(r.issues).toEqual([]);
    const field = r.bundle!.manifest.stage.field as Field;
    expect(field.dancer).toMatchObject({ dancer: 'aist-house', place: 'world', size: 1.8 });
    expect(field.target[0]).toBe(4);
    const keys = allControls(r.bundle!.manifest).map((c) => c.key);
    for (const k of ['dancer', 'dancerTempo', 'dancerBars', 'dancerSpeed', 'dancerSize', 'dancerX', 'dancerY', 'dancerFacing', 'dancerMirror']) expect(keys).toContain(k);
    // The other particle nodes still apply: flow, palette, sparks, Music motion.
    expect(field.curl[0]).toBeCloseTo(0.16);
    expect(field.music).toBeCloseTo(0.85);
    expect(field.look[0]).toBeCloseTo(0.04);
  });

  it('moves the field\'s skeleton with the loop, placed where the layer says', async () => {
    await loadDancerClip('aist-krump');
    const r = compileGraph(PARTICLE_LOOKS.dancer());
    const values = { dancer: 'aist-krump', dancerTempo: 'free', dancerX: 1.2, dancerSize: 3 };
    let last: number[] | null = null;
    let moved = 0;
    for (let f = 0; f < 60; f += 1) {
      const t = 2 + f / 60;
      const field = fieldOf(applyDancerFields(apparitionParams(r.bundle!, values), { time: t, aspect: 16 / 9, key: 'studio-test' }));
      expect(field.dancer).toBeUndefined();
      expect(field.nuclei).toHaveLength(48);
      expect(field.skin).toBe('athletic-male');
      expect(field.target2[1]).toBe(1);
      const body = dancerBody(dancerSpec({ dancer: 'aist-krump', tempo: 'free', x: 1.2, size: 3 }, 'world'), t, 16 / 9)!;
      skinNuclei(body.joints, 'athletic-male', 1).forEach((n, i) => n.forEach((x, k) => expect(Math.abs(field.nuclei[i][k] - x)).toBeLessThan(1e-3)));
      // Three metres tall, standing on the floor about x = 1.2.
      const ys = body.joints.map((j) => j[1]);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(2);
      expect(Math.min(...ys)).toBeGreaterThan(-0.2);
      expect(Math.abs(body.joints[5][0] - 1.2)).toBeLessThan(1);
      const hand = field.nuclei[1];
      if (last) moved += Math.hypot(hand[0] - last[0], hand[1] - last[1]);
      last = hand;
    }
    expect(moved).toBeGreaterThan(0.3);
  });

  it('keeps the field still (no body) while the loop loads, and never leaves the spec for the core', () => {
    const r = compileGraph(PARTICLE_LOOKS.dancer());
    const field = fieldOf(applyDancerFields(apparitionParams(r.bundle!, { dancer: 'cmu-90-30' }), { time: 1, aspect: 1, key: 'loading' }));
    expect(field.dancer).toBeUndefined();
    expect(field.target2[1]).toBe(0);
  });
});
