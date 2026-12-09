'use strict';

// Main-process side of the DataHub: starts the worker, restarts it when it
// dies or stops answering, and routes what it produces:
//   frames   -> renderer windows (signals) + render core (update_data_texture)
//   status   -> renderer (feed health, outage warnings)
// The main process only forwards messages; it never waits on a feed.

const nodePath = require('path');

const HEARTBEAT_TIMEOUT_MS = 5000;
const REQUEST_TIMEOUT_MS = 20000;

/** Spawn adapter over Electron's utilityProcess. */
function utilityProcessSpawner(utilityProcess) {
  return (workerPath) => {
    const child = utilityProcess.fork(workerPath, [], { serviceName: 'Ghost Arcade DataHub', stdio: 'pipe' });
    return {
      post: (message) => child.postMessage(message),
      onMessage: (cb) => child.on('message', cb),
      onExit: (cb) => child.on('exit', cb),
      kill: () => child.kill(),
      pid: () => child.pid,
    };
  };
}

/** Spawn adapter over child_process.fork (tests, tools, plain Node). */
function forkSpawner(fork, options = {}) {
  return (workerPath) => {
    const child = fork(workerPath, [], { serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'], ...options });
    return {
      post: (message) => { if (child.connected) child.send(message); },
      onMessage: (cb) => child.on('message', cb),
      onExit: (cb) => child.on('exit', cb),
      kill: () => child.kill(),
      pid: () => child.pid,
    };
  };
}

function createDataHubHost({
  spawn,
  cacheDir,
  workerPath = nodePath.join(__dirname, 'worker.cjs'),
  sendTexture = null,   // async ({ slot, width, height, floats }) => void
  onFrame = () => {},
  onStatus = () => {},
  onLayout = () => {},
  onEvent = () => {},
  log = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  tickHz = 60,
  frameHz = 30,
}) {
  let child = null;
  let feeds = [];
  let wanted = false;
  let lastHeartbeat = 0;
  let watchdog = null;
  let restartTimer = null;
  let restarts = 0;
  let nextRequest = 1;
  const pending = new Map();
  let layout = { version: 0, signals: [] };
  let status = [];
  let lastFrame = null;
  // Latest-wins per texture slot: while the core is busy with one upload the
  // next frame replaces any waiting one instead of queueing behind it.
  const textureInFlight = new Set();
  const textureWaiting = new Map();
  const stats = { frames: 0, textureUploads: 0, textureDropped: 0, textureErrors: 0, restarts: 0 };

  function pushTexture(texture) {
    if (!sendTexture) return;
    if (textureInFlight.has(texture.slot)) {
      if (textureWaiting.has(texture.slot)) stats.textureDropped += 1;
      textureWaiting.set(texture.slot, texture);
      return;
    }
    textureInFlight.add(texture.slot);
    Promise.resolve()
      .then(() => sendTexture(texture))
      .then(() => { stats.textureUploads += 1; })
      .catch(() => { stats.textureErrors += 1; })
      .finally(() => {
        textureInFlight.delete(texture.slot);
        const next = textureWaiting.get(texture.slot);
        if (next) {
          textureWaiting.delete(texture.slot);
          pushTexture(next);
        }
      });
  }

  function handle(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'heartbeat':
      case 'ready':
        lastHeartbeat = now();
        if (message.type === 'ready' && feeds.length) post({ type: 'configure', feeds, cacheDir, tickHz, frameHz });
        break;
      case 'frame':
        lastHeartbeat = now();
        stats.frames += 1;
        lastFrame = message;
        for (const texture of message.textures || []) pushTexture(texture);
        onFrame(message);
        break;
      case 'layout':
        layout = { version: message.version, signals: message.signals || [] };
        onLayout(layout);
        break;
      case 'status':
        status = message.feeds || [];
        onStatus(status);
        break;
      case 'event':
        onEvent(message);
        break;
      case 'log':
        log(`[DataHub] ${message.text}`);
        break;
      case 'reply': {
        const wait = pending.get(message.requestId);
        if (!wait) break;
        pending.delete(message.requestId);
        clearTimer(wait.timer);
        if (message.ok) wait.resolve(message.result);
        else wait.reject(new Error(message.error || 'DataHub request failed'));
        break;
      }
      default:
        break;
    }
  }

  function post(message) {
    try { child?.post(message); } catch (err) { log(`[DataHub] post failed: ${err.message}`); }
  }

  function request(message) {
    if (!child) return Promise.reject(new Error('DataHub is not running'));
    const requestId = nextRequest++;
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => {
        pending.delete(requestId);
        reject(new Error('DataHub did not answer'));
      }, REQUEST_TIMEOUT_MS);
      pending.set(requestId, { resolve, reject, timer });
      post({ ...message, requestId, cacheDir });
    });
  }

  function launch() {
    restartTimer = null;
    if (!wanted) return;
    const spawned = spawn(workerPath);
    child = spawned;
    lastHeartbeat = now();
    spawned.onMessage(handle);
    spawned.onExit((code) => {
      if (child !== spawned) return;
      child = null;
      for (const [, wait] of pending) { clearTimer(wait.timer); wait.reject(new Error('DataHub worker exited')); }
      pending.clear();
      if (!wanted) return;
      log(`[DataHub] worker exited (${code}); restarting`);
      scheduleRestart();
    });
  }

  function scheduleRestart() {
    if (restartTimer || !wanted) return;
    restarts += 1;
    stats.restarts = restarts;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(5, restarts - 1));
    restartTimer = setTimer(launch, delay);
  }

  function checkHeartbeat() {
    watchdog = setTimer(checkHeartbeat, 1000);
    if (!child || !wanted) return;
    if (now() - lastHeartbeat > HEARTBEAT_TIMEOUT_MS) {
      log('[DataHub] worker stopped answering; restarting it');
      const stuck = child;
      child = null;
      try { stuck.kill(); } catch { /* already gone */ }
      scheduleRestart();
    } else if (now() - lastHeartbeat < 1500 && restarts > 0 && lastFrame && now() - lastFrame.t < 1500) {
      restarts = 0; // healthy again: next failure restarts quickly
    }
  }

  return {
    start() {
      if (wanted) return;
      wanted = true;
      launch();
      checkHeartbeat();
    },
    async configure(nextFeeds) {
      feeds = Array.isArray(nextFeeds) ? nextFeeds : [];
      if (!wanted) this.start();
      return request({ type: 'configure', feeds, tickHz, frameHz });
    },
    test: (feed) => request({ type: 'test', feed }),
    /** A script feed's numbers (script-host.cjs) into the worker. */
    pushExternal: (id, values, error = null) => post({ type: 'external', id, values, error }),
    history: (feed, field, hours) => request({ type: 'history', feed, field, hours }),
    state() {
      return {
        running: !!child,
        pid: child?.pid?.() ?? null,
        layout,
        feeds: status,
        stats: { ...stats },
        lastFrameAt: lastFrame?.t ?? null,
      };
    },
    lastFrame: () => lastFrame,
    async stop() {
      wanted = false;
      if (watchdog) clearTimer(watchdog);
      if (restartTimer) clearTimer(restartTimer);
      const leaving = child;
      child = null;
      if (leaving) {
        try { leaving.post({ type: 'stop' }); } catch { /* gone */ }
        setTimer(() => { try { leaving.kill(); } catch { /* gone */ } }, 1500);
      }
    },
    _handle: handle,
  };
}

module.exports = { createDataHubHost, utilityProcessSpawner, forkSpawner };
