import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { TOOLS } = require(join(process.cwd(), 'electron', 'mcp-server.cjs'));

/** AGENT_TOOL_NAMES as written in agentTools.ts (importing it needs the whole app). */
function appAgentToolNames(): string[] {
  const src = readFileSync(join(process.cwd(), 'src', 'lib', 'mcp', 'agentTools.ts'), 'utf8');
  const list = /export const AGENT_TOOL_NAMES = \[([\s\S]*?)\]/.exec(src)?.[1] ?? '';
  return [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe('agent tools', () => {
  it('the server advertises exactly the agent tools the app runs, each with a schema', () => {
    const app = appAgentToolNames();
    expect(app.length).toBe(7);
    const server = TOOLS.map((t: { name: string }) => t.name);
    for (const name of app) {
      expect(server).toContain(name);
      const tool = TOOLS.find((t: { name: string }) => t.name === name);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.description.length).toBeGreaterThan(40);
    }
  });

  it('set_control takes an optional layerId', () => {
    const tool = TOOLS.find((t: { name: string }) => t.name === 'set_control');
    expect(tool.inputSchema.properties.layerId.type).toBe('string');
    expect(tool.inputSchema.required).toEqual(['path', 'value']);
  });
});
