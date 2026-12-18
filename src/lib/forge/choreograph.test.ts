import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audioMotionFromDriven, layerMusicMotion, specterAudioMotion } from '../audio/audioMotion';
import { getShaderDef, NATIVE_READY_GPU_SHADER_IDS } from '../renderer/gpuShaderCatalog';
import { specterCatalog, specterClip, specterPayload } from '../specters/specters';
import { loadDancerClip } from '../dancer/library';
import { dancerBody, dancerSpec } from '../dancer/dancerField';
import { DANCER_LIBRARY } from '../dancer/catalog';
import { isApparitionShaderId } from './apparition';
import { CHOREO_IDS } from './choreographIds';
import { choreographParams } from './choreograph';
import { skinNuclei } from '../dancer/bodies';

type Field = Record<string, any>;
const drive = audioMotionFromDriven({ vxSwell: 0.8, vxPulse: 0.94, vxGlide: 0.68 });
const frame = (time: number, key = 'choreo-test') => ({ time, aspect: 16 / 9, key });

describe('Choreograph (dancer Specter)', () => {
  it('is a built-in Apparition Specter in the browser with 85% Music motion and every Look', async () => {
    const id = CHOREO_IDS[0];
    expect(isApparitionShaderId(id)).toBe(true);
    expect(NATIVE_READY_GPU_SHADER_IDS.has(id)).toBe(true);
    expect(specterCatalog().some((d) => d.id === id)).toBe(true);
    const def = getShaderDef(id)!;
    expect(def.nativeOnly).toBe(true);
    const schema = new Map(def.paramSchema.map((c) => [c.key, c]));
    expect(schema.size).toBe(def.paramSchema.length);
    // The layer controls the brief asks for: the dancer, tempo lock, size and placement, background.
    for (const k of ['dancer', 'dancerTempo', 'dancerBars', 'dancerSpeed', 'dancerSize', 'dancerX', 'dancerY', 'dancerFacing', 'dancerMirror', 'background', 'fill']) expect(schema.has(k), k).toBe(true);
    const dancers = schema.get('dancer') as { options: Array<{ value: string }> };
    expect(dancers.options.map((o) => o.value)).toEqual([...DANCER_LIBRARY.map((d) => d.id), 'imported']);
    expect(def.looks!.length).toBeGreaterThanOrEqual(3);
    for (const look of def.looks!) await loadDancerClip(String(look.params.dancer ?? 'aist-house'));
    await loadDancerClip('aist-house');
    for (const look of [null, ...(def.looks ?? [])]) {
      for (const key of Object.keys(look?.params ?? {})) expect(schema.has(key), key).toBe(true);
      const content = specterClip(specterPayload(def, look, new Set())).gpuLayerContent!;
      expect(content.shaderId).toBe(id);
      expect(layerMusicMotion(content)).toEqual({ on: true, amount: 0.85 });
      expect(specterAudioMotion({ ...content, musicMotion: { on: false, amount: 1 } })).toBeNull();
      const { forge } = choreographParams(content.params, drive, 'balanced', frame(2));
      const body = forge.producers[0] as Field;
      expect(body.kind).toBe('particleField');
      expect(body.target[0]).toBe(4);
      expect(body.target2[1]).toBe(1);
      expect(body.nuclei).toHaveLength(48);
      expect(body.skin).toBeTruthy();
      expect(body.count).toBeGreaterThan(200_000);
      expect(body.audioMotion?.swell).toBeCloseTo(0.8);
      expect(JSON.stringify(forge)).not.toContain('null');
    }
  });

  it('follows the dancer where the layer places it, without rebuilding its fields', async () => {
    await loadDancerClip('aist-lock');
    const values = { dancer: 'aist-lock', dancerTempo: 'free', dancerX: 0.5, dancerSize: 0.6 };
    const structure = (f: Field) => JSON.stringify([f.count, f.modes, f.seed, f.volumeRes, f.target[0], f.cell, f.start.shape]);
    let first: string[] | null = null;
    let moved = 0;
    let last: number[] | null = null;
    for (let i = 0; i < 60; i += 1) {
      const t = 3 + i / 60;
      const { forge } = choreographParams(values, null, 'balanced', frame(t));
      const fields = (forge.producers as Field[]).filter((p) => p.kind === 'particleField');
      expect(fields).toHaveLength(3);
      const s = fields.map(structure);
      if (first) expect(s).toEqual(first);
      first = s;
      const body = dancerBody(dancerSpec({ dancer: 'aist-lock', tempo: 'free', x: 0.5, size: 0.6 }, 'stage'), t, 16 / 9)!;
      // Every field's skeleton is this frame's dancer.
      const expected = skinNuclei(body.joints, 'athletic-male', 1);
      for (const f of fields) {
        expect(f.skin).toBe('athletic-male');
        expected.forEach((n, i) => n.forEach((x, k) => expect(Math.abs(f.nuclei[i][k] - x)).toBeLessThan(1e-3)));
      }
      const hand = fields[0].nuclei[1];
      if (last) moved += Math.hypot(hand[0] - last[0], hand[1] - last[1]);
      last = hand;
      // Right of centre: half way to the frame's right edge (stage units, 2 tall).
      expect(body.joints[5][0]).toBeGreaterThan(0.4);
    }
    expect(moved).toBeGreaterThan(0.2);
  });

  it('sheds on the beat: the gate opens one frame a beat', async () => {
    await loadDancerClip('aist-house');
    let fires = 0;
    for (let i = 0; i < 240; i += 1) {
      const { forge } = choreographParams({ shedBeats: '1' }, null, 'balanced', frame(10 + i / 60, 'shed-test'));
      fires += (forge.producers as Field[])[2].emitCenter[0];
    }
    // No song clock in the test: a steady 120 bpm, 8 beats in 4 s.
    expect(fires).toBeGreaterThanOrEqual(7);
    expect(fires).toBeLessThanOrEqual(9);
  });

  it('lets the background go, caps the live budget, and keeps an imported loop', async () => {
    await loadDancerClip('aist-house');
    const clear = choreographParams({ fill: 0 }, null, 'balanced', frame(1)).forge;
    expect(clear.optics.background.fill).toBe(0);
    
    const low = choreographParams({ count: 2e6 }, null, 'low', frame(1)).forge.producers as Field[];
    expect(low.filter((p) => p.kind === 'particleField').reduce((n, p) => n + p.count, 0)).toBeLessThanOrEqual(180_000);
    expect(low[0].modes.links).toBe(0);
  });
});

/**
 * Look development (skipped unless GA_CHOREO_FRAMES is set): the scenes the
 * app sends, frame by frame, for the core's `apparition_fx_stills`.
 *   GA_CHOREO_FRAMES=<dir> npx vitest run src/lib/forge/choreograph.test.ts
 */
const out = process.env.GA_CHOREO_FRAMES;
describe.skipIf(!out)('Choreograph look development', () => {
  it('writes frames', async () => {
    mkdirSync(out!, { recursive: true });
    const def = getShaderDef(CHOREO_IDS[0])!;
    const shots = (process.env.GA_CHOREO_SHOTS ?? '3,3.5,4').split(',').map(Number);
    const width = Number(process.env.GA_CHOREO_W ?? 1920), height = Number(process.env.GA_CHOREO_H ?? 1080);
    const looks: Array<{ id: string; params: Record<string, any> }> = [{ id: 'default', params: {} }, ...(def.looks ?? [])].filter((l) => !process.env.GA_CHOREO_LOOKS || process.env.GA_CHOREO_LOOKS.split(',').includes(l.id));
    const dancers = (process.env.GA_CHOREO_DANCERS ?? '').split(',').filter(Boolean);
    for (const look of looks) {
      for (const dancer of dancers.length ? dancers : [String(look.params.dancer ?? 'aist-house')]) {
        await loadDancerClip(dancer);
        const values = { ...look.params, dancer, dancerTempo: 'free', ...JSON.parse(process.env.GA_CHOREO_EXTRA ?? '{}') };
        const frames: unknown[] = [];
        const end = Math.max(...shots);
        const name = `choreo-${look.id}--${dancer}`;
        for (let f = 0; f <= Math.round(end * 60); f += 1) {
          const t = f / 60;
          // A steady beat to shed on (the music's hit on each beat).
          const beat = (t * 2) % 1;
          const music = audioMotionFromDriven({ vxSwell: 0.35, vxPulse: Math.pow(1 - beat, 6), vxGlide: 0.3 });
          frames.push({ t, params: choreographParams(values, music, 'high', { time: t, aspect: width / height, key: name }), shot: shots.some((s) => Math.abs(s - t) < 1e-6) });
        }
        writeFileSync(join(out!, `${name}.json`), JSON.stringify({ name, width, height, frames }));
      }
    }
  }, 300_000);
});
