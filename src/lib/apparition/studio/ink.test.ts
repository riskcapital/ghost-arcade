import { describe, expect, it } from 'vitest';
import { audioMotionFromDriven } from '../../audio/audioMotion';
import { inkDefs, inkParams } from '../../forge/ink';
import { INK_IDS } from '../../forge/inkIds';
import { compileGraph } from '../compiler';
import { bundleProducer } from '../registry';
import { apparitionParams } from '../scene';
import { parseBundle } from '../schema';
import { autoControls } from './autoControls';
import type { ApparitionGraph } from './graph';
import { randomize } from './random';
import { inkGraph } from './templates';

function reload(graph: ApparitionGraph) {
  const r = compileGraph(graph);
  expect(r.issues).toEqual([]);
  const saved = parseBundle(r.files!);
  expect(saved.issues).toEqual([]);
  return saved.bundle!;
}
const motion = audioMotionFromDriven({ vxSwell: 0.8, vxPulse: 0.92, vxGlide: 0.56 });
describe('Ink Worlds', () => {
  it.each(INK_IDS)('%s keeps the native look and Music motion after a Studio save', (id) => {
    const def = inkDefs.find((d) => d.id === id)!;
    for (const look of [null, ...def.looks!]) {
      const params = { ...def.defaultParams, ...look?.params };
      const bundle = reload(autoControls(inkGraph(id, params)));
      expect(bundleProducer(bundle).kind).toBe('inkPlate');
      expect(apparitionParams(bundle, {}, null, motion)).toEqual(inkParams(id, params, motion));
      const zoom = bundle.manifest.controls.find((c) => c.label === 'Zoom')!;
      expect(apparitionParams(bundle, { [zoom.key]: 1.71 }).forge.inkPlate).toMatchObject({ zoom: 1.71 });
      const ink = bundle.manifest.controls.find((c) => c.label === 'Spot color')!;
      expect(apparitionParams(bundle, { [ink.key]: [1, 2, 3] }).forge.inkPlate).toMatchObject({ accent: [1, 2, 3] });
    }
  });
  it('retires disconnected traffic and music and keeps the other branches', () => {
    const g = inkGraph('forge-last-market', { zoom: 1.6 });
    g.wires = g.wires.filter((w) => !['inkTraffic', 'inkMusic'].includes(w.to.port));
    const bundle = reload(autoControls(g));
    expect(bundle.manifest.stage.inkPlate?.music).toBeUndefined();
    expect(apparitionParams(bundle, {}, null, motion).forge.inkPlate).toMatchObject({
      zoom: 1.6,
      cars: 0,
      robots: 0,
      energy: 0,
      hit: 0,
      tint: 0,
    });
  });
  it('mixes landmark kinds from the Alien Shrines checkboxes, and opens old single-kind graphs the same', () => {
    const g = inkGraph('forge-vesper-divide', { shrineAbbey: false, shrineSpires: true, shrineEye: false, shrineRings: true });
    const plate = apparitionParams(reload(g)).forge.inkPlate as { shrines: number };
    expect(plate.shrines).toBe(0b1010);
    // A graph saved with the old single number (2 = Spires) still draws Spires only.
    const old = inkGraph('forge-vesper-divide');
    const arch = old.nodes.find((n) => n.type === 'inkArchitecture')!;
    for (const k of ['shrineAbbey', 'shrineSpires', 'shrineEye', 'shrineRings']) delete arch.values[k];
    arch.values.shrine = 2;
    expect((apparitionParams(reload(old)).forge.inkPlate as { shrines: number }).shrines).toBe(0b10);
  });
  it('explains the full frame constraint when connecting a second output', () => {
    const g = inkGraph('forge-null-summit');
    g.nodes.push({ id: 'lamp', type: 'spotlight', x: 0, y: 0, values: {} });
    g.wires.push({ from: { node: 'lamp', port: 'out' }, to: { node: 'out', port: 'lights' } });
    expect(compileGraph(g).issues[0].message).toMatch(/separate layer/);
  });
  it('builds repeatable random worlds with editable branches', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const draw = () => randomize(null, { mode: 'surprise', set: 'ink', intensity: 'wild', seed }).graph!;
      const g = draw();
      expect(g).toEqual(draw());
      const bundle = reload(autoControls(g));
      expect(bundle.manifest.controls.length).toBeGreaterThanOrEqual(8);
      expect(INK_IDS).toContain(bundle.manifest.stage.inkPlate?.sceneId);
    }
  });
});
