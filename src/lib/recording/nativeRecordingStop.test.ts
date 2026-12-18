import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { stopCoreRecordingJob } = require('../../../electron/native-recording-stop.cjs');

/** A fake core whose stop job advances only when the test says so. */
function fakeCore(phases: Array<Record<string, unknown>>) {
  const calls: string[] = [];
  let index = 0;
  const invoke = async (method: string) => {
    calls.push(method);
    if (method === 'native_renderer_stop_native_recording') return { stopping: true, job: 7, phase: 'draining' };
    const stop = phases[Math.min(index, phases.length - 1)];
    index += 1;
    return { available: true, active: false, stop };
  };
  return { invoke, calls };
}

const clock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
};

describe('stopCoreRecordingJob', () => {
  it('waits through a slow writer and only reports success for a complete file', async () => {
    const finalizing = { job: 7, phase: 'finalizing' };
    // The writer takes 3 s (30 polls at 100 ms).
    const core = fakeCore([...Array(30).fill(finalizing), { job: 7, phase: 'complete', frames: 90, duration_seconds: 3 }]);
    const result = await stopCoreRecordingJob(core.invoke, clock());
    expect(result).toEqual({ ok: true, frames: 90, durationSeconds: 3 });
    expect(core.calls.filter((c) => c === 'native_renderer_stop_native_recording')).toHaveLength(1);
  });

  it('never reports success when the writer times out, is cancelled or fails', async () => {
    const stuck = fakeCore([{ job: 7, phase: 'finalizing' }]);
    const timedOut = await stopCoreRecordingJob(stuck.invoke, { ...clock(), timeoutMs: 5000 });
    expect(timedOut.ok).toBe(false);

    const cancelled = fakeCore([{ job: 7, phase: 'failed', error: 'native recording: finish cancelled', frames: 40 }]);
    const result = await stopCoreRecordingJob(cancelled.invoke, clock());
    expect(result).toEqual({ ok: false, error: 'native recording: finish cancelled', frames: 40 });

    // A different job (another take replaced this one) is not this take's result.
    const replaced = fakeCore([{ job: 8, phase: 'complete', frames: 10, duration_seconds: 1 }]);
    expect((await stopCoreRecordingJob(replaced.invoke, clock())).ok).toBe(false);
  });

  it('keeps waiting through a busy broker instead of giving up', async () => {
    let n = 0;
    const invoke = async (method: string) => {
      if (method === 'native_renderer_stop_native_recording') return { stopping: true, job: 1, phase: 'draining' };
      n += 1;
      if (n < 3) throw new Error('broker busy');
      return { stop: { job: 1, phase: 'complete', frames: 5, duration_seconds: 0.2 } };
    };
    expect(await stopCoreRecordingJob(invoke, clock())).toEqual({ ok: true, frames: 5, durationSeconds: 0.2 });
  });

  it('passes an older synchronous core reply through', async () => {
    const invoke = async () => ({ stopped: true, frames: 12, duration_seconds: 0.4 });
    expect(await stopCoreRecordingJob(invoke, clock())).toEqual({ ok: true, frames: 12, durationSeconds: 0.4 });
  });
});
