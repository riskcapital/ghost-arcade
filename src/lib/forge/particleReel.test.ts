import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audioMotionFromDriven, layerMusicMotion, specterAudioMotion } from '../audio/audioMotion';
import { compileGraph } from '../apparition/compiler';
import { buildGraph } from '../apparition/studio/templates';
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import { specterClip, specterPayload } from '../specters/specters';
import { PARTICLE_FORMS, REEL_IDS } from './particleForms';
import { reelParams } from './particleReel';

const drive = audioMotionFromDriven({ vxSwell: 0.8, vxPulse: 0.94, vxGlide: 0.68 });
const dump = process.env.GA_REEL_SCENES;

describe('Live particle Specters', () => {
  it.each(REEL_IDS)('%s loads in a VJ clip with every Look', (id) => {
    const def = getShaderDef(id)!;
    expect(def.nativeOnly).toBe(true);
    const schema = new Map(def.paramSchema.map((c) => [c.key, c]));
    expect(schema.size).toBe(def.paramSchema.length);
    for (const look of [null, ...(def.looks ?? [])]) {
      for (const key of Object.keys(look?.params ?? {})) expect(schema.has(key), key).toBe(true);
      const clip = specterClip(specterPayload(def, look, new Set()));
      const content = clip.gpuLayerContent!;
      expect(content.shaderId).toBe(id);
      expect(layerMusicMotion(content)).toEqual({ on: true, amount: 0.85 });
      expect(specterAudioMotion({ ...content, musicMotion: { on: false, amount: 1 } })).toBeNull();
      const { forge } = reelParams(id, content.params, drive);
      const field = forge.producers[0];
      if (!('deformation' in field)) throw Error('missing particle field');
      expect(field.kind).toBe('particleField');
      expect(field.audioMotion?.swell).toBeCloseTo(0.8);
      expect(field.deformation[0]).toBeGreaterThan(0);
      expect(field.count).toBeGreaterThan(0);
      expect(JSON.stringify(forge)).not.toContain('null');
      if (dump && !look) {
        mkdirSync(dump, { recursive: true });
        writeFileSync(join(dump, id + '.json'), JSON.stringify(reelParams(id, content.params, null)));
      }
    }
  });
  it.each(REEL_IDS)('%s lights and bends on audio without resetting particle buffers', (id) => {
    const cold = reelParams(id, {}, null).forge;
    const hot = reelParams(id, {}, drive).forge;
    const a = cold.producers[0],
      b = hot.producers[0];
    if (!('modes' in a && 'modes' in b)) throw Error('missing field');
    for (const key of ['modes', 'count', 'start', 'morph', 'volumeRes', 'seed', 'cell', 'agents'] as const)
      expect(a[key]).toEqual(b[key]);
    expect(b.deformation[1]).toBeGreaterThan(a.deformation[1]);
    expect(hot.optics.bloom).toBeGreaterThan(cold.optics.bloom);
    expect(b.palette.d[3]).not.toEqual(a.palette.d[3]);
    expect(b.shockOrigin).toEqual([0, 1.6, 0]);
    expect(hot.lights[1].color).not.toEqual(cold.lights[1].color);
    const quiet = reelParams(id, { shock: 0, colorTravel: 0, lightDrive: 0, open: 0, surge: 0 }, drive).forge;
    expect(quiet.optics.bloom).toBeCloseTo(cold.optics.bloom);
    expect(quiet.producers[0]).toMatchObject({ audioMotion: { pulse: 0, glide: 0 }, palette: a.palette });
  });
  it('caps the adaptive live budget, supports a particle-only cut and validates stale controls', () => {
    const p = { count: 9e9, liquid: false, shape: 'missing', flow: NaN, nodes: 16000, spheres: 5000, seed: 0 };
    const field = reelParams(REEL_IDS[0], p, null, 'low').forge.producers;
    expect(field).toHaveLength(1);
    expect(field[0]).toMatchObject({ count: 90000, start: { shape: 'induction' }, seed: 1, volumeRes: 48 });
    expect(reelParams(REEL_IDS[0], { ...p, budget: 'full' }, null, 'low').forge.producers[0].count).toBe(2000000);
    expect(getShaderDef(REEL_IDS[0])!.paramSchema.length).toBeGreaterThan(100);
  });
  it('makes every form and wave available in Studio', () => {
    PARTICLE_FORMS.forEach(([shape], i) => {
      const graph = buildGraph(
        'wave-test',
        'Wave test',
        [
          ['a', 'pointSet', { shape }],
          ['b', 'pMorph', { shape: 'shell' }],
          ['wave', 'pWave', { waveMode: String(i + 1) }],
          ['g', 'pGrains'],
          ['field', 'particleField'],
          ['out', 'output'],
        ],
        [
          ['a', 'field.emitter'],
          ['b', 'field.forces'],
          ['wave', 'field.forces'],
          ['g', 'field.render'],
          ['field', 'out.field'],
        ],
      );
      const result = compileGraph(graph);
      expect(result.issues).toEqual([]);
      expect(result.bundle?.manifest.stage.field).toMatchObject({ start: { shape }, deformation: [i + 1, 0.34, 4, 1.8] });
    });
  });
});
