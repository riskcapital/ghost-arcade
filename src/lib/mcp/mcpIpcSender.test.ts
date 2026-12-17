/** The MCP server's controls and its token answer only the main editor (electron/ipc/app.cjs). */
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const handlers = new Map<string, (...args: unknown[]) => unknown>();
const ipcMain = {
  handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
  on: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
};
// app.cjs takes ipcMain from 'electron': hand it this one.
require.cache[require.resolve('electron')] = { exports: { app: {}, BrowserWindow: {}, ipcMain, screen: {}, shell: {} } } as never;
const { register } = require(path.join(process.cwd(), 'electron/ipc/app.cjs'));

const editor = { id: 1 };
const output = { id: 2 };
const startMcpServer = vi.fn(async () => ({ ok: true }));
const stopMcpServer = vi.fn();
const setMcpOffer = vi.fn(() => ({ ok: true }));
const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
const ctx = new Proxy({
  mainWindow: { isDestroyed: () => false, webContents: editor },
  mcpServer: {}, mcpPort: 7777, mcpToken: 'secret-token', mcpPending: pending,
  startMcpServer, stopMcpServer, setMcpOffer,
}, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : (() => undefined)) });
register(ctx);
const call = (name: string, sender: object, args: unknown = {}) => handlers.get(name)!({ sender }, args);

describe('MCP IPC', () => {
  it('refuses another window: no token, no start, stop or offer', async () => {
    for (const name of ['mcp_status', 'mcp_start', 'mcp_stop', 'mcp_set_offer']) {
      await expect(Promise.resolve().then(() => call(name, output)), name).rejects.toThrow(/main editor/);
    }
    expect(startMcpServer).not.toHaveBeenCalled();
    expect(stopMcpServer).not.toHaveBeenCalled();
    expect(setMcpOffer).not.toHaveBeenCalled();
  });

  it('answers the editor', async () => {
    expect(await call('mcp_status', editor)).toMatchObject({ token: 'secret-token', port: 7777 });
    await call('mcp_start', editor, { port: 7777 });
    expect(startMcpServer).toHaveBeenCalledTimes(1);
  });

  it('takes tool results only from the editor', () => {
    const resolve = vi.fn();
    pending.set('c1', { resolve, reject: vi.fn(), timer: setTimeout(() => {}, 0) });
    call('mcp-tool-result', output, { callId: 'c1', result: { text: 'forged' } });
    expect(resolve).not.toHaveBeenCalled();
    call('mcp-tool-result', editor, { callId: 'c1', result: { text: 'real' } });
    expect(resolve).toHaveBeenCalledWith({ text: 'real' });
  });
});
