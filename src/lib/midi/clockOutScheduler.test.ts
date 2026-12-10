import { describe, expect, it } from 'vitest';
import { ClockOutScheduler, LOOKAHEAD_MS, PUMP_MS, tickInterval } from './clockOutScheduler';

function rig(bpm = 120) {
  let now = 1000;
  let tempo = bpm;
  const sent: { data: number[]; t?: number }[] = [];
  let pump: (() => void) | null = null;
  const clock = new ClockOutScheduler({ send: (data, t) => sent.push({ data, t }) }, () => tempo, {
    now: () => now,
    setTimer: (fn) => { pump = fn; return 1; },
    clearTimer: () => { pump = null; },
  });
  /** Run the clock for `ms`, the timer firing every `late` ms (late timers, as in a busy window). */
  const run = (ms: number, late = PUMP_MS) => {
    const end = now + ms;
    while (now < end) { now += late; pump?.(); }
  };
  return { clock, sent, run, setTempo: (b: number) => { tempo = b; }, ticks: () => sent.filter((m) => m.data[0] === 0xF8) };
}

describe('MIDI clock out', () => {
  it('sends Start, then ticks on an exact 24 PPQN grid', () => {
    const r = rig(120);
    r.clock.start();
    r.run(10_000);
    expect(r.sent[0].data).toEqual([0xFA]);
    const ticks = r.ticks();
    for (let i = 1; i < ticks.length; i += 1) expect(ticks[i].t! - ticks[i - 1].t!).toBeCloseTo(tickInterval(120), 6);
  });

  it('does not drift when the timer fires late', () => {
    const r = rig(128);
    r.clock.start();
    r.run(60_000, 17); // a timer that keeps firing 7 ms late
    const ticks = r.ticks();
    const last = ticks[ticks.length - 1].t! - ticks[0].t!;
    // A minute at 128 BPM is 3072 ticks; all of them are there, on time.
    expect(Math.abs(ticks.length - 1 - Math.floor(60_000 / tickInterval(128)))).toBeLessThanOrEqual(Math.ceil(LOOKAHEAD_MS / tickInterval(128)) + 1);
    expect(last / (ticks.length - 1)).toBeCloseTo(tickInterval(128), 6);
  });

  it('never sends a tick more than the look-ahead early', () => {
    const r = rig(140);
    r.clock.start();
    r.run(2_000);
    // run() ended at 3000; nothing is stamped past 3000 + LOOKAHEAD_MS.
    expect(Math.max(...r.ticks().map((m) => m.t!))).toBeLessThan(3000 + LOOKAHEAD_MS);
  });

  it('follows a tempo change from the next unsent tick', () => {
    const r = rig(120);
    r.clock.start();
    r.run(1_000);
    r.setTempo(150);
    r.run(1_000);
    const ticks = r.ticks();
    const gap = ticks[ticks.length - 1].t! - ticks[ticks.length - 2].t!;
    expect(gap).toBeCloseTo(tickInterval(150), 6);
  });

  it('sends Stop once, and nothing after it', () => {
    const r = rig();
    r.clock.start();
    r.run(500);
    r.clock.stop();
    r.clock.stop();
    const count = r.sent.length;
    r.run(500);
    expect(r.sent.filter((m) => m.data[0] === 0xFC)).toHaveLength(1);
    expect(r.sent.length).toBe(count);
  });

  it('restarts the grid after a long stall instead of bursting ticks', () => {
    const r = rig(120);
    r.clock.start();
    r.run(100);
    const before = r.ticks().length;
    r.run(5_000, 5_000); // one wake after a 5 s freeze
    expect(r.ticks().length - before).toBeLessThan(5);
  });
});
