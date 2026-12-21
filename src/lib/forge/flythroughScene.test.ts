import { describe, expect, it } from 'vitest';
import { flythroughParamSchema } from '$lib/renderer/shaders/webgpuFlythroughShader';
import { getShaderDef, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_SPECTERS, withAudioMotion } from '$lib/audio/audioMotion';
import {
  FLYTHROUGH_GRAIN_BUDGET, FLYTHROUGH_LOOKS, flythroughControls, flythroughDefaults, flythroughSceneParams, flythroughStrokeSteps, randomFlythrough,
} from './flythroughScene';

/** A Flythrough layer as the old instrument saved it (a value for every key it had). */
export const OLD_FLYTHROUGH_LAYER = {
  source: { type: 'media', mediaId: 'm1' }, mirrorX: true,
  topology: 'strokes', strokeLength: 0.1, strokeWidth: 0.008,
  flySpeed: 1.5, tunnelDepth: 2.5, slabCount: 6,
  flowStrength: 0.7, flowScale: 3, anchorPull: 1.5, limitWander: true, wanderRadius: 0.25, depthStrength: 0.8,
  depthSource: 'inverse-luminance',
  particleCount: 300000, baseSize: 0.007, opacity: 0.8,
  fovDeg: 65, cameraYaw: 20, cameraPitch: -10,
  audioReactive: true,
  grainShading: 'lit', lightX: 0.2, lightY: 0.9, lightZ: -0.3, lightIntensity: 1.5, lightAmbient: 0.3, grainSpecular: 0.5,
  aperture: 0.5, focusDistance: 2.5,
  motionReactive: 1, motionDecay: 4,
  directorEnabled: false, directorPace: 'fast', directorCloseness: 0.5, directorDepthOfField: true, directorBeatSync: true, directorSeed: 7,
};

const scene = (values: Record<string, unknown>) => flythroughSceneParams(values).forge as any;
const field = (values: Record<string, unknown>) => scene(values).producers.find((p: any) => p.kind === 'particleField');

describe('Flythrough on Apparition', () => {
  it('keeps every setting the old instrument had, with its kind, range and default', () => {
    for (const old of flythroughParamSchema) {
      const now = flythroughControls.find((c) => c.key === old.key)!;
      expect(now, old.key).toBeDefined();
      expect(now!.kind, old.key).toBe(old.kind);
      expect((now as any).default, old.key).toEqual((old as any).default);
      expect((now as any).options, old.key).toEqual((old as any).options);
      if (old.kind === 'slider' && now!.kind === 'slider') expect([now.min, now.max, now.step], old.key).toEqual([old.min, old.max, old.step]);
    }
    expect(new Set(flythroughControls.map((c) => c.key)).size).toBe(flythroughControls.length);
    expect(Object.keys(OLD_FLYTHROUGH_LAYER).sort()).toEqual([...new Set(flythroughParamSchema.map((c) => c.key))].sort());
  });

  it('opens an old layer as the same tunnel through its source, flow and camera', () => {
    const s = scene(OLD_FLYTHROUGH_LAYER);
    const p = field(OLD_FLYTHROUGH_LAYER);
    const steps = flythroughStrokeSteps(0.1);
    // Each old key reaches the producer field it drives.
    const table: Array<[string, (p: any) => unknown, unknown]> = [
      ['source', (p) => p.pictureSource, 'input'],
      ['mirrorX', (p) => p.tunnel2[1], 1],
      ['topology', (p) => p.tunnel2[0], steps],
      ['strokeLength', (p) => p.tunnel[3], 0.1],
      ['strokeWidth', (p) => p.modes.grainSize, 0.004],
      ['flySpeed', (p) => p.tunnel[2], 1.5],
      ['tunnelDepth', (p) => p.tunnel[1], 2.5],
      ['slabCount', (p) => p.tunnel[0], 6],
      ['flowStrength', (p) => p.curl[0], 0.7],
      ['flowScale', (p) => p.curl[1], 1.5],
      ['anchorPull', (p) => p.target[1], 6 * 1.5 * (1 + 0.25 / 0.25)],
      ['depthStrength', (p) => p.layer2[1], 0.8],
      ['depthSource', (p) => p.layer[2], -0.8],
      ['particleCount', (p) => p.count - Math.round(p.modes.puffs * p.count), Math.floor(FLYTHROUGH_GRAIN_BUDGET / (6 * steps))],
      ['audioReactive', (p) => p.tunnel2[2], 1.8],
      ['grainShading', (p) => p.look2[3], 0.9],
      ['grainSpecular', (p) => p.look[0], 0.04],
      ['lightAmbient', (p) => p.look[3], 0.6],
    ];
    for (const [key, f, value] of table) {
      if (typeof value === 'number') expect(f(p), key).toBeCloseTo(value, 6);
      else expect(f(p), key).toBe(value);
    }
    expect(p.target[0]).toBe(3);
    expect(p.drift[3]).toBe(6);
    // The key from the old light direction, at the old strength.
    expect(s.lights[0].intensity).toBeCloseTo(1.5 * 420, 6);
    const d = Math.hypot(0.2, 0.9, -0.3);
    expect((s.lights[0].position[1] - s.lights[0].target[1]) / 4.5).toBeCloseTo(0.9 / d, 6);
    // The camera at the tunnel's mouth, aimed by yaw and pitch, with its lens.
    expect(s.camera.position).toEqual([0, 0, 0]);
    expect(s.camera.fovY).toBe(65);
    expect(s.camera.target[1]).toBeCloseTo(Math.sin(-10 * Math.PI / 180), 6);
    expect(s.camera.target[0]).toBeCloseTo(Math.sin(20 * Math.PI / 180) * Math.cos(10 * Math.PI / 180), 6);
    expect(s.camera.focusDistance).toBe(2.5);
    expect(s.camera.fStop).toBeCloseTo(5.6, 6);
    // Points draw one splat a grain at the point size; luma pushes bright down the tunnel.
    const points = field({ ...OLD_FLYTHROUGH_LAYER, topology: 'points', depthSource: 'luminance' });
    expect([points.tunnel2[0], points.tunnel[3]]).toEqual([1, 0]);
    expect(points.modes.grainSize).toBeCloseTo(0.007 * 0.6, 6);
    expect([points.layer[2], points.layer2[1]]).toEqual([0, -0.8]);
    // No source picked: no picture, a colour ramp instead; music off: no surge.
    expect(field({}).pictureSource).toBeUndefined();
    const deaf = field({ ...OLD_FLYTHROUGH_LAYER, audioReactive: false });
    expect([deaf.musicGain, deaf.tunnel2[2]]).toEqual([0, 0]);
  });

  it('opens a layer with no settings at the old defaults, upgraded', () => {
    const p = field({});
    expect(p.tunnel.slice(0, 3)).toEqual([4, 2, 0.8]);
    expect(p.tunnel2[0]).toBe(flythroughStrokeSteps(0.08));
    expect(p.curl.slice(0, 2)).toEqual([0.4, 1]);
    expect(p.target[1]).toBeCloseTo(7.2, 6);
    expect(scene({}).camera.fovY).toBe(50);
    expect(p.count).toBeLessThanOrEqual(FLYTHROUGH_GRAIN_BUDGET);
  });

  it('is a Specter on Apparition 3D with looks, Random and smooth music', () => {
    const def = getShaderDef('flythrough')!;
    expect(def.paramSchema).toBe(flythroughControls);
    expect(def.exactLoop).toBe(true);
    expect(def.looks!.length).toBeGreaterThanOrEqual(5);
    expect(layerTypeForShader('flythrough')).toBe('apparition');
    expect(AUDIO_MOTION_SPECTERS.has('flythrough')).toBe(true);
    const keys = new Set(flythroughControls.map((c) => c.key));
    for (const look of FLYTHROUGH_LOOKS) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
    let seed = 3;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20; i++) {
      const r = randomFlythrough(rand);
      for (const k of Object.keys(r)) expect(keys.has(k), k).toBe(true);
      const f = field({ ...flythroughDefaults, ...r });
      expect(f.count * f.tunnel[0]).toBeGreaterThan(0);
    }
    const heard = withAudioMotion(flythroughSceneParams(flythroughDefaults), { flow: 1, rate: 1.1, swell: 0.4, pulse: 0.9, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
    expect((heard.forge.producers as any[]).find((p) => p.kind === 'particleField').audioMotion.pulse).toBe(0.9);
  });
});
