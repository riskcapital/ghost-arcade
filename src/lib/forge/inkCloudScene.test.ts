import { describe, expect, it } from 'vitest';
import { inkCloudParamSchema } from '$lib/renderer/shaders/webgpuInkCloudShader';
import { getShaderDef, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_SPECTERS, withAudioMotion } from '$lib/audio/audioMotion';
import { INK_CLOUD_LOOKS, INK_PUFF_CAP, inkCloudControls, inkCloudDefaults, inkCloudSceneParams, randomInkCloud } from './inkCloudScene';
import { fieldCameraPosition } from './particleFieldScene';

/** An Ink Cloud layer as the old instrument saved it (a value for every key it had). */
export const OLD_INK_LAYER = {
  emitterCount: 3, spread: 0.6, spawnY: -0.7, spawnJitter: 0.08,
  emitterColor1: [255, 0, 0], emitterColor2: [0, 255, 0], emitterColor3: [0, 0, 255], emitterColor4: [10, 20, 30],
  emitterColor5: [40, 50, 60], emitterColor6: [70, 80, 90], emitterColor7: [100, 110, 120], emitterColor8: [130, 140, 150],
  particleCount: 120000, avgLifetime: 4, lifetimeVar: 0.5, sizeStart: 0.01, sizeEnd: 0.08,
  colorFadeAmount: 0.6, fadeColor: [255, 255, 255],
  buoyancy: 0.3, damping: 1.2, windX: 0.1, windY: -0.2, windZ: 0.3,
  curl1Strength: 0.6, curl1Scale: 2, curl1TimeFlow: 0.3, curl2Strength: 0.3, curl2Scale: 8, curl2TimeFlow: 0.6,
  vortexEnabled: true, vortexStrength: 1.2, vortexRadius: 0.9, vortexAxisX: 0, vortexAxisY: 0, vortexAxisZ: 2,
  audioReactive: true, audioBurstStrength: 0.5, shimmerStrength: 0.1,
  brightness: 1.8, alphaScale: 0.7, density: 4,
  bgColor: [30, 10, 5], bgOpacity: 0.5,
  rotateX: 20, rotateY: 30, rotateZ: 5, autoRotateX: 2, autoRotateY: 12, autoRotateZ: 0, fovDeg: 60, cameraZ: 3.5,
};

const scene = (values: Record<string, unknown>) => inkCloudSceneParams(values).forge as any;
const ink = (values: Record<string, unknown>) => scene(values).producers.find((p: any) => p.kind === 'particleField');

describe('Ink Cloud on Apparition', () => {
  it('keeps every setting the old instrument had, with its kind, range and default', () => {
    for (const old of inkCloudParamSchema) {
      const now = inkCloudControls.find((c) => c.key === old.key)!;
      expect(now, old.key).toBeDefined();
      expect(now!.kind, old.key).toBe(old.kind);
      expect((now as any).default, old.key).toEqual((old as any).default);
      if (old.kind === 'slider' && now!.kind === 'slider') expect([now.min, now.max, now.step], old.key).toEqual([old.min, old.max, old.step]);
    }
    expect(new Set(inkCloudControls.map((c) => c.key)).size).toBe(inkCloudControls.length);
    expect(Object.keys(OLD_INK_LAYER).sort()).toEqual([...new Set(inkCloudParamSchema.map((c) => c.key))].sort());
  });

  it('opens an old layer as the same ink, flow and camera', () => {
    const s = scene(OLD_INK_LAYER);
    const p = ink(OLD_INK_LAYER);
    const drag = 1.2;
    // Each old key reaches the producer field it drives.
    const table: Array<[string, (p: any) => unknown, unknown]> = [
      ['emitterCount', (p) => p.ink4[0], 3],
      ['emitterCount', (p) => p.dye.emitters, 3],
      ['emitterCount', (p) => p.start.n, 3],
      ['spread', (p) => p.emit[3], 0.6],
      ['spawnY', (p) => p.emitCenter[1], -0.7],
      ['spawnJitter', (p) => p.ink4[1], 0.08],
      ['particleCount', (p) => p.count, Math.min(120000, INK_PUFF_CAP)],
      ['avgLifetime', (p) => (p.emit[1] + p.emit[2]) / 2, 4],
      ['lifetimeVar', (p) => p.emit[2] / p.emit[1], 3],
      ['sizeStart', (p) => p.puff[0], 0.01],
      ['sizeEnd', (p) => p.ink3[0] * p.puff[0], 0.08],
      ['colorFadeAmount', (p) => p.ink[3], 0.6],
      ['fadeColor', (p) => p.ink[0], 1],
      ['buoyancy', (p) => -p.phys[0], 0.3],
      ['damping', (p) => p.drift[3], drag],
      ['windX', (p) => p.ink2[0], 0.1],
      ['windY', (p) => p.ink2[1], -0.2],
      ['windZ', (p) => p.ink2[2], 0.3],
      ['curl1Strength', (p) => p.curl[0], 0.6 / drag],
      ['curl1Scale', (p) => p.curl[1], 2],
      ['curl1TimeFlow', (p) => p.curl[2], 0.3],
      ['curl2Strength', (p) => p.curl[3], 0.3 / 0.6],
      ['curl2Scale', (p) => p.ink4[3], 8 / 2],
      ['vortexStrength', (p) => p.swirl[3], 1.2 / drag],
      ['vortexRadius', (p) => p.ink3[2], 0.9],
      ['vortexAxisZ', (p) => p.swirl[2], 1],
      ['audioBurstStrength', (p) => p.ink4[2], 0.5],
      ['shimmerStrength', (p) => p.ink2[3], 0.8],
      ['brightness', (p) => p.look[2], 1.8],
      ['alphaScale', (p) => p.puff[2], Math.min(1.5, 0.7 * Math.sqrt(120000 / Math.min(120000, INK_PUFF_CAP)))],
      ['density', (p) => p.ink3[3], 4],
    ];
    for (const [key, field, value] of table) {
      if (typeof value === 'number') expect(field(p), key).toBeCloseTo(value, 6);
      else expect(field(p), key).toBe(value);
    }
    expect(p.emit[0]).toBe(5);
    expect(p.dye.colors.slice(0, 3)).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    expect(p.dye.colors[7][0]).toBeCloseTo((130 / 255) ** 2, 6);
    // The old camera: yaw, pitch and roll round the centre, its FOV and orbit.
    fieldCameraPosition(20, 30, 3.5).forEach((v, i) => expect(s.camera.position[i]).toBeCloseTo(v, 6));
    expect(s.camera.fovY).toBe(60);
    expect(s.camera.roll).toBe(-5);
    expect(s.camera.motion.orbit).toBeCloseTo(12 * Math.PI / 180);
    expect(s.optics.background).toMatchObject({ fill: 0.5, color: [30 / 255, 10 / 255, 5 / 255] });
    // Vortex off: no swirl; music off: no burst, no shimmer, deaf.
    expect(ink({ ...OLD_INK_LAYER, vortexEnabled: false }).swirl[3]).toBe(0);
    const deaf = ink({ ...OLD_INK_LAYER, audioReactive: false });
    expect([deaf.musicGain, deaf.ink4[2], deaf.ink2[3]]).toEqual([0, 0, 0]);
    // Past the puff cap the same puffs carry the body, each more opaque.
    expect(ink({ particleCount: 600000 }).count).toBe(INK_PUFF_CAP);
    expect(ink({ particleCount: 600000 }).puff[2]).toBeGreaterThan(ink({ particleCount: INK_PUFF_CAP }).puff[2]);
  });

  it('opens a layer with no settings at the old defaults, upgraded', () => {
    const p = ink({});
    expect(p.count).toBe(INK_PUFF_CAP);
    expect(p.ink4[0]).toBe(4);
    expect(p.emitCenter[1]).toBe(-0.4);
    expect(p.modes).toEqual({ grains: false, puffs: 1 });
    expect(scene({}).camera.position[2]).toBeCloseTo(2.4, 6);
  });

  it('is a Specter on Apparition 3D with looks, Random and smooth music', () => {
    const def = getShaderDef('ink-cloud')!;
    expect(def.paramSchema).toBe(inkCloudControls);
    expect(def.looks!.length).toBeGreaterThanOrEqual(5);
    expect(layerTypeForShader('ink-cloud')).toBe('apparition');
    expect(AUDIO_MOTION_SPECTERS.has('ink-cloud')).toBe(true);
    const keys = new Set(inkCloudControls.map((c) => c.key));
    for (const look of INK_CLOUD_LOOKS) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
    let seed = 3;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20; i++) {
      const r = def.random!.call(null) as Record<string, unknown>;
      for (const k of Object.keys(r)) expect(keys.has(k), k).toBe(true);
      expect(ink({ ...inkCloudDefaults, ...randomInkCloud(rand) }).count).toBeGreaterThanOrEqual(10000);
    }
    const heard = withAudioMotion(inkCloudSceneParams(inkCloudDefaults), { flow: 1, rate: 1.1, swell: 0.4, pulse: 0.9, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
    expect((heard.forge.producers as any[]).find((p) => p.kind === 'particleField').audioMotion.pulse).toBe(0.9);
  });
});
