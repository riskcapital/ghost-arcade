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
  it(def.id + ' rolls the view independently of orbit and lighting', () => {
    expect(def.paramSchema.find(c => c.key === 'cameraRoll')).toMatchObject({ default: 0, min: -360, max: 360 });
    const base = make({}).forge;
    expect(base.camera.roll).toBe(0);
    for (const roll of [90, -90, 17.5]) {
      const stage = make({ cameraRoll: roll }).forge;
      expect(stage.camera).toEqual({ ...base.camera, roll });
      expect(stage.lights).toEqual(base.lights);
    }
  });
}
