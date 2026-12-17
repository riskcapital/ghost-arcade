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
    expect(server.toolsFor({ presenter: false }).length).toBeLessThanOrEqual(40);
    expect(server.TOOLS.length).toBeLessThanOrEqual(52);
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
