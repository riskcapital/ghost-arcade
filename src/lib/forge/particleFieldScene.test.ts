import { describe, expect, it } from 'vitest';
import { particleFieldParamSchema } from '$lib/renderer/shaders/webgpuParticleFieldShader';
import { getShaderDef, gravityWellsDefaultParams, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_PRODUCERS, AUDIO_MOTION_SPECTERS, withAudioMotion } from '$lib/audio/audioMotion';
import {
  GRAVITY_WELLS_LOOKS, PARTICLE_FIELD_LOOKS, fieldCameraPosition, gravityWellsDefaults, particleFieldControls, particleFieldDefaults,
  particleFieldSceneParams, randomGravityWells, randomParticleField,
} from './particleFieldScene';

/** A Particle Field layer as the old instrument saved it (a value for every key it had). */
export const OLD_FIELD_LAYER = {
  mode: 'galaxy', particleCount: 120000, baseSize: 0.01, opacity: 0.8, topology: 'streaks', strokeLength: 0.08, strokeWidth: 0.006,
  galaxyArms: 6, galaxyRotateInner: 2, galaxyRotateOuter: 0.5, galaxyTilt: -0.2,
  atomicNuclei: 7, atomicShells: 4, atomicShellSpacing: 0.2, atomicOrbitSpeed: 1.5,
  swarmCohesion: 1.2, swarmSeparation: 0.3, swarmAlignment: 1.5, swarmRange: 2.5,
  latticeSize: 20, latticeSpacing: 2, latticeVibration: 0.05, windStrength: 0.4, windScale: 3,
  mediaDepthAmount: 1, mediaSampleScale: 2,
  gravityWells: 6, gravityStrength: 0.3, gravityOrbit: -0.7, gravityCoreSize: 0.2, gravityVortex: -0.5, gravityMaxVelocity: 8, gravityAudioDrive: 2, gravityChaos: 0.4,
  connectEnabled: true, partnerCount: 20, localRadius: 0.1, bridgeRadius: 0.5, colorLocal: [10, 20, 30], colorBridge: [40, 50, 60], alphaLocal: 0.5, alphaBridge: 0.25,
  fogDensity: 1.2, fogOpacity: 0.5, fogColor: [30, 10, 5], lightX: 1, lightY: 1, lightZ: 1, lightStrength: 0.9,
  materialAmbient: 0.5, materialDiffuse: 1.2, materialSpecular: 1.4, materialShininess: 100, materialReflection: 0.6,
  audioReactive: true, burstGain: 1.2, burstDecay: 4, shimmerStrength: 0.05, audioSmoothing: 0.5, damping: 2,
  colorMode: 'gradient3', colorMap: 'speed', colorMix: 0.8, colorMapScale: 2, colorMapOffset: 0.1, colorCycleSpeed: 0.3,
  colorA: [255, 0, 0], colorB: [0, 255, 0], colorC: [0, 0, 255], colorD: [255, 255, 0], randomSat: 0.5, randomVal: 1.5,
  hueShiftSpeed: 0.1, saturation: 1.4, brightness: 1.6,
  rotateX: 20, rotateY: 30, rotateZ: 5, autoRotateX: 2, autoRotateY: 12, autoRotateZ: 0, fovDeg: 60, cameraZ: 3.5,
};

const scene = (values: Record<string, unknown>, id: 'particle-field' | 'gravity-wells' = 'particle-field') => particleFieldSceneParams(values, id).forge as any;
const dust = (values: Record<string, unknown>, id: 'particle-field' | 'gravity-wells' = 'particle-field') => scene(values, id).producers.find((p: any) => p.kind === 'particleField');
const oldKeys = [...new Set(particleFieldParamSchema.map((c) => c.key))];

describe('Particle Field and Gravity Wells on Apparition', () => {
  it('keeps every setting the old instrument had, with its kind, range and default', () => {
    for (const old of particleFieldParamSchema) {
      const now = particleFieldControls.find((c) => c.key === old.key)!;
      expect(now, old.key).toBeDefined();
      expect(now!.kind, old.key).toBe(old.kind);
      expect((now as any).default, old.key).toEqual((old as any).default);
      if (old.kind === 'slider' && now!.kind === 'slider') expect([now.min, now.max], old.key).toEqual([old.min, old.max]);
      if (old.kind === 'select' && now!.kind === 'select') expect(now.options.map((o) => o.value)).toEqual(old.options.map((o) => o.value));
    }
    // Each key once on the Specter (the old schema listed the orb material twice).
    expect(new Set(particleFieldControls.map((c) => c.key)).size).toBe(particleFieldControls.length);
    expect(Object.keys(OLD_FIELD_LAYER).sort()).toEqual(oldKeys.filter((k) => k !== 'source').sort());
    // Gravity Wells keeps every old default of its own.
    for (const [k, v] of Object.entries(gravityWellsDefaultParams)) expect(gravityWellsDefaults[k], k).toEqual(v);
  });

  it('opens an old layer as the same universe, camera and light', () => {
    const s = scene(OLD_FIELD_LAYER);
    const p = dust(OLD_FIELD_LAYER);
    // Each old key reaches the producer field it drives.
    const table: Array<[string, (p: any) => unknown, unknown]> = [
      ['particleCount', (p) => p.count, 120000],
      ['baseSize', (p) => p.modes.grainSize, 0.005],
      ['opacity', (p) => p.look2[0], 0.8],
      ['topology', (p) => p.modes.meshes > 0, true],
      ['strokeLength', (p) => p.mesh2[1], 0.08 * 24],
      ['strokeWidth', (p) => p.modes.meshSize[0], 0.006],
      ['mode', (p) => p.start.shape, 'galaxy'],
      ['galaxyArms', (p) => p.start.n, 6],
      ['galaxyTilt', (p) => p.start.m, -0.2],
      ['galaxyRotateInner', (p) => p.spin[0], 2],
      ['galaxyRotateOuter', (p) => p.spin[1], 0.5],
      ['partnerCount', (p) => p.conn[1], 20],
      ['bridgeRadius', (p) => p.conn[0], 0.5],
      ['localRadius', (p) => p.linkNear[3], 0.2],
      ['damping', (p) => p.phys[3], 2],
      ['burstGain', (p) => p.shockGain, 0.6],
      ['colorMode', (p) => p.ramp.a[3], 3],
      ['colorMap', (p) => p.palette.a[3], 1],
      ['colorMapScale', (p) => p.palette.b[3], 2],
      ['colorMapOffset', (p) => p.palette.d[3], 0.1],
      ['colorCycleSpeed', (p) => p.ramp.b[3], 0.3],
      ['randomSat', (p) => p.ramp.c[3], 0.5],
      ['randomVal', (p) => p.ramp.d[3], 1.5],
      ['saturation', (p) => p.ramp.adjust[0], 1.4],
      ['brightness', (p) => p.ramp.adjust[1], 1.6],
      ['hueShiftSpeed', (p) => p.ramp.adjust[2], 0.1],
      ['colorMix', (p) => p.ramp.adjust[3], 0.8],
    ];
    for (const [key, field, value] of table) {
      if (typeof value === 'number') expect(field(p), key).toBeCloseTo(value, 6);
      else expect(field(p), key).toBe(value);
    }
    expect(p.ramp.a.slice(0, 3)).toEqual([1, 0, 0]);
    expect(p.ramp.d.slice(0, 3)).toEqual([1, 1, 0]);
    expect(p.linkNear.slice(0, 3)).toEqual([10, 20, 30].map((c) => (c / 255) ** 2.2 * 0.5 * 3));
    // The other modes reach theirs.
    const mode = (m: string) => dust({ ...OLD_FIELD_LAYER, mode: m });
    expect(mode('atomic')).toMatchObject({ atoms: [7, 0, 3, 1], atoms2: [4, 0.35, 0.4, 0.35] });
    expect(mode('atomic').nuclei).toHaveLength(7);
    expect(mode('atomic').nuclei[0][3]).toBe(0.2);
    expect(mode('swarm').boids.slice(0, 3)).toEqual([1.5, 1.2, 0.3 * 8]);
    expect(mode('swarm').curl[1]).toBe(2.5);
    expect(mode('lattice')).toMatchObject({ start: { shape: 'lattice', n: 20, size: 2 }, spin: [0, 0, 1, 0.05] });
    expect(mode('field').curl.slice(0, 2)).toEqual([0.4 * 3, 3]);
    const g = mode('gravity');
    expect(g.wells).toEqual([6, -0.7, 0.2, -0.5]);
    expect(g.wells2).toEqual([0.3, 0.4, 8, 2]);
    expect(g.start).toMatchObject({ shape: 'wells', n: 6 });
    // The old camera: yaw, pitch and roll round the centre, its FOV and orbit.
    fieldCameraPosition(20, 30, 3.5).forEach((v, i) => expect(s.camera.position[i]).toBeCloseTo(v, 6));
    expect(s.camera.target).toEqual([0, 0, 0]);
    expect(s.camera.fovY).toBe(60);
    expect(s.camera.roll).toBe(-5);
    expect(s.camera.motion.orbit).toBeCloseTo(12 * Math.PI / 180);
    // The key where the old light stood.
    const len = Math.sqrt(3);
    s.lights[0].position.forEach((v: number) => expect(v).toBeCloseTo(5.5 / len, 6));
    expect(s.lights[0].intensity).toBeCloseTo(0.9 * 700);
    expect(s.lights[0].shadow).toBe(true);
    // Background and depth fog.
    expect(s.optics.background).toMatchObject({ fill: 0.5, color: [30 / 255, 10 / 255, 5 / 255] });
    expect(s.fog.density).toBeCloseTo(0.12 * 0.13 + 1.2 * 0.012, 6);
    // Connections off: nothing linked; music off: the field does not hear it.
    expect(dust({ ...OLD_FIELD_LAYER, connectEnabled: false }).modes.links).toBe(0);
    expect(dust({ ...OLD_FIELD_LAYER, audioReactive: false }).musicGain).toBe(0);
  });

  it('opens layers with no settings at each instrument’s old defaults, upgraded', () => {
    const f = dust({});
    expect(f.count).toBe(80000);
    expect(f.start.shape).toBe('galaxy');
    expect(f.modes.links).toBeGreaterThan(0);
    const w = dust({}, 'gravity-wells');
    expect(w.count).toBe(140000);
    expect(w.wells).toEqual([5, 0.55, 0.1, 0.48]);
    expect(w.cores).toBe(4);
    expect(w.chase[3]).toBe(1);
    expect(scene({}, 'gravity-wells').camera.position[2]).toBeCloseTo(2.7, 6);
  });

  it('are Perfect Loop Specters on Apparition 3D with looks, Random and smooth music', () => {
    for (const [id, looks, random] of [['particle-field', PARTICLE_FIELD_LOOKS, randomParticleField], ['gravity-wells', GRAVITY_WELLS_LOOKS, randomGravityWells]] as const) {
      const def = getShaderDef(id)!;
      expect(def.exactLoop).toBe(true);
      expect(def.paramSchema).toBe(particleFieldControls);
      expect(def.looks!.length).toBeGreaterThanOrEqual(5);
      expect(layerTypeForShader(id)).toBe('apparition');
      expect(AUDIO_MOTION_SPECTERS.has(id)).toBe(true);
      const keys = new Set(particleFieldControls.map((c) => c.key));
      for (const look of looks) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
      let seed = 3;
      const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 20; i++) {
        const r = def.random!.call(null) as Record<string, unknown>;
        for (const k of Object.keys(r)) expect(keys.has(k), k).toBe(true);
        expect(dust({ ...def.defaultParams, ...random(rand) }, id).count).toBeGreaterThanOrEqual(5000);
      }
    }
    expect(AUDIO_MOTION_PRODUCERS.has('particleField')).toBe(true);
    const heard = withAudioMotion(particleFieldSceneParams(particleFieldDefaults), { flow: 1, rate: 1.1, swell: 0.4, pulse: 0.9, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
    expect((heard.forge.producers as any[]).find((p) => p.kind === 'particleField').audioMotion.pulse).toBe(0.9);
  });
});
