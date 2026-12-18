import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audioMotionFromDriven, layerMusicMotion, isAudioMotionSpecter } from '../audio/audioMotion';
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import { specterClip, specterPayload } from '../specters/specters';
import { specterVoiceSliders } from '../music/specterVoices';
import { INK_IDS } from './inkIds';
import { inkParams } from './ink';

describe('Illustrated Specters', () => {
  it.each(INK_IDS)('%s loads all its editions and responds to motion', (id) => {
    const def = getShaderDef(id)!;
    expect(isAudioMotionSpecter(id)).toBe(true);
    expect(def.looks!.length).toBeGreaterThanOrEqual(2);
    const performance = specterVoiceSliders(def).map((c) => c.key);
    expect(performance).toHaveLength(7);
    expect(performance).toContain('travel');
    expect(performance).not.toContain('seed');
    const keys = def.paramSchema.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const look of [null, ...def.looks!]) {
      for (const key of Object.keys(look?.params ?? {})) expect(keys).toContain(key);
      const clip = specterClip(specterPayload(def, look, new Set()));
      const content = clip.gpuLayerContent!;
      expect(layerMusicMotion(content)).toEqual({ on: true, amount: 0.85 });
      const cold = inkParams(id, content.params, null).forge.inkPlate;
      const hot = inkParams(id, content.params, audioMotionFromDriven({ vxSwell: 0.82, vxPulse: 0.91, vxGlide: 0.8 }))
        .forge.inkPlate;
      expect(cold.scene).toBe(INK_IDS.indexOf(id));
      expect(hot.energy).toBeGreaterThan(cold.energy);
      expect(hot.hit).toBeGreaterThan(cold.hit);
      expect(hot.tint).toBeGreaterThan(cold.tint);
      expect(hot.weather).toBeGreaterThanOrEqual(cold.weather);
      if (cold.weather === 0) expect(hot.weather).toBe(0);
      const dir = process.env.GA_INK_PLATES;
      if (dir) writeFileSync(join(dir, id + (look ? '-' + look.id : '') + '.json'), JSON.stringify(cold));
    }
  });
});
