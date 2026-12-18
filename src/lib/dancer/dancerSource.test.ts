import { describe, expect, it } from 'vitest';

describe('Dancer loop source', () => {
  it('moves the body looks\' skeleton with the loop, without the camera', async () => {
    const { loadDancerClip } = await import('./library');
    const { dancerFrame, dancerSignals, handFxNeedsCamera } = await import('./dancerSource');
    const { apparitionFxLayerParams } = await import('$lib/forge/apparitionFxLayer');
    const { skinNuclei } = await import('./bodies');
    await loadDancerClip('aist-house');
    const effect = { effectType: 'handfx', handfxMode: 'phantombody', handfxInput: 'dancer', handfxDancer: 'aist-house', handfxDancerTempo: 'free' };
    expect(handFxNeedsCamera(effect)).toBe(false);
    let moved = 0;
    let last: number[] | null = null;
    for (let f = 0; f < 90; f += 1) {
      const t = 1 + f / 60;
      const scene = apparitionFxLayerParams('dancer-test', effect, { time: t, width: 1920, height: 1080 });
      const field = (scene.forge.producers as Array<Record<string, any>>)[0];
      const frame = dancerFrame(effect, t, 16 / 9)!;
      // The body model (House dances as the athletic male) is skinned to this frame's joints.
      expect(field.skin).toBe('athletic-male');
      expect(field.target[3]).toBe(4);
      skinNuclei(frame.body, 'athletic-male', 1).forEach((n, i) => n.forEach((x, k) => expect(Math.abs(field.nuclei[i][k] - x)).toBeLessThan(2e-3)));
      // The particle skeleton is still there to choose: its nuclei sit on the joints.
      const bones = (apparitionFxLayerParams('dancer-test-skeleton', { ...effect, handfxBody: 'skeleton' }, { time: t, width: 1920, height: 1080 }).forge.producers as Array<Record<string, any>>)[0];
      expect(bones.skin).toBeUndefined();
      frame.body.forEach((j, i) => expect(Math.hypot(bones.nuclei[i][0] - j[0], bones.nuclei[i][1] - j[1], bones.nuclei[i][2] - j[2])).toBeLessThan(2e-3));
      expect(field.target2[1]).toBeGreaterThan(0);
      // No camera picture under a dancer.
      expect(scene.forge.underlay).toBeUndefined();
      const hand = field.nuclei[1] as number[];
      if (last) moved += Math.hypot(hand[0] - last[0], hand[1] - last[1]);
      last = hand;
    }
    expect(moved).toBeGreaterThan(0.3);
    const signals = dancerSignals(effect, 1, 16 / 9)!;
    expect(signals.pose).toHaveLength(33);
    expect(signals.hands).toHaveLength(2);
    for (const p of signals.pose) { expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(1); expect(p.y).toBeGreaterThan(0); expect(p.y).toBeLessThan(1); }
  });
});
