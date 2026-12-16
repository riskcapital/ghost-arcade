import { describe, expect, it } from 'vitest';
import { classifyStageLoopCapability } from './loopCapability';
import type { Layer } from '$lib/types';

const gpuLayer = (id: string, name: string, shaderId: string, visible = true, params: Record<string, unknown> = {}): Layer => ({
  id,
  name,
  type: 'gpu',
  visible,
  opacity: 1,
  gpuLayerContent: { shaderId, params } as any,
} as Layer);

describe('classifyStageLoopCapability', () => {
  it('selects exact mathematical loop when only exact-loop Apparition Specters are visible', () => {
    const res = classifyStageLoopCapability([
      gpuLayer('1', 'Mercurial', 'forge-mercurial', true, { grains: 0, spores: 0 }),
      gpuLayer('2', 'Molting Mill', 'forge-mill'),
      // Hidden non-exact media layer does not disqualify exact loop
      { id: '3', name: 'Hidden Video', type: 'media', visible: false, opacity: 1 } as Layer,
    ]);
    expect(res.mode).toBe('exact');
    expect(res.unsupportedLayers).toEqual([]);
  });

  it('falls back honestly to blended crossfade and names non-exact layers (ISF, fluids, video)', () => {
    const res = classifyStageLoopCapability([
      gpuLayer('1', 'Molting Mill', 'forge-mill'),
      gpuLayer('2', 'Fluid Riders', 'fluid-riders'),
      { id: '3', name: 'Nebula ISF', type: 'media', visible: true, opacity: 1 } as Layer,
    ]);
    expect(res.mode).toBe('blended');
    expect(res.unsupportedLayers).toEqual(['Fluid Riders', 'Nebula ISF']);
    expect(res.reason).toContain('Fluid Riders');
    expect(res.reason).toContain('Nebula ISF');
  });

  it('classifies Apparition Stage by its active slot systems', () => {
    const exactStage = classifyStageLoopCapability([
      gpuLayer('s1', 'Stage', 'apparition-stage', true, { stage0System: 'forge-orrery', stage1System: 'forge-loom' }),
    ]);
    expect(exactStage.mode).toBe('exact');
  });
});

it('crossfades live Mercurial simulations', () => {
  for (const params of [{}, { grains: 0 }, { spores: 0 }, { grains: 0, spores: 0, smokeEnabled: true }]) {
    expect(classifyStageLoopCapability([gpuLayer('1', 'Mercurial', 'forge-mercurial', true, params)]).mode).toBe('blended');
  }
});

it('allows exact mathematical loop for periodic Map Blocks layers, and falls back honestly for one-shot or audio-driven walls', () => {
  const periodic = { id: 'mb1', name: 'Gallery Wall', type: 'map-blocks', visible: true, opacity: 1, mapBlocksContent: { playMode: 'pingpong', playing: true, room: 'alpha' } } as Layer;
  expect(classifyStageLoopCapability([periodic]).mode).toBe('exact');

  const once = { id: 'mb2', name: 'Breach Cue', type: 'map-blocks', visible: true, opacity: 1, mapBlocksContent: { playMode: 'once', playing: true } } as Layer;
  expect(classifyStageLoopCapability([once]).mode).toBe('blended');

  const reactive = { id: 'mb3', name: 'Music Wall', type: 'map-blocks', visible: true, opacity: 1, mapBlocksContent: { playMode: 'loop', playing: true, musicMotion: { on: true, amount: 0.7 } } } as Layer;
  expect(classifyStageLoopCapability([reactive]).mode).toBe('blended');
});
