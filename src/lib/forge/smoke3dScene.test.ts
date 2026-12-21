import { describe, expect, it } from 'vitest';
import { smoke3DParamSchema } from '$lib/renderer/shaders/webgpu3DSmokeShader';
import { getShaderDef, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_SPECTERS, withAudioMotion } from '$lib/audio/audioMotion';
import { SMOKE_3D_LOOKS, randomSmoke3d, smoke3dControls, smoke3dDefaults, smoke3dSceneParams } from './smoke3dScene';
import { fieldCameraPosition } from './particleFieldScene';

/** A 3D Smoke layer as the old instrument saved it (a value for every key it had). */
export const OLD_SMOKE_LAYER = {
  gridSize: '64', volumeScaleX: 2, volumeScaleZ: 1.5,
  emitterCount: 3, spread: 0.6, spawnY: -0.4, splatRadius: 0.08, splatStrength: 2, splatVelocityMag: 1.2, splatRate: 30,
  emitterColor1: [255, 0, 0], emitterColor2: [0, 255, 0], emitterColor3: [0, 0, 255], emitterColor4: [10, 20, 30],
  emitterColor5: [40, 50, 60], emitterColor6: [70, 80, 90], emitterColor7: [100, 110, 120], emitterColor8: [130, 140, 150],
  velocityDecay: 0.97, densityDecay: 0.99, windX: 0.5, windY: -0.5, windZ: 1,
  turbStrength: 1.5, turbScale: 5,
  lightDirX: 1, lightDirY: 0, lightDirZ: 0, lightStrength: 1.5, lightColor: [255, 128, 0], ambient: 0.4,
  shadowSteps: 8, shadowStepLen: 0.1, emission: 3, density: 5,
  fogColor: [30, 10, 5], fogOpacity: 0.5,
  audioReactive: true, audioBurst: 1.2,
  rotateX: 20, rotateY: 30, rotateZ: 5, autoRotateX: 2, autoRotateY: 12, autoRotateZ: 0, fovDeg: 60, cameraZ: 3.5,
};

const scene = (values: Record<string, unknown>) => smoke3dSceneParams(values).forge as any;
const smoke = (values: Record<string, unknown>) => scene(values).producers.find((p: any) => p.kind === 'smokeVolume');

describe('3D Smoke on Apparition', () => {
  it('keeps every setting the old instrument had, with its kind, range and default', () => {
    for (const old of smoke3DParamSchema) {
      const now = smoke3dControls.find((c) => c.key === old.key)!;
      expect(now, old.key).toBeDefined();
      expect(now!.kind, old.key).toBe(old.kind);
      expect((now as any).default, old.key).toEqual((old as any).default);
      if (old.kind === 'slider' && now!.kind === 'slider') expect([now.min, now.max, now.step], old.key).toEqual([old.min, old.max, old.step]);
      if (old.kind === 'select' && now!.kind === 'select') expect(now.options, old.key).toEqual(old.options);
    }
    expect(new Set(smoke3dControls.map((c) => c.key)).size).toBe(smoke3dControls.length);
    expect(Object.keys(OLD_SMOKE_LAYER).sort()).toEqual([...new Set(smoke3DParamSchema.map((c) => c.key))].sort());
  });

  it('opens an old layer as the same smoke, flow, light and camera', () => {
    const s = scene(OLD_SMOKE_LAYER);
    const p = smoke(OLD_SMOKE_LAYER);
    const key = s.lights[0];
    // Each old key reaches the producer field it drives.
    const table: Array<[string, (p: any) => unknown, unknown]> = [
      ['gridSize', (p) => p.grid, 64],
      ['volumeScaleX', (p) => p.half[0], 2],
      ['volumeScaleZ', (p) => p.half[2], 1.5],
      ['emitterCount', (p) => p.emitters.length, 3],
      ['spread', (p) => p.emitters[0].at[0], 0.6 * 0.5 + 0.5],
      ['spawnY', (p) => p.emitters[0].at[1], -0.4 * 0.5 + 0.5],
      ['splatRadius', (p) => p.radius, 0.08],
      ['splatStrength', (p) => p.emitters[0].strength, 2],
      ['splatVelocityMag', (p) => p.emitters[0].velocity[1], 1.2],
      ['splatRate', (p) => p.rate, 30],
      ['velocityDecay', (p) => p.velocityDecay, 0.97],
      ['densityDecay', (p) => p.densityDecay, 0.99],
      ['windX', (p) => p.wind[0], 0.5 * 0.08],
      ['windY', (p) => p.wind[1], -0.5 * 0.08],
      ['windZ', (p) => p.wind[2], 1 * 0.08],
      ['turbStrength', (p) => p.turbulence[0], 1.5],
      ['turbScale', (p) => p.turbulence[1], 5],
      ['ambient', (p) => p.ambient, 0.4],
      ['shadowSteps', (p) => p.shadowSteps, 8],
      ['shadowStepLen', (p) => p.shadowStep, 0.1 * 6],
      ['emission', (p) => p.emission, 3 * 0.12],
      ['density', (p) => p.density, 5 * 2],
      ['audioBurst', (p) => p.burst, 1.2],
    ];
    for (const [k, field, value] of table) {
      if (typeof value === 'number') expect(field(p), k).toBeCloseTo(value, 6);
      else expect(field(p), k).toBe(value);
    }
    expect(p.emitters.map((e: any) => e.color)).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    // The old directional light: a shadowed key spot from the same side, its colour and strength.
    expect(key.position[0]).toBeGreaterThan(0);
    expect(Math.abs(key.position[1])).toBeLessThan(1e-6);
    expect(key.color[0]).toBe(1);
    expect(key.color[1]).toBeCloseTo((128 / 255) ** 2.2, 6);
    expect(key.intensity).toBeCloseTo(1.5 * 900, 6);
    expect(key.shadow).toBe(true);
    // The old camera: yaw, pitch and roll round the centre, its FOV and orbit.
    fieldCameraPosition(20, 30, 3.5).forEach((v, i) => expect(s.camera.position[i]).toBeCloseTo(v, 6));
    expect(s.camera.fovY).toBe(60);
    expect(s.camera.roll).toBe(-5);
    expect(s.camera.motion.orbit).toBeCloseTo(12 * Math.PI / 180);
    expect(s.optics.background).toMatchObject({ fill: 0.5, color: [30 / 255, 10 / 255, 5 / 255] });
    // Music off: no bursts, deaf.
    const deaf = smoke({ ...OLD_SMOKE_LAYER, audioReactive: false });
    expect([deaf.burst, deaf.musicGain]).toEqual([0, 0]);
    // The grid snaps to the three sizes the engine has.
    expect(smoke({ gridSize: '32' }).grid).toBe(32);
    expect(smoke({ gridSize: 'odd' }).grid).toBe(48);
  });

  it('opens a layer with no settings at the old defaults, upgraded', () => {
    const p = smoke({});
    expect(p.grid).toBe(48);
    expect(p.emitters).toHaveLength(4);
    expect(p.half).toEqual([1.6, 1, 1]);
    expect(p.erosion).toBeGreaterThan(0);
    expect(scene({}).camera.position[2]).toBeCloseTo(2.7, 6);
    expect(scene({}).camera.fovY).toBe(50);
  });

  it('is a Specter on Apparition 3D with looks, Random and music', () => {
    const def = getShaderDef('smoke-3d')!;
    expect(def.paramSchema).toBe(smoke3dControls);
    expect(def.looks!.length).toBeGreaterThanOrEqual(5);
    expect(def.qualityBudgets?.low?.maxParams?.gridSize).toBe(32);
    expect(layerTypeForShader('smoke-3d')).toBe('apparition');
    expect(AUDIO_MOTION_SPECTERS.has('smoke-3d')).toBe(true);
    const keys = new Set(smoke3dControls.map((c) => c.key));
    for (const look of SMOKE_3D_LOOKS) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
    let seed = 3;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20; i++) {
      const r = def.random!.call(null) as Record<string, unknown>;
      for (const k of Object.keys(r)) expect(keys.has(k), k).toBe(true);
      expect(smoke({ ...smoke3dDefaults, ...randomSmoke3d(rand) }).emitters.length).toBeGreaterThanOrEqual(1);
    }
    const heard = withAudioMotion(smoke3dSceneParams(smoke3dDefaults), { flow: 1, rate: 1.1, swell: 0.4, pulse: 0.9, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
    expect((heard.forge.producers as any[]).find((p) => p.kind === 'smokeVolume').audioMotion.pulse).toBe(0.9);
  });
});
