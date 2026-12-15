import { describe, expect, it } from 'vitest';
import { buildFluidRidersNativeComputeGraph, resolveFluidRidersParams } from './webgpuFluidRidersShader';
import { buildSmokeRidersNativeComputeGraph, resolveSmokeRidersParams } from './webgpuSmokeRidersShader';

for (const build of [buildFluidRidersNativeComputeGraph, buildSmokeRidersNativeComputeGraph]) {
  describe(build.name, () => {
    function frame(time: number, circulation = 1, controls: Record<string, number> = {}) {
      const graph = build({
        sourceId: 'rider-test', width: 640, height: 360, time,
        frameDelta: 1 / 60, frameIndex: 1, reset: true, audioBass: 0, audioTreble: 0,
        params: { emitterCount: 3, smokeSpread: 0.52, circulation, ...controls },
      })!;
      return (id: string) => {
        const buffer = graph.config.buffers.find(b => b.id.endsWith(':' + id))!;
        return new Float32Array(Uint8Array.from(atob(buffer.initial_b64!), c => c.charCodeAt(0)).buffer);
      };
    }

    it('matches rider birth coordinates to the solver and supports reverse circulation', () => {
      const data = frame(1, -1.2);
      const rider = data('rider-uniform');
      const jets = data('emitters');
      expect(rider.length).toBe(36);
      expect(rider[6]).toBe(1);
      expect(rider[33]).toBe(3);
      expect(rider[34]).toBeCloseTo(0.52);
      expect(rider[35]).toBe(jets[3]);
      expect(0.5 + rider[34] / 2).toBeCloseTo(jets[0]);
      expect(0.5 + rider[21] / 2).toBeCloseTo(jets[1]);
      expect(data('vort-uniform')[3]).toBeCloseTo(-1.2);
    });

    it('tracks focus relative to camera distance and passes through lens controls', () => {
      const data = frame(1, 1, { cameraZ: 4, focusOffset: -0.7, fStop: 1.4, lensBloom: 0.6 });
      const render = data('render-uniform');
      expect(render[121]).toBeCloseTo(3.3);
      expect(render[122]).toBeCloseTo(1.4);
      expect(render[123]).toBeCloseTo(0.6);
    });

    if (build === buildFluidRidersNativeComputeGraph) {
      it('separates solver viscosity from optical thickness', () => {
        const data = frame(1, 1, { viscosity: 0.12, paintThickness: 1.8 });
        expect(data('surface-uniform')[6]).toBeCloseTo(0.12);
        expect(data('render-uniform')[85]).toBeCloseTo(1.8);
      });
    }

    it('sweeps injection direction while conserving jet speed', () => {
      const a = frame(1)('emitters').slice(8, 11);
      const b = frame(3)('emitters').slice(8, 11);
      expect(a[0]).not.toBeCloseTo(b[0], 5);
      expect(Math.hypot(...a)).toBeCloseTo(Math.hypot(...b), 5);
    });
  });
}

it('starts on a black stage with distinct collision and plume setups', () => {
  const liquid = resolveFluidRidersParams();
  const smoke = resolveSmokeRidersParams();
  expect(liquid.backgroundColor).toEqual([0, 0, 0]);
  expect(smoke.backgroundColor).toEqual([0, 0, 0]);
  expect(liquid.emitterCount).toBe(4);
  expect(smoke.emitterCount).toBe(2);
  expect(liquid.spread).toBeGreaterThan(smoke.spread);
});
