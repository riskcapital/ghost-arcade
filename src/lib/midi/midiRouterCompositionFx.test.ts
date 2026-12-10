import { beforeEach, describe, expect, it, vi } from 'vitest';

// map:effect:<id>:<param> on a Mapping composition effect (Composition FX)
// drives that effect, whatever layer is selected.
const harness = vi.hoisted(() => ({ selected: null as any, project: null as any, vj: null as any }));
vi.mock('../stores/launchClock', () => ({ releaseTempoNudgeInputs: vi.fn(), setTempoNudgeInput: vi.fn(), resyncLaunchClock: vi.fn() }));
vi.mock('./midiStore', async () => {
  const { writable } = await import('svelte/store');
  return { midiStore: writable({ mappings: [] }), setLearnClipResolver: () => {} };
});
vi.mock('../stores/layers', async () => {
  const { writable } = await import('svelte/store');
  harness.selected = writable(null);
  harness.project = writable({ layers: [] });
  return {
    selectedLayer: harness.selected,
    project: {
      subscribe: harness.project.subscribe,
      updateLayer: vi.fn(),
      setLayerSource: vi.fn(),
      updateGPULayerParams: vi.fn(),
      updateGPULayerContent: vi.fn(),
      updateSplatContent: vi.fn(),
      updateModel3DContent: vi.fn(),
      updateSVGContent: vi.fn(),
      updateEffectParams: vi.fn(),
      updateMappingCompositionEffectParams: vi.fn(),
    },
  };
});
vi.mock('../stores/vjClipLauncher', async () => {
  const { writable } = await import('svelte/store');
  harness.vj = writable({ layerStates: [], bankBLayerStates: [], groups: [] });
  return { vjClipLauncher: { ...harness.vj,
    updateActiveClipShaderValue: vi.fn(), updateActiveClipJSAnimationParam: vi.fn(),
    updateActiveClipSplatContent: vi.fn(), updateActiveClipModel3DContent: vi.fn(), updateActiveClipSVGContent: vi.fn(),
    updateGroup: vi.fn(), setCrossfaderBlendMode: vi.fn(), releaseInputs: vi.fn(),
  } };
});
vi.mock('../renderer/nativeVideoScratch', () => ({ createNativeVideoScratchController: () => ({ seek: vi.fn(), cancel: vi.fn(), refresh: vi.fn() }) }));
vi.mock('../stores/synthVision', () => ({ synthVisionStore: {} }));
vi.mock('../audio/modulation', () => ({ setBaseValue: vi.fn() }));
vi.mock('../plugins/registry', () => ({ getPluginByEffectType: vi.fn() }));
vi.mock('../stores/audio', () => ({ audioStore: {} }));
import { project } from '../stores/layers';
import { midiRouter } from './midiRouter';

const selective = { id: 'fx-sel', type: 'selectiveColor', enabled: true, params: { targetHue: 0.2, hueRange: 0.1 } };

describe('MIDI on composition effects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.selected.set({ id: 'wall', name: 'Wall', type: 'media', effects: [{ id: 'own', type: 'blur', params: { blurRadius: 1 } }] });
    harness.project.set({ layers: [], mappingComposition: { enabled: true, effects: [selective] } });
  });

  it("moves the composition effect's parameter, not the selected layer's", () => {
    midiRouter.dispatchPath('map:effect:fx-sel:targetHue', 0.75);
    expect(project.updateMappingCompositionEffectParams).toHaveBeenCalledWith('fx-sel', { targetHue: 0.75 });
    expect(project.updateEffectParams).not.toHaveBeenCalled();
  });

  it('works with no layer selected, and a layer effect still goes to the layer', () => {
    harness.selected.set(null);
    midiRouter.dispatchPath('map:effect:fx-sel:targethue', 0.5);
    expect(project.updateMappingCompositionEffectParams).toHaveBeenCalledWith('fx-sel', { targetHue: 0.5 });
    harness.selected.set({ id: 'wall', name: 'Wall', type: 'media', effects: [{ id: 'own', type: 'blur', params: { blurRadius: 1 } }] });
    midiRouter.dispatchPath('map:effect:own:blurRadius', 4);
    expect(project.updateEffectParams).toHaveBeenCalledWith('wall', 'own', { blurRadius: 4 });
  });
});
