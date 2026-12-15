import { describe, expect, it } from 'vitest';
import { STAGE_SHADER_ID, stageDef, stageParams, stageSystems } from './apparitionStage';
import { getShaderDef, isNativeReadyGpuShaderId } from '$lib/renderer/gpuShaderCatalog';
import { loomParams } from './cathedralLoom';

describe('Apparition Stage', () => {
  it('is a layer of its own, so every saved single-system layer is untouched', () => {
    expect(getShaderDef(STAGE_SHADER_ID)).toBe(stageDef);
    expect(isNativeReadyGpuShaderId(STAGE_SHADER_ID)).toBe(true);
    // A Loom layer's scene carries no stage keys.
    const loom = loomParams({}).forge;
    expect(loom.producers.some((p: Record<string, unknown>) => 'place' in p || 'heroLight' in p)).toBe(false);
    expect('rig' in loom.camera).toBe(false);
  });

  it('places each system, points it at its own lamp and merges the lights', () => {
    const { forge } = stageParams({ ...stageDef.defaultParams, stage2System: 'forge-loom' });
    const kinds = forge.producers.map((p: any) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(['orrery', 'tectonic', 'loom']));
    const orrery = forge.producers.find((p: any) => p.kind === 'orrery');
    const tectonic = forge.producers.find((p: any) => p.kind === 'tectonic');
    const loom = forge.producers.find((p: any) => p.kind === 'loom');
    // The first system with glass is the centrepiece; the others stand
    // where they are placed, without a second glass core.
    expect(orrery.place.position).toEqual([0, 0, 0]);
    expect(tectonic.place.position).toEqual([2.2, 0, -0.4]);
    expect(loom.place.position).toEqual([-2.2, 0, -0.4]);
    expect(forge.producers.filter((p: any) => p.kind === 'matter')).toHaveLength(1);
    expect(tectonic.heroLight).toBe(3);
    expect(loom.heroLight).toBe(6);
    expect(forge.lights).toHaveLength(9);
    // Placed lights move with their system.
    expect(forge.lights[4].position[0]).toBeCloseTo(-2.7 + 2.2, 4);
  });

  it('frames the stage with a rig: four switchable angles, rack focus, dolly points', () => {
    const { forge } = stageParams({ ...stageDef.defaultParams, rig: 'dolly', cameraAngle: 2.5 });
    expect(forge.camera.rig.angles).toHaveLength(4);
    expect(forge.camera.rig.angle).toBe(2.5);
    expect(forge.camera.rig.kind).toBe('dolly');
    expect(forge.camera.rig.points.length).toBeGreaterThanOrEqual(4);
    expect(forge.camera.rig.rackFocus).toBe(true);
  });

  it('reads Studio-authored systems before the slot controls, and drops unknown ones', () => {
    const systems = stageSystems({ systems: [{ system: 'forge-bloom', place: { position: [0, 0, 1], turn: 45, scale: 1.5 } }, { system: 'nope', place: { position: [0, 0, 0], turn: 0, scale: 1 } }] });
    expect(systems.map((s) => s.system)).toEqual(['forge-bloom']);
    expect(stageSystems({ stage0System: '', stage1System: '' })).toEqual([]);
  });
});
