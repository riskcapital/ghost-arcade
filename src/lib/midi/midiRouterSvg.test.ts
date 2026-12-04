import { beforeEach, describe, expect, it, vi } from 'vitest';

// map:svg:<field> drives the selected (or named) SVG layer, vj:<row>:svg:<field>
// the row's playing SVG clip, on either deck.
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
import { vjClipLauncher } from '../stores/vjClipLauncher';
import { midiRouter } from './midiRouter';

const svgLayer = (id: string) => ({
  id, name: id, type: 'svg',
  svgContent: { svgSource: '<svg/>', renderMode: 'source', extrudeDepth: 24, bevelEnabled: false },
});
const svgClip = (id: string) => ({ id, type: 'svg', svgContent: { svgSource: '<svg/>', rotateY: 0, renderMode: 'source' } });

describe('SVG control paths', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.selected.set(svgLayer('selected'));
    harness.project.set({ layers: [svgLayer('selected'), svgLayer('other')] });
    harness.vj.set({
      layerStates: [{ activeClip: svgClip('a') }, { activeClip: { id: 'v', type: 'video' } }],
      bankBLayerStates: [{ activeClip: svgClip('b') }],
      groups: [],
    });
  });

  it('writes a number into the selected SVG layer', () => {
    midiRouter.dispatchPath('map:svg:extrudeDepth', 80);
    expect(project.updateSVGContent).toHaveBeenCalledWith('selected', { extrudeDepth: 80 });
  });

  it('drives the named layer, and lands a lowercased path', () => {
    midiRouter.dispatchPath('map:svg:extrudedepth', 40, { layerId: 'other' });
    expect(project.updateSVGContent).toHaveBeenCalledWith('other', { extrudeDepth: 40 });
  });

  it('steps a select and leaves the artwork alone', () => {
    midiRouter.dispatchPath('map:svg:renderMode', 2, { discreteValues: ['source', 'flat', 'extrude'] });
    expect(project.updateSVGContent).toHaveBeenCalledWith('selected', { renderMode: 'extrude' });
    vi.clearAllMocks();
    midiRouter.dispatchPath('map:svg:svgSource', 1);
    expect(project.updateSVGContent).not.toHaveBeenCalled();
  });

  it('reaches the playing SVG clip on either deck, and nothing else', () => {
    midiRouter.dispatchPath('vj:0:svg:rotateY', 45);
    expect(vjClipLauncher.updateActiveClipSVGContent).toHaveBeenCalledWith(0, { rotateY: 45 }, 'A');
    midiRouter.dispatchPath('vj-b:0:svg:rotatey', -30);
    expect(vjClipLauncher.updateActiveClipSVGContent).toHaveBeenCalledWith(0, { rotateY: -30 }, 'B');
    vi.clearAllMocks();
    midiRouter.dispatchPath('vj:1:svg:rotateY', 45);
    expect(vjClipLauncher.updateActiveClipSVGContent).not.toHaveBeenCalled();
  });
});
