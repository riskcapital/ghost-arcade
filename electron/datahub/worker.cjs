'use strict';

// DataHub worker process. Runs every feed, the caches and the conditioners
// outside the Electron main process and the render core, so a slow, hung or
// hostile API costs this process and never a frame. Started by host.cjs as
// an Electron utility process (or a plain Node fork in tests and tools).
//
// In:  { type: 'configure', feeds, cacheDir, tickHz, frameHz }
//      { type: 'test', requestId, feed }
//      { type: 'history', requestId, feed, field, hours }
//      { type: 'stop' }
// Out: { type: 'ready' } { type: 'heartbeat', t }
//      { type: 'layout', version, signals }
//      { type: 'frame', t, layoutVersion, values, trig, textures }
//      { type: 'status', feeds } { type: 'event', ... }
//      { type: 'reply', requestId, ok, result | error }

const { createDataHubEngine } = require('./engine.cjs');

// Electron utility process: process.parentPort. Node fork: process.send.
const parentPort = process.parentPort || null;
function post(message) {
  try {
    if (parentPort) parentPort.postMessage(message);
    else if (process.send) process.send(message);
  } catch { /* parent gone: exit below */ }
}
function onMessage(handler) {
  if (parentPort) parentPort.on('message', (event) => handler(event?.data));
  else process.on('message', handler);
}

let engine = null;
let engineDir = null;
let tickTimer = null;
let tickHz = 60;
let frameEvery = 2;
let heldTrig = null;
let ticks = 0;
let lastTick = 0;
let tickRunning = false;

function log(text) {
  post({ type: 'log', text: String(text).slice(0, 500) });
}

function ensureEngine(cacheDir) {
  if (engine && engineDir === cacheDir) return engine;
  engine?.stop();
  engineDir = cacheDir;
  engine = createDataHubEngine({
    cacheDir,
    onStatus: (feeds) => post({ type: 'status', feeds }),
    onEvent: (event) => post({ type: 'event', ...event }),
    onLayout: (layout) => post({ type: 'layout', ...layout }),
    log,
  });
  return engine;
}

function startTicking() {
  if (tickTimer) clearInterval(tickTimer);
  lastTick = performance.now();
  tickTimer = setInterval(() => {
    // A tick that overran (GC, a huge JSON parse) is skipped, not queued.
    if (tickRunning || !engine) return;
    tickRunning = true;
    try {
      const at = performance.now();
      const dt = (at - lastTick) / 1000;
      lastTick = at;
      const frame = engine.tick(dt);
      ticks += 1;
      // Frames go out every frameEvery ticks; a trigger on a tick in between
      // is carried into the next frame instead of being lost.
      if (heldTrig && heldTrig.length === frame.trig.length) {
        for (let i = 0; i < frame.trig.length; i++) frame.trig[i] |= heldTrig[i];
      }
      if (ticks % frameEvery === 0 || frame.textures.length > 1) {
        heldTrig = null;
        post({ type: 'frame', ...frame });
      } else {
        heldTrig = frame.trig;
      }
    } catch (err) {
      log(`tick failed: ${err?.message || err}`);
    } finally {
      tickRunning = false;
    }
  }, Math.max(4, Math.round(1000 / tickHz)));
}

onMessage(async (message) => {
  if (!message || typeof message !== 'object') return;
  switch (message.type) {
    case 'configure': {
      try {
        tickHz = Math.min(120, Math.max(10, Number(message.tickHz) || 60));
        frameEvery = Math.max(1, Math.round(tickHz / Math.min(tickHz, Math.max(1, Number(message.frameHz) || 30))));
        const result = ensureEngine(String(message.cacheDir)).configure(message.feeds || []);
        startTicking();
        post({ type: 'reply', requestId: message.requestId, ok: true, result });
      } catch (err) {
        post({ type: 'reply', requestId: message.requestId, ok: false, error: String(err?.message || err) });
      }
      break;
    }
    case 'test': {
      try {
        if (!engine) ensureEngine(String(message.cacheDir || ''));
        const result = await engine.testFeed(message.feed);
        post({ type: 'reply', requestId: message.requestId, ok: true, result });
      } catch (err) {
        post({ type: 'reply', requestId: message.requestId, ok: false, error: String(err?.message || err) });
      }
      break;
    }
    case 'history': {
      const result = engine ? engine.history(String(message.feed), String(message.field), Math.min(24, Math.max(0.1, Number(message.hours) || 24))) : [];
      post({ type: 'reply', requestId: message.requestId, ok: true, result });
      break;
    }
    case 'external': {
      // A script feed's values, computed in its sandboxed page (main process).
      if (engine && (message.error || (message.values && typeof message.values === 'object'))) engine.pushExternal(String(message.id), message.values || {}, message.error ? String(message.error).slice(0, 300) : null);
      break;
    }
    case 'stop': {
      clearInterval(tickTimer);
      engine?.stop();
      await engine?.flush().catch(() => {});
      process.exit(0);
      break;
    }
    default:
      break;
  }
});

setInterval(() => post({ type: 'heartbeat', t: Date.now() }), 1000);
// Orphaned (the app crashed): leave rather than run on.
if (!parentPort) process.on('disconnect', () => process.exit(0));
post({ type: 'ready' });
