import { expect, it } from 'vitest';
import { millDef, millParams } from './moltingMill';

it('pairs the glass and moving skins for every look', () => {
  for (const look of millDef.looks!) {
    const { producers } = millParams(look.params).forge;
    expect(producers.map(p => p.kind)).toEqual(['matter', 'mill']);
    expect(producers[1].accent).toHaveLength(3);
    expect(JSON.stringify(producers)).not.toContain('null');
  }
});

it('bounds modulation and recovers invalid saved controls', () => {
  const skin = millParams({ pressure: 12, wire: -1, speed: NaN, accent: [255, 0, 0] }).forge.producers[1];
  expect(skin).toMatchObject({ pressure: 1, wire: 0, speed: 0.72, accent: [1, 0, 0] });
});
