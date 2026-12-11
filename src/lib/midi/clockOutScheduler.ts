/**
 * MIDI Clock out (24 ticks per quarter note) that does not drift.
 *
 * A chain of setTimeout calls, one per tick, runs slow: every timer fires a
 * little late and the lateness adds up (5-12% slow at club tempos). Here the
 * ticks sit on a fixed grid (`next += interval`) and a short timer sends the
 * ones due in the next LOOKAHEAD_MS with their exact Web MIDI timestamps, so
 * the driver plays them on time whatever the timer does. A tempo change
 * applies from the first tick not yet sent.
 */

export const CLOCK_PPQN = 24;
/** How far ahead ticks are handed to the driver. */
export const LOOKAHEAD_MS = 40;
/** How often the scheduler wakes to hand over the next ticks. */
export const PUMP_MS = 10;
/** Past this far behind (a throttled or frozen window) the grid restarts now instead of bursting ticks. */
const STALL_MS = 200;

export interface ClockSink {
  /** MIDIOutput.send: `timestamp` is on the performance.now() clock. */
  send(data: number[], timestamp?: number): void;
}

export interface ClockOutOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class ClockOutScheduler {
  private next = 0;
  private timer: unknown = null;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly sink: ClockSink, private readonly bpm: () => number, options: ClockOutOptions = {}) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => setInterval(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
  }

  get running(): boolean {
    return this.timer !== null;
  }

  /** Send Start (0xFA) and begin ticking from now. */
  start(): void {
    this.halt();
    const t = this.now();
    this.safeSend([0xFA], t);
    this.next = t;
    this.pump();
    this.timer = this.setTimer(() => this.pump(), PUMP_MS);
  }

  /** Stop ticking and send Stop (0xFC). Safe when not running. */
  stop(): void {
    const was = this.running;
    this.halt();
    if (was) this.safeSend([0xFC]);
  }

  /** Hand the driver every tick due before now + LOOKAHEAD_MS. */
  pump(): void {
    const now = this.now();
    if (this.next < now - STALL_MS) this.next = now;
    const horizon = now + LOOKAHEAD_MS;
    while (this.next < horizon) {
      this.safeSend([0xF8], this.next);
      this.next += tickInterval(this.bpm());
    }
  }

  private halt(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private safeSend(data: number[], timestamp?: number): void {
    try {
      this.sink.send(data, timestamp);
    } catch (err) {
      console.warn('[MIDI] Clock OUT send failed:', err);
    }
  }
}

/** Milliseconds between clock ticks at `bpm` (kept to 20-300 BPM). */
export function tickInterval(bpm: number): number {
  const b = Number.isFinite(bpm) ? Math.max(20, Math.min(300, bpm)) : 120;
  return 60000 / (CLOCK_PPQN * b);
}
