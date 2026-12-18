import { describe, expect, it } from 'vitest';

describe('Dancer loop source', () => {
  it('moves the body looks\' skeleton with the loop, without the camera', async () => {
    const { loadDancerClip } = await import('./library');
    const { dancerFrame, dancerSignals, handFxNeedsCamera } = await import('./dancerSource');
    const { apparitionFxLayerParams } = await import('$lib/forge/apparitionFxLayer');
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
      // Every skeleton nucleus sits on the dancer's joint this frame.
      frame.body.forEach((j, i) => {
        expect(Math.hypot(field.nuclei[i][0] - j[0], field.nuclei[i][1] - j[1], field.nuclei[i][2] - j[2])).toBeLessThan(2e-3);
      });
      expect(field.target2[1]).toBeGreaterThan(0);
      // No camera picture under a dancer.
      expect(scene.forge.underlay).toBeUndefined();
      const hand = field.nuclei[16] as number[];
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
