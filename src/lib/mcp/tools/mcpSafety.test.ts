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
import { mediaLibrary } from '../../stores/media';
import { shaderLibrary } from '../../stores/shaderLibrary';
import { executeMcpTool } from '../mcpTools';
import { mcpPolicy, setLiveOutputOverrideForTest } from '../mcpPolicy';
import { jsAnimationWalled } from '../../renderer/js-animation';
import { MAP_BLOCKS_LOOKS } from '../../forge/mapBlocks';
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

describe('media an agent can place', () => {
  it('is what the person imported, never any file on the computer', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media', name: 'Media' }));
    for (const ref of ['/Users/someone/Desktop/passport.jpg', 'C:\\Users\\someone\\secret.png', '/etc/hosts.png']) {
      const r = await call('set_layer_source', { layerId, kind: 'media', ref });
      expect(r.isError, ref).toBe(true);
    }
    expect(layer(layerId).source).toBeFalsy();
    mediaLibrary.addItem({ id: 'clip-1', name: 'Clip one', type: 'image', src: 'file:///Users/me/Pictures/still.png', _assetRef: { kind: 'local-file', originalPath: '/Users/me/Pictures/still.png', name: 'still.png' } } as never);
    const placed = await call('set_layer_source', { layerId, kind: 'media', ref: 'clip-1' });
    expect(placed.isError, placed.text).toBeFalsy();
    expect(layer(layerId).source?.name).toBe('Clip one');
    // An imported file by its own path is the same item.
    expect((await call('set_layer_source', { layerId, kind: 'media', ref: '/Users/me/Pictures/still.png' })).isError).toBeFalsy();
  });
});

describe('shaders an agent can cast', () => {
  it('refuses the ones that strobe on every path, with or without a folder or backslashes', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media', name: 'Strobe check' }));
    for (const ref of ['stage-strobe.fs', 'DM-Strobe.fs', 'effects/strobeflash.fs', 'effects\\stage-strobe.fs', '..\\stage-strobe.fs']) {
      const r = await call('set_layer_source', { layerId, kind: 'shader', ref });
      expect(r.isError, ref).toBe(true);
      expect(r.text, ref).toMatch(/strobes|ISF file name/);
    }
    expect(layer(layerId).source).toBeFalsy();
  });
});

describe('a params call', () => {
  it('changes values only, never the Map Blocks look (a look swap is structural)', async () => {
    const { layerId } = json(await call('create_layer', { type: 'map-blocks', name: 'Blocks' }));
    const before = layer(layerId).mapBlocksContent?.look;
    const other = MAP_BLOCKS_LOOKS.find((l) => l.id !== before)!.id;
    const r = await call('set_layer_source', { layerId, kind: 'params', ref: other, params: { facadeMix: 0.25 } });
    expect(r.isError, r.text).toBeFalsy();
    expect(layer(layerId).mapBlocksContent?.look).toBe(before);
    expect(layer(layerId).mapBlocksContent?.facadeMix).toBe(0.25);
  });
});

describe('a fresh mesh from an agent', () => {
  it('starts as the app starts one: row 0 at the top, and keeps bezier', async () => {
    const { layerId } = json(await call('create_layer', { type: 'media', name: 'Mesh' }));
    setLiveOutputOverrideForTest(false);
    const r = await call('update_layer', { layerId, warpMode: 'mesh', meshGrid: { rows: 3, cols: 2, bezier: true } });
    expect(r.isError, r.text).toBeFalsy();
    const grid = layer(layerId).meshGrid!;
    expect(grid.points[0][0]).toEqual({ x: 0, y: 1 });
    expect(grid.points[2][1]).toEqual({ x: 1, y: 0 });
    expect(grid.bezier).toBe(true);
  });
});

describe('installing an agent’s code', () => {
  it('never overwrites the person’s own code', async () => {
    const code = 'function setup(){ createCanvas(100, 100); }';
    shaderLibrary.addShader({ name: 'Mine', description: '', type: 'p5js', code: '<!-- mine -->', tags: ['user-added'], source: 'user' } as never);
    const r = await call('install_custom_code', { kind: 'p5', name: 'Mine', code, overwrite: true });
    expect(r.isError).toBe(true);
    expect(get(shaderLibrary).shaders.find((x) => x.name === 'Mine')!.code).toBe('<!-- mine -->');
    // One an agent installed can be replaced.
    expect((await call('install_custom_code', { kind: 'p5', name: 'Agent one', code })).isError).toBeFalsy();
    expect((await call('install_custom_code', { kind: 'p5', name: 'Agent one', code: code + ' // v2', overwrite: true })).isError).toBeFalsy();
  });
});
