'use strict';
// Making sure the render core is gone when the app quits (Linux).
//
// The quit sends the core SIGTERM. It installs no handler, so that normally
// ends it at once. On Linux CI it was seen still running 20 s later with
// SIGTERM neither blocked, ignored, caught nor pending; the app then stayed
// up too, idle, after app.exit(). So after the SIGTERM the quit waits a
// moment for the core to go. If it has not, the quit writes down what state
// the kernel has it in and sends SIGKILL: nothing is lost by that, since
// SIGTERM was already an abrupt stop for the core.
//
// Synchronous on purpose: the quit path is synchronous and the event loop may
// not run again. A core that ends while we wait cannot be reaped here, so it
// shows as a zombie ('Z'), which counts as gone.

/** The kernel's one-letter state of a process from /proc, or null when it is gone. */
function procState(fs, pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\)\s+/, '')[0] || null;
  } catch {
    return null;
  }
}

/** Gone, or a zombie with no thread left. A thread-group leader that has
 *  exited reads 'Z' while its other threads still run (seen on Linux CI: 'Z'
 *  at once after SIGTERM, and the core still running 20 s later). */
function gone(fs, pid) {
  const state = procState(fs, pid);
  if (state === null) return true;
  if (state !== 'Z' && state !== 'X') return false;
  try {
    return !fs.readdirSync(`/proc/${pid}/task`).some((tid) => !['Z', 'X', null].includes(procState(fs, `${pid}/task/${tid}`)));
  } catch {
    return true;
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** One line on a process that would not stop: its state, tracer, pending signals and each thread's wait. */
function describeProcess(fs, pid) {
  let status = '';
  try { status = fs.readFileSync(`/proc/${pid}/status`, 'utf8'); } catch { return 'no /proc entry'; }
  const field = (name) => status.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))?.[1]?.trim() ?? '?';
  const fields = ['State', 'TracerPid', 'SigPnd', 'ShdPnd', 'SigBlk', 'SigIgn', 'SigCgt']
    .map((name) => `${name}=${field(name)}`).join(' ');
  let threads = '';
  try {
    threads = fs.readdirSync(`/proc/${pid}/task`).map((tid) => {
      const read = (file) => { try { return fs.readFileSync(`/proc/${pid}/task/${tid}/${file}`, 'utf8').trim(); } catch { return '?'; } };
      return `${read('comm')}:${procState(fs, `${pid}/task/${tid}`) ?? '?'}:${read('wchan') || '-'}`;
    }).join(' ');
  } catch { threads = '?'; }
  return `${fields} threads ${threads}`;
}

/**
 * After the core was sent SIGTERM at quit: wait up to `waitMs` for it to go,
 * then SIGKILL it. Returns 'skipped' (not Linux), 'exited' or 'killed'.
 */
function stopCoreOnQuit({ pid, platform, fs, kill = (target, signal) => process.kill(target, signal), log = console.log, waitMs = 1500, stepMs = 25 }) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || platform !== 'linux') return 'skipped';
  const started = Date.now();
  const until = started + waitMs;
  const ended = () => {
    log(`[NativeRenderer] the core (pid ${pid}) ended ${Date.now() - started} ms after SIGTERM (state ${procState(fs, pid) ?? 'gone'})`);
    return 'exited';
  };
  while (Date.now() < until) {
    if (gone(fs, pid)) return ended();
    sleepSync(stepMs);
  }
  if (gone(fs, pid)) return ended();
  log(`[NativeRenderer] the core (pid ${pid}) is still running ${waitMs} ms after SIGTERM (${describeProcess(fs, pid)}); sending SIGKILL`);
  try { kill(pid, 'SIGKILL'); } catch { /* it went after all */ }
  return 'killed';
}

module.exports = { stopCoreOnQuit, procState, describeProcess };
