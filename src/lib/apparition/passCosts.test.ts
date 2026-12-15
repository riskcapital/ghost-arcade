import { expect, it } from 'vitest';
import { passCosts } from './passCosts';

it('ranks incremental costs per sampled frame without counting the layer twice', () => {
  expect(passCosts({ frames: 8, passes: { 'forge-down': [8, 32] } }, {
    frames: 10, passes: { 'forge-layer': [120, 10], 'forge-down': [12, 40], 'matter-glass': [6, 2], other: [300, 1] },
  })).toEqual([{ name: 'matter-glass', ms: 3 }, { name: 'forge-down', ms: 2 }]);
});

it('avoids stale costs on startup, stalled reports and renderer restarts', () => {
  const now = { frames: 12, passes: {} };
  expect(passCosts(undefined, now)).toEqual([]);
  expect(passCosts(now, now)).toEqual([]);
  expect(passCosts(now, { frames: 1, passes: {} })).toEqual([]);
});
