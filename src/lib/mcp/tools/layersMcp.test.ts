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

import { project } from '../../stores/layers';
import { setHistoryCallback } from '../../stores/historyHooks';
import { executeMcpTool } from '../mcpTools';
import { mcpPolicy, setLiveOutputOverrideForTest } from '../mcpPolicy';
import { mcpAudit } from '../mcpAudit';

const record = vi.fn();
const call = (name: string, args: Record<string, unknown>) => executeMcpTool(name, args);
const json = (r: { text?: string }) => JSON.parse(r.text ?? '{}');
const layer = (id: string) => get(project).layers.find((l) => l.id === id)!;

beforeEach(() => {
  record.mockReset();
  setHistoryCallback(record);
  setLiveOutputOverrideForTest(false);
  mcpPolicy.set({ groups: ['observe', 'operate', 'author', 'hardware', 'presenter'], lockWhileLive: true });
});

describe('create_layer and update_layer', () => {
  it('creates a mapped layer as one undo step', async () => {
    const r = await call('create_layer', {
      type: 'media', name: 'Left wall', opacity: 0.8, blendMode: 'screen',
      corners: { topLeft: { x: 0, y: 1 }, topRight: { x: 0.5, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 0.5, y: 0 } },
    });
    expect(r.isError).toBeFalsy();
    const { layerId } = json(r);
    expect(layer(layerId).corners.topRight).toEqual({ x: 0.5, y: 1 });
    expect(layer(layerId).blendMode).toBe('screen');
    expect(layer(layerId).opacity).toBe(0.8);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('refuses an out-of-range value and changes nothing', async () => {
    const before = get(project).layers.length;
    const r = await call('create_layer', { type: 'media', opacity: 3 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/opacity 3 is outside 0..1/);
    expect(get(project).layers.length).toBe(before);
    const { layerId } = json(await call('create_layer', { type: 'color' }));
    record.mockReset();
    const bad = await call('update_layer', { layerId, opacity: 0.5, corners: { topLeft: { x: 9, y: 0 } } });
    expect(bad.isError).toBe(true);
    expect(layer(layerId).opacity).toBe(1);
    expect(record).not.toHaveBeenCalled();
  });

  it('refuses unknown layer types and ids', async () => {
    expect((await call('create_layer', { type: 'hologram' })).isError).toBe(true);
    expect((await call('update_layer', { layerId: 'nope', opacity: 0.1 })).isError).toBe(true);
  });

  it('reorders top first and deletes', async () => {
    const a = json(await call('create_layer', { type: 'media', name: 'A' })).layerId;
    const b = json(await call('create_layer', { type: 'media', name: 'B' })).layerId;
    const ids = get(project).layers.map((l) => l.id);
    const order = [a, ...ids.filter((id) => id !== a)];
    expect((await call('reorder_layers', { order })).isError).toBeFalsy();
    expect(get(project).layers[0].id).toBe(a);
    expect((await call('reorder_layers', { order: [a] })).isError).toBe(true);
    expect((await call('delete_layer', { layerId: b })).isError).toBeFalsy();
    expect(get(project).layers.some((l) => l.id === b)).toBe(false);
  });
});

describe('set_layer_source, effects and signals', () => {
  it('sets a colour with range checks', async () => {
    const { layerId } = json(await call('create_layer', { type: 'color' }));
    expect((await call('set_layer_source', { layerId, kind: 'color', params: { hue: 200, lightness: 40 } })).isError).toBeFalsy();
    expect(layer(layerId).colorContent).toMatchObject({ hue: 200, lightness: 40 });
    const bad = await call('set_layer_source', { layerId, kind: 'color', params: { hue: 900 } });
    expect(bad.isError).toBe(true);
    expect(layer(layerId).colorContent?.hue).toBe(200);
  });

  it('adds, updates and removes an effect, refusing out-of-range params', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media' }));
    expect((await call('manage_layer_effects', { layerId, action: 'add', effectType: 'bloom', params: { amount: 99 } })).isError).toBe(true);
    expect(layer(layerId).effects).toHaveLength(0);
    const added = json(await call('manage_layer_effects', { layerId, action: 'add', effectType: 'bloom', params: { amount: 0.5 } })).added;
    expect(added.params.amount).toBe(0.5);
    expect((await call('manage_layer_effects', { layerId, action: 'update', effectId: added.id, enabled: false })).isError).toBeFalsy();
    expect(layer(layerId).effects[0].enabled).toBe(false);
    expect((await call('manage_layer_effects', { layerId, action: 'add', effectType: 'notAnEffect' })).isError).toBe(true);
    expect((await call('manage_layer_effects', { layerId, action: 'remove', effectId: added.id })).isError).toBeFalsy();
    expect(layer(layerId).effects).toHaveLength(0);
  });

  it('refuses a signal route to a source or target that does not exist', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media' }));
    const r = await call('bind_signal', { action: 'set', source: 'nonsense', targetPath: 'opacity', layerId });
    expect(r.isError).toBe(true);
    const r2 = await call('bind_signal', { action: 'set', source: 'audio:bass', targetPath: 'no.such.key', layerId });
    expect(r2.isError).toBe(true);
  });
});

describe('the dispatcher', () => {
  it('refuses structural edits while live with the lock on, and lets live operation through', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media' }));
    setLiveOutputOverrideForTest(true);
    const refused = await call('create_layer', { type: 'media' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/live/);
    expect((await call('update_layer', { layerId, corners: { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 } } })).isError).toBe(true);
    expect((await call('update_layer', { layerId, opacity: 0.3 })).isError).toBeFalsy();
    expect(layer(layerId).opacity).toBe(0.3);
    mcpPolicy.update((p) => ({ ...p, lockWhileLive: false }));
    expect((await call('create_layer', { type: 'media' })).isError).toBeFalsy();
  });

  it('refuses a tool whose group is off, and records every call in the audit log', async () => {
    mcpPolicy.update((p) => ({ ...p, groups: ['observe', 'operate'] }));
    const r = await call('create_layer', { type: 'media' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/author group off/);
    const latest = get(mcpAudit)[0];
    expect(latest).toMatchObject({ name: 'create_layer', group: 'author', ok: false });
  });

  it('turns a handler that throws into a tool error', async () => {
    const r = await call('update_layer', { layerId: { toString() { throw new Error('boom'); } } });
    expect(r.isError).toBe(true);
  });
});
