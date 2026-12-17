/**
 * What an AI client must not be able to do over MCP: run its pages with the
 * network, read files it was not given, cast what the agent blocklist keeps
 * off the output, slip commands into the Ableton bridge, or restructure the
 * show while Live-show lock is on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.hoisted(() => {
  const style = { setProperty: () => {} };
  const element = () => ({ style, setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, dataset: {} });
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { documentElement: element(), body: element(), head: element(), createElement: element, addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  });
});

const trials = vi.hoisted(() => [] as unknown[]);
vi.mock('../../renderer/js-animation', async (original) => ({
  ...(await original<typeof import('../../renderer/js-animation')>()),
  trialRunJSAnimation: vi.fn(async (js: unknown) => { trials.push(js); return []; }),
}));

import { project } from '../../stores/layers';
import { executeMcpTool } from '../mcpTools';
import { mcpPolicy, setLiveOutputOverrideForTest } from '../mcpPolicy';
import { jsAnimationWalled } from '../../renderer/js-animation';
import type { JSAnimationSource } from '../../types';

const call = (name: string, args: Record<string, unknown>) => executeMcpTool(name, args);
const json = (r: { text?: string }) => JSON.parse(r.text ?? '{}');
const layer = (id: string) => get(project).layers.find((l) => l.id === id)!;

beforeEach(() => {
  trials.length = 0;
  setLiveOutputOverrideForTest(false);
  mcpPolicy.set({ groups: ['observe', 'operate', 'author', 'hardware', 'presenter'], lockWhileLive: true });
});

describe('an agent’s sketches run walled', () => {
  it('checks and plays them in the walled session', async () => {
    const code = 'function setup(){ createCanvas(100, 100); }\nfunction draw(){ background(0); }';
    expect((await call('check_custom_code', { kind: 'p5', code })).isError).toBeFalsy();
    expect(trials).toHaveLength(1);
    expect(jsAnimationWalled(trials[0] as JSAnimationSource)).toBe(true);
    const r = await call('install_custom_code', { kind: 'p5', name: `Walled ${Date.now()}`, code, assignToLayerId: 'new' });
    expect(r.isError).toBeFalsy();
    const source = layer(json(r).layerId).source as unknown as { jsAnimation: JSAnimationSource };
    expect(jsAnimationWalled(source.jsAnimation)).toBe(true);
  });
});
