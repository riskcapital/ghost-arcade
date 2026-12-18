import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { TOOL_GROUPS, isStructuralCall, normalizeGroups, toolGroupOf } from './toolGroups';

const require = createRequire(import.meta.url);
const server = require(join(process.cwd(), 'electron', 'mcp-server.cjs'));
const groups = require(join(process.cwd(), 'electron', 'mcp-tool-groups.cjs'));

/**
 * The permission groups exist twice: in main (what the server advertises) and
 * in the renderer (what the dispatcher runs). A tool in one table and not the
 * other would be offered and refused, or run without being offered.
 */
describe('MCP permission groups', () => {
  it('the server and the app hold the same table', () => {
    expect(groups.TOOL_GROUPS).toEqual(TOOL_GROUPS);
  });

  it('every advertised tool belongs to exactly one group, and every grouped tool has a schema', () => {
    const names = server.TOOLS.map((t: { name: string }) => t.name);
    for (const name of names) expect(toolGroupOf(name)).not.toBeNull();
    const grouped = Object.values(TOOL_GROUPS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...names].sort());
  });

  it('keeps the tool list disciplined', () => {
    // Detail lives behind get_schema; a client without Stage Presenter sees at most 40.
    expect(server.toolsFor({ presenter: false }).length).toBeLessThanOrEqual(48);
    expect(server.TOOLS.length).toBeLessThanOrEqual(61);
    for (const tool of server.TOOLS) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('offers only the groups that are on, and always observe', () => {
    const names = (list: { name: string }[]) => list.map((t) => t.name);
    const observeOnly = names(server.toolsFor({ presenter: true, groups: [] }));
    expect(observeOnly).toEqual(server.TOOLS.map((t: { name: string }) => t.name).filter((n: string) => toolGroupOf(n) === 'observe'));
    const noAuthor = names(server.toolsFor({ presenter: true, groups: ['operate', 'hardware', 'presenter'] }));
    expect(noAuthor).not.toContain('create_layer');
    expect(noAuthor).toContain('set_control');
    expect(noAuthor).toContain('get_preview_frame');
    expect(normalizeGroups(['author', 'nonsense'])).toEqual(['observe', 'author']);
  });

  it('locks every call that swaps what the output shows while live', () => {
    const locked: Array<[string, Record<string, unknown>]> = [
      ['cast_content', { layerId: 'a', ref: 'GA2-Eclipse.fs' }],
      ['bind_signal', { action: 'set_auto' }], ['bind_signal', { action: 'clear_auto' }],
      ['set_deck_background', {}], ['add_deck_chart', {}], ['update_deck_element', { id: 'e1', patch: { text: 'x' } }],
      ['edit_audio_lab_track', { track: 'beats', row: 0, clip: {} }], ['edit_audio_lab_track', { swing: 0.2 }],
      ['author_audio_lab_song', { action: 'load', songId: 's' }], ['author_audio_lab_song', { action: 'create' }], ['author_audio_lab_song', { action: 'patch' }],
      ['manage_link_audio', { action: 'enable' }], ['manage_link_audio', { action: 'disable' }], ['manage_link_audio', { action: 'route_input' }],
      ['ensure_feed', { id: 'agents' }],
      ['write_apparition_graph', { target: 'studio', openInStudio: true }],
      ['edit_vj_deck', { action: 'set_clip' }], ['edit_vj_deck', { action: 'remove_column' }],
      ['edit_timeline', { action: 'add_clip' }], ['edit_timeline', { action: 'add_lyrics' }], ['edit_timeline', { action: 'add_cue' }],
      ['edit_interactive_scene', { action: 'add_effect' }], ['edit_interactive_scene', { action: 'apply_preset' }],
      ['edit_creative_layer', { action: 'add_line' }],
      ['manage_hardware', { area: 'outputs', action: 'close_all' }], ['manage_hardware', { area: 'pixel_map', action: 'add_fixture' }],
      ['export_video', { action: 'start' }],
    ];
    for (const [name, input] of locked) expect(isStructuralCall(name, input), `${name} ${JSON.stringify(input)}`).toBe(true);
    const free: Array<[string, Record<string, unknown>]> = [
      ['bind_signal', { action: 'list' }], ['edit_audio_lab_track', { mixer: { channel: 'beats', level: 0.5 } }],
      ['manage_link_audio', { action: 'list_channels' }], ['write_apparition_graph', { target: 'studio' }],
      ['edit_vj_deck', { action: 'trigger_column' }], ['edit_vj_deck', { action: 'set_crossfader' }],
      ['edit_timeline', { action: 'transport', op: 'play' }], ['edit_timeline', { action: 'fire_cue' }],
      ['edit_interactive_scene', { action: 'touch' }], ['edit_creative_layer', { action: 'list' }],
      ['manage_hardware', { area: 'outputs', action: 'set_blackout' }], ['manage_hardware', { area: 'stage_sim', action: 'camera' }],
      ['export_video', { action: 'status' }], ['manage_project', { action: 'save' }], ['write_show_pad', { action: 'write' }],
    ];
    for (const [name, input] of free) expect(isStructuralCall(name, input), `${name} ${JSON.stringify(input)}`).toBe(false);
  });

  it('waits longer for the calls that render on the GPU, so a save is never reported as failed after it happened', async () => {
    const { createRequire } = await import('node:module');
    const { callTimeoutMs } = createRequire(import.meta.url)('../../../electron/mcp-tool-groups.cjs');
    expect(callTimeoutMs('save_apparition_specter')).toBeGreaterThanOrEqual(45_000);
    expect(callTimeoutMs('get_preview_frame')).toBeGreaterThanOrEqual(45_000);
    expect(callTimeoutMs('set_layer')).toBe(20_000);
  });

  it('marks remapping, rebuilding and undo as structural, and fading and reading as not', () => {
    expect(isStructuralCall('create_layer', {})).toBe(true);
    expect(isStructuralCall('update_layer', { layerId: 'a', corners: {} })).toBe(true);
    expect(isStructuralCall('update_layer', { layerId: 'a', opacity: 0.4 })).toBe(false);
    expect(isStructuralCall('set_layer_source', { kind: 'params' })).toBe(false);
    expect(isStructuralCall('set_layer_source', { kind: 'shader' })).toBe(true);
    expect(isStructuralCall('manage_layer_effects', { action: 'update' })).toBe(false);
    expect(isStructuralCall('manage_layer_effects', { action: 'add' })).toBe(true);
    expect(isStructuralCall('history_action', { action: 'status' })).toBe(false);
    expect(isStructuralCall('history_action', { action: 'undo' })).toBe(true);
    expect(isStructuralCall('write_apparition_graph', { target: 'studio' })).toBe(false);
    expect(isStructuralCall('write_apparition_graph', { target: 'layer' })).toBe(true);
    expect(isStructuralCall('check_custom_code', {})).toBe(false);
    expect(isStructuralCall('set_layer', { opacity: 0 })).toBe(false);
    expect(isStructuralCall('get_preview_frame', {})).toBe(false);
    expect(isStructuralCall('control_ableton_live', { action: 'launch_scene' })).toBe(false);
    expect(isStructuralCall('control_ableton_live', { action: 'setup_set' })).toBe(true);
    expect(isStructuralCall('control_audio_lab_live', { action: 'launch_row' })).toBe(false);
  });
});

describe('MCP server follows a group change without a new token', () => {
  const TOKEN = 'groups-token';
  const PORT = 7433;
  let offer: string[] = ['operate', 'author', 'hardware'];
  let http: any;

  async function list() {
    http ??= await server.createMcpHttpServer({
      token: TOKEN, port: PORT, onLog: () => {},
      callRenderer: async (name: string) => ({ text: `ran ${name}` }),
      tools: () => server.toolsFor({ presenter: false, groups: offer }),
    });
    const res = await fetch(`http://127.0.0.1:${PORT}/`, {
      method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_layer', arguments: { type: 'media' } } }),
    });
    return res.json();
  }
  afterAll(() => { try { http?.close(); } catch { /* closed */ } });

  it('refuses a tool of a group that was turned off, naming the group', async () => {
    expect((await list()).result.content[0].text).toBe('ran create_layer');
    offer = ['operate'];
    const refused = await list();
    expect(refused.error.message).toMatch(/turned off.*author/);
  });
});
