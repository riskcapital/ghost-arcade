import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DECK_MCP_TOOL_NAMES } from './deckMcp';
import { executeMcpTool } from '../mcp/mcpTools';

const require = createRequire(import.meta.url);
const { TOOLS, DECK_TOOL_NAMES, toolsFor } = require(join(process.cwd(), 'electron', 'mcp-server.cjs'));

describe('Stage Presenter gate for AI clients', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('the server knows the same deck tools the app runs', () => {
    expect([...DECK_TOOL_NAMES].sort()).toEqual([...DECK_MCP_TOOL_NAMES].sort());
  });

  it('offers the deck tools only with Stage Presenter on', () => {
    const names = (list: { name: string }[]) => list.map((t) => t.name);
    expect(names(toolsFor({ presenter: true }))).toEqual(names(TOOLS));
    const off = names(toolsFor({ presenter: false }));
    expect(off).toEqual(['get_state', 'list_controls', 'set_control', 'read_control', 'get_output_frame']);
    for (const name of DECK_MCP_TOOL_NAMES) expect(off).not.toContain(name);
  });

  it('refuses a deck tool in a build without Stage Presenter', async () => {
    vi.stubEnv('VITE_FLAVOR', '');
    vi.stubEnv('VITE_PRESENTER', '');
    const res = await executeMcpTool('list_decks', {});
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Unknown tool/);
  });
});
