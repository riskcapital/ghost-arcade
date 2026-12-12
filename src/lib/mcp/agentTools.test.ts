import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The project store reads its settings and the page when it loads.
vi.hoisted(() => {
  const style = { setProperty: () => {} };
  const element = () => ({ style, setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, dataset: {} });
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { documentElement: element(), body: element(), head: element(), createElement: element, addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  });
});
const hub = vi.hoisted(() => ({ state: null as any, set: null as any }));
vi.mock('../datahub/store', async (original) => ({
  ...(await original<object>()),
  getDataHubState: async () => hub.state,
  setDataFeeds: async (feeds: unknown, enabled: boolean) => { hub.set = { feeds, enabled }; return { feeds: 1, signals: 1 }; },
}));

import { project } from '../stores/layers';
import { setHistoryCallback } from '../stores/historyHooks';
import { createWLEDEffect, latchedEffect } from '../wled/effects';
import { executeAgentTool } from './agentTools';

const strip = (id: string) => ({ id, name: id, ipAddr: '127.0.0.1', enabled: true, ledCount: 4 } as never);
const effects = () => (get(project).wledEffects ?? []).map((e) => [e.id, e.active]);
const record = vi.fn();
let n = 0;

beforeEach(() => {
  record.mockReset();
  setHistoryCallback(record);
  hub.state = { enabled: true, config: [] };
  hub.set = null;
  n += 1;
});

describe('set_led', () => {
  it('runs one effect per strip, keeps the operator\'s latched, and adds no undo steps', async () => {
    const [a, b] = [`a${n}`, `b${n}`];
    project.addWLEDController(strip(a));
    project.addWLEDController(strip(b));
    const mine = { ...createWLEDEffect('aurora'), id: 'mine' };
    project.addWLEDEffect(mine);
    project.updateWLEDEffect('mine', { active: true });
    await new Promise((r) => setTimeout(r, 700)); // the operator's own step commits
    record.mockReset();

    await executeAgentTool('set_led', { controllerId: a, pattern: 'aurora', color: '#ff0000' });
    await executeAgentTool('set_led', { controllerId: b, pattern: 'wave' });
    await executeAgentTool('set_led', { controllerId: a, speed: 0.3 });
    expect(effects()).toEqual([['mine', true], [`agent-fx-${a}`, true], [`agent-fx-${b}`, true]]);
    expect(latchedEffect(get(project).wledEffects!)?.id).toBe('mine');
    expect(get(project).wledEffects!.find((e) => e.id === `agent-fx-${a}`)?.colorSource).toBe('custom');
    // The strip keeps the source the operator chose.
    expect(get(project).wledControllers!.find((c) => c.id === a)?.ledSource).toBeUndefined();

    await new Promise((r) => setTimeout(r, 700));
    expect(record).not.toHaveBeenCalled();
    project.updateWLEDEffect('mine', { active: false });
  });
});

describe('ensure_feed', () => {
  const ask = (id: string) => executeAgentTool('ensure_feed', { id, url: 'ws://127.0.0.1:9000/', fields: ['mood'] });

  it('never replaces a feed the operator made', async () => {
    hub.state.config = [{ id: 'weather', type: 'weather:open-meteo', config: {} }];
    const r = await ask('weather');
    expect(r.isError).toBe(true);
    expect(hub.set).toBeNull();
  });

  it('updates its own feed, keeps the others, and leaves the feeds switched off', async () => {
    const own = { id: 'agents', type: 'ws:stream', enabled: false, config: { agentFeed: true } };
    hub.state = { enabled: false, config: [{ id: 'weather', type: 'x', config: {} }, own] };
    expect((await ask('agents')).isError).toBeFalsy();
    expect(hub.set.enabled).toBe(false);
    expect(hub.set.feeds.map((f: any) => [f.id, f.enabled])).toEqual([['weather', undefined], ['agents', false]]);
    expect(hub.set.feeds[1].config.agentFeed).toBe(true);
  });

  it('takes over the same stream registered before feeds were marked', async () => {
    hub.state.config = [{ id: 'agents', type: 'ws:stream', config: { url: 'ws://127.0.0.1:9000/' } }];
    expect((await ask('agents')).isError).toBeFalsy();
    expect(hub.set.feeds).toHaveLength(1);
  });

  it('changes nothing when the feeds cannot be read', async () => {
    hub.state = null;
    expect((await ask('agents')).isError).toBe(true);
    expect(hub.set).toBeNull();
  });
});

describe('cast_content', () => {
  it('refuses strobes and layers that draw their own content', async () => {
    const id = project.addLayer('Wall', 'media');
    const text = project.addLayer('Title', 'text');
    expect((await executeAgentTool('cast_content', { layerId: id, ref: 'StrobeFlash.fs' })).text).toMatch(/strobes/);
    expect((await executeAgentTool('cast_content', { layerId: text, ref: 'GA2-Eclipse.fs' })).isError).toBe(true);
  });
});
