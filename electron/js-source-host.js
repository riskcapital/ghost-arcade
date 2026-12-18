/**
 * Offscreen hosts for three.js / p5.js media sources.
 *
 * The 2.0 core draws everything and cannot run a web page, so each
 * JavaScript source gets its own hidden offscreen BrowserWindow. Chromium
 * renders the page there, every composited frame arrives here as a bitmap,
 * and it goes to the core as the source frame for whichever layers are bound
 * to that source id.
 *
 * A window per source rather than an iframe inside the editor, because:
 *   - the page's animation loop runs in its own renderer process instead of
 *     on the editor's main thread, which also drives the native sync flush;
 *   - frames come from Chromium's compositor, so capture works whatever the
 *     page did with preserveDrawingBuffer;
 *   - the page is served from its own ghost-js:// origin in a separate
 *     session, so an imported .html file cannot read the editor's storage.
 *
 * Community plugins (`args.plugin`) and reviewed community pages
 * (`args.walled`) run behind more walls, in a session of their own
 * (WALLED_PARTITION, in memory only): a CSP with `connect-src 'none'`, every
 * request that leaves the page's own origin dropped (and counted, so an item
 * that tries is seen), every permission denied, no navigation, no new
 * windows, no downloads. A plugin also gets a watchdog: one that stalls its
 * frames or pegs a core is paused, and its layers hold the last good frame.
 * The person's own pages keep the network they had (a p5.js sketch may keep
 * files online); their requests are counted too.
 */
import { app, BrowserWindow, session } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { FAILURE_LIMIT, paintFrame, sharedFrameCommand, submitRejectedFrame } from './js-source-frames.js';
import { buildHostHtml, buildHostPage, hostLineToPageLine, renderClockScript, uncaughtErrorMessage, wantsLiveClock, wantsTransparentBackground } from './js-source-page.js';
import {
  buildPluginPage, buildPluginRuntime, cleanCapabilities, judgePlugin, notePluginReport, PLUGIN_CODE_PATH, PLUGIN_WATCHDOG, PLUGIN_CSP, PLUGIN_RUNTIME_PATH, RENDER_CLOCK_PATH, WALLED_PAGE_CSP,
} from './js-plugin-page.js';

export const JS_SOURCE_SCHEME = 'ghost-js';
// No "persist:" prefix: both sessions live in memory and keep nothing on disk.
const PARTITION = 'ghost-js-sources';
const WALLED_PARTITION = 'ghost-js-walled';
const PLUGIN_MAX_BYTES = 256 * 1024;
// Schemes a walled page may load from: its own origin and what it makes itself.
const LOCAL_SCHEMES = new Set([`${'ghost-js'}:`, 'blob:', 'data:', 'devtools:']);
const MAX_BLOCKED_LOGGED = 20;
const CSP_VIOLATION = /violates the following Content Security Policy directive/;
// Each host is a renderer process with its own GPU context. Past this many,
// the least recently requested one is closed to make room.
// A stage of three screens is three pages, so room for several such decks.
// Pages nobody is showing are closed first when it fills up.
const MAX_HOSTS = 16;
// Pages in a frame group (the screens of one stage) go to the core together,
// frames of the same moment; a page that falls behind holds the others back
// no longer than this.
const GROUP_WAIT_MS = 50;
// Frames each screen keeps while its group finds a moment they all have.
const GROUP_KEEP = 4;
const MAX_FPS = 60;
const MAX_FRAMES_IN_FLIGHT = 2;
// How long after load a page may stay blank before its frames go up anyway.
const FIRST_FRAME_WAIT_MS = 400;
// Thumbnails: how long a page gets to draw after loading, and the hard stop.
const THUMBNAIL_SETTLE_MS = 1500;
const THUMBNAIL_MAX_SETTLE_MS = 4000;
const THUMBNAIL_TIMEOUT_MS = 8000;
// Trials before a sketch is saved: how long the page runs after loading, the
// hard stop, and how long a page has to answer before it counts as stuck.
const TRIAL_RUN_MS = 1500;
const TRIAL_MAX_RUN_MS = 5000;
const TRIAL_TIMEOUT_MS = 10000;
const TRIAL_ANSWER_MS = 1000;
const TRIAL_LOAD_ALLOWANCE_MS = 3000;
const MAX_TRIAL_ERRORS = 12;
const MAX_LOGGED_PAGE_ERRORS = 20;
// A page that keeps crashing its renderer is not reopened every frame.
const CRASH_LIMIT = 3;
const CRASH_WINDOW_MS = 60_000;
// Render to video: how long a page has to load, and to draw one step.
const RENDER_LOAD_TIMEOUT_MS = 20_000;
const RENDER_STEP_TIMEOUT_MS = 10_000;
// In a render a page's own frames only carry a step to the screen: as fast
// as Chromium allows, so a step's answer comes quickly.
const RENDER_HOST_FPS = 240;

const THREE_BUILD_FILES = new Map([
  ['/lib/three.module.min.js', 'three.module.min.js'],
  // three.module.min.js imports this; without it `import 'three'` fails.
  ['/lib/three.core.min.js', 'three.core.min.js'],
  ['/lib/three.webgpu.min.js', 'three.webgpu.min.js'],
  ['/lib/three.tsl.min.js', 'three.tsl.min.js'],
]);
const THREE_ADDON_PREFIXES = ['/lib/addons/', '/lib/examples/jsm/'];
const CONTENT_TYPES = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json'],
  ['.wasm', 'application/wasm'],
]);

function clampSize(value, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.max(16, Math.min(3072, n)) : fallback;
}

function sanitizeValues(values) {
  const out = {};
  if (!values || typeof values !== 'object') return out;
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (Array.isArray(value) && value.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      out[key] = value.slice(0, 4);
    } else if (typeof value === 'string') {
      // Text boxes and dropdowns (e.g. Kinetic Type's words and font).
      out[key] = value.slice(0, 500);
    }
  }
  return out;
}

/**
 * `sharedFrames` (js-source-frames.js) lets hosts paint into shared textures
 * the core imports on the GPU; without it, or when it says no, they paint
 * bitmaps.
 */
export function createJsSourceHost({ broker, libDir, threeDir, preloadPath, isPackaged = false, sharedFrames = null, log = console, onPluginPaused = null }) {
  const hosts = new Map();
  const threeAddonsRoot = path.join(threeDir, 'examples', 'jsm');

  // Files a page may load from its own origin; everything else is a 404.
  function resolveAsset(pathname) {
    if (pathname === '/lib/p5.min.js') return path.join(libDir, 'p5.min.js');
    if (pathname === '/lib/p5.sound.min.js') return path.join(libDir, 'p5.sound.min.js');
    const buildFile = THREE_BUILD_FILES.get(pathname);
    if (buildFile) return path.join(threeDir, 'build', buildFile);
    for (const prefix of THREE_ADDON_PREFIXES) {
      if (!pathname.startsWith(prefix)) continue;
      let relative;
      try {
        relative = decodeURIComponent(pathname.slice(prefix.length));
      } catch {
        return null;
      }
      const target = path.normalize(path.join(threeAddonsRoot, relative));
      return target.startsWith(threeAddonsRoot + path.sep) ? target : null;
    }
    return null;
  }
  const byToken = new Map();
  const crashes = new Map();
  const readySessions = new Set();
  // Request counts by webContents id, for every window this host opens
  // (live hosts, thumbnails and trials alike).
  const requestStats = new Map();
  let blockedTotal = 0;
  let watchdogTimer = null;
  let tokenSerial = 0;
  // The core keeps the highest seq it has seen per source and drops older
  // frames, so this must keep rising across host restarts for the same id.
  let seq = Date.now() * 1000;
  // Render to video: the render's clock for every page (null while live).
  let renderClock = null;

  function servePage(entry, url) {
    const headers = (type) => ({
      'content-type': type,
      'cache-control': 'no-store',
      ...(entry.csp ? { 'content-security-policy': entry.csp } : {}),
      'x-content-type-options': 'nosniff',
    });
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(entry.html, { headers: headers('text/html; charset=utf-8') });
    }
    if (entry.plugin) {
      // A plugin page loads its runtime, its own file and (in a render) the
      // render's clock, and nothing else: no libraries.
      if (url.pathname === PLUGIN_RUNTIME_PATH) return new Response(entry.plugin.runtime, { headers: headers('text/javascript; charset=utf-8') });
      if (url.pathname === PLUGIN_CODE_PATH) return new Response(entry.plugin.code, { headers: headers('text/javascript; charset=utf-8') });
      if (url.pathname === RENDER_CLOCK_PATH && entry.plugin.clock) return new Response(entry.plugin.clock, { headers: headers('text/javascript; charset=utf-8') });
      return null;
    }
    return undefined;
  }

  function statsFor(webContentsId) {
    let stats = requestStats.get(webContentsId);
    if (!stats) {
      stats = { blocked: 0, remote: 0, lastBlocked: null };
      requestStats.set(webContentsId, stats);
    }
    return stats;
  }

  /** Only the scheme and host of a request are kept: enough to see what a page reached for. */
  function requestLabel(raw) {
    try {
      const u = new URL(raw);
      return u.host ? `${u.protocol}//${u.host}` : u.protocol;
    } catch {
      return 'unreadable url';
    }
  }

  function ensureSession(partition) {
    const ses = session.fromPartition(partition);
    if (readySessions.has(partition)) return ses;
    const walled = partition === WALLED_PARTITION;
    ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    try { ses.setDevicePermissionHandler(() => false); } catch { /* older Electron */ }
    ses.on('will-download', (event) => event.preventDefault());
    ses.webRequest.onBeforeRequest((details, callback) => {
      let scheme = '';
      try { scheme = new URL(details.url).protocol; } catch { scheme = ''; }
      if (LOCAL_SCHEMES.has(scheme)) {
        callback({});
        return;
      }
      const id = details.webContentsId;
      const stats = id === undefined || id === null ? null : statsFor(id);
      if (!walled) {
        // The person's own page: counted, not stopped (a sketch's files may live online).
        if (stats) stats.remote += 1;
        callback({});
        return;
      }
      blockedTotal += 1;
      if (stats) {
        stats.blocked += 1;
        stats.lastBlocked = requestLabel(details.url);
        if (stats.blocked <= MAX_BLOCKED_LOGGED) log.warn?.(`[JsSource] blocked a request from a walled page to ${stats.lastBlocked}`);
      }
      callback({ cancel: true });
    });
    ses.protocol.handle(JS_SOURCE_SCHEME, async (request) => {
      let url;
      try {
        url = new URL(request.url);
      } catch {
        return new Response('Bad request', { status: 400 });
      }
      const entry = byToken.get(url.hostname);
      // A page is served only from the session it was opened in.
      if (!entry || entry.partition !== partition) return new Response('Not found', { status: 404 });
      const served = servePage(entry, url);
      if (served) return served;
      if (served === null) return new Response('Not found', { status: 404 });
      const file = resolveAsset(url.pathname);
      if (!file) return new Response('Not found', { status: 404 });
      try {
        const data = await fs.promises.readFile(file);
        const type = CONTENT_TYPES.get(path.extname(file).toLowerCase()) ?? 'application/octet-stream';
        return new Response(data, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    });
    readySessions.add(partition);
    return ses;
  }

  /** The walls every host window gets, whatever it shows. */
  function guardContents(wc) {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (event) => event.preventDefault());
    wc.on('will-redirect', (event) => event.preventDefault());
    wc.on('will-frame-navigate', (event) => { if (!event.isMainFrame) event.preventDefault(); });
    wc.on('will-attach-webview', (event) => event.preventDefault());
    const id = wc.id;
    // The CSP stops most attempts inside the page, before any request is
    // made; Chromium reports each one on the console ("violates the
    // following Content Security Policy directive", once per attempt), so
    // those are counted here alongside the requests webRequest drops.
    wc.on('console-message', (...args) => {
      const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
      const message = String((details ? details.message : args[2]) ?? '');
      if (!CSP_VIOLATION.test(message)) return;
      const stats = statsFor(id);
      stats.blocked += 1;
      blockedTotal += 1;
      const target = /'((?:https?|wss?|ftp|file):[^']*)'/i.exec(message)?.[1];
      stats.lastBlocked = target ? requestLabel(target) : 'a blocked resource';
    });
    wc.once('destroyed', () => requestStats.delete(id));
  }

  /**
   * How a page is served: a plugin (its own runtime and file), a walled
   * community page, or the person's own page as before.
   */
  function pageKind(args) {
    const plugin = args.plugin && typeof args.plugin === 'object' && typeof args.plugin.code === 'string' ? args.plugin : null;
    if (plugin) {
      return {
        partition: WALLED_PARTITION,
        csp: PLUGIN_CSP,
        plugin: {
          code: plugin.code.slice(0, PLUGIN_MAX_BYTES * 2),
          capabilities: cleanCapabilities(plugin.capabilities),
          runtime: buildPluginRuntime({ capabilities: plugin.capabilities, params: plugin.params }),
          params: Array.isArray(plugin.params) ? plugin.params : [],
          reviewed: plugin.reviewed === true,
          clock: null,
        },
      };
    }
    if (args.walled === true) return { partition: WALLED_PARTITION, csp: WALLED_PAGE_CSP, plugin: null };
    return { partition: PARTITION, csp: null, plugin: null };
  }

  function pageHtml(kind, html, renderClock) {
    if (kind.plugin) {
      kind.plugin.clock = renderClock ? renderClockScript(renderClock) : null;
      return buildPluginPage({ renderClock: !!renderClock });
    }
    return buildHostHtml(html, { renderClock });
  }

  function describe(entry) {
    return {
      id: entry.id,
      loaded: entry.loaded,
      width: entry.width,
      height: entry.height,
      fps: entry.fps,
      frame_width: entry.frameWidth,
      frame_height: entry.frameHeight,
      paints: entry.paints,
      uploads: entry.uploads,
      dropped: entry.dropped,
      errors: entry.errors,
      last_error: entry.lastError,
      last_upload_at: entry.lastUploadAt,
      painting: !entry.paused,
      transport: entry.shared ? 'shared-texture' : 'bitmap',
      walled: entry.partition === WALLED_PARTITION,
      plugin: !!entry.plugin,
      blocked_requests: entry.window.isDestroyed() ? entry.blockedRequests : (requestStats.get(entry.contentsId)?.blocked ?? entry.blockedRequests),
      remote_requests: requestStats.get(entry.contentsId)?.remote ?? 0,
      last_blocked: requestStats.get(entry.contentsId)?.lastBlocked ?? entry.lastBlocked,
      ...(entry.stalled ? { stalled: entry.stalled } : {}),
      ...(entry.group ? { group: entry.group, sent_together: entry.sentTogether, sent_late: entry.sentLate } : {}),
      ...(entry.ring ? { ring: entry.ring.status() } : {}),
    };
  }

  function closeEntry(entry) {
    if (!entry || entry.closed) return;
    entry.closed = true;
    failStep(entry, 'the page closed');
    entry.blockedRequests = requestStats.get(entry.contentsId)?.blocked ?? entry.blockedRequests;
    if (hosts.get(entry.id) === entry) hosts.delete(entry.id);
    byToken.delete(entry.token);
    try {
      entry.ring?.destroy();
    } catch {
      /* already gone */
    }
    entry.ring = null;
    try {
      if (!entry.window.isDestroyed()) entry.window.destroy();
    } catch {
      /* already gone */
    }
  }

  function evictIfFull() {
    while (hosts.size >= MAX_HOSTS) {
      // A page not on screen (paused) goes before one that is.
      let oldest = null;
      for (const entry of hosts.values()) {
        if (!oldest || (entry.paused && !oldest.paused)
          || (entry.paused === oldest.paused && entry.lastRequestedAt < oldest.lastRequestedAt)) oldest = entry;
      }
      if (!oldest) return;
      log.warn?.(`[JsSource] closing ${oldest.id}: more than ${MAX_HOSTS} JavaScript sources open`);
      closeEntry(oldest);
    }
  }

  function crashedTooOften(id, hash) {
    const record = crashes.get(id);
    if (!record) return false;
    if (record.hash !== hash || Date.now() - record.lastAt > CRASH_WINDOW_MS) {
      crashes.delete(id);
      return false;
    }
    return record.count >= CRASH_LIMIT;
  }

  function noteCrash(entry, reason) {
    const record = crashes.get(entry.id);
    const count = record && record.hash === entry.hash ? record.count + 1 : 1;
    crashes.set(entry.id, { hash: entry.hash, count, lastAt: Date.now() });
    log.warn?.(`[JsSource] ${entry.id} renderer exited (${reason || 'unknown'}), crash ${count}`);
  }

  // True when a frame holds nothing yet: no alpha on a see-through page, or
  // only the black window background on an opaque one. Sampled sparsely; it
  // runs only until the page's first real frame.
  function frameIsBlank(bitmap, transparent) {
    const stride = 4 * 97;
    for (let i = 0; i + 3 < bitmap.length; i += stride) {
      if (transparent ? bitmap[i + 3] !== 0 : (bitmap[i] | bitmap[i + 1] | bitmap[i + 2]) !== 0) return false;
    }
    return true;
  }

  // A shared texture goes back to Chromium's small pool once it is copied
  // or skipped; one held on to stops the page painting.
  function releaseTexture(texture) {
    try {
      texture?.release();
    } catch {
      /* already released */
    }
  }

  function handlePaint(entry, image, texture) {
    if (entry.closed || entry.stalled) {
      releaseTexture(texture);
      return;
    }
    entry.paints += 1;
    // In a render the host takes each frame itself: the first one painted
    // after the page has drawn its step.
    if (entry.manual) {
      const waiter = entry.paintWaiter;
      if (waiter) { entry.paintWaiter = null; waiter({ image, texture }); }
      else releaseTexture(texture);
      return;
    }
    // Until the page has loaded and drawn, its frames are blank. The core
    // keeps showing the layer's previous picture until this source's first
    // upload, so sending a blank one would flash the layers underneath.
    if (!entry.drawn && !entry.loaded) {
      releaseTexture(texture);
      return;
    }
    // A frame's round trip ends when the core has applied it, which is at
    // least one render tick. With a single frame in flight that caps uploads
    // near 40 a second on a 60 Hz core; two keeps pace without letting a
    // backlog build, and anything beyond that is dropped rather than queued.
    // One screen of a stage: its last few frames are kept, each with the
    // moment it drew, until its group can go to the core together.
    if (entry.group && !texture && entry.drawn) {
      // Held as painted: the pixels are copied out only for the frame sent.
      entry.recent.push({ image, tick: entry.lastTick, at: Date.now() });
      if (entry.recent.length > GROUP_KEEP) { entry.recent.shift(); entry.dropped += 1; }
      flushGroup(entry.group);
      // A still slide stops painting: nothing else may come to send this frame.
      if (entry.recent.length && !entry.groupTimer) {
        entry.groupTimer = setTimeout(() => { entry.groupTimer = null; flushGroup(entry.group); }, GROUP_WAIT_MS + 5);
      }
      return;
    }
    if (entry.uploading >= MAX_FRAMES_IN_FLIGHT) {
      entry.dropped += 1;
      releaseTexture(texture);
      return;
    }
    if (texture) {
      // Until the page draws, the copy says whether the frame is still blank.
      const probe = !entry.drawn && Date.now() - entry.loadedAt < FIRST_FRAME_WAIT_MS
        ? (entry.transparent === true ? 'alpha' : 'rgb')
        : null;
      entry.uploading += 1;
      uploadTexture(entry, texture, probe)
        .catch(() => {})
        .finally(() => {
          entry.uploading -= 1;
        });
      return;
    }
    const { width, height } = image.getSize();
    if (!width || !height) return;
    const bitmap = image.toBitmap();
    if (bitmap.length < width * height * 4) return;
    if (!entry.drawn) {
      // A page that stays blank (a sketch that starts on black) still goes up
      // shortly after load rather than never.
      const waited = Date.now() - entry.loadedAt >= FIRST_FRAME_WAIT_MS;
      if (!waited && frameIsBlank(bitmap, entry.transparent === true)) return;
      entry.drawn = true;
    }
    entry.uploading += 1;
    uploadFrame(entry, bitmap, width, height)
      .catch(() => {})
      .finally(() => {
        entry.uploading -= 1;
      });
  }

  /**
   * A shared-texture paint to the core: copied into the host's ring on the
   * GPU, then imported by the core from there. Resolves true once the core
   * has it, false for a frame skipped (blank, or the ring busy). Throws when
   * the frame failed; enough failures in a row and the host goes back to
   * bitmaps.
   */
  async function uploadTexture(entry, texture, probeBlank = null) {
    let published;
    try {
      const frame = paintFrame(texture.textureInfo);
      if (!frame) throw new Error('the paint has no IOSurface');
      if (!entry.ring) entry.ring = sharedFrames?.createRing() ?? null;
      if (!entry.ring) throw new Error('no frame ring');
      const { handle, ...rect } = frame;
      published = await entry.ring.publish(handle, { ...rect, unpremultiply: entry.transparent === true, probeBlank });
    } catch (err) {
      const message = String(err?.message || err);
      if (message === 'busy') {
        entry.dropped += 1;
        return false;
      }
      noteSharedFailure(entry, message);
      throw err;
    } finally {
      // The copy is done (or never started): Chromium may paint into it again.
      releaseTexture(texture);
    }
    if (entry.closed) return false;
    if (probeBlank && published.blank) return false;
    entry.drawn = true;
    entry.frameWidth = published.width;
    entry.frameHeight = published.height;
    seq += 1;
    const result = await broker.invoke('native_renderer_submit_commands', {
      commands: [sharedFrameCommand({ sourceId: entry.id, seq, surfaceId: published.surfaceId, width: published.width, height: published.height })],
    }).catch((err) => {
      entry.errors += 1;
      entry.lastError = String(err?.message || err);
      throw err;
    });
    // No core running: nothing to count against the texture path.
    if (result === null || result === undefined) return false;
    if (submitRejectedFrame(result)) {
      const reason = result.errors.find((error) => error?.type === 'upload_source_frame')?.message;
      noteSharedFailure(entry, `the render core could not open the frame: ${reason || 'unknown'}`);
      throw new Error(entry.lastError);
    }
    entry.sharedFailures = 0;
    entry.uploads += 1;
    entry.lastUploadAt = Date.now();
    return true;
  }

  function noteSharedFailure(entry, reason) {
    entry.errors += 1;
    entry.lastError = reason;
    entry.sharedFailures += 1;
    if (entry.sharedFailures < FAILURE_LIMIT || entry.closed) return;
    // Every host from now on paints bitmaps, this one included: it is opened
    // again (a texture window cannot switch), outside the paint handler.
    sharedFrames?.disable(reason);
    log.warn?.(`[JsSource] ${entry.id}: back to bitmaps after ${entry.sharedFailures} failed frames (${reason})`);
    const args = entry.openArgs;
    const paused = entry.paused;
    setImmediate(() => {
      if (entry.closed || hosts.get(entry.id) !== entry) return;
      closeEntry(entry);
      const reopened = open(args);
      if (reopened?.ok && paused) setPainting(entry.id, false);
    });
  }

  /**
   * Send a frame group's held frames once every screen has one of the same
   * moment (the tick each page said it drew), all in one submission so the
   * core shows them on the same frame. A page that falls behind or has no
   * frame yet holds the others back at most GROUP_WAIT_MS.
   */
  function flushGroup(group) {
    const members = [];
    for (const entry of hosts.values()) {
      if (entry.group === group && !entry.closed && !entry.paused && entry.loaded) members.push(entry);
    }
    if (!members.length || !members.some((e) => e.recent.length)) return;
    // Frames still on their way: wait (newer ones keep arriving meanwhile).
    if (members.some((e) => e.uploading >= MAX_FRAMES_IN_FLIGHT)) return;
    // The newest moment every screen has a frame of.
    let shared = null;
    if (members.every((e) => e.recent.length)) {
      const ticks = members[0].recent.map((f) => f.tick).filter((t) => t !== null);
      for (const t of ticks) {
        if ((shared === null || t > shared) && members.every((e) => e.recent.some((f) => f.tick === t))) shared = t;
      }
    }
    const together = shared !== null;
    let chosen;
    if (together) {
      chosen = members.map((e) => ({ entry: e, frame: e.recent.find((f) => f.tick === shared) }));
    } else {
      // Out of step too long (or a screen has nothing yet): each sends its newest.
      const oldest = Math.min(...members.filter((e) => e.recent.length).map((e) => e.recent[0].at));
      if (Date.now() - oldest < GROUP_WAIT_MS) return;
      chosen = members.filter((e) => e.recent.length).map((e) => ({ entry: e, frame: e.recent[e.recent.length - 1] }));
    }
    const frames = [];
    for (const { entry: e, frame } of chosen) {
      // What is sent, and anything older, is done with.
      const at = e.recent.indexOf(frame);
      e.recent.splice(0, at + 1);
      const { width, height } = frame.image.getSize();
      if (!width || !height) continue;
      const bitmap = frame.image.toBitmap();
      if (bitmap.length < width * height * 4) continue;
      frames.push({ entry: e, bitmap, width, height });
    }
    if (!frames.length) return;
    for (const f of frames) { if (together) f.entry.sentTogether += 1; else f.entry.sentLate += 1; }
    const commands = frames.map((f) => {
      f.entry.frameWidth = f.width;
      f.entry.frameHeight = f.height;
      f.entry.uploading += 1;
      seq += 1;
      return {
        type: 'upload_source_frame',
        source_id: f.entry.id,
        seq,
        width: f.width,
        height: f.height,
        rgba_buffer: f.bitmap,
        pixel_format: 'bgra',
        premultiplied: f.entry.transparent === true,
        placement: 'rect',
      };
    });
    broker
      .invoke('native_renderer_submit_commands', { commands })
      .then((result) => {
        if (result === null || result === undefined) return;
        const now = Date.now();
        for (const f of frames) { f.entry.uploads += 1; f.entry.lastUploadAt = now; }
      })
      .catch((err) => {
        for (const f of frames) { f.entry.errors += 1; f.entry.lastError = String(err?.message || err); }
      })
      .finally(() => {
        for (const f of frames) f.entry.uploading -= 1;
      });
  }

  /** A frame of a page to the core, as the source frame of its id. */
  function uploadFrame(entry, bitmap, width, height) {
    entry.frameWidth = width;
    entry.frameHeight = height;
    seq += 1;
    return broker
      .invoke('native_renderer_submit_commands', {
        commands: [
          {
            type: 'upload_source_frame',
            source_id: entry.id,
            seq,
            width,
            height,
            rgba_buffer: bitmap,
            pixel_format: 'bgra',
            // Offscreen frames are premultiplied; only a see-through page
            // has alpha below 255 for the core to straighten.
            premultiplied: entry.transparent === true,
            placement: 'rect',
          },
        ],
      })
      .then((result) => {
        if (result === null || result === undefined) return false;
        entry.uploads += 1;
        entry.lastUploadAt = Date.now();
        return true;
      })
      .catch((err) => {
        entry.errors += 1;
        entry.lastError = String(err?.message || err);
        throw err;
      });
  }

  function handleConsoleMessage(entry, args) {
    // Electron passes one details object; older versions passed positional args.
    const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
    const level = details ? details.level : args[1];
    const message = details ? details.message : args[2];
    const isError = level === 'error' || level === 3;
    if (!isError || entry.loggedErrors >= MAX_LOGGED_PAGE_ERRORS) return;
    entry.loggedErrors += 1;
    entry.lastError = String(message);
    log.warn?.(`[JsSource] ${entry.id}: ${message}`);
  }

  function open(args = {}) {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    const html = typeof args.html === 'string' ? args.html : '';
    if (!id || !html) return { ok: false, reason: 'id and html are required' };
    const width = clampSize(args.width, 1280);
    const height = clampSize(args.height, 720);
    const fps = Math.max(1, Math.min(MAX_FPS, Math.round(Number(args.fps) || MAX_FPS)));
    const kind = pageKind(args);
    const hash = crypto.createHash('sha1').update(`${kind.partition}:${kind.plugin ? 'plugin' : 'page'}\n`).update(kind.plugin ? kind.plugin.code : html).digest('hex');
    const params = sanitizeValues(args.params);
    // A page that takes its edits live (a deck) keeps running when its text
    // changes: the new text is kept for a reload, the page is told the edit.
    const liveKey = typeof args.live_key === 'string' && args.live_key ? args.live_key.slice(0, 200) : null;
    const group = typeof args.group === 'string' && args.group ? args.group.slice(0, 200) : null;

    let entry = hosts.get(id);
    // A plugin the watchdog paused stays paused (its layers hold its last
    // frame) until the person resumes it or its code changes.
    if (entry && entry.stalled && entry.hash === hash) {
      entry.lastRequestedAt = Date.now();
      return { ok: true, reused: true, ...describe(entry) };
    }
    if (entry && liveKey && entry.liveKey === liveKey && entry.hash !== hash && !entry.window.isDestroyed()) {
      keepHtml(entry, html, hash);
    }
    if (entry && (entry.hash !== hash || entry.window.isDestroyed())) {
      closeEntry(entry);
      entry = null;
    }
    if (entry) {
      entry.lastRequestedAt = Date.now();
      setPaintingEntry(entry, true);
      if (entry.width !== width || entry.height !== height) {
        entry.width = width;
        entry.height = height;
        entry.window.setContentSize(width, height);
      }
      if (entry.fps !== fps) {
        entry.fps = fps;
        if (!entry.manual) entry.window.webContents.setFrameRate(fps);
      }
      return { ok: true, reused: true, ...describe(entry) };
    }
    if (crashedTooOften(id, hash)) return { ok: false, reason: 'crashed' };

    evictIfFull();
    ensureSession(kind.partition);

    const token = `s${(++tokenSerial).toString(36)}`;
    const transparent = !kind.plugin && wantsTransparentBackground(html);
    const liveClock = !kind.plugin && wantsLiveClock(html);
    const manual = !!renderClock && !liveClock;
    const shared = !!sharedFrames && sharedFrames.unavailableReason() === null;
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: false,
      frame: false,
      transparent,
      backgroundColor: transparent ? '#00000000' : '#000000',
      paintWhenInitiallyHidden: true,
      webPreferences: {
        offscreen: shared ? { useSharedTexture: true } : true,
        partition: kind.partition,
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        safeDialogs: true,
        navigateOnDragDrop: false,
        backgroundThrottling: false,
        webgl: true,
        spellcheck: false,
        devTools: !isPackaged,
      },
    });
    entry = {
      id,
      token,
      hash,
      partition: kind.partition,
      csp: kind.csp,
      plugin: kind.plugin,
      html: pageHtml(kind, html, manual ? renderClock : null),
      pageHtml: html,
      contentsId: win.webContents.id,
      blockedRequests: 0,
      lastBlocked: null,
      stalled: null,
      watch: { lastReportAt: 0, slowSeconds: 0, hotSeconds: 0 },
      liveKey,
      group,
      recent: [],
      groupTimer: null,
      sentTogether: 0,
      sentLate: 0,
      lastTick: null,
      liveClock,
      manual,
      stepBase: null,
      stepSerial: 0,
      stepWaiter: null,
      paintWaiter: null,
      window: win,
      openArgs: args,
      shared,
      ring: null,
      sharedFailures: 0,
      transparent,
      width,
      height,
      fps,
      params,
      loaded: false,
      loadedAt: 0,
      drawn: false,
      closed: false,
      uploading: 0,
      paints: 0,
      uploads: 0,
      dropped: 0,
      errors: 0,
      loggedErrors: 0,
      lastError: null,
      lastUploadAt: 0,
      frameWidth: 0,
      frameHeight: 0,
      lastRequestedAt: Date.now(),
      paused: false,
    };
    hosts.set(id, entry);
    byToken.set(token, entry);

    const current = entry;
    const wc = win.webContents;
    wc.setFrameRate(manual ? RENDER_HOST_FPS : fps);
    guardContents(wc);
    if (kind.plugin) wc.setAudioMuted(true);
    wc.on('did-finish-load', () => {
      current.loaded = true;
      current.loadedAt = Date.now();
      current.watch.lastReportAt = Date.now();
      // The page's own `window.shaderParams = {...}` has run by now; the saved
      // values go on top of its defaults.
      if (Object.keys(current.params).length > 0) wc.send('ghost-js:params', current.params);
    });
    wc.on('paint', (event, _dirty, image) => handlePaint(current, image, event.texture));
    wc.on('console-message', (...consoleArgs) => handleConsoleMessage(current, consoleArgs));
    wc.on('render-process-gone', (_event, details) => {
      if (current.stalled) {
        // Stopped by the watchdog: kept as a record so it stays paused.
        keepStalled(current);
        return;
      }
      noteCrash(current, details?.reason);
      closeEntry(current);
    });
    win.loadURL(`${JS_SOURCE_SCHEME}://${token}/index.html`).catch((err) => {
      current.errors += 1;
      current.lastError = String(err?.message || err);
    });
    if (kind.plugin) armWatchdog();
    return { ok: true, reused: false, ...describe(entry) };
  }

  /**
   * A still of a page for the media library, from a short-lived host of its
   * own, so an imported file never runs inside the editor, not even once.
   */
  function thumbnail(args = {}) {
    const html = typeof args.html === 'string' ? args.html : '';
    if (!html) return Promise.resolve({ ok: false, reason: 'html is required' });
    const kind = pageKind(args);
    const outWidth = Math.max(16, Math.min(960, Math.round(Number(args.width) || 320)));
    const outHeight = Math.max(16, Math.min(540, Math.round(Number(args.height) || 180)));
    const settleMs = Math.max(200, Math.min(THUMBNAIL_MAX_SETTLE_MS, Math.round(Number(args.settle_ms) || THUMBNAIL_SETTLE_MS)));
    ensureSession(kind.partition);
    const token = `t${(++tokenSerial).toString(36)}`;
    byToken.set(token, { token, html: pageHtml(kind, html, null), partition: kind.partition, csp: kind.csp, plugin: kind.plugin });
    const win = new BrowserWindow({
      width: 480,
      height: 270,
      useContentSize: true,
      show: false,
      frame: false,
      backgroundColor: '#000000',
      paintWhenInitiallyHidden: true,
      webPreferences: {
        offscreen: true,
        partition: kind.partition,
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        webgl: true,
        spellcheck: false,
        devTools: false,
      },
    });
    return new Promise((resolve) => {
      let lastImage = null;
      let settled = false;
      let timer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        byToken.delete(token);
        let dataUrl = null;
        try {
          if (lastImage && !lastImage.isEmpty()) {
            const jpeg = lastImage.resize({ width: outWidth, height: outHeight, quality: 'good' }).toJPEG(75);
            dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
          }
        } catch {
          dataUrl = null;
        }
        try {
          if (!win.isDestroyed()) win.destroy();
        } catch {
          /* already gone */
        }
        resolve(dataUrl ? { ok: true, data_url: dataUrl } : { ok: false, reason: 'no frame' });
      };
      const wc = win.webContents;
      // A picture nobody should hear: sketches that play sound stay silent.
      wc.setAudioMuted(true);
      wc.setFrameRate(30);
      guardContents(wc);
      wc.on('paint', (_event, _dirty, image) => {
        lastImage = image;
      });
      wc.on('did-finish-load', () => setTimeout(finish, settleMs));
      wc.on('render-process-gone', finish);
      timer = setTimeout(finish, THUMBNAIL_TIMEOUT_MS);
      win.loadURL(`${JS_SOURCE_SCHEME}://${token}/index.html`).catch(finish);
    });
  }

  /**
   * Runs a page for a moment in a muted host of its own, out of the editor's
   * process, and reports the uncaught errors it throws while it starts and
   * draws, with the line of the page as given. A page stuck in a loop keeps
   * only this host busy; it is reported as not responding and closed.
   */
  function trial(args = {}) {
    const html = typeof args.html === 'string' ? args.html : '';
    if (!html) return Promise.resolve({ ok: false, reason: 'html is required' });
    const runMs = Math.max(200, Math.min(TRIAL_MAX_RUN_MS, Math.round(Number(args.ms) || TRIAL_RUN_MS)));
    const kind = pageKind(args);
    ensureSession(kind.partition);
    const { html: served, layout } = kind.plugin ? { html: pageHtml(kind, html, null), layout: null } : buildHostPage(html);
    const token = `r${(++tokenSerial).toString(36)}`;
    const pageUrl = kind.plugin ? `${JS_SOURCE_SCHEME}://${token}${PLUGIN_CODE_PATH}` : `${JS_SOURCE_SCHEME}://${token}/index.html`;
    byToken.set(token, { token, html: served, partition: kind.partition, csp: kind.csp, plugin: kind.plugin });
    const win = new BrowserWindow({
      width: 640,
      height: 360,
      useContentSize: true,
      show: false,
      frame: false,
      backgroundColor: '#000000',
      paintWhenInitiallyHidden: true,
      webPreferences: {
        offscreen: true,
        partition: kind.partition,
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        webgl: true,
        spellcheck: false,
        devTools: false,
      },
    });
    return new Promise((resolve) => {
      const errors = [];
      let settled = false;
      let timer = null;
      const close = () => {
        byToken.delete(token);
        try {
          if (!win.isDestroyed()) {
            // A renderer stuck in a loop does not unload; end it outright.
            try { win.webContents.forcefullyCrashRenderer(); } catch { /* already gone */ }
            win.destroy();
          }
        } catch {
          /* already gone */
        }
      };
      const finish = (responding) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        close();
        resolve({ ok: true, errors, responding });
      };
      const wc = win.webContents;
      wc.setAudioMuted(true);
      wc.setFrameRate(30);
      guardContents(wc);
      wc.on('console-message', (...consoleArgs) => {
        const details = consoleArgs[0] && typeof consoleArgs[0] === 'object' && 'message' in consoleArgs[0] ? consoleArgs[0] : null;
        const message = uncaughtErrorMessage(details ? details.message : consoleArgs[2]);
        if (message === null) return;
        const sourceId = String((details ? details.sourceId : consoleArgs[4]) ?? '');
        const rawLine = Number(details ? details.lineNumber : consoleArgs[3]);
        // Lines count only inside the page itself, not inside a library it loads.
        const line = sourceId === pageUrl ? (layout ? hostLineToPageLine(layout, rawLine) : (Number.isFinite(rawLine) ? rawLine : null)) : null;
        const known = errors.find((e) => e.message === message && e.line === line);
        if (known) known.count += 1;
        else if (errors.length < MAX_TRIAL_ERRORS) errors.push({ message: message.slice(0, 1000), line, count: 1 });
      });
      let probing = false;
      const probe = () => {
        if (settled || probing) return;
        probing = true;
        // A page that answers is not stuck; one that does not answer in time is.
        const answered = wc.executeJavaScript('1', false).then(() => true, () => false);
        const timeout = new Promise((done) => setTimeout(() => done(false), TRIAL_ANSWER_MS));
        void Promise.race([answered, timeout]).then((responding) => finish(responding));
      };
      wc.on('did-finish-load', () => setTimeout(probe, runMs));
      // A page stuck while it loads never finishes loading.
      setTimeout(probe, runMs + TRIAL_LOAD_ALLOWANCE_MS);
      wc.on('render-process-gone', () => finish(false));
      timer = setTimeout(() => finish(false), TRIAL_TIMEOUT_MS);
      win.loadURL(`${JS_SOURCE_SCHEME}://${token}/index.html`).catch(() => {});
    });
  }

  // ---- Plugin watchdog -------------------------------------------------

  function armWatchdog() {
    if (watchdogTimer) return;
    watchdogTimer = setInterval(watchdogTick, PLUGIN_WATCHDOG.tickMs);
    watchdogTimer.unref?.();
  }

  function cpuByPid() {
    const out = new Map();
    try {
      for (const m of app.getAppMetrics()) out.set(m.pid, Number(m.cpu?.percentCPUUsage) || 0);
    } catch {
      /* metrics unavailable: the frame checks still run */
    }
    return out;
  }

  function watchdogTick() {
    const plugins = Array.from(hosts.values()).filter((e) => e.plugin && !e.closed);
    if (plugins.length === 0) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
      return;
    }
    const now = Date.now();
    let cpu = null;
    for (const entry of plugins) {
      const reason = judgePlugin(entry, now, () => {
        if (!cpu) cpu = cpuByPid();
        let pid = 0;
        try { pid = entry.window.webContents.getOSProcessId(); } catch { pid = 0; }
        return cpu.get(pid) ?? 0;
      });
      if (reason) pausePlugin(entry, reason);
    }
  }

  /** A plugin page's once-a-second report from its runtime (frames drawn, time spent in frame()). */
  function noteReport(sender, report) {
    for (const entry of hosts.values()) {
      if (!entry.plugin || entry.window.isDestroyed() || entry.window.webContents !== sender) continue;
      notePluginReport(entry.watch, report, entry.paused, Date.now());
      return;
    }
  }

  /**
   * Pause a plugin: it stops drawing (a responsive one is told to stop; a
   * stuck one has its process ended) and nothing more is uploaded, so its
   * layers hold the last good frame. The entry stays as a record until the
   * person resumes it.
   */
  function pausePlugin(entry, reason) {
    if (entry.stalled) return;
    entry.stalled = { reason, at: Date.now() };
    log.warn?.(`[JsSource] paused plugin ${entry.id}: ${reason}`);
    const wc = entry.window.isDestroyed() ? null : entry.window.webContents;
    try { wc?.send('ghost-js:pause'); } catch { /* going away */ }
    try { wc?.stopPainting(); } catch { /* going away */ }
    entry.paused = true;
    if (reason !== 'too-slow') {
      // A page that does not answer, or keeps a core busy, can't be asked to stop.
      try { wc?.forcefullyCrashRenderer(); } catch { /* already gone */ }
    }
    try { onPluginPaused?.({ id: entry.id, reason }); } catch { /* the editor is going away */ }
  }

  function keepStalled(entry) {
    entry.blockedRequests = requestStats.get(entry.contentsId)?.blocked ?? entry.blockedRequests;
    entry.lastBlocked = requestStats.get(entry.contentsId)?.lastBlocked ?? entry.lastBlocked;
    try {
      if (!entry.window.isDestroyed()) entry.window.destroy();
    } catch {
      /* already gone */
    }
  }

  /** Run a paused plugin again (from its card): it opens afresh on its next use. */
  function resume(id) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry) return { ok: false };
    crashes.delete(entry.id);
    closeEntry(entry);
    return { ok: true };
  }

  /** MIDI for the plugins that declared `midi`: notes, CCs and pitch bend only, no device names. */
  function setMidi(events) {
    if (!Array.isArray(events) || events.length === 0) return { ok: true };
    const clean = [];
    for (const e of events.slice(0, 256)) {
      const type = e?.type;
      if (type !== 'cc' && type !== 'note' && type !== 'pitchbend') continue;
      clean.push({
        type,
        channel: Math.max(0, Math.min(16, Math.round(Number(e.channel) || 0))),
        number: Math.max(0, Math.min(127, Math.round(Number(e.number) || 0))),
        value: Math.max(-1, Math.min(1, Number(e.value) || 0)),
      });
    }
    if (clean.length === 0) return { ok: true };
    for (const entry of hosts.values()) {
      if (!entry.plugin?.capabilities.includes('midi') || entry.stalled) continue;
      if (entry.loaded && !entry.window.isDestroyed()) entry.window.webContents.send('ghost-js:midi', clean);
    }
    return { ok: true };
  }

  /**
   * Keys for a page the user is driving (the layer's Drive switch). Only pages
   * that ask for the keyboard get them, never plugins, and only plain key
   * names: the page sees keydown / keyup events, nothing from the app.
   */
  function sendKeys(id, events) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry || entry.plugin || !Array.isArray(events) || events.length === 0) return { ok: false };
    const clean = [];
    for (const e of events.slice(0, 64)) {
      const type = e?.type === 'keyup' ? 'keyup' : e?.type === 'keydown' ? 'keydown' : null;
      const key = typeof e?.key === 'string' ? e.key.slice(0, 24) : '';
      const code = typeof e?.code === 'string' ? e.code.slice(0, 24) : '';
      if (!type || (!key && !code)) continue;
      clean.push({ type, key, code, shiftKey: e.shiftKey === true, repeat: e.repeat === true });
    }
    if (clean.length && entry.loaded && !entry.window.isDestroyed()) entry.window.webContents.send('ghost-js:keys', clean);
    return { ok: true };
  }

  function close(id) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry) return { ok: false };
    closeEntry(entry);
    return { ok: true };
  }

  /**
   * A host the editor is not showing stops painting: the page keeps running
   * (its state and clock carry on) but no frames are made or uploaded. Used
   * again, it paints at once. A render steps pages itself, so they always paint.
   */
  function setPaintingEntry(entry, paint) {
    if (!entry || entry.closed || entry.window.isDestroyed()) return false;
    if (entry.stalled) return true;
    const wanted = paint || entry.manual;
    if (wanted === !entry.paused) return true;
    entry.paused = !wanted;
    const wc = entry.window.webContents;
    try {
      if (wanted) {
        wc.startPainting();
        wc.invalidate();
      } else {
        wc.stopPainting();
      }
    } catch {
      /* the window is going away */
    }
    return true;
  }

  function setPainting(id, paint) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry) return { ok: false };
    return { ok: setPaintingEntry(entry, paint !== false) };
  }

  function keepHtml(entry, html, hash) {
    entry.pageHtml = html;
    entry.hash = hash;
    entry.html = buildHostHtml(html, { renderClock: entry.manual ? renderClock : null });
  }

  /**
   * Hand a running page a message (a deck's edit), and keep its new text,
   * if given, for when the page next loads. The page does not reload.
   */
  function message({ id, message: payload, html } = {}) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry || entry.closed) return { ok: false };
    if (typeof html === 'string' && html) keepHtml(entry, html, crypto.createHash('sha1').update(html).digest('hex'));
    if (payload && typeof payload === 'object' && entry.loaded && !entry.window.isDestroyed()) {
      entry.window.webContents.send('ghost-js:message', payload);
    }
    return { ok: true };
  }

  /** The moment a page drew (its frame group's clock tick), from its preload. */
  function noteDrew(sender, tick) {
    for (const entry of hosts.values()) {
      if (entry.window.isDestroyed() || entry.window.webContents !== sender) continue;
      entry.lastTick = tick;
      return;
    }
  }

  function setParams(id, values) {
    const entry = hosts.get(String(id ?? ''));
    if (!entry) return { ok: false };
    const clean = sanitizeValues(values);
    Object.assign(entry.params, clean);
    if (entry.loaded && !entry.window.isDestroyed()) entry.window.webContents.send('ghost-js:params', clean);
    return { ok: true };
  }

  function setAudio(fields) {
    const clean = sanitizeValues(fields);
    for (const entry of hosts.values()) {
      // In a render each step carries its own frame's analysis.
      if (entry.manual) continue;
      // A plugin hears audio only when its manifest asks for it.
      if (entry.plugin && !entry.plugin.capabilities.includes('audio')) continue;
      if (entry.loaded && !entry.window.isDestroyed()) entry.window.webContents.send('ghost-js:audio', clean);
    }
    return { ok: true };
  }

  function status() {
    return { hosts: Array.from(hosts.values(), describe), max_hosts: MAX_HOSTS, shared_textures: sharedFrames?.status() ?? null, blocked_requests: blockedTotal };
  }

  function closeAll() {
    for (const entry of Array.from(hosts.values())) closeEntry(entry);
  }

  /**
   * Render to video starts (`on`) or ends. Every page that keeps the render's
   * clock is loaded again with it (so every render starts the page from its
   * start, the same each time) and from then on moves only when stepped; at
   * the end it is loaded again on the wall clock, as live. Pages that ask for
   * their own clock (wantsLiveClock) are left running.
   */
  function setRenderClock({ on, dateMs } = {}) {
    renderClock = on ? { dateMs: Math.round(Number(dateMs) || Date.now()), seed: 0x9e3779b9 } : null;
    const live = [];
    for (const entry of hosts.values()) {
      if (entry.liveClock) { live.push(entry.id); continue; }
      if (entry.stalled) continue;
      const manual = !!renderClock;
      if (entry.manual === manual) continue;
      entry.manual = manual;
      setPaintingEntry(entry, true);
      entry.html = entry.plugin
        ? pageHtml({ plugin: entry.plugin }, entry.pageHtml, manual ? renderClock : null)
        : buildHostHtml(entry.pageHtml, { renderClock: manual ? renderClock : null });
      entry.loaded = false;
      entry.drawn = false;
      entry.stepBase = null;
      failStep(entry, 'the page was reloaded');
      if (!entry.window.isDestroyed()) {
        entry.window.webContents.setFrameRate(manual ? RENDER_HOST_FPS : entry.fps);
        entry.window.webContents.reload();
      }
    }
    return { ok: true, live };
  }

  function failStep(entry, reason) {
    const waiter = entry.stepWaiter;
    entry.stepWaiter = null;
    if (waiter) { clearTimeout(waiter.timer); waiter.reject(new Error(reason)); }
  }

  /** The page's answer to a step (from its preload). */
  function noteStepped(sender, n) {
    for (const entry of hosts.values()) {
      if (entry.window.isDestroyed() || entry.window.webContents !== sender) continue;
      const waiter = entry.stepWaiter;
      if (waiter && waiter.n === n) {
        entry.stepWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve();
      }
      return;
    }
  }

  function waitLoaded(entry) {
    if (entry.loaded) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const poll = setInterval(() => {
        if (entry.closed) { clearInterval(poll); reject(new Error('the page closed')); }
        else if (entry.loaded) { clearInterval(poll); resolve(); }
        else if (Date.now() - started > RENDER_LOAD_TIMEOUT_MS) { clearInterval(poll); reject(new Error(`the page did not load within ${RENDER_LOAD_TIMEOUT_MS / 1000} s`)); }
      }, 10);
    });
  }

  async function stepEntry(entry, time, audio) {
    await waitLoaded(entry);
    if (entry.stepBase === null) entry.stepBase = time;
    const n = ++entry.stepSerial;
    const answered = new Promise((resolve, reject) => {
      const timer = setTimeout(() => failStep(entry, `the page did not draw its frame within ${RENDER_STEP_TIMEOUT_MS / 1000} s`), RENDER_STEP_TIMEOUT_MS);
      entry.stepWaiter = { n, resolve, reject, timer };
    });
    const stepAudio = entry.plugin && !entry.plugin.capabilities.includes('audio') ? null : audio;
    entry.window.webContents.send('ghost-js:step', { n, ms: (time - entry.stepBase) * 1000, audio: stepAudio });
    await answered;
    // The page has drawn and Chromium has run frames since: ask for a fresh
    // paint (invalidate, so there is one even when nothing moved) and take
    // the first that comes. A capture of the window could still read the
    // frame before the step.
    const painted = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { entry.paintWaiter = null; reject(new Error('the page did not paint its frame')); }, RENDER_STEP_TIMEOUT_MS);
      entry.paintWaiter = (img) => { clearTimeout(timer); resolve(img); };
    });
    entry.window.webContents.invalidate();
    const { image, texture } = await painted;
    if (texture) {
      entry.drawn = true;
      if (!(await uploadTexture(entry, texture))) throw new Error('the render core did not take the frame');
      return;
    }
    const { width, height } = image.getSize();
    const bitmap = image.toBitmap();
    if (!width || !height || bitmap.length < width * height * 4) throw new Error('the page gave an empty frame');
    entry.drawn = true;
    if (!(await uploadFrame(entry, bitmap, width, height))) throw new Error('the render core did not take the frame');
  }

  /**
   * One render frame for the pages in `ids` (the ones the frame shows): each
   * moves to `time` (seconds of render), draws, and its frame reaches the
   * core before this returns. A page that does not answer fails the step.
   */
  async function step({ ids = [], time = 0, audio = null } = {}) {
    const clean = audio ? sanitizeValues(audio) : null;
    const failed = [];
    await Promise.all(ids.map(async (id) => {
      const entry = hosts.get(id);
      if (!entry || !entry.manual || entry.stalled) return;
      try { await stepEntry(entry, Number(time) || 0, clean); }
      catch (err) { failed.push({ id, reason: String(err?.message || err) }); }
    }));
    return failed.length ? { ok: false, failed } : { ok: true };
  }

  return { open, close, setPainting, setParams, setAudio, setMidi, sendKeys, status, closeAll, thumbnail, trial, setRenderClock, step, noteStepped, noteReport, resume, message, noteDrew };
}
