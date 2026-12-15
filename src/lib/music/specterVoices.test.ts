import { describe, expect, it } from 'vitest';
import { parseISF } from '../isf/parser';
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import {
  SPECTER_VOICES,
  isSpecterVoiceFile,
  isSpecterVoiceLayer,
  specterLayerParams,
  specterVoiceCode,
  specterVoiceFile,
  specterVoiceLayer,
  specterVoiceSliders,
} from './specterVoices';
import { normalizeStudioVoice } from './studioPlugin';
import { SPECTER_VOICE_SHADERS, VISUAL_SCENES, VOICE_PACKS, voiceShaderByFile } from './visualScenes';
import { normalizeStackItem } from './clipStack';

describe('Specter voices', () => {
  it('every Specter voice is a real Specter with a few playable sliders', () => {
    for (const s of SPECTER_VOICES) {
      const def = getShaderDef(s.id);
      expect(def, s.id).toBeTruthy();
      const sliders = specterVoiceSliders(def!);
      expect(sliders.length, s.id).toBeGreaterThanOrEqual(4);
      expect(sliders.length, s.id).toBeLessThanOrEqual(7);
      expect(sliders.some((c) => /camera|lamp|light/i.test(`${c.group} ${c.label}`)), s.id).toBe(false);
      // The palette's color goes on a real color control.
      expect(def!.paramSchema.some((c) => c.kind === 'color' && c.key === s.colorKey), s.id).toBe(true);
    }
  });

  it('its controls read as an ISF header the rack and drift understand', () => {
    const code = specterVoiceCode(specterVoiceFile('forge-mill'))!;
    const inputs = parseISF(code)!.metadata.INPUTS as Array<{ NAME: string; TYPE: string }>;
    expect(inputs[0]).toMatchObject({ NAME: 'look', TYPE: 'long' });
    expect(inputs.find((i) => i.NAME === 'colorMode')).toBeTruthy();
    expect(inputs.find((i) => i.NAME === 'pressure')).toMatchObject({ TYPE: 'float' });
    expect(specterVoiceCode('specter:nope')).toBeUndefined();
  });

  it('params: the look over the defaults, the voice over the look, the palette on the color', () => {
    const def = getShaderDef('forge-mill')!;
    const mercury = def.looks!.findIndex((l) => l.id === 'mercury') + 1;
    const p = specterLayerParams('forge-mill', { look: mercury, pressure: 0.9 }, [1, 0.5, 0]);
    expect(p.core).toBe('blobs');
    expect(p.pressure).toBe(0.9);
    expect(p.accent).toEqual([255, 128, 0]);
    // Look original keeps the look's own colour.
    expect(specterLayerParams('forge-mill', { colorMode: 1 }, [1, 0.5, 0]).accent).toEqual(def.defaultParams.accent);
  });

  it('draws as a hidden Specter layer that moves on the voice\'s smooth signals', () => {
    const layer = specterVoiceLayer('v1', specterVoiceFile('forge-loom'), {}, { vxSwell: 0.5, vxPulse: 0.2, vxNote0: 0.5, vxNoteE0: 0.8 });
    expect(layer.type).toBe('gpu');
    expect(layer.opacity).toBe(0);
    expect(isSpecterVoiceLayer(layer)).toBe(true);
    expect(layer.gpuLayerContent!.shaderId).toBe('forge-loom');
    expect(layer.gpuLayerContent!.audioMotion).toMatchObject({ swell: 0.5, pulse: 0.2 });
    expect(layer.gpuLayerContent!.audioMotion!.notes[0][1]).toBe(0.8);
  });

  it('saves and loads as a studio voice and a clip stack voice', () => {
    expect(isSpecterVoiceFile('specter:forge-orrery')).toBe(true);
    expect(isSpecterVoiceFile('specter:planet')).toBe(false);
    expect(normalizeStudioVoice({ file: 'specter:forge-orrery', source: 'hats' })).toMatchObject({ file: 'specter:forge-orrery', source: 'hats' });
    expect(normalizeStudioVoice({ file: 'specter:../../etc' })).toBeNull();
    const item = normalizeStackItem({ id: 'a', voice: { file: 'specter:forge-loom', follow: 'played' } });
    expect(item?.voice?.file).toBe('specter:forge-loom');
    expect(item?.name).toBe('Cathedral Loom');
  });

  it('has the first tab in the visual browser, and four scenes', () => {
    expect(VOICE_PACKS[0].id).toBe('specters');
    expect(SPECTER_VOICE_SHADERS.every((v) => v.pack === 'specters')).toBe(true);
    expect(voiceShaderByFile('specter:forge-bloom')?.name).toBe('Obsidian Flora');
    const scenes = VISUAL_SCENES.filter((s) => s.voices.some((v) => isSpecterVoiceFile(v.file)));
    expect(scenes.map((s) => s.id)).toEqual(['specter-sanctuary', 'specter-clock', 'specter-cathedral', 'specter-harp']);
    for (const s of scenes) for (const v of s.voices) expect(normalizeStudioVoice(v), `${s.id} ${v.file}`).not.toBeNull();
  });
});
