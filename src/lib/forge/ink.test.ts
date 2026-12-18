import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audioMotionFromDriven, layerMusicMotion, isAudioMotionSpecter } from '../audio/audioMotion';
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import { specterClip, specterPayload } from '../specters/specters';
import { specterVoiceSliders } from '../music/specterVoices';
import { INK_IDS } from './inkIds';
import { inkDefs, inkParams } from './ink';
import type { InkId } from './inkIds';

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

describe('landmark checkboxes', () => {
  const plate = (id: InkId, values: Record<string, unknown> | null) =>
    (inkParams(id, values, null).forge.inkPlate as unknown as { shrines: number; shrine: number });
  it('defaults to each flight its own kind, and mixes the ticked kinds', () => {
    expect(plate('forge-vesper-divide', null)).toMatchObject({ shrines: 1, shrine: 1 });
    expect(plate('forge-hanging-sea', null)).toMatchObject({ shrines: 8, shrine: 4 });
    const mixed = plate('forge-stone-choir', { shrineAbbey: true, shrineSpires: true, shrineEye: false, shrineRings: true });
    expect(mixed).toMatchObject({ shrines: 0b1011, shrine: 1 });
  });
  it('keeps one kind in a flight, none on the ridge plates, and reads an old single kind', () => {
    const none = { shrineAbbey: false, shrineSpires: false, shrineEye: false, shrineRings: false };
    expect(plate('forge-heliograph', none).shrines).toBe(4);
    expect(plate('forge-signal-pass', none).shrines).toBe(0);
    expect(plate('forge-vesper-divide', { shrine: 3 }).shrines).toBe(4);
    const toggles = inkDefs[INK_IDS.indexOf('forge-vesper-divide')].paramSchema.filter((c) => c.kind === 'toggle');
    expect(toggles.map((c) => c.label)).toEqual(['Monasteries', 'Cathedrals', 'Basalt forks', 'Ring sanctuaries']);
    expect(toggles.every((c) => c.keepOne?.length === 4)).toBe(true);
  });
});
