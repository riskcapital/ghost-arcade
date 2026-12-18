'use strict';

/**
 * Stop an in-core recording and wait for its one terminal result.
 *
 * The core answers Stop at once with a job (`stopping: true`) and finishes
 * the file on its own time, so the render loop never waits on the writer.
 * This polls the job until the writer reports the file complete or failed.
 * Success is only returned for a complete file: a timeout, cancellation or
 * writer error is a failure, and the file is left in place for recovery
 * (never muxed, deleted or published).
 *
 * An older core still answers `{ stopped: true, frames, duration_seconds }`
 * synchronously; that reply is passed through.
 *
 * @param {(method: string, args?: object) => Promise<any>} invoke broker call
 * @param {{ pollMs?: number, timeoutMs?: number, sleep?: (ms: number) => Promise<void>, now?: () => number }} [options]
 * @returns {Promise<{ ok: true, frames: number, durationSeconds: number } | { ok: false, error: string, frames: number }>}
 */
async function stopCoreRecordingJob(invoke, options = {}) {
  const pollMs = options.pollMs ?? 100;
  const timeoutMs = options.timeoutMs ?? 60000;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  let reply = await invoke('native_renderer_stop_native_recording', {});
  if (reply?.stopped === true) {
    return { ok: true, frames: Number(reply.frames ?? 0), durationSeconds: Number(reply.duration_seconds ?? 0) };
  }
  if (reply?.stopping !== true) {
    return { ok: false, error: 'The core did not accept Stop.', frames: 0 };
  }
  const job = reply.job;
  const deadline = now() + timeoutMs;
  let stop = reply;
  while (stop?.phase !== 'complete' && stop?.phase !== 'failed') {
    if (now() >= deadline) {
      return { ok: false, error: 'The recording did not finish writing in time.', frames: Number(stop?.frames ?? 0) };
    }
    await sleep(pollMs);
    let state = null;
    try {
      state = await invoke('native_renderer_native_recording_state', {});
    } catch {
      continue; // A busy broker is not a verdict; keep waiting until the deadline.
    }
    stop = state?.stop ?? null;
    if (!stop || stop.job !== job) {
      return { ok: false, error: 'The recording stop job went away before it finished.', frames: 0 };
    }
  }
  if (stop.phase === 'failed') {
    return { ok: false, error: String(stop.error || 'The recording failed to finalize.'), frames: Number(stop.frames ?? 0) };
  }
  return { ok: true, frames: Number(stop.frames ?? 0), durationSeconds: Number(stop.duration_seconds ?? 0) };
}

module.exports = { stopCoreRecordingJob };
