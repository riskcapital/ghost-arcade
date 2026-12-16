import { expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { buildGraph } from './studio/templates';
import { apparitionParams, stageControls } from './scene';
import { parseBundle } from './schema';

it('round trips the optional mirror room and keeps both surfaces independent', () => {
  const graph = buildGraph('room', 'Room', [
    ['a', 'blockGrid'], ['sky', 'environment', { mirrorRoom: true }], ['out', 'output'],
  ], [['a', 'out.meshA'], ['sky', 'out.environment']]);
  const bundle = parseBundle(compileGraph(graph).files!).bundle!;
  expect(stageControls(bundle.manifest).filter(c => c.group === 'Reflections')).toHaveLength(6);
  const optics = (p = {}) => apparitionParams(bundle, p).forge.optics;
  expect(optics()).toMatchObject({ mirrorFloor: 'water', mirrorCeiling: true, mirrorOrders: 2 });
  expect(optics({ mirrorFloor: 'mirror', mirrorCeiling: false, mirrorOrders: 40 })).toMatchObject({ mirrorFloor: 'mirror', mirrorCeiling: false, mirrorOrders: 4 });
  expect(optics({ mirrorFloor: 'off' })).toMatchObject({ mirrorFloor: 'off', mirrorCeiling: true });
  delete bundle.manifest.stage.optics!.mirrorRoom;
  expect(optics()).not.toHaveProperty('mirrorFloor');
});
