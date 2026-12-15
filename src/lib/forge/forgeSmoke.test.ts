import { expect, it } from 'vitest';
import { millDef, millParams } from './moltingMill';
import { loomDef, loomParams } from './cathedralLoom';
import { floraDef, floraParams } from './obsidianFlora';
import { tectonicDef, tectonicParams } from './fractureEngine';
import { orreryDef, orreryParams } from './chronoOrrery';

for (const [def, make] of [
  [millDef, millParams], [loomDef, loomParams], [floraDef, floraParams],
  [tectonicDef, tectonicParams], [orreryDef, orreryParams],
] as const) {
  it(def.id + ' preserves haze automation and controls the smoke separately', () => {
    expect(def.paramSchema.find(c => c.key === 'smoke')?.label).toBe('Haze');
    expect(make({ smoke: 0.1 }).forge.smoke).toBeUndefined();
    const stage = make({
      smoke: 0, smokeEnabled: true, smokeSpeed: 0, smokeSwirl: -1.4,
      smokeWidth: 100, smokeLift: -0.3, smokeTint: [255, 0, 0],
    }).forge;
    expect(stage.fog.density).toBe(0);
    expect(stage.smoke).toMatchObject({
      speed: 0, swirl: -1.4, width: 1.4, lift: -0.3, tint: [1, 0, 0],
    });
    expect(make({ smoke: 0.1, smokeEnabled: true }).forge.fog).toEqual(make({ smoke: 0.1 }).forge.fog);
  });
}
