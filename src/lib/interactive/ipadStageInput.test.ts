import { describe, expect, it, vi } from 'vitest';

// The signal bus pulls in the whole app; it is not under test here.
vi.mock('../control/signalBusSources', () => ({ setPencilSignal: () => {} }));
vi.mock('../control/liveEmitters', () => ({ recordLiveInput: () => {} }));
import { receiveLiveInput, onLiveInput } from '../control/liveInput';
import { routeIpadStageInput } from './ipadStageInput';
import { livePointer } from './interactiveLive';

const project = {
  selectedLayerId: 'stage',
  layers: [
    { id: 'stage', source: { effectSource: { interactiveScene: {} } } },
    { id: 'media', source: { effectSource: null } },
  ],
};

describe('iPad touches on an Interactive layer', () => {
  it('reach the named layer as its live pointer, a mode per tool and the force as strength', () => {
    const stop = onLiveInput((input) => routeIpadStageInput(input, project, 1000));
    receiveLiveInput({ type: 'studio_live_input', tool: 'vortex', targetLayerId: 'stage', from: 'pad',
      touches: [{ id: 1, x: 0.25, y: 0.5, force: 0.9 }, { id: 2, x: 0.75, y: 0.5 }], pencil: { x: 0.5, y: 0.1, pressure: 0.6, down: true } });
    stop();
    const pointers = livePointer('stage', 1000)!;
    expect(pointers).toHaveLength(3);
    expect(pointers[0]).toEqual({ id: 'ipad-pad-1', point: { x: 0.25, y: 0.5 }, strength: 0.9, mode: 'vortex' });
    expect(pointers[2]).toMatchObject({ id: 'ipad-pad-pencil', mode: 'vortex', strength: 0.6 });
    // Stale after the editor's freshness window: a dropped link lets go.
    expect(livePointer('stage', 1400)).toBeUndefined();
  });

  it('plays the selected Interactive layer with no target, and leaves other layers alone', () => {
    expect(routeIpadStageInput({ tool: 'bus', touches: [{ id: 1, x: 0.5, y: 0.5, vx: 0, vy: 0, force: 0.5, radius: 0.02 }] }, project, 2000)).toBe('stage');
    expect(livePointer('stage', 2000)![0].mode).toBe('push');
    expect(routeIpadStageInput({ tool: 'ink', targetLayerId: 'media', touches: [] }, project, 2000)).toBeUndefined();
    expect(routeIpadStageInput({ tool: 'ink', touches: [] }, { ...project, selectedLayerId: 'media' }, 2000)).toBeUndefined();
  });
});
