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

import { project } from '../../stores/layers';
import { setHistoryCallback } from '../../stores/historyHooks';
import { vjClipLauncher } from '../../stores/vjClipLauncher';
import { showTimeline } from '../../stores/showTimeline';
import { cueList } from '../../show/cueList';
import { executeMcpTool } from '../mcpTools';
import { mcpPolicy, setLiveOutputOverrideForTest } from '../mcpPolicy';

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

describe('VJ decks', () => {
  it('puts a mapping layer in a cell and takes it back from the journal', async () => {
    const { layerId } = json(await call('create_layer', { type: 'color' }));
    const r = await call('edit_vj_deck', { action: 'set_clip', deck: 'A', layer: 0, column: 1, source: { kind: 'layer', layerId } });
    expect(r.isError).toBeFalsy();
    expect(get(vjClipLauncher).clipGrid[0][1]?.type).toBe('color');
    expect((await call('history_action', { action: 'undo', scope: 'journal' })).isError).toBeFalsy();
    expect(get(vjClipLauncher).clipGrid[0][1]).toBeNull();
    expect((await call('history_action', { action: 'redo', scope: 'journal' })).isError).toBeFalsy();
    expect(get(vjClipLauncher).clipGrid[0][1]?.type).toBe('color');
  });

  it('puts a Map Blocks look in a cell with its own wall, and checks its settings', async () => {
    const look = (await import('../../forge/mapBlocks')).MAP_BLOCKS_LOOKS.find((l) => l.featured)!;
    const r = await call('edit_vj_deck', { action: 'set_clip', deck: 'B', layer: 1, column: 2, source: { kind: 'map-blocks', look: look.id, params: { depth: 1.8, cols: 12 } } });
    expect(r.isError).toBeFalsy();
    expect(json(r).clip).toEqual({ name: look.label, type: 'map-blocks' });
    const clip = get(vjClipLauncher).bankBClipGrid[1][2]!;
    expect(clip).toMatchObject({ type: 'map-blocks', mapBlocksLookId: look.id });
    expect(clip.mapBlocksContent).toMatchObject({ look: look.id, depth: 1.8, cols: 12, facadeLayerId: null, revealLayerId: null });
    // The same look again is its own copy.
    await call('edit_vj_deck', { action: 'set_clip', deck: 'B', layer: 1, column: 3, source: { kind: 'map-blocks', look: look.id } });
    expect(get(vjClipLauncher).bankBClipGrid[1][3]!.mapBlocksContent).not.toBe(clip.mapBlocksContent);
    expect(get(vjClipLauncher).bankBClipGrid[1][3]!.mapBlocksContent!.depth).not.toBe(1.8);
    expect(json(await call('edit_vj_deck', { action: 'list', deck: 'B' })).grid[1].clips).toContainEqual({ column: 2, name: look.label, type: 'map-blocks' });
    expect((await call('edit_vj_deck', { action: 'set_clip', layer: 0, column: 0, source: { kind: 'map-blocks', look: 'no-such-look' } })).text).toMatch(/No Map Blocks look/);
    expect((await call('edit_vj_deck', { action: 'set_clip', layer: 0, column: 0, source: { kind: 'map-blocks', look: look.id, params: { depth: 40 } } })).isError).toBe(true);
    expect((await call('edit_vj_deck', { action: 'set_clip', layer: 0, column: 0, source: { kind: 'map-blocks', look: look.id, params: { wobble: 1 } } })).isError).toBe(true);
    expect((await call('history_action', { action: 'undo', scope: 'journal' })).isError).toBeFalsy();
    expect(get(vjClipLauncher).bankBClipGrid[1][3]).toBeNull();
  });

  it('snapshots a Map Blocks layer into a cell', async () => {
    const { layerId } = json(await call('create_layer', { type: 'map-blocks', name: 'Wall' }));
    const r = await call('edit_vj_deck', { action: 'set_clip', layer: 0, column: 3, source: { kind: 'layer', layerId } });
    expect(r.isError).toBeFalsy();
    const clip = get(vjClipLauncher).clipGrid[0][3]!;
    expect(clip).toMatchObject({ type: 'map-blocks', sourceLayerId: layerId });
    expect(clip.mapBlocksContent).not.toBe(layer(layerId).mapBlocksContent);
  });

  it('refuses cells outside the grid and strobing shaders', async () => {
    expect((await call('edit_vj_deck', { action: 'set_clip', layer: 99, column: 0, source: { kind: 'shader', ref: 'GA2-Eclipse.fs' } })).isError).toBe(true);
    const strobe = await call('edit_vj_deck', { action: 'set_clip', layer: 0, column: 0, source: { kind: 'shader', ref: 'StrobeFlash.fs' } });
    expect(strobe.text).toMatch(/strobe/i);
    expect((await call('edit_vj_deck', { action: 'set_crossfader', value: 3 })).isError).toBe(true);
  });
});

describe('Timeline', () => {
  it('adds a row, a Map Blocks clip and lyric lines, each one undo step', async () => {
    const blocks = json(await call('create_layer', { type: 'map-blocks' })).layerId;
    const text = json(await call('create_layer', { type: 'text' })).layerId;
    const row = json(await call('edit_timeline', { action: 'add_track', layerId: blocks })).trackId;
    const look = (await import('../../forge/mapBlocks')).MAP_BLOCKS_LOOKS[0].id;
    record.mockReset();
    const clip = await call('edit_timeline', { action: 'add_clip', trackId: row, media: { kind: 'map-blocks', look }, start: 2, duration: 8, fadeIn: 0.5 });
    expect(clip.isError).toBeFalsy();
    expect(record).toHaveBeenCalledTimes(1);
    const textRow = json(await call('edit_timeline', { action: 'add_track', layerId: text })).trackId;
    const lyrics = await call('edit_timeline', { action: 'add_lyrics', trackId: textRow, lrc: '[00:01.00]Hold the line\n[00:04.50]Let it glow\n' });
    expect(json(lyrics).lines).toBe(2);
    const t = get(showTimeline).layerTracks.find((x) => x.id === textRow)!;
    expect(t.clips.map((c) => c.media.text)).toEqual(['Hold the line', 'Let it glow']);
    expect((await call('edit_timeline', { action: 'add_lyrics', trackId: row, lrc: '[00:01.00]x' })).text).toMatch(/Text layer/);
  });

  it('refuses a clip of the wrong kind or time, and a bad keyframe', async () => {
    const media = json(await call('create_layer', { type: 'media' })).layerId;
    const row = json(await call('edit_timeline', { action: 'add_track', layerId: media })).trackId;
    expect((await call('edit_timeline', { action: 'add_clip', trackId: row, media: { kind: 'map-blocks', look: 'x' }, start: 0 })).isError).toBe(true);
    expect((await call('edit_timeline', { action: 'add_clip', trackId: row, media: { kind: 'shader', ref: 'GA2-Eclipse.fs' }, start: -4 })).isError).toBe(true);
    expect((await call('edit_timeline', { action: 'set_keyframe', layerId: media, param: 'layer:opacity', time: 1, value: 7 })).isError).toBe(true);
    expect((await call('edit_timeline', { action: 'set_keyframe', layerId: media, param: 'layer:opacity', time: 1, value: 0.5 })).isError).toBeFalsy();
  });

  it('adds a cue with safe actions only, and the journal takes it back', async () => {
    expect((await call('edit_timeline', { action: 'add_cue', name: 'Bad', cueActions: [{ kind: 'projector' }] })).isError).toBe(true);
    const before = get(cueList).cues.length;
    const cue = await call('edit_timeline', { action: 'add_cue', name: 'Drop', cueActions: [{ kind: 'blackout', on: false }] });
    expect(cue.isError).toBeFalsy();
    expect(get(cueList).cues.length).toBe(before + 1);
    await call('history_action', { action: 'undo', scope: 'journal' });
    expect(get(cueList).cues.length).toBe(before);
  });
});

describe('Interactive', () => {
  it('creates a layer, adds an object and a fire effect that reacts to it', async () => {
    const r = await call('create_layer', { type: 'interactive', name: 'Wall' });
    expect(r.isError).toBeFalsy();
    const { layerId } = json(r);
    const obj = await call('edit_interactive_scene', { layerId, action: 'add_object', role: 'burns', points: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.6 }, { x: 0.2, y: 0.6 }] });
    expect(obj.isError).toBeFalsy();
    const objectId = json(obj).objectId;
    record.mockReset();
    const fx = await call('edit_interactive_scene', { layerId, action: 'add_effect', kind: 'fire', reactsTo: [objectId] });
    expect(fx.isError).toBeFalsy();
    expect(record).toHaveBeenCalledTimes(1);
    expect(json(fx).reactsTo).toEqual([objectId]);
    const scene = layer(layerId).source?.effectSource?.interactiveScene as { effects: Array<{ kind: string }> };
    expect(scene.effects.some((e) => e.kind === 'fire')).toBe(true);
    expect((await call('edit_interactive_scene', { layerId, action: 'add_effect', kind: 'fire', params: { nope: 1 } })).isError).toBe(true);
    expect((await call('edit_interactive_scene', { layerId, action: 'add_object', points: [{ x: 2, y: 0 }] })).isError).toBe(true);
    expect((await call('edit_interactive_scene', { layerId, action: 'touch', point: { x: 0.4, y: 0.4 }, mode: 'ignite' })).isError).toBeFalsy();
  });
});

describe('Creative layers', () => {
  it('draws a lit line and refuses an unknown stroke', async () => {
    const { layerId } = json(await call('create_layer', { type: 'lines' }));
    const r = await call('edit_creative_layer', { layerId, action: 'add_line', points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], stroke: { type: 'neon', color: '#33ccff', width: 4 }, look3d: 'neon-glass' });
    expect(r.isError).toBeFalsy();
    expect(layer(layerId).linesContent?.elements.some((e) => e.look3d === 'neon-glass')).toBe(true);
    expect((await call('edit_creative_layer', { layerId, action: 'add_line', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], stroke: { type: 'zigzag' } })).isError).toBe(true);
  });

  it('refuses SVG with scripts', async () => {
    const { layerId } = json(await call('create_layer', { type: 'svg' }));
    const r = await call('edit_creative_layer', { layerId, action: 'set_source', svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>' });
    expect(r.text).toMatch(/scripts/);
  });
});

describe('Hardware and production', () => {
  it('keeps pixel map fixtures on the local network', async () => {
    expect((await call('manage_hardware', { area: 'pixel_map', action: 'add_fixture', address: '8.8.8.8' })).isError).toBe(true);
    const ok = await call('manage_hardware', { area: 'pixel_map', action: 'add_fixture', address: '192.168.1.50', pixelCount: 60 });
    expect(ok.isError).toBeFalsy();
    expect(get(project).pixelMap?.fixtures.some((f) => f.address === '192.168.1.50')).toBe(true);
  });

  it('refuses a render with bad settings, and while live with the lock on', async () => {
    expect((await call('export_video', { action: 'start', fps: 31 })).isError).toBe(true);
    expect((await call('export_video', { action: 'start', width: 99999 })).isError).toBe(true);
    setLiveOutputOverrideForTest(true);
    expect((await call('export_video', { action: 'start' })).text).toMatch(/live/);
    expect((await call('export_video', { action: 'status' })).isError).toBeFalsy();
  });

  it('writes a Show Pad and fixes what does not fit', async () => {
    const r = await call('write_show_pad', { action: 'write', pad: { name: 'Gig', columns: 8, rows: 4, items: [
      { kind: 'fader', x: 0, y: 0, w: 1, h: 3, label: 'Master', color: 'coral', path: 'vj:master:opacity' },
      { kind: 'button', x: 99, y: 0, w: 1, h: 1, label: 'Bad', color: 'blue', path: 'not a path' },
    ] } });
    expect(r.isError).toBeFalsy();
    const pads = json(await call('write_show_pad', { action: 'list' })).pads;
    expect(pads.some((p: { name: string }) => p.name === 'Gig')).toBe(true);
  });

  it('will not save a project that has never been saved', async () => {
    expect((await call('manage_project', { action: 'save' })).isError).toBe(true);
  });
});
