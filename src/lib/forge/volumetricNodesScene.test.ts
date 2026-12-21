import { describe, expect, it } from 'vitest';
import { volumetricSpheresParamSchema } from '$lib/renderer/shaders/webgpuVolumetricSpheresShader';
import { getShaderDef, layerTypeForShader } from '$lib/renderer/gpuShaderCatalog';
import { AUDIO_MOTION_PRODUCERS, AUDIO_MOTION_SPECTERS, withAudioMotion } from '$lib/audio/audioMotion';
import {
  VOLUMETRIC_NODES_LOOKS, nodesCameraPosition, randomVolumetricNodes, volumetricNodesControls, volumetricNodesDefaults, volumetricNodesSceneParams,
} from './volumetricNodesScene';

/** A Volumetric Nodes layer as the ray-traced instrument saved it (a value for every key it had). */
export const OLD_NODES_LAYER = {
  geometry: 'rounded', layout: 'orbital', sphereCount: 420, radiusScale: 0.07, radiusVariance: 0.3, roundness: 0.6, spinRate: 1.2, spread: 1.6, depth: 0.9,
  connectMode: 'line', connectDistance: 0.6, maxLinks: 6, edgeThickness: 0.02, edgeOpacity: 0.5, edgeColorMode: 'own', edgeColor: [255, 120, 40], edgeFade: 0.2,
  motion: 1.4, swirl: -0.8, pull: 0.9, chaos: 1.1, damping: 2.5, separation: 1.2, flowScale: 2.2,
  colorA: [10, 20, 30], colorB: [40, 50, 60], colorC: [70, 80, 90], colorD: [100, 110, 120], colorCycle: 0.1, saturation: 0.7, brightness: 1.6,
  opacity: 0.5, roughness: 0.6, metalness: 0.8, diffuse: 1, specular: 2, reflection: 1.2, clearCoat: 0.9, coatRoughness: 0.4, rim: 1.1, aoStrength: 0.4,
  lightX: 1, lightY: 1, lightZ: 1, lightDistance: 8, lightStrength: 6, lightColor: [255, 200, 150], spotAngle: 60, spotSoftness: 0.3, lightDecay: 1,
  ambient: 0.3, fillColor: [20, 40, 80], fillStrength: 1.2, rimColor: [255, 0, 0],
  mediumDensity: 1.5, mediumColor: [255, 220, 200], anisotropy: 0.2, mediumHeight: 1, mediumNoise: 0.9, shadowDensity: 3, marchSteps: 80, shadowRes: '80', sphereHits: 5,
  fogDensity: 0.5, fogColor: [30, 10, 5], backgroundOpacity: 1, envStrength: 1.2, exposure: 1.4, tonemap: 'aces', vignette: 0.2,
  groundEnabled: true, groundHeight: -2, groundColor: [90, 80, 70], groundRoughness: 0.1,
  audioReactive: true, bassPulse: 2, trebleSparkle: 0.8,
  fovDeg: 60, cameraZ: 5, rotateX: 20, rotateY: 30, rotateZ: 5, autoRotateX: 0, autoRotateY: 8, autoRotateZ: 0,
};

const scene = (values: Record<string, unknown>) => volumetricNodesSceneParams(values).forge as any;
const nodes = (values: Record<string, unknown>) => scene(values).producers.find((p: any) => p.kind === 'nodes');

describe('Volumetric Nodes on Apparition', () => {
  it('keeps every setting the old instrument had, with its kind, range and default', () => {
    for (const old of volumetricSpheresParamSchema) {
      const now = volumetricNodesControls.find((c) => c.key === old.key)!;
      expect(now, old.key).toBeDefined();
      expect(now!.kind, old.key).toBe(old.kind);
      expect((now as any).default, old.key).toEqual((old as any).default);
      if (old.kind === 'slider' && now!.kind === 'slider') expect([now.min, now.max], old.key).toEqual([old.min, old.max]);
      if (old.kind === 'select' && now!.kind === 'select') expect(now.options.map((o) => o.value)).toEqual(old.options.map((o) => o.value));
    }
    expect(Object.keys(OLD_NODES_LAYER).sort()).toEqual(volumetricSpheresParamSchema.map((c) => c.key).sort());
  });

  it('opens an old layer as the same field, camera and light', () => {
    const s = scene(OLD_NODES_LAYER);
    const p = nodes(OLD_NODES_LAYER);
    // Each old key reaches the producer field it drives.
    const table: Array<[string, string, unknown]> = [
      ['sphereCount', 'count', 420], ['layout', 'layout', 1], ['geometry', 'geometry', 2], ['roundness', 'roundness', 0.6], ['radiusScale', 'size', 0.07],
      ['radiusVariance', 'variance', 0.3], ['spinRate', 'tumble', 1.2], ['spread', 'spread', 1.6], ['depth', 'depth', 0.9], ['motion', 'motion', 1.4],
      ['swirl', 'swirl', -0.8], ['pull', 'pull', 0.9], ['chaos', 'chaos', 1.1], ['flowScale', 'flowScale', 2.2], ['damping', 'damping', 2.5],
      ['separation', 'separation', 1.2], ['colorCycle', 'colorCycle', 0.1], ['saturation', 'saturation', 0.7], ['brightness', 'brightness', 1.6],
      ['opacity', 'opacity', 0.5], ['roughness', 'roughness', 0.6], ['metalness', 'metalness', 0.8], ['clearCoat', 'clearCoat', 0.9], ['diffuse', 'diffuse', 1],
      ['connectMode', 'connect', 1], ['connectDistance', 'reach', 0.6], ['maxLinks', 'links', 6], ['edgeThickness', 'thickness', 0.02],
      ['edgeOpacity', 'edgeOpacity', 0.5], ['edgeColorMode', 'edgeMode', 0], ['edgeFade', 'edgeFade', 0.2], ['bassPulse', 'bassPulse', 2], ['trebleSparkle', 'sparkle', 0.8],
    ];
    for (const [key, field, value] of table) expect(p[field], key).toBe(value);
    expect(p.colorA).toEqual([10 / 255, 20 / 255, 30 / 255]);
    expect(p.edgeColor).toEqual([1, 120 / 255, 40 / 255]);
    // The old camera: yaw, pitch and roll round the origin, its vertical FOV, its orbit.
    nodesCameraPosition(20, 30, 5).forEach((v, i) => expect(s.camera.position[i]).toBeCloseTo(v, 6));
    expect(s.camera.position[1]).toBeCloseTo(5 * Math.sin(20 * Math.PI / 180), 6);
    expect(s.camera.target).toEqual([0, 0, 0]);
    expect(s.camera.fovY).toBe(60);
    expect(s.camera.roll).toBe(-5);
    expect(s.camera.motion.orbit).toBeCloseTo(8 * Math.PI / 180);
    // The key where the old light stood, its colour and beam.
    const len = Math.sqrt(3);
    s.lights[0].position.forEach((v: number) => expect(v).toBeCloseTo(8 / len, 6));
    expect(s.lights[0].angle).toBeCloseTo(30 * Math.PI / 180, 6);
    expect(s.lights[0].shadow).toBe(true);
    // Haze, floor, background and lens.
    expect(s.fog.anisotropy).toBe(0.2);
    expect(s.fog.noise).toBe(0.9);
    expect(s.fog.ground).toBe(-2);
    const floor = s.producers.find((q: any) => q.kind === 'primitive');
    expect(floor.position).toEqual([0, -2, 0]);
    expect(floor.material.roughness).toBe(0.1);
    expect(s.optics.exposure).toBe(1.4);
    expect(s.optics.ssr).toBe(1);
    expect(s.optics.background[0]).toBeCloseTo((30 / 255) ** 2.2, 6);
    // No floor when it was off; a spin about X moves the camera in the core.
    expect(scene({ ...OLD_NODES_LAYER, groundEnabled: false }).producers.some((q: any) => q.kind === 'primitive')).toBe(false);
    const tumbling = scene({ ...OLD_NODES_LAYER, autoRotateX: 3 });
    expect(tumbling.camera.motion).toBeUndefined();
    expect(nodes({ ...OLD_NODES_LAYER, autoRotateX: 3 }).orbit).toEqual({ angles: [20, 30, 5], spin: [3, 8, 0], distance: 5 });
    // Music off: the field does not hear it.
    expect(nodes({ ...OLD_NODES_LAYER, audioReactive: false }).audio).toBe(0);
  });

  it('opens a layer with no settings at the old defaults, upgraded', () => {
    const p = nodes({});
    expect(p.count).toBe(260);
    expect(p.connect).toBe(2);
    expect(p.glass).toBeGreaterThan(0);
    expect(scene({}).camera.position[2]).toBeCloseTo(3.8 * Math.cos(10 * Math.PI / 180), 6);
  });

  it('is a Perfect Loop Specter on Apparition 3D with looks, Random and smooth music', () => {
    const def = getShaderDef('volumetric-balls')!;
    expect(def.exactLoop).toBe(true);
    expect(def.paramSchema).toBe(volumetricNodesControls);
    expect(def.looks!.length).toBeGreaterThanOrEqual(5);
    expect(layerTypeForShader('volumetric-balls')).toBe('apparition');
    expect(AUDIO_MOTION_PRODUCERS.has('nodes')).toBe(true);
    expect(AUDIO_MOTION_SPECTERS.has('volumetric-balls')).toBe(true);
    const keys = new Set(volumetricNodesControls.map((c) => c.key));
    for (const look of VOLUMETRIC_NODES_LOOKS) for (const k of Object.keys(look.params)) expect(keys.has(k), `${look.id}.${k}`).toBe(true);
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20; i++) {
      const r = def.random!.call(null) as Record<string, unknown>;
      for (const k of Object.keys(r)) expect(keys.has(k), k).toBe(true);
      const own = randomVolumetricNodes(rand);
      expect(nodes({ ...volumetricNodesDefaults, ...own }).count).toBeGreaterThanOrEqual(24);
    }
    const heard = withAudioMotion(volumetricNodesSceneParams(volumetricNodesDefaults), { flow: 1, rate: 1.1, swell: 0.4, pulse: 0.9, morph: 0, glide: 0, level: 1, presence: 1, notes: [] });
    expect((heard.forge.producers as any[]).find((p) => p.kind === 'nodes').audioMotion.pulse).toBe(0.9);
  });
});
