import { describe, expect, it, vi } from 'vitest';

// The status module imports the live stores; the pure function is what is tested.
vi.mock('../../stores/settings', () => ({ settings: { subscribe: () => () => {} } }));
vi.mock('../../stores/layers', () => ({ project: { subscribe: () => () => {} } }));
vi.mock('../../stores/liveOutput', () => ({ liveOutput: { subscribe: () => () => {} } }));
vi.mock('../../outputs/outputsLive', () => ({ outputsPillState: { subscribe: () => () => {} } }));
vi.mock('../../video/videoDecodeHealth', () => ({ videoDecodeHealth: { subscribe: () => () => {} }, decodeBadge: () => null }));
vi.mock('../../sync/abletonLink', () => ({ abletonLink: { subscribe: () => () => {} } }));
vi.mock('../../midi/midiStore', () => ({ midiStore: { subscribe: () => () => {} } }));
vi.mock('../../osc/oscStore', () => ({ oscStore: { subscribe: () => () => {} } }));
vi.mock('../../keyboard/keyboardStore', () => ({ keyboardStore: { subscribe: () => () => {} } }));
vi.mock('../../stores/mediaPipe', () => ({ mediaPipeStore: { subscribe: () => () => {} } }));
vi.mock('../../kinect/kinectBus', () => ({ kinectLive: { subscribe: () => () => {} } }));
vi.mock('../../dmx/dmxStore', () => ({ dmxStore: { subscribe: () => () => {} } }));
vi.mock('../../show/projectors', () => ({ projectors: { subscribe: () => () => {} } }));
vi.mock('../../show/scheduler', () => ({ showSchedule: { subscribe: () => () => {} } }));
vi.mock('../../show/showStartup', () => ({ showStartupInfo: { subscribe: () => () => {} } }));
vi.mock('../../mcp/mcpStore', () => ({ mcpStore: { subscribe: () => () => {} } }));
vi.mock('../../stores/updateChecker', () => ({ updateInfo: { subscribe: () => () => {} } }));
vi.mock('../../addons/addonAccess', () => ({ addonsStatus: { subscribe: () => () => {} } }));

import { computeSectionStatus, type StatusInputs } from './sectionStatus';

const idle: StatusInputs = {
  outputs: { kind: 'idle', count: 0 },
  liveOutputMode: 'embedded',
  textureShareOn: false,
  laggingClips: 0,
  link: { enabled: false, peers: 0 },
  midi: { inputs: 0, clockIn: false, clockInRunning: false, clockOut: false },
  osc: { enabled: false, listening: false, error: false },
  keyboardOn: false,
  cameraRunning: false,
  kinectPolling: false,
  leds: { wledOn: 0, pixelMapOn: false },
  dmx: { enabled: false, listening: false, error: false },
  projectors: { total: 0, online: 0 },
  automation: { scheduleOn: false, installOn: false },
  mcp: { enabled: false, running: false, error: false },
  updateAvailable: false,
  addonsAttention: false,
};

describe('settings sidebar status', () => {
  it('shows nothing when nothing runs', () => {
    expect(computeSectionStatus(idle)).toEqual({});
  });

  it('marks live outputs, waiting displays, sharing and MCP', () => {
    expect(computeSectionStatus({ ...idle, outputs: { kind: 'live', count: 2 } })['output:display']?.tone).toBe('ok');
    expect(computeSectionStatus({ ...idle, outputs: { kind: 'missing', missing: 1 } })['output:display']?.tone).toBe('warn');
    expect(computeSectionStatus({ ...idle, textureShareOn: true })['output:sharing']?.tone).toBe('ok');
    expect(computeSectionStatus({ ...idle, mcp: { enabled: true, running: true, error: false } })['automation:ai']?.tone).toBe('ok');
    expect(computeSectionStatus({ ...idle, mcp: { enabled: true, running: false, error: true } })['automation:ai']?.tone).toBe('error');
  });

  it('counts MIDI inputs and online projectors', () => {
    expect(computeSectionStatus({ ...idle, midi: { ...idle.midi, inputs: 2 } })['controls:midi']).toMatchObject({ count: '2' });
    const pj = computeSectionStatus({ ...idle, projectors: { total: 2, online: 1 } })['lighting:projectors'];
    expect(pj).toMatchObject({ count: '1/2', tone: 'warn' });
  });

  it('flags lagging clips, add-on check-ins and updates', () => {
    expect(computeSectionStatus({ ...idle, laggingClips: 3 })['output:performance']).toMatchObject({ tone: 'warn', count: '3' });
    expect(computeSectionStatus({ ...idle, addonsAttention: true })['system:addons']?.tone).toBe('warn');
    expect(computeSectionStatus({ ...idle, updateAvailable: true })['system:diagnostics']?.tone).toBe('info');
  });

  it('shows sync only when a clock is in play', () => {
    expect(computeSectionStatus({ ...idle, link: { enabled: true, peers: 0 } })['controls:sync']?.tone).toBe('info');
    expect(computeSectionStatus({ ...idle, link: { enabled: true, peers: 1 } })['controls:sync']?.tone).toBe('ok');
  });
});
