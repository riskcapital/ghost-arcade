import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
// @ts-expect-error plain JS module from the main process
import { buildPluginPage, buildPluginRuntime, PLUGIN_CSP, WALLED_PAGE_CSP, cleanCapabilities } from '../../../electron/js-plugin-page.js';

/** Runs the runtime and a plugin in a bare context: a fake window, canvas and host bridge. */
function run(capabilities: string[], plugin: string) {
  const listeners: Record<string, (v: unknown) => void> = {};
  const reports: unknown[] = [];
  let raf: ((t: number) => void) | null = null;
  const timers: Array<() => void> = [];
  const canvas = { width: 0, height: 0 };
  const ctx: Record<string, unknown> = {
    console: { error: () => {} },
    performance: { now: () => 0 },
    document: { getElementById: () => canvas },
    requestAnimationFrame: (cb: (t: number) => void) => { raf = cb; return 1; },
    setTimeout: (cb: () => void) => { timers.push(cb); return 1; },
    setInterval: (cb: () => void) => { timers.push(cb); return 1; },
    innerWidth: 640,
    innerHeight: 360,
    ghostHost: {
      onParams: (cb: (v: unknown) => void) => { listeners.params = cb; },
      onAudio: (cb: (v: unknown) => void) => { listeners.audio = cb; },
      onMidi: (cb: (v: unknown) => void) => { listeners.midi = cb; },
      onPause: (cb: (v: unknown) => void) => { listeners.pause = cb; },
      onStep: () => {},
      report: (r: unknown) => reports.push(r),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(buildPluginRuntime({
    capabilities,
    params: [
      { name: 'speed', type: 'float', min: 0, max: 4, default: 1 },
      { name: 'tint', type: 'color', default: '#ff5aa0' },
    ],
  }), ctx);
  vm.runInContext(plugin, ctx);
  timers.shift()?.(); // the report interval
  timers.shift()?.(); // start: setup, first frame queued
  const frame = (t: number) => { const cb = raf; raf = null; cb?.(t); };
  return { ctx, listeners, reports, frame, canvas };
}

const RECORDER = 'var seen = []; ghost.plugin({ setup: function (g) { seen.push(["setup", g.width, g.height]); }, frame: function (g) { seen.push(JSON.parse(JSON.stringify({ time: g.time, audio: g.audio, midi: g.midi, params: g.params }))); } });';

describe('plugin runtime', () => {
  it('hands a plugin only the capabilities it declared', () => {
    const bare = run([], RECORDER);
    bare.listeners.audio({ level: 0.9 });
    bare.listeners.midi([{ type: 'cc', channel: 1, number: 7, value: 1 }]);
    bare.frame(16);
    const seen = vm.runInContext('seen', bare.ctx);
    expect(seen[0]).toEqual(['setup', 640, 360]);
    expect(seen[1]).toEqual({ params: { speed: 1, tint: '#ff5aa0' } });

    const full = run(['audio', 'midi', 'time'], RECORDER);
    full.listeners.audio({ level: 0.9, secret: 1 });
    full.listeners.midi([{ type: 'cc', channel: 1, number: 7, value: 1, device: 'Launch Control' }]);
    full.frame(16);
    full.frame(1016);
    const got = vm.runInContext('seen', full.ctx);
    expect(got[1].audio).toEqual({ level: 0.9, bass: 0, mid: 0, treble: 0, beat: 0 });
    expect(got[1].midi).toEqual([{ type: 'cc', channel: 1, number: 7, value: 1 }]);
    expect(got[2].midi).toEqual([]);
    expect(got[2].time).toBe(1);
  });

  it('takes only declared params of their declared type', () => {
    const r = run([], RECORDER);
    r.listeners.params({ speed: 2, tint: [1, 0, 0], other: 5 });
    r.frame(16);
    expect(vm.runInContext('seen', r.ctx)[1].params).toEqual({ speed: 2, tint: '#ff5aa0' });
  });

  it('stops drawing when the host pauses it', () => {
    const r = run([], RECORDER);
    r.frame(16);
    r.listeners.pause(undefined);
    r.frame(32);
    expect(vm.runInContext('seen.length', r.ctx)).toBe(2);
  });
});

describe('plugin page walls', () => {
  it('loads only its own scripts and nothing from the network', () => {
    expect(PLUGIN_CSP).toContain("connect-src 'none'");
    expect(PLUGIN_CSP).toContain("script-src 'self'");
    expect(PLUGIN_CSP).not.toContain('unsafe-inline\'; script');
    expect(PLUGIN_CSP).not.toMatch(/script-src[^;]*unsafe-(inline|eval)/);
    expect(PLUGIN_CSP).toContain("worker-src 'none'");
    expect(WALLED_PAGE_CSP).toContain("connect-src 'none'");
    expect(WALLED_PAGE_CSP).not.toContain('unsafe-eval');
    const page = buildPluginPage();
    expect(page).not.toMatch(/<script>(?!<\/script>)/);
    expect(page).toContain('<script src="/plugin.js"></script>');
    expect(buildPluginPage({ renderClock: true })).toContain('/ghost-clock.js');
    expect(cleanCapabilities(['audio', 'camera', 'audio', 'time'])).toEqual(['audio', 'time']);
  });
});
