import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createScriptHost } = require('../../../electron/datahub/script-host.cjs');

function rig(fetchJson: (url: string) => Promise<unknown>) {
  const listeners = new Map<string, (event: unknown, payload: unknown) => void>();
  const windows: Array<{ destroyed: boolean; inputs: unknown[]; id: number }> = [];
  class BrowserWindow {
    destroyed = false; inputs: unknown[] = []; id = windows.length + 1;
    webContents = { id: this.id, send: (_c: string, input: unknown) => this.inputs.push(input), setWindowOpenHandler() {}, on() {} };
    constructor() { windows.push(this); }
    on() {} loadURL() { return Promise.resolve(); } isDestroyed() { return this.destroyed; } destroy() { this.destroyed = true; }
  }
  const session = { fromPartition: () => ({ webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) };
  const ipcMain = { on: (ch: string, fn: (e: unknown, p: unknown) => void) => listeners.set(ch, fn) };
  const values: unknown[] = [];
  const errors: string[] = [];
  const host = createScriptHost({ BrowserWindow, session, ipcMain, preloadPath: '', fetchJson, onValues: (_id: string, v: unknown) => values.push(v), onError: (_id: string, m: string) => errors.push(m) });
  const reply = (win: number, v: unknown) => listeners.get('data-script-result')!({ sender: { id: win } }, v);
  return { host, windows, values, errors, reply };
}
const feed = (url: string) => ({ id: 'f', type: 'script:js', enabled: true, config: { code: 'x', url, intervalMs: 500 } });

afterEach(() => vi.useRealTimers());

describe('Data Hub script feeds with a slow URL', () => {
  it('a 3 s fetch at 500 ms cadence starts one fetch, an edited URL drops its stale reply, stop leaves nothing', async () => {
    vi.useFakeTimers();
    let fetches = 0;
    const r = rig(async (url) => { fetches++; await new Promise((res) => setTimeout(res, url === 'slow' ? 3000 : 10)); return { url }; });
    r.host.configure([feed('slow')]);
    await vi.advanceTimersByTimeAsync(2600);
    expect(fetches).toBe(1); // ticks while fetching are not admitted
    r.host.configure([feed('fast')]); // the URL is edited while the slow fetch is out
    await vi.advanceTimersByTimeAsync(600);
    // The slow reply for the old URL never reaches the script.
    expect(r.windows[0].inputs.every((i) => (i as { json: { url: string } }).json.url !== 'slow')).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.windows[0].inputs.some((i) => (i as { json: { url: string } }).json.url === 'fast')).toBe(true);
    r.host.stop();
    expect(r.windows.every((w) => w.destroyed)).toBe(true);
    const before = r.windows[0].inputs.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.windows[0].inputs.length).toBe(before);
    expect(r.errors).toEqual([]);
  });
});
