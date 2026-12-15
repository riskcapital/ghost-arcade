import { expect, it } from 'vitest';
import { floraDef, floraParams } from './obsidianFlora';
it('keeps the heart static under every petal rig', () => {
  expect(floraDef.looks).toHaveLength(6 + 3) // its own six, plus Celadon, Chalk and Tidal Pool (forgeSurface.ts);
  for (const look of floraDef.looks!) {
    const stage = floraParams(look.params).forge;
    expect(stage.producers[0]).toMatchObject({ kind: 'matter', floraHeart: true, morphSpeed: 0 });
    expect(stage.producers[1]).toMatchObject({ kind: 'flora', forces: [] });
    expect(stage.lights[0].shadow).toBe(true);
    expect(JSON.stringify(stage)).not.toContain('null');
  }
});
it('limits the mesh counts and forwards touch direction', () => {
  const touch = { x: -1, y: 0.4, z: 0, vx: 0, vy: 0, force: 0.8, color: null };
  const stage = floraParams(
    { petals: 99, pollen: -1, width: NaN },
    { emitters: Array(5).fill(touch), wind: null, tool: 'attract', shake: 0.4 },
  ).forge;
  expect(stage.producers[1]).toMatchObject({ petals: 55, pollen: 0, width: 1, shake: 0.4 });
  expect(stage.producers[1].forces).toHaveLength(4);
  expect(stage.producers[1].forces?.[0].position).toEqual([-1.75, 0.5, 0]);
});
