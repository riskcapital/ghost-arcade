/**
 * The page a community plugin runs in (see js-source-host.js), and the
 * `ghost.plugin({ setup, frame, resize })` runtime it talks to.
 *
 * A plugin is one JavaScript file with a JSON manifest in its first comment
 * (src/lib/community/pluginManifest.ts). The host serves three files from
 * the plugin's own ghost-js:// origin: this page, the runtime (with the
 * plugin's declared capabilities and params baked in) and the plugin file
 * itself, all as scripts from 'self', so the page's CSP allows no inline
 * script, no eval, no network, no workers and no frames.
 *
 * The runtime hands the plugin only what its manifest declares: `params`
 * always; `time`/`dt`, `audio` and `midi` only when listed in
 * `capabilities`. It also reports how long the plugin's frame() takes, for
 * the host's watchdog.
 *
 * Kept free of Electron imports so it can be unit tested.
 */

export const PLUGIN_CAPABILITIES = ['audio', 'midi', 'time'];
export const PLUGIN_RUNTIME_PATH = '/ghost-plugin-runtime.js';
export const PLUGIN_CODE_PATH = '/plugin.js';
export const RENDER_CLOCK_PATH = '/ghost-clock.js';

/** CSP for a plugin page: its own three scripts and nothing else. */
export const PLUGIN_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'none'",
  "media-src 'none'",
  "font-src 'none'",
  "worker-src 'none'",
  "child-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * CSP for a reviewed community p5.js sketch or three.js page: those are
 * single documents with inline scripts and the bundled libraries, so inline
 * script stays allowed, but nothing may leave the page's own origin.
 */
export const WALLED_PAGE_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'none'",
  "worker-src 'none'",
  "child-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// Plugin watchdog. A plugin that takes longer than slowFrameMs per frame on
// average for slowSeconds seconds in a row is too slow; one that sends no
// report for stallMs is stuck; one whose process stays above cpuPercent of a
// core for cpuSeconds is hogging the machine. Each is paused.
export const PLUGIN_WATCHDOG = Object.freeze({
  tickMs: 1000,
  graceMs: 3000,
  slowFrameMs: 45,
  slowSeconds: 5,
  stallMs: 4000,
  cpuPercent: 95,
  cpuSeconds: 8,
});

/**
 * Take a plugin page's once-a-second report (frames drawn, time spent in
 * frame()) into its watch record. A whole second without one frame drawn
 * counts as slow too, unless the plugin is paused.
 */
export function notePluginReport(watch, report, paused, now) {
  const frames = Math.max(0, Number(report?.frames) || 0);
  const busyMs = Math.max(0, Number(report?.busyMs) || 0);
  watch.lastReportAt = now;
  watch.frames = frames;
  watch.avgFrameMs = frames > 0 ? busyMs / frames : 0;
  const slow = frames === 0 ? !paused : busyMs / frames > PLUGIN_WATCHDOG.slowFrameMs;
  watch.slowSeconds = slow ? watch.slowSeconds + 1 : 0;
}

/**
 * One watchdog tick for one plugin: the reason to pause it
 * ('not-responding', 'too-slow', 'too-much-cpu') or null. Only a plugin that
 * is loaded, painting and on the live clock is judged: a paused page
 * throttles its own frames, and a render steps them. `cpuOf()` is asked only
 * when the frame checks pass.
 */
export function judgePlugin(entry, now, cpuOf) {
  const w = PLUGIN_WATCHDOG;
  const watch = entry.watch;
  if (entry.stalled || !entry.loaded || entry.paused || entry.manual || now - entry.loadedAt < w.graceMs) {
    watch.lastReportAt = Math.max(watch.lastReportAt, now - w.tickMs);
    return null;
  }
  if (now - watch.lastReportAt > w.stallMs) return 'not-responding';
  if (watch.slowSeconds >= w.slowSeconds) return 'too-slow';
  const usage = cpuOf();
  watch.cpu = usage;
  watch.hotSeconds = usage >= w.cpuPercent ? watch.hotSeconds + 1 : 0;
  return watch.hotSeconds >= w.cpuSeconds ? 'too-much-cpu' : null;
}

/** The declared capabilities, cleaned: only known ones, each once. */
export function cleanCapabilities(list) {
  return Array.isArray(list) ? [...new Set(list.filter((c) => PLUGIN_CAPABILITIES.includes(c)))] : [];
}

/** Declared params, as name → default, from the manifest's params. */
export function paramDefaults(params) {
  const out = {};
  if (!Array.isArray(params)) return out;
  for (const p of params.slice(0, 24)) {
    if (!p || typeof p.name !== 'string' || !/^[a-z][a-zA-Z0-9_]{0,31}$/.test(p.name)) continue;
    if ((p.type === 'float' || p.type === 'int') && Number.isFinite(p.default)) out[p.name] = p.default;
    else if (p.type === 'bool' && typeof p.default === 'boolean') out[p.name] = p.default;
    else if ((p.type === 'color' || p.type === 'choice') && typeof p.default === 'string') out[p.name] = p.default.slice(0, 40);
  }
  return out;
}

/** The plugin's page. Its scripts load in order: the render clock (in a render), the runtime, the plugin. */
export function buildPluginPage({ renderClock = false } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Ghost Arcade plugin</title>
<style>html,body{margin:0;padding:0;background:#000;overflow:hidden;width:100%;height:100%}canvas{display:block;width:100vw;height:100vh}</style>
</head><body><canvas id="ghost-canvas"></canvas>
${renderClock ? `<script src="${RENDER_CLOCK_PATH}"></script>\n` : ''}<script src="${PLUGIN_RUNTIME_PATH}"></script>
<script src="${PLUGIN_CODE_PATH}"></script>
</body></html>`;
}

/** The runtime for one plugin: its capabilities and param defaults are written in as data. */
export function buildPluginRuntime({ capabilities = [], params = [] } = {}) {
  const config = JSON.stringify({ caps: cleanCapabilities(capabilities), params: paramDefaults(params) });
  return `(function () {
  'use strict';
  var CONFIG = ${config.replace(/</g, '\\u003c')};
  var host = window.ghostHost || null;
  var caps = {};
  CONFIG.caps.forEach(function (c) { caps[c] = true; });
  var canvas = document.getElementById('ghost-canvas');
  try { Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true }); } catch (e) {}
  var params = Object.assign({}, CONFIG.params);
  var audio = { level: 0, bass: 0, mid: 0, treble: 0, beat: 0 };
  var midi = [];
  var def = null;
  var paused = false;
  var errors = 0;
  var startedAt = 0;
  var lastT = 0;
  var frames = 0;
  var busyMs = 0;
  var maxMs = 0;
  var g = { canvas: canvas, width: 0, height: 0, frame: 0, params: Object.assign({}, params) };
  if (caps.time) { g.time = 0; g.dt = 0; }
  if (caps.audio) g.audio = Object.assign({}, audio);
  if (caps.midi) g.midi = [];

  function size() {
    var w = Math.max(1, window.innerWidth | 0 || 1280);
    var h = Math.max(1, window.innerHeight | 0 || 720);
    if (canvas.width === w && canvas.height === h && g.width === w) return false;
    canvas.width = w;
    canvas.height = h;
    g.width = w;
    g.height = h;
    return true;
  }

  function report(error) {
    errors += 1;
    if (errors <= 10) console.error(error);
  }

  if (host) {
    host.onParams(function (values) {
      if (!values || typeof values !== 'object') return;
      Object.keys(values).forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(CONFIG.params, k)) return;
        var v = values[k];
        if (typeof v === typeof CONFIG.params[k]) params[k] = v;
      });
    });
    host.onAudio(function (values) {
      if (!caps.audio || !values || typeof values !== 'object') return;
      ['level', 'bass', 'mid', 'treble', 'beat'].forEach(function (k) {
        var v = Number(values[k]);
        if (isFinite(v)) audio[k] = v;
      });
    });
    if (host.onMidi) host.onMidi(function (events) {
      if (!caps.midi || !Array.isArray(events)) return;
      for (var i = 0; i < events.length && midi.length < 256; i++) {
        var e = events[i];
        if (e && typeof e === 'object') midi.push({ type: String(e.type), channel: Number(e.channel) | 0, number: Number(e.number) | 0, value: Number(e.value) || 0 });
      }
    });
    if (host.onPause) host.onPause(function () { paused = true; });
    if (host.onStep) host.onStep(function (step) {
      if (step && step.audio) {
        ['level', 'bass', 'mid', 'treble', 'beat'].forEach(function (k) {
          var v = Number(step.audio[k]);
          if (isFinite(v)) audio[k] = v;
        });
      }
    });
    setInterval(function () {
      if (host.report) host.report({ frames: frames, busyMs: Math.round(busyMs), maxMs: Math.round(maxMs), errors: errors });
      frames = 0; busyMs = 0; maxMs = 0;
    }, 1000);
  }

  function loop(t) {
    if (paused) return;
    requestAnimationFrame(loop);
    if (!startedAt) { startedAt = t; lastT = t; }
    if (size() && typeof def.resize === 'function') {
      try { def.resize(g); } catch (e) { report(e); }
    }
    g.frame += 1;
    g.params = Object.assign({}, params);
    if (caps.time) { g.dt = Math.max(0, (t - lastT) / 1000); g.time = (t - startedAt) / 1000; }
    if (caps.audio) g.audio = Object.assign({}, audio);
    if (caps.midi) { g.midi = midi; midi = []; }
    lastT = t;
    var t0 = performance.now();
    try { def.frame(g); } catch (e) { report(e); }
    var spent = performance.now() - t0;
    frames += 1;
    busyMs += spent;
    if (spent > maxMs) maxMs = spent;
  }

  function start() {
    size();
    if (typeof def.setup === 'function') {
      try { def.setup(g); } catch (e) { report(e); }
    }
    requestAnimationFrame(loop);
  }

  window.ghost = Object.freeze({
    api: 1,
    plugin: function (definition) {
      if (def) throw new Error('ghost.plugin() was called twice');
      if (!definition || typeof definition.frame !== 'function') throw new Error('ghost.plugin() needs a frame(g) function');
      def = definition;
      setTimeout(start, 0);
    },
  });
})();
`;
}
