import { beforeEach, describe, expect, it, vi } from 'vitest';

// Parameter, effect and group names are case-sensitive. Paths are matched on
// keywords in lowercase, but the names they carry must reach their targets
// as written (and paths saved lowercased by older builds must still land).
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
      updateEffectParams: vi.fn(),
    },
  };
});
vi.mock('../stores/vjClipLauncher', async () => {
  const { writable } = await import('svelte/store');
  harness.vj = writable({ layerStates: [], bankBLayerStates: [], groups: [] });
  return { vjClipLauncher: { ...harness.vj,
    updateActiveClipShaderValue: vi.fn(), updateActiveClipJSAnimationParam: vi.fn(),
    updateActiveClipSplatContent: vi.fn(), updateActiveClipModel3DContent: vi.fn(),
    updateGroup: vi.fn(), setCrossfaderBlendMode: vi.fn(), releaseInputs: vi.fn(),
  } };
});
vi.mock('../renderer/nativeVideoScratch', () => ({ createNativeVideoScratchController: () => ({ seek: vi.fn(), cancel: vi.fn(), refresh: vi.fn() }) }));
vi.mock('../stores/synthVision', () => ({ synthVisionStore: {} }));
vi.mock('../audio/modulation', () => ({ setBaseValue: vi.fn() }));
vi.mock('../plugins/registry', () => ({ getPluginByEffectType: vi.fn() }));
vi.mock('../stores/audio', () => ({ audioStore: {} }));
import { project } from '../stores/layers';
import { midiStore } from './midiStore';
import { midiRouter } from './midiRouter';
import { afterEach } from 'vitest';

afterEach(() => vi.useRealTimers());

describe('a trailing MIDI value after the binding changes', () => {
  it('a binding removed 5 ms after a rapid second CC delivers no held value', () => {
    vi.useFakeTimers();
    harness.selected.set({ id: 'sel', name: 'sel', type: 'gpu', gpuLayerContent: { shaderId: 'x', params: { pointSize: 1 } } });
    const mapping = { id: 'm1', channel: -1, type: 'cc', number: 20, path: 'map:gpu:pointSize', min: 0, max: 10, step: 0, mode: 'absolute', label: 'Size' };
    (midiStore as unknown as { set: (v: unknown) => void }).set({ mappings: [mapping] });
    midiRouter.routeMessage(0, 'cc', 20, 10);
    midiRouter.routeMessage(0, 'cc', 20, 100); // inside the throttle window: held for later
    const calls = () => vi.mocked(project.updateGPULayerParams).mock.calls.length;
    const before = calls();
    vi.advanceTimersByTime(5);
    (midiStore as unknown as { set: (v: unknown) => void }).set({ mappings: [] }); // disabled
    vi.advanceTimersByTime(100);
    expect(calls()).toBe(before);
    // With the binding kept, the held value does land.
    (midiStore as unknown as { set: (v: unknown) => void }).set({ mappings: [mapping] });
    vi.advanceTimersByTime(100);
    midiRouter.routeMessage(0, 'cc', 20, 10);
    midiRouter.routeMessage(0, 'cc', 20, 90);
    const kept = calls();
    vi.advanceTimersByTime(100);
    expect(calls()).toBe(kept + 1);
  });
});
