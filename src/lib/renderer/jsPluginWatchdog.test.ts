import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module from the main process
import { judgePlugin, notePluginReport, PLUGIN_WATCHDOG } from '../../../electron/js-plugin-page.js';

const W = PLUGIN_WATCHDOG as {
  tickMs: number; graceMs: number; slowFrameMs: number; slowSeconds: number; stallMs: number; cpuPercent: number; cpuSeconds: number;
};

type Watch = { lastReportAt: number; slowSeconds: number; hotSeconds: number; frames?: number; avgFrameMs?: number; cpu?: number };
type Entry = { loaded: boolean; paused: boolean; manual: boolean; stalled: unknown; loadedAt: number; watch: Watch };

const T0 = 1_000_000;
function plugin(over: Partial<Entry> = {}): Entry {
  return { loaded: true, paused: false, manual: false, stalled: null, loadedAt: T0, watch: { lastReportAt: T0, slowSeconds: 0, hotSeconds: 0 }, ...over };
}

/** Run the plugin for `seconds`, reporting each second, and return the first pause reason. */
function runFor(entry: Entry, seconds: number, report: { frames: number; busyMs: number } | null, cpu = 0, start = T0 + W.graceMs) {
  for (let s = 0; s < seconds; s++) {
    const now = start + s * W.tickMs;
    if (report) notePluginReport(entry.watch, report, entry.paused, now);
    const reason = judgePlugin(entry, now, () => cpu);
    if (reason) return { reason, second: s + 1 };
  }
  return null;
}

describe('plugin watchdog', () => {
  it('leaves a healthy plugin running', () => {
    expect(runFor(plugin(), 60, { frames: 60, busyMs: 60 * 5 }, 30)).toBeNull();
  });

  it(`pauses a plugin averaging over ${W.slowFrameMs} ms a frame for ${W.slowSeconds} seconds as too slow`, () => {
    const slow = { frames: 10, busyMs: 10 * (W.slowFrameMs + 1) };
    expect(runFor(plugin(), 30, slow)).toEqual({ reason: 'too-slow', second: W.slowSeconds });
    // Right at the limit is not slow.
    expect(runFor(plugin(), 30, { frames: 10, busyMs: 10 * W.slowFrameMs })).toBeNull();
  });

  it('resets the slow count after one good second', () => {
    const e = plugin();
    const slow = { frames: 10, busyMs: 10 * 100 };
    const good = { frames: 60, busyMs: 60 };
    const start = T0 + W.graceMs;
    for (let s = 0; s < 3 * W.slowSeconds; s++) {
      const now = start + s * W.tickMs;
      notePluginReport(e.watch, s % W.slowSeconds === W.slowSeconds - 1 ? good : slow, false, now);
      expect(judgePlugin(e, now, () => 0)).toBeNull();
    }
  });

  it('counts a second with no frame drawn as slow, unless paused', () => {
    expect(runFor(plugin(), 30, { frames: 0, busyMs: 0 })?.reason).toBe('too-slow');
    const w = { lastReportAt: 0, slowSeconds: 0, hotSeconds: 0 };
    notePluginReport(w, { frames: 0, busyMs: 0 }, true, T0);
    expect(w.slowSeconds).toBe(0);
  });

  it(`pauses a plugin that sends no report for ${W.stallMs} ms as not responding`, () => {
    const r = runFor(plugin(), 30, null);
    expect(r?.reason).toBe('not-responding');
    // Grace ends at T0 + graceMs; the last report was at T0.
    expect(T0 + W.graceMs + (r!.second - 1) * W.tickMs - T0).toBeGreaterThan(W.stallMs);
  });

  it(`pauses a plugin holding a core above ${W.cpuPercent}% for ${W.cpuSeconds} seconds`, () => {
    const ok = { frames: 60, busyMs: 60 };
    expect(runFor(plugin(), 30, ok, W.cpuPercent)).toEqual({ reason: 'too-much-cpu', second: W.cpuSeconds });
    expect(runFor(plugin(), 30, ok, W.cpuPercent - 1)).toBeNull();
  });

  it('does not judge a plugin that is loading, paused, stepped by a render or already stopped', () => {
    for (const over of [{ loaded: false }, { paused: true }, { manual: true }, { stalled: { reason: 'too-slow' } }]) {
      const e = plugin(over);
      let cpuAsked = false;
      // Long past any limit, with no reports at all.
      expect(judgePlugin(e, T0 + 60_000, () => { cpuAsked = true; return 100; })).toBeNull();
      expect(cpuAsked).toBe(false);
      // Its clock is kept fresh so it is not called stuck the moment it resumes.
      expect(e.watch.lastReportAt).toBe(T0 + 60_000 - W.tickMs);
    }
  });

  it(`gives a new plugin ${W.graceMs} ms before judging it`, () => {
    const e = plugin({ watch: { lastReportAt: 0, slowSeconds: 99, hotSeconds: 0 } });
    expect(judgePlugin(e, T0 + W.graceMs - 1, () => 100)).toBeNull();
  });

  it('asks for CPU use only when the frame checks pass', () => {
    let asked = 0;
    const e = plugin({ watch: { lastReportAt: T0 + W.graceMs, slowSeconds: W.slowSeconds, hotSeconds: 0 } });
    expect(judgePlugin(e, T0 + W.graceMs, () => { asked++; return 0; })).toBe('too-slow');
    expect(asked).toBe(0);
  });
});
