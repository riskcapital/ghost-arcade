'use strict';
// A last resort for a quit that does not end (Linux).
//
// Seen on Linux CI: cleanup finished, the core was sent SIGTERM and
// app.exit(0) ran, yet 20 s later the app was still up with its main thread
// idle, the core still running, and the 750 ms hard-exit timer never fired
// (the main event loop no longer runs timers once the exit has begun). This
// watchdog runs on its own thread, so it does not need that loop: if the
// process is still here `ms` after the quit began, it SIGKILLs the given
// child processes and then the app itself. A normal quit ends the process,
// and the watchdog with it, long before.

const WATCHDOG_SOURCE = `
const { workerData } = require('node:worker_threads');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms);
process.stderr.write('[Main] quit still running ' + workerData.ms + ' ms after it began; killing the app\\n');
for (const pid of workerData.pids) { try { process.kill(pid, 'SIGKILL'); } catch {} }
process.kill(process.pid, 'SIGKILL');
`;

/**
 * Start the watchdog. `pids`: child processes to kill with the app (the
 * render core). Returns 'started', or 'skipped' off Linux or when a worker
 * cannot be made.
 */
function startQuitWatchdog({ ms = 5000, pids = [], platform = process.platform, Worker } = {}) {
  if (platform !== 'linux') return 'skipped';
  try {
    const WorkerClass = Worker ?? require('node:worker_threads').Worker;
    const worker = new WorkerClass(WATCHDOG_SOURCE, {
      eval: true,
      workerData: { ms, pids: pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0) },
    });
    worker.unref?.();
    worker.on?.('error', () => {});
    return 'started';
  } catch {
    return 'skipped';
  }
}

module.exports = { startQuitWatchdog, WATCHDOG_SOURCE };
