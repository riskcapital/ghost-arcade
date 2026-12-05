'use strict';
// A last resort for a quit that does not end (Linux).
//
// Seen on Linux CI: cleanup finished, the core was sent SIGTERM and
// app.exit(0) ran, yet 20 s later the app was still up with its main thread
// idle and the core still running. Nothing in the app ran again: the 750 ms
// hard-exit timer never fired, and neither did a worker thread (app.exit
// tears Node down, workers included, before whatever stalls). So the
// watchdog is a separate, detached process: if the app is still here `ms`
// after the quit began, it SIGKILLs the given child processes and then the
// app. Each pid is killed only while it still runs the same executable, so a
// pid reused after a normal quit is left alone.

const WATCHDOG_SCRIPT = [
  'sleep "$1"; shift',
  'while [ $# -ge 2 ]; do',
  '  if [ "$(readlink "/proc/$1/exe" 2>/dev/null)" = "$2" ]; then',
  '    echo "[Main] quit still running; killing pid $1" >&2',
  '    kill -KILL "$1" 2>/dev/null',
  '  fi',
  '  shift 2',
  'done',
].join('\n');

/**
 * Start the watchdog. `pids`: processes to kill if the quit stalls, in order
 * (the render core, then the app itself). Returns 'started', or 'skipped'
 * off Linux or when it cannot be started.
 */
function startQuitWatchdog({
  ms = 5000,
  pids = [process.pid],
  platform = process.platform,
  fs = require('node:fs'),
  spawn = require('node:child_process').spawn,
} = {}) {
  if (platform !== 'linux') return 'skipped';
  const args = [];
  for (const pid of pids) {
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    let exe = '';
    try { exe = fs.readlinkSync(`/proc/${pid}/exe`); } catch { continue; }
    args.push(String(pid), exe);
  }
  if (!args.length) return 'skipped';
  try {
    const child = spawn('/bin/sh', ['-c', WATCHDOG_SCRIPT, 'ga-quit-watchdog', String(Math.max(1, Math.round(ms / 1000))), ...args], {
      detached: true,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    child.on?.('error', () => {});
    child.unref?.();
    return 'started';
  } catch {
    return 'skipped';
  }
}

module.exports = { startQuitWatchdog, WATCHDOG_SCRIPT };
