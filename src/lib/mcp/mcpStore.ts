import { writable, get } from 'svelte/store';
import { presenterFeatureEnabled } from '../features';
import { executeMcpTool } from './mcpTools';
import { mcpPolicy } from './mcpPolicy';

/**
 * Enable/disable for the MCP server, and the bridge that answers tool calls.
 *
 * Off by default and never auto-enabled. An open port that can black out the
 * output mid-show is not something to switch on for someone because it might
 * be convenient; it should be a decision they made.
 */

const STORAGE_KEY = 'ghost-arcade_mcp';
const DEFAULT_PORT = 7420;

export interface McpState {
  enabled: boolean;
  running: boolean;
  port: number;
  /** Bearer token clients must send. Regenerated every time the server starts. */
  token: string | null;
  lastError: string | null;
}

const INITIAL: McpState = {
  enabled: false,
  running: false,
  port: DEFAULT_PORT,
  token: null,
  lastError: null,
};

function createMcpStore() {
  const { subscribe, update } = writable<McpState>({ ...INITIAL });
  let unsubscribeBridge: (() => void) | null = null;
  let initialized = false;

  function persist() {
    if (typeof localStorage === 'undefined') return;
    try {
      const s = get({ subscribe });
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled: s.enabled, port: s.port }));
    } catch {
      // Not worth failing over; worst case it starts disabled next time.
    }
  }

  function attachBridge(api: any) {
    if (unsubscribeBridge) return;
    // The dispatcher records every call in the audit log (mcpAudit.ts).
    unsubscribeBridge = api.onToolCall(async ({ callId, name, args }: any) => {
      try {
        api.respond({ callId, result: await executeMcpTool(name, args || {}) });
      } catch (err) {
        api.respond({ callId, error: (err as Error)?.message || String(err) });
      }
    });
    // Turning a group on or off changes what the running server offers at
    // once, keeping the token.
    let first = true;
    mcpPolicy.subscribe((policy) => {
      if (first) { first = false; return; }
      if (get({ subscribe }).running) void api.setOffer?.({ presenter: presenterFeatureEnabled(), groups: policy.groups });
    });
  }

  return {
    subscribe,

    async initialize() {
      if (initialized) return;
      initialized = true;
      const api = (window as any).ghostMCP;
      if (!api) return;
      attachBridge(api);

      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
        if (saved && typeof saved === 'object') {
          update(s => ({
            ...s,
            enabled: typeof saved.enabled === 'boolean' ? saved.enabled : s.enabled,
            port: Number.isInteger(saved.port) ? saved.port : s.port,
          }));
        }
      } catch { /* ignore malformed state */ }

      if (get({ subscribe }).enabled) await this.start();
    },

    async start() {
      const api = (window as any).ghostMCP;
      if (!api) return;
      const s = get({ subscribe });
      const res = await api.start({ port: s.port, presenter: presenterFeatureEnabled(), groups: get(mcpPolicy).groups });
      update(prev => ({
        ...prev,
        running: !!res?.ok,
        token: res?.token ?? null,
        port: res?.port ?? prev.port,
        lastError: res?.ok ? null : (res?.error ?? 'failed to start'),
      }));
    },

    async stop() {
      const api = (window as any).ghostMCP;
      if (!api) return;
      await api.stop();
      update(s => ({ ...s, running: false, token: null }));
    },

    async setEnabled(enabled: boolean) {
      update(s => ({ ...s, enabled }));
      persist();
      if (enabled) await this.start(); else await this.stop();
    },

    async setPort(port: number) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;
      update(s => ({ ...s, port }));
      persist();
      // Rebind so the change takes effect now rather than at next launch.
      if (get({ subscribe }).enabled) {
        await this.stop();
        await this.start();
      }
    },
  };
}

export const mcpStore = createMcpStore();
