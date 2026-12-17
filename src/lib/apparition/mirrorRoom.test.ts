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

it('takes the room defaults the system authored and only shows settings that apply', () => {
  const graph = buildGraph('room2', 'Room', [
    ['a', 'blockGrid'], ['sky', 'environment', { mirrorRoom: true, mirrorFloor: 'off', mirrorCeiling: false, mirrorLow: -2.3, mirrorHigh: 5.2, mirrorOrders: 3 }], ['out', 'output'],
  ], [['a', 'out.meshA'], ['sky', 'out.environment']]);
  const bundle = parseBundle(compileGraph(graph).files!).bundle!;
  const room = Object.fromEntries(stageControls(bundle.manifest).filter(c => c.group === 'Reflections').map(c => [c.key, c]));
  expect(room.mirrorFloor).toMatchObject({ default: 'off' });
  expect(room.mirrorCeiling).toMatchObject({ default: false });
  expect(room.mirrorLow).toMatchObject({ default: -2.3 });
  expect(room.mirrorHigh).toMatchObject({ default: 5.2, showWhen: { mirrorCeiling: true } });
  expect(room.mirrorOrders).toMatchObject({ default: 3, showWhen: { mirrorCeiling: true, mirrorFloor: ['water', 'mirror'] } });
  expect(apparitionParams(bundle, {}).forge.optics).toMatchObject({ mirrorFloor: 'off', mirrorCeiling: false, mirrorLow: -2.3 });
});
