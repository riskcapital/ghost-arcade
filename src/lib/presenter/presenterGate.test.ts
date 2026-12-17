import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { TOOLS, DECK_TOOL_NAMES, toolsFor } = require(join(process.cwd(), 'electron', 'mcp-server.cjs'));

/** DECK_MCP_TOOL_NAMES as written in deckMcp.ts (importing it needs the whole app). */
function appDeckToolNames(): string[] {
  const src = readFileSync(join(process.cwd(), 'src', 'lib', 'presenter', 'deckMcp.ts'), 'utf8');
  const list = /export const DECK_MCP_TOOL_NAMES = \[([\s\S]*?)\]/.exec(src)?.[1] ?? '';
  return [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe('Stage Presenter gate for AI clients', () => {
  it('the server knows the same deck tools the app runs', () => {
    const app = appDeckToolNames();
    expect(app.length).toBeGreaterThan(5);
    expect([...DECK_TOOL_NAMES].sort()).toEqual([...app].sort());
  });

  it('offers the deck tools only with Stage Presenter on', () => {
    const names = (list: { name: string }[]) => list.map((t) => t.name);
    expect(names(toolsFor({ presenter: true }))).toEqual(names(TOOLS));
    const off = names(toolsFor({ presenter: false }));
    const app = appDeckToolNames();
    expect(off.slice(0, 13)).toEqual(['get_state', 'list_controls', 'set_control', 'read_control', 'get_output_frame',
      'list_surfaces', 'list_content', 'set_layer', 'cast_content', 'set_led', 'get_signals', 'ensure_feed', 'play_audio_lab']);
    expect(off.length).toBe(TOOLS.length - app.length);
    for (const name of appDeckToolNames()) expect(off).not.toContain(name);
  });
});
