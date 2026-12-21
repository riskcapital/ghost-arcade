import { describe, expect, it } from 'vitest';
import { planetParamSchema } from '$lib/renderer/shaders/webgpuPlanet';
import { getShaderDef } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_PRODUCERS, withAudioMotion } from '$lib/audio/audioMotion';
import { PLANET_LOOKS, planetControls, planetDefaults, planetDirection, planetSceneParams } from './planetScene';

/** A Planet layer as the single-pass instrument saved it (its whole schema). */
const OLD_LAYER = {
  planet: 'saturn', cameraDistance: 5.5, fovDeg: 40, cameraYaw: 30, cameraPitch: 12, planetX: 0.4, planetY: -0.2,
  rotationSpeed: 6, rotationOffset: 90, sunYaw: -60, sunPitch: 20, sunBrightness: 1.4, emission: 0.5, outerGlow: 0.3,
  cloudCoverage: 0.4, cloudThickness: 2.2, cloudSpeed: 1.1, cloudColor: [240, 220, 200], atmosphereHeight: 0.09,
  auroraStrength: 1.2, landColor: [90, 150, 60], shorelineColor: [40, 200, 255], shorelineIntensity: 2,
  shorelineWidth: 0.05, starDensity: 1.5, ringInner: 1.4, ringOuter: 2.6, ringOpacity: 0.8, ringDetail: 1.2,
};

const producer = (values: Record<string, unknown>) => (planetSceneParams(values).forge.producers as any[])[0];

describe('Planet on Apparition', () => {
  it('keeps every setting the old Planet had, with its default', () => {
    for (const old of planetParamSchema) {
      const now = planetControls.find((c) => c.key === old.key);
      expect(now, old.key).toBeDefined();
      expect(now!.kind === 'angle' || now!.kind === old.kind, old.key).toBe(true);
      expect((now as any).default, old.key).toEqual((old as any).default);
      if (old.kind === 'select' && now!.kind === 'select') {
        for (const o of old.options) expect(now!.options.map((x) => x.value)).toContain(o.value);
      }
    }
    expect(Object.keys(OLD_LAYER).sort()).toEqual(planetParamSchema.map((c) => c.key).sort());
  });

  it('opens an old layer as the same world, camera and light', () => {
    const scene = planetSceneParams(OLD_LAYER).forge as any;
    const p = producer(OLD_LAYER);
    // The old camera: on a sphere round the origin, looking at it.
    const eye = planetDirection(30, 12).map((v) => v * 5.5);
    scene.camera.position.forEach((v: number, i: number) => expect(v).toBeCloseTo(eye[i], 6));
    expect(scene.camera.target).toEqual([0, 0, 0]);
    // Its field of view spanned the frame's height at half scale.
    expect(scene.camera.fovY).toBeCloseTo(2 * Math.atan(0.5 * Math.tan(20 * Math.PI / 180)) * 180 / Math.PI, 6);
    expect(p.kind).toBe('planet');
    expect(p.family).toBe(3);
    expect(p.center).toEqual([0.4, -0.2, 0]);
    expect(p.spin).toBeCloseTo(6 * Math.PI / 180);
    expect(p.spinOffset).toBeCloseTo(Math.PI / 2);
    p.sun.forEach((v: number, i: number) => expect(v).toBeCloseTo(planetDirection(-60, 20)[i], 6));
    expect(p.coverage).toBe(0.4);
    expect(p.thickness).toBe(2.2);
    expect(p.atmosphereHeight).toBe(0.09);
    expect(p.aurora).toBe(1.2);
    expect(p.shoreIntensity).toBe(2);
    expect(p.shoreWidth).toBe(0.05);
    expect(p.stars).toBe(1.5);
    expect([p.ringInner, p.ringOuter, p.ringOpacity, p.ringDetail]).toEqual([1.4, 2.6, 0.8, 1.2]);
    expect(p.emission).toBe(0.5);
    expect(p.outerGlow).toBe(0.3);
    // Saturn's rings only on Saturn unless asked for.
    expect(producer({ ...OLD_LAYER, planet: 'earth' }).ringOpacity).toBe(0);
    expect(producer({ ...OLD_LAYER, planet: 'earth', rings: 'on' }).ringOpacity).toBe(0.8);
    // An old camera tipped past the pole stays a usable view.
    const tipped = planetSceneParams({ ...OLD_LAYER, cameraPitch: 450 }).forge as any;
    expect(Math.abs(tipped.camera.position[1]) / 5.5).toBeLessThan(1);
  });

  it('is a Perfect Loop Specter with looks and smooth music', () => {
    const def = getShaderDef('planet')!;
    expect(def.exactLoop).toBe(true);
    expect(def.paramSchema).toBe(planetControls);
    expect(def.looks?.length).toBeGreaterThanOrEqual(6);
    expect(AUDIO_MOTION_PRODUCERS.has('planet')).toBe(true);
    const scene = withAudioMotion(planetSceneParams(planetDefaults), { flow: 1, rate: 1.2, swell: 0.5, pulse: 0.3, morph: 2, glide: 0.4, level: 1, presence: 1, notes: [] });
    expect((scene.forge.producers as any[])[0].audioMotion.pulse).toBe(0.3);
    const keys = new Set(planetControls.map((c) => c.key).concat('moonColor'));
    for (const look of PLANET_LOOKS) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
  });

  it('leaves the render resolution to the governor unless one is picked', () => {
    expect((planetSceneParams(planetDefaults).forge.optics as any).renderScale).toBeUndefined();
    expect((planetSceneParams({ ...planetDefaults, renderScale: '0.75' }).forge.optics as any).renderScale).toBe(0.75);
  });
});
