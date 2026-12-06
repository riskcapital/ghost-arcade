/**
 * Ghost Arcade — Electron Main Process
 *
 * Manages windows, IPC, plugin subprocesses, and zero-copy Spout output.
 *
 * Spout SEND pipeline (zero-copy, GPU-to-GPU):
 *   OSR BrowserWindow (hidden, useSharedTexture: true)
 *   → 'paint' event delivers OffscreenSharedTexture with DXGI handle
 *   → C++ N-API addon: OpenSharedResource1(handle) → ID3D11Texture2D
 *   → spoutDX::SendTexture(texture) → Spout shared texture (GPU VRAM)
 *   → Other apps receive (OBS and other Spout or Syphon apps)
 *
 * No pixels touch CPU memory in the send path.
 */

import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, net as electronNet, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell, systemPreferences, utilityProcess } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { spawn, fork, execSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import net from 'net';
import dgram from 'dgram';
import { createNativeRendererBroker, nativeRendererCommandNames } from './native-renderer-broker.js';
import {
  nativePreviewGeometryMatches,
  nativePreviewRectSignature,
  nativePreviewRectToDevicePixels,
  normalizeNativePreviewRect,
} from './native-preview-geometry.js';
import { createJsSourceHost, JS_SOURCE_SCHEME } from './js-source-host.js';
import { createSharedFrames } from './js-source-frames.js';
import { physicalOutputWindowArgs } from './output-window-placement.js';
import {
  coreAdapterFromStatus,
  describeAdapter,
  normalizeAdapterLuid,
  pickCaptureAdapter,
} from './live-capture-adapter.js';
import {
  DEFAULT_DECK_MONITOR_WIDTH,
  PREVIEW_MONITOR_DECK_WIDTH,
  PREVIEW_MONITOR_TILES,
  displayFingerprint,
  findPreviewMonitorDisplay,
  previewMonitorTexture,
  previewMonitorViewName,
} from './preview-monitor.js';
// License system removed in OSS build — see src/lib/stores/license.ts.

// The product this build is. Studio and Pro install side by side, and so
// does Drostic: the same app, presentation first (electron-builder.drostic.yml
// marks its package.json ghostFlavor: "drostic"; GA_FLAVOR does it in a
// development run).
const APP_FLAVOR = (() => {
  if (process.env.GA_FLAVOR === 'drostic') return 'drostic';
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return pkg.ghostFlavor === 'drostic' ? 'drostic' : 'ghost-arcade';
  } catch { return 'ghost-arcade'; }
})();
const PRODUCT_NAME = APP_FLAVOR === 'drostic' ? 'Drostic' : 'Ghost Arcade Pro';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** A path that climbs out of a folder. Only a whole `..` segment does; a
 *  file named "Intro...mov" does not. */
const climbsUp = (value) => value.split(/[\\/]/).includes('..');
const require = createRequire(import.meta.url);
const { createNativeMidiHost } = require('./native-midi.cjs');
const { parseOSCPacket, encodeOSCMessage } = require('./osc-parser.cjs');
const abletonBridge = require('./ableton-bridge.cjs');
const { createSketchPages, SKETCH_PAGE_SCHEME } = require('./sketch-pages.cjs');
const { randomUUID } = require('crypto');

// Development runs can use a throwaway profile, so a test boot never shares
// Local Storage (and the project autosave kept there) or the single-instance
// lock with an installed copy that is open at the same time.
if (!app.isPackaged && process.env.GA_USER_DATA_DIR) {
  app.setPath('userData', process.env.GA_USER_DATA_DIR);
} else if (APP_FLAVOR === 'drostic') {
  // Drostic keeps its own settings, also in a development run (whose
  // package.json still names Ghost Arcade Pro).
  app.setName(PRODUCT_NAME);
  if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Drostic'));
}

// One copy runs at a time; the lock belongs to the userData folder, so it is
// taken right after any override above. On Windows, double-clicking a project
// while the app is open starts a second process. Asking for the lock already
// hands its arguments to the running copy ('second-instance' below), so it
// exits here. app.quit() would first run the rest of start-up: rotating the
// running copy's log, migrating settings, starting servers and addons.
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  console.log('[Main] Another instance is running — handing over and quitting');
  app.exit(0);
}

// Pro's data folder and keychain key are named after its productName in
// package.json ("Ghost Arcade Pro"). Every earlier version, and Ghost Arcade
// Studio, keep theirs under the code package's name, "ghost-arcade". On its
// first launch Pro copies the settings across (electron/profile-migration.cjs).
// GA_PROFILE_MIGRATE_FROM points a development run at a test copy instead.
const LEGACY_USER_DATA_DIR = path.join(app.getPath('appData'), 'ghost-arcade');
// Drostic starts clean: Ghost Arcade's settings are not its own.
if (APP_FLAVOR !== 'drostic') {
  const from = !app.isPackaged ? process.env.GA_PROFILE_MIGRATE_FROM : LEGACY_USER_DATA_DIR;
  if (from) {
    try {
      require('./profile-migration.cjs').migrateProfile({
        from,
        to: app.getPath('userData'),
        log: (msg) => console.log(msg),
      });
    } catch (err) {
      console.error('[Profile] Settings migration failed:', err?.message || err);
    }
  }
}

// Start-at-boot / show mode (electron/show-startup.cjs). Created after the
// userData override so a test profile keeps its own config. The session
// query is synchronous: the renderer needs to know whether to suppress its
// first-run prompts before its first frame.
const { createShowStartup } = require('./show-startup.cjs');
const { createQuitGuard } = require('./quit-guard.cjs');
const showStartup = createShowStartup({ app });
ipcMain.on('show_startup_session', (event) => {
  // Show mode as this launch runs it (fixed at launch, off once left), so a
  // reloaded editor agrees with the watchdog and quit protection here.
  try { event.returnValue = installMode.sessionInfo(showStartup.get()); } catch { event.returnValue = null; }
});
ipcMain.handle('show_startup_get', () => showStartup.get());

// Sketch pages for the editor's sandboxed iframes (see sketch-pages.cjs).
// A window's pages go when it does.
const sketchPages = createSketchPages();
const sketchPageOwners = new Set();
ipcMain.handle('sketch_page_put', (event, args) => {
  const sender = event.sender;
  const owner = sender.id;
  if (!sketchPageOwners.has(owner)) {
    sketchPageOwners.add(owner);
    sender.once('destroyed', () => {
      sketchPageOwners.delete(owner);
      sketchPages.dropOwner(owner);
    });
  }
  return sketchPages.put(args?.html, owner);
});
ipcMain.handle('sketch_page_drop', (event, args) => {
  if (typeof args?.id === 'string') sketchPages.drop(args.id, event.sender.id);
  return true;
});
ipcMain.handle('show_startup_set', (_, patch) => showStartup.set(patch));

// Add-on licences (electron/addons/entitlement.cjs). The editor reads the
// launch status synchronously so an add-on's layers draw from the first
// frame; later looks happen when a project opens.
const { createAddonEntitlements } = require('./addons/entitlement.cjs');
const addonEntitlements = createAddonEntitlements({ userDataDir: app.getPath('userData'), isPackaged: app.isPackaged });
ipcMain.on('addons_launch_status', (event, args) => {
  try {
    event.returnValue = args?.editor ? addonEntitlements.checkpoint() : addonEntitlements.status();
  } catch (err) {
    console.warn('[Add-ons] status failed:', err?.message ?? err);
    event.returnValue = null;
  }
});
ipcMain.handle('addons_status', (_, args) => (args?.checkpoint ? addonEntitlements.checkpoint() : addonEntitlements.status()));
ipcMain.handle('addons_activate', (_, args) => addonEntitlements.activate(args?.licenceKey));
ipcMain.handle('addons_free_seat', (_, args) => addonEntitlements.freeSeatAndActivate(args?.licenceKey, args?.machineRecordId));
ipcMain.handle('addons_refresh', () => addonEntitlements.refresh());
ipcMain.handle('addons_deactivate', () => addonEntitlements.deactivate());
ipcMain.handle('addons_extend', () => addonEntitlements.useEmergencyExtension());
// App-code updates (electron/updates/code-update.cjs): a signed renderer
// from a release whose shell matches this app, installed into
// userData/updates/ and loaded instead of the built-in dist/. Decided once,
// here, before any window loads. Every window loads the same folder, the
// same way (file://, as the built-in code), so origins, Local Storage and
// the security settings are unchanged. GA_RENDERER_FROM_DIST=1 makes a
// development run load dist/ the way a packaged app does (to test builds
// and code updates with the development key).
const { createCodeUpdates, readShellId } = require('./updates/code-update.cjs');
const BUILTIN_RENDERER_DIR = path.join(__dirname, '..', 'dist');
const RENDERER_FROM_DIST = app.isPackaged || process.env.GA_RENDERER_FROM_DIST === '1';
const codeUpdates = createCodeUpdates({
  userDataDir: app.getPath('userData'),
  builtinDir: BUILTIN_RENDERER_DIR,
  builtinVersion: app.getVersion(),
  shellId: RENDERER_FROM_DIST ? readShellId(__dirname) : null,
  isPackaged: app.isPackaged,
});
let rendererDir = isPrimaryInstance ? codeUpdates.boot() : BUILTIN_RENDERER_DIR;
/** Windows load from the vite dev server (development) rather than a built folder. */
function useRendererDevServer() { return !RENDERER_FROM_DIST; }
function rendererIndexHtml() { return path.join(rendererDir, 'index.html'); }
/** The update was given up during this run: reload every window that showed it. */
function reloadRendererWindowsFrom(nextDir) {
  const { pathToFileURL } = require('url');
  const from = pathToFileURL(rendererDir + path.sep).href;
  const to = pathToFileURL(nextDir + path.sep).href;
  rendererDir = nextDir;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      const url = win.webContents.getURL();
      if (url.startsWith(from)) win.webContents.loadURL(to + url.slice(from.length));
    } catch { /* closing */ }
  }
}
let codeUpdateRelaunch = false;
let codeUpdateProgressAt = 0;
ipcMain.handle('code_update_status', () => codeUpdates.status());
ipcMain.handle('code_update_check', () => codeUpdates.check());
ipcMain.handle('code_update_install', (event) => {
  const sender = event.sender;
  return codeUpdates.install({
    onProgress: (progress) => {
      const now = Date.now();
      if (now - codeUpdateProgressAt < 150 && progress.received < progress.total) return;
      codeUpdateProgressAt = now;
      try { if (!sender.isDestroyed()) sender.send('code-update-progress', progress); } catch { /* window gone */ }
    },
  }).catch(() => {}).then(() => codeUpdates.status());
});
ipcMain.handle('code_update_cancel', () => codeUpdates.cancel());
ipcMain.handle('code_update_revert', () => codeUpdates.revert());
// Only the editor window's word counts as "the new code started".
ipcMain.handle('code_update_ready', (event) => (
  mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents ? codeUpdates.ready() : codeUpdates.status()
));
// "Restart now": an ordinary quit (unsaved work and show mode still ask),
// then the app starts again on the installed update.
ipcMain.handle('code_update_restart', () => {
  codeUpdateRelaunch = true;
  app.quit();
  return true;
});

/** Audio Lab usable in this run (its recording and My loops writes ask). */
function audioLabUsable() {
  try {
    return addonEntitlements.status()?.products?.['addon.audio-lab']?.usable === true;
  } catch {
    return false;
  }
}

// Linux: what the machine offers the render core (electron/linux-gpu-setup.cjs),
// read when the core has fallen back to software so the user can be told why.
const { collectLinuxGpuSetup } = require('./linux-gpu-setup.cjs');
ipcMain.handle('linux_gpu_setup', () => (process.platform === 'linux' ? collectLinuxGpuSetup(app) : null));

// PJLink passwords live here, encrypted with safeStorage, never in project
// files and never sent back to the renderer (electron/pjlink-credentials.cjs).
const { createPjlinkClient } = require('./pjlink.cjs');
const { createPhoneScanStore } = require('./phone-scan-store.cjs');
const { createWavStreamStore } = require('./wav-stream-store.cjs');
const { createUserLoopsStore } = require('./user-loops-store.cjs');
const { createPjlinkCredentials } = require('./pjlink-credentials.cjs');
const pjlinkCredentials = createPjlinkCredentials({ safeStorage, dir: app.getPath('userData') });

// AI provider keys, encrypted with safeStorage (see ai-keys.cjs). The
// renderer migrates its old localStorage copies here once, then drops them.
const { createAiKeyStore } = require('./ai-keys.cjs');
const aiKeyStore = createAiKeyStore({ safeStorage, dir: app.getPath('userData') });
ipcMain.handle('ai_keys_get', () => aiKeyStore.get());
ipcMain.handle('ai_keys_set', (_event, patch) => aiKeyStore.set(patch));
// The disk paths the renderer may write, copy to, or read back through
// ghost-asset:// (see electron/path-grants.cjs).
const mediaLocate = require('./media-locate.cjs');
const { appPageMode, isInAppNavigation } = require('./app-page-url.cjs');
const { shouldRestoreEditorFocus, outputOnEditorDisplay } = require('./output-focus.cjs');
const { MEDIA_EXTENSIONS } = require('./path-grants.cjs');
const pathGrants = require('./path-grants.cjs').createPathGrants({
  // The old ghost-arcade folder's media too: projects made before the split
  // point there, and it is not copied (see electron/profile-migration.cjs).
  assetDirs: [
    path.join(app.getPath('userData'), 'project-assets'),
    path.join(LEGACY_USER_DATA_DIR, 'project-assets'),
  ],
  storePath: path.join(app.getPath('userData'), 'path-grants.json'),
  protectedPaths: [
    path.join(app.getPath('userData'), 'licence'),
    path.join(app.getPath('userData'), 'updates'),
    path.join(app.getPath('userData'), 'remote-pairing.json'),
    path.join(app.getPath('userData'), 'pjlink-credentials.json'),
  ],
});
const PATH_NOT_ALLOWED = { success: false, code: 'path-not-allowed', error: 'That location was not chosen in a file dialog, so the app will not write there.' };
app.on('will-quit', () => pathGrants.flush());
app.on('will-quit', () => removeEncoderTempDirsNow());
const pjlinkClient = createPjlinkClient({ credentials: pjlinkCredentials });

// Debug: measure main-thread event-loop lag (see main-lag-probe.js). Loaded
// lazily so normal runs pay nothing for it.
if (process.env.GA_MAIN_LAG_PROBE === '1') {
  import('./main-lag-probe.js')
    .then(({ startMainLagProbe }) => startMainLagProbe({
      extras: {
        BrowserWindow,
        screen,
        nativePreviewStatus: () => nativePreviewAddon?.status?.() ?? null,
      },
    }))
    .catch(err => console.warn('[MainLag] probe failed to start:', err?.message || err));
}
const nativeRendererBroker = createNativeRendererBroker({
  appRoot: path.join(__dirname, '..'),
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged,
  platform: process.platform,
  env: process.env,
  textureShareStatusProvider: () => {
    loadSpoutAddon();
    return {
      ...getTextureShareLoadStatus(),
      senderMode: getTextureShareSenderMode(),
      osrActive,
      osrFailureReason,
    };
  },
  nativeEditorPreviewStatusProvider: () => getNativePreviewStatus(),
  nativeFrameEncoderStatusProvider: () => getNativeFrameEncoderStatus(),
  sharedTextureHandlePreparer: prepareSharedTextureHandlesForNativeCore,
  canWritePath: target => pathGrants.canWrite(target),
  canReadPath: target => pathGrants.canRead(target),
  onCoreStarted: coreInstance => {
    reattachLinuxSlicesToCore(coreInstance);
    // A restarted core starts without the sender; ask it again right away.
    if (coreTextureShareActive && coreTextureShareName) {
      void nativeRendererBroker.invoke('native_renderer_texture_share_start', coreTextureShareRequest(coreTextureShareName)).catch(() => null);
    }
    // The same for the Screens' senders; the editor resends the Screens.
    if (coreSliceSendersActive) {
      void nativeRendererBroker.invoke('native_renderer_texture_share_slices_start', coreTextureShareRequest(null)).catch(() => null);
    }
    // Cameras and screen captures the core ran, likewise.
    restartCoreCaptures();
    // And NDI.
    if (coreNdi) void askCoreNdi(coreNdi);
  },
});

// Install mode: watchdog, guardian, health log and quit protection for an
// unattended installation (electron/install-mode.cjs). Active when this
// launch runs in show mode.
const { createInstallMode } = require('./install-mode.cjs');
const installMode = createInstallMode({
  app,
  showStartup,
  getMainWindow: () => mainWindow,
  broker: nativeRendererBroker,
  dialog,
  globalShortcut,
  powerMonitor,
  isPowerBlockerActive: () => powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId),
  getOutputWindows: () => [outputWindow, ...sliceWindows.values()].filter(Boolean),
});
ipcMain.handle('install_status', () => ({ ...installMode.status(), wled: wledRoute.list() }));
ipcMain.handle('install_heartbeat', (_, payload) => installMode.heartbeat(payload));
ipcMain.handle('install_log', (_, { kind, message } = {}) => { installMode.log(String(kind || 'info').slice(0, 16), String(message ?? '').slice(0, 2000)); return true; });
ipcMain.handle('install_leave', () => installMode.pause('settings'));
ipcMain.handle('install_anchor', () => installMode.anchor());
ipcMain.handle('install_reveal_log', () => { try { shell.showItemInFolder(installMode.logFile); } catch {} return installMode.logFile; });

// three.js / p5.js media sources render in offscreen windows and send their
// frames to the core through the broker above (see js-source-host.js).
const jsSourceHost = createJsSourceHost({
  broker: nativeRendererBroker,
  libDir: RENDERER_FROM_DIST
    ? path.join(rendererDir, 'lib')
    : path.join(__dirname, '..', 'public', 'lib'),
  // A production dependency, so it ships inside the app package as well.
  threeDir: path.join(__dirname, '..', 'node_modules', 'three'),
  preloadPath: path.join(__dirname, 'js-source-preload.cjs'),
  isPackaged: app.isPackaged,
  // GA_JS_HOST_SHARED_TEXTURE=1 (macOS): frames reach the core as textures.
  sharedFrames: createSharedFrames({
    loadAddon: () => {
      const addonPath = getTextureShareAddonCandidates('js_frame_ring_addon.node').find((candidate) => fs.existsSync(candidate));
      return addonPath ? require(addonPath) : null;
    },
    getCapabilities: () => nativeRendererBroker.capabilities,
  }),
  // The plugin watchdog paused a plugin: the editor shows its card (never in Show mode).
  onPluginPaused: (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('js-plugin-paused', info);
  },
});

// Force Chromium to use the discrete GPU (NVIDIA/AMD) on Optimus laptops.
// Must be set before app.whenReady() — affects the GPU process.
// GPU / DPI / autoplay tuning. Projection-safe mode avoids forcing Chromium
// presentation paths that can flicker or band on some Windows projector stacks.
const PROJECTION_SAFE_MODE = process.argv.includes('--projection-safe-mode') || process.env.GA_PROJECTION_SAFE_MODE === '1';
const EXPERIMENTAL_GPU_PRESENT = process.argv.includes('--experimental-gpu-present') || process.env.GA_EXPERIMENTAL_GPU_PRESENT === '1';
const ALLOW_CPU_TEXTURE_SHARE_FALLBACK =
  process.argv.includes('--allow-cpu-texture-share') ||
  process.env.GA_ALLOW_CPU_TEXTURE_SHARE_FALLBACK === '1';
const OSR_PAINT_FPS = Math.max(1, Math.min(240, Number(process.env.GA_OSR_PAINT_FPS || 60) || 60));
app.commandLine.appendSwitch('force_high_performance_gpu');
// After a GPU reset Chromium stops giving the app WebGL until it restarts
// ("Web page caused context loss and was blocked"): slide backgrounds,
// thumbnails and shader previews would all go blank mid-show. A show
// program has to come back from a reset, so that block is off.
app.disableDomainBlockingFor3DAPIs();
// Linux: stay on X11 (XWayland under a Wayland session). The render core
// presents each Screen as an X11 child of its Electron window, which needs an
// X11 window id to parent into; Electron would otherwise go native Wayland
// whenever the session offers it. GA_LINUX_WAYLAND=1 opts out, at the cost of
// native Screens. The core reads the same variable.
if (process.platform === 'linux' && process.env.GA_LINUX_WAYLAND !== '1') {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}
// Keep rendering when a window is fully covered by another window.
// Chromium's native-occlusion tracker pauses BeginFrames for occluded
// windows EVEN WITH backgroundThrottling:false — which froze rAF in the
// Stage 3D window whenever the editor covered it (killing live LED
// previews and hanging the Demo Reel offline render mid-sequence). VJs
// stack windows constantly; never let occlusion stop a render loop.
// NOTE: appendSwitch('disable-features') REPLACES on repeat calls — the
// safe-mode branch below must merge its flag into one list.
if (PROJECTION_SAFE_MODE) {
  app.commandLine.appendSwitch('disable-zero-copy');
  app.commandLine.appendSwitch('disable-features', 'HardwareOverlays,CalculateNativeWinOcclusion');
} else {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  if (EXPERIMENTAL_GPU_PRESENT) {
    app.commandLine.appendSwitch('enable-zero-copy');
    app.commandLine.appendSwitch('enable-hardware-overlays');
  }
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Sketch pages the editor plays itself run in sandboxed iframes
// (src/lib/renderer/sandboxPage.ts). Each gets a renderer process of its
// own, so a page stuck in a loop is ended when its frame goes, instead of
// stalling every other sandboxed page sharing one process with it.
// Like disable-features, this switch replaces on repeat calls: add to it.
app.commandLine.appendSwitch('enable-features', 'IsolateSandboxedIframes:grouping/per-document');
// Disable pinch-to-zoom at the browser level (we handle zoom ourselves)
app.commandLine.appendSwitch('disable-pinch');
// High-DPI. `high-dpi-support` stays on; the forced device scale factor does
// not.
//
// force-device-scale-factor=1 made Chromium ignore the OS display scale
// entirely. On macOS that is inert -- AppKit owns the backing scale, and the
// app measures devicePixelRatio 2 on a Retina panel with overlays aligned. On
// Windows it is not: display scaling IS the device scale factor there, so a
// machine set to 150% or 200% got a UI drawn at 1x physical pixels. Reported
// as "the whole interface was extremely tiny -- I could change my display
// setting, but then everything else is changed", which is exactly the
// workaround this forces on someone.
//
// It has been here since the v0.5.0 fork. The comment claimed it made CSS
// pixels match layout pixels, but macOS already runs at 2x with warp handles
// and the native preview underlay aligned, so the renderer does not depend on
// a 1:1 ratio -- Canvas and the slice sync both read devicePixelRatio and
// per-display scaleFactor directly.
//
// Windows is the platform this changes, and the things to watch there are
// overlay alignment: warp handles, mapping-mode drag hit-testing, and the
// preview underlay tracking the DOM canvas.
app.commandLine.appendSwitch('high-dpi-support', '1');

// Debug log to file (stdout doesn't always flush from background Electron)
// In production, __dirname is inside the asar (read-only), so write to %LOCALAPPDATA%
const _isAsar = __dirname.includes('app.asar');
const { debugLogLocation, rotateDebugLogs, startDebugLog } = require('./debug-log.cjs');
const { dir: _logDir, file: _logFile } = debugLogLocation({
  packaged: _isAsar,
  platform: process.platform,
  env: process.env,
  sourceRoot: path.join(__dirname, '..'),
});
// The last three launches stay readable (.log, .1.log, .2.log): a problem
// reported after restarting the app used to be overwritten with its log.
// A log that cannot be moved is appended to, never wiped.
startDebugLog(_logFile, `=== Electron started ${new Date().toISOString()} (${app.getVersion()}, ${process.platform} ${process.getSystemVersion?.() || ''}) ===\n`, rotateDebugLogs(_logFile, 3));
// Buffered async log writes. The old appendFileSync-per-line blocked the
// main thread 1-5ms per console call — IPC handling, window management,
// and native sends all jank when logging gets busy mid-show. Lines queue
// in memory and flush every 250ms (or at 200 queued lines) via a single
// async append; flushed synchronously on exit so crashes still leave a
// complete log.
let _logBuffer = [];
let _logFlushTimer = null;
let _logFlushInFlight = false;
function _flushLogBuffer(sync = false) {
  if (_logBuffer.length === 0) return;
  const chunk = _logBuffer.join('');
  _logBuffer = [];
  if (sync) {
    try { fs.appendFileSync(_logFile, chunk); } catch {}
    return;
  }
  if (_logFlushInFlight) {
    // A flush is mid-write; re-queue and let the next timer pick it up.
    _logBuffer.unshift(chunk);
    return;
  }
  _logFlushInFlight = true;
  fs.appendFile(_logFile, chunk, () => { _logFlushInFlight = false; });
}
function _queueLogLine(line) {
  _logBuffer.push(line);
  if (_logBuffer.length >= 200) {
    _flushLogBuffer();
    return;
  }
  if (!_logFlushTimer) {
    _logFlushTimer = setTimeout(() => {
      _logFlushTimer = null;
      _flushLogBuffer();
    }, 250);
    // Don't let a pending log flush keep the process alive on quit.
    _logFlushTimer.unref?.();
  }
}
process.on('exit', () => _flushLogBuffer(true));
const _origLog = console.log.bind(console);
console.log = (...args) => {
  const msg = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
  _queueLogLine(`${msg}\n`);
  try { _origLog(...args); } catch {}
};
const _origErr = console.error.bind(console);
console.error = (...args) => {
  const msg = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
  _queueLogLine(`[ERR] ${msg}\n`);
  try { _origErr(...args); } catch {}
};
const _origWarn = console.warn.bind(console);
console.warn = (...args) => {
  const msg = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
  _queueLogLine(`[WARN] ${msg}\n`);
  try { _origWarn(...args); } catch {}
};
console.log(`[Main] Projection safe mode=${PROJECTION_SAFE_MODE} experimentalGpuPresent=${EXPERIMENTAL_GPU_PRESENT} cpuTextureShareFallback=${ALLOW_CPU_TEXTURE_SHARE_FALLBACK} osrPaintFps=${OSR_PAINT_FPS}`);

let powerSaveBlockerId = null;

// Keep the display awake for the entire app lifetime — projection rigs
// must never fall into display sleep / screensaver mid-show.
function startPowerSaveBlocker() {
  if (powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)) return;
  powerSaveBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  console.log(`[Main] Display sleep and screensaver prevention active (id=${powerSaveBlockerId})`);
}

function stopPowerSaveBlocker() {
  if (powerSaveBlockerId === null) return;
  if (powerSaveBlocker.isStarted(powerSaveBlockerId)) {
    powerSaveBlocker.stop(powerSaveBlockerId);
  }
  powerSaveBlockerId = null;
}

// Prevent EPIPE crashes from killing the process
process.stdout?.on?.('error', () => {});
process.stderr?.on?.('error', () => {});
process.on('uncaughtException', (err) => {
  console.error('[Main] uncaughtException:', err?.stack || err?.message || err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Main] unhandledRejection:', reason);
});

// App-level crash telemetry for GPU + utility child processes. Without these
// handlers a GPU-process crash (TDR, driver fault during HDMI swap, Chromium
// GPU sandbox fault) is logged by Chromium internally but never surfaces to
// our main log, so we never know why an exec crashed after the fact.
// Also: on some machines Chromium auto-disables GPU after repeated GPU-process
// crashes — logging lets us spot that state instead of blaming shaders.
app.on('gpu-process-crashed', (_ev, killed) => {
  console.error(`[Main] GPU process crashed (killed=${killed}). Chromium will attempt recovery; main window may reload.`);
});
app.on('child-process-gone', (_ev, details) => {
  if (!details) return;
  console.error(`[Main] child-process-gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode} name=${details.name || ''}`);
  // A GPU process that keeps dying is the usual cause of a white editor on
  // Windows; say what Chromium is left with (it may have turned the GPU off).
  if (details.type === 'GPU') {
    console.error(`[Main] after GPU process loss: ${describeRecoveryDiagnostics()}`);
    _flushLogBuffer(true);
    refreshChromiumGpuInfo();
  }
});

// What support needs in the log when the editor fails (electron/editor-recovery.cjs):
// the render core's adapter and driver, Chromium's GPU and driver, memory.
const { createEditorRecovery, describeReason: describeEditorFailure, formatRecoveryDiagnostics } = require('./editor-recovery.cjs');
let chromiumGpuInfo = null;
function refreshChromiumGpuInfo() {
  if (!app.isReady()) return;
  app.getGPUInfo('basic').then((info) => {
    chromiumGpuInfo = info;
  }).catch(() => { /* logging only */ });
}
/** Once, after the editor's first page load (the GPU process is up by then):
 *  Chromium's GPU, driver and compositing state, for the support log. */
let chromiumGpuLogged = false;
function logChromiumGpuOnce() {
  if (chromiumGpuLogged || !app.isReady()) return;
  chromiumGpuLogged = true;
  app.getGPUInfo('basic').then((info) => {
    chromiumGpuInfo = info;
    const line = formatRecoveryDiagnostics({ gpuInfo: info, featureStatus: app.getGPUFeatureStatus(), systemMemory: process.getSystemMemoryInfo() });
    console.log(`[Main] ${line.replace(/^core adapter=unknown \| /, '')}`);
  }).catch((err) => console.warn('[Main] GPU info unavailable:', err?.message || err));
}
function describeRecoveryDiagnostics() {
  const read = (fn) => { try { return fn(); } catch { return undefined; } };
  return formatRecoveryDiagnostics({
    coreStatus: nativeRendererBroker.lastStatus,
    gpuInfo: chromiumGpuInfo,
    featureStatus: app.isReady() ? read(() => app.getGPUFeatureStatus()) : undefined,
    systemMemory: read(() => process.getSystemMemoryInfo()),
    appMetrics: app.isReady() ? read(() => app.getAppMetrics()) : undefined,
  });
}

/** Recovery gave up: tell the user what happened and what to do next. */
function showEditorRecoveryMessage(win, recovery, info) {
  const controller = new AbortController();
  const ask = () => {
    if (controller.signal.aborted) return;
    const parent = win && !win.isDestroyed() ? win : undefined;
    const what = describeEditorFailure(info.cause === 'hang' ? 'hang' : info.reason);
    const lines = [
      `${what.charAt(0).toUpperCase()}${what.slice(1)}${info.attempts > 0 ? `, and reloading it did not help (tried ${info.attempts} times)` : ''}.`,
      '',
      'Choose Reload editor to try again. If it keeps happening, choose Show log file and send ghost-arcade-debug.log to support before restarting the app.',
    ];
    if (isWin) {
      lines.push('', 'On a laptop with two graphics chips, set Ghost Arcade to High performance in Windows Settings > System > Display > Graphics, then restart it.');
    }
    const options = {
      type: 'error',
      title: 'Ghost Arcade',
      message: 'The editor stopped working',
      detail: lines.join('\n'),
      buttons: ['Reload editor', 'Show log file', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      signal: controller.signal,
    };
    const shown = parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
    shown.then(({ response }) => {
      if (controller.signal.aborted) return;
      if (response === 0) {
        recovery.retry();
      } else if (response === 1) {
        try { shell.showItemInFolder(_logFile); } catch { /* the folder may be gone */ }
        ask();
      } else {
        app.quit();
      }
    }).catch(() => { /* closed with the window */ });
  };
  ask();
  return () => controller.abort();
}

// ============================================================
// Custom protocol: ghost-asset://
// ============================================================
//
// Why this exists:
//   The renderer (Chromium) blocks all `file://` URLs by default —
//   "Not allowed to load local resource". That ban applies to <video>,
//   <img>, fetch(), and Three.js loaders alike. Without a custom scheme
//   our AssetRef resolver could only produce URLs the loader couldn't
//   actually open, which is what showed up in the user's console as
//   "Not allowed to load local resource: file:///C:/Users/.../video.mp4".
//
//   We register `ghost-asset://` as a privileged scheme that is treated
//   like https for all the things <video> + <img> need (CORS, range
//   requests for video seek, supportFetchAPI, stream). The handler
//   resolves the URL back to a disk path and streams the bytes.
//
//   URL shape: `ghost-asset:///C:/Users/me/Videos/clip.mp4`
//   The third slash after the scheme makes the rest look like a path
//   to net.fetch + Web Standards URL parsing. Spaces and other special
//   characters are percent-encoded by pathToGhostAssetUrl in the
//   renderer's assetRegistry.ts.
//
// privileged + standard:    Required so the URL parser treats it as
//                           hierarchical (`scheme://host/path`) rather
//                           than opaque (`scheme:opaque-data`).
// secure:                   Treated as https-equivalent — no mixed
//                           content warnings, allowed in service
//                           workers, etc.
// supportFetchAPI:          fetch() and Three.js loaders work.
// stream:                   <video> can issue Range requests for seeks
//                           without buffering the entire file first.
// corsEnabled:              Let renderer code read response bytes for
//                           thumbnails / canvas drawing without taint.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ghost-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
      bypassCSP: true,
    },
  },
  {
    // Three.js / p5.js pages the editor plays in sandboxed iframes
    // (electron/sketch-pages.cjs). Not bypassCSP: a page has no policy but
    // its own, and the editor's policy names this scheme in frame-src.
    scheme: 'ghost-page',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
    },
  },
  {
    // Origin for the pages the three.js / p5.js source hosts serve.
    scheme: JS_SOURCE_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

// ============================================================
// State
// ============================================================

let mainWindow = null;
let outputWindow = null;
let spoutOsrWindow = null;  // Hidden OSR window for zero-copy Spout output
let stage3dWindow = null;   // 3D Stage Designer pop-out (?mode=stage-3d)
/** The Stage Sim page has a recording or reel running or saving. */
let stage3dCaptureBusy = false;
let projectionSimWindow = null; // Projection Simulator pop-out (?mode=projection-sim)
// Per-slice multi-output windows. Keyed by sliceId; each entry is a
// borderless fullscreen BrowserWindow opened on a specific physical
// display. Phase 2 multi-output system — see SliceOutputApp.svelte
// for the renderer side and the `output_open_slice_window` /
// `output_close_slice_window` IPC handlers below.
// Every change is announced to the editor (slice-windows-changed), so it
// learns that a Screen opened or closed (Esc, display unplugged) at once
// instead of polling for the list.
class SliceWindowMap extends Map {
  set(key, value) {
    super.set(key, value);
    notifySliceWindowsChanged();
    return this;
  }
  delete(key) {
    const removed = super.delete(key);
    if (removed) notifySliceWindowsChanged();
    return removed;
  }
}
const sliceWindows = new SliceWindowMap();
let sliceWindowsNotifyQueued = false;
function openSliceWindowIds() {
  return Array.from(sliceWindows.entries())
    .filter(([, win]) => win && !win.isDestroyed())
    .map(([id]) => id);
}
function notifySliceWindowsChanged() {
  if (sliceWindowsNotifyQueued) return;
  sliceWindowsNotifyQueued = true;
  setImmediate(() => {
    sliceWindowsNotifyQueued = false;
    syncSimWindowLayers();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try { mainWindow.webContents.send('slice-windows-changed', openSliceWindowIds()); } catch { /* closing */ }
  });
}
// Placement config staged by `configure_next_output_window` IPC and
// consumed by the next setWindowOpenHandler call for the WebGPU
// zero-copy output window. Cleared after consumption (or after a 5s
// timeout to avoid cross-call leakage).
let pendingOutputWindowConfig = null;
// A window.open output that should become a macOS projector once created.
let nextOutputWindowFullscreen = false;
let pendingOutputWindowConfigTimer = null;
let sidecarProcess = null;
let embeddedServerModule = null;
const { buildWLEDRealtimePacket } = require('./wled-packet.cjs');
// One connected UDP socket per controller, reconnecting on its own
// (electron/wled-link.cjs). Drops and returns go to the install health log.
const wledLinks = require('./wled-link.cjs').createWledLinks({
  onChange: (info) => wledRoute.linkChange(info),
});
// The render core samples and sends WLED output itself for every controller
// it can drive alone; wledLinks stays the fallback (electron/wled-route.cjs).
// Link changes from either side are reported here once.
const wledRoute = require('./wled-route.cjs').createWledRoute({
  links: wledLinks,
  invokeCore: (command, args) => nativeRendererBroker.invoke(`native_renderer_${command}`, args),
  coreSupported: () => {
    if (!nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
    const methods = nativeRendererBroker.capabilities?.implemented_methods;
    return Array.isArray(methods) && methods.includes('wled_configure');
  },
  onChange: (info) => {
    const who = `${info.name || info.controllerId} (${info.ip}:${info.port})`;
    if (info.state === 'down') {
      console.warn(`[WLED] ${who} dropped: ${info.error}`);
      if (installMode.active()) installMode.log('wled', `${who} dropped (${info.error})`);
    } else if (info.state === 'up' && info.previous === 'down') {
      console.log(`[WLED] ${who} back after ${Math.round((info.downForMs || 0) / 1000)} s`);
      if (installMode.active()) installMode.log('wled', `${who} back after ${Math.round((info.downForMs || 0) / 1000)} s`);
    }
  },
});
const { createPixelMapOutput } = require('./pixelmap-output.cjs');
// Art-Net / sACN pixel mapping. One socket for every fixture and node.
const pixelMapOutput = createPixelMapOutput({ dgram });
// The render core samples and sends pixel-map output itself when it can;
// pixelMapOutput stays the fallback (electron/pixelmap-route.cjs).
const pixelMapRoute = require('./pixelmap-route.cjs').createPixelMapRoute({
  output: pixelMapOutput,
  invokeCore: (command, args) => nativeRendererBroker.invoke(`native_renderer_${command}`, args),
  coreSupported: () => {
    if (!nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
    const methods = nativeRendererBroker.capabilities?.implemented_methods;
    return Array.isArray(methods) && methods.includes('pixelmap_configure');
  },
});
const { createDmxInput } = require('./dmx-input.cjs');
const os = require('os');
// Art-Net / sACN DMX input. Off until the renderer starts it (opt-in).
const dmxInput = createDmxInput({
  dgram,
  onChanges: (batch) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dmx-input-changes', batch);
    // Stage Sim plays lights set to the DMX desk pattern from the same input.
    if (stage3dWindow && !stage3dWindow.isDestroyed()) stage3dWindow.webContents.send('dmx-input-changes', batch);
  },
  onStatus: (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dmx-input-status', status);
  },
  // Pixel-map output to a node on this machine, or broadcast, would
  // otherwise come straight back in as desk input.
  listInterfaces: () => Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list || [])
    .filter(item => item.family === 'IPv4' || item.family === 4)
    .map(item => ({ name, address: item.address }))),
  isOwnPacket: (rinfo) => {
    const port = pixelMapRoute.localPort();
    if (!port || rinfo?.port !== port) return false;
    if (rinfo.address === '127.0.0.1') return true;
    return Object.values(os.networkInterfaces()).some(list => (list || []).some(item => item.address === rinfo.address));
  },
});
let activeVideoConverterJob = null;
const activeJpegSequenceJobs = new Map();
const activeJpegFrameEncoderJobs = new Map();
const activeMp4FrameEncoderJobs = new Map();
const activeVideoLoopJobs = new Map();

// Platform flags (used elsewhere in this file)
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeOutputBase(name, fallback = 'converted-video') {
  const base = String(name || fallback)
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w .-]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return base || fallback;
}

function resolveFfmpegPath() {
  const envPath = process.env.GA_FFMPEG_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  try {
    const staticPath = require('ffmpeg-static');
    if (typeof staticPath === 'string' && staticPath) {
      const unpackedPath = staticPath.replace('app.asar', 'app.asar.unpacked');
      const candidate = fs.existsSync(unpackedPath) ? unpackedPath : staticPath;
      if (fs.existsSync(candidate)) {
        if (process.platform !== 'win32') {
          try { fs.chmodSync(candidate, 0o755); } catch { /* signed app resources may be read-only */ }
        }
        return candidate;
      }
    }
  } catch (err) {
    console.warn('[VideoConverter] ffmpeg-static unavailable, falling back to PATH:', err?.message || err);
  }

  return isWin ? 'ffmpeg.exe' : 'ffmpeg';
}

function getNativeFrameEncoderStatus() {
  let ffmpegPath = null;
  let reason = null;
  try {
    ffmpegPath = resolveFfmpegPath();
  } catch (err) {
    reason = err?.message || String(err);
  }
  return {
    available: !!ffmpegPath,
    encoder: 'ffmpeg',
    ffmpegPath,
    activeSessions: activeJpegFrameEncoderJobs.size + activeMp4FrameEncoderJobs.size,
    jpegActiveSessions: activeJpegFrameEncoderJobs.size,
    mp4ActiveSessions: activeMp4FrameEncoderJobs.size,
    reason,
  };
}

function assertAbsolutePath(filePath, label = 'file path') {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(`Invalid ${label}.`);
  }
  const normalized = path.normalize(filePath);
  if (!path.isAbsolute(normalized)) {
    throw new Error(`${label} must be an absolute path.`);
  }
  return normalized;
}

function parseFfmpegClock(value) {
  const match = String(value || '').match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  const total = h * 3600 + m * 60 + s;
  return Number.isFinite(total) ? total : null;
}

function parseDurationLine(line) {
  const match = String(line || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  const total = h * 3600 + m * 60 + s;
  return Number.isFinite(total) ? total : null;
}

function naturalCompare(a, b) {
  const ax = String(a).match(/\d+|\D+/g) || [];
  const bx = String(b).match(/\d+|\D+/g) || [];
  const len = Math.max(ax.length, bx.length);
  for (let i = 0; i < len; i++) {
    const ap = ax[i] ?? '';
    const bp = bx[i] ?? '';
    const an = /^\d+$/.test(ap) ? Number(ap) : NaN;
    const bn = /^\d+$/.test(bp) ? Number(bp) : NaN;
    if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn;
    const cmp = ap.localeCompare(bp, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
  }
  return 0;
}

function listImageSequenceFrames(folderPath) {
  const folder = assertAbsolutePath(folderPath, 'sequence folder');
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    throw new Error('Choose a folder that contains image frames.');
  }

  const exts = new Set(['.jpg', '.jpeg', '.png']);
  const frames = fs.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && exts.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => ({
      name: entry.name,
      path: path.join(folder, entry.name),
      ext: path.extname(entry.name).toLowerCase(),
    }))
    .sort((a, b) => naturalCompare(a.name, b.name));

  if (!frames.length) {
    throw new Error('No .jpg, .jpeg, or .png frames were found in that folder.');
  }

  return {
    folder,
    frames,
    frameCount: frames.length,
    firstFrame: frames[0].name,
    lastFrame: frames[frames.length - 1].name,
  };
}

function bytesToBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  if (ArrayBuffer.isView(bytes)) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (Array.isArray(bytes)) return Buffer.from(bytes);
  throw new Error('Invalid bytes payload');
}

function safeJpegSequenceBaseName(name) {
  return String(name || 'render')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'render';
}

function normalizeRawVideoPixelFormat(value, fallback = 'rgba') {
  const format = String(value || fallback).trim().toLowerCase();
  if (format.includes('bgra')) return 'bgra';
  if (format.includes('rgba')) return 'rgba';
  throw new Error(`Unsupported raw video pixel format: ${value}`);
}

function crfForVideoQuality(quality) {
  const q = String(quality || 'high').trim().toLowerCase();
  if (q === 'archive') return '14';
  if (q === 'web') return '23';
  return '18';
}

function presetForVideoQuality(quality) {
  const q = String(quality || 'high').trim().toLowerCase();
  if (q === 'archive') return 'medium';
  if (q === 'web') return 'veryfast';
  return 'fast';
}

function createMp4FrameEncoderTempDir() {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'ghost-native-mp4-'));
  require('./temp-dirs.cjs').markOwned(fs, path, dir);
  pathGrants.allowWriteDir(dir);
  return dir;
}

/**
 * Temp folders of the encoder jobs still running (a sweep leaves them), and
 * on quit: every job's ffmpeg stopped and its folder removed, there and then
 * (an async cancel would not finish before the process exits).
 */
function liveEncoderTempDirs() {
  return new Set([...activeMp4FrameEncoderJobs.values(), ...activeJpegFrameEncoderJobs.values()].map((job) => job.tempDir).filter(Boolean));
}

function removeEncoderTempDirsNow() {
  for (const jobs of [activeMp4FrameEncoderJobs, activeJpegFrameEncoderJobs]) {
    for (const job of jobs.values()) {
      job.cancelled = true;
      try { job.process?.kill('SIGKILL'); } catch { /* gone */ }
      try { if (job.tempDir) fs.rmSync(job.tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}

function writeEncoderStdin(job, buffer, frameIndex, label) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      job.process.stdin?.off?.('error', onError);
      job.process.off?.('close', onClose);
    };
    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onError = (err) => finish(err);
    const onClose = () => finish(new Error(`${label} encoder closed while writing frame ${frameIndex}.`));
    job.process.stdin?.once?.('error', onError);
    job.process.once?.('close', onClose);
    job.process.stdin.write(buffer, (err) => finish(err));
  });
}

function startJpegSequenceJob(args = {}) {
  const jobId = String(args.jobId || '').trim();
  if (!jobId) throw new Error('Missing JPEG sequence job id.');
  if (activeJpegSequenceJobs.has(jobId)) throw new Error('JPEG sequence job already exists.');

  const folderPath = assertAbsolutePath(args.folderPath, 'JPEG sequence folder');
  fs.mkdirSync(folderPath, { recursive: true });
  if (!fs.statSync(folderPath).isDirectory()) throw new Error('JPEG sequence target is not a folder.');

  const width = Math.round(clampNumber(args.width, 1, 16384, 0));
  const height = Math.round(clampNumber(args.height, 1, 16384, 0));
  const fps = clampNumber(args.fps, 1, 240, 30);
  const totalFrames = Math.round(clampNumber(args.totalFrames, 1, 10_000_000, 1));
  if (!width || !height) throw new Error('Invalid JPEG sequence dimensions.');

  const baseName = safeJpegSequenceBaseName(args.baseName);
  const pixelFormat = normalizeRawVideoPixelFormat(
    args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format,
  );
  const outputPattern = path.join(folderPath, `${baseName}_%06d.jpg`);
  const ffmpegPath = resolveFfmpegPath();
  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-y',
    '-f', 'rawvideo',
    '-pix_fmt', pixelFormat,
    '-s:v', `${width}x${height}`,
    '-framerate', String(fps),
    '-i', 'pipe:0',
    '-frames:v', String(totalFrames),
    '-c:v', 'mjpeg',
    '-q:v', '2',
    '-pix_fmt', 'yuvj444p',
    '-f', 'image2',
    '-start_number', '0',
    outputPattern,
  ];

  const child = spawn(ffmpegPath, ffmpegArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  const job = {
    id: jobId,
    process: child,
    folderPath,
    baseName,
    width,
    height,
    totalFrames,
    frameBytes: width * height * 4,
    pixelFormat,
    writtenFrames: 0,
    stderr: '',
    settled: false,
    cancelled: false,
    exitCode: null,
    exitSignal: null,
    exitPromise: null,
  };

  job.exitPromise = new Promise((resolve) => {
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      job.stderr += String(chunk);
      if (job.stderr.length > 12_000) job.stderr = job.stderr.slice(-12_000);
    });
    child.on('error', (err) => {
      job.stderr += `\n${err?.message || err}`;
    });
    child.on('close', (code, signal) => {
      job.settled = true;
      job.exitCode = code;
      job.exitSignal = signal;
      resolve({ code, signal });
    });
  });

  activeJpegSequenceJobs.set(jobId, job);
  return {
    jobId,
    outputPattern,
    ffmpegPath,
    pixelFormat,
  };
}

async function writeJpegSequenceFrame(args = {}) {
  const jobId = String(args.jobId || '').trim();
  const job = activeJpegSequenceJobs.get(jobId);
  if (!job) throw new Error('JPEG sequence job is not active.');
  if (job.settled) {
    throw new Error(`JPEG sequence encoder exited early.${job.stderr ? ` ${job.stderr.trim()}` : ''}`);
  }
  const buffer = bytesToBuffer(args.bytes);
  if (buffer.byteLength !== job.frameBytes) {
    throw new Error(`JPEG sequence frame has ${buffer.byteLength} bytes; expected ${job.frameBytes}.`);
  }
  const framePixelFormat = args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format;
  if (framePixelFormat && normalizeRawVideoPixelFormat(framePixelFormat) !== job.pixelFormat) {
    throw new Error(`JPEG sequence pixel format mismatch: got ${framePixelFormat}, expected ${job.pixelFormat}.`);
  }

  const frameIndex = Math.round(clampNumber(args.frameIndex, 0, Number.MAX_SAFE_INTEGER, job.writtenFrames));
  if (frameIndex !== job.writtenFrames) {
    throw new Error(`JPEG sequence frame order mismatch: got ${frameIndex}, expected ${job.writtenFrames}.`);
  }

  await new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      job.process.stdin?.off?.('error', onError);
      job.process.off?.('close', onClose);
    };
    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onError = (err) => finish(err);
    const onClose = () => finish(new Error(`JPEG sequence encoder closed while writing frame ${frameIndex}.`));
    job.process.stdin?.once?.('error', onError);
    job.process.once?.('close', onClose);
    job.process.stdin.write(buffer, (err) => finish(err));
  });

  job.writtenFrames++;
  return { success: true, writtenFrames: job.writtenFrames };
}

async function writeJpegSequenceFrameFile(args = {}) {
  const jobId = String(args.jobId || '').trim();
  const job = activeJpegSequenceJobs.get(jobId);
  if (!job) throw new Error('JPEG sequence job is not active.');
  if (job.settled) {
    throw new Error(`JPEG sequence encoder exited early.${job.stderr ? ` ${job.stderr.trim()}` : ''}`);
  }
  const framePath = assertAbsolutePath(
    args.path || args.filePath || args.rawPath || args.rgbaPath,
    'JPEG sequence frame file',
  );
  const stat = fs.statSync(framePath);
  if (!stat.isFile()) throw new Error('JPEG sequence frame path is not a file.');
  if (stat.size !== job.frameBytes) {
    throw new Error(`JPEG sequence frame file has ${stat.size} bytes; expected ${job.frameBytes}.`);
  }
  const framePixelFormat = args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format;
  if (framePixelFormat && normalizeRawVideoPixelFormat(framePixelFormat) !== job.pixelFormat) {
    throw new Error(`JPEG sequence frame file pixel format mismatch: got ${framePixelFormat}, expected ${job.pixelFormat}.`);
  }

  const frameIndex = Math.round(clampNumber(args.frameIndex, 0, Number.MAX_SAFE_INTEGER, job.writtenFrames));
  if (frameIndex !== job.writtenFrames) {
    throw new Error(`JPEG sequence frame order mismatch: got ${frameIndex}, expected ${job.writtenFrames}.`);
  }

  const buffer = fs.readFileSync(framePath);
  await new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      job.process.stdin?.off?.('error', onError);
      job.process.off?.('close', onClose);
    };
    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onError = (err) => finish(err);
    const onClose = () => finish(new Error(`JPEG sequence encoder closed while writing frame ${frameIndex}.`));
    job.process.stdin?.once?.('error', onError);
    job.process.once?.('close', onClose);
    job.process.stdin.write(buffer, (err) => finish(err));
  });

  job.writtenFrames++;
  if (args.deleteAfterWrite || args.delete_after_write || args.delete) {
    try { fs.unlinkSync(framePath); } catch { /* best-effort temp cleanup */ }
  }
  return { success: true, writtenFrames: job.writtenFrames };
}

async function finishJpegSequenceJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeJpegSequenceJobs.get(jobId);
  if (!job) return { success: true, alreadyFinished: true };

  try {
    if (!job.process.stdin.destroyed && !job.process.stdin.writableEnded) {
      job.process.stdin.end();
    }
  } catch { /* ignore */ }

  const { code, signal } = await job.exitPromise;
  activeJpegSequenceJobs.delete(jobId);

  if (job.cancelled) return { success: false, cancelled: true };
  if (code !== 0) {
    const detail = job.stderr.trim() || `exit code ${code}${signal ? ` (${signal})` : ''}`;
    throw new Error(`JPEG sequence encoder failed: ${detail}`);
  }
  if (job.writtenFrames !== job.totalFrames) {
    throw new Error(`JPEG sequence ended after ${job.writtenFrames} frames; expected ${job.totalFrames}.`);
  }
  return {
    success: true,
    path: job.folderPath,
    baseName: job.baseName,
    frames: job.writtenFrames,
  };
}

async function cancelJpegSequenceJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeJpegSequenceJobs.get(jobId);
  if (!job) return { success: true };
  job.cancelled = true;
  try {
    job.process.stdin?.destroy?.();
  } catch { /* ignore */ }
  try {
    job.process.kill('SIGTERM');
  } catch { /* ignore */ }
  setTimeout(() => {
    if (activeJpegSequenceJobs.get(jobId) === job) {
      try { job.process.kill('SIGKILL'); } catch { /* ignore */ }
      activeJpegSequenceJobs.delete(jobId);
    }
  }, 1500).unref?.();
  return { success: true };
}

function createJpegFrameEncoderTempDir() {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'ghost-native-jpeg-'));
  require('./temp-dirs.cjs').markOwned(fs, path, dir);
  pathGrants.allowWriteDir(dir);
  return dir;
}

function extractNextJpegFrame(job) {
  const soi = Buffer.from([0xff, 0xd8]);
  const eoi = Buffer.from([0xff, 0xd9]);
  let start = job.stdoutBuffer.indexOf(soi);
  if (start < 0) {
    if (job.stdoutBuffer.length > 1024 * 1024) {
      job.stdoutBuffer = Buffer.alloc(0);
    }
    return null;
  }
  if (start > 0) {
    job.stdoutBuffer = job.stdoutBuffer.subarray(start);
    start = 0;
  }
  const end = job.stdoutBuffer.indexOf(eoi, start + 2);
  if (end < 0) return null;
  const jpeg = Buffer.from(job.stdoutBuffer.subarray(start, end + 2));
  job.stdoutBuffer = job.stdoutBuffer.subarray(end + 2);
  return jpeg;
}

function rejectPendingJpegFrameEncodes(job, error) {
  while (job.pending.length > 0) {
    const pending = job.pending.shift();
    pending.reject(error);
  }
}

function flushJpegFrameEncoderOutput(job) {
  while (job.pending.length > 0) {
    const jpeg = extractNextJpegFrame(job);
    if (!jpeg) break;
    const pending = job.pending.shift();
    job.encodedFrames++;
    pending.resolve(jpeg);
  }
}

function startJpegFrameEncoderJob(args = {}) {
  const jobId = String(args.jobId || '').trim();
  if (!jobId) throw new Error('Missing JPEG frame encoder job id.');
  if (activeJpegFrameEncoderJobs.has(jobId)) throw new Error('JPEG frame encoder job already exists.');

  const width = Math.round(clampNumber(args.width, 1, 16384, 0));
  const height = Math.round(clampNumber(args.height, 1, 16384, 0));
  const fps = clampNumber(args.fps, 1, 240, 30);
  const totalFrames = Math.round(clampNumber(args.totalFrames, 1, 10_000_000, 1));
  if (!width || !height) throw new Error('Invalid JPEG frame encoder dimensions.');
  const pixelFormat = normalizeRawVideoPixelFormat(
    args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format,
  );
  const ffmpegPath = resolveFfmpegPath();
  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-f', 'rawvideo',
    '-pix_fmt', pixelFormat,
    '-s:v', `${width}x${height}`,
    '-framerate', String(fps),
    '-i', 'pipe:0',
    '-frames:v', String(totalFrames),
    '-c:v', 'mjpeg',
    '-q:v', '2',
    '-pix_fmt', 'yuvj444p',
    '-f', 'image2pipe',
    'pipe:1',
  ];

  const tempDir = createJpegFrameEncoderTempDir();
  let child;
  try {
    child = spawn(ffmpegPath, ffmpegArgs, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (err) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw err;
  }
  const job = {
    id: jobId,
    process: child,
    tempDir,
    width,
    height,
    totalFrames,
    frameBytes: width * height * 4,
    pixelFormat,
    writtenFrames: 0,
    encodedFrames: 0,
    pending: [],
    stdoutBuffer: Buffer.alloc(0),
    stderr: '',
    settled: false,
    cancelled: false,
    exitCode: null,
    exitSignal: null,
    exitPromise: null,
  };

  job.exitPromise = new Promise((resolve) => {
    child.stdout?.on('data', (chunk) => {
      job.stdoutBuffer = Buffer.concat([job.stdoutBuffer, Buffer.from(chunk)]);
      flushJpegFrameEncoderOutput(job);
    });
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      job.stderr += String(chunk);
      if (job.stderr.length > 12_000) job.stderr = job.stderr.slice(-12_000);
    });
    child.on('error', (err) => {
      job.stderr += `\n${err?.message || err}`;
      rejectPendingJpegFrameEncodes(job, err);
    });
    child.on('close', (code, signal) => {
      job.settled = true;
      job.exitCode = code;
      job.exitSignal = signal;
      if (job.pending.length > 0) {
        const detail = job.stderr.trim() || `exit code ${code}${signal ? ` (${signal})` : ''}`;
        rejectPendingJpegFrameEncodes(job, new Error(`JPEG frame encoder closed early: ${detail}`));
      }
      resolve({ code, signal });
    });
  });

  activeJpegFrameEncoderJobs.set(jobId, job);
  return {
    jobId,
    tempDir,
    ffmpegPath,
    pixelFormat,
  };
}

async function encodeJpegFrameFromFile(args = {}) {
  const jobId = String(args.jobId || '').trim();
  const job = activeJpegFrameEncoderJobs.get(jobId);
  if (!job) throw new Error('JPEG frame encoder job is not active.');
  if (job.settled) {
    throw new Error(`JPEG frame encoder exited early.${job.stderr ? ` ${job.stderr.trim()}` : ''}`);
  }
  const framePath = assertAbsolutePath(
    args.path || args.filePath || args.rawPath || args.rgbaPath,
    'JPEG frame encoder raw frame file',
  );
  const resolvedFramePath = path.resolve(framePath);
  const resolvedTempDir = path.resolve(job.tempDir);
  if (!resolvedFramePath.startsWith(`${resolvedTempDir}${path.sep}`)) {
    throw new Error('JPEG frame encoder raw frame must live in its temp folder.');
  }
  const stat = fs.statSync(resolvedFramePath);
  if (!stat.isFile()) throw new Error('JPEG frame encoder raw frame path is not a file.');
  if (stat.size !== job.frameBytes) {
    throw new Error(`JPEG frame encoder raw frame has ${stat.size} bytes; expected ${job.frameBytes}.`);
  }
  const framePixelFormat = args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format;
  if (framePixelFormat && normalizeRawVideoPixelFormat(framePixelFormat) !== job.pixelFormat) {
    throw new Error(`JPEG frame encoder pixel format mismatch: got ${framePixelFormat}, expected ${job.pixelFormat}.`);
  }
  const frameIndex = Math.round(clampNumber(args.frameIndex, 0, Number.MAX_SAFE_INTEGER, job.writtenFrames));
  if (frameIndex !== job.writtenFrames) {
    throw new Error(`JPEG frame encoder frame order mismatch: got ${frameIndex}, expected ${job.writtenFrames}.`);
  }

  const buffer = fs.readFileSync(resolvedFramePath);
  let pendingRef = null;
  const jpegPromise = new Promise((resolve, reject) => {
    pendingRef = { resolve, reject };
    job.pending.push(pendingRef);
  });

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        job.process.stdin?.off?.('error', onError);
        job.process.off?.('close', onClose);
      };
      const finish = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onError = (err) => finish(err);
      const onClose = () => finish(new Error(`JPEG frame encoder closed while writing frame ${frameIndex}.`));
      job.process.stdin?.once?.('error', onError);
      job.process.once?.('close', onClose);
      job.process.stdin.write(buffer, (err) => finish(err));
    });
  } catch (err) {
    const index = job.pending.indexOf(pendingRef);
    if (index >= 0) job.pending.splice(index, 1);
    pendingRef?.reject?.(err);
    await jpegPromise.catch(() => {});
    throw err;
  } finally {
    if (args.deleteAfterWrite || args.delete_after_write || args.delete) {
      try { fs.unlinkSync(resolvedFramePath); } catch { /* best-effort temp cleanup */ }
    }
  }

  job.writtenFrames++;
  const jpeg = await jpegPromise;
  return { success: true, frameIndex, bytes: jpeg, byteLength: jpeg.byteLength };
}

async function finishJpegFrameEncoderJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeJpegFrameEncoderJobs.get(jobId);
  if (!job) return { success: true, alreadyFinished: true };

  try {
    if (!job.process.stdin.destroyed && !job.process.stdin.writableEnded) {
      job.process.stdin.end();
    }
  } catch { /* ignore */ }

  const { code, signal } = await job.exitPromise;
  activeJpegFrameEncoderJobs.delete(jobId);
  try { fs.rmSync(job.tempDir, { recursive: true, force: true }); } catch { /* ignore */ }

  if (job.cancelled) return { success: false, cancelled: true };
  if (code !== 0) {
    const detail = job.stderr.trim() || `exit code ${code}${signal ? ` (${signal})` : ''}`;
    throw new Error(`JPEG frame encoder failed: ${detail}`);
  }
  if (job.writtenFrames !== job.totalFrames || job.encodedFrames !== job.totalFrames) {
    throw new Error(`JPEG frame encoder ended after ${job.encodedFrames}/${job.writtenFrames} frames; expected ${job.totalFrames}.`);
  }
  return {
    success: true,
    frames: job.encodedFrames,
  };
}

async function cancelJpegFrameEncoderJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeJpegFrameEncoderJobs.get(jobId);
  if (!job) return { success: true };
  job.cancelled = true;
  rejectPendingJpegFrameEncodes(job, new Error('JPEG frame encoder was cancelled.'));
  try {
    job.process.stdin?.destroy?.();
  } catch { /* ignore */ }
  try {
    job.process.kill('SIGTERM');
  } catch { /* ignore */ }
  try { fs.rmSync(job.tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  activeJpegFrameEncoderJobs.delete(jobId);
  setTimeout(() => {
    try { job.process.kill('SIGKILL'); } catch { /* ignore */ }
  }, 1500).unref?.();
  return { success: true };
}

/**
 * A frame-encoder job fed by one renderer (the Stage Sim's Rec and reels, an
 * export) has no one to finish it once that page is gone: closed, reloaded
 * or crashed. Without this, ffmpeg kept running and a partial file stayed
 * in the generated-video folder. `cancel` runs once when the page goes; the
 * returned detach stops watching (the job finished or was cancelled).
 */
function watchEncoderJobOwner(owner, label, shouldCancel, cancel) {
  if (!owner || typeof owner.once !== 'function') return () => {};
  let done = false;
  const gone = (why) => {
    if (done) return;
    detach();
    if (!shouldCancel()) return;
    console.warn(`[Encoder] ${label}: the page that fed it ${why}; cancelling.`);
    void Promise.resolve().then(cancel).catch(() => {});
  };
  const onDestroyed = () => gone('closed');
  const onCrashed = () => gone('crashed');
  const onNavigate = (details) => {
    if (details?.isMainFrame && !details.isSameDocument) gone('reloaded');
  };
  const detach = () => {
    if (done) return;
    done = true;
    owner.removeListener('destroyed', onDestroyed);
    owner.removeListener('render-process-gone', onCrashed);
    owner.removeListener('did-start-navigation', onNavigate);
  };
  owner.once('destroyed', onDestroyed);
  owner.once('render-process-gone', onCrashed);
  owner.on('did-start-navigation', onNavigate);
  if (owner.isDestroyed?.()) onDestroyed();
  return detach;
}

function startMp4FrameEncoderJob(args = {}) {
  const jobId = String(args.jobId || '').trim();
  if (!jobId) throw new Error('Missing MP4 frame encoder job id.');
  if (activeMp4FrameEncoderJobs.has(jobId)) throw new Error('MP4 frame encoder job already exists.');

  const width = Math.round(clampNumber(args.width, 1, 16384, 0));
  const height = Math.round(clampNumber(args.height, 1, 16384, 0));
  const fps = clampNumber(args.fps, 1, 240, 30);
  const requestedTotalFrames = Number(args.totalFrames);
  const totalFrames = Number.isFinite(requestedTotalFrames) && requestedTotalFrames > 0
    ? Math.round(clampNumber(requestedTotalFrames, 1, 10_000_000, 1))
    : 0;
  if (!width || !height) throw new Error('Invalid MP4 frame encoder dimensions.');
  const pixelFormat = normalizeRawVideoPixelFormat(
    args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format,
  );
  const quality = String(args.quality || 'high').trim().toLowerCase();
  const { recordingCodec, recordingEncoderArgs } = require('./recording-formats.cjs');
  const codec = recordingCodec(args.codec);
  // Live fallback capture reads the program output unless the recorder
  // asked for the record target or one Screen ("slice:<id>").
  const captureSource = typeof args.captureSource === 'string'
    && (args.captureSource === 'record_target' || /^slice:[^\s]+$/.test(args.captureSource))
    ? args.captureSource : null;
  const requestedName = String(args.outputName || args.filename || 'Offline Render.mp4');
  const outputPath = safeGeneratedVideoPath(codec.id === 'h264'
    ? requestedName
    : `${requestedName.replace(/\.[a-z0-9]{2,4}$/i, '')}.${codec.extension}`);
  const ffmpegPath = resolveFfmpegPath();
  const ffmpegArgs = codec.id !== 'h264' ? recordingEncoderArgs({
    codec: codec.id, width, height, fps, quality, outputPath, pixelFormat,
    hardwareProRes: args.hardwareProRes === true, totalFrames,
  }) : [
    '-hide_banner',
    '-loglevel', 'warning',
    '-y',
    '-f', 'rawvideo',
    '-pix_fmt', pixelFormat,
    '-s:v', `${width}x${height}`,
    '-framerate', require('./recording-formats.cjs').ffmpegRate(fps),
    '-i', 'pipe:0',
    ...(totalFrames > 0 ? ['-frames:v', String(totalFrames)] : []),
    '-an',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', crfForVideoQuality(quality),
    '-preset', presetForVideoQuality(quality),
    '-movflags', '+faststart',
    outputPath,
  ];

  // Made last, so nothing above can throw and leave it behind.
  const tempDir = createMp4FrameEncoderTempDir();
  let child;
  try {
    child = spawn(ffmpegPath, ffmpegArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (err) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
    throw err;
  }
  const job = {
    id: jobId,
    process: child,
    tempDir,
    outputPath,
    width,
    height,
    fps,
    totalFrames,
    frameBytes: width * height * 4,
    pixelFormat,
    quality,
    codec: codec.id,
    captureSource,
    writtenFrames: 0,
    stderr: '',
    settled: false,
    cancelled: false,
    exitCode: null,
    exitSignal: null,
    exitPromise: null,
  };

  job.exitPromise = new Promise((resolve) => {
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      job.stderr += String(chunk);
      if (job.stderr.length > 12_000) job.stderr = job.stderr.slice(-12_000);
    });
    child.on('error', (err) => {
      job.stderr += `\n${err?.message || err}`;
    });
    child.on('close', (code, signal) => {
      job.settled = true;
      job.exitCode = code;
      job.exitSignal = signal;
      resolve({ code, signal });
    });
  });

  activeMp4FrameEncoderJobs.set(jobId, job);
  return {
    jobId,
    outputPath,
    tempDir,
    ffmpegPath,
    pixelFormat,
    codec: codec.id,
    extension: codec.extension,
    mime: codec.mime,
  };
}

async function writeMp4FrameEncoderFrame(args = {}) {
  const jobId = String(args.jobId || '').trim();
  const job = activeMp4FrameEncoderJobs.get(jobId);
  if (!job) throw new Error('MP4 frame encoder job is not active.');
  if (job.settled) {
    throw new Error(`MP4 frame encoder exited early.${job.stderr ? ` ${job.stderr.trim()}` : ''}`);
  }
  const buffer = bytesToBuffer(args.bytes);
  if (buffer.byteLength !== job.frameBytes) {
    throw new Error(`MP4 frame has ${buffer.byteLength} bytes; expected ${job.frameBytes}.`);
  }
  const framePixelFormat = args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format;
  if (framePixelFormat && normalizeRawVideoPixelFormat(framePixelFormat) !== job.pixelFormat) {
    throw new Error(`MP4 frame pixel format mismatch: got ${framePixelFormat}, expected ${job.pixelFormat}.`);
  }

  const frameIndex = Math.round(clampNumber(args.frameIndex, 0, Number.MAX_SAFE_INTEGER, job.writtenFrames));
  if (frameIndex !== job.writtenFrames) {
    throw new Error(`MP4 frame order mismatch: got ${frameIndex}, expected ${job.writtenFrames}.`);
  }

  // Live recorders pass `repeat` when a capture arrived late: the same
  // picture fills every slot it covers, so the file keeps wall-clock time
  // without sending the pixels over IPC again.
  const repeat = Math.round(clampNumber(args.repeat, 1, 600, 1));
  for (let i = 0; i < repeat; i++) {
    await writeEncoderStdin(job, buffer, frameIndex + i, 'MP4 frame');
    job.writtenFrames++;
  }
  return { success: true, writtenFrames: job.writtenFrames };
}

async function writeMp4FrameEncoderFrameFile(args = {}) {
  const jobId = String(args.jobId || '').trim();
  const job = activeMp4FrameEncoderJobs.get(jobId);
  if (!job) throw new Error('MP4 frame encoder job is not active.');
  if (job.settled) {
    throw new Error(`MP4 frame encoder exited early.${job.stderr ? ` ${job.stderr.trim()}` : ''}`);
  }
  const framePath = assertAbsolutePath(
    args.path || args.filePath || args.rawPath || args.rgbaPath,
    'MP4 raw frame file',
  );
  const resolvedFramePath = path.resolve(framePath);
  const resolvedTempDir = path.resolve(job.tempDir);
  if (!resolvedFramePath.startsWith(`${resolvedTempDir}${path.sep}`)) {
    throw new Error('MP4 raw frame must live in its temp folder.');
  }
  const stat = await fs.promises.stat(resolvedFramePath);
  if (!stat.isFile()) throw new Error('MP4 raw frame path is not a file.');
  if (stat.size !== job.frameBytes) {
    throw new Error(`MP4 raw frame file has ${stat.size} bytes; expected ${job.frameBytes}.`);
  }
  const framePixelFormat = args.pixelFormat || args.pixel_format || args.rawPixelFormat || args.raw_pixel_format;
  if (framePixelFormat && normalizeRawVideoPixelFormat(framePixelFormat) !== job.pixelFormat) {
    throw new Error(`MP4 raw frame file pixel format mismatch: got ${framePixelFormat}, expected ${job.pixelFormat}.`);
  }

  const frameIndex = Math.round(clampNumber(args.frameIndex, 0, Number.MAX_SAFE_INTEGER, job.writtenFrames));
  if (frameIndex !== job.writtenFrames) {
    throw new Error(`MP4 frame order mismatch: got ${frameIndex}, expected ${job.writtenFrames}.`);
  }

  const buffer = await fs.promises.readFile(resolvedFramePath);
  await writeEncoderStdin(job, buffer, frameIndex, 'MP4 frame');
  job.writtenFrames++;
  if (args.deleteAfterWrite || args.delete_after_write || args.delete) {
    try { fs.unlinkSync(resolvedFramePath); } catch { /* best-effort temp cleanup */ }
  }
  return { success: true, writtenFrames: job.writtenFrames };
}

async function captureLiveMp4Frame(args = {}, clockOwned = false) {
    const job = activeMp4FrameEncoderJobs.get(String(args.jobId || ''));
    // These used to fail silently. A refused capture stops the live clock, so
    // one quiet refusal left a take "recording" into an empty file with
    // nothing in the log to say why. Report each reason once per take.
    const refuse = (error) => {
      if (job) {
        job.refusalsLogged ??= new Set();
        if (!job.refusalsLogged.has(error)) {
          job.refusalsLogged.add(error);
          console.warn(`[Recorder] live capture refused (frames ${args.fromIndex}-${args.toIndex}, written ${job.writtenFrames}): ${error}`);
        }
      }
      return { success: false, error };
    };
    if (!job || job.settled || job.cancelled || job.closing) return refuse('Recording encoder is not running');
    if (job.liveClock && !clockOwned) return refuse('Recording capture is owned by the live clock');
    if (job.captureBusy) return refuse('Recording capture already in progress');
    const from = Number(args.fromIndex), to = Number(args.toIndex);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from !== job.writtenFrames || to < from || to - from >= 120) {
      return refuse('Invalid recording frame range');
    }
    if (job.pixelFormat !== 'bgra') return refuse('Native live capture requires BGRA');
    job.captureBusy = true;
    try {
      const { createNativeFrameSink } = require('./native-frame-stream.cjs');
      // Wait as long as the broker lets the core take over the request: on a
      // software adapter that is several times the GPU budget.
      job.frameSink ??= await createNativeFrameSink({
        write: chunk => writeEncoderStdin(job, chunk, job.writtenFrames, 'Native live frame'),
        timeoutMs: 15000 * nativeRendererBroker.rpcTimeoutScale(),
      });
      const snapshot = await job.frameSink.capture(job.frameBytes * (to - from + 1),
        sink => nativeRendererBroker.invoke('native_renderer_stream_output_frame', {
          ...sink, width: job.width, height: job.height, copies: to - from + 1,
          ...(job.captureSource ? { capture_source: job.captureSource } : {}),
        }));
      job.writtenFrames = to + 1;
      return { success: true, snapshot };
    } catch (error) {
      // A partial raw frame cannot safely be retried into the same encoder.
      // Say why before cancelling: every later frame only reports "Recording
      // encoder is not running", so this is the one place the cause survives.
      console.warn(`[Recorder] live frame capture failed at frame ${job.writtenFrames}; cancelling the take:`, error?.message || error);
      await cancelMp4FrameEncoderJob(job.id);
      return { success: false, error: error?.message || String(error) };
    } finally { job.captureBusy = false; }
}

/**
 * An offline render's frame, straight from the render core to the encoder:
 * the core makes the frame at `time` (stepping by `step_seconds`) and sends
 * its pixels over the job's loopback frame sink into ffmpeg's stdin. No raw
 * file per frame (33 MB at 4K) and no pixels through the renderer. The core
 * waits for the sink's OK, which comes once ffmpeg has taken the bytes, so
 * at most one frame is in flight.
 */
async function renderMp4FrameEncoderFrame(args = {}) {
  const job = activeMp4FrameEncoderJobs.get(String(args.jobId || ''));
  if (!job || job.settled || job.cancelled || job.closing) {
    return { success: false, error: `MP4 frame encoder is not running.${job?.stderr ? ` ${job.stderr.trim()}` : ''}` };
  }
  if (job.liveClock) return { success: false, error: 'Recording capture is owned by the live clock' };
  if (job.captureBusy) return { success: false, error: 'A frame is already being rendered' };
  const frameIndex = Number(args.frameIndex);
  if (!Number.isSafeInteger(frameIndex) || frameIndex !== job.writtenFrames) {
    return { success: false, error: `MP4 frame order mismatch: got ${args.frameIndex}, expected ${job.writtenFrames}.` };
  }
  const params = {};
  for (const key of ['time', 'frame_index', 'step_seconds']) {
    if (Number.isFinite(Number(args[key]))) params[key] = Number(args[key]);
  }
  job.captureBusy = true;
  job.streamedBytes = 0;
  try {
    const { createNativeFrameSink } = require('./native-frame-stream.cjs');
    job.frameSink ??= await createNativeFrameSink({
      write: (chunk) => { job.streamedBytes += chunk.length; return writeEncoderStdin(job, chunk, job.writtenFrames, 'MP4 frame'); },
      timeoutMs: 60000 * nativeRendererBroker.rpcTimeoutScale(),
    });
    // send(), not invoke(): invoke turns the core's error into null, and the
    // sink would then wait out its timeout for bytes that never come.
    const snapshot = await job.frameSink.capture(job.frameBytes, async (sink) => {
      const result = await nativeRendererBroker.send('export_frame_snapshot', {
        ...params, stream_port: sink.port, stream_token: sink.token, stream_bytes: job.frameBytes,
      }, { timeoutMs: 30000 });
      if (!result) throw new Error('The render core is not running.');
      return result;
    });
    job.writtenFrames++;
    return { success: true, snapshot };
  } catch (error) {
    let message = error?.message || String(error);
    // The core hung up mid-frame: it quit or crashed.
    if (message === 'Native frame stream closed') message = `The render core stopped while making frame ${frameIndex} (it quit or crashed), so the render could not go on.`;
    // Nothing reached ffmpeg: the job is still whole (the core may not stream).
    if (!job.streamedBytes) return { success: false, error: message, untouched: true };
    // Part of a frame is in the encoder: the file cannot be continued.
    console.warn(`[Encoder] offline frame ${frameIndex} failed part way; cancelling:`, message);
    await cancelMp4FrameEncoderJob(job.id);
    return { success: false, error: message };
  } finally {
    job.captureBusy = false;
  }
}

async function finishMp4FrameEncoderJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeMp4FrameEncoderJobs.get(jobId);
  if (!job) return { success: true, alreadyFinished: true };
  job.detachCaptureOwner?.();
  job.detachEncoderOwner?.();
  await job.liveClock?.stop();
  job.closing = true;
  await job.frameSink?.close();
  // Frame i of a live-clock job was captured at liveStartedUnixMs + i / fps.
  const audioTap = job.audioTap;
  job.audioTap = null;
  const nativeAudio = settleRecordingAudioTap(audioTap, job.outputPath, job.liveStartedUnixMs ?? 0);

  try {
    if (!job.process.stdin.destroyed && !job.process.stdin.writableEnded) {
      job.process.stdin.end();
    }
  } catch { /* ignore */ }

  const { code, signal } = await job.exitPromise;
  activeMp4FrameEncoderJobs.delete(jobId);
  try { fs.rmSync(job.tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  if (audioTap && (job.cancelled || code !== 0 || job.writtenFrames <= 0)) {
    await nativeAudio;
    discardPendingRecordingAudio(pendingNativeRecordingAudio.get(job.outputPath));
    pendingNativeRecordingAudio.delete(job.outputPath);
  }

  if (job.cancelled) return { success: false, cancelled: true };
  if (code !== 0) {
    try { fs.rmSync(job.outputPath, { force: true }); } catch { /* ignore */ }
    const detail = job.stderr.trim() || `exit code ${code}${signal ? ` (${signal})` : ''}`;
    throw new Error(`MP4 frame encoder failed: ${detail}`);
  }
  if (job.totalFrames > 0 && job.writtenFrames !== job.totalFrames) {
    try { fs.rmSync(job.outputPath, { force: true }); } catch { /* ignore */ }
    throw new Error(`MP4 frame encoder ended after ${job.writtenFrames} frames; expected ${job.totalFrames}.`);
  }
  if (job.totalFrames <= 0 && job.writtenFrames <= 0) {
    try { fs.rmSync(job.outputPath, { force: true }); } catch { /* ignore */ }
    throw new Error('MP4 frame encoder ended without any frames.');
  }
  const stat = fs.statSync(job.outputPath);
  if (!stat.size) throw new Error('MP4 frame encoder produced an empty file.');
  return {
    success: true,
    outputPath: job.outputPath,
    size: stat.size,
    frames: job.writtenFrames,
    nativeAudio: await nativeAudio,
  };
}

async function cancelMp4FrameEncoderJob(jobIdInput) {
  const jobId = String(jobIdInput || '').trim();
  const job = activeMp4FrameEncoderJobs.get(jobId);
  if (!job) return { success: true };
  job.cancelled = true;
  job.detachCaptureOwner?.();
  job.detachEncoderOwner?.();
  job.liveClock?.cancel();
  await job.frameSink?.close();
  const audioTap = job.audioTap;
  job.audioTap = null;
  await audioTap?.cancel().catch(() => null);
  try {
    job.process.stdin?.destroy?.();
  } catch { /* ignore */ }
  try {
    job.process.kill('SIGTERM');
  } catch { /* ignore */ }
  try { fs.rmSync(job.tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(job.outputPath, { force: true }); } catch { /* ignore */ }
  activeMp4FrameEncoderJobs.delete(jobId);
  setTimeout(() => {
    try { job.process.kill('SIGKILL'); } catch { /* ignore */ }
  }, 1500).unref?.();
  return { success: true };
}

function makeConcatList(frames, fps) {
  const tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'ghost-arcade-seq-'));
  const listPath = path.join(tmpDir, 'frames.ffconcat');
  fs.writeFileSync(listPath, sequenceConcatText(frames.map(frame => frame.path), fps), 'utf8');
  return { tmpDir, listPath };
}

const LOOP_TRANSITIONS = new Set([
  'fade', 'dissolve', 'pixelize',
  'rectcrop', 'distance',
  'fadeblack', 'fadewhite', 'fadegrays', 'fadefast', 'fadeslow',
  'wipeleft', 'wiperight', 'wipeup', 'wipedown',
  'wipetl', 'wipetr', 'wipebl', 'wipebr',
  'slideleft', 'slideright', 'slideup', 'slidedown',
  'smoothleft', 'smoothright', 'smoothup', 'smoothdown',
  'circlecrop', 'circleclose', 'circleopen',
  'radial', 'horzclose', 'horzopen', 'vertclose', 'vertopen',
  'diagtl', 'diagtr', 'diagbl', 'diagbr',
  'hlslice', 'hrslice', 'vuslice', 'vdslice',
  'hblur', 'squeezeh', 'squeezev', 'zoomin',
  'hlwind', 'hrwind', 'vuwind', 'vdwind',
  'coverleft', 'coverright', 'coverup', 'coverdown',
  'revealleft', 'revealright', 'revealup', 'revealdown',
  'ghost-scanline-glitch',
  'ghost-block-glitch',
  'ghost-chroma-stagger',
  'ghost-tape-tear',
  'ghost-signal-pulse',
]);

const LOOP_CUSTOM_TRANSITION_EXPRESSIONS = new Map([
  ['ghost-scanline-glitch', 'if(gt(P+0.08*PLANE,0.18+0.64*mod(floor(Y/6),7)/6),B,A)'],
  ['ghost-block-glitch', 'if(gt(P,0.12+0.76*mod(floor(X/64)*13+floor(Y/48)*7,19)/18),B,A)'],
  ['ghost-chroma-stagger', 'if(gt(P+0.13*(PLANE-1),0.15+0.7*mod(floor(Y/20)+floor(X/80),5)/4),B,A)'],
  ['ghost-tape-tear', 'if(gt(P+0.25*sin(Y*0.12+P*12),0.48),B,A)'],
  ['ghost-signal-pulse', 'if(gt(P+0.18*sin((floor(Y/18)+floor(X/90))*2+P*18),0.58),B,A)'],
  ['hlwind', 'if(gt(P+0.12*sin(Y*0.14),X/W),B,A)'],
  ['hrwind', 'if(gt(P+0.12*sin(Y*0.14),(W-X)/W),B,A)'],
  ['vuwind', 'if(gt(P+0.12*sin(X*0.14),(H-Y)/H),B,A)'],
  ['vdwind', 'if(gt(P+0.12*sin(X*0.14),Y/H),B,A)'],
  ['coverleft', 'if(gt(P,X/W),B,A)'],
  ['coverright', 'if(gt(P,(W-X)/W),B,A)'],
  ['coverup', 'if(gt(P,(H-Y)/H),B,A)'],
  ['coverdown', 'if(gt(P,Y/H),B,A)'],
  ['revealleft', 'A*(1-clip((P-X/W)*8+0.5,0,1))+B*clip((P-X/W)*8+0.5,0,1)'],
  ['revealright', 'A*(1-clip((P-(W-X)/W)*8+0.5,0,1))+B*clip((P-(W-X)/W)*8+0.5,0,1)'],
  ['revealup', 'A*(1-clip((P-(H-Y)/H)*8+0.5,0,1))+B*clip((P-(H-Y)/H)*8+0.5,0,1)'],
  ['revealdown', 'A*(1-clip((P-Y/H)*8+0.5,0,1))+B*clip((P-Y/H)*8+0.5,0,1)'],
]);

function safeLoopTransition(value) {
  const name = String(value || 'fade').trim();
  return LOOP_TRANSITIONS.has(name) ? name : 'fade';
}

function loopXfadeOptions(value, fadeDuration, xfadeOffset) {
  const transition = safeLoopTransition(value);
  const expr = LOOP_CUSTOM_TRANSITION_EXPRESSIONS.get(transition);
  if (expr) {
    return `transition=custom:duration=${fadeDuration.toFixed(3)}:offset=${xfadeOffset.toFixed(3)}:expr='${expr}'`;
  }
  return `transition=${transition}:duration=${fadeDuration.toFixed(3)}:offset=${xfadeOffset.toFixed(3)}`;
}

function evenDimension(value, fallback) {
  const n = Math.round(clampNumber(value, 2, 8192, fallback));
  return Math.max(2, n % 2 === 0 ? n : n - 1);
}

function extensionFromVideoMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return '.webm';
  if (m.includes('quicktime')) return '.mov';
  return '.mp4';
}

function safeGeneratedVideoFilename(filename, mime = 'video/mp4') {
  const parsed = path.parse(String(filename || 'asset'));
  const base = (parsed.name || 'asset')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'asset';
  const ext = (parsed.ext && parsed.ext.length <= 12)
    ? parsed.ext.replace(/[^a-zA-Z0-9.]/g, '')
    : extensionFromVideoMime(mime);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(36).slice(2, 8);
  return `${base}_${stamp}_${rand}${ext || extensionFromVideoMime(mime)}`;
}

function safeGeneratedVideoPath(filename) {
  const dir = path.join(app.getPath('userData'), 'project-assets');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, safeGeneratedVideoFilename(filename || 'Loop.mp4', 'video/mp4'));
}

function videoBitrateForSize(width, height) {
  const pixels = Math.max(0, Number(width) || 0) * Math.max(0, Number(height) || 0);
  if (pixels >= 7_000_000) return '65000k'; // 4K-ish
  if (pixels >= 3_000_000) return '42000k';
  if (pixels >= 1_800_000) return '26000k'; // 1080p-ish
  if (pixels >= 900_000) return '16000k';
  return '10000k';
}

function videoLoopEncoderArgs(outputPath, meta = {}, preferHardware = true) {
  const common = [
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-max_muxing_queue_size', '1024',
    '-an',
    ...(meta.transition
      ? ['-metadata', `ghost_arcade_transition=${safeLoopTransition(meta.transition)}`]
      : []),
    outputPath,
  ];

  if (preferHardware && process.platform === 'darwin') {
    return [
      '-map', '[outv]',
      '-c:v', 'h264_videotoolbox',
      '-b:v', videoBitrateForSize(meta.width, meta.height),
      '-profile:v', 'high',
      '-allow_sw', '1',
      ...common,
    ];
  }

  return [
    '-map', '[outv]',
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '18',
    ...common,
  ];
}

function writeTempVideoFile(prefix, filename, bytes) {
  const tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), prefix));
  const filePath = path.join(tmpDir, filename);
  fs.writeFileSync(filePath, bytesToBuffer(bytes));
  return { tmpDir, filePath };
}

function resolveLoopInput(args = {}, fieldPrefix = 'input') {
  const pathKey = `${fieldPrefix}Path`;
  const bytesKey = `${fieldPrefix}Bytes`;
  if (typeof args[pathKey] === 'string' && args[pathKey]) {
    const filePath = assertAbsolutePath(args[pathKey], `${fieldPrefix} path`);
    if (!fs.existsSync(filePath)) throw new Error(`${fieldPrefix} video not found.`);
    return { filePath, cleanup: () => {} };
  }

  if (args[bytesKey]) {
    const staged = writeTempVideoFile(`ghost-arcade-${fieldPrefix}-`, `${fieldPrefix}.mp4`, args[bytesKey]);
    return {
      filePath: staged.filePath,
      cleanup: () => {
        try { fs.rmSync(staged.tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
      },
    };
  }

  throw new Error(`Missing ${fieldPrefix} video.`);
}

function probeVideoMetadata(inputPath) {
  return new Promise((resolve) => {
    const ffmpegPath = resolveFfmpegPath();
    const child = spawn(ffmpegPath, ['-hide_banner', '-i', inputPath], { windowsHide: true });
    const meta = { duration: 0, width: 0, height: 0 };
    let settled = false;
    let timeout = null;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      try { child.kill('SIGKILL'); } catch { /* ffmpeg usually exits by itself */ }
      resolve(meta);
    };

    timeout = setTimeout(settle, 15000);
    timeout.unref?.();

    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      for (const rawLine of String(chunk).split(/\r?\n/)) {
        const line = rawLine.trim();
        const duration = parseDurationLine(line);
        if (duration && duration > 0) meta.duration = duration;

        if (line.includes('Video:')) {
          const dim = line.match(/,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)/);
          if (dim) {
            const w = Number(dim[1]);
            const h = Number(dim[2]);
            if (Number.isFinite(w) && Number.isFinite(h)) {
              meta.width = w;
              meta.height = h;
            }
          }
        }

        if (meta.duration > 0 && meta.width > 0 && meta.height > 0) {
          settle();
        }
      }
    });
    child.on('error', settle);
    child.on('close', () => {
      settle();
    });
  });
}

function probeVideoDurationByDecode(inputPath) {
  return new Promise((resolve) => {
    const ffmpegPath = resolveFfmpegPath();
    const child = spawn(ffmpegPath, [
      '-hide_banner',
      '-nostdin',
      '-i', inputPath,
      '-map', '0:v:0',
      '-f', 'null',
      '-',
    ], { windowsHide: true });

    let bestDuration = 0;
    let settled = false;
    let timeout = null;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      try { child.kill('SIGKILL'); } catch { /* ffmpeg usually exits by itself */ }
      resolve(bestDuration);
    };

    timeout = setTimeout(settle, 5 * 60 * 1000);
    timeout.unref?.();

    const ingestLine = (line) => {
      const duration = parseDurationLine(line);
      if (duration && duration > 0) bestDuration = Math.max(bestDuration, duration);

      const timeMatch = String(line || '').match(/time=\s*(\d+:\d+:\d+(?:\.\d+)?)/);
      if (timeMatch) {
        const seconds = parseFfmpegClock(timeMatch[1]);
        if (seconds !== null && seconds > 0) bestDuration = Math.max(bestDuration, seconds);
      }
    };

    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      for (const rawLine of String(chunk).split(/\r?\n/)) {
        ingestLine(rawLine.trim());
      }
    });
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (chunk) => {
      for (const rawLine of String(chunk).split(/\r?\n/)) {
        ingestLine(rawLine.trim());
      }
    });
    child.on('error', settle);
    child.on('close', settle);
  });
}

function publishVideoLoopProgress(sender, payload) {
  if (!sender || sender.isDestroyed?.()) return;
  sender.send('video-loop-progress', {
    ...payload,
    progress: clampNumber(payload.progress ?? 0, 0, 1, 0),
  });
}

function spawnFfmpegVideoLoop({
  sender,
  jobId,
  args,
  durationSec,
  outputPath,
  startMessage,
  completeMessage,
}) {
  if (!jobId) throw new Error('Missing video loop job id.');
  if (activeVideoLoopJobs.has(jobId)) throw new Error('A video loop job with this id is already running.');

  return new Promise((resolve, reject) => {
    const ffmpegPath = resolveFfmpegPath();
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    const job = { id: jobId, process: child, cancelled: false };
    activeVideoLoopJobs.set(jobId, job);

    let stderr = '';
    let settled = false;
    let bestProgress = 0;
    let detectedDuration = durationSec > 0 ? durationSec : 0;
    const startedAt = Date.now();

    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      activeVideoLoopJobs.delete(jobId);
      fn(value);
    };

    const send = (progress, message, stage = 'rendering') => {
      const bounded = stage === 'rendering'
        ? clampNumber(progress, 0, 0.99, 0)
        : clampNumber(progress, 0, 1, 0);
      if (bounded >= bestProgress || stage !== 'rendering') {
        bestProgress = stage === 'rendering'
          ? Math.max(bestProgress, bounded)
          : bounded;
        publishVideoLoopProgress(sender, { jobId, stage, progress: bestProgress, message, outputPath });
      }
    };

    const sendPercent = (rawProgress) => {
      const bounded = clampNumber(rawProgress, 0, 0.99, 0);
      const pct = Math.max(1, Math.min(99, Math.floor(bounded * 100)));
      send(bounded, `Encoding loop (${pct}%)...`);
    };

    publishVideoLoopProgress(sender, {
      jobId,
      stage: 'rendering',
      progress: 0.01,
      message: startMessage,
      outputPath,
    });

    const heartbeat = setInterval(() => {
      const elapsed = (Date.now() - startedAt) / 1000;
      const drift = detectedDuration > 0
        ? Math.min(0.96, elapsed / Math.max(1, detectedDuration))
        : Math.min(0.88, 0.04 + (1 - Math.exp(-elapsed / 90)) * 0.84);
      send(drift, `Encoding loop (${Math.floor(elapsed)}s elapsed)...`);
    }, 1000);
    heartbeat.unref?.();

    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk);
      stderr += text;
      if (stderr.length > 12_000) stderr = stderr.slice(-12_000);

      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;

        const duration = parseDurationLine(line);
        if (duration && duration > 0) detectedDuration = duration;

        const kv = line.match(/^([A-Za-z_]+)=(.*)$/);
        if (kv) {
          const key = kv[1];
          const value = kv[2];
          if (key === 'progress' && value === 'end') {
            send(0.99, 'Finalizing loop...');
          } else if (key === 'out_time_ms' || key === 'out_time_us') {
            const raw = Number(value);
            if (Number.isFinite(raw) && detectedDuration > 0) {
              const seconds = raw > 10_000 ? raw / 1_000_000 : raw / 1000;
              sendPercent(seconds / detectedDuration);
            }
          } else if (key === 'out_time') {
            const seconds = parseFfmpegClock(value);
            if (seconds !== null && detectedDuration > 0) sendPercent(seconds / detectedDuration);
          }
          continue;
        }

        const timeMatch = line.match(/time=\s*(\d+:\d+:\d+(?:\.\d+)?)/);
        if (timeMatch && detectedDuration > 0) {
          const seconds = parseFfmpegClock(timeMatch[1]);
          if (seconds !== null) sendPercent(seconds / detectedDuration);
        }
      }
    });

    child.on('error', (err) => {
      clearInterval(heartbeat);
      settle(reject, new Error(`FFmpeg failed to start. ${err?.message || err}`));
    });

    child.on('close', (code, signal) => {
      clearInterval(heartbeat);
      if (job.cancelled) {
        publishVideoLoopProgress(sender, {
          jobId,
          stage: 'error',
          progress: bestProgress,
          message: 'Loop creation cancelled.',
          outputPath,
        });
        settle(reject, new Error('Loop creation cancelled.'));
        return;
      }
      if (code !== 0) {
        const tail = stderr.split(/\r?\n/).filter(Boolean).slice(-8).join('\n');
        settle(reject, new Error(`FFmpeg exited with code ${code}${signal ? ` (${signal})` : ''}.${tail ? `\n${tail}` : ''}`));
        return;
      }
      publishVideoLoopProgress(sender, {
        jobId,
        stage: 'complete',
        progress: 1,
        message: completeMessage,
        outputPath,
      });
      settle(resolve, { success: true, outputPath, ffmpegPath });
    });
  });
}

function publishVideoConverterProgress(sender, payload) {
  if (!sender || sender.isDestroyed?.()) return;
  const progress = clampNumber(payload.progress ?? 0, 0, 1, 0);
  sender.send('video-converter-progress', {
    ...payload,
    progress,
  });
}

const {
  conversionFormat, conversionOutputArgs, stageConversionOutput, sequenceConcatText, probeConversionInput,
  probePlaybackInput, playbackCanToneMap, choosePlaybackEncoder, playbackOutputPath, PLAYBACK_DEFAULT_LONG_EDGE,
} = require('./video-converter-options.cjs');

/** Probe a source for the Playback preset: its frame rate and HDR transfer,
 *  the H.264 encoder to use here, and whether HDR can be tone-mapped. */
async function playbackConversionOptions(ffmpegPath, inputPath, job, longEdge) {
  const probe = await probePlaybackInput(ffmpegPath, inputPath, job);
  const [encoder, tonemap] = await Promise.all([
    choosePlaybackEncoder(ffmpegPath).catch(() => 'libx264'),
    playbackCanToneMap(ffmpegPath).catch(() => false),
  ]);
  const edge = clampNumber(longEdge, 320, 7680, PLAYBACK_DEFAULT_LONG_EDGE);
  return {
    options: { playback: { probe, encoder, tonemap, longEdge: edge } },
    hdrSkipped: !!probe.transfer && !tonemap,
    encoder,
  };
}

function spawnFfmpegConversion({
  sender,
  jobId,
  args,
  durationSec,
  outputPath,
  startMessage,
  completeMessage,
  cleanup,
  finalize,
  progressMode = 'time',
  totalFrames = 0,
  reservedJob,
  ffmpegPath = resolveFfmpegPath(),
}) {
  if (activeVideoConverterJob && activeVideoConverterJob !== reservedJob) {
    throw new Error('A video conversion is already running.');
  }

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    const job = reservedJob || { id: jobId, cancelled: false, cleanup };
    job.process = child;
    activeVideoConverterJob = job;

    let stderr = '';
    let pendingLine = '';
    let settled = false;
    let bestProgress = 0;
    let detectedDuration = durationSec > 0 ? durationSec : 0;
    const startedAt = Date.now();

    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      if (activeVideoConverterJob === job) activeVideoConverterJob = null;
      try { cleanup?.(); } catch (err) { console.warn('[VideoConverter] cleanup failed:', err?.message || err); }
      fn(value);
    };

    const send = (progress, message, stage = 'converting') => {
      const bounded = stage === 'converting'
        ? clampNumber(progress, 0, 0.99, 0)
        : clampNumber(progress, 0, 1, 0);
      if (bounded >= bestProgress || stage !== 'converting') {
        bestProgress = stage === 'converting'
          ? Math.max(bestProgress, bounded)
          : bounded;
        publishVideoConverterProgress(sender, { jobId, stage, progress: bestProgress, message, outputPath });
      }
    };

    const sendPercent = (rawProgress) => {
      const bounded = clampNumber(rawProgress, 0, 0.99, 0);
      const pct = Math.max(1, Math.min(99, Math.floor(bounded * 100)));
      send(bounded, `Encoding video (${pct}%)...`);
    };

    publishVideoConverterProgress(sender, { jobId, stage: 'converting', progress: 0.01, message: startMessage, outputPath });

    const heartbeat = setInterval(() => {
      const elapsed = (Date.now() - startedAt) / 1000;
      send(bestProgress, `Encoding video (${Math.floor(elapsed)}s elapsed)...`);
    }, 1000);
    heartbeat.unref?.();

    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk);
      stderr += text;
      if (stderr.length > 12_000) stderr = stderr.slice(-12_000);

      pendingLine += text;
      const lines = pendingLine.split(/\r?\n/);
      pendingLine = (lines.pop() ?? '').slice(-16000);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const duration = parseDurationLine(line);
        if (duration && duration > 0) detectedDuration = duration;

        const kv = line.match(/^([A-Za-z_]+)=(.*)$/);
        if (kv) {
          const key = kv[1];
          const value = kv[2];
          if (progressMode === 'frames' && key === 'frame') {
            const frame = Number(value);
            if (Number.isFinite(frame) && totalFrames > 0) {
              sendPercent(frame / totalFrames);
            }
          } else if (key === 'progress' && value === 'end') {
            send(0.99, 'Finalizing video...');
          } else if (progressMode !== 'frames' && (key === 'out_time_ms' || key === 'out_time_us')) {
            const raw = Number(value);
            if (Number.isFinite(raw) && detectedDuration > 0) {
              const seconds = raw / 1_000_000;
              sendPercent(seconds / detectedDuration);
            }
          } else if (progressMode !== 'frames' && key === 'out_time') {
            const seconds = parseFfmpegClock(value);
            if (seconds !== null && detectedDuration > 0) {
              sendPercent(seconds / detectedDuration);
            }
          }
          continue;
        }

        const frameMatch = progressMode === 'frames' ? line.match(/frame=\s*(\d+)/) : null;
        if (frameMatch && totalFrames > 0) {
          sendPercent(Number(frameMatch[1]) / totalFrames);
          continue;
        }

        const timeMatch = progressMode !== 'frames' ? line.match(/time=\s*(\d+:\d+:\d+(?:\.\d+)?)/) : null;
        if (timeMatch && detectedDuration > 0) {
          const seconds = parseFfmpegClock(timeMatch[1]);
          if (seconds !== null) sendPercent(seconds / detectedDuration);
        }
      }
    });

    child.on('error', (err) => {
      clearInterval(heartbeat);
      settle(reject, new Error(`FFmpeg failed to start. ${err?.message || err}`));
    });

    child.on('close', (code, signal) => {
      clearInterval(heartbeat);
      if (job.cancelled) {
        publishVideoConverterProgress(sender, { jobId, stage: 'cancelled', progress: bestProgress, message: 'Conversion cancelled.', outputPath });
        settle(reject, new Error('Conversion cancelled.'));
        return;
      }
      if (code !== 0) {
        const tail = stderr.split(/\r?\n/).filter(Boolean).slice(-8).join('\n');
        settle(reject, new Error(`FFmpeg exited with code ${code}${signal ? ` (${signal})` : ''}.${tail ? `\n${tail}` : ''}`));
        return;
      }
      try { finalize?.(); } catch (err) { settle(reject, err); return; }
      publishVideoConverterProgress(sender, { jobId, stage: 'complete', progress: 1, message: completeMessage, outputPath });
      settle(resolve, { success: true, outputPath, ffmpegPath });
    });
  });
}

function closeAuxiliaryWindows() {
  // Hidden offscreen page hosts count as open windows and would keep the app
  // from quitting once the main window closes.
  jsSourceHost.closeAll();

  if (stage3dWindow && !stage3dWindow.isDestroyed()) {
    const win = stage3dWindow;
    stage3dWindow = null;
    win.__gaForceClose = true;
    try { win.close(); } catch {}
  } else {
    stage3dWindow = null;
  }

  if (projectionSimWindow && !projectionSimWindow.isDestroyed()) {
    const win = projectionSimWindow;
    projectionSimWindow = null;
    try { win.close(); } catch {}
  } else {
    projectionSimWindow = null;
  }

  if (outputWindow && !outputWindow.isDestroyed()) {
    const win = outputWindow;
    outputWindow = null;
    try { win.close(); } catch {}
  } else {
    outputWindow = null;
  }

  for (const [sliceId, win] of sliceWindows.entries()) {
    if (win && !win.isDestroyed()) {
      try { win.close(); } catch {}
    }
    sliceWindows.delete(sliceId);
  }

  if (spoutOsrWindow && !spoutOsrWindow.isDestroyed()) {
    try { destroySpoutOsrWindow(); } catch {}
  } else {
    spoutOsrWindow = null;
  }

  // The Preview monitor is a window too: left open, it keeps the app (and the
  // single-instance lock) alive with no editor. It must not come back either.
  previewMonitorWanted = null;
  clearPreviewMonitorReopenTimer();
  closePreviewMonitorWindow();

  try { stopSliceSenders('shutdown'); } catch {}
}

function closeAllWledSockets() {
  wledRoute.dispose();
  wledLinks.closeAll();
}

function publishStage3DFullscreenState(fullScreen) {
  if (!stage3dWindow || stage3dWindow.isDestroyed()) return;
  try {
    stage3dWindow.webContents.send('stage3d-fullscreen-changed', { fullScreen: !!fullScreen });
  } catch {}
}

// Minimised or hidden, the Stage Sim is drawn for no one: its page then drops
// the 60 fps show boost and the core's fast picture feed unless it is
// recording. backgroundThrottling is off for this window, so the page's own
// visibility state never changes.
function publishStage3DVisibility(goingAway = false) {
  if (!stage3dWindow || stage3dWindow.isDestroyed()) return;
  try {
    const visible = !goingAway && stage3dWindow.isVisible() && !stage3dWindow.isMinimized();
    stage3dWindow.webContents.send('stage3d-visibility-changed', { visible });
  } catch {}
}

function publishProjectionSimFullscreenState(fullScreen) {
  if (!projectionSimWindow || projectionSimWindow.isDestroyed()) return;
  try {
    projectionSimWindow.webContents.send('projection-sim-fullscreen-changed', { fullScreen: !!fullScreen });
  } catch {}
}

// Spout native addon
let spoutAddon = null;
let spoutAddonLoadAttempted = false;
let spoutAddonLoadError = null;
let spoutAddonLoadPath = null;
let spoutAddonLoadCandidates = [];
let textureShareSenderListLogKey = null;
let spoutOutput = null;     // SpoutOutput instance (sender)
let spoutReceiver = null;   // SpoutReceiver instance
let spoutSendActive = false;
let spoutSendCreating = false; // Prevent concurrent creation
let spoutSendName = 'ghostArcade';
let spoutFrameCount = 0;
let spoutLastLogTime = 0;

// OSR zero-copy state
let osrActive = false;       // True when OSR paint handler is forwarding to Spout
let osrCreating = false;     // Prevent concurrent OSR creation
let osrFrameCount = 0;
let osrLastLogTime = 0;
let osrWatchdog = null;
let osrPaintPump = null;
let osrFailureReason = null;
let osrPaintDiagCount = 0;
let osrSendTextureFailCount = 0;
let spoutSendW = 1920;      // Output resolution for OSR window
let spoutSendH = 1080;
let spoutCpuFallbackWarned = false;

// Native render-core output sharing. On macOS the Rust core exports its
// offscreen composite as an IOSurfaceID; SyphonOutput can publish that directly.
let nativeOutputTextureSharePump = null;
let nativeOutputTextureShareActive = false;
let nativeOutputTextureShareFrameCount = 0;
let nativeOutputTextureShareLastPublishedFrame = 0;
let nativeOutputTextureShareLastPublishedHandle = null;
let nativeOutputTextureShareLastLogTime = 0;
let nativeOutputTextureShareFailCount = 0;
let nativeOutputTextureShareInFlight = false;
let nativeOutputTextureShareWaitingForFrame = false;
let nativeOutputTextureShareWaitingForFrameLogged = false;
let nativeOutputTextureSharePromoteTimer = null;
let nativeOutputTextureSharePromoteInFlight = false;
let nativeOutputTextureSharePromoteAttempts = 0;
let nativeOutputTextureSharePromotionReason = null;
// Native sends that return false, counted apart from other failures: the
// output only falls back to OSR when they persist, then retries native.
let nativeOutputTextureShareSendFailures = 0;
let nativeOutputTextureShareSendFailingSince = 0;
let nativeOutputSendRetryTimer = null;
let nativeOutputSendRetryAttempts = 0;
const NATIVE_SEND_RETRY_LIMIT = 6;

// Embedded native editor preview presenter. This is intentionally separate
// from the external output-window path: the editor preview is a child/native
// view inside the main BrowserWindow, fed by the render core's one composite
// IOSurface/DXGI texture. No browser-side renderer or floating OS window.
let nativePreviewAddon = null;
let nativePreviewAddonLoadAttempted = false;
let nativePreviewAddonLoadError = null;
let nativePreviewAddonLoadPath = null;
let nativePreviewAddonLoadCandidates = [];
let nativePreviewPump = null;
let nativePreviewPumpInFlight = false;
let nativePreviewAttached = false;
let nativePreviewLastPresentedFrame = 0;
let nativePreviewFrameCount = 0;
let nativePreviewLastAddonFrameCount = 0;
let nativePreviewLastLogTime = 0;
let nativePreviewFailCount = 0;
let nativePreviewLastRectSignature = '';
let nativePreviewGeometryGeneration = 0;
let nativePreviewCachedTexture = null;
let nativePreviewNextTexturePollAt = 0;
/** The editor asked for its Inside view of the dome: while the core draws
 *  one, the editor preview shows it instead of the program. The output
 *  window and every Screen keep the program. */
let nativePreviewDomeViewWanted = false;
let nativePreviewLastTextureFrame = -1;
let nativePreviewLastTextureFrameAt = 0;
let nativePreviewPausedForStaleFrame = false;
// True when the last value handed to the pump came straight from the core, false
// when it is the retained cache because the query failed or timed out. A failed
// read tells us nothing about whether the core is still rendering, so it must not
// be counted as evidence of an idle frame counter.
let nativePreviewLastTextureReadWasLive = false;
// How long a run of failed reads may suppress the idle check before we accept
// that the core really is gone and let the display link stop.
const NATIVE_PREVIEW_STALE_READ_GRACE_MS = 4000;
let nativePreviewStaleReadSince = 0;

// Multi-slice zero-copy atlas state. The slice-atlas OSR window renders
// every Spout/Syphon sender slice into one atlas texture and publishes
// its packed layout; SpoutAtlasOutput sub-copies each tile into a
// per-name native sender from the single captured atlas handle.
const atlasState = {
  active: false,            // true once the atlas OSR window is forwarding
  layout: null,             // last { atlasW, atlasH, tiles, overflow }
  lastLoggedCount: -1,
};
let atlasOutput = null;       // SpoutAtlasOutput (Windows) or SyphonAtlasOutput (macOS)
let atlasOsrWindow = null;    // hidden OSR window running ?mode=slice-atlas
let atlasOsrCreating = false;
let atlasPaintPump = null;
let atlasFrameCount = 0;
let atlasLastLogTime = 0;
let atlasPaintDiagCount = 0;
let atlasSendFailCount = 0;

// ============================================================
// Sidecar: Rust WS/HTTP/Spout backend
// ============================================================

// The LAN remote's ports. Development builds can move them with WS_PORT /
// HTTP_PORT so a second copy runs beside another without the stale-port sweep
// in startNodeServer() killing the other copy's server. Packaged builds ignore
// the variables: WS_PORT is a generic name, and a stray one would point that
// sweep at somebody else's process.
function remotePort(value, fallback) {
  const port = Number(value);
  return !app.isPackaged && Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
}
let REMOTE_WS_PORT = remotePort(process.env.WS_PORT, 9001);
let REMOTE_HTTP_PORT = remotePort(process.env.HTTP_PORT, 9002);

// Ghost Arcade Studio and Ghost Arcade Pro can run at the same time, and both
// serve the LAN remote. Whichever starts second would find 9001/9002 taken, and
// its phone link would quietly reach the other app. So when the usual pair is
// busy, move to the next free pair (9011/9012, 9021/9022, ...). The QR link
// carries the ports, so a phone that scans it finds the right app.
const REMOTE_PORT_STEP = 10;
const REMOTE_PORT_TRIES = 6;

function remotePortIsFree(port) {
  const host = process.env.GA_REMOTE_BIND_HOST || '0.0.0.0';
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

async function pickRemotePorts() {
  const baseWs = REMOTE_WS_PORT;
  const baseHttp = REMOTE_HTTP_PORT;
  for (let i = 0; i < REMOTE_PORT_TRIES; i++) {
    const wsPort = baseWs + i * REMOTE_PORT_STEP;
    const httpPort = baseHttp + i * REMOTE_PORT_STEP;
    if (await remotePortIsFree(wsPort) && await remotePortIsFree(httpPort)) {
      if (i > 0) console.log(`[Main] Remote ports ${baseWs}/${baseHttp} are busy; using ${wsPort}/${httpPort}`);
      REMOTE_WS_PORT = wsPort;
      REMOTE_HTTP_PORT = httpPort;
      return;
    }
  }
  console.warn('[Main] No free remote port pair found; trying the usual ports anyway');
}

// ─── LAN remote pairing ─────────────────────────────────────────────
// The token a phone must present to the remote's WebSocket and HTTP servers
// (server/pairing.cjs). One per install, kept in userData beside the rest of
// the app's state, so a paired phone still connects after a restart.
//
// Deliberately not the MCP token. That one is issued fresh each time MCP is
// switched on, and Settings promises that toggling it revokes a client; a
// token that persists and travels over venue Wi-Fi in a QR code cannot keep
// that promise. The two share the checking code instead.
const {
  generatePairingToken,
  loadOrCreatePairingToken,
  writePairingToken,
} = require('../server/pairing.cjs');

let remotePairingToken = null;
// What makes the editor the host on the remote's servers. Never leaves this
// machine: not in the QR link, not on disk, new on every launch.
const remoteDesktopCredential = require('crypto').randomBytes(32).toString('hex');

function remotePairingFile() {
  return path.join(app.getPath('userData'), 'remote-pairing.json');
}

function getRemotePairingToken() {
  if (remotePairingToken) return remotePairingToken;
  try {
    remotePairingToken = loadOrCreatePairingToken(remotePairingFile());
  } catch (err) {
    // An unwritable profile should not leave the remote dead. A token for this
    // session still pairs; phones just scan again after a restart.
    console.error('[Main] Could not save the remote pairing token:', err?.message || err);
    remotePairingToken = generatePairingToken();
  }
  return remotePairingToken;
}

function remotePairingInfo({ host = true } = {}) {
  const info = { token: getRemotePairingToken(), wsPort: REMOTE_WS_PORT, httpPort: REMOTE_HTTP_PORT };
  return host ? { ...info, desktopCredential: remoteDesktopCredential } : info;
}

/** New token, which unpairs every phone, the ones connected right now too. */
async function resetRemotePairing() {
  const token = generatePairingToken();
  // Do not claim revocation if the old on-disk token would return at restart.
  writePairingToken(remotePairingFile(), token);
  remotePairingToken = token;
  if (embeddedServerModule?.setPairingToken) {
    // The Rust server applies it in its own process: wait until it has, so
    // the desktop's reconnect with the new token is not refused.
    await embeddedServerModule.setPairingToken(token);
  } else if (sidecarProcess) {
    // The fallback child got its token in its environment at spawn, so a new
    // token means a new child. Killing the old one drops its connections.
    const oldChild = sidecarProcess;
    const exited = new Promise(resolve => oldChild.once('exit', resolve));
    killChildProcess(oldChild, 'server sidecar');
    sidecarProcess = null;
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
    await startNodeServer();
  }
  return remotePairingInfo();
}

let remotePortsPicked = false;

// The phone server as its own process (phone-server/, Rust): same protocol
// and checks as server/ws-server.js, but its traffic stays off this thread
// and a fault in it cannot take this process down. Opt-in for now with
// GA_RUST_PHONE_SERVER=1; ws-server.js stays the default, and takes over if
// the binary is missing, does not start, or exits while the app runs.
let rustPhoneServerGeneration = 0;
let rustPhoneServerFailed = false;
let stoppingServer = false;

async function startRustPhoneServer() {
  if (process.env.GA_RUST_PHONE_SERVER !== '1' || rustPhoneServerFailed) return false;
  const adapterPath = path.join(__dirname, '..', 'server', 'phone-server-rust.js');
  let mod = null;
  try {
    // A fresh module (and child) for every start: a pairing reset or a
    // restart must not get the one that already exited.
    const url = `${pathToFileURL(adapterPath).href}?start=${++rustPhoneServerGeneration}`;
    mod = await import(url);
    const ports = await mod.listening;
    console.log(`[Main] Rust phone server listening on ${ports.wsPort}/${ports.httpPort}`);
  } catch (e) {
    console.warn('[Main] Rust phone server did not start, using the JS one:', e?.message || e);
    try { mod?.shutdownServer?.({ force: true }); } catch {}
    rustPhoneServerFailed = true;
    return false;
  }
  embeddedServerModule = mod;
  mod.exited.then((code) => {
    if (embeddedServerModule !== mod || stoppingServer) return;
    console.error(`[Main] Rust phone server exited (${code}); switching to the JS server`);
    embeddedServerModule = null;
    rustPhoneServerFailed = true;
    startNodeServer().catch((err) => console.error('[Main] JS server fallback failed:', err?.message || err));
  });
  return true;
}

async function startNodeServer() {
  // Start the Node.js WS/HTTP server (server/ws-server.js)
  const serverPath = path.join(__dirname, '..', 'server', 'ws-server.js');
  if (!fs.existsSync(serverPath)) {
    console.warn('[Main] Node.js server not found at:', serverPath);
    return;
  }

  // A busy port may belong to another live show. Never kill an unrelated
  // listener; report startup failure and leave the existing process alone.

  console.log('[Main] Starting Node.js server:', serverPath);

  // Only pick ports for the first start. A restart (new pairing token) reuses
  // the pair this app already owns, so connected phones keep their address.
  if (!remotePortsPicked) {
    await pickRemotePorts();
    remotePortsPicked = true;
  }

  // Set env vars the server expects
  process.env.WS_PORT = String(REMOTE_WS_PORT);
  process.env.HTTP_PORT = String(REMOTE_HTTP_PORT);

  if (await startRustPhoneServer()) {
    // It refuses every connection until it has the token, like the JS one.
    await embeddedServerModule.setDesktopCredential(remoteDesktopCredential);
    await embeddedServerModule.setPairingToken(getRemotePairingToken());
    return;
  }

  // Import the server module in-process — it auto-starts on import.
  // On Windows, dynamic import() needs a file:// URL, not a raw path.
  try {
    const serverUrl = new URL(`file:///${serverPath.replace(/\\/g, '/')}`).href;
    console.log('[Main] Importing server from:', serverUrl);
    embeddedServerModule = await import(serverUrl);
    await embeddedServerModule.listening;
    console.log('[Main] Server module loaded in-process');
  } catch (e) {
    console.error('[Main] Failed to load server in-process:', e.message);
    if (embeddedServerModule) {
      embeddedServerModule.shutdownServer?.({ force: true });
      embeddedServerModule = null;
      return; // A bind failure is not fixed by starting another process.
    }
    // Fallback: spawn with ELECTRON_RUN_AS_NODE
    console.log('[Main] Trying ELECTRON_RUN_AS_NODE spawn fallback...');
    try {
      const child = spawn(process.execPath, [serverPath], {
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        cwd: path.join(__dirname, '..'),
        // The token goes in this child's environment only, never main's own
        // process.env, which every other child would inherit.
        env: {
          ...process.env,
          WS_PORT: String(REMOTE_WS_PORT),
          HTTP_PORT: String(REMOTE_HTTP_PORT),
          GA_PAIRING_TOKEN: getRemotePairingToken(),
          GA_DESKTOP_CREDENTIAL: remoteDesktopCredential,
          ELECTRON_RUN_AS_NODE: '1',
        },
        windowsHide: true,
        shell: false,
      });
      sidecarProcess = child;
      child.stdout?.on('data', (d) => console.log(`[Server] ${d.toString().trim()}`));
      child.stderr?.on('data', (d) => console.error(`[Server] ${d.toString().trim()}`));
      // A pairing reset replaces the child, and the old one's exit arrives
      // after its replacement is already running.
      child.on('exit', (code) => {
        console.log(`[Main] Server exited ${code}`);
        if (sidecarProcess === child) sidecarProcess = null;
      });
      child.on('error', (err) => { console.error(`[Main] Server spawn error: ${err.message}`); });
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error('Remote server startup timed out')), 10000);
        const onMessage = message => { if (message?.type === 'remote-server-ready') finish(); };
        const onExit = () => finish(new Error('Remote server exited before listening'));
        const finish = error => {
          clearTimeout(timeout); child.off('message', onMessage); child.off('exit', onExit); child.off('error', finish);
          if (error) { killChildProcess(child, 'failed remote server'); reject(error); } else resolve();
        };
        child.on('message', onMessage); child.once('exit', onExit); child.once('error', finish);
      });
    } catch (e2) {
      console.error('[Main] Server spawn fallback also failed:', e2.message);
    }
  }

  // The in-process server refuses every connection until it has the token.
  embeddedServerModule?.setDesktopCredential?.(remoteDesktopCredential);
  embeddedServerModule?.setPairingToken?.(getRemotePairingToken());
}

function stopServer() {
  stoppingServer = true;
  if (embeddedServerModule?.shutdownServer) {
    try {
      embeddedServerModule.shutdownServer({ force: true });
    } catch (err) {
      console.error('[Main] Embedded server shutdown failed:', err?.message || err);
    }
  }
  embeddedServerModule = null;

  if (sidecarProcess) {
    killChildProcess(sidecarProcess, 'server sidecar');
    sidecarProcess = null;
  }
}

function cleanupError(label, err) {
  console.error(`[Cleanup] ${label}:`, err?.message || err);
}

function runCleanupStep(label, fn) {
  try {
    fn();
  } catch (err) {
    cleanupError(label, err);
  }
}

function killChildProcess(child, label = 'child process') {
  if (!child) return;

  const pid = child.pid;
  try {
    if (!child.killed) child.kill('SIGKILL');
  } catch (err) {
    cleanupError(`${label} kill`, err);
  }

  // On Windows, killing the parent handle is not always enough when helpers
  // inherit file locks. taskkill /T /F clears the whole process tree.
  if (isWin && pid) {
    try {
      execSync(`taskkill /PID ${pid} /T /F`, {
        shell: 'cmd.exe',
        stdio: 'ignore',
        timeout: 3000,
      });
    } catch {}
  }
}

// ============================================================
// Texture Share Native Addon — Spout (Windows) / Syphon (macOS)
// ============================================================

// Texture-sharing platform: Spout on Windows (DXGI shared handles), Syphon on
// macOS (IOSurface). The two systems are unrelated; main.js dispatches per
// platform and the two native addons expose intentionally similar but not
// identical N-APIs. Platform name is used in IPC payloads so the renderer can
// label the UI accordingly.
const textureSharePlatform = process.platform === 'darwin' ? 'syphon' : 'spout';
const textureShareLabel = process.platform === 'darwin' ? 'Syphon' : 'Spout';

// Platform-specific class lookups. Exported as SpoutOutput/SpoutReceiver on
// Windows and SyphonOutput/SyphonReceiver on macOS — do not expect the other.
function getOutputClass(addon) {
  return isMac ? addon.SyphonOutput : addon.SpoutOutput;
}
function getReceiverClass(addon) {
  return isMac ? addon.SyphonReceiver : addon.SpoutReceiver;
}

function getTextureShareAddonCandidates(addonName) {
  const devPath = path.join(__dirname, 'native', 'build', 'Release', addonName);
  const candidates = [];

  // electron-builder unpacks native modules out of app.asar. Loading a .node
  // from inside the archive fails, so packaged builds must prefer the sibling
  // app.asar.unpacked path.
  if (__dirname.includes('app.asar')) {
    candidates.push(path.join(
      __dirname.replace('app.asar', 'app.asar.unpacked'),
      'native',
      'build',
      'Release',
      addonName
    ));
  }

  candidates.push(devPath);
  return [...new Set(candidates)];
}

function getTextureShareLoadStatus() {
  const nativeOutputTransport = isMac
    ? 'iosurface-handle'
    : isWin
      ? 'dxgi-shared-name'
      : 'unsupported';
  return {
    platform: textureSharePlatform,
    label: textureShareLabel,
    available: spoutAddon !== null,
    addonPath: spoutAddonLoadPath,
    candidates: spoutAddonLoadCandidates,
    error: spoutAddonLoadError,
    cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
    receiverTextureInfoSupported: getReceiverTextureInfoSupport(spoutAddon),
    nativeOutputCapable: getNativeOutputTextureShareSupport(spoutAddon),
    nativeOutputTransport,
    nativeOutputRequiresNamedTexture: isWin,
    nativeOutputActive: nativeOutputTextureShareActive || coreTextureShareActive,
    nativeOutputWaitingForFrame: coreTextureShareActive ? false : nativeOutputTextureShareWaitingForFrame,
    nativeOutputLastPublishedFrame: coreTextureShareActive
      ? Number(coreTextureShareState?.frames_published ?? 0)
      : nativeOutputTextureShareLastPublishedFrame,
    // Who publishes the sender: the render core itself, or this process.
    nativeOutputPublisher: coreTextureShareActive ? 'core' : nativeOutputTextureShareActive ? 'addon' : null,
    nativeOutputFailures: nativeOutputTextureShareFailCount,
    nativeOutputPendingPromotion: nativeOutputTextureSharePromoteTimer !== null,
    nativeOutputPromotionAttempts: nativeOutputTextureSharePromoteAttempts,
    nativeOutputPromotionReason: nativeOutputTextureSharePromotionReason,
  };
}

function getReceiverTextureInfoSupport(addon = spoutAddon) {
  if (!addon) return false;
  const ReceiverClass = getReceiverClass(addon);
  return !!(
    ReceiverClass &&
    ReceiverClass.prototype &&
    typeof ReceiverClass.prototype.receiveTextureInfo === 'function'
  );
}

function getNativeOutputTextureShareSupport(addon = spoutAddon) {
  if (!addon) return false;
  const OutputClass = getOutputClass(addon);
  const method = isMac ? 'publishIOSurface' : 'sendTextureByName';
  return !!(
    OutputClass &&
    OutputClass.prototype &&
    typeof OutputClass.prototype[method] === 'function'
  );
}

function loadSpoutAddon() {
  if (spoutAddon) return spoutAddon;
  if (spoutAddonLoadAttempted) return null;
  spoutAddonLoadAttempted = true;
  spoutAddonLoadError = null;

  const addonName = isMac ? 'syphon_addon.node' : 'spout_addon.node';
  spoutAddonLoadCandidates = getTextureShareAddonCandidates(addonName);
  spoutAddonLoadPath = null;

  try {
    const addonPath = spoutAddonLoadCandidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      spoutAddonLoadError = `native addon not found (${addonName})`;
      console.warn(`[${textureShareLabel}] ${spoutAddonLoadError}. Checked: ${spoutAddonLoadCandidates.join(', ')}`);
      return null;
    }
    spoutAddonLoadPath = addonPath;
    spoutAddon = require(addonPath);
    console.log(`[${textureShareLabel}] Native addon loaded successfully: ${addonPath}`);
    try {
      const gpuInfo = spoutAddon.getGpuInfo();
      console.log(`[${textureShareLabel}] GPU adapters:`, JSON.stringify(gpuInfo.adapters));
      console.log(`[${textureShareLabel}] Selected adapter index:`, gpuInfo.selectedAdapter);
    } catch (e) {
      console.log(`[${textureShareLabel}] Could not get GPU info:`, e.message);
    }
    return spoutAddon;
  } catch (err) {
    spoutAddonLoadError = err?.message || String(err);
    console.error(`[${textureShareLabel}] Failed to load native addon:`, spoutAddonLoadError);
    return null;
  }
}

function getNativePreviewAddonCandidates() {
  if (isMac) return getTextureShareAddonCandidates('native_preview_addon.node');
  if (process.platform === 'win32') return getTextureShareAddonCandidates('dxgi_preview_addon.node');
  return [];
}

function loadNativePreviewAddon() {
  if (nativePreviewAddon) return nativePreviewAddon;
  if (nativePreviewAddonLoadAttempted) return null;
  nativePreviewAddonLoadAttempted = true;
  nativePreviewAddonLoadError = null;
  nativePreviewAddonLoadCandidates = getNativePreviewAddonCandidates();
  nativePreviewAddonLoadPath = null;

  if (!isMac && process.platform !== 'win32') {
    nativePreviewAddonLoadError = 'embedded native editor preview presenter is implemented on macOS and Windows only';
    return null;
  }

  try {
    const addonPath = nativePreviewAddonLoadCandidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      nativePreviewAddonLoadError = isMac
        ? 'native_preview_addon.node not built'
        : 'dxgi_preview_addon.node not built';
      console.warn(`[NativePreview] ${nativePreviewAddonLoadError}. Checked: ${nativePreviewAddonLoadCandidates.join(', ')}`);
      return null;
    }
    nativePreviewAddonLoadPath = addonPath;
    nativePreviewAddon = require(addonPath);
    console.log(`[NativePreview] Native preview addon loaded: ${addonPath}`);
    return nativePreviewAddon;
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
    console.error('[NativePreview] Failed to load addon:', nativePreviewAddonLoadError);
    return null;
  }
}

let liveCaptureAddon = null;
let liveCaptureAddonLoadAttempted = false;
let liveCaptureAddonLoadPath = null;
let liveCaptureAddonLoadError = null;

/** Windows: the start arguments that put a capture device on the render
 *  core's adapter (see live-capture-adapter.js). Empty elsewhere, and when
 *  nothing matches -- the addon then keeps its default adapter. */
let liveCaptureAdapterLastLog = '';
async function liveCaptureAdapterArgs(addon) {
  if (!isWin || !addon) return {};
  let status = nativeRendererBroker.lastStatus;
  if (!coreAdapterFromStatus(status)) {
    // The first camera can start before anything has asked the core for its
    // status; one status call settles it.
    try { status = await nativeRendererBroker.getStatus(); } catch {}
  }
  const core = coreAdapterFromStatus(status);
  let adapters = [];
  try { adapters = typeof addon.listAdapters === 'function' ? addon.listAdapters() : []; } catch {}
  const pick = pickCaptureAdapter(adapters, core);
  const line = pick.luid
    ? `[LiveCapture] capture devices go on the render core's adapter ${describeAdapter(pick.adapter ?? { ...core })} (matched by ${pick.match})`
    : `[LiveCapture] capture devices stay on the default adapter: ${pick.reason}. Render core: ${core ? describeAdapter(core) : 'unknown'}`
      + `; adapters: ${adapters.map(describeAdapter).join(', ') || 'none listed'}`;
  if (line !== liveCaptureAdapterLastLog) {
    liveCaptureAdapterLastLog = line;
    console.log(line);
  }
  return pick.luid ? { adapterLuid: pick.luid } : {};
}

/** Windows: one line saying which adapter a started capture session's device
 *  is on and whether it is the render core's. A support log needs this to
 *  tell a blank camera on a two-GPU laptop from anything else. */
function logLiveCaptureSessionAdapter(addon, sessionId, what) {
  if (!isWin || typeof addon?.receiveTextureInfo !== 'function') return;
  try {
    const info = addon.receiveTextureInfo({ sessionId });
    if (!info?.adapterLuid) return;
    const core = coreAdapterFromStatus(nativeRendererBroker.lastStatus);
    const capture = { name: info.adapterName, vendorId: info.adapterVendorId, deviceId: info.adapterDeviceId, luid: info.adapterLuid };
    const same = core?.luid ? (normalizeAdapterLuid(info.adapterLuid) === core.luid ? 'same adapter' : 'DIFFERENT adapter') : 'core adapter unknown';
    console.log(`[LiveCapture] ${what} device on ${describeAdapter(capture)}; render core on ${core ? describeAdapter(core) : 'unknown'} -> ${same}`);
  } catch {
    // Logging only.
  }
}

// ============================================================
// Live capture run by the render core
// ============================================================
// The core can open a camera or screen/window capture itself and import
// each frame into the source's picture slot (native-renderer/src/
// live_capture.rs), so captured frames never pass through this process or
// the editor. This process still asks for the system permission and
// decides what to capture; the editor binds the layer source to the
// session once. Same session ids, same start/stop/info IPC.
//
// macOS only. Any failure -- an older core, a refused permission, a
// session that errors or shows no frame -- hands the session to the addon
// path below with the same arguments.
const CORE_CAPTURE_ALLOWED = isMac && process.env.GA_CORE_CAPTURE === '1';
// No first frame from the core within this long: use the addon instead.
const CORE_CAPTURE_FIRST_FRAME_MS = 5000;
/** sessionId -> { request, addonStart, generation, startedAt, state } */
const coreCaptureSessions = new Map();
let coreCaptureGeneration = 0;

function coreCaptureSupported() {
  if (!CORE_CAPTURE_ALLOWED || !nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
  const methods = nativeRendererBroker.capabilities?.implemented_methods;
  return Array.isArray(methods) && methods.includes('live_capture_start');
}

/** Start a capture in the core. False when the core cannot (the caller
 *  then starts the addon session). */
async function startCoreCapture(sessionId, request, addonStart) {
  if (!sessionId || !CORE_CAPTURE_ALLOWED) return false;
  if (!nativeRendererBroker?.coreCapabilitiesConfirmed) {
    // Nothing may have asked a freshly started core yet, and a busy one can
    // take a few seconds to answer.
    await nativeRendererBroker?.refreshCapabilities?.({ requireCore: true }).catch(() => null);
  }
  if (!coreCaptureSupported()) {
    console.log(`[LiveCapture Core] the running core cannot capture (${nativeRendererBroker?.coreCapabilitiesConfirmed ? 'no live_capture_start' : 'capabilities not confirmed yet'}); using the addon`);
    return false;
  }
  const result = await nativeRendererBroker.invoke('native_renderer_live_capture_start', { session_id: sessionId, ...request })
    .catch(() => null);
  const session = result?.session;
  if (!session || session.failed) {
    console.warn(`[LiveCapture Core] core could not start ${request.kind} ${sessionId}${session?.error ? `: ${session.error}` : ''}; using the addon`);
    return false;
  }
  coreCaptureSessions.set(sessionId, {
    request,
    addonStart,
    generation: ++coreCaptureGeneration,
    startedAt: Date.now(),
    state: session,
  });
  console.log(`[LiveCapture Core] render core captures ${request.kind} ${sessionId}`);
  return true;
}

function stopCoreCapture(sessionId) {
  if (!coreCaptureSessions.delete(sessionId)) return false;
  void nativeRendererBroker.invoke('native_renderer_live_capture_stop', { session_id: sessionId }).catch(() => null);
  return true;
}

/** Give a core session to the addon: same session id, same arguments. */
function fallBackFromCoreCapture(sessionId, reason) {
  const entry = coreCaptureSessions.get(sessionId);
  if (!entry) return false;
  stopCoreCapture(sessionId);
  console.warn(`[LiveCapture Core] ${entry.request.kind} ${sessionId}: ${reason}; using the addon`);
  const addon = loadLiveCaptureAddon();
  if (!addon) return false;
  try { return !!entry.addonStart(addon); }
  catch (err) {
    console.warn('[LiveCapture Core] addon fallback failed:', err?.message || err);
    return false;
  }
}

// A restarted core has none of the sessions; ask it again. The new
// generation makes the editor bind its sources to them again.
function restartCoreCaptures() {
  for (const [sessionId, entry] of [...coreCaptureSessions]) {
    coreCaptureSessions.delete(sessionId);
    void startCoreCapture(sessionId, entry.request, entry.addonStart).then((ok) => {
      if (!ok) {
        coreCaptureSessions.set(sessionId, entry);
        fallBackFromCoreCapture(sessionId, 'the restarted core could not start it');
      }
    });
  }
}

/** The texture info the editor polls, for a session the core runs. The
 *  editor needs no handle: it binds the source to the session (platform
 *  'core') and the core feeds it from then on. `frame` is the binding's
 *  generation, so a poll answers `unchanged` until the session is
 *  restarted. Null when the session went to the addon. */
async function coreCaptureTextureInfo(sessionId, sinceFrame) {
  const entry = coreCaptureSessions.get(sessionId);
  if (!entry) return null;
  const result = await nativeRendererBroker.invoke('native_renderer_live_capture_state', { session_id: sessionId })
    .catch(() => null);
  if (!coreCaptureSessions.has(sessionId)) return null;
  const session = result?.session;
  if (result && !session) {
    // The core no longer has it (restarted before onCoreStarted ran).
    if (coreCaptureSupported()) {
      coreCaptureSessions.delete(sessionId);
      if (await startCoreCapture(sessionId, entry.request, entry.addonStart)) {
        return { available: false, reason: 'restarting', frame: 0 };
      }
      coreCaptureSessions.set(sessionId, entry);
    }
    fallBackFromCoreCapture(sessionId, 'the core lost the session');
    return null;
  }
  if (session) entry.state = session;
  const state = entry.state || {};
  const frames = Number(state.frames || 0);
  if (frames === 0) {
    if (state.failed) {
      fallBackFromCoreCapture(sessionId, state.error || 'the capture failed');
      return null;
    }
    if (Date.now() - entry.startedAt > CORE_CAPTURE_FIRST_FRAME_MS) {
      fallBackFromCoreCapture(sessionId, `no frame within ${CORE_CAPTURE_FIRST_FRAME_MS} ms`);
      return null;
    }
    return { available: false, reason: state.error || 'waiting-for-first-frame', frame: 0 };
  }
  const imports = (Array.isArray(state.sources) ? state.sources : [])
    .reduce((sum, source) => sum + Number(source?.imports || 0), 0);
  // Until the core has shown a frame, keep answering in full so the editor
  // sees the imports start.
  if (imports > 0 && Number.isFinite(sinceFrame) && sinceFrame > 0 && sinceFrame === entry.generation) {
    return { available: true, unchanged: true, frame: entry.generation };
  }
  return {
    available: true,
    platform: 'core',
    coreSessionId: sessionId,
    coreImports: imports,
    label: entry.request.kind === 'camera' ? 'Webcam' : 'Capture',
    width: Number(state.width || 0),
    height: Number(state.height || 0),
    format: 80,
    frame: entry.generation,
    updated: true,
    isNewFrame: true,
    handle: `core:${sessionId}:${entry.generation}`,
    handleEncoding: 'core',
    handleByteLength: 0,
  };
}

function loadLiveCaptureAddon() {
  if (liveCaptureAddon) return liveCaptureAddon;
  if (liveCaptureAddonLoadAttempted) return null;
  liveCaptureAddonLoadAttempted = true;
  if (!isMac && process.platform !== 'win32') {
    liveCaptureAddonLoadError = 'native live capture is implemented on macOS and Windows only';
    return null;
  }
  // Windows uses win_capture_addon (Media Foundation + DXGI Duplication),
  // macOS uses live_capture_addon (AVFoundation + ScreenCaptureKit). The
  // two expose the same Napi surface so the IPC handlers stay identical.
  const addonBasename = isMac ? 'live_capture_addon.node' : 'win_capture_addon.node';
  const candidates = getTextureShareAddonCandidates(addonBasename);
  try {
    const addonPath = candidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      liveCaptureAddonLoadError = 'live_capture_addon.node not built';
      console.warn(`[LiveCapture] ${liveCaptureAddonLoadError}. Checked: ${candidates.join(', ')}`);
      return null;
    }
    liveCaptureAddonLoadPath = addonPath;
    liveCaptureAddon = require(addonPath);
    console.log(`[LiveCapture] Native capture addon loaded: ${addonPath}`);
    return liveCaptureAddon;
  } catch (err) {
    liveCaptureAddonLoadError = err?.message || String(err);
    console.error('[LiveCapture] Failed to load addon:', liveCaptureAddonLoadError);
    return null;
  }
}

function getNativePreviewStatus(extra = {}) {
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  let addonStatus = null;
  try {
    addonStatus = addon && typeof addon.status === 'function' ? addon.status() : null;
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
  }
  return {
    available: !!addon,
    addonPath: nativePreviewAddonLoadPath,
    candidates: nativePreviewAddonLoadCandidates,
    error: nativePreviewAddonLoadError,
    attached: nativePreviewAttached && !!addonStatus?.attached,
    pumpActive: nativePreviewPump !== null || !!addonStatus?.pumpActive,
    lastPresentedFrame: nativePreviewLastPresentedFrame,
    framesPresented: addonStatus?.framesPresented ?? nativePreviewFrameCount,
    failCount: nativePreviewFailCount,
    mode: addonStatus?.mode || (addon ? 'shared-texture-import-blit' : 'unavailable'),
    presentation: addonStatus?.presentation || (addon ? 'underlay-zero-copy' : 'unavailable'),
    transport: addonStatus?.transport || (isMac ? 'iosurface' : 'none'),
    width: addonStatus?.width ?? 0,
    height: addonStatus?.height ?? 0,
    lastSurfaceID: addonStatus?.lastSurfaceID ?? 0,
    addonStatus,
    ...extra,
  };
}

function stopNativeEditorPreviewPump(reason = 'stopped') {
  if (nativePreviewPump) {
    clearInterval(nativePreviewPump);
    nativePreviewPump = null;
  }
  nativePreviewPumpInFlight = false;
  nativePreviewCachedTexture = null;
  nativePreviewNextTexturePollAt = 0;
  nativePreviewLastTextureFrame = -1;
  nativePreviewLastTextureFrameAt = 0;
  nativePreviewPausedForStaleFrame = false;
  nativePreviewLastTextureReadWasLive = false;
  nativePreviewStaleReadSince = 0;
  nativePreviewLastAddonFrameCount = 0;
  try {
    const addon = nativePreviewAddon || loadNativePreviewAddon();
    if (addon && typeof addon.stopPump === 'function') addon.stopPump();
  } catch {}
  if (reason !== 'quiet') {
    console.log(`[NativePreview] pump stopped (${reason})`);
  }
}

async function nativePreviewTextureMetadataForPump() {
  const now = Date.now();
  const cachedReady = isPublishableNativeOutputTexture(nativePreviewCachedTexture);
  if (cachedReady && now < nativePreviewNextTexturePollAt) {
    // Serving the cache inside its own poll window is a deliberate skip, not a
    // failed read: the frame counter it carries is as fresh as the last query.
    return nativePreviewCachedTexture;
  }
  const texture = await getNativeEditorPreviewTextureMetadata();
  if (isPublishableNativeOutputTexture(texture)) {
    const previousHandle = nativePreviewCachedTexture?.handle;
    const previousSize = `${nativePreviewCachedTexture?.width ?? 0}x${nativePreviewCachedTexture?.height ?? 0}`;
    const nextSize = `${texture.width ?? 0}x${texture.height ?? 0}`;
    nativePreviewCachedTexture = texture;
    nativePreviewNextTexturePollAt = now + 250;
    nativePreviewLastTextureReadWasLive = true;
    nativePreviewStaleReadSince = 0;
    if (previousHandle !== texture.handle || previousSize !== nextSize) {
      console.log(`[NativePreview] shared texture ${texture.platform}:${texture.handle} ${nextSize}`);
    }
    return texture;
  }
  // The core did not answer (timeout, or not publishable yet). Whatever we hand
  // back now carries a frame counter we could not refresh.
  nativePreviewLastTextureReadWasLive = false;
  if (nativePreviewStaleReadSince === 0) nativePreviewStaleReadSince = now;
  if (!cachedReady) {
    nativePreviewNextTexturePollAt = now + 100;
    return texture;
  }
  nativePreviewNextTexturePollAt = now + 250;
  return nativePreviewCachedTexture;
}

function startNativeEditorPreviewPump() {
  if (nativePreviewPump) return true;
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  // macOS presents an IOSurface by global ID; Windows presents a named DXGI
  // shared texture. Either presenter is enough to run the pump.
  const dxgiPresenter = typeof addon?.presentSharedTexture === 'function';
  if (!addon || (typeof addon.presentIOSurface !== 'function' && !dxgiPresenter)) return false;
  // Both platforms can now pace presentation natively, off the JS thread:
  // macOS via a CVDisplayLink (setIOSurface), Windows via a pump thread inside
  // dxgi_preview_addon that blocks on DXGI vblank (setSharedTexture). Where one
  // exists this timer stops being the clock and only republishes which texture
  // to show, so it drops to a slow bookkeeping tick.
  //
  // Without it the JS interval WAS the clock, and on Windows it shared the
  // Electron main thread with the texture-share output pump and the whole UI:
  // it could not hold 60Hz and slipped unevenly, delivering 15-27fps against a
  // core rendering a steady 55. The jitter, not the average, is what read as
  // stutter in the editor viewport.
  const nativeDisplayLinkPump = typeof addon.setIOSurface === 'function'
    || (dxgiPresenter && typeof addon.setSharedTexture === 'function');
  const intervalMs = nativeDisplayLinkPump ? 250 : Math.max(4, Math.round(1000 / OSR_PAINT_FPS));
  nativePreviewLastLogTime = Date.now();
  nativePreviewLastAddonFrameCount = Number(addon.status?.().framesPresented ?? 0);
  nativePreviewPump = setInterval(async () => {
    if (!nativePreviewAttached || nativePreviewPumpInFlight) return;
    nativePreviewPumpInFlight = true;
    try {
      const texture = await nativePreviewTextureMetadataForPump();
      if (!isPublishableNativeOutputTexture(texture)) return;
      syncPresenterCore(addon, texture);
      const frame = Number(texture.frame ?? 0);
      const width = Number(texture.width ?? 0);
      const height = Number(texture.height ?? 0);
      // The core reports the Windows HANDLE as process-local, so it is
      // meaningless here; the named resource is the portable transport.
      const sharedName = typeof texture.shared_name === 'string' ? texture.shared_name : '';
      const surfaceId = dxgiPresenter ? 1 : Number(texture.handle ?? 0);
      if (dxgiPresenter && !sharedName) return;
      if (!Number.isFinite(surfaceId) || surfaceId <= 0 || width <= 0 || height <= 0) return;
      const now = Date.now();
      const textureFrame = Number.isFinite(frame) ? frame : 0;
      const textureFrameChanged = textureFrame !== nativePreviewLastTextureFrame;
      if (textureFrameChanged) {
        nativePreviewLastTextureFrame = textureFrame;
        nativePreviewLastTextureFrameAt = now;
        nativePreviewPausedForStaleFrame = false;
      } else if (nativePreviewLastTextureFrameAt <= 0) {
        nativePreviewLastTextureFrameAt = now;
      }
      // A frame counter that did not move is only evidence of an idle core if we
      // actually managed to read it. When the query is timing out we are looking
      // at a retained cache, and stopping the display link then is what turned a
      // transport hiccup into a visible multi-second freeze. Hold the idle timer
      // open across a bounded run of failed reads, then let it run again so a
      // genuinely dead core still parks the pump.
      if (!nativePreviewLastTextureReadWasLive) {
        const stalledForMs = nativePreviewStaleReadSince > 0 ? now - nativePreviewStaleReadSince : 0;
        if (stalledForMs <= NATIVE_PREVIEW_STALE_READ_GRACE_MS) {
          nativePreviewLastTextureFrameAt = now;
        }
      }
      const staleForMs = now - nativePreviewLastTextureFrameAt;
      if (nativeDisplayLinkPump && !textureFrameChanged && staleForMs > 1000) {
        if (!nativePreviewPausedForStaleFrame && typeof addon.stopPump === 'function') {
          addon.stopPump();
          nativePreviewPausedForStaleFrame = true;
          console.log(`[NativePreview] display-link paused; core frame ${textureFrame} has been idle for ${staleForMs}ms`);
        }
        return;
      }
      const ok = dxgiPresenter
        ? (nativeDisplayLinkPump
          // Publish only; the addon's vblank thread decides when to present.
          ? addon.setSharedTexture(sharedName, width, height)
          : addon.presentSharedTexture(sharedName, width, height, false))
        : nativeDisplayLinkPump
          ? addon.setIOSurface(surfaceId, width, height, false)
          : addon.presentIOSurface(surfaceId, width, height, false);
      if (!ok) {
        nativePreviewFailCount++;
        if (nativePreviewFailCount <= 5) {
          console.warn('[NativePreview] presentIOSurface returned false', getNativePreviewStatus({ texture }));
        }
        return;
      }
      if (frame > 0) nativePreviewLastPresentedFrame = frame;
      if (!nativeDisplayLinkPump) nativePreviewFrameCount++;
      if (now - nativePreviewLastLogTime > 5000) {
        const elapsed = Math.max(0.001, (now - nativePreviewLastLogTime) / 1000);
        if (nativeDisplayLinkPump) {
          const addonStatus = addon.status?.() ?? {};
          const addonFrames = Number(addonStatus.framesPresented ?? nativePreviewLastAddonFrameCount);
          const delta = Math.max(0, addonFrames - nativePreviewLastAddonFrameCount);
          nativePreviewLastAddonFrameCount = addonFrames;
          const transport = dxgiPresenter ? 'DXGI vblank' : 'display-link';
          // A pump that presents nothing says why, instead of only counting.
          const why = delta === 0 && addonStatus.pumpError ? ` (last error: ${addonStatus.pumpError})` : '';
          console.log(`[NativePreview] ${transport} presented ${delta} native frame(s) @ ${(delta / elapsed).toFixed(1)} fps${why}`);
        } else {
          console.log(`[NativePreview] presented ${nativePreviewFrameCount} native IOSurface frame(s) @ ${(nativePreviewFrameCount / elapsed).toFixed(1)} fps`);
          nativePreviewFrameCount = 0;
        }
        nativePreviewLastLogTime = now;
      }
    } catch (err) {
      nativePreviewFailCount++;
      if (nativePreviewFailCount <= 5) {
        console.warn('[NativePreview] pump failed:', err?.message || err);
      }
    } finally {
      nativePreviewPumpInFlight = false;
    }
  }, intervalMs);
  nativePreviewPump.unref?.();
  console.log(`[NativePreview] pump started @ ${nativeDisplayLinkPump ? 'display-link' : `${OSR_PAINT_FPS} fps`}`);
  return true;
}

// ── Native output live recorder ──
// Captures the core's output-export IOSurface entirely in the MAIN process:
// the addon copies packed BGRA pixels per frame and ffmpeg (hardware
// VideoToolbox H.264 on macOS) encodes from stdin. The renderer and the
// render core do ZERO per-frame work — no snapshot re-render, no RPC, no
// readback stall — so live output framerate is untouched while recording.
let nativeOutputRecording = null;

// Codec arguments live in recording-formats.cjs. H.264 on macOS has no
// -realtime: it caps VideoToolbox near real time (about 100 fps for 1080p
// here, against 375 without it), and the pump needs headroom to write the
// frames it queued while the encoder was starting.
function nativeOutputRecorderEncoderArgs(width, height, fps, quality, outputPath, codec = 'h264', hardwareProRes = false, hardwareH264 = null) {
  const { recordingEncoderArgs } = require('./recording-formats.cjs');
  return recordingEncoderArgs({ codec, width, height, fps, quality, outputPath, hardwareProRes, hardwareH264 });
}

/** What the bundled ffmpeg can record, for the recording UI. */
async function nativeRecordingCodecs() {
  const { probeRecordingCodecs } = require('./recording-formats.cjs');
  return probeRecordingCodecs(resolveFfmpegPath());
}

/** Poll the core until a shared texture it is about to create exists and has
 *  drawn a frame: the record target appears on the frame after it is set, a
 *  Screen's slice output once the editor's sync has sent the Screen. */
async function waitForNativeSurface(query, label, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try { last = await query(); } catch (err) { last = { error: err?.message || String(err) }; }
    const handle = Number(last?.handle ?? 0);
    if (last?.available && Number.isFinite(handle) && handle > 0 && Number(last.width) > 0 && Number(last.height) > 0
      && Number(last.frame ?? 1) > 0) {
      return last;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`${label} is not rendering${last?.error ? `: ${last.error}` : ''}.`);
}

async function nativeSliceSurface(sliceId) {
  const state = await nativeRendererBroker.invoke('native_renderer_get_slice_output_state', {});
  const slice = Array.isArray(state?.slices) ? state.slices.find(entry => entry?.id === sliceId) : null;
  return slice ? { available: true, ...slice } : { available: false };
}

function nativeRecordTargetSurface() {
  return nativeRendererBroker.invoke('native_renderer_get_record_target_state', {});
}

function clearNativeRecordTarget() {
  return nativeRendererBroker.invoke('native_renderer_set_record_target', { kind: 'none' })
    .catch(err => console.warn('[NativeRec] could not clear the record target:', err?.message || err));
}

function nativeRecorderWriteStdin(rec, buffer) {
  return new Promise((resolve, reject) => {
    if (!rec.child.stdin.writable) {
      reject(new Error('Recorder encoder stdin closed.'));
      return;
    }
    const ok = rec.child.stdin.write(buffer, (err) => { if (err) reject(err); });
    if (ok) resolve();
    else rec.child.stdin.once('drain', resolve);
  });
}

/** Encode one packed-BGRA frame to a 120x68 JPEG data URL via a one-shot
 *  ffmpeg run — used for the media-library thumbnail. */
function nativeRecorderThumbnail(buffer, width, height) {
  return new Promise((resolve) => {
    try {
      const child = spawn(resolveFfmpegPath(), [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s:v', `${width}x${height}`,
        '-i', 'pipe:0',
        '-frames:v', '1', '-vf', 'scale=120:68',
        '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '6', 'pipe:1',
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      const chunks = [];
      child.stdout.on('data', (c) => chunks.push(c));
      child.on('close', () => {
        const jpeg = Buffer.concat(chunks);
        resolve(jpeg.length > 0 ? `data:image/jpeg;base64,${jpeg.toString('base64')}` : null);
      });
      child.on('error', () => resolve(null));
      child.stdin.end(buffer);
    } catch {
      resolve(null);
    }
  });
}

// ── Native clip audio in recordings ──
// The core's clip mix plays through its own audio device, so no renderer
// capture can hear it. While a VJ recording runs the core streams that exact
// device mix here (native-audio-tap.cjs); at stop the FLAC waits, keyed by
// the video path, until native_recording_mux_audio mixes it into the MP4.
const pendingNativeRecordingAudio = new Map(); // videoPath -> { tap, videoStartUnixMs, at }

async function startRecordingAudioTap() {
  const { startNativeAudioTapRecording } = require('./native-audio-tap.cjs');
  return startNativeAudioTapRecording({
    ffmpegPath: resolveFfmpegPath(),
    directory: fs.mkdtempSync(path.join(app.getPath('temp'), 'ghost-native-audio-')),
    startCore: sink => nativeRendererBroker.invoke('native_renderer_audio_tap_start', sink),
    stopCore: () => nativeRendererBroker.invoke('native_renderer_audio_tap_stop', {}),
  });
}

function discardPendingRecordingAudio(entry) {
  try { if (entry?.tap?.directory) fs.rmSync(entry.tap.directory, { recursive: true, force: true }); } catch { /* best-effort */ }
}

/** Stop a recording's tap and hold its audio for the mux. Never throws: a
 *  failed tap leaves the recording exactly as it was before this feature. */
async function settleRecordingAudioTap(audioTap, outputPath, videoStartUnixMs) {
  if (!audioTap) return false;
  try {
    const tap = await audioTap.stop();
    if (!tap) return false;
    if (tap.dropped > 0) console.warn(`[NativeRec] clip audio tap dropped ${tap.dropped} frames (filled with silence)`);
    for (const [key, entry] of pendingNativeRecordingAudio) {
      if (key === outputPath || Date.now() - entry.at > 30 * 60 * 1000) { discardPendingRecordingAudio(entry); pendingNativeRecordingAudio.delete(key); }
    }
    pendingNativeRecordingAudio.set(outputPath, { tap, videoStartUnixMs, at: Date.now() });
    return true;
  } catch (err) {
    console.warn('[NativeRec] clip audio tap failed:', err?.message || err);
    return false;
  }
}

/** Wall-clock instant a recording's frame 0 stands for: the renderer's REC
 *  press when it sent a plausible one (same machine, same clock), else now. */
function recordingStartUnixMs(requestedAtUnixMs) {
  const now = Date.now();
  const requested = Number(requestedAtUnixMs);
  return Number.isFinite(requested) && requested <= now && now - requested < 5000 ? requested : now;
}

/**
 * Record inside the core, straight off the GPU.
 *
 * The Electron recorder reads the composite back every frame (8.3MB at 1080p,
 * ~250MB/s at 30fps), pipes it to ffmpeg, and ffmpeg uploads it to the GPU
 * again for NVENC. The core already owns that surface and the encoder is on
 * the same GPU, so the whole round trip exists only because the encoder used
 * to live in another process. When the core can encode, let it.
 *
 * Returns null when this take is not eligible, and the caller falls back to
 * the readback recorder, which still handles ProRes, HAP, layer/Screen
 * targets and any platform whose core has no encoder yet.
 */
async function tryStartCoreNativeRecording({ source, codec, fps, quality, outputPath, args }) {
  // H.264 program output only for now: the core encoder reads the output
  // shared texture, and ProRes/HAP have no hardware encoder to hand.
  if (codec.id !== 'h264' || source.kind !== 'output') return null;
  let state = null;
  try {
    state = await nativeRendererBroker.invoke('native_renderer_native_recording_state', {});
  } catch {
    return null; // Core predates in-core recording; use the readback path.
  }
  if (!state?.available) return null;
  try {
    const started = await nativeRendererBroker.invoke('native_renderer_start_native_recording', {
      path: outputPath, fps, quality,
    });
    if (!started?.started) return null;
    const startedAt = recordingStartUnixMs(args.requestedAtUnixMs);
    let audioTap = null;
    if (args.nativeAudio === true) {
      try { audioTap = await startRecordingAudioTap(); }
      catch (err) { console.warn('[NativeRec] clip audio tap unavailable:', err?.message || err); }
    }
    nativeOutputRecording = {
      coreEncoded: true,
      width: Number(started.width) || 0,
      height: Number(started.height) || 0,
      fps,
      outputPath,
      startedAt,
      audioTap,
      codec,
      source,
      recordTargetSet: false,
      surfaceWatch: null,
    };
    console.log(`[NativeRec] recording ${source.label} ${started.width}x${started.height}@${fps} `
      + `${codec.id} in-core (no readback) -> ${outputPath}`);
    return {
      success: true, width: started.width, height: started.height, fps, outputPath,
      nativeAudio: !!audioTap, codec: codec.id, extension: codec.extension,
      mime: codec.mime, alpha: source.alpha,
    };
  } catch (err) {
    console.warn('[NativeRec] in-core recording unavailable, using readback recorder:', err?.message || err);
    nativeOutputRecording = null;
    return null;
  }
}

async function startNativeOutputRecording(args = {}) {
  if (nativeOutputRecording) throw new Error('A native output recording is already running.');
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  // macOS captures by IOSurface id, Windows by shared-texture name. Checking
  // only for readIOSurfacePixels made this throw on every Windows machine, so
  // REC silently fell back to the renderer's snapshot recorder: the live
  // output stayed smooth while the FILE came out at a fraction of the frame
  // rate and unusable. The DXGI presenter has exported readSharedTexturePixels
  // all along -- the NDI output pump below already uses exactly this pair.
  const captureFn = isMac ? 'readIOSurfacePixels' : 'readSharedTexturePixels';
  if (!addon || typeof addon[captureFn] !== 'function') {
    throw new Error(`Presenter addon lacks ${isMac ? 'IOSurface' : 'shared texture'} capture support.`);
  }
  const { recordingCodec, resolveRecordingSource, liveRecordingFps } = require('./recording-formats.cjs');
  const codec = recordingCodec(args.codec);
  const codecs = await nativeRecordingCodecs();
  if (!codecs.codecs.find(entry => entry.id === codec.id)?.available) {
    throw new Error(`${codec.label} is not available in this FFmpeg build.`);
  }
  // Composition (the program output, as always), one layer or VJ row (the
  // core's record target), or one Screen (its slice output).
  const source = resolveRecordingSource(args.source, codec.id);
  let recordTargetSet = false;
  let texture;
  let querySurface;
  try {
    if (source.kind === 'record_target') {
      await nativeRendererBroker.invoke('native_renderer_set_record_target', source.target);
      recordTargetSet = true;
      querySurface = nativeRecordTargetSurface;
      texture = await waitForNativeSurface(querySurface, `The ${source.label} recording target`);
    } else if (source.kind === 'screen') {
      querySurface = () => nativeSliceSurface(source.sliceId);
      texture = await waitForNativeSurface(querySurface, `${source.label}'s output`);
    } else {
      querySurface = getNativeOutputSharedTextureMetadata;
      texture = await getNativeOutputSharedTextureMetadata();
    }
  } catch (err) {
    if (recordTargetSet) await clearNativeRecordTarget();
    throw err;
  }
  const surfaceId = Number(texture?.handle ?? 0);
  // Windows addresses the texture by name; its `handle` is process-local and
  // meaningless here, so it must not be part of the validity test.
  const textureKey = isMac ? String(surfaceId) : String(texture?.shared_name ?? texture?.name ?? '');
  const width = Number(texture?.width ?? 0);
  const height = Number(texture?.height ?? 0);
  const surfaceUsable = isMac ? Number.isFinite(surfaceId) && surfaceId > 0 : !!textureKey;
  if (!texture?.available || !surfaceUsable || width <= 0 || height <= 0) {
    if (recordTargetSet) await clearNativeRecordTarget();
    throw new Error('Native output shared texture is not available for capture.');
  }
  const fps = liveRecordingFps(codec.id, clampNumber(args.fps, 1, 60, 30), codecs.hardwareProRes);
  const quality = String(args.quality || 'high').trim().toLowerCase();
  const outputPath = safeGeneratedVideoPath(`${String(args.namePrefix || 'Recording')}.${codec.extension}`);
  const inCore = await tryStartCoreNativeRecording({ source, codec, fps, quality, outputPath, args });
  if (inCore) {
    if (recordTargetSet) await clearNativeRecordTarget();
    return inCore;
  }
  const child = spawn(
    resolveFfmpegPath(),
    nativeOutputRecorderEncoderArgs(width, height, fps, quality, outputPath, codec.id, codecs.hardwareProRes, codecs.hardwareH264),
    { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
  );
  // Frame 0 is the REC press, not the moment the encoder became ready: the
  // pump queues frames through the encoder's 0.3-3.5 s start-up (see
  // recording-frame-pump.cjs), so short recordings keep their start.
  const startedAt = recordingStartUnixMs(args.requestedAtUnixMs);
  const rec = {
    child,
    surfaceId,
    textureKey,
    lastCapturedFrame: 0,
    width,
    height,
    fps,
    outputPath,
    startedAt,
    stderr: '',
    exitPromise: null,
    pump: null,
    audioTap: null,
    codec,
    source,
    recordTargetSet,
    surfaceWatch: null,
  };
  rec.exitPromise = new Promise((resolve) => {
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      rec.stderr += String(chunk);
      if (rec.stderr.length > 8000) rec.stderr = rec.stderr.slice(-8000);
    });
    child.on('error', (err) => { rec.stderr += `\n${err?.message || err}`; });
    child.on('close', (code) => resolve(code));
  });
  nativeOutputRecording = rec;
  // A layer / Screen target is recreated when its size or the display
  // changes; follow its new surface as long as the frame size holds (the
  // pump repeats the last frame through any gap).
  if (source.kind !== 'output') {
    rec.surfaceWatch = setInterval(() => {
      void querySurface().then((state) => {
        const handle = Number(state?.handle ?? 0);
        const key = isMac ? String(handle) : String(state?.shared_name ?? state?.name ?? '');
        const usable = isMac ? handle > 0 : !!key;
        if (nativeOutputRecording === rec && usable && Number(state.width) === rec.width && Number(state.height) === rec.height) {
          rec.surfaceId = handle;
          if (key !== rec.textureKey) {
            rec.textureKey = key;
            rec.lastCapturedFrame = 0;
          }
        }
      }).catch(() => {});
    }, 1000);
    rec.surfaceWatch.unref?.();
  }

  const { createPacedFramePump } = require('./recording-frame-pump.cjs');
  rec.pump = createPacedFramePump({
    fps,
    startedAt,
    capture: () => {
      // Windows readback is asynchronous: it returns null while the GPU copy
      // is still in flight, and the pump repeats the previous frame rather
      // than blocking. Never block here -- this runs on the main thread.
      const frame = isMac
        ? addon.readIOSurfacePixels(rec.surfaceId)
        : addon.readSharedTexturePixels(rec.textureKey, rec.lastCapturedFrame + 1);
      if (!frame?.data || frame.width !== rec.width || frame.height !== rec.height) return null;
      if (!isMac) rec.lastCapturedFrame = Number(frame.frame ?? rec.lastCapturedFrame);
      return frame.data;
    },
    write: (data) => nativeRecorderWriteStdin(rec, data).catch((err) => {
      rec.stderr += `\n${err?.message || err}`;
      throw err;
    }),
  });
  if (args.nativeAudio === true) {
    try { rec.audioTap = await startRecordingAudioTap(); }
    catch (err) { console.warn('[NativeRec] clip audio tap unavailable:', err?.message || err); }
  }

  console.log(`[NativeRec] recording ${source.label} ${width}x${height}@${fps} ${codec.id} `
    + `${isMac ? `iosurface:${surfaceId}` : `sharedtexture:${textureKey}`} -> ${outputPath}`);
  return { success: true, width, height, fps, outputPath, nativeAudio: !!rec.audioTap,
    codec: codec.id, extension: codec.extension, mime: codec.mime, alpha: source.alpha };
}

/** Mux a renderer-captured audio track into a finished native recording.
 *
 *  The native REC paths encode video in the main process (IOSurface pump)
 *  or via the broker's frame encoder — neither can hear the app's audio
 *  graph, which lives in the renderer's WebAudio context. So the renderer
 *  records an opus/webm sidecar with MediaRecorder while video records,
 *  ships the bytes here at stop, and ffmpeg remuxes: video stream copied
 *  bit-for-bit (no re-encode), audio transcoded to AAC for MP4 players.
 *  `-shortest` trims whichever stream ran long, keeping A/V within one
 *  MediaRecorder chunk (~1s worst case, typically <100ms).
 *
 *  With `nativeAudio`, the core's clip mix held by settleRecordingAudioTap
 *  is aligned to video frame 0 by wall clock and mixed in at unity gain;
 *  it can also be the only audio when no sidecar source was active. */
ipcMain.handle('native_recording_mux_audio', (_event, args = {}) => muxNativeRecordingAudio(args));

async function muxNativeRecordingAudio(args = {}) {
  const videoPath = typeof args.videoPath === 'string' ? args.videoPath : '';
  const audio = args.audio instanceof Uint8Array && args.audio.length > 0 ? args.audio : null;
  const native = args.nativeAudio === true ? pendingNativeRecordingAudio.get(videoPath) ?? null : null;
  if (native) pendingNativeRecordingAudio.delete(videoPath);
  if (!videoPath || !fs.existsSync(videoPath)) {
    discardPendingRecordingAudio(native);
    return { success: false, error: 'Video file not found for audio mux.' };
  }
  if (!audio && !native) {
    return { success: false, error: 'No audio data supplied.' };
  }
  const audioPath = audio ? `${videoPath}.audio.webm` : null;
  // Same container as the recording: ProRes / HAP stay .mov (PCM audio).
  const muxedPath = `${videoPath}.muxed${path.extname(videoPath) || '.mp4'}`;
  try {
    if (audio) await fs.promises.writeFile(audioPath, Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength));
    const { buildRecordingMuxArgs } = require('./native-audio-tap.cjs');
    const code = await new Promise((resolve, reject) => {
      const child = spawn(resolveFfmpegPath(), buildRecordingMuxArgs({
        videoPath, outputPath: muxedPath, sidecarPath: audioPath,
        tap: native?.tap ?? null, videoStartUnixMs: native?.videoStartUnixMs ?? 0,
        audioBitrate: args.audioBitrate ?? 192000,
      }), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (c) => { stderr += c; });
      child.on('close', (c) => (c === 0 ? resolve(c) : reject(new Error(stderr.trim() || `ffmpeg exited ${c}`))));
      child.on('error', reject);
    });
    void code;
    fs.renameSync(muxedPath, videoPath);
    console.log(`[NativeRec] audio muxed into ${videoPath}`);
    return { success: true, outputPath: videoPath };
  } catch (err) {
    // The video is intact either way — a failed mux degrades to the old
    // silent recording rather than losing the capture.
    try { fs.rmSync(muxedPath, { force: true }); } catch { /* best-effort */ }
    console.warn('[NativeRec] audio mux failed:', err?.message || err);
    return { success: false, error: err?.message || String(err) };
  } finally {
    if (audioPath) try { fs.rmSync(audioPath, { force: true }); } catch { /* best-effort */ }
    discardPendingRecordingAudio(native);
  }
}

// Show timeline audio: songs Chromium cannot play are converted once with
// the bundled ffmpeg, and Render to Video gets the show's soundtrack.
require('./show-audio.cjs').registerShowAudioIpc({
  ipcMain,
  spawn,
  fs,
  path,
  ffmpegPath: resolveFfmpegPath,
  pathGrants,
  convertDir: path.join(app.getPath('userData'), 'project-assets', 'converted-audio'),
  audioCodecArgs: (videoPath) => require('./recording-formats.cjs').recordingAudioCodecArgs(videoPath),
  tempRoot: app.getPath('temp'),
  onQuit: (fn) => app.on('will-quit', fn),
});

/** Finish an in-core recording. The core wrote and finalized the MP4, so the
 *  only work left here is the audio remux and a thumbnail. */
async function stopCoreNativeRecording(rec) {
  let frames = 0;
  let coreDuration = 0;
  try {
    const stopped = await nativeRendererBroker.invoke('native_renderer_stop_native_recording', {});
    frames = Number(stopped?.frames ?? 0);
    coreDuration = Number(stopped?.duration_seconds ?? 0);
  } catch (err) {
    await rec.audioTap?.cancel().catch(() => null);
    return { success: false, error: `Native recording failed to finalize: ${err?.message || err}` };
  }
  if (frames <= 0) {
    await rec.audioTap?.cancel().catch(() => null);
    return { success: false, error: 'Recording captured no frames.' };
  }
  const nativeAudio = await settleRecordingAudioTap(rec.audioTap, rec.outputPath, rec.startedAt);
  // No CPU frame was ever produced, so take one snapshot now rather than
  // paying for a readback on every frame just to have a thumbnail.
  let thumbnailDataUrl = null;
  try {
    // include_pixels defaults to false; without it the snapshot carries no
    // pixels and the take lands in the library with no thumbnail.
    const snap = await nativeRendererBroker.invoke('native_renderer_get_frame_snapshot',
      { max_dim: 320, include_pixels: true });
    const w = Number(snap?.width ?? 0);
    const h = Number(snap?.height ?? 0);
    if (snap?.rgba_b64 && w > 0 && h > 0) {
      // The core names it rgba_b64 but hands back BGRA, which is exactly what
      // nativeRecorderThumbnail feeds ffmpeg.
      thumbnailDataUrl = await nativeRecorderThumbnail(Buffer.from(snap.rgba_b64, 'base64'), w, h);
    }
  } catch { /* a missing thumbnail must not fail the take */ }
  // The core's own timestamps, not frames/fps: a static scene renders rarely,
  // so the frame count understates how long the take actually runs.
  const durationSeconds = coreDuration > 0 ? coreDuration : frames / Math.max(1, rec.fps);
  console.log(`[NativeRec] finished ${frames} frames (${durationSeconds.toFixed(1)}s) in-core -> ${rec.outputPath}`);
  return {
    success: true,
    outputPath: rec.outputPath,
    frames,
    durationSeconds,
    width: rec.width,
    height: rec.height,
    fps: rec.fps,
    codec: rec.codec.id,
    extension: rec.codec.extension,
    mime: rec.codec.mime,
    alpha: rec.source.alpha,
    nativeAudio,
    thumbnailDataUrl,
  };
}

/** Finish a native recording when the editor that started it crashes,
 *  reloads or closes. Nothing else would stop it: ffmpeg, the frame pump and
 *  the audio tap would run on, and every new REC would fail as already
 *  running. The take is kept, as on a normal stop. */
function watchNativeRecordingOwner(rec, owner) {
  if (!rec || !owner) return;
  const gone = () => {
    detach();
    if (nativeOutputRecording !== rec) return;
    console.warn(`[NativeRec] the editor went away; finishing ${rec.outputPath}`);
    void stopNativeOutputRecording()
      .then(async (result) => {
        if (!result?.success) {
          console.warn('[NativeRec] recording ended without a file:', result?.error || 'unknown error');
          return;
        }
        // The editor would have mixed in the clip audio; nobody else will.
        if (result.nativeAudio) await muxNativeRecordingAudio({ videoPath: result.outputPath, nativeAudio: true });
        console.log(`[NativeRec] kept ${result.outputPath}`);
      })
      .catch((err) => console.warn('[NativeRec] could not finish the recording:', err?.message || err));
  };
  const onNavigate = (details) => {
    if (details?.isMainFrame && !details.isSameDocument) gone();
  };
  const detach = () => {
    owner.removeListener('destroyed', gone);
    owner.removeListener('render-process-gone', gone);
    owner.removeListener('did-start-navigation', onNavigate);
    if (rec.detachOwner === detach) rec.detachOwner = null;
  };
  owner.once('destroyed', gone);
  owner.once('render-process-gone', gone);
  owner.on('did-start-navigation', onNavigate);
  rec.detachOwner = detach;
  if (owner.isDestroyed()) gone();
}

async function stopNativeOutputRecording() {
  const rec = nativeOutputRecording;
  nativeOutputRecording = null;
  if (!rec) return { success: false, error: 'No native output recording is running.' };
  rec.detachOwner?.();
  if (rec.coreEncoded) return stopCoreNativeRecording(rec);
  const pumped = await rec.pump.stop();
  const written = pumped.written;
  if (rec.surfaceWatch) clearInterval(rec.surfaceWatch);
  // Stop paying for the extra composite pass the moment capture ends.
  if (rec.recordTargetSet) await clearNativeRecordTarget();
  try { rec.child.stdin.end(); } catch { /* already closed */ }
  const code = await rec.exitPromise;
  if (written <= 0 || code !== 0) {
    await rec.audioTap?.cancel().catch(() => null);
    if (written <= 0) return { success: false, error: `Recording captured no frames.${rec.stderr ? ` ${rec.stderr.trim()}` : ''}` };
    return { success: false, error: `Recording encoder exited with code ${code}.${rec.stderr ? ` ${rec.stderr.trim()}` : ''}` };
  }
  // rec.startedAt (the REC press) is the wall-clock instant of video frame 0.
  const nativeAudio = await settleRecordingAudioTap(rec.audioTap, rec.outputPath, rec.startedAt);
  const lastFrame = rec.pump.lastFrame;
  const thumbnailDataUrl = lastFrame
    ? await nativeRecorderThumbnail(lastFrame, rec.width, rec.height)
    : null;
  if (pumped.firstWriteAt) {
    console.log(`[NativeRec] encoder took its first frame ${pumped.firstWriteAt - rec.startedAt}ms after REC; peak queue ${(pumped.peakQueuedBytes / 1048576).toFixed(0)}MB`);
  }
  const durationSeconds = written / rec.fps;
  console.log(`[NativeRec] finished ${written} frames (${durationSeconds.toFixed(1)}s) -> ${rec.outputPath}`);
  return {
    success: true,
    outputPath: rec.outputPath,
    frames: written,
    fps: rec.fps,
    nativeAudio,
    durationSeconds,
    thumbnailDataUrl,
    codec: rec.codec.id,
    extension: rec.codec.extension,
    mime: rec.codec.mime,
    alpha: rec.source.alpha,
    width: rec.width,
    height: rec.height,
  };
}

// ── Deck confidence monitor pump ──
// Polls the core's bank-monitor shared textures and (re)binds them to the
// named addon monitor views. Each view repaints itself via its display-link;
// polling here only tracks surface identity/size changes and frame liveness.
// ── Native slice presentation ───────────────────────────────────────────
// Each multi-output slice window gets a native layer parented into it,
// fed by the core's per-slice shared texture. Same transport the deck
// monitors and the editor preview use, so the projector shows the native
// composite instead of a second WebGL renderer's crop of a master frame.
const sliceNativeAttached = new Set();      // sliceId
const sliceNativePending = new Set();       // sliceId — attach in progress
let sliceNativePump = null;
let sliceNativePumpInFlight = false;
const sliceNativeLastBinding = new Map();   // sliceId -> `${handle}:${w}x${h}`

function sliceMonitorName(sliceId) {
  return `slice:${sliceId}`;
}

/** Can the core present a slice natively right now? Answered before the
 *  window is created, because the answer decides whether the window is
 *  transparent (native layer underneath) or opaque black (its own WebGL
 *  render). Attaching against a stopped core would leave the projector
 *  permanently black instead of falling back. */
async function probeSliceNativeAvailable() {
  if (process.platform === 'linux') {
    // No addon on Linux: the core presents Screens itself, into an X11 child
    // window, and says whether it can.
    return coreCanPresentSlices((probe) => !!probe?.available && probe?.platform === 'x11');
  }
  // Screens were macOS-only: probe, attach and pump were all gated on darwin
  // or on monitorSetIOSurface, so on Windows every Screen window fell back to
  // rendering the scene itself in the page with webgpu-disable=1 -- the
  // pre-native browser path, in a build that is otherwise native-only. The
  // DXGI presenter has exported monitorAttach/monitorSetSharedTexture/
  // monitorDetach all along, the core's slice metadata already carries
  // shared_name and frame, and the deck-monitor pump next door has been
  // driving exactly this pair on both platforms.
  if (!isMac && !isWin) return false;
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  const setter = isWin ? 'monitorSetSharedTexture' : 'monitorSetIOSurface';
  if (!addon || typeof addon.monitorAttach !== 'function' || typeof addon[setter] !== 'function') return false;
  return coreCanPresentSlices((probe) => !!probe?.available);
}

// The core's last answer, per core process. Whether it can present Screens
// does not change while it runs, and a busy core (a software adapter draws a
// frame every second or two) can miss the probe's deadline. Read as "no",
// that miss opened Linux Screens on the uncalibrated fallback and refused
// them on macOS and Windows.
let sliceNativeLastAnswer = { coreInstance: -1, available: false };

async function coreCanPresentSlices(accepts) {
  const coreInstance = nativeRendererBroker.coreInstance;
  let probe = null;
  try {
    probe = await nativeRendererBroker.invoke('native_renderer_get_slice_output_state', {});
  } catch {
    probe = null;
  }
  if (probe) {
    sliceNativeLastAnswer = { coreInstance, available: accepts(probe) };
    return sliceNativeLastAnswer.available;
  }
  return sliceNativeLastAnswer.coreInstance === coreInstance && sliceNativeLastAnswer.available;
}

/** The rectangle a Screen's presenter fills, in the units the presenter
 *  places its window in. getContentSize is in DIPs. The macOS layer works in
 *  points, which DIPs are; the Windows presenter places a window in physical
 *  pixels, so on a 150% 4K projector a DIP rect covered 2560x1440 of
 *  3840x2160 and the (transparent) Screen window showed the desktop around
 *  it. `fillHost` asks a presenter that knows it to track the window's whole
 *  client area itself, so a later resize or DPI change follows on its own. */
function sliceNativeLayerRect(win) {
  const [width, height] = win.getContentSize();
  let scale = 1;
  if (isWin) {
    try {
      scale = screen.getDisplayMatching(win.getBounds())?.scaleFactor || 1;
    } catch {
      scale = 1;
    }
  }
  const dip = {
    x: 0,
    y: 0,
    width: Math.max(1, width),
    height: Math.max(1, height),
    contentX: 0,
    contentY: 0,
    contentWidth: Math.max(1, width),
    contentHeight: Math.max(1, height),
  };
  return {
    ...nativePreviewRectToDevicePixels(dip, scale),
    fillHost: true,
    generation: Date.now() & 0x7fffffff,
  };
}

/** Re-send each Windows Screen's rect after its window or display changed
 *  size or scale. An addon that tracks the client area itself already
 *  follows; an older one only learns the new size from here. */
function refreshSliceNativeLayerRects() {
  if (!isWin) return;
  const addon = nativePreviewAddon;
  if (!addon || typeof addon.monitorAttach !== 'function') return;
  for (const sliceId of sliceNativeAttached) {
    const win = sliceWindows.get(sliceId);
    if (!win || win.isDestroyed()) continue;
    try {
      const handle = win.getNativeWindowHandle();
      if (!Buffer.isBuffer(handle) || handle.length === 0) continue;
      addon.monitorAttach(sliceMonitorName(sliceId), handle, sliceNativeLayerRect(win));
    } catch {
      // The next restack or display change tries again.
    }
  }
}

/** Parent a native presentation layer into a slice window, filling it.
 *  Returns false when the platform or addon can't do it, in which case the
 *  slice window falls back to its own WebGL render. */
function attachSliceNativeLayer(sliceId, win) {
  if (!isMac && !isWin) return false;
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  if (!addon || typeof addon.monitorAttach !== 'function') return false;
  if (!win || win.isDestroyed()) return false;
  try {
    const handle = win.getNativeWindowHandle();
    if (!Buffer.isBuffer(handle) || handle.length === 0) return false;
    const rect = sliceNativeLayerRect(win);
    if (!addon.monitorAttach(sliceMonitorName(sliceId), handle, rect)) return false;
    sliceNativeAttached.add(sliceId);
    startSliceNativePump();
    kickSliceNativePump();
    console.log(`[SliceNative] attached ${sliceId} (${rect.width}x${rect.height})`);
    return true;
  } catch (err) {
    console.warn(`[SliceNative] attach unavailable for ${sliceId}:`, err?.message || err);
    return false;
  } finally {
    sliceNativePending.delete(sliceId);
  }
}

/** Linux: hand the Screen window's X11 id to the core, which creates a child
 *  window inside it and presents that Screen's composite with Vulkan. No
 *  readback and no pump: the core draws it on its own frame, as it does the
 *  output window. Electron keeps owning display placement and fullscreen; the
 *  core only fills the window, and follows it as it resizes. */
const sliceLinuxResizeHandlers = new Map(); // sliceId -> { win, onResize, coreInstance }

function linuxSlicePhysicalSize(win) {
  const [width, height] = win.getContentSize();
  const scale = screen.getDisplayMatching(win.getBounds())?.scaleFactor || 1;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function attachSliceNativeLayerLinux(sliceId, win) {
  if (!win || win.isDestroyed()) return false;
  try {
    const handle = win.getNativeWindowHandle();
    if (!Buffer.isBuffer(handle) || handle.length < 4) return false;
    // An X11 Window is an unsigned long: 8 bytes on 64-bit, 4 on 32-bit.
    const x11Window = handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0);
    const { width, height } = linuxSlicePhysicalSize(win);
    // The core process this attach reaches; a respawned one starts without it.
    const coreInstance = nativeRendererBroker.coreInstance;
    const result = await nativeRendererBroker.invoke('native_renderer_attach_slice_window', {
      slice_id: sliceId, x11_window: x11Window, width, height,
    });
    if (!result?.attached) return false;
    sliceNativeAttached.add(sliceId);
    const existing = sliceLinuxResizeHandlers.get(sliceId);
    if (existing?.win === win) {
      // Re-attached to a new core: the window keeps its resize listener.
      existing.coreInstance = coreInstance;
    } else {
      if (existing && !existing.win.isDestroyed()) existing.win.removeListener('resize', existing.onResize);
      const onResize = () => {
        if (win.isDestroyed() || !sliceNativeAttached.has(sliceId)) return;
        const size = linuxSlicePhysicalSize(win);
        void nativeRendererBroker.invoke('native_renderer_resize_slice_window', { slice_id: sliceId, ...size })
          .catch(() => {});
      };
      win.on('resize', onResize);
      sliceLinuxResizeHandlers.set(sliceId, { win, onResize, coreInstance });
    }
    console.log(`[SliceNative] ${sliceId} presented by the core in X11 window 0x${x11Window.toString(16)} (${width}x${height}, ${result.format})`);
    return true;
  } catch (err) {
    console.warn(`[SliceNative] Linux attach failed for ${sliceId}:`, err?.message || err);
    return false;
  } finally {
    sliceNativePending.delete(sliceId);
  }
}

/** Linux: a respawned core (GPU-fault restart, or the editor restarting it)
 *  has none of the Screens' child windows, and nothing else re-sends them,
 *  so every Screen would stay blank. Hand each open one to the new core. */
function reattachLinuxSlicesToCore(coreInstance) {
  if (process.platform !== 'linux') return;
  for (const [sliceId, entry] of sliceLinuxResizeHandlers) {
    if (entry.coreInstance === coreInstance || !sliceNativeAttached.has(sliceId)) continue;
    const win = sliceWindows.get(sliceId);
    if (!win || win !== entry.win || win.isDestroyed()) continue;
    void attachSliceNativeLayerLinux(sliceId, win).then((attached) => {
      if (!attached) console.warn(`[SliceNative] ${sliceId} could not be handed to the restarted core`);
    });
  }
}

function detachSliceNativeLayer(sliceId) {
  if (process.platform === 'linux') {
    sliceNativePending.delete(sliceId);
    if (!sliceNativeAttached.has(sliceId)) return;
    sliceNativeAttached.delete(sliceId);
    const handler = sliceLinuxResizeHandlers.get(sliceId);
    if (handler && !handler.win.isDestroyed()) handler.win.removeListener('resize', handler.onResize);
    sliceLinuxResizeHandlers.delete(sliceId);
    // The child window must go before Electron destroys its parent.
    void nativeRendererBroker.invoke('native_renderer_detach_slice_window', { slice_id: sliceId }).catch(() => {});
    return;
  }
  sliceNativePending.delete(sliceId);
  if (!sliceNativeAttached.has(sliceId)) return;
  sliceNativeAttached.delete(sliceId);
  sliceNativeLastBinding.delete(sliceId);
  const addon = nativePreviewAddon;
  if (addon && typeof addon.monitorDetach === 'function') {
    try { addon.monitorDetach(sliceMonitorName(sliceId)); } catch { /* teardown best-effort */ }
  }
  if (sliceNativeAttached.size === 0) stopSliceNativePump();
}

/** Windows: the presenter addon can present Screens and deck monitors from
 *  its own thread at the display's vblank (monitorSetSharedTextureSource).
 *  JS then only publishes which texture each one shows, instead of copying
 *  and presenting every frame of every Screen on the Electron main thread. */
function windowsNativeMonitorPump(addon) {
  return isWin && typeof addon?.monitorSetSharedTextureSource === 'function';
}

/** Windows: what the presenters need from the core besides each texture,
 *  read from the core's texture metadata.
 *  - The adapter its shared textures live on. They open by name only from a
 *    device on that same adapter; on a laptop with two GPUs the presenters'
 *    default adapter is the integrated one while the core renders on the
 *    discrete one, and every present failed without a word.
 *  - Where it publishes its completed-frame count, so a presenter on a fast
 *    display copies each new frame once instead of at every vblank. */
let presenterAdapterLuid = '';
let presenterFrameCounter = '';
function syncPresenterCore(addon, info) {
  if (!isWin || !addon) return;
  const luid = info?.adapter_luid;
  if (typeof luid === 'string' && luid && luid !== presenterAdapterLuid && typeof addon.setAdapterLuid === 'function') {
    try {
      if (addon.setAdapterLuid(luid)) {
        presenterAdapterLuid = luid;
        console.log(`[NativePreview] presenters open textures on the render core's adapter ${luid}`);
      }
    } catch {
      // An older addon keeps its default adapter.
    }
  }
  const counter = info?.frame_counter_name;
  if (typeof counter === 'string' && counter && counter !== presenterFrameCounter
    && typeof addon.setFrameCounter === 'function') {
    try {
      if (addon.setFrameCounter(counter)) presenterFrameCounter = counter;
    } catch {
      // Without it every vblank presents, as before.
    }
  }
}

/** One pass of the Screen pump: read where the core keeps each Screen's
 *  texture and bind any Screen whose texture is new or changed. */
let sliceNativePumpNative = false;
let sliceNativePumpTicks = 0;
async function sliceNativePumpTick() {
  if (sliceNativePumpInFlight || sliceNativeAttached.size === 0) return;
  sliceNativePumpInFlight = true;
  try {
    const nativePump = sliceNativePumpNative;
    const addon = nativePreviewAddon;
    const setter = nativePump ? 'monitorSetSharedTextureSource' : isWin ? 'monitorSetSharedTexture' : 'monitorSetIOSurface';
    if (!addon || typeof addon[setter] !== 'function') return;
    // The native pump cannot move windows the UI thread owns, so keep each
    // Screen's presenter placed behind its window from here.
    if (nativePump && ++sliceNativePumpTicks % 5 === 0) restackDisplacedMonitors(addon);
    const state = await nativeRendererBroker.invoke('native_renderer_get_slice_output_state', {});
    if (!state?.available || !Array.isArray(state.slices)) return;
    syncPresenterCore(addon, state);
    for (const entry of state.slices) {
      const sliceId = typeof entry?.id === 'string' ? entry.id : '';
      if (!sliceId || !sliceNativeAttached.has(sliceId)) continue;
      const surfaceId = Number(entry?.handle ?? 0);
      // Windows addresses the texture by name; its handle is process-local.
      const sharedName = String(entry?.shared_name ?? '');
      const width = Number(entry?.width ?? 0);
      const height = Number(entry?.height ?? 0);
      const frame = Number(entry?.frame ?? 0);
      if ((isWin ? !sharedName : !Number.isFinite(surfaceId) || surfaceId <= 0)
        || width <= 0 || height <= 0) continue;
      // macOS installs a display-link source and Windows' native pump
      // presents at vblank, so binding once is enough while the core keeps
      // writing into the same texture. The older Windows addon presents once
      // per call, so there the frame counter has to be part of the key or
      // the Screen would freeze on its first frame.
      // macOS: the core draws each Screen into a two-slot ring and flips
      // the shown slot when the GPU is done; an addon that reads the flip
      // itself is bound to the pair once. The single `handle` (the slot
      // shown at the time of this poll) is for an older addon.
      const ring = !isWin && Array.isArray(entry?.handles) && entry.handles.length === 2
        && typeof addon.monitorSetIOSurfaceRing === 'function'
        ? entry.handles.map(Number)
        : null;
      const binding = isWin
        ? `${sharedName}:${width}x${height}${nativePump ? '' : `:${frame}`}`
        : ring ? `ring:${ring.join(',')}:${width}x${height}` : `${surfaceId}:${width}x${height}`;
      if (sliceNativeLastBinding.get(sliceId) === binding) continue;
      const presented = nativePump
        ? addon.monitorSetSharedTextureSource(sliceMonitorName(sliceId), sharedName, width, height)
        : isWin
          ? addon.monitorSetSharedTexture(sliceMonitorName(sliceId), sharedName, width, height)
          : ring
            ? addon.monitorSetIOSurfaceRing(sliceMonitorName(sliceId), ring[0], ring[1], width, height)
            : addon.monitorSetIOSurface(sliceMonitorName(sliceId), surfaceId, width, height, false);
      if (presented) {
        const first = !sliceNativeLastBinding.has(sliceId);
        sliceNativeLastBinding.set(sliceId, binding);
        if (first) {
          console.log(`[SliceNative] ${sliceId} bound `
            + `${isWin ? sharedName : `iosurface:${surfaceId}`} ${width}x${height}`);
        }
      }
    }
  } catch {
    // Broker restarts surface as transient failures; keep polling.
  } finally {
    sliceNativePumpInFlight = false;
  }
}

function startSliceNativePump() {
  if (sliceNativePump) return;
  const nativePump = windowsNativeMonitorPump(nativePreviewAddon || loadNativePreviewAddon());
  sliceNativePumpNative = nativePump;
  sliceNativePumpTicks = 0;
  sliceNativePump = setInterval(sliceNativePumpTick, nativePump ? 100 : isWin ? 1000 / 30 : 250);
  sliceNativePump.unref?.();
  console.log(`[SliceNative] pump started (${nativePump ? 'dxgi native vblank pump' : isWin ? 'dxgi per-frame' : 'iosurface bind'})`);
}

// A Screen that has just opened is bound as soon as the core has drawn its
// first frame, instead of at the pump's next steady tick (up to 250 ms on
// macOS): the pump runs at frame rate until every attached Screen is bound,
// for a few seconds at most, then falls back to its steady interval.
const SLICE_FAST_BIND_MS = 16;
const SLICE_FAST_BIND_FOR_MS = 3000;
let sliceNativeFastBind = null;
let sliceNativeFastBindUntil = 0;

function sliceNativeHasUnbound() {
  for (const sliceId of sliceNativeAttached) {
    if (!sliceNativeLastBinding.has(sliceId)) return true;
  }
  return false;
}

function kickSliceNativePump() {
  sliceNativeFastBindUntil = Date.now() + SLICE_FAST_BIND_FOR_MS;
  if (sliceNativeFastBind) return;
  const step = async () => {
    sliceNativeFastBind = null;
    if (!sliceNativePump) return;
    await sliceNativePumpTick();
    if (sliceNativePump && sliceNativeHasUnbound() && Date.now() < sliceNativeFastBindUntil) {
      sliceNativeFastBind = setTimeout(step, SLICE_FAST_BIND_MS);
    }
  };
  sliceNativeFastBind = setTimeout(step, 0);
}

function stopSliceNativePump() {
  if (!sliceNativePump) return;
  clearInterval(sliceNativePump);
  sliceNativePump = null;
  if (sliceNativeFastBind) {
    clearTimeout(sliceNativeFastBind);
    sliceNativeFastBind = null;
  }
  console.log('[SliceNative] pump stopped');
}

const deckMonitorAttachedNames = new Set();
let deckMonitorPump = null;
let deckMonitorPumpInFlight = false;
let deckMonitorPumpGeneration = 0;
let deckMonitorPumpTicks = 0;
const deckMonitorLastBinding = new Map(); // name -> `${handle}:${w}x${h}`
const deckMonitorLastFrame = new Map();   // name -> { frame, at }

function startDeckMonitorPump() {
  if (deckMonitorPump) return;
  const generation = deckMonitorPumpGeneration;
  // Windows presents the decks from the addon's vblank pump when it has one
  // (see windowsNativeMonitorPump).
  const nativePump = process.platform === 'win32'
    && typeof (nativePreviewAddon || loadNativePreviewAddon())?.monitorSetSharedTextureSource === 'function';
  deckMonitorPump = setInterval(async () => {
    if (generation !== deckMonitorPumpGeneration || deckMonitorPumpInFlight || deckMonitorAttachedNames.size === 0) return;
    deckMonitorPumpInFlight = true;
    try {
      const addon = nativePreviewAddon;
      const windows = process.platform === 'win32';
      const setter = nativePump ? 'monitorSetSharedTextureSource' : windows ? 'monitorSetSharedTexture' : 'monitorSetIOSurface';
      if (!addon || typeof addon[setter] !== 'function') return;
      // Windows monitors are separate windows kept behind the editor; re-stack
      // them twice a second even when the decks produce no new frames.
      if (windows && ++deckMonitorPumpTicks % (nativePump ? 5 : 15) === 0) restackDisplacedMonitors(addon);
      const state = await nativeRendererBroker.invoke('native_renderer_get_deck_monitor_state', {});
      if (generation !== deckMonitorPumpGeneration) return;
      if (!state?.available || !Array.isArray(state.banks)) return;
      syncPresenterCore(addon, state);
      for (const bank of state.banks) {
        const name = bank?.bank === 'b' ? 'deck-b' : 'deck-a';
        if (!deckMonitorAttachedNames.has(name)) continue;
        const surfaceId = Number(bank?.handle ?? 0);
        const sharedName = String(bank?.shared_name ?? '');
        const width = Number(bank?.width ?? 0);
        const height = Number(bank?.height ?? 0);
        if ((windows ? !sharedName : !Number.isFinite(surfaceId) || surfaceId <= 0) || width <= 0 || height <= 0) continue;
        const frame = Number(bank?.frame ?? 0);
        const now = Date.now();
        const last = deckMonitorLastFrame.get(name);
        if (last && last.frame === frame && now - last.at > 1500) {
          // Core stopped producing monitor frames (crossfader off) — leave
          // the last frame on screen; the UI hides the containers anyway.
          continue;
        }
        if (!last || last.frame !== frame) deckMonitorLastFrame.set(name, { frame, at: now });
        // macOS installs a display-link source and Windows' native pump
        // presents at vblank, so binding once is enough. The older Windows
        // addon presents once per call and needs each new frame.
        const binding = windows
          ? `${sharedName}:${width}x${height}${nativePump ? '' : `:${frame}`}`
          : `${surfaceId}:${width}x${height}`;
        if (deckMonitorLastBinding.get(name) === binding) continue;
        const presented = nativePump
          ? addon.monitorSetSharedTextureSource(name, sharedName, width, height)
          : windows
            ? addon.monitorSetSharedTexture(name, sharedName, width, height)
            : addon.monitorSetIOSurface(name, surfaceId, width, height, false);
        if (presented) {
          const firstBinding = !deckMonitorLastBinding.has(name);
          deckMonitorLastBinding.set(name, binding);
          if (firstBinding) console.log(`[DeckMonitor] ${name} bound ${windows ? sharedName : `iosurface:${surfaceId}`} ${width}x${height}`);
        }
      }
    } catch (err) {
      // Broker restarts surface as transient failures; keep polling.
    } finally {
      if (generation === deckMonitorPumpGeneration) deckMonitorPumpInFlight = false;
    }
  }, nativePump ? 100 : process.platform === 'win32' ? 1000 / 30 : 250);
  deckMonitorPump.unref?.();
  console.log(`[DeckMonitor] pump started${nativePump ? ' (dxgi native vblank pump)' : ''}`);
}

function stopDeckMonitorPump() {
  deckMonitorPumpGeneration++;
  deckMonitorPumpInFlight = false;
  if (deckMonitorPump) {
    clearInterval(deckMonitorPump);
    deckMonitorPump = null;
  }
  deckMonitorLastBinding.clear();
  deckMonitorLastFrame.clear();
}

// ── Preview monitor ─────────────────────────────────────────────────────
// A display of its own for the operator: the program (what goes out, before
// any Screen's warp) and, with the crossfader on, Deck A and Deck B, beside
// the Live Output on the projector. A borderless fullscreen window holds
// three named presenter views, fed by the same core textures the editor
// preview and the deck panes use: the pictures never pass through the page.
// The page around them only draws names and the status line.
let previewMonitorWindow = null;
/** Where it was put and how, kept while its display is unplugged so it comes back. */
let previewMonitorWanted = null; // { displayId, fingerprint, layout }
let previewMonitorDisplayId = null;
const previewMonitorAttached = new Set(); // tiles with a presenter view
const previewMonitorLastBinding = new Map(); // tile -> binding
let previewMonitorPump = null;
let previewMonitorPumpInFlight = false;
let previewMonitorPumpGeneration = 0;
let previewMonitorDecks = false; // the crossfader is on: there are decks to show
let previewMonitorAspect = 16 / 9;
let previewMonitorWidthCore = -1; // the core instance last told the deck width
let previewMonitorReopenTimer = null;

function previewMonitorSupported() {
  if (!isMac && !isWin) return { supported: false, reason: 'The Preview monitor needs macOS or Windows.' };
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  const setter = isWin ? 'monitorSetSharedTexture' : 'monitorSetIOSurface';
  if (!addon || typeof addon.monitorAttach !== 'function' || typeof addon[setter] !== 'function') {
    return { supported: false, reason: 'The native presenter is not available in this build.' };
  }
  return { supported: true, reason: null };
}

function previewMonitorPublicState() {
  const open = !!previewMonitorWindow && !previewMonitorWindow.isDestroyed();
  return {
    ...previewMonitorSupported(),
    open,
    displayId: open ? previewMonitorDisplayId : null,
    // Waiting for its display to come back.
    waiting: !open && !!previewMonitorWanted,
    wanted: previewMonitorWanted,
    layout: previewMonitorWanted?.layout ?? 'multiview',
  };
}

/** Tell the main window (its button) and the Preview monitor (its page) what changed. */
function broadcastPreviewMonitorState() {
  const state = previewMonitorPublicState();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('preview-monitor-state', state);
  if (previewMonitorWindow && !previewMonitorWindow.isDestroyed()) {
    previewMonitorWindow.webContents.send('preview-monitor-state', { ...state, decks: previewMonitorDecks, aspect: previewMonitorAspect });
  }
}

function setCoreDeckMonitorWidth(width) {
  previewMonitorWidthCore = nativeRendererBroker.coreInstance;
  void nativeRendererBroker.invoke('native_renderer_set_deck_monitor_width', { width }).catch(() => {});
}

/** Where a parked deck picture goes: far off every display. */
const PREVIEW_MONITOR_PARKED = -32000;
/** Each tile's last on-screen size in CSS pixels, for parking it at that size. */
const previewMonitorPlacedCss = new Map();

function detachPreviewMonitorTile(tile) {
  if (!previewMonitorAttached.has(tile)) return;
  previewMonitorAttached.delete(tile);
  previewMonitorLastBinding.delete(tile);
  try { nativePreviewAddon?.monitorDetach?.(previewMonitorViewName(tile)); } catch { /* teardown best-effort */ }
}

/** Place each tile's presenter view where the page put the picture, in the units each presenter works in. */
function placePreviewMonitorTiles(tiles, pixelRatio) {
  const win = previewMonitorWindow;
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  if (!win || win.isDestroyed() || !addon?.monitorAttach) return false;
  const handle = win.getNativeWindowHandle();
  if (!Buffer.isBuffer(handle) || handle.length === 0) return false;
  // macOS places views in points, which CSS pixels are; Windows places a
  // presenter window in physical pixels.
  const ratio = isWin ? (Number(pixelRatio) > 0 ? Number(pixelRatio) : screen.getDisplayMatching(win.getBounds())?.scaleFactor || 1) : 1;
  const wanted = new Set();
  const attach = (tile, rect, parked) => {
    const css = normalizeNativePreviewRect({
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      contentX: 0, contentY: 0, contentWidth: rect.width, contentHeight: rect.height,
    }, Date.now() & 0x7fffffff);
    const device = nativePreviewRectToDevicePixels(css, ratio);
    try {
      if (addon.monitorAttach(previewMonitorViewName(tile), handle,
        parked ? { ...device, x: PREVIEW_MONITOR_PARKED, y: PREVIEW_MONITOR_PARKED } : device)) {
        if (!previewMonitorAttached.has(tile)) previewMonitorLastBinding.delete(tile);
        previewMonitorAttached.add(tile);
      }
    } catch (err) {
      console.warn(`[PreviewMonitor] could not place ${tile}:`, err?.message || err);
    }
  };
  for (const tile of PREVIEW_MONITOR_TILES) {
    const rect = tiles?.[tile];
    if (!rect) continue;
    wanted.add(tile);
    previewMonitorPlacedCss.set(tile, { width: rect.width, height: rect.height });
    attach(tile, rect, false);
  }
  // Windows: a deck picture the layout no longer shows is parked off-screen at
  // its size, not destroyed. Making and tearing down its presenter window and
  // swapchain on every A/B switch, while the VJ panel's deck panes attach to
  // the same textures, sometimes hung the presenter's GPU device for seconds
  // (DXGI_ERROR_DEVICE_HUNG). The decks are made parked up front, at half the
  // program's size (their size in the multiview), so A/B on only moves them.
  if (isWin) {
    const program = previewMonitorPlacedCss.get('program');
    for (const tile of ['deck-a', 'deck-b']) {
      if (wanted.has(tile)) continue;
      const size = previewMonitorPlacedCss.get(tile)
        ?? (program && { width: program.width / 2, height: program.height / 2 });
      if (size) attach(tile, { x: 0, y: 0, ...size }, true);
    }
  }
  for (const tile of [...previewMonitorAttached]) if (!wanted.has(tile) && !(isWin && tile !== 'program')) detachPreviewMonitorTile(tile);
  startPreviewMonitorPump();
  return previewMonitorAttached.size > 0;
}

/** Bind each tile to its core texture whenever that texture changes (or, on an older Windows presenter, every frame). */
function startPreviewMonitorPump() {
  if (previewMonitorPump) return;
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  const nativePump = windowsNativeMonitorPump(addon);
  const generation = ++previewMonitorPumpGeneration;
  let ticks = 0;
  previewMonitorPump = setInterval(async () => {
    if (generation !== previewMonitorPumpGeneration || previewMonitorPumpInFlight || previewMonitorAttached.size === 0) return;
    previewMonitorPumpInFlight = true;
    try {
      const a = nativePreviewAddon;
      const setter = nativePump ? 'monitorSetSharedTextureSource' : isWin ? 'monitorSetSharedTexture' : 'monitorSetIOSurface';
      if (!a || typeof a[setter] !== 'function') return;
      ticks++;
      // Windows presenter windows sit behind their host; keep them there.
      if (isWin && ticks % 5 === 0) restackDisplacedMonitors(a);
      // A restarted core starts again at the small deck size.
      if (previewMonitorWidthCore !== nativeRendererBroker.coreInstance) setCoreDeckMonitorWidth(PREVIEW_MONITOR_DECK_WIDTH);
      const output = await getNativeOutputSharedTextureMetadata();
      const wantsDecks = previewMonitorAttached.has('deck-a') || previewMonitorAttached.has('deck-b');
      const decks = wantsDecks ? await nativeRendererBroker.invoke('native_renderer_get_deck_monitor_state', {}).catch(() => null) : null;
      if (generation !== previewMonitorPumpGeneration) return;
      syncPresenterCore(a, output);
      const width = Number(output?.width ?? 0);
      const height = Number(output?.height ?? 0);
      if (width > 0 && height > 0 && Math.abs(width / height - previewMonitorAspect) > 0.001) {
        previewMonitorAspect = width / height;
        broadcastPreviewMonitorState();
      }
      for (const tile of previewMonitorAttached) {
        const texture = previewMonitorTexture(tile, { output, decks, windows: isWin, nativePump });
        if (!texture || previewMonitorLastBinding.get(tile) === texture.binding) continue;
        const name = previewMonitorViewName(tile);
        const presented = nativePump
          ? a.monitorSetSharedTextureSource(name, texture.sharedName, texture.width, texture.height)
          : isWin
            ? a.monitorSetSharedTexture(name, texture.sharedName, texture.width, texture.height)
            : a.monitorSetIOSurface(name, texture.surfaceId, texture.width, texture.height, false);
        if (presented) previewMonitorLastBinding.set(tile, texture.binding);
      }
    } catch {
      // A restarting core answers nothing for a moment; the next tick tries again.
    } finally {
      if (generation === previewMonitorPumpGeneration) previewMonitorPumpInFlight = false;
    }
  }, nativePump ? 100 : isWin ? 1000 / 30 : 250);
  previewMonitorPump.unref?.();
}

function stopPreviewMonitorPump() {
  previewMonitorPumpGeneration++;
  previewMonitorPumpInFlight = false;
  if (previewMonitorPump) clearInterval(previewMonitorPump);
  previewMonitorPump = null;
  previewMonitorLastBinding.clear();
}

/** Open the Preview monitor on a display, fullscreen and borderless. */
function openPreviewMonitor(display, layout) {
  const support = previewMonitorSupported();
  if (!support.supported) return { ok: false, error: support.reason };
  if (!display) return { ok: false, error: 'That display is not connected.' };
  if (previewMonitorWindow && !previewMonitorWindow.isDestroyed()) {
    // The views are named by tile, so the new window takes them over: let
    // the old one go without them.
    const old = previewMonitorWindow;
    for (const tile of [...previewMonitorAttached]) detachPreviewMonitorTile(tile);
    previewMonitorPlacedCss.clear();
    stopPreviewMonitorPump();
    previewMonitorWindow = null;
    try { old.close(); } catch { /* already going */ }
  }
  previewMonitorWanted = { displayId: display.id, fingerprint: displayFingerprint(display), layout: layout === 'program' ? 'program' : 'multiview' };
  const bounds = display.bounds;
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    title: 'Ghost Arcade Preview monitor',
    frame: false,
    show: isMac,
    fullscreen: false,
    enableLargerThanScreen: isMac,
    autoHideMenuBar: true,
    // The presenter views sit under the page; the page is clear over them.
    backgroundColor: '#00000000',
    transparent: true,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  previewMonitorWindow = win;
  previewMonitorDisplayId = display.id;
  if (isMac) enterSliceFullscreen(win);
  else showOnDisplayFullscreen(win, display);
  setCoreDeckMonitorWidth(PREVIEW_MONITOR_DECK_WIDTH);
  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
  if (useRendererDevServer()) win.loadURL(`${devUrl}?mode=preview-monitor`);
  else win.loadFile(rendererIndexHtml(), { query: { mode: 'preview-monitor' } });
  win.webContents.once('did-finish-load', () => broadcastPreviewMonitorState());
  win.on('closed', () => {
    if (previewMonitorWindow === win) {
      for (const tile of [...previewMonitorAttached]) detachPreviewMonitorTile(tile);
      previewMonitorPlacedCss.clear();
      // Closed while its display is still there (by the operator, not by an
      // unplug): it stays closed.
      if (screen.getAllDisplays().some((d) => d.id === previewMonitorDisplayId)) previewMonitorWanted = null;
      previewMonitorWindow = null;
      previewMonitorDisplayId = null;
      stopPreviewMonitorPump();
      setCoreDeckMonitorWidth(DEFAULT_DECK_MONITOR_WIDTH);
    }
    broadcastPreviewMonitorState();
  });
  // The operator keeps working in the main window.
  const editor = mainWindow;
  if (editor && !editor.isDestroyed()) setTimeout(() => { if (editor && !editor.isDestroyed()) editor.focus(); }, 300);
  broadcastPreviewMonitorState();
  return { ok: true, displayId: display.id };
}

function clearPreviewMonitorReopenTimer() {
  if (previewMonitorReopenTimer) clearTimeout(previewMonitorReopenTimer);
  previewMonitorReopenTimer = null;
}

function closePreviewMonitorWindow() {
  const win = previewMonitorWindow;
  if (win && !win.isDestroyed()) {
    try { win.close(); } catch { /* already going */ }
  }
}

/** Its display came back (under the same or a new id): open it there again. */
function reopenPreviewMonitorIfItsDisplayReturned() {
  if (!previewMonitorWanted || (previewMonitorWindow && !previewMonitorWindow.isDestroyed())) return;
  if (previewMonitorReopenTimer) clearTimeout(previewMonitorReopenTimer);
  // Let the OS finish arranging the new display first.
  previewMonitorReopenTimer = setTimeout(() => {
    previewMonitorReopenTimer = null;
    if (previewMonitorWindow && !previewMonitorWindow.isDestroyed()) return;
    const display = findPreviewMonitorDisplay(screen.getAllDisplays(), previewMonitorWanted);
    if (display && previewMonitorWanted) {
      console.log(`[PreviewMonitor] its display is back (${display.label || display.id}); reopening`);
      openPreviewMonitor(display, previewMonitorWanted.layout);
    }
  }, 1500);
}

// The rectangle the platform presenter takes. Windows positions the preview in
// physical pixels (see nativePreviewRectToDevicePixels). The renderer sends its
// devicePixelRatio, which tracks the monitor the window is on right now; the
// display lookup covers a renderer that did not.
function nativePreviewAddonRect(rect, rectArgs) {
  if (process.platform !== 'win32') {
    // CSS pixels shrink as Chromium zoom increases; AppKit needs host points.
    return nativePreviewRectToDevicePixels(rect, mainWindow?.webContents.getZoomFactor() || 1);
  }
  let ratio = Number(rectArgs?.pixelRatio);
  if (!Number.isFinite(ratio) || ratio <= 0) {
    try {
      ratio = mainWindow && !mainWindow.isDestroyed()
        ? screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor
        : 1;
    } catch {
      ratio = 1;
    }
  }
  return nativePreviewRectToDevicePixels(rect, ratio);
}

function attachNativeEditorPreview(rectArgs = {}) {
  const addon = loadNativePreviewAddon();
  if (!addon || typeof addon.attach !== 'function') {
    return getNativePreviewStatus({ attached: false });
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    return getNativePreviewStatus({ attached: false, error: 'main window is unavailable' });
  }

  const rect = normalizeNativePreviewRect(rectArgs, ++nativePreviewGeometryGeneration);
  if (process.env.GA_DEBUG_PREVIEW_RECT === '1') {
    console.log(`[NativePreview] attach rect in=${JSON.stringify(rectArgs)} normalized=${rect.x},${rect.y} ${rect.width}x${rect.height}`);
  }
  const signature = nativePreviewRectSignature(rect);
  try {
    const handle = mainWindow.getNativeWindowHandle();
    if (!Buffer.isBuffer(handle) || handle.length === 0) {
      return getNativePreviewStatus({ attached: false, error: 'main window native handle is unavailable' });
    }
    const addonRect = nativePreviewAddonRect(rect, rectArgs);
    const status = nativePreviewAttached && signature === nativePreviewLastRectSignature
      ? addon.update(addonRect)
      : addon.attach(handle, addonRect);
    nativePreviewAttached = !!status?.attached;
    const geometryMatches = nativePreviewGeometryMatches(addonRect, status);
    nativePreviewLastRectSignature = geometryMatches ? signature : '';
    startNativeEditorPreviewPump();
    return getNativePreviewStatus({ rect, geometryMatches });
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
    console.error('[NativePreview] attach/update failed:', nativePreviewAddonLoadError);
    return getNativePreviewStatus({ attached: false, rect });
  }
}

function stabilizeNativeEditorHost() {
  if (!['darwin', 'win32'].includes(process.platform) || !mainWindow || mainWindow.isDestroyed()) return false;
  const addon = loadNativePreviewAddon();
  if (!addon || typeof addon.stabilizeHost !== 'function') return false;
  try {
    const handle = mainWindow.getNativeWindowHandle();
    if (!Buffer.isBuffer(handle) || handle.length === 0) return false;
    return addon.stabilizeHost(handle) !== false;
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
    console.warn('[NativePreview] failed to stabilize AppKit host:', nativePreviewAddonLoadError);
    return false;
  }
}

/** Windows presenters sit directly behind their host windows. Only those
 *  that were displaced (a window came between, or the host moved) are put
 *  back: re-placing an undisturbed full-screen Screen presenter every tick
 *  re-orders it under its window, which shows as flicker, and waits on each
 *  presenter's lock while its frame is being presented. */
function restackDisplacedMonitors(addon) {
  if (typeof addon?.restackIfDisplaced === 'function') addon.restackIfDisplaced();
  else addon?.monitorRestack?.();
}

function restackNativeEditorUnderlays() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const addon = nativePreviewAddon;
  if (!addon || typeof addon.restackIfDisplaced !== 'function') return;
  try {
    addon.restackIfDisplaced();
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
  }
}

function updateNativeEditorPreview(rectArgs = {}) {
  const addon = nativePreviewAddon || loadNativePreviewAddon();
  if (!addon || typeof addon.update !== 'function') return getNativePreviewStatus();
  if (!nativePreviewAttached) return attachNativeEditorPreview(rectArgs);
  const rect = normalizeNativePreviewRect(rectArgs, ++nativePreviewGeometryGeneration);
  const signature = nativePreviewRectSignature(rect);
  try {
    const handle = mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.getNativeWindowHandle()
      : null;
    if (!Buffer.isBuffer(handle) || handle.length === 0) {
      return getNativePreviewStatus({
        attached: false,
        rect,
        error: 'main window native handle is unavailable',
      });
    }
    const addonRect = nativePreviewAddonRect(rect, rectArgs);
    const status = addon.update(handle, addonRect);
    nativePreviewAttached = !!status?.attached;
    const geometryMatches = nativePreviewGeometryMatches(addonRect, status);
    nativePreviewLastRectSignature = geometryMatches ? signature : '';
    startNativeEditorPreviewPump();
    return getNativePreviewStatus({ rect, geometryMatches });
  } catch (err) {
    nativePreviewAddonLoadError = err?.message || String(err);
    return getNativePreviewStatus({ rect });
  }
}

function detachNativeEditorPreview(reason = 'detach') {
  stopNativeEditorPreviewPump(reason);
  const addon = nativePreviewAddon;
  if (addon && typeof addon.detach === 'function') {
    try { addon.detach(reason === 'app-quit'); } catch (err) {
      nativePreviewAddonLoadError = err?.message || String(err);
    }
  }
  nativePreviewAttached = false;
  nativePreviewLastPresentedFrame = 0;
  nativePreviewLastRectSignature = '';
  return getNativePreviewStatus();
}

// NDI native addon — cross-platform sender via NewTek's NDI SDK.
// Built by electron/native/CMakeLists.txt when the NDI SDK is detected
// at build time. Release installers do not bundle the SDK/runtime, so
// missing addon/runtime = graceful degradation. See docs/ndi-setup.md.
let ndiAddon = null;
let ndiAddonLoadAttempted = false;
let ndiAddonLoadPath = null;
let ndiAddonLoadError = null;
let ndiAddonLoadCandidates = [];

function getNdiAddonCandidates() {
  return getTextureShareAddonCandidates('ndi_addon.node');
}

function getNdiLoadStatus() {
  return {
    available: ndiAddon !== null,
    addonPath: ndiAddonLoadPath,
    candidates: ndiAddonLoadCandidates,
    error: ndiAddonLoadError,
  };
}

function loadNdiAddon() {
  if (ndiAddon) return ndiAddon;
  if (ndiAddonLoadAttempted) return null;
  ndiAddonLoadAttempted = true;
  ndiAddonLoadError = null;
  ndiAddonLoadCandidates = getNdiAddonCandidates();
  ndiAddonLoadPath = null;

  try {
    const addonPath = ndiAddonLoadCandidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      ndiAddonLoadError = 'NDI native bridge is not bundled in this build';
      console.log(`[NDI] ${ndiAddonLoadError}. Checked: ${ndiAddonLoadCandidates.join(', ')}`);
      return null;
    }
    ndiAddonLoadPath = addonPath;
    ndiAddon = require('./ndi-runtime.cjs').loadWithNdiRuntime(addonPath);
    if (!ndiAddon.available()) {
      ndiAddonLoadError = 'NDI runtime not available. Install NDI and restart Ghost Arcade.';
      console.warn(`[NDI] Addon loaded but ${ndiAddonLoadError}.`);
      ndiAddon = null;
      return null;
    }
    console.log(`[NDI] Addon loaded successfully: ${addonPath}`);
    return ndiAddon;
  } catch (err) {
    ndiAddonLoadError = err?.message || String(err);
    console.error('[NDI] Failed to load addon:', ndiAddonLoadError);
    return null;
  }
}
const ndiSenders = new Set();    // tracks live sender names so we can destroy on quit
const ndiReceivers = new Map();  // live receiver source name -> how many users share it

// ── NDI output pump (macOS/Windows, native composite) ────────────────────────
// Streams the native renderer's composite output over NDI. Modeled on
// nativeOutputTextureSharePump: polls the core's shared-texture
// metadata, dedupes on frame counter, and on macOS reads the IOSurface
// pixels via the presenter addon (same full-rate CPU tap the native
// recorder uses), then hands the BGRA buffer to the NDI addon's async
// sender. Windows uses a nonblocking two-slot DXGI readback ring.
let ndiOutputPumpGeneration = 0;
let ndiOutputPumpTextureKey = null;
let ndiOutputPumpTimer = null;
let ndiOutputPumpName = null;
let ndiOutputPumpFps = 0;
let ndiOutputPumpInFlight = false;
let ndiOutputPumpLastFrame = 0;
let ndiOutputPumpFailCount = 0;
let ndiOutputPumpFrameCount = 0;
let ndiOutputPumpLastLogTime = 0;
let ndiOutputPumpLastError = null;

function ndiOutputUnavailableReason() {
  if (!isMac && process.platform !== 'win32') return 'NDI composite output requires macOS or Windows';
  if (!loadNdiAddon()) return getNdiLoadStatus()?.error || 'NDI addon not available';
  const preview = nativePreviewAddon || loadNativePreviewAddon();
  const capture = isMac ? 'readIOSurfacePixels' : 'readSharedTexturePixels';
  if (!preview || typeof preview[capture] !== 'function') {
    return `Presenter addon lacks ${isMac ? 'IOSurface' : 'DXGI'} capture support`;
  }
  return null;
}

function stopNdiOutputPump() {
  ndiOutputPumpGeneration++;
  ndiOutputPumpTextureKey = null;
  try { nativePreviewAddon?.releaseReadback?.(); } catch { /* device already gone */ }
  if (ndiOutputPumpTimer) {
    clearInterval(ndiOutputPumpTimer);
    ndiOutputPumpTimer = null;
  }
  ndiOutputPumpInFlight = false;
  ndiOutputPumpLastFrame = 0;
  ndiOutputPumpFailCount = 0;
  const name = ndiOutputPumpName;
  ndiOutputPumpName = null;
  if (name && ndiAddon) {
    try { ndiAddon.destroySender({ name }); } catch { /* already gone */ }
    ndiSenders.delete(name);
  }
  if (name) console.log(`[NDI Out] pump stopped (${name})`);
}

function startNdiOutputPump({ name, fps } = {}) {
  const senderName = String(name || 'Ghost Arcade').trim() || 'Ghost Arcade';
  const rate = Math.max(1, Math.min(60, Number(fps) || OSR_PAINT_FPS || 60));
  const reason = ndiOutputUnavailableReason();
  if (reason) return { ok: false, active: false, reason };

  // Restarting with the same name is a no-op; a new name swaps senders.
  if (ndiOutputPumpTimer && ndiOutputPumpName === senderName && ndiOutputPumpFps === rate) {
    return { ok: true, active: true, name: senderName, fps: rate };
  }
  stopNdiOutputPump();

  const a = loadNdiAddon();
  try {
    a.createSender({ name: senderName });
    ndiSenders.add(senderName);
  } catch (err) {
    // "already exists" from a previous run is fine — reuse it.
    if (!/already exists/i.test(String(err?.message || err))) {
      return { ok: false, active: false, reason: String(err?.message || err) };
    }
  }
  ndiOutputPumpName = senderName;
  ndiOutputPumpFps = rate;
  ndiOutputPumpLastFrame = 0;
  ndiOutputPumpFailCount = 0;
  ndiOutputPumpFrameCount = 0;
  ndiOutputPumpLastLogTime = Date.now();
  ndiOutputPumpLastError = null;

  const preview = nativePreviewAddon || loadNativePreviewAddon();
  const generation = ndiOutputPumpGeneration;
  const tick = async () => {
    if (generation !== ndiOutputPumpGeneration || !ndiOutputPumpTimer || ndiOutputPumpInFlight) return;
    ndiOutputPumpInFlight = true;
    try {
      const texture = await getNativeOutputSharedTextureMetadata();
      if (generation !== ndiOutputPumpGeneration || !ndiOutputPumpTimer) return;
      const textureKey = isMac ? String(texture?.handle ?? 0) : String(texture?.shared_name ?? texture?.name ?? '');
      const surfaceId = Number(texture?.handle ?? 0);
      const width = Number(texture?.width ?? 0);
      const height = Number(texture?.height ?? 0);
      const frameId = Math.max(0, Math.floor(Number(texture?.frame ?? 0)));
      if (!texture?.available || (isMac ? !Number.isFinite(surfaceId) || surfaceId <= 0 : !textureKey) ||
          width <= 0 || height <= 0 || frameId <= 0) {
        ndiOutputPumpFailCount++;
        if (ndiOutputPumpFailCount === 5) {
          ndiOutputPumpLastError = 'Native output shared texture is unavailable';
          console.warn('[NDI Out] native output shared texture unavailable:', JSON.stringify(texture ?? null));
        }
        return;
      }
      if (textureKey !== ndiOutputPumpTextureKey) {
        ndiOutputPumpTextureKey = textureKey;
        ndiOutputPumpLastFrame = 0;
      }
      // Windows must drain queued readback even when the core stops advancing.
      if (isMac && frameId === ndiOutputPumpLastFrame) return;
      const frame = isMac ? preview.readIOSurfacePixels(surfaceId)
        : preview.readSharedTexturePixels(textureKey, frameId);
      if (!isMac && !frame) return; // Pending GPU copy: never block the UI.
      const capturedFrame = isMac ? frameId : Number(frame?.frame ?? 0);
      if (capturedFrame === ndiOutputPumpLastFrame) return;
      if (!frame?.data || frame.width !== width || frame.height !== height) {
        ndiOutputPumpFailCount++;
        return;
      }
      const a2 = loadNdiAddon();
      if (!a2) return;
      a2.sendImage({ name: senderName, data: frame.data, width, height, fps: rate });
      ndiOutputPumpLastFrame = capturedFrame;
      ndiOutputPumpLastError = null;
      ndiOutputPumpFailCount = 0;
      ndiOutputPumpFrameCount++;
      const now = Date.now();
      if (now - ndiOutputPumpLastLogTime > 5000) {
        const fpsActual = ndiOutputPumpFrameCount / ((now - ndiOutputPumpLastLogTime) / 1000);
        console.log(`[NDI Out] ${ndiOutputPumpName} ${width}x${height} @ ${fpsActual.toFixed(1)} fps`);
        ndiOutputPumpFrameCount = 0;
        ndiOutputPumpLastLogTime = now;
      }
    } catch (err) {
      if (generation !== ndiOutputPumpGeneration) return;
      ndiOutputPumpFailCount++;
      ndiOutputPumpLastError = String(err?.message || err);
      if (ndiOutputPumpFailCount <= 5) {
        console.error('[NDI Out] pump error:', ndiOutputPumpLastError);
      }
    } finally {
      if (generation === ndiOutputPumpGeneration) ndiOutputPumpInFlight = false;
    }
  };
  ndiOutputPumpTimer = setInterval(tick, Math.max(4, Math.floor(1000 / rate)));
  console.log(`[NDI Out] pump started: "${senderName}" @ ${rate} fps`);
  return { ok: true, active: true, name: senderName, fps: rate };
}

function ndiOutputPumpStatus() {
  const reason = ndiOutputUnavailableReason();
  return {
    available: !reason,
    active: !!ndiOutputPumpTimer,
    name: ndiOutputPumpName,
    fps: ndiOutputPumpFps || null,
    reason: reason || undefined,
    lastError: ndiOutputPumpLastError || undefined,
  };
}

// ── NDI sent by the render core ──────────────────────────────────────────────
const CORE_OUTPUT_GATES = require('./core-output-gates.cjs').coreOutputGates(process.platform, process.env);
// The core sends the program over NDI itself (native-renderer/src/ndi_out.rs):
// it reads its own output texture back into a small ring and hands the frames
// to NDI on a thread of its own, so no pixels pass through this process and
// the pump above does not run. The core opens the NDI runtime at run time,
// so this works wherever the runtime is installed, with or without the addon.
// Same sender name, so receivers keep their connections.
// macOS and Windows: on whenever the running core says it can; GA_CORE_NDI=0
// keeps the addon pump (see core-output-gates.cjs). A core that cannot open
// the runtime or the sender hands it back to the addon pump.
// GA_CORE_NDI_SCREENS=1 sends each NDI Screen's own picture (its crop, warp
// and grade) under its own name, instead of the full composition under the
// first NDI Screen's name.
const CORE_NDI_ALLOWED = CORE_OUTPUT_GATES.ndi;
const CORE_NDI_SCREENS = CORE_OUTPUT_GATES.ndiScreens;
const CORE_NDI_CHECK_MS = 2000;
const CORE_NDI_PROMOTE_MS = 1000;
const CORE_NDI_PROMOTE_TRIES = 60;
/** What the app asked for, whoever sends it: { name, fps }. */
let ndiOutputWanted = null;
/** The core sends it: { name, fps, screens }. */
let coreNdi = null;
let coreNdiState = null;
let coreNdiLastError = null;
let coreNdiWatchdog = null;
let coreNdiCheckInFlight = false;
let coreNdiPromoteTimer = null;

function coreNdiSupported() {
  if (!CORE_NDI_ALLOWED || !nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
  const methods = nativeRendererBroker.capabilities?.implemented_methods;
  return Array.isArray(methods) && methods.includes(CORE_NDI_SCREENS ? 'ndi_slices_start' : 'ndi_send_start');
}

async function askCoreNdi(wanted) {
  return CORE_NDI_SCREENS
    ? nativeRendererBroker.invoke('native_renderer_ndi_slices_start', { fps: wanted.fps }).catch(() => null)
    : nativeRendererBroker.invoke('native_renderer_ndi_send_start', { name: wanted.name, fps: wanted.fps }).catch(() => null);
}

async function startCoreNdi(wanted) {
  if (!coreNdiSupported()) return false;
  const state = await askCoreNdi(wanted);
  const accepted = CORE_NDI_SCREENS ? state?.slices_enabled === true : state?.wanted === wanted.name;
  if (!state || !accepted || state.available === false) {
    // The start is refused with the reason (no runtime, say); the state says it.
    const probe = await nativeRendererBroker.invoke('native_renderer_ndi_state', { probe: true }).catch(() => null);
    coreNdiLastError = probe?.runtime_error || state?.last_error || 'The render core could not start the NDI sender';
    console.warn(`[NDI Core] core cannot send; using the addon path: ${coreNdiLastError}`);
    return false;
  }
  coreNdi = { ...wanted, screens: CORE_NDI_SCREENS };
  coreNdiState = state;
  coreNdiLastError = null;
  startCoreNdiWatchdog();
  console.log(`[NDI Core] render core sends ${CORE_NDI_SCREENS ? 'the NDI Screens' : `"${wanted.name}"`} @ ${wanted.fps} fps`);
  return true;
}

/** Resolves once the core has closed its sender, so the addon can open one
 *  under the same name without two senders advertising it. */
function stopCoreNdi() {
  const was = coreNdi;
  coreNdi = null;
  coreNdiState = null;
  if (coreNdiWatchdog) {
    clearInterval(coreNdiWatchdog);
    coreNdiWatchdog = null;
  }
  if (!was) return Promise.resolve();
  return nativeRendererBroker.invoke(was.screens ? 'native_renderer_ndi_slices_stop' : 'native_renderer_ndi_send_stop', {}).catch(() => null);
}

// The core sends on its own; this notices a restarted core (and asks the new
// one) or a sender the core could not open or keep (and hands NDI back to
// the addon pump).
function startCoreNdiWatchdog() {
  if (coreNdiWatchdog) return;
  coreNdiWatchdog = setInterval(async () => {
    if (!coreNdi || coreNdiCheckInFlight) return;
    coreNdiCheckInFlight = true;
    try {
      const state = await nativeRendererBroker.invoke('native_renderer_ndi_state', {}).catch(() => null);
      if (!coreNdi || !state) return;
      coreNdiState = state;
      const errors = Array.isArray(state.slice_errors) ? state.slice_errors : [];
      const failed = coreNdi.screens
        ? (errors.length > 0 ? `Screen sender "${errors[0]?.name}": ${errors[0]?.error}` : null)
        : (!state.wanted && state.last_error ? state.last_error : null);
      if (failed) {
        console.warn(`[NDI Core] core sender failed (${failed}); using the addon path`);
        coreNdiLastError = failed;
        await fallBackFromCoreNdi();
        return;
      }
      const asked = coreNdi.screens ? state.slices_enabled === true : state.wanted === coreNdi.name;
      // A fresh core (restart) has no sender yet.
      if (!asked && coreNdiSupported()) await askCoreNdi(coreNdi);
    } finally {
      coreNdiCheckInFlight = false;
    }
  }, CORE_NDI_CHECK_MS);
}

async function fallBackFromCoreNdi() {
  const wanted = ndiOutputWanted;
  await stopCoreNdi();
  if (!wanted || ndiOutputWanted !== wanted || coreNdi) return;
  const result = startNdiOutputPump(wanted);
  if (!result.ok) ndiOutputPumpLastError = result.reason || 'Could not start NDI output';
}

function stopCoreNdiPromotion() {
  if (coreNdiPromoteTimer) {
    clearInterval(coreNdiPromoteTimer);
    coreNdiPromoteTimer = null;
  }
}

// NDI asked for before the core could take it (it was still starting): try
// the core once it says what it can do, then stop the addon pump if it runs.
function startCoreNdiPromotion() {
  if (coreNdiPromoteTimer || !CORE_NDI_ALLOWED) return;
  let tries = 0;
  let inFlight = false;
  coreNdiPromoteTimer = setInterval(async () => {
    if (inFlight) return;
    if (++tries > CORE_NDI_PROMOTE_TRIES || !ndiOutputWanted || coreNdi) {
      stopCoreNdiPromotion();
      return;
    }
    if (!nativeRendererBroker?.coreCapabilitiesConfirmed) return;
    stopCoreNdiPromotion();
    if (!coreNdiSupported()) return;
    inFlight = true;
    try {
      const wanted = ndiOutputWanted;
      // The addon's sender closes first: one sender per name at a time.
      const pumpWasRunning = !!ndiOutputPumpTimer;
      stopNdiOutputPump();
      if (await startCoreNdi(wanted)) {
        ndiOutputPumpLastError = null;
        if (ndiOutputWanted !== wanted) {
          // Stopped or changed while the core was being asked.
          await stopCoreNdi();
          if (ndiOutputWanted) void startNdiOutput(ndiOutputWanted);
        }
      } else if (pumpWasRunning && ndiOutputWanted === wanted) {
        startNdiOutputPump(wanted);
      }
    } finally {
      inFlight = false;
    }
  }, CORE_NDI_PROMOTE_MS);
}

/** Start NDI out: from the core when it can, otherwise the addon pump. */
async function startNdiOutput({ name, fps } = {}) {
  const senderName = String(name || 'Ghost Arcade').trim() || 'Ghost Arcade';
  const rate = Math.max(1, Math.min(60, Number(fps) || OSR_PAINT_FPS || 60));
  const wanted = { name: senderName, fps: rate };
  ndiOutputWanted = wanted;
  stopCoreNdiPromotion();
  if (coreNdi && coreNdi.name === senderName && coreNdi.fps === rate) {
    return { ok: true, active: true, name: senderName, fps: rate, publisher: 'core', screens: coreNdi.screens };
  }
  if (coreNdiSupported()) {
    // The addon's sender closes first: one sender per name at a time.
    stopNdiOutputPump();
    if (await startCoreNdi(wanted)) {
      if (ndiOutputWanted !== wanted) return { ok: true, active: false, name: senderName, fps: rate };
      return { ok: true, active: true, name: senderName, fps: rate, publisher: 'core', screens: CORE_NDI_SCREENS };
    }
  }
  if (coreNdi) await stopCoreNdi();
  const result = startNdiOutputPump(wanted);
  // The core may just not be ready yet; it takes over once it is. Until then
  // a missing addon is not reported as a failure.
  const coreLater = CORE_NDI_ALLOWED && !nativeRendererBroker?.coreCapabilitiesConfirmed;
  if (coreLater) startCoreNdiPromotion();
  if (!result.ok && coreLater) return { ok: true, active: false, pending: true, name: senderName, fps: rate };
  return { ...result, publisher: result.ok ? 'addon' : null };
}

function stopNdiOutput() {
  ndiOutputWanted = null;
  stopCoreNdiPromotion();
  stopCoreNdi();
  stopNdiOutputPump();
}

async function ndiOutputStatus() {
  if (coreNdi) {
    const state = coreNdiState || {};
    const program = coreNdi.screens ? null : state;
    return {
      available: true,
      active: true,
      publisher: 'core',
      screens: coreNdi.screens,
      name: coreNdi.name,
      fps: coreNdi.fps,
      framesSent: program ? Number(program.frames_sent ?? 0) : undefined,
      framesSkipped: program ? Number(program.frames_skipped ?? 0) : undefined,
      sendFps: program ? Number(program.fps ?? 0) : undefined,
      connections: program ? Number(program.connections ?? 0) : undefined,
      senders: coreNdi.screens ? (Array.isArray(state.slices) ? state.slices.map(s => s.name) : []) : undefined,
    };
  }
  const pump = ndiOutputPumpStatus();
  if (pump.available || !coreNdiSupported()) {
    return { ...pump, publisher: pump.active ? 'addon' : null, lastError: pump.lastError || coreNdiLastError || undefined };
  }
  // No addon here, but the core opens the runtime itself.
  const probe = await nativeRendererBroker.invoke('native_renderer_ndi_state', { probe: true }).catch(() => null);
  if (probe?.available === true) {
    return { available: true, active: false, name: null, fps: null, publisher: null, lastError: coreNdiLastError || undefined };
  }
  return { ...pump, reason: probe?.runtime_error || pump.reason, lastError: pump.lastError || coreNdiLastError || undefined };
}

// Ableton Link — main-process singleton (Link spawns its own network
// threads; one session per app). Lazily created on first link_enable.
// GPLv2 vendor — commercial distribution needs Ableton's no-cost Link
// license; see docs/time-sync-review-2026-06.md.
let linkAddon = null;
let linkAddonLoadAttempted = false;
let linkAddonLoadError = null;
let linkSession = null;
// Feed the native clock from main; editor long tasks cannot suspend phase following.
const nativeLinkClockTimer = setInterval(() => {
  if (!linkSession) return;
  try {
    const state = linkSession.getState();
    nativeRendererBroker.notify('submit_commands', { commands: [{ type: 'set_link_clock',
      enabled: !!state.enabled && state.peers > 0, beat: state.beat, tempo: state.tempo }] });
  } catch { /* The core expires a stale clock after 500 ms. */ }
}, 100);
nativeLinkClockTimer.unref();

function loadLinkAddon() {
  if (linkAddon) return linkAddon;
  if (linkAddonLoadAttempted) return null;
  linkAddonLoadAttempted = true;
  try {
    const candidates = getTextureShareAddonCandidates('link_addon.node');
    const addonPath = candidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      linkAddonLoadError = 'link_addon.node not built';
      console.log(`[Link] ${linkAddonLoadError}. Checked: ${candidates.join(', ')}`);
      return null;
    }
    linkAddon = require(addonPath);
    console.log(`[Link] Addon loaded: ${addonPath}`);
    return linkAddon;
  } catch (err) {
    linkAddonLoadError = err?.message || String(err);
    console.error('[Link] Failed to load addon:', linkAddonLoadError);
    return null;
  }
}

// Native MIDI (optional; Web MIDI in the renderer is the default). The
// renderer opts in with a setting or GA_NATIVE_MIDI=1; see native-midi.cjs.
let midiAddonLoadAttempted = false;
let midiAddon = null;
let midiAddonLoadError = null;
function loadMidiAddon() {
  if (midiAddon || midiAddonLoadAttempted) return midiAddon;
  midiAddonLoadAttempted = true;
  try {
    const candidates = getTextureShareAddonCandidates('midi_addon.node');
    const addonPath = candidates.find(candidate => fs.existsSync(candidate));
    if (!addonPath) {
      midiAddonLoadError = 'midi_addon.node not built';
      return null;
    }
    midiAddon = require(addonPath);
    return midiAddon;
  } catch (err) {
    midiAddonLoadError = err?.message || String(err);
    console.error('[MIDI] Failed to load native addon:', midiAddonLoadError);
    return null;
  }
}
const nativeMidiHost = createNativeMidiHost({ loadAddon: loadMidiAddon, loadError: () => midiAddonLoadError });

function shutdownLink() {
  if (linkSession) {
    try { linkSession.enable(false); } catch {}
    linkSession = null;
    console.log('[Link] Session disabled');
  }
}

/**
 * Create a texture-sharing sender (platform-dispatched).
 *
 * Windows: new addon.SpoutOutput() → DXGI shared handle via SpoutDX. The
 * paired OSR BrowserWindow with useSharedTexture=true gives us DXGI handles
 * from Chromium's compositor, forwarded via sendTexture().
 *
 * macOS: new addon.SyphonOutput() → IOSurface-backed texture via Syphon.
 * Zero-copy is live on darwin too: the OSR paint handler hands the 4-byte
 * io_surface_id_t off to SyphonOutput.sendTexture, which CGLTexImageIOSurface2D-
 * wraps it into a GL_TEXTURE_RECTANGLE_ARB and publishFrameTexture()s it — no
 * pixel data ever crosses the CPU boundary. The legacy CPU path (renderer
 * getImageData → spout_send_image IPC → addon sendImage → glTexSubImage2D →
 * publishFrameTexture) is now compatibility fallback only, triggered if OSR
 * fails to start or the watchdog drops it after 3s of no frames.
 */
function createSpoutSender(name, width, height, { startOsr = true } = {}) {
  const addon = loadSpoutAddon();
  if (!addon) {
    console.error(`[${textureShareLabel}] Cannot create sender — addon not loaded`);
    return false;
  }

  if (spoutOutput) {
    try { spoutOutput.release(); } catch {}
    spoutOutput = null;
  }

  try {
    const OutputClass = getOutputClass(addon);
    if (!OutputClass) {
      console.error(`[${textureShareLabel}] addon missing ${isMac ? 'SyphonOutput' : 'SpoutOutput'} class`);
      return false;
    }
    spoutOutput = new OutputClass();

    // Windows Spout constructor synchronously initializes D3D11. Fail-fast if
    // it didn't (driver missing / adapter problem). macOS Syphon creates its
    // GL context lazily inside setSenderName; the check is meaningless before
    // then, so skip.
    if (!isMac) {
      const initialized = spoutOutput.isInitialized();
      console.log(`[Spout] SpoutOutput created, initialized=${initialized}`);
      if (!initialized) {
        console.error('[Spout] SpoutOutput D3D11 device failed to initialize! Spout OUT will not work.');
      }
    }
    spoutOutput.setSenderName(name);
    spoutSendActive = true;
    spoutSendName = name;
    spoutSendW = width;
    spoutSendH = height;
    spoutLastLogTime = Date.now();
    spoutFrameCount = 0;
    osrFailureReason = null;
    osrPaintDiagCount = 0;
    osrSendTextureFailCount = 0;
    spoutCpuFallbackWarned = false;
    console.log(`[${textureShareLabel}] Sender "${name}" created`);

    if (startOsr) {
      // Zero-copy OSR path — works on both Windows (DXGI shared handle) and
      // macOS (IOSurface). The OSR BrowserWindow code below is platform-agnostic;
      // the addons diverge in what they do with the handle: SpoutOutput opens a
      // shared D3D11 resource, SyphonOutput looks up an IOSurface. If OSR fails
      // to start (e.g. Chromium didn't grant a shared texture), the watchdog
      // falls back to the CPU send pump transparently.
      try {
        createSpoutOsrWindow(width, height);
      } catch (err) {
        console.error(`[${textureShareLabel}] OSR window creation failed, using CPU path:`, err.message);
      }
    }

    return true;
  } catch (err) {
    console.error(`[${textureShareLabel}] Failed to create sender:`, err.message);
    return false;
  }
}

// ============================================================
// Syphon / Spout published by the render core
// ============================================================
// The core publishes the program straight from its own output texture
// (native-renderer/src/texture_share.rs): no per-frame RPC poll, no addon
// call on this thread, no OSR window. The sender keeps the same name,
// settings and status fields either way.
// macOS and Windows: on whenever the running core says it can;
// GA_CORE_SYPHON=0 (macOS) / GA_CORE_SPOUT=0 (Windows) keeps the addon pump
// below (see core-output-gates.cjs).
const CORE_TEXTURE_SHARE_ALLOWED = CORE_OUTPUT_GATES.textureShare;
const CORE_TEXTURE_SHARE_CHECK_MS = 2000;
let coreTextureShareActive = false;
let coreTextureShareName = null;
let coreTextureShareState = null;
let coreTextureShareWatchdog = null;
let coreTextureShareCheckInFlight = false;

function coreTextureShareSupported() {
  if (!CORE_TEXTURE_SHARE_ALLOWED || !nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
  const methods = nativeRendererBroker.capabilities?.implemented_methods;
  return Array.isArray(methods) && methods.includes('texture_share_start');
}

function coreTextureShareRequest(name) {
  // Clients list a sender as "<app> - <name>"; the core is a helper
  // executable, so it is told the app's own name.
  // Spout keeps the host executable's path with the sender.
  const request = { app_name: app.getName(), host_path: process.execPath };
  return name ? { name, ...request } : request;
}

async function startCoreTextureShare(name) {
  if (!coreTextureShareSupported()) return false;
  const state = await nativeRendererBroker.invoke('native_renderer_texture_share_start', coreTextureShareRequest(name))
    .catch(() => null);
  if (!state || state.available === false) {
    console.warn(`[${textureShareLabel} Core] core could not publish; using the addon path${state?.last_error ? `: ${state.last_error}` : ''}`);
    return false;
  }
  coreTextureShareActive = true;
  coreTextureShareName = name;
  coreTextureShareState = state;
  notifyMainWindowOsrStatus(true, isMac ? 'native-iosurface' : 'native-dxgi');
  startCoreTextureShareWatchdog();
  console.log(`[${textureShareLabel} Core] render core publishes "${name}"`);
  return true;
}

// The core keeps publishing on its own; this only notices a core that was
// restarted (and asks the new one) or one that could not open its sender
// (and hands the sender back to the addon path).
function startCoreTextureShareWatchdog() {
  if (coreTextureShareWatchdog) return;
  coreTextureShareWatchdog = setInterval(async () => {
    if (!coreTextureShareActive || coreTextureShareCheckInFlight) return;
    coreTextureShareCheckInFlight = true;
    try {
      const state = await nativeRendererBroker.invoke('native_renderer_texture_share_state', {}).catch(() => null);
      if (!coreTextureShareActive) return;
      coreTextureShareState = state || coreTextureShareState;
      if (state?.active || state?.wanted === coreTextureShareName) return;
      if (state && state.last_error) {
        console.warn(`[${textureShareLabel} Core] core sender failed (${state.last_error}); using the addon path`);
        fallBackFromCoreTextureShare();
        return;
      }
      // A fresh core (restart) has no sender yet.
      if (coreTextureShareSupported()) {
        await nativeRendererBroker.invoke('native_renderer_texture_share_start', coreTextureShareRequest(coreTextureShareName)).catch(() => null);
      }
    } finally {
      coreTextureShareCheckInFlight = false;
    }
  }, CORE_TEXTURE_SHARE_CHECK_MS);
}

function stopCoreTextureShare(reason = 'stopped') {
  const wasActive = coreTextureShareActive;
  coreTextureShareActive = false;
  coreTextureShareState = null;
  if (coreTextureShareWatchdog) {
    clearInterval(coreTextureShareWatchdog);
    coreTextureShareWatchdog = null;
  }
  if (!wasActive) return;
  void nativeRendererBroker.invoke('native_renderer_texture_share_stop', {}).catch(() => null);
  notifyMainWindowOsrStatus(false, reason);
}

function fallBackFromCoreTextureShare() {
  const name = coreTextureShareName || spoutSendName || 'ghostArcade';
  stopCoreTextureShare('core-sender-failed');
  if (!spoutSendActive) return;
  spoutSendActive = false;
  const ok = createSpoutSender(name, spoutSendW, spoutSendH, { startOsr: false });
  if (ok) startNativeOutputTextureSharePromotion('core-sender-failed');
}

// ============================================================
// Screen (slice) senders published by the render core
// ============================================================
// Each sender Screen gets its own Syphon server / Spout sender in the core,
// fed from the Screen's own core target after its crop, warp, colour and
// edge blend. The editor's native sync sends those Screens to the core with
// their sender names (nativeRendererSync pushSliceOutputs). The hidden
// slice-atlas window, which rendered the whole project a second time in the
// browser just to feed these senders, is then not created. Same sender
// names, so receivers keep their connections.
// Follows the whole-output rule above; GA_CORE_SLICE_SENDERS=0 keeps the
// atlas window path, and a core that cannot publish (old core, Linux) falls
// back to it.
const CORE_SLICE_SENDERS_ALLOWED = CORE_OUTPUT_GATES.sliceSenders;
let coreSliceSendersActive = false;
let coreSliceSendersState = null;
let coreSliceSendersWatchdog = null;
let coreSliceSendersCheckInFlight = false;
// The editor asked for core senders before the core could take them (it was
// still starting): try again for a while, then keep the atlas window.
let coreSliceSendersPromoteTimer = null;
const CORE_SLICE_SENDERS_PROMOTE_MS = 1000;
const CORE_SLICE_SENDERS_PROMOTE_TRIES = 60;
// Waiting for a core that is still starting, with no atlas window meanwhile:
// booting that window (a second WebGL renderer of the whole project) for the
// few seconds before the core can take the senders cost more than it gave.
let coreSliceSendersAwaited = false;

function coreSliceSendersSupported() {
  if (!CORE_SLICE_SENDERS_ALLOWED || !nativeRendererBroker?.coreCapabilitiesConfirmed) return false;
  const methods = nativeRendererBroker.capabilities?.implemented_methods;
  return Array.isArray(methods) && methods.includes('texture_share_slices_start');
}

async function startCoreSliceSenders() {
  if (!coreSliceSendersSupported()) return false;
  const state = await nativeRendererBroker.invoke('native_renderer_texture_share_slices_start', coreTextureShareRequest(null))
    .catch(() => null);
  if (!state || state.slices_enabled !== true) {
    console.warn(`[${textureShareLabel} Core] core could not publish Screen senders; using the slice-atlas window${state?.last_error ? `: ${state.last_error}` : ''}`);
    return false;
  }
  if (!coreSliceSendersActive) console.log(`[${textureShareLabel} Core] render core publishes the Screen senders`);
  coreSliceSendersActive = true;
  coreSliceSendersState = state;
  startCoreSliceSendersWatchdog();
  return true;
}

// The core publishes on its own; this notices a restarted core (and asks
// the new one) or a Screen sender the core could not open (and moves the
// Screen senders back to the slice-atlas window).
function startCoreSliceSendersWatchdog() {
  if (coreSliceSendersWatchdog) return;
  coreSliceSendersWatchdog = setInterval(async () => {
    if (!coreSliceSendersActive || coreSliceSendersCheckInFlight) return;
    coreSliceSendersCheckInFlight = true;
    try {
      const state = await nativeRendererBroker.invoke('native_renderer_texture_share_state', {}).catch(() => null);
      if (!coreSliceSendersActive || !state) return;
      coreSliceSendersState = state;
      const errors = Array.isArray(state.slice_errors) ? state.slice_errors : [];
      if (errors.length > 0) {
        const first = errors[0];
        console.warn(`[${textureShareLabel} Core] Screen sender "${first?.name}" failed (${first?.error}); using the slice-atlas window`);
        await fallBackFromCoreSliceSenders();
        return;
      }
      if (state.slices_enabled === false && coreSliceSendersSupported()) {
        await nativeRendererBroker.invoke('native_renderer_texture_share_slices_start', coreTextureShareRequest(null)).catch(() => null);
      }
    } finally {
      coreSliceSendersCheckInFlight = false;
    }
  }, CORE_TEXTURE_SHARE_CHECK_MS);
}

function stopCoreSliceSenders() {
  const wasActive = coreSliceSendersActive;
  coreSliceSendersActive = false;
  coreSliceSendersState = null;
  if (coreSliceSendersWatchdog) {
    clearInterval(coreSliceSendersWatchdog);
    coreSliceSendersWatchdog = null;
  }
  if (wasActive) {
    return nativeRendererBroker.invoke('native_renderer_texture_share_slices_stop', {}).catch(() => null);
  }
  return Promise.resolve(null);
}

async function fallBackFromCoreSliceSenders() {
  // The atlas senders use the same names: let the core let go of them first.
  await stopCoreSliceSenders();
  const ok = startAtlasOutput();
  notifyMainWindowAtlasStatus(ok, ok ? 'core-sender-failed' : 'unavailable', ok ? 'atlas' : null);
}

function stopCoreSliceSendersPromotion() {
  if (coreSliceSendersPromoteTimer) {
    clearInterval(coreSliceSendersPromoteTimer);
    coreSliceSendersPromoteTimer = null;
  }
}

function startCoreSliceSendersPromotion() {
  if (coreSliceSendersPromoteTimer || !CORE_SLICE_SENDERS_ALLOWED) return;
  let tries = 0;
  let inFlight = false;
  const wanted = () => atlasState.active || coreSliceSendersAwaited;
  // The core cannot take the senders after all. With the atlas window
  // already running nothing changes; while waiting without it, start it now.
  const giveUp = () => {
    stopCoreSliceSendersPromotion();
    if (!coreSliceSendersAwaited) return;
    coreSliceSendersAwaited = false;
    const ok = startAtlasOutput();
    console.warn(`[${textureShareLabel} Core] the render core did not take the Screen senders; using the slice-atlas window`);
    notifyMainWindowAtlasStatus(ok, ok ? 'core-unavailable' : 'unavailable', ok ? 'atlas' : null);
  };
  coreSliceSendersPromoteTimer = setInterval(async () => {
    if (inFlight) return;
    if (!wanted()) {
      stopCoreSliceSendersPromotion();
      return;
    }
    if (++tries > CORE_SLICE_SENDERS_PROMOTE_TRIES) {
      giveUp();
      return;
    }
    // Only once the core says what it can do: an old core keeps the atlas.
    if (!nativeRendererBroker?.coreCapabilitiesConfirmed) return;
    if (!coreSliceSendersSupported()) {
      giveUp();
      return;
    }
    inFlight = true;
    try {
      // One real try: a core that is up and still refuses (no Syphon
      // framework, say) keeps refusing, so the atlas window stays.
      stopCoreSliceSendersPromotion();
      if (await startCoreSliceSenders()) {
        if (!wanted()) {
          // The senders were stopped while the core was being asked.
          stopCoreSliceSenders();
          return;
        }
        if (coreSliceSendersAwaited) {
          coreSliceSendersAwaited = false;
          notifyMainWindowAtlasStatus(true, 'core-ready', 'core');
        } else {
          stopAtlasOutput('moved-to-core', { notify: false });
          notifyMainWindowAtlasStatus(true, 'moved-to-core', 'core');
        }
      } else {
        giveUp();
      }
    } finally {
      inFlight = false;
    }
  }, CORE_SLICE_SENDERS_PROMOTE_MS);
}

/** Start the Screen senders: from the core when the editor renders with it
 *  and the core can publish them, otherwise the slice-atlas window. */
async function startSliceSenders({ core = false } = {}) {
  stopCoreSliceSendersPromotion();
  coreSliceSendersAwaited = false;
  if (core && await startCoreSliceSenders()) {
    if (atlasState.active) stopAtlasOutput('moved-to-core', { notify: false });
    return { ok: true, publisher: 'core' };
  }
  // The core is still starting and should take the senders once it says
  // what it can do: wait for it instead of booting the atlas window first.
  if (core && CORE_SLICE_SENDERS_ALLOWED && !atlasState.active && !nativeRendererBroker?.coreCapabilitiesConfirmed) {
    coreSliceSendersAwaited = true;
    startCoreSliceSendersPromotion();
    return { ok: true, publisher: 'core', pending: true };
  }
  if (coreSliceSendersActive) stopCoreSliceSenders();
  const ok = startAtlasOutput();
  if (ok && core) startCoreSliceSendersPromotion();
  return ok ? { ok: true, publisher: 'atlas' } : false;
}

function stopSliceSenders(reason = 'stopped') {
  stopCoreSliceSendersPromotion();
  coreSliceSendersAwaited = false;
  stopCoreSliceSenders();
  stopAtlasOutput(reason);
}

function stopSpoutSender() {
  stopCoreTextureShare();
  spoutSendActive = false;
  cancelNativeOutputSendRetry();
  stopNativeOutputTextureSharePromotion();
  stopNativeOutputTextureSharePump();

  // Tear down OSR window first
  destroySpoutOsrWindow();

  if (spoutOutput) {
    try {
      spoutOutput.release();
    } catch {}
    spoutOutput = null;
  }

  console.log(`[${textureShareLabel}] Sender stopped`);
}

// ============================================================
// OSR Window — Zero-Copy Spout via useSharedTexture
// ============================================================

function normalizeOsrHandleBuffer(handle) {
  if (!handle) return null;
  if (Buffer.isBuffer(handle)) return handle;
  if (ArrayBuffer.isView(handle)) {
    return Buffer.from(handle.buffer, handle.byteOffset, handle.byteLength);
  }
  if (handle instanceof ArrayBuffer) {
    return Buffer.from(handle);
  }
  return null;
}

function getBufferByteLength(buffer) {
  return buffer?.byteLength ?? buffer?.length ?? 0;
}

function getOsrSharedTextureHandle(textureInfo) {
  const currentHandle = isMac
    ? textureInfo?.handle?.ioSurface
    : textureInfo?.handle?.ntHandle;
  const currentBuffer = normalizeOsrHandleBuffer(currentHandle);
  if (currentBuffer) {
    return {
      handle: currentBuffer,
      source: isMac ? 'handle.ioSurface' : 'handle.ntHandle',
    };
  }

  const legacyBuffer = normalizeOsrHandleBuffer(textureInfo?.sharedTextureHandle);
  if (legacyBuffer) {
    return {
      handle: legacyBuffer,
      source: 'sharedTextureHandle',
    };
  }

  return {
    handle: null,
    source: 'none',
  };
}

/**
 * Create a hidden offscreen BrowserWindow with GPU shared texture output.
 *
 * The paint event delivers DXGI shared texture handles from Chromium's
 * compositor. We pass these directly to SpoutDX::SendTexture — pure
 * GPU VRAM, no CPU involvement, <1ms per frame.
 */
function createSpoutOsrWindow(width, height) {
  if (spoutOsrWindow || osrCreating) {
    console.log(`[${textureShareLabel} OSR] Window already exists or creating`);
    return;
  }

  osrCreating = true;
  osrFailureReason = null;
  console.log(`[${textureShareLabel} OSR] Creating ${width}x${height} window`);

  try {
    spoutOsrWindow = new BrowserWindow({
      width: width,
      height: height,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: {
          useSharedTexture: true,
        },
        webgl: true,
      },
    });

    // Keep the hidden offscreen renderer on the same cadence as our explicit
    // invalidate pump. Without this, Electron can create the Syphon server but
    // never composite shared textures, which consumers display as black.
    spoutOsrWindow.webContents.setFrameRate(OSR_PAINT_FPS);

    // Paint event handler — the core zero-copy path.
    //
    // Handle format by platform:
    //   Windows: textureInfo.handle.ntHandle is an 8-byte HANDLE (DXGI shared
    //            handle). Older Electron builds exposed sharedTextureHandle.
    //   macOS:   textureInfo.handle.ioSurface is an 8-byte IOSurfaceRef pointer
    //            in current Electron. Older builds exposed a 4-byte
    //            sharedTextureHandle IOSurfaceID. The native addon accepts both.
    // The Windows addon ignores the extra width/height args, so we can call
    // with the same arg list on both platforms.
    const minHandleLen = isMac ? 4 : 8;
    spoutOsrWindow.webContents.on('paint', (event) => {
      if (!osrActive || !spoutOutput || !event.texture) {
        if (event.texture) event.texture.release();
        return;
      }

      try {
        const info = event.texture.textureInfo || {};
        const handleInfo = getOsrSharedTextureHandle(info);
        const handle = handleInfo.handle;
        const handleLen = getBufferByteLength(handle);
        const tw = info.codedSize?.width || width;
        const th = info.codedSize?.height || height;

        if (osrPaintDiagCount < 3) {
          console.log(`[${textureShareLabel} OSR] paint #${osrPaintDiagCount + 1}: handle=${handleInfo.source} bytes=${handleLen} coded=${tw}x${th}`);
          osrPaintDiagCount++;
        }

        if (!handle || handleLen < minHandleLen) {
          if (osrSendTextureFailCount < 5) {
            console.warn(`[${textureShareLabel} OSR] paint event missing shared texture handle (${handleLen} bytes, source=${handleInfo.source})`);
            osrSendTextureFailCount++;
          }
          return;
        }

        const ok = spoutOutput.sendTexture(handle, tw, th);
        if (!ok) {
          if (osrSendTextureFailCount < 5) {
            console.warn(`[${textureShareLabel} OSR] sendTexture returned false for ${tw}x${th}`);
            osrSendTextureFailCount++;
          }
          return;
        }

        osrFrameCount++;

        const now = Date.now();
        if (now - osrLastLogTime > 5000) {
          const elapsed = (now - osrLastLogTime) / 1000;
          const fps = osrFrameCount / elapsed;
          console.log(`[${textureShareLabel} OSR] sendTexture ${tw}x${th} @ ${fps.toFixed(1)} fps`);
          osrFrameCount = 0;
          osrLastLogTime = now;
        }
      } catch (err) {
        console.error(`[${textureShareLabel} OSR] paint handler error:`, err.message);
      } finally {
        // CRITICAL: Always release to avoid shared texture pool exhaustion
        event.texture.release();
      }
    });

    // Verify which GPU Chromium is using after the page loads
    spoutOsrWindow.webContents.on('did-finish-load', async () => {
      console.log(`[${textureShareLabel} OSR] Page loaded`);
      try {
        spoutOsrWindow?.webContents?.startPainting?.();
        spoutOsrWindow?.webContents?.invalidate?.();
      } catch (err) {
        console.warn(`[${textureShareLabel} OSR] initial paint kick failed:`, err?.message || err);
      }
      try {
        const gpuRenderer = await spoutOsrWindow.webContents.executeJavaScript(`
          (() => {
            const c = document.createElement('canvas');
            const gl = c.getContext('webgl2') || c.getContext('webgl');
            if (!gl) return 'unknown';
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'no ext';
          })()
        `);
        console.log(`[${textureShareLabel} OSR] Chromium GPU renderer:`, gpuRenderer);

        // The discrete-GPU check is Windows-specific: on Windows the DXGI
        // shared handle only cross-opens cleanly on the same adapter SpoutDX
        // uses, so Chromium landing on Intel iGPU while SpoutDX is on NVIDIA
        // breaks zero-copy. macOS has no equivalent failure mode — IOSurface
        // is cross-GPU by design, and Mac systems with dual GPUs arbitrate
        // via the OS automatic-graphics-switching policy.
        if (!isMac) {
          const isDiscreteGpu = gpuRenderer.includes('NVIDIA') || gpuRenderer.includes('AMD') || gpuRenderer.includes('Radeon');
          if (!isDiscreteGpu) {
            console.warn('[Spout OSR] WARNING: Chromium is NOT on discrete GPU! SharedTexture handles may fail.');
            console.warn('[Spout OSR] Expected NVIDIA/AMD, got:', gpuRenderer);
          }
        }
      } catch (err) {
        console.error(`[${textureShareLabel} OSR] GPU check failed:`, err.message);
      }
    });

    // A restart can open the next window before this one has finished
    // closing; the shared state and pumps then belong to the new one.
    const osrWindow = spoutOsrWindow;

    // Handle crashes — fall back to CPU path
    spoutOsrWindow.webContents.on('render-process-gone', (event, details) => {
      console.error(`[${textureShareLabel} OSR] Renderer process gone:`, details.reason);
      if (spoutOsrWindow && spoutOsrWindow !== osrWindow) return;
      osrActive = false;
      osrFailureReason = 'renderer-gone';
      stopOsrPaintPump();
      stopOsrWatchdog();
      notifyMainWindowOsrStatus(false, 'renderer-gone');
    });

    spoutOsrWindow.on('closed', () => {
      console.log(`[${textureShareLabel} OSR] Window closed`);
      if (spoutOsrWindow && spoutOsrWindow !== osrWindow) return;
      spoutOsrWindow = null;
      osrActive = false;
      stopOsrPaintPump();
      stopOsrWatchdog();
    });

    // Load the same Vite app URL with ?mode=spout-output
    // Load the same Vite app URL with ?mode=spout-output. `webgpu-disable=1`
    // is the belt-and-suspenders guard against the S4 WebGPU pilot ever
    // running in this OSR renderer. The primary defense is the
    // `!isOutputMode && !isOsrMode` gate on the pilot lifecycle/handoff
    // in Canvas.svelte; this URL override hard-stops the capability
    // probe so even a future bypass can't activate the pilot in the
    // OSR window.
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
    const isDev = useRendererDevServer();
    if (isDev) {
      spoutOsrWindow.loadURL(`${devUrl}?mode=spout-output&webgpu-disable=1`);
    } else {
      const filePath = rendererIndexHtml();
      spoutOsrWindow.loadFile(filePath, { query: { mode: 'spout-output', 'webgpu-disable': '1' } });
    }

    console.log(`[${textureShareLabel} OSR] Window created`);
  } catch (err) {
    console.error(`[${textureShareLabel} OSR] Failed to create window:`, err.message);
    spoutOsrWindow = null;
    osrFailureReason = 'create-failed';
    notifyMainWindowOsrStatus(false, 'create-failed');
  } finally {
    osrCreating = false;
  }
}

function destroySpoutOsrWindow() {
  osrActive = false;
  stopOsrPaintPump();
  stopOsrWatchdog();

  if (spoutOsrWindow) {
    try {
      spoutOsrWindow.close();
    } catch {}
    spoutOsrWindow = null;
    console.log(`[${textureShareLabel} OSR] Window destroyed`);
  }

  // Notify main window so it can clear OSR state and apply the current
  // fallback policy.
  notifyMainWindowOsrStatus(false, 'stopped');
}

function notifyMainWindowOsrStatus(active, reason) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow?.webContents.send('spout-osr-status', {
        active,
        reason,
        cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      });
    } catch {}
  }
}

function startOsrPaintPump() {
  stopOsrPaintPump();

  if (!spoutOsrWindow || spoutOsrWindow.isDestroyed()) return;

  const intervalMs = Math.max(4, Math.round(1000 / OSR_PAINT_FPS));
  const tick = () => {
    const win = spoutOsrWindow;
    if (!win || win.isDestroyed()) {
      stopOsrPaintPump();
      return;
    }

    try {
      const wc = win.webContents;
      if (!wc || wc.isDestroyed()) {
        stopOsrPaintPump();
        return;
      }

      if (typeof wc.startPainting === 'function' && (typeof wc.isPainting !== 'function' || !wc.isPainting())) {
        wc.startPainting();
      }
      if (typeof wc.invalidate === 'function') {
        wc.invalidate();
      }
    } catch (err) {
      console.warn(`[${textureShareLabel} OSR] paint pump failed:`, err?.message || err);
      stopOsrPaintPump();
    }
  };

  tick();
  osrPaintPump = setInterval(tick, intervalMs);
  console.log(`[${textureShareLabel} OSR] Paint pump started @ ${OSR_PAINT_FPS} fps`);
}

function stopOsrPaintPump() {
  if (osrPaintPump) {
    clearInterval(osrPaintPump);
    osrPaintPump = null;
  }

  const win = spoutOsrWindow;
  if (!win || win.isDestroyed()) return;

  try {
    const wc = win.webContents;
    if (wc && !wc.isDestroyed() && typeof wc.stopPainting === 'function') {
      wc.stopPainting();
    }
  } catch {}
}

function nativeOutputTextureHandleBuffer(texture) {
  if (!texture || typeof texture !== 'object') return null;
  if (
    isWin &&
    String(texture.platform ?? '').toLowerCase() === 'dxgi' &&
    String(texture.handle_scope ?? texture.handleScope ?? '').toLowerCase() === 'process-local'
  ) {
    return null;
  }
  const encoding = String(texture.handle_encoding ?? texture.handleEncoding ?? '').toLowerCase();
  const handle = texture.handle;
  if (Buffer.isBuffer(handle)) return handle.length >= 8 ? handle : null;
  if (handle instanceof Uint8Array) return handle.byteLength >= 8 ? Buffer.from(handle) : null;
  if (handle instanceof ArrayBuffer) return handle.byteLength >= 8 ? Buffer.from(handle) : null;
  if (encoding === 'base64' && typeof handle === 'string') {
    const buffer = Buffer.from(handle, 'base64');
    return buffer.length >= 8 ? buffer : null;
  }
  if ((encoding === 'integer' || encoding === 'opaque' || !encoding) && handle !== undefined && handle !== null) {
    try {
      const value = typeof handle === 'bigint'
        ? handle
        : typeof handle === 'number'
          ? BigInt(Math.trunc(handle))
          : BigInt(String(handle).trim());
      if (value <= 0n) return null;
      const buffer = Buffer.alloc(8);
      buffer.writeBigUInt64LE(value);
      return buffer;
    } catch {
      return null;
    }
  }
  return null;
}

function nativeOutputTextureName(texture) {
  if (!texture || typeof texture !== 'object') return '';
  return String(texture.name ?? texture.shared_name ?? texture.sharedName ?? '').trim();
}

function hasNativeOutputTextureSharePublisher(output = spoutOutput) {
  if (!output) return false;
  if (isMac) return typeof output.publishIOSurface === 'function';
  if (isWin) {
    return typeof output.sendTextureByName === 'function' || typeof output.sendTexture === 'function';
  }
  return false;
}

function nativeOutputTextureShareMethodLabel(texture = null, output = spoutOutput) {
  if (isMac) return 'publishIOSurface';
  if (isWin) {
    if (nativeOutputTextureName(texture) && typeof output?.sendTextureByName === 'function') {
      return 'sendTextureByName';
    }
    if (nativeOutputTextureHandleBuffer(texture) && typeof output?.sendTexture === 'function') {
      return 'sendTexture';
    }
    return 'sendTextureByName/sendTexture';
  }
  return 'nativeTextureShare';
}

function isNativeOutputTextureHandleReady(texture) {
  if (!texture || typeof texture !== 'object') return false;
  const surfaceId = Number(texture.handle);
  const width = Number(texture.width ?? 0);
  const height = Number(texture.height ?? 0);
  if (!(texture.available && Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) {
    return false;
  }
  if (isMac) {
    return !!(
      texture.platform === 'iosurface' &&
      Number.isFinite(surfaceId) &&
      surfaceId > 0
    );
  }
  return texture.platform === 'dxgi' && !!(nativeOutputTextureName(texture) || nativeOutputTextureHandleBuffer(texture));
}

function isPublishableNativeOutputTexture(texture) {
  return isNativeOutputTextureHandleReady(texture) && Number(texture.frame ?? 0) > 0;
}

function canPublishNativeOutputTextureWithOutput(texture, output = spoutOutput) {
  if (!isNativeOutputTextureHandleReady(texture)) return false;
  if (isMac) return typeof output?.publishIOSurface === 'function';
  if (isWin) {
    const sharedName = nativeOutputTextureName(texture);
    if (sharedName) return typeof output?.sendTextureByName === 'function';
    return !!(nativeOutputTextureHandleBuffer(texture) && typeof output?.sendTexture === 'function');
  }
  return false;
}

/** What the editor preview shows: the Inside view of the dome while it is
 *  wanted and drawn, otherwise the program output. */
async function getNativeEditorPreviewTextureMetadata() {
  if (nativePreviewDomeViewWanted) {
    try {
      const view = await nativeRendererBroker.invoke('native_renderer_get_dome_view_texture', {});
      if (isPublishableNativeOutputTexture(view)) return view;
    } catch {
      // Fall back to the program below.
    }
  }
  return getNativeOutputSharedTextureMetadata();
}

// Per sim window: the texture last sent to it (key = handle + size).
const simSharedTextureSent = new Map();

function isSimWindowContents(wc) {
  // The editor too: its mapping loupe magnifies the output under a dragged point.
  return [stage3dWindow, projectionSimWindow, mainWindow].some((w) => w && !w.isDestroyed() && w.webContents === wc);
}

// A handle Electron can import, local to this process, plus how to free it.
function simSharedTextureHandle(texture) {
  const addon = loadNativePreviewAddon();
  if (isMac) {
    if (String(texture.platform).toLowerCase() !== 'iosurface') return { reason: `platform ${texture.platform}` };
    if (typeof addon?.lookupIOSurfaceRef !== 'function') return { reason: 'preview addon has no lookupIOSurfaceRef' };
    const ref = addon.lookupIOSurfaceRef(Number(texture.handle));
    if (!ref) return { reason: `IOSurface ${texture.handle} not found` };
    return { handle: { ioSurface: ref }, release: () => { try { addon.releaseIOSurfaceRef(ref); } catch { /* gone */ } } };
  }
  if (isWin) {
    if (String(texture.platform).toLowerCase() !== 'dxgi') return { reason: `platform ${texture.platform}` };
    if (typeof addon?.openSharedNtHandle !== 'function') return { reason: 'preview addon has no openSharedNtHandle' };
    // The core's handle is local to the core; its texture's session name is not.
    const name = String(texture.shared_name ?? texture.sharedName ?? '');
    if (!name) return { reason: 'core gave no shared texture name' };
    const nt = addon.openSharedNtHandle({ name });
    if (!nt) return { reason: 'could not open the shared texture' };
    return { handle: { ntHandle: nt }, release: () => { try { addon.closeSharedNtHandle(nt); } catch { /* gone */ } } };
  }
  return { reason: 'zero-copy sim texture is macOS and Windows only' };
}

async function attachSimSharedTexture(wc, args = {}) {
  if (!wc || wc.isDestroyed() || !isSimWindowContents(wc)) return { ok: false, reason: 'not a sim window' };
  let sharedTexture = null;
  try { ({ sharedTexture } = require('electron')); } catch { /* old Electron */ }
  if (typeof sharedTexture?.importSharedTexture !== 'function') return { ok: false, reason: 'no sharedTexture API' };
  const texture = await getNativeOutputSharedTextureMetadata();
  const width = Math.round(Number(texture?.width) || 0);
  const height = Math.round(Number(texture?.height) || 0);
  if (!texture || !texture.handle || width <= 0 || height <= 0) return { ok: false, reason: 'core has no shared output' };
  const format = String(texture.format ?? '').toLowerCase();
  if (format && !format.startsWith('bgra8')) return { ok: false, reason: `format ${format}` };
  const key = `${texture.platform}:${texture.handle}:${texture.shared_name ?? ''}:${width}x${height}`;
  const info = { key, width, height, flipped: !!texture.flipped, srgbEncoded: /srgb/.test(String(texture.storage_encoding ?? format)) };
  if (!args.force && simSharedTextureSent.get(wc.id) === key) return { ok: true, unchanged: true, ...info };
  const local = simSharedTextureHandle(texture);
  if (!local.handle) return { ok: false, reason: local.reason };
  let imported = null;
  try {
    imported = sharedTexture.importSharedTexture({
      textureInfo: { pixelFormat: 'bgra', codedSize: { width, height }, handle: local.handle },
      allReferencesReleased: local.release,
    });
  } catch (err) {
    local.release();
    return { ok: false, reason: `import failed: ${err?.message || err}` };
  }
  try {
    await sharedTexture.sendSharedTexture({ frame: wc.mainFrame, importedSharedTexture: imported }, info);
  } catch (err) {
    imported.release();
    return { ok: false, reason: `send failed: ${err?.message || err}` };
  }
  // The window holds its own reference now; the surface is freed once it lets go.
  imported.release();
  const id = wc.id;
  if (!simSharedTextureSent.has(id)) wc.once('destroyed', () => simSharedTextureSent.delete(id));
  simSharedTextureSent.set(id, key);
  return { ok: true, ...info };
}

async function getNativeOutputSharedTextureMetadata() {
  try {
    return await nativeRendererBroker.invoke('native_renderer_get_output_shared_texture', {});
  } catch (err) {
    if (nativeOutputTextureShareFailCount < 5) {
      console.warn('[NativeRenderer] output shared-texture query failed:', err?.message || err);
      nativeOutputTextureShareFailCount++;
    }
    return null;
  }
}

async function canPublishNativeOutputTextureShare() {
  const addon = loadSpoutAddon();
  const OutputClass = addon ? getOutputClass(addon) : null;
  const hasPublisher = !!OutputClass && hasNativeOutputTextureSharePublisher(OutputClass.prototype);
  const method = nativeOutputTextureShareMethodLabel(null, OutputClass?.prototype);
  if (!hasPublisher) {
    return { ok: false, texture: null, reason: `${textureShareLabel} native output ${method} is unavailable` };
  }
  const texture = await getNativeOutputSharedTextureMetadata();
  const canPublish = canPublishNativeOutputTextureWithOutput(texture, OutputClass.prototype);
  return {
    ok: canPublish,
    texture,
    reason: texture?.reason ||
      (isWin && isNativeOutputTextureHandleReady(texture) && !canPublish
        ? 'native DXGI output requires sendTextureByName for process-local handles'
        : `native renderer output ${isMac ? 'IOSurface' : 'DXGI texture'} is unavailable`),
  };
}

function stopNativeOutputTextureSharePump(reason = 'stopped') {
  const wasActive = nativeOutputTextureShareActive;
  if (nativeOutputTextureSharePump) {
    clearInterval(nativeOutputTextureSharePump);
    nativeOutputTextureSharePump = null;
  }
  nativeOutputTextureShareActive = false;
  nativeOutputTextureShareInFlight = false;
  nativeOutputTextureShareWaitingForFrame = false;
  nativeOutputTextureShareLastPublishedFrame = 0;
  nativeOutputTextureShareLastPublishedHandle = null;
  if (wasActive) {
    notifyMainWindowOsrStatus(false, reason);
  }
}

function stopNativeOutputTextureSharePromotion() {
  if (nativeOutputTextureSharePromoteTimer) {
    clearInterval(nativeOutputTextureSharePromoteTimer);
    nativeOutputTextureSharePromoteTimer = null;
  }
  nativeOutputTextureSharePromoteInFlight = false;
  nativeOutputTextureSharePromotionReason = null;
}

function startNativeOutputTextureSharePromotion(reason = 'waiting-for-native-output') {
  if (nativeOutputTextureShareActive || nativeOutputTextureSharePromoteTimer) {
    return false;
  }
  if (!spoutSendActive || !hasNativeOutputTextureSharePublisher(spoutOutput)) {
    return false;
  }

  nativeOutputTextureSharePromoteAttempts = 0;
  nativeOutputTextureSharePromotionReason = reason;

  const tryPromote = async () => {
    if (!spoutSendActive || !spoutOutput || nativeOutputTextureShareActive) {
      stopNativeOutputTextureSharePromotion();
      return;
    }
    if (nativeOutputTextureSharePromoteInFlight) return;
    nativeOutputTextureSharePromoteInFlight = true;
    nativeOutputTextureSharePromoteAttempts++;

    try {
      // The core came up after the sender started (or restarted): let it
      // publish, and drop the OSR window and the addon sender.
      if (reason !== 'core-sender-failed' && coreTextureShareSupported()) {
        const name = spoutSendName;
        if (await startCoreTextureShare(name)) {
          stopNativeOutputTextureSharePromotion();
          destroySpoutOsrWindow();
          if (spoutOutput) {
            try { spoutOutput.release(); } catch {}
            spoutOutput = null;
          }
          console.log(`[${textureShareLabel} Core] promoted sender to the render core after ${nativeOutputTextureSharePromoteAttempts} check(s)`);
          return;
        }
      }
      const texture = await getNativeOutputSharedTextureMetadata();
      if (!isNativeOutputTextureHandleReady(texture)) {
        if (nativeOutputTextureSharePromoteAttempts === 1 || nativeOutputTextureSharePromoteAttempts % 10 === 0) {
          console.log(`[${textureShareLabel} Native] waiting to promote sender to native ${isMac ? 'IOSurface' : 'DXGI'} output: ${texture?.reason || reason}`);
        }
        return;
      }
      if (!canPublishNativeOutputTextureWithOutput(texture, spoutOutput)) {
        if (nativeOutputTextureSharePromoteAttempts === 1 || nativeOutputTextureSharePromoteAttempts % 10 === 0) {
          console.log(`[${textureShareLabel} Native] waiting for ${textureShareLabel} addon support for ${nativeOutputTextureShareMethodLabel(texture, spoutOutput)}`);
        }
        return;
      }
      if (!isPublishableNativeOutputTexture(texture)) {
        if (nativeOutputTextureSharePromoteAttempts === 1 || nativeOutputTextureSharePromoteAttempts % 10 === 0) {
          console.log(`[${textureShareLabel} Native] waiting to promote sender until the native output has a rendered frame`);
        }
        return;
      }

      const started = startNativeOutputTextureSharePump(texture);
      if (!started) return;

      destroySpoutOsrWindow();
      console.log(`[${textureShareLabel} Native] promoted sender to native ${isMac ? 'IOSurface' : 'DXGI'} output after ${nativeOutputTextureSharePromoteAttempts} check(s)`);
      stopNativeOutputTextureSharePromotion();
    } catch (err) {
      if (nativeOutputTextureSharePromoteAttempts <= 5) {
        console.warn(`[${textureShareLabel} Native] promotion check failed:`, err?.message || err);
      }
    } finally {
      nativeOutputTextureSharePromoteInFlight = false;
    }
  };

  nativeOutputTextureSharePromoteTimer = setInterval(tryPromote, 1000);
  void tryPromote();
  return true;
}

// Hand texture sharing back to the OSR window when the native output can't be
// published. `retry` keeps checking whether the native output recovers.
function cancelNativeOutputSendRetry() {
  if (nativeOutputSendRetryTimer) clearTimeout(nativeOutputSendRetryTimer);
  nativeOutputSendRetryTimer = null;
  nativeOutputSendRetryAttempts = 0;
}

// Native sends failed and the output fell back to OSR. The cause can pass
// (the core recreating its output texture on a resize), so try native again
// with back-off — 10s, 20s, 40s… — a few times before staying on OSR.
function scheduleNativeOutputSendRetry() {
  if (nativeOutputSendRetryTimer) return;
  if (nativeOutputSendRetryAttempts >= NATIVE_SEND_RETRY_LIMIT) {
    console.warn(`[${textureShareLabel} Native] native sends keep failing; staying on OSR texture share`);
    return;
  }
  const delayMs = 10000 * 2 ** nativeOutputSendRetryAttempts;
  nativeOutputSendRetryAttempts++;
  nativeOutputSendRetryTimer = setTimeout(() => {
    nativeOutputSendRetryTimer = null;
    if (spoutSendActive && spoutOutput && !nativeOutputTextureShareActive) {
      startNativeOutputTextureSharePromotion('native-send-retry');
    }
  }, delayMs);
}

function fallBackToOsrTextureShare(reason, retry) {
  const failure = isMac ? 'native-iosurface-failed' : 'native-dxgi-failed';
  console.warn(`[${textureShareLabel} Native] falling back to OSR texture share after ${reason}`);
  stopNativeOutputTextureSharePump(failure);
  if (spoutSendActive && spoutOutput && !spoutOsrWindow) {
    createSpoutOsrWindow(spoutSendW, spoutSendH);
    if (retry) startNativeOutputTextureSharePromotion(failure);
  }
}

// The texture exists but the addon can't send it (for example, it opened
// on a different GPU adapter). Once that has lasted a second, fall back to
// OSR and retry native later with back-off.
function noteNativeOutputSendFailure(reason) {
  nativeOutputTextureShareSendFailures++;
  if (!nativeOutputTextureShareSendFailingSince) nativeOutputTextureShareSendFailingSince = Date.now();
  if (nativeOutputTextureShareSendFailures >= 10 && Date.now() - nativeOutputTextureShareSendFailingSince >= 1000) {
    fallBackToOsrTextureShare(reason, false);
    scheduleNativeOutputSendRetry();
  }
}

function startNativeOutputTextureSharePump(initialTexture = null) {
  stopNativeOutputTextureSharePromotion();
  stopNativeOutputTextureSharePump();

  if (!hasNativeOutputTextureSharePublisher(spoutOutput)) {
    return false;
  }

  const intervalMs = Math.max(4, Math.round(1000 / OSR_PAINT_FPS));
  nativeOutputTextureShareActive = true;
  nativeOutputTextureShareFrameCount = 0;
  nativeOutputTextureShareLastPublishedFrame = 0;
  nativeOutputTextureShareLastPublishedHandle = null;
  nativeOutputTextureShareFailCount = 0;
  nativeOutputTextureShareSendFailures = 0;
  nativeOutputTextureShareSendFailingSince = 0;
  nativeOutputTextureShareWaitingForFrame = false;
  nativeOutputTextureShareWaitingForFrameLogged = false;
  nativeOutputTextureShareLastLogTime = Date.now();
  notifyMainWindowOsrStatus(true, isMac ? 'native-iosurface' : 'native-dxgi');

  const publish = async (knownTexture = null) => {
    if (!nativeOutputTextureShareActive || nativeOutputTextureShareInFlight) return;
    nativeOutputTextureShareInFlight = true;
    try {
      const texture = knownTexture || await getNativeOutputSharedTextureMetadata();
      if (!nativeOutputTextureShareActive) return;
      if (!isNativeOutputTextureHandleReady(texture)) {
        nativeOutputTextureShareFailCount++;
        if (nativeOutputTextureShareFailCount <= 5) {
          console.warn(`[${textureShareLabel} Native] output shared texture unavailable:`, JSON.stringify(texture));
        }
        if (nativeOutputTextureShareFailCount >= 10) {
          fallBackToOsrTextureShare('repeated native output failures', true);
        }
        return;
      }
      if (!isPublishableNativeOutputTexture(texture)) {
        nativeOutputTextureShareWaitingForFrame = true;
        if (!nativeOutputTextureShareWaitingForFrameLogged) {
          console.log(`[${textureShareLabel} Native] waiting for first native output frame before publishing shared texture`);
          nativeOutputTextureShareWaitingForFrameLogged = true;
        }
        return;
      }
      if (!canPublishNativeOutputTextureWithOutput(texture, spoutOutput)) {
        nativeOutputTextureShareFailCount++;
        if (nativeOutputTextureShareFailCount <= 5) {
          console.warn(`[${textureShareLabel} Native] output shared texture is ready but addon cannot publish it via ${nativeOutputTextureShareMethodLabel(texture, spoutOutput)}`);
        }
        if (nativeOutputTextureShareFailCount >= 10) {
          fallBackToOsrTextureShare('addon cannot publish the native texture', false);
        }
        return;
      }

      const width = Number(texture.width);
      const height = Number(texture.height);
      const frameId = Math.max(0, Math.floor(Number(texture.frame ?? 0)));
      const sharedName = nativeOutputTextureName(texture);
      const handleKey = [
        texture.platform || 'native',
        sharedName,
        texture.handle,
        width,
        height,
        texture.format || '',
      ].join(':');
      if (
        frameId > 0 &&
        frameId === nativeOutputTextureShareLastPublishedFrame &&
        handleKey === nativeOutputTextureShareLastPublishedHandle
      ) {
        return;
      }
      let ok = false;
      let method = nativeOutputTextureShareMethodLabel(texture, spoutOutput);
      if (isMac) {
        const surfaceId = Number(texture.handle);
        ok = spoutOutput.publishIOSurface(surfaceId, width, height, !!texture.flipped);
      } else if (sharedName && typeof spoutOutput.sendTextureByName === 'function') {
        ok = !!spoutOutput.sendTextureByName(sharedName);
      } else {
        const handleBuffer = nativeOutputTextureHandleBuffer(texture);
        method = 'sendTexture';
        if (!handleBuffer && String(texture.handle_scope ?? texture.handleScope ?? '').toLowerCase() === 'process-local') {
          method = 'sendTextureByName';
          ok = false;
        } else {
          ok = !!(handleBuffer && spoutOutput.sendTexture(handleBuffer));
        }
      }
      if (!ok) {
        if (nativeOutputTextureShareSendFailures < 5) {
          console.warn(`[${textureShareLabel} Native] ${method} returned false for ${width}x${height}`);
        }
        noteNativeOutputSendFailure(`${method} failing`);
        return;
      }

      nativeOutputTextureShareFailCount = 0;
      nativeOutputTextureShareSendFailures = 0;
      nativeOutputTextureShareSendFailingSince = 0;
      nativeOutputSendRetryAttempts = 0;
      nativeOutputTextureShareWaitingForFrame = false;
      nativeOutputTextureShareWaitingForFrameLogged = false;
      nativeOutputTextureShareLastPublishedFrame = frameId;
      nativeOutputTextureShareLastPublishedHandle = handleKey;
      nativeOutputTextureShareFrameCount++;
      const now = Date.now();
      if (now - nativeOutputTextureShareLastLogTime > 5000) {
        const elapsed = (now - nativeOutputTextureShareLastLogTime) / 1000;
        const fps = nativeOutputTextureShareFrameCount / elapsed;
        console.log(`[${textureShareLabel} Native] ${method} ${width}x${height} @ ${fps.toFixed(1)} fps`);
        nativeOutputTextureShareFrameCount = 0;
        nativeOutputTextureShareLastLogTime = now;
      }
    } catch (err) {
      if (nativeOutputTextureShareSendFailures < 5) {
        console.error(`[${textureShareLabel} Native] publish error:`, err?.message || err);
      }
      noteNativeOutputSendFailure('native publish errors');
    } finally {
      nativeOutputTextureShareInFlight = false;
    }
  };

  publish(initialTexture);
  nativeOutputTextureSharePump = setInterval(() => publish(), intervalMs);
  console.log(`[${textureShareLabel} Native] Output ${isMac ? 'IOSurface' : 'DXGI'} pump started @ ${OSR_PAINT_FPS} fps`);
  return true;
}

function getTextureShareSenderMode() {
  if (coreTextureShareActive) return isMac ? 'native-iosurface' : 'native-dxgi';
  if (nativeOutputTextureShareActive) return isMac ? 'native-iosurface' : 'native-dxgi';
  if (osrActive) return 'zero-copy';
  if (ALLOW_CPU_TEXTURE_SHARE_FALLBACK) return 'cpu-sendimage';
  return osrFailureReason ? 'zero-copy-unavailable' : 'zero-copy-pending';
}

function startOsrWatchdog() {
  stopOsrWatchdog();
  let lastFrameCount = osrFrameCount;

  osrWatchdog = setInterval(() => {
    if (!osrActive) return;

    if (osrFrameCount === lastFrameCount) {
      osrFailureReason = 'stale';
      osrActive = false;
      stopOsrPaintPump();
      stopOsrWatchdog();
      if (ALLOW_CPU_TEXTURE_SHARE_FALLBACK) {
        // Compatibility/debug mode only. This is visibly slower because the
        // renderer resumes full-frame getImageData/readback traffic.
        console.warn(`[${textureShareLabel} OSR] Watchdog: no frames for 3s — zero-copy DEAD, falling back to CPU compatibility path`);
        notifyMainWindowOsrStatus(false, 'stale');
      } else {
        console.error(`[${textureShareLabel} OSR] Watchdog: no shared-texture frames for 3s — zero-copy unavailable. CPU fallback is disabled; launch with GA_ALLOW_CPU_TEXTURE_SHARE_FALLBACK=1 or --allow-cpu-texture-share only for compatibility testing.`);
        notifyMainWindowOsrStatus(false, 'stale');
      }
    }
    lastFrameCount = osrFrameCount;
  }, 3000);
}

function stopOsrWatchdog() {
  if (osrWatchdog) {
    clearInterval(osrWatchdog);
    osrWatchdog = null;
  }
}

// ============================================================
// Atlas fan-out — multi-slice zero-copy senders
//
// One hidden OSR window (?mode=slice-atlas) composites EVERY sender
// slice into a single atlas texture. Each Chromium paint hands us one
// DXGI shared handle; SpoutAtlasOutput opens it once and sub-copies the
// configured regions into per-name senders on the GPU. Flat cost in
// slice count. See docs/multi-slice-zerocopy-plan.md.
// ============================================================

function notifyMainWindowAtlasStatus(active, reason, publisher = active ? 'atlas' : null) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow?.webContents.send('texshare-atlas-status', { active, reason, publisher });
    } catch {}
  }
}

function clampAtlasDim(v, fallback) {
  if (!Number.isFinite(v) || v <= 0) return fallback;
  return Math.max(64, Math.min(8192, Math.round(v)));
}

function configureAtlasSenders(layout) {
  if (!atlasOutput) return;
  const tiles = Array.isArray(layout?.tiles) ? layout.tiles : [];
  const regions = tiles
    .filter(t => t && t.senderName && t.w > 0 && t.h > 0)
    .map(t => ({
      name: String(t.senderName),
      x: Math.max(0, Math.round(t.x)),
      y: Math.max(0, Math.round(t.y)),
      w: Math.round(t.w),
      h: Math.round(t.h),
    }));
  try {
    atlasOutput.configure(regions);
  } catch (err) {
    console.error('[Atlas] configure failed:', err?.message || err);
  }
}

function startAtlasOutput() {
  if (atlasState.active) return true;
  if (atlasOsrCreating) return false;

  const addon = loadSpoutAddon();
  const AtlasCtor = isMac ? addon?.SyphonAtlasOutput : addon?.SpoutAtlasOutput;
  const ctorName = isMac ? 'SyphonAtlasOutput' : 'SpoutAtlasOutput';
  if (typeof AtlasCtor !== 'function') {
    console.error(`[Atlas] addon missing ${ctorName} — rebuild electron/native`);
    return false;
  }

  try {
    atlasOutput = new AtlasCtor();
  } catch (err) {
    console.error(`[Atlas] ${ctorName} construction failed:`, err?.message || err);
    atlasOutput = null;
    return false;
  }
  if (!atlasOutput.isInitialized()) {
    console.error(`[Atlas] ${ctorName} init failed — atlas unavailable`);
    try { atlasOutput.release(); } catch {}
    atlasOutput = null;
    return false;
  }

  // The slice-atlas window publishes its real layout once it boots; start
  // with the last known layout (editor may have sent one already) or a
  // placeholder size that the first texshare_atlas_layout corrects.
  const layout = atlasState.layout;
  createAtlasOsrWindow(
    clampAtlasDim(layout?.atlasW, 640),
    clampAtlasDim(layout?.atlasH, 360),
  );
  if (!atlasOsrWindow) {
    try { atlasOutput.release(); } catch {}
    atlasOutput = null;
    return false;
  }
  if (layout?.tiles?.length) configureAtlasSenders(layout);

  atlasState.active = true;
  atlasFrameCount = 0;
  atlasLastLogTime = Date.now();
  atlasPaintDiagCount = 0;
  atlasSendFailCount = 0;
  notifyMainWindowAtlasStatus(true, 'started');
  console.log('[Atlas] Fan-out started');
  return true;
}

function stopAtlasOutput(reason = 'stopped', { notify = true } = {}) {
  const wasActive = atlasState.active;
  atlasState.active = false;
  destroyAtlasOsrWindow();
  if (atlasOutput) {
    try { atlasOutput.release(); } catch {}
    atlasOutput = null;
  }
  if (wasActive) {
    console.log(`[Atlas] Fan-out stopped (${reason})`);
    if (notify) notifyMainWindowAtlasStatus(false, reason);
  }
}

function createAtlasOsrWindow(width, height) {
  if (atlasOsrWindow || atlasOsrCreating) {
    console.log('[Atlas OSR] Window already exists or creating');
    return;
  }

  atlasOsrCreating = true;
  console.log(`[Atlas OSR] Creating ${width}x${height} window`);

  try {
    atlasOsrWindow = new BrowserWindow({
      width,
      height,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: {
          useSharedTexture: true,
        },
        webgl: true,
      },
    });

    atlasOsrWindow.webContents.setFrameRate(OSR_PAINT_FPS);

    const minHandleLen = isMac ? 4 : 8;
    atlasOsrWindow.webContents.on('paint', (event) => {
      if (!atlasState.active || !atlasOutput || !event.texture) {
        if (event.texture) event.texture.release();
        return;
      }

      try {
        const info = event.texture.textureInfo || {};
        const handleInfo = getOsrSharedTextureHandle(info);
        const handle = handleInfo.handle;
        const handleLen = getBufferByteLength(handle);

        if (atlasPaintDiagCount < 3) {
          const tw = info.codedSize?.width || 0;
          const th = info.codedSize?.height || 0;
          console.log(`[Atlas OSR] paint #${atlasPaintDiagCount + 1}: handle=${handleInfo.source} bytes=${handleLen} coded=${tw}x${th}`);
          atlasPaintDiagCount++;
        }

        if (!handle || handleLen < minHandleLen) {
          if (atlasSendFailCount < 5) {
            console.warn(`[Atlas OSR] paint missing shared texture handle (${handleLen} bytes, source=${handleInfo.source})`);
            atlasSendFailCount++;
          }
          return;
        }

        const sent = atlasOutput.sendAtlas(handle);
        if (sent > 0) {
          atlasFrameCount++;
          const now = Date.now();
          if (now - atlasLastLogTime > 5000) {
            const fps = atlasFrameCount / ((now - atlasLastLogTime) / 1000);
            console.log(`[Atlas OSR] sendAtlas → ${sent} sender(s) @ ${fps.toFixed(1)} fps`);
            atlasFrameCount = 0;
            atlasLastLogTime = now;
          }
        } else if (atlasSendFailCount < 5 && (atlasState.layout?.tiles?.length ?? 0) > 0) {
          console.warn('[Atlas OSR] sendAtlas fed 0 senders');
          atlasSendFailCount++;
        }
      } catch (err) {
        console.error('[Atlas OSR] paint handler error:', err.message);
      } finally {
        // CRITICAL: Always release to avoid shared texture pool exhaustion
        event.texture.release();
      }
    });

    // SliceAtlasApp doesn't invoke spout_osr_ready (that's the single-output
    // app's contract) — start the paint pump as soon as the page loads.
    atlasOsrWindow.webContents.on('did-finish-load', () => {
      console.log('[Atlas OSR] Page loaded');
      try {
        atlasOsrWindow?.webContents?.startPainting?.();
        atlasOsrWindow?.webContents?.invalidate?.();
      } catch (err) {
        console.warn('[Atlas OSR] initial paint kick failed:', err?.message || err);
      }
      startAtlasPaintPump();
    });

    // A restart can open the next window before this one has finished
    // closing; the shared state and pump then belong to the new one.
    const osrWindow = atlasOsrWindow;

    atlasOsrWindow.webContents.on('render-process-gone', (event, details) => {
      console.error('[Atlas OSR] Renderer process gone:', details.reason);
      if (atlasOsrWindow && atlasOsrWindow !== osrWindow) return;
      stopAtlasOutput('renderer-gone');
    });

    atlasOsrWindow.on('closed', () => {
      if (atlasOsrWindow && atlasOsrWindow !== osrWindow) return;
      atlasOsrWindow = null;
      stopAtlasPaintPump();
    });

    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
    if (useRendererDevServer()) {
      atlasOsrWindow.loadURL(`${devUrl}?mode=slice-atlas&webgpu-disable=1`);
    } else {
      const filePath = rendererIndexHtml();
      atlasOsrWindow.loadFile(filePath, { query: { mode: 'slice-atlas', 'webgpu-disable': '1' } });
    }

    console.log('[Atlas OSR] Window created');
  } catch (err) {
    console.error('[Atlas OSR] Failed to create window:', err.message);
    atlasOsrWindow = null;
  } finally {
    atlasOsrCreating = false;
  }
}

function destroyAtlasOsrWindow() {
  stopAtlasPaintPump();
  if (atlasOsrWindow) {
    try { atlasOsrWindow.close(); } catch {}
    atlasOsrWindow = null;
    console.log('[Atlas OSR] Window destroyed');
  }
}

function startAtlasPaintPump() {
  stopAtlasPaintPump();
  if (!atlasOsrWindow || atlasOsrWindow.isDestroyed()) return;

  const intervalMs = Math.max(4, Math.round(1000 / OSR_PAINT_FPS));
  const tick = () => {
    const win = atlasOsrWindow;
    if (!win || win.isDestroyed()) {
      stopAtlasPaintPump();
      return;
    }
    try {
      const wc = win.webContents;
      if (!wc || wc.isDestroyed()) {
        stopAtlasPaintPump();
        return;
      }
      if (typeof wc.startPainting === 'function' && (typeof wc.isPainting !== 'function' || !wc.isPainting())) {
        wc.startPainting();
      }
      if (typeof wc.invalidate === 'function') {
        wc.invalidate();
      }
    } catch (err) {
      console.warn('[Atlas OSR] paint pump failed:', err?.message || err);
      stopAtlasPaintPump();
    }
  };

  tick();
  atlasPaintPump = setInterval(tick, intervalMs);
  console.log(`[Atlas OSR] Paint pump started @ ${OSR_PAINT_FPS} fps`);
}

function stopAtlasPaintPump() {
  if (atlasPaintPump) {
    clearInterval(atlasPaintPump);
    atlasPaintPump = null;
  }
  const win = atlasOsrWindow;
  if (!win || win.isDestroyed()) return;
  try {
    const wc = win.webContents;
    if (wc && !wc.isDestroyed() && typeof wc.stopPainting === 'function') {
      wc.stopPainting();
    }
  } catch {}
}

let spoutReceiverName = null; // Track which sender we're connected to

function startSpoutReceiver(senderName) {
  const addon = loadSpoutAddon();
  if (!addon) throw new Error(`${textureShareLabel} addon not loaded`);

  if (spoutReceiver && spoutReceiverName === senderName) {
    console.log(`[${textureShareLabel}] Already receiving from: ${senderName}`);
    return {
      connected: true,
      senderName,
      width: spoutReceiver.getWidth() || 1920,
      height: spoutReceiver.getHeight() || 1080,
    };
  }

  if (spoutReceiver) {
    try { spoutReceiver.release(); } catch {}
  }

  const ReceiverClass = getReceiverClass(addon);
  if (!ReceiverClass) throw new Error(`${textureShareLabel} addon missing receiver class`);
  spoutReceiver = new ReceiverClass();
  const connected = spoutReceiver.connect(senderName);
  if (!connected) {
    console.warn(`[${textureShareLabel}] connect() returned false for "${senderName}" — sender not in directory yet`);
  }
  spoutReceiverName = senderName;
  console.log(`[${textureShareLabel}] Receiver connecting to: ${senderName}`);

  // Kick off one synchronous connect attempt so many senders give us dims
  // immediately; otherwise return placeholder dims and let the renderer's
  // poll loop pick them up when the native side hands them over. Previously
  // this function synchronously busy-waited up to 1s (10×100ms) on the main
  // process thread — during that second, every other IPC call queued and the
  // UI froze. Converting to a single try + placeholder dims keeps the main
  // thread responsive and trusts the receiver's existing poll-per-frame path
  // to provide real dims on the next update.
  let width = 0, height = 0;
  try {
    const frame = spoutReceiver.receiveImage();
    width = spoutReceiver.getWidth();
    height = spoutReceiver.getHeight();
    if (frame && width > 0 && height > 0) {
      console.log(`[${textureShareLabel}] Receiver connected to ${senderName}: ${width}x${height}`);
    }
  } catch {}

  if (width === 0) width = 1920;
  if (height === 0) height = 1080;
  console.log(`[${textureShareLabel}] Receiver result for ${senderName}: ${width}x${height} (may be placeholder until next frame)`);

  return {
    connected: true,
    senderName,
    width,
    height,
  };
}

function stopSpoutReceiver() {
  if (spoutReceiver) {
    try { spoutReceiver.release(); } catch {}
    spoutReceiver = null;
    spoutReceiverName = null;
  }
  console.log(`[${textureShareLabel}] Receiver stopped`);
}

function normalizeSharedTextureHandle(handle) {
  if (!handle) return null;
  if (Buffer.isBuffer(handle)) return handle;
  if (ArrayBuffer.isView(handle)) {
    return Buffer.from(handle.buffer, handle.byteOffset, handle.byteLength);
  }
  if (handle instanceof ArrayBuffer) return Buffer.from(handle);
  return null;
}

function integerHandleBuffer(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value) || value === '0') return null;
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
}

function sharedTextureHandlePayload(handle) {
  if (!handle || handle.byteLength === 0) return null;
  if (isMac && handle.byteLength === 4) {
    return {
      handle: String(handle.readUInt32LE(0)),
      handleEncoding: 'integer',
      handleByteLength: handle.byteLength,
    };
  }
  return {
    handle: handle.toString('base64'),
    handleEncoding: 'base64',
    handleByteLength: handle.byteLength,
  };
}

function sharedTextureHandleBufferFromMetadata(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const sharedTexture = payload.shared_texture && typeof payload.shared_texture === 'object'
    ? payload.shared_texture
    : null;
  const handle = payload.shared_handle
    ?? payload.sharedHandle
    ?? payload.handle
    ?? sharedTexture?.handle
    ?? (typeof payload.shared_texture === 'string' ? payload.shared_texture : undefined);
  const directBuffer = normalizeSharedTextureHandle(handle);
  if (directBuffer) return directBuffer.byteLength >= 8 ? Buffer.from(directBuffer) : null;
  const encoding = String(
    payload.shared_texture_handle_encoding
      ?? payload.sharedTextureHandleEncoding
      ?? payload.handle_encoding
      ?? payload.handleEncoding
      ?? sharedTexture?.handle_encoding
      ?? sharedTexture?.handleEncoding
      ?? sharedTexture?.encoding
      ?? '',
  ).toLowerCase();
  if (typeof handle === 'string' && (encoding === 'base64' || encoding === 'b64')) {
    const buffer = Buffer.from(handle, 'base64');
    return buffer.byteLength >= 8 ? buffer : null;
  }
  if (handle !== undefined && handle !== null && (!encoding || encoding === 'integer' || encoding === 'opaque')) {
    try {
      const value = typeof handle === 'bigint'
        ? handle
        : typeof handle === 'number'
          ? BigInt(Math.trunc(handle))
          : BigInt(String(handle).trim());
      if (value <= 0n) return null;
      const buffer = Buffer.alloc(8);
      buffer.writeBigUInt64LE(value);
      return buffer;
    } catch {
      return null;
    }
  }
  return null;
}

function prepareSharedTextureHandlesForNativeCore(payload, context = {}) {
  if (!isWin || !payload || typeof payload !== 'object') return payload;
  if (payload.shared_texture_close_handle_after_import || payload.close_handle_after_import) return payload;
  const targetPid = Number(context.targetPid ?? 0);
  if (!Number.isFinite(targetPid) || targetPid <= 0) return payload;
  const addon = loadSpoutAddon();
  if (!addon || typeof addon.duplicateSharedHandleForProcess !== 'function') return payload;
  const handleBuffer = sharedTextureHandleBufferFromMetadata(payload);
  if (!handleBuffer) return payload;
  try {
    const duplicated = addon.duplicateSharedHandleForProcess(handleBuffer, targetPid);
    const duplicatedBuffer = normalizeSharedTextureHandle(duplicated);
    if (!duplicatedBuffer || duplicatedBuffer.byteLength < 8) return payload;
    const sharedHandle = Buffer.from(duplicatedBuffer).toString('base64');
    const byteLength = duplicatedBuffer.byteLength;
    return {
      ...payload,
      shared_handle: sharedHandle,
      handle_encoding: 'base64',
      handle_byte_length: byteLength,
      shared_texture_handle_encoding: 'base64',
      shared_texture_handle_byte_length: byteLength,
      shared_texture_close_handle_after_import: true,
      close_handle_after_import: true,
    };
  } catch (err) {
    console.warn('[NativeRenderer] DXGI handle duplication failed:', err?.message || err);
    return payload;
  }
}

function receiveSpoutTextureInfo() {
  if (!spoutReceiver) {
    return {
      available: false,
      platform: textureSharePlatform,
      label: textureShareLabel,
      reason: 'receiver-not-started',
    };
  }

  if (typeof spoutReceiver.receiveTextureInfo !== 'function') {
    return {
      available: false,
      platform: textureSharePlatform,
      label: textureShareLabel,
      reason: 'receiver-texture-info-unavailable',
      senderName: spoutReceiverName,
    };
  }

  const info = spoutReceiver.receiveTextureInfo();
  if (!info) return null;

  const handle = normalizeSharedTextureHandle(info.handle);
  const handlePayload = sharedTextureHandlePayload(handle);
  if (!handlePayload) return null;
  const format = typeof info.format === 'string'
    ? info.format
    : Number(info.format || 0);

  return {
    available: true,
    platform: textureSharePlatform,
    label: textureShareLabel,
    senderName: String(info.senderName || spoutReceiverName || ''),
    width: Number(info.width || 0),
    height: Number(info.height || 0),
    format,
    updated: !!info.updated,
    isNewFrame: !!info.isNewFrame,
    frame: Number(info.frame || 0),
    fps: Number(info.fps || 0),
    handle: handlePayload.handle,
    handleEncoding: handlePayload.handleEncoding,
    handleByteLength: handlePayload.handleByteLength,
  };
}

function listSpoutSenders() {
  const addon = loadSpoutAddon();
  if (!addon) return [];

  try {
    const senders = addon.listSenders();
    const key = JSON.stringify(senders || []);
    if (key !== textureShareSenderListLogKey) {
      textureShareSenderListLogKey = key;
      console.log(`[${textureShareLabel}] listSenders -> ${(senders || []).length}: ${(senders || []).join(', ')}`);
    }
    return senders;
  } catch (err) {
    console.error(`[${textureShareLabel}] listSenders error:`, err.message);
    return [];
  }
}

// ============================================================
// IPC Handlers
// ============================================================

// ─── MCP server (AI clients operating the app) ──────────────────────
// The protocol and its auth live in mcp-server.cjs. This is lifecycle plus
// the bridge to the renderer: tools run there, because that is where the
// stores are, so each call crosses IPC and waits for a reply.
const { createMcpHttpServer, toolsFor: mcpToolsFor } = require('./mcp-server.cjs');

let mcpServer = null;
let mcpToken = null;
let mcpPort = 7420;
const mcpPending = new Map();
let mcpCallSeq = 0;

/** How long to wait for the renderer before giving up on a tool call.
 *  Long enough for a frame readback, short enough that a wedged renderer
 *  does not hold a client forever. */
const MCP_CALL_TIMEOUT_MS = 20_000;

function mcpCallRenderer(win, name, args) {
  return new Promise((resolve, reject) => {
    if (!win || win.isDestroyed()) return reject(new Error('app window is not available'));
    const callId = `mcp-${++mcpCallSeq}`;
    const timer = setTimeout(() => {
      mcpPending.delete(callId);
      reject(new Error(`tool "${name}" timed out`));
    }, MCP_CALL_TIMEOUT_MS);
    mcpPending.set(callId, { resolve, reject, timer });
    win.webContents.send('mcp-tool-call', { callId, name, args });
  });
}

async function startMcpServer(win, port, presenter = false) {
  if (mcpServer) return { ok: true, port: mcpPort, token: mcpToken };
  mcpPort = Number(port) || 7420;
  // A fresh token per enable, so revoking access is just toggling it off and
  // on again rather than hunting for who still holds the old one.
  mcpToken = randomUUID();
  try {
    mcpServer = await createMcpHttpServer({
      token: mcpToken,
      port: mcpPort,
      callRenderer: (name, args) => mcpCallRenderer(win, name, args),
      tools: mcpToolsFor({ presenter: presenter === true }),
      onLog: (msg) => console.log('[MCP]', msg),
    });
    return { ok: true, port: mcpPort, token: mcpToken };
  } catch (err) {
    mcpServer = null;
    mcpToken = null;
    const message = err?.code === 'EADDRINUSE'
      ? `port ${mcpPort} is already in use`
      : (err?.message || String(err));
    console.warn('[MCP] failed to start:', message);
    return { ok: false, error: message };
  }
}

function stopMcpServer() {
  if (mcpServer) {
    try { mcpServer.close(); } catch {}
    mcpServer = null;
  }
  mcpToken = null;
  // Anything still waiting will never be answered now, so fail it rather than
  // leaving the promise dangling.
  for (const [, pending] of mcpPending) {
    clearTimeout(pending.timer);
    pending.reject(new Error('MCP server stopped'));
  }
  mcpPending.clear();
}

// ─── OSC output (feedback to control surfaces) ──────────────
// Receive-only OSC is fire-and-forget: a fader moved inside the app never
// reaches the surface, so the two drift apart and a layout cannot show
// state — no clip button that lights when its clip is live. One shared
// send socket, addressed per-message, so retargeting host/port costs
// nothing and an unreachable target cannot wedge the app.
let oscSendSocket = null;

function ensureOscSendSocket() {
  if (oscSendSocket) return oscSendSocket;
  oscSendSocket = dgram.createSocket('udp4');
  // A destination that is not listening makes the OS return ICMP
  // port-unreachable, which surfaces here as an error event. That is the
  // normal state while a controller is closed, so it must not be fatal.
  oscSendSocket.on('error', (err) => {
    console.warn('[OSC out] socket error:', err?.message || err);
  });
  oscSendSocket.unref();
  return oscSendSocket;
}

function closeOscSendSocket() {
  if (!oscSendSocket) return;
  try { oscSendSocket.close(); } catch {}
  oscSendSocket = null;
}

/**
 * Send a batch of { address, args } out to one host/port.
 * Batched because feedback is emitted per state change and a single fader
 * sweep produces a burst; one IPC call per burst rather than per value.
 */
function sendOscBatch(host, port, messages) {
  if (!Array.isArray(messages) || messages.length === 0) return { ok: true, sent: 0 };
  const targetPort = Number(port);
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return { ok: false, error: 'OSC output port must be between 1 and 65535' };
  }
  const targetHost = typeof host === 'string' && host.trim() ? host.trim() : '127.0.0.1';

  let sock;
  try {
    sock = ensureOscSendSocket();
  } catch (err) {
    return { ok: false, error: err?.message || 'could not open OSC send socket' };
  }

  let sent = 0;
  for (const msg of messages) {
    const buf = encodeOSCMessage(msg?.address, msg?.args);
    if (!buf) continue;
    try {
      sock.send(buf, targetPort, targetHost);
      sent += 1;
    } catch (err) {
      return { ok: false, error: err?.message || 'OSC send failed', sent };
    }
  }
  return { ok: true, sent };
}

// ─── OSC (Open Sound Control) UDP listener ──────────────────
// Pure dgram socket; the parser lives in osc-parser.cjs. State is
// module-scoped so handlers can start/stop/query it. Parsed messages
// stream to the renderer via webContents.send('osc-msg', ...) — the
// renderer-side router (src/lib/osc/oscRouter.ts) looks up bindings
// and dispatches through midiRouter.dispatchPath.
let oscSocket = null;
let oscPort = 8000;
let oscLastError = null;
// Coalesce OSC → renderer IPC. Controllers typically send ONE message
// per UDP packet; a busy fader bank easily produces 200+ packets/sec,
// and each webContents.send is a separate IPC round-trip. Messages
// queue for up to 8ms (half a frame — imperceptible on a fader) and
// flush as one batched send. Queue is capped: OSC is realtime control,
// so when the renderer can't keep up the OLDEST values are the right
// ones to drop.
const OSC_FLUSH_MS = 8;
const OSC_QUEUE_MAX = 512;
let oscMsgQueue = [];
let oscFlushTimer = null;
function queueOscMessages(win, msgs) {
  oscMsgQueue.push(...msgs);
  if (oscMsgQueue.length > OSC_QUEUE_MAX) {
    oscMsgQueue.splice(0, oscMsgQueue.length - OSC_QUEUE_MAX);
  }
  if (oscFlushTimer) return;
  oscFlushTimer = setTimeout(() => {
    oscFlushTimer = null;
    const batch = oscMsgQueue;
    oscMsgQueue = [];
    if (batch.length === 0 || !win || win.isDestroyed()) return;
    win.webContents.send('osc-msg', batch);
  }, OSC_FLUSH_MS);
}
function stopOSC() {
  if (oscSocket) {
    try { oscSocket.close(); } catch (e) { /* socket already gone */ }
    oscSocket = null;
  }
  if (oscFlushTimer) {
    clearTimeout(oscFlushTimer);
    oscFlushTimer = null;
  }
  oscMsgQueue = [];
}
function startOSC(port, win) {
  stopOSC();
  port = Number(port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ ok: false, error: 'OSC port must be between 1 and 65535' });
  }
  oscPort = port;
  oscLastError = null;
  return new Promise((resolve) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    oscSocket = sock;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    sock.on('error', (err) => {
      oscLastError = String(err.message || err);
      console.error('[OSC] socket error:', err);
      try { sock.close(); } catch (e) {}
      if (oscSocket === sock) oscSocket = null;
      // Notify renderer so the Settings UI can flip its listening dot
      // off + show the error string.
      if (win && !win.isDestroyed()) {
        win.webContents.send('osc-status', { listening: false, port, error: oscLastError });
      }
      finish({ ok: false, error: oscLastError });
    });
    sock.on('message', (buf, rinfo) => {
      try {
        const msgs = parseOSCPacket(buf);
        if (msgs.length === 0) return;
        if (win && !win.isDestroyed()) {
          // Strip BigInt timetags (not structured-clone-friendly via
          // IPC) — renderer doesn't schedule on them anyway.
          const serializable = msgs.map(m => ({
            address: m.address,
            args: m.args.map(a => (typeof a === 'bigint' ? Number(a) : a)),
            tags: m.tags,
            from: rinfo.address + ':' + rinfo.port,
          }));
          queueOscMessages(win, serializable);
        }
      } catch (e) {
        console.warn('[OSC] parse error:', e);
      }
    });
    sock.once('listening', () => {
      console.log('[OSC] listening on UDP port', port);
      if (win && !win.isDestroyed()) {
        win.webContents.send('osc-status', { listening: true, port, error: null });
      }
      finish({ ok: true, port, address: '0.0.0.0' });
    });
    sock.bind({ port, address: '0.0.0.0', exclusive: false });
  });
}

// --- Interface size ---
// A size the user picked, or Auto: fit the editor to the window. The layout
// is made for about 1600x900; smaller windows scale down to fit, and only a
// window well past 1920x1040 scales up. Output pixels never change.
let interfaceScaleAuto = false;
let interfaceScaleTimer = null;
let interfaceScaleWatched = null;

function autoInterfaceScale(win) {
  const { width, height } = win.getContentBounds();
  if (!width || !height) return 1;
  const fit = Math.min(width / 1600, height / 900);
  const raw = fit < 1 ? fit : Math.max(1, Math.min(width / 1920, height / 1040));
  return Math.max(0.75, Math.min(1.25, Math.floor(raw * 20) / 20));
}

// The interface is drawn a little smaller than the system's 100%, so the whole
// editor fits a laptop screen: a size of 100% in Settings is this zoom.
const INTERFACE_BASE_ZOOM = 0.9;

function setInterfaceZoom(win, size) {
  const value = size * INTERFACE_BASE_ZOOM;
  if (Math.abs(win.webContents.getZoomFactor() - value) < 0.001) return;
  win.webContents.setZoomFactor(value);
  nativePreviewLastRectSignature = '';
}

function refitInterfaceScale() {
  interfaceScaleTimer = null;
  if (!interfaceScaleAuto || !mainWindow || mainWindow.isDestroyed()) return;
  setInterfaceZoom(mainWindow, autoInterfaceScale(mainWindow));
}

function watchInterfaceScale(win) {
  if (interfaceScaleWatched === win) return;
  interfaceScaleWatched = win;
  const later = () => {
    if (interfaceScaleTimer) clearTimeout(interfaceScaleTimer);
    interfaceScaleTimer = setTimeout(refitInterfaceScale, 180);
  };
  for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'moved']) win.on(event, later);
  try { require('electron').screen.on('display-metrics-changed', later); } catch { /* no screen events */ }
}

function registerIpcHandlers() {
  require('./ipc/datahub.cjs').register({ nativeRendererBroker, get mainWindow() { return mainWindow; }, pathGrants }); // merge point: W2-1 registrar loop
  // --- Diagnostics ---
  ipcMain.handle('set_interface_scale', (event, { scale } = {}) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('Interface scale is only available in the main editor');
    }
    if (scale === 'auto') {
      interfaceScaleAuto = true;
      watchInterfaceScale(mainWindow);
      const value = autoInterfaceScale(mainWindow);
      setInterfaceZoom(mainWindow, value);
      return { scale: value, auto: true };
    }
    const value = Number(scale);
    if (!Number.isFinite(value) || value < 0.75 || value > 2) throw new Error('Invalid interface scale');
    interfaceScaleAuto = false;
    setInterfaceZoom(mainWindow, value);
    return { scale: value };
  });

  ipcMain.handle('ping', () => {
    console.log('[IPC] ping received from renderer!');
    return 'pong';
  });

  // --- WLED ---
  // Realtime DRGB packets sent over UDP to WLED controllers on the
  // local network. Sockets are cached per-controller-id so we don't
  // recreate one per frame; the renderer holds the lifecycle by
  // calling wled_close_socket when a controller is removed.
  //
  // DRGB packet format (WLED protocol 2):
  //   [0]    = 2          (protocol id)
  //   [1]    = 2          (timeout in seconds; return to normal when frames stop)
  // 255 would hold realtime indefinitely; use a finite timeout for clean shutdown.
  //   [2..]  = R,G,B,R,G,B,...  for each LED (max ~490 LEDs per packet)
  //
  // For >490 LEDs we'd need DNRGB (protocol 4) with a 16-bit start
  // index — v1 doesn't bother since most installs are under that.
  ipcMain.handle('wled_send_frame', async (_, { controllerId, ip, port, pixels, name }) => {
    if (!ip || !pixels || pixels.length === 0) return { ok: false, error: 'missing ip or pixels' };
    // pixels arrives as a Buffer (Node serializes Uint8Array → Buffer
    // across IPC). Either way the bytes are R,G,B triples already
    // packed by the renderer.
    let packet;
    try { packet = buildWLEDRealtimePacket(pixels); }
    catch (error) { return { ok: false, error: error.message }; }
    const udpPort = port ?? 21324;
    if (!Number.isInteger(udpPort) || udpPort < 1 || udpPort > 65535) return { ok: false, error: 'Invalid WLED UDP port' };
    // Backpressure, reconnection and drop detection live in wled-link.cjs;
    // a controller the render core was sending is taken back first.
    return wledRoute.send({ controllerId: String(controllerId), ip: String(ip), port: udpPort, name: typeof name === 'string' ? name : undefined, packet });
  });

  ipcMain.handle('wled_close_socket', async (_, { controllerId }) => {
    wledRoute.close(String(controllerId));
    return { ok: true };
  });

  ipcMain.handle('wled_link_status', () => wledRoute.list());
  // The render core samples and sends the controllers the editor offers it
  // (src/lib/wled/corePlan.ts); wled-route.cjs decides and hands back.
  ipcMain.handle('wled_core_configure', async (_, plan) => wledRoute.configure(plan));
  ipcMain.handle('wled_core_stop', async () => wledRoute.stop());
  ipcMain.handle('wled_get_stats', async () => wledRoute.stats());

  // --- Art-Net / sACN pixel mapping ---
  // The renderer packs whole DMX universes; pixelmap-output.cjs validates
  // them, caps the rate (60fps max), drops frames under backpressure and
  // keeps sequence numbers. Stop blacks out and terminates every stream.
  // When the render core can, it samples the program output and sends the
  // UDP itself from the plan the renderer sends here on every change
  // (pixelmap-route.cjs decides, and hands output back on any failure).
  ipcMain.handle('pixelmap_core_configure', async (_, plan) => pixelMapRoute.configure(plan));
  ipcMain.handle('pixelmap_send_frame', async (_, frame) => pixelMapRoute.sendFrame(frame));
  ipcMain.handle('pixelmap_stop', async () => pixelMapRoute.stop());
  ipcMain.handle('pixelmap_get_stats', async (_, args) => pixelMapRoute.stats(args));

  // --- Art-Net / sACN DMX input ---
  // dmx-input.cjs owns the sockets, strict parsing, per-universe merge and
  // stale-source timeout, and pushes only changed channels on
  // 'dmx-input-changes' at the configured rate.
  ipcMain.handle('dmx_input_start', async (_, config) => dmxInput.start(config));
  ipcMain.handle('dmx_input_stop', async () => dmxInput.stop());
  ipcMain.handle('dmx_input_update', async (_, patch) => dmxInput.update(patch));
  ipcMain.handle('dmx_input_status', async () => dmxInput.status());
  ipcMain.handle('dmx_input_resync', async () => dmxInput.resync());
  ipcMain.handle('dmx_input_snapshot', async (_, target) => dmxInput.snapshot(target));

  // --- PJLink projector control (class 1, TCP 4352) ---
  // One short session per request, serialised per projector. Actions are a
  // fixed vocabulary (power, shutter, input, status); the client builds and
  // validates the wire commands, so the renderer cannot send arbitrary ones.
  // The password comes from the credential store by projector id; the
  // renderer never sends one and never gets one back.
  ipcMain.handle('pjlink_command', async (_, { projectorId, host, port, action, input, timeoutMs } = {}) => {
    if (typeof host !== 'string' || !host.trim()) return { ok: false, error: 'no host', responses: [] };
    return pjlinkClient.run({
      projectorId: typeof projectorId === 'string' ? projectorId : '',
      host: host.trim(),
      port: Number(port) || 4352,
      action,
      input,
      timeoutMs: Math.max(500, Math.min(15000, Number(timeoutMs) || 5000)),
    });
  });
  ipcMain.handle('pjlink_set_password', async (_, { projectorId, password } = {}) => {
    const { ok, persisted, error } = pjlinkCredentials.set(projectorId, password);
    return { ok, persisted, ...(error ? { error } : {}) };
  });
  ipcMain.handle('pjlink_has_password', async (_, { projectorId } = {}) => pjlinkCredentials.has(projectorId));

  // --- OSC ---
  ipcMain.handle('osc_start', async (_, { port }) => {
    return startOSC(port || 8000, mainWindow);
  });
  ipcMain.handle('osc_stop', () => {
    stopOSC();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow?.webContents.send('osc-status', { listening: false, port: oscPort, error: null });
    }
    return { ok: true };
  });
  ipcMain.handle('osc_status', () => ({
    listening: oscSocket !== null,
    port: oscPort,
    error: oscLastError,
  }));
  ipcMain.handle('osc_send', (_, { host, port, messages }) => sendOscBatch(host, port, messages));

  // --- Ableton bridge ---
  const appRoot = path.join(__dirname, '..');
  ipcMain.handle('ableton_bridge_start', () => abletonBridge.start(mainWindow));
  ipcMain.handle('ableton_bridge_stop', () => {
    abletonBridge.stop();
    return { ok: true };
  });
  ipcMain.handle('ableton_bridge_status', () => abletonBridge.status());
  ipcMain.handle('ableton_bridge_send', (_, { message } = {}) => abletonBridge.send(message));
  ipcMain.handle('ableton_script_status', () => abletonBridge.scriptStatus(app, appRoot));
  ipcMain.handle('ableton_script_install', async (_, { chooseFolder = false } = {}) => {
    let folder = null;
    if (chooseFolder) {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose your Ableton "Remote Scripts" folder',
        defaultPath: abletonBridge.remoteScriptsFolder(app),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      folder = picked.filePaths[0];
    }
    return abletonBridge.installScript(app, appRoot, folder);
  });
  ipcMain.handle('ableton_script_reveal', () => {
    const { path: target, installed } = abletonBridge.scriptStatus(app, appRoot);
    if (installed) shell.showItemInFolder(path.join(target, '__init__.py'));
    else shell.openPath(abletonBridge.remoteScriptsFolder(app));
    return { ok: true };
  });

  // --- LAN remote pairing ---
  // The editor shows the token beside the Connect Mobile QR code, puts it in
  // the QR link, and presents it on its own connection to the server.
  // Only the editor is the host. Output and Screen windows still get the token
  // for their own reads, as before, but not the host credential.
  ipcMain.handle('remote_pairing_info', (event) => remotePairingInfo({ host: event.sender === mainWindow?.webContents }));
  ipcMain.handle('remote_pairing_reset', (event) => event.sender === mainWindow?.webContents ? resetRemotePairing() : null);

  // --- MCP ---
  ipcMain.handle('mcp_start', async (_, { port, presenter } = {}) => startMcpServer(mainWindow, port, presenter === true));
  ipcMain.handle('mcp_stop', () => { stopMcpServer(); return { ok: true }; });
  ipcMain.handle('mcp_status', () => ({
    running: mcpServer !== null,
    port: mcpPort,
    token: mcpToken,
  }));
  // The renderer answers a tool call here; resolve whoever is waiting on it.
  ipcMain.on('mcp-tool-result', (_e, { callId, result, error }) => {
    const pending = mcpPending.get(callId);
    if (!pending) return;
    mcpPending.delete(callId);
    clearTimeout(pending.timer);
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
  });
  ipcMain.handle('osc_send_stop', () => {
    closeOscSendSocket();
    return { ok: true };
  });

  // --- NDI ---
  // available() reflects WHETHER WE CAN SEND: addon built + NDI runtime
  // initialized. Renderer uses this to disable the NDI option in the
  // slice output-type picker on machines where NDI isn't ready.
  // --- Ableton Link ---
  // Renderer polls link_get_state (~4Hz) and re-anchors a local phase
  // extrapolation; tempo writes flow both ways (tap tempo → setTempo,
  // session tempo → audioStore.manualBPM in sync/abletonLink.ts).
  ipcMain.handle('native_midi_status', () => nativeMidiHost.status());
  ipcMain.handle('native_midi_start', (event) => nativeMidiHost.start(event.sender));
  ipcMain.handle('native_midi_ports', () => nativeMidiHost.ports());
  ipcMain.handle('native_midi_send', (_, args) => nativeMidiHost.send(args?.id, args?.data));

  ipcMain.handle('link_enable', (_, args) => {
    const addon = loadLinkAddon();
    if (!addon) return { ok: false, error: linkAddonLoadError || 'Link addon unavailable' };
    try {
      const bpm = Number(args?.bpm) || 120;
      if (!linkSession) {
        linkSession = new addon.LinkSession(bpm);
        // Start/stop sync stays on while the session exists: it is what lets
        // Ghost Arcade read the session's transport at all (the show's Link
        // chase follows it), and Link only maps the session's playing state
        // into ours on the next change, so turning it on later would read a
        // stale state. Nothing here starts or stops the session unless the
        // renderer asks (Audio Lab's Start/Stop Sync).
        linkSession.enableStartStopSync(true);
        // An addon built before the push events: the renderer keeps polling.
        if (typeof linkSession.setEventHandler === 'function') {
          linkSession.setEventHandler((ev) => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            mainWindow.webContents.send('link-event', ev);
          });
        }
      }
      linkSession.enable(true);
      console.log(`[Link] Enabled (initial ${bpm} BPM)`);
      return { ok: true };
    } catch (err) {
      console.error('[Link] enable failed:', err?.message || err);
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_disable', () => {
    try { linkSession?.enable(false); } catch {}
    console.log('[Link] Disabled');
    return { ok: true };
  });

  ipcMain.handle('link_set_tempo', (_, args) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    const bpm = Number(args?.bpm);
    if (!Number.isFinite(bpm)) return { ok: false, error: 'bad bpm' };
    try {
      return { ok: !!linkSession.setTempo(bpm) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Start/stop: Ghost Arcade's own Play and Stop, when Audio Lab's Start/Stop
  // Sync is on. The session's starts and stops come back as 'link-event'.
  ipcMain.handle('link_set_playing', (_, args) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    try {
      linkSession.setIsPlaying(!!args?.playing);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Play from `beat` (a bar line on the session's beats against `quantum`):
  // the transport starts when the session reaches it, so peers start there.
  ipcMain.handle('link_set_playing_at_beat', (_, args) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    const beat = Number(args?.beat);
    const quantum = Number(args?.quantum) || 4;
    if (!Number.isFinite(beat) || typeof linkSession.setIsPlayingAndRequestBeatAtTime !== 'function') {
      return { ok: false, error: 'bad beat' };
    }
    try {
      const at = linkSession.timeAtBeat(beat, quantum);
      linkSession.setIsPlayingAndRequestBeatAtTime(args?.playing !== false, at, beat, quantum);
      return { ok: true, atMicros: at, nowMicros: linkSession.clockMicros() };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_request_beat_at_start', (_, args) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    const beat = Number(args?.beat);
    const quantum = Number(args?.quantum) || 4;
    if (!Number.isFinite(beat) || typeof linkSession.requestBeatAtStartPlayingTime !== 'function') {
      return { ok: false, error: 'bad beat' };
    }
    try {
      linkSession.requestBeatAtStartPlayingTime(beat, quantum);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_get_state', (_, args) => {
    if (!linkSession) return { available: !!loadLinkAddon(), enabled: false };
    try {
      // A show following Link reads the beat against its own bar length
      // (3 quarters in 6/8). Everything else keeps the default quantum of 4.
      const quantum = Number(args?.quantum);
      if (Number.isFinite(quantum) && quantum >= 1 && quantum <= 64 && quantum !== 4) {
        linkSession.setQuantum(quantum);
        try {
          return { available: true, ...linkSession.getState() };
        } finally {
          linkSession.setQuantum(4);
        }
      }
      return { available: true, ...linkSession.getState() };
    } catch (err) {
      return { available: true, enabled: false, error: err?.message || String(err) };
    }
  });

  // A first free loop sets the session's tempo, puts a bar line where the
  // loop starts over, and can start the session there. Refused while the
  // session plays (the native side checks too).
  ipcMain.handle('link_take_tempo_at', (_, args) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    if (typeof linkSession.takeTempoAt !== 'function') return { ok: false, error: 'This build cannot set the bar line' };
    const bpm = Number(args?.bpm);
    const atMicros = Number(args?.atMicros);
    const beat = Number(args?.beat ?? 0);
    if (!Number.isFinite(bpm) || !Number.isFinite(atMicros) || !Number.isFinite(beat)) return { ok: false, error: 'bad arguments' };
    try {
      const ok = linkSession.takeTempoAt(bpm, atMicros, beat, Number(args?.quantum) || 4, !!args?.start);
      return ok ? { ok: true } : { ok: false, error: 'the session is playing' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Link Audio (Live 12.1+ and other Link Audio apps): audio channels shared
  // in the Link session. Needs Link on and an addon built with LinkAudio.
  const linkAudio = (run) => {
    if (!linkSession) return { ok: false, error: 'Link not enabled' };
    if (typeof linkSession.enableAudio !== 'function') return { ok: false, error: 'This build has no Link Audio' };
    try {
      return run(linkSession);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  };
  ipcMain.handle('link_audio_enable', (_, args) => linkAudio((link) => {
    link.enableAudio(args?.on !== false);
    return { ok: true, enabled: link.isAudioEnabled() };
  }));
  ipcMain.handle('link_audio_channels', () => linkAudio((link) => ({
    ok: true, enabled: link.isAudioEnabled(), channels: link.isAudioEnabled() ? link.audioChannels() : [],
  })));
  ipcMain.handle('link_audio_subscribe', (_, args) => linkAudio((link) => ({ ok: !!link.subscribeAudio(String(args?.id ?? '')) })));
  ipcMain.handle('link_audio_unsubscribe', (_, args) => linkAudio((link) => {
    link.unsubscribeAudio(String(args?.id ?? ''));
    return { ok: true };
  }));
  ipcMain.handle('link_audio_read', (_, args) => linkAudio((link) => {
    const read = link.readAudio(String(args?.id ?? ''), Math.max(0, Math.min(65536, Number(args?.maxFrames) || 4096)));
    return read ? { ok: true, ...read } : { ok: false, error: 'not listening' };
  }));
  ipcMain.handle('link_audio_publish', (_, args) => linkAudio((link) => ({ ok: !!link.publishAudio(String(args?.name || 'Ghost Arcade').slice(0, 256)) })));
  ipcMain.handle('link_audio_unpublish', () => linkAudio((link) => {
    link.unpublishAudio();
    return { ok: true };
  }));
  ipcMain.handle('link_audio_write', (_, args) => linkAudio((link) => {
    const samples = args?.samples;
    if (!(samples instanceof Float32Array)) return { ok: false, error: 'samples must be a Float32Array' };
    const beat = Number(args?.beat);
    const sent = Number.isFinite(beat)
      ? link.writeAudio(samples, Number(args?.channels) || 2, Number(args?.sampleRate) || 48000, beat)
      : link.writeAudio(samples, Number(args?.channels) || 2, Number(args?.sampleRate) || 48000);
    return { ok: true, sent: !!sent };
  }));

  ipcMain.handle('ndi_available', () => {
    const a = loadNdiAddon();
    return {
      ...getNdiLoadStatus(),
      available: !!a,
    };
  });
  ipcMain.handle('ndi_create_sender', (_, { name }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false, error: 'NDI not available' };
    try {
      a.createSender({ name });
      ndiSenders.add(name);
      return { ok: true, name };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_destroy_sender', (_, { name }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    try {
      a.destroySender({ name });
      ndiSenders.delete(name);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_send_image', (_, { name, data, width, height }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    try {
      // data arrives as Buffer (Node automatically deserializes
      // structured-cloned Uint8Array). Addon expects Buffer<uint8_t>.
      a.sendImage({ name, data, width, height });
      return { ok: true };
    } catch (err) {
      // Log only periodically — a broken sender can spam at frame
      // rate. The renderer handles its own back-pressure via the
      // per-slice in-flight guard.
      return { ok: false, error: String(err.message || err) };
    }
  });
  // Receiver side — discovery + per-source frame pulls. The renderer
  // calls ndi_find_sources on an interval (1-2s) to update the UI
  // list; ndi_receive_frame is polled per-frame for any source the
  // user has bound to a clip.
  ipcMain.handle('ndi_find_sources', () => {
    const a = loadNdiAddon();
    if (!a) return [];
    try { return a.findSources(); }
    catch (err) { console.error('[NDI] findSources:', err.message); return []; }
  });
  // The addon keeps one receiver per source name, and creating one again
  // replaces it. The Media Tray and the Canvas each open the source they
  // show, so the receiver is shared: a second open joins it, and only the
  // last close stops it. Otherwise the second open closed the first's
  // shared texture and either one closing stopped the picture for both.
  ipcMain.handle('ndi_create_receiver', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false, error: 'NDI not available' };
    const users = ndiReceivers.get(sourceName) ?? 0;
    if (users > 0) {
      ndiReceivers.set(sourceName, users + 1);
      return { ok: true };
    }
    try {
      a.createReceiver({ sourceName });
      ndiReceivers.set(sourceName, 1);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('ndi_destroy_receiver', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return { ok: false };
    const users = ndiReceivers.get(sourceName) ?? 0;
    if (users > 1) {
      ndiReceivers.set(sourceName, users - 1);
      return { ok: true };
    }
    try {
      a.destroyReceiver({ sourceName });
      ndiReceivers.delete(sourceName);
      return { ok: true };
    } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
  ipcMain.handle('ndi_receive_frame', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a) return null;
    try { return a.receiveFrame({ sourceName }) || null; }
    catch (err) { return null; }
  });
  ipcMain.handle('ndi_receive_texture_info', (_, { sourceName }) => {
    const a = loadNdiAddon();
    if (!a || typeof a.receiveTextureInfo !== 'function') return null;
    try {
      const info = a.receiveTextureInfo({ sourceName });
      if (!info || !info.available) return null;
      // macOS hands back the IOSurface id as bytes. Windows hands back the
      // shared texture's HANDLE in this process as a decimal string, which
      // becomes the same 8-byte buffer the camera addon gives, so it is
      // duplicated into the render core like any other DXGI frame.
      const handle = normalizeSharedTextureHandle(info.handle) ?? integerHandleBuffer(info.handle);
      const handlePayload = sharedTextureHandlePayload(handle);
      if (!handlePayload) return null;
      const platform = String(info.platform || (isMac ? 'iosurface' : 'dxgi'));
      const format = Number(info.format);
      return {
        available: true,
        platform,
        senderName: String(info.senderName || sourceName || ''),
        width: Number(info.width || 0),
        height: Number(info.height || 0),
        // DXGI_FORMAT_B8G8R8A8_UNORM is 87; the Windows addon names it instead.
        format: Number.isFinite(format) && format > 0 ? format : (platform === 'dxgi' ? 87 : 80),
        frame: Number(info.frame || 0),
        updated: true,
        isNewFrame: true,
        handle: handlePayload.handle,
        handleEncoding: handlePayload.handleEncoding,
        handleByteLength: handlePayload.handleByteLength,
      };
    } catch (err) {
      return null;
    }
  });
  // Composite NDI output — pump the native renderer's full-frame
  // composite over NDI (macOS IOSurface CPU tap; see startNdiOutputPump).
  ipcMain.handle('ndi_output_start', async (_, args) => {
    try {
      const result = await startNdiOutput(args || {});
      if (!result.ok) ndiOutputPumpLastError = result.reason || 'Could not start NDI output';
      return result;
    } catch (err) {
      ndiOutputPumpLastError = String(err?.message || err);
      return { ok: false, active: false, reason: ndiOutputPumpLastError };
    }
  });
  ipcMain.handle('ndi_output_stop', () => {
    try { stopNdiOutput(); return { ok: true, active: false }; }
    catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('ndi_output_status', async () => {
    try { return await ndiOutputStatus(); }
    catch (err) { return { available: false, active: false, reason: String(err?.message || err) }; }
  });

  // Restart the app. Used when toggling experimental flags
  // (editorWebGPU, etc.) that change which renderer path the
  // process boots into — those decisions are made at startup so
  // changing them mid-run leaves the UI in a half-broken state.
  // app.relaunch schedules a fresh process for after exit;
  // app.exit(0) kills the current one without running quit handlers
  // (avoids "are you sure?" dialogs / save prompts hanging the relaunch).
  // The editor's answer to app-quit-requested (see quit-guard.cjs).
  ipcMain.handle('app_quit_ack', () => { quitGuard.acknowledged(); });
  ipcMain.handle('app_quit_proceed', () => { quitGuard.proceed(); });
  ipcMain.handle('app_quit_cancel', () => { codeUpdateRelaunch = false; quitGuard.cancel(); installMode.quitCalledOff(); });

  ipcMain.handle('app_relaunch', () => {
    console.log('[IPC] app_relaunch — restarting');
    app.relaunch();
    app.exit(0);
  });

  // --- Spout (native addon — zero-copy GPU) ---
  ipcMain.handle('spout_is_available', () => {
    const addon = loadSpoutAddon();
    const available = addon !== null;
    console.log(`[IPC] spout_is_available (${textureShareLabel}):`, available, spoutAddonLoadError || '');
    return available;
  });

  // Return which texture sharing system is in use
  ipcMain.handle('texture_share_info', () => {
    loadSpoutAddon();
    return getTextureShareLoadStatus();
  });

  ipcMain.handle('spout_list_senders', () => {
    return listSpoutSenders();
  });

  ipcMain.handle('spout_start_sender', async (_, { name, width, height }) => {
    const requestedName = name || 'ghostArcade';

    // If sender is already active or being created, return existing state
    if ((spoutSendActive && (spoutOutput || coreTextureShareActive)) || spoutSendCreating) {
      console.log('[IPC] spout_start_sender: already active/creating, skipping');
      return {
        success: true,
        name: spoutSendName,
        width: width || 1920,
        height: height || 1080,
        mode: getTextureShareSenderMode(),
        cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      };
    }

    console.log('[IPC] spout_start_sender:', { name: requestedName, width, height });
    spoutSendCreating = true;
    const targetWidth = width || 1920;
    const targetHeight = height || 1080;
    if (await startCoreTextureShare(requestedName)) {
      spoutSendActive = true;
      spoutSendName = requestedName;
      spoutSendW = targetWidth;
      spoutSendH = targetHeight;
      spoutSendCreating = false;
      const result = {
        success: true,
        name: requestedName,
        width: targetWidth,
        height: targetHeight,
        mode: getTextureShareSenderMode(),
        cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      };
      console.log('[IPC] spout_start_sender result:', JSON.stringify(result));
      return result;
    }
    const nativeOutputShare = await canPublishNativeOutputTextureShare();
    const ok = createSpoutSender(requestedName, targetWidth, targetHeight, {
      startOsr: !nativeOutputShare.ok,
    });
    if (ok && nativeOutputShare.ok) {
      const nativePumpStarted = startNativeOutputTextureSharePump(nativeOutputShare.texture);
      if (!nativePumpStarted) {
        console.warn(`[${textureShareLabel} Native] native output pump could not start; falling back to OSR texture share`);
        createSpoutOsrWindow(targetWidth, targetHeight);
        startNativeOutputTextureSharePromotion('native-pump-start-failed');
      }
    } else if (nativeOutputShare.reason) {
      console.log(`[${textureShareLabel} Native] using OSR texture share: ${nativeOutputShare.reason}`);
      if (ok) {
        startNativeOutputTextureSharePromotion(nativeOutputShare.reason);
      }
    }
    spoutSendCreating = false;
    const result = {
      success: ok,
      name: spoutSendName,
      width: targetWidth,
      height: targetHeight,
      mode: getTextureShareSenderMode(),
      cpuFallbackAllowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
    };
    console.log('[IPC] spout_start_sender result:', JSON.stringify(result));
    return result;
  });

  ipcMain.handle('spout_stop_sender', () => {
    console.log('[IPC] spout_stop_sender');
    stopSpoutSender();
    return { success: true };
  });

  // CPU path: renderer sends pixel data via IPC for SpoutDX to share
  let spoutDiagCount = 0;
  let spoutSendCallCount = 0;
  ipcMain.handle('spout_send_image', (_, args) => {
    // Unconditional first-call log so we can tell whether the renderer is
    // actually invoking this IPC at all. If this never prints while the
    // sender is supposedly active, the renderer's send-gate isn't firing
    // the invoke() call (store/flag issue, not a native issue).
    if (spoutSendCallCount < 3) {
      console.log(`[IPC] spout_send_image call #${spoutSendCallCount} — spoutSendActive=${spoutSendActive} spoutOutput=${!!spoutOutput} osrActive=${osrActive} nativeOutput=${nativeOutputTextureShareActive}`);
      spoutSendCallCount++;
    }

    if (coreTextureShareActive) return true;
    if (!spoutSendActive || !spoutOutput) return false;

    // When OSR zero-copy is active, reject CPU readPixels frames —
    // they would stomp on the Spout sender with different resolution/timing
    if (osrActive || nativeOutputTextureShareActive) return true;

    if (!ALLOW_CPU_TEXTURE_SHARE_FALLBACK) {
      if (!spoutCpuFallbackWarned) {
        spoutCpuFallbackWarned = true;
        console.warn(`[${textureShareLabel}] CPU sendImage rejected — zero-copy is required. Set GA_ALLOW_CPU_TEXTURE_SHARE_FALLBACK=1 or pass --allow-cpu-texture-share to enable the legacy compatibility path for testing.`);
      }
      return false;
    }

    // Validate argument shape before passing to the N-API addon. Malformed
    // args (e.g., a bug in the renderer sending a number instead of a
    // TypedArray) can crash the native binding. Return false on bad input
    // so the renderer's frame-drop counter increments instead of the main
    // process dying.
    if (!args || typeof args !== 'object') return false;
    const { data, width, height } = args;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) return false;
    if (!data || typeof data.length !== 'number' || data.length === 0) return false;

    try {
      // Diagnostic: first 3 frames only
      if (spoutDiagCount < 3) {
        let nonZero = 0;
        const checkLen = Math.min(data.length || 0, 400);
        for (let i = 0; i < checkLen; i++) {
          if (data[i] !== 0) nonZero++;
        }
        console.log(`[${textureShareLabel}] DIAG frame ${spoutDiagCount}: ${width}x${height}, ${data.length} bytes, nonZero=${nonZero}/${checkLen}`);
        spoutDiagCount++;
      }

      // Pass data directly to addon — N-API accepts both Buffer and Uint8Array
      const ok = spoutOutput.sendImage(data, width, height);

      spoutFrameCount++;
      const now = Date.now();
      if (now - spoutLastLogTime > 5000) {
        const elapsed = (now - spoutLastLogTime) / 1000;
        const fps = spoutFrameCount / elapsed;
        console.log(`[${textureShareLabel}] SendImage ${width}x${height} @ ${fps.toFixed(1)} fps`);
        spoutFrameCount = 0;
        spoutLastLogTime = now;
      }

      return ok;
    } catch (err) {
      console.error(`[${textureShareLabel}] send_image error:`, err.message);
      return false;
    }
  });

  ipcMain.handle('spout_start_receiver', (_, { senderName }) => {
    console.log('[IPC] spout_start_receiver:', senderName);
    try {
      const result = startSpoutReceiver(senderName);
      console.log('[IPC] spout_start_receiver result:', JSON.stringify(result));
      return result;
    } catch (err) {
      console.error('[IPC] spout_start_receiver error:', err.message);
      return { connected: false, error: err.message };
    }
  });

  ipcMain.handle('spout_stop_receiver', (_, { senderName }) => {
    stopSpoutReceiver();
    return { success: true };
  });

  let recvFrameLogCount = 0;
  let recvFrameTotal = 0;
  let recvFrameSuccess = 0;
  let recvFrameNull = 0;
  let recvLastLogTime = Date.now();

  ipcMain.handle('spout_receive_frame', () => {
    recvFrameTotal++;

    if (!spoutReceiver) {
      if (recvFrameLogCount < 3) {
        console.log('[IPC] spout_receive_frame: no receiver');
        recvFrameLogCount++;
      }
      return null;
    }
    try {
      const frame = spoutReceiver.receiveImage();
      if (!frame) {
        recvFrameNull++;
        const now = Date.now();
        if (now - recvLastLogTime > 5000) {
          const elapsed = (now - recvLastLogTime) / 1000;
          const fps = recvFrameSuccess / elapsed;
          console.log(`[${textureShareLabel} Recv] ${fps.toFixed(1)} fps (${recvFrameSuccess} ok / ${recvFrameNull} null)`);
          recvLastLogTime = now;
          recvFrameNull = 0;
          recvFrameTotal = 0;
          recvFrameSuccess = 0;
        }
        return null;
      }
      const w = spoutReceiver.getWidth();
      const h = spoutReceiver.getHeight();
      recvFrameSuccess++;

      // Log FPS every 5 seconds for successful frames too
      const now = Date.now();
      if (now - recvLastLogTime > 5000) {
        const elapsed = (now - recvLastLogTime) / 1000;
        const fps = recvFrameSuccess / elapsed;
        console.log(`[${textureShareLabel} Recv] ${w}x${h} @ ${fps.toFixed(1)} fps`);
        recvLastLogTime = now;
        recvFrameNull = 0;
        recvFrameTotal = 0;
        recvFrameSuccess = 0;
      }

      return {
        data: frame,
        width: w,
        height: h,
      };
    } catch (err) {
      console.error('[IPC] spout_receive_frame error:', err.message);
      return null;
    }
  });

  ipcMain.handle('spout_receive_texture_info', () => {
    try {
      return receiveSpoutTextureInfo();
    } catch (err) {
      console.error('[IPC] spout_receive_texture_info error:', err.message);
      return {
        available: false,
        platform: textureSharePlatform,
        label: textureShareLabel,
        reason: err.message || 'texture-info-error',
        senderName: spoutReceiverName,
      };
    }
  });

  ipcMain.handle('spout_get_status', () => {
    return {
      sender_active: spoutSendActive,
      sender_name: spoutSendName,
      sender_mode: getTextureShareSenderMode(),
      osr_active: osrActive,
      osr_failure_reason: osrFailureReason,
      native_output_active: nativeOutputTextureShareActive || coreTextureShareActive,
      native_output_publisher: coreTextureShareActive ? 'core' : nativeOutputTextureShareActive ? 'addon' : null,
      native_output_waiting_for_frame: nativeOutputTextureShareWaitingForFrame,
      native_output_last_published_frame: nativeOutputTextureShareLastPublishedFrame,
      native_output_pending_promotion: nativeOutputTextureSharePromoteTimer !== null,
      native_output_promotion_attempts: nativeOutputTextureSharePromoteAttempts,
      native_output_promotion_reason: nativeOutputTextureSharePromotionReason,
      native_output_failures: nativeOutputTextureShareFailCount,
      cpu_fallback_allowed: ALLOW_CPU_TEXTURE_SHARE_FALLBACK,
      receiver_active: spoutReceiver !== null,
      receiver_texture_info_available:
        spoutReceiver !== null && typeof spoutReceiver.receiveTextureInfo === 'function',
      receiver_texture_info_supported: getReceiverTextureInfoSupport(spoutAddon),
      receivers: [],
      atlas_active: atlasState.active || coreSliceSendersActive,
      atlas_sender_count: coreSliceSendersActive
        ? (Array.isArray(coreSliceSendersState?.slices) ? coreSliceSendersState.slices.length : 0)
        : atlasState.layout?.tiles?.length ?? 0,
      // Who publishes the Screen senders: the render core, or the hidden
      // slice-atlas window.
      slice_senders_publisher: coreSliceSendersActive ? 'core' : atlasState.active ? 'atlas' : null,
    };
  });

  // --- Multi-slice zero-copy atlas ---
  // The slice-atlas OSR window publishes its packed layout here whenever
  // it changes: (re)configure the per-name native senders and resize the
  // atlas OSR window to the new atlas dimensions.
  ipcMain.handle('texshare_atlas_layout', (_, layout) => {
    atlasState.layout = layout && typeof layout === 'object' ? layout : null;
    const n = atlasState.layout?.tiles?.length ?? 0;
    if (n !== atlasState.lastLoggedCount) {
      atlasState.lastLoggedCount = n;
      console.log(`[Atlas] layout: ${n} sender tile(s), atlas ${layout?.atlasW || 0}x${layout?.atlasH || 0}${layout?.overflow ? ' (OVERFLOW)' : ''}`);
    }

    if (atlasOutput) {
      configureAtlasSenders(atlasState.layout);
    }
    if (atlasOsrWindow && !atlasOsrWindow.isDestroyed() && n > 0) {
      const w = clampAtlasDim(atlasState.layout?.atlasW, 0);
      const h = clampAtlasDim(atlasState.layout?.atlasH, 0);
      if (w > 0 && h > 0) {
        try {
          const [curW, curH] = atlasOsrWindow.getSize();
          if (curW !== w || curH !== h) {
            atlasOsrWindow.setSize(w, h);
            console.log(`[Atlas OSR] Resized to ${w}x${h}`);
          }
          atlasOsrWindow.webContents.invalidate?.();
        } catch (err) {
          console.error('[Atlas OSR] resize failed:', err?.message || err);
        }
      }
    }
    return { ok: true };
  });

  // Editor lifecycle: start/stop the atlas fan-out from the sender-slice
  // set in Canvas.svelte (≥1 Spout/Syphon sender slice → start).
  // `core: true` when the editor renders with the core: the core then
  // publishes the senders itself where it can (startSliceSenders).
  ipcMain.handle('texshare_start_atlas', (_, options) => {
    return startSliceSenders({ core: options?.core === true });
  });

  ipcMain.handle('texshare_stop_atlas', () => {
    stopSliceSenders('stopped');
    return true;
  });

  // --- OSR zero-copy lifecycle ---
  ipcMain.handle('spout_osr_ready', () => {
    console.log(`[${textureShareLabel} OSR] Renderer reports ready`);
    osrActive = true;
    osrFailureReason = null;
    osrLastLogTime = Date.now();
    osrFrameCount = 0;
    startOsrPaintPump();
    startOsrWatchdog();
    // Notify main window to disable readPixels
    notifyMainWindowOsrStatus(true, 'ready');
    return true;
  });

  ipcMain.handle('spout_osr_resize', (_, args) => {
    if (!args || typeof args !== 'object') return;
    const { width, height } = args;
    // Clamp to sane bounds — negative values or absurd sizes would throw or
    // hose the GPU-process's framebuffer allocator. Mirror the clamping
    // createOutputWindow applies (320..8192).
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const w = Math.max(320, Math.min(8192, Math.round(width)));
    const h = Math.max(180, Math.min(8192, Math.round(height)));
    if (spoutOsrWindow && !spoutOsrWindow.isDestroyed()) {
      try {
        spoutOsrWindow.setSize(w, h);
        spoutSendW = w;
        spoutSendH = h;
        spoutOsrWindow.webContents.invalidate?.();
        console.log(`[${textureShareLabel} OSR] Resized to ${w}x${h}`);
      } catch (err) {
        console.error(`[${textureShareLabel} OSR] resize failed:`, err?.message || err);
      }
    }
  });

  // --- Output window ---
  // Fallback output transports. Native Rust/wgpu output is opened through
  // the native_renderer_* bridge before the renderer calls this IPC. If
  // native output is disabled or unavailable, the renderer passes:
  //   - `experimentalZeroCopy` → OutputSharedTextureDisplayApp
  //     (WebGPU + GPUExternalTexture fallback).
  //   - `experimentalWebRTC` → OutputDisplayApp (legacy same-process
  //     WebRTC peer, kept as a debugging escape hatch).
  // Fallback precedence here is zero-copy > WebRTC > legacy.
  ipcMain.handle('create_output_window', (_, { width, height, x, y, fullscreen, displayId, experimentalWebRTC, experimentalZeroCopy }) => {
    createOutputWindow(width, height, x, y, fullscreen, displayId, !!experimentalWebRTC, !!experimentalZeroCopy);
  });

  // ── Core output straight into the sim windows (zero copy) ──────────
  // Stage Sim and Map Sim ask for the core's output texture; it is
  // imported here and handed to the window's GPU process, so the sims
  // sample the very surface the core renders into (no readback, no
  // JPEG). The handle is stable across frames; the sims ask again every
  // couple of seconds and only get a new texture when the core replaced
  // it (resize, restart). Anything that fails returns a reason and the
  // sim keeps the readback mirror.
  ipcMain.handle('sim_shared_texture_attach', async (event, args = {}) => attachSimSharedTexture(event.sender, args));

  // ── Stage 3D pop-out window ────────────────────────────────────────
  // Opens the 3D Stage Designer in its own BrowserWindow so the editor
  // stays free for live performance. Idempotent — calling while the
  // window is already open just brings it to the front. The renderer
  // shape inside is identical to a regular full editor (mounts Canvas +
  // Stage3DDesigner with state-sync over BroadcastChannel), so visuals
  // flowing through the editor's layers appear on the LED-screen meshes.
  ipcMain.handle('open_stage3d_window', (_event, args = {}) => {
    if (stage3dWindow && !stage3dWindow.isDestroyed()) {
      revealSimWindow(stage3dWindow);
      return { alreadyOpen: true };
    }
    createStage3DWindow(args?.displayId ?? null, args?.explicit === true);
    return { alreadyOpen: false };
  });

  // The renderer pings this when the user clicks the in-app close
  // button so we can dispose the window from the main process side
  // (renderer-initiated `window.close()` doesn't always fire on macOS).
  // The Stage Sim page reports while a recording or reel runs or saves.
  ipcMain.handle('stage3d_capture_state', (event, args = {}) => {
    if (stage3dWindow && !stage3dWindow.isDestroyed() && event.sender === stage3dWindow.webContents) {
      stage3dCaptureBusy = args?.busy === true;
    }
    return { ok: true };
  });

  ipcMain.handle('stage3d_window_closing', () => {
    if (stage3dWindow && !stage3dWindow.isDestroyed()) {
      stage3dWindow.close();
    }
  });

  ipcMain.handle('stage3d_set_fullscreen', (_, { fullScreen } = {}) => {
    if (!stage3dWindow || stage3dWindow.isDestroyed()) {
      return { ok: false, fullScreen: false, error: 'Stage 3D window is not open' };
    }
    const next = !!fullScreen;
    stage3dWindow.setFullScreen(next);
    publishStage3DFullscreenState(next);
    return { ok: true, fullScreen: next };
  });

  ipcMain.handle('stage3d_get_fullscreen', () => ({
    ok: !!(stage3dWindow && !stage3dWindow.isDestroyed()),
    fullScreen: !!(stage3dWindow && !stage3dWindow.isDestroyed() && stage3dWindow.isFullScreen()),
  }));

  // ── Projection Simulator pop-out window ───────────────────────────
  // Same performer workflow as Stage 3D: keep the editor/mapping UI
  // available while the 3D simulation lives on another monitor.
  ipcMain.handle('open_projection_sim_window', (_event, args = {}) => {
    if (projectionSimWindow && !projectionSimWindow.isDestroyed()) {
      revealSimWindow(projectionSimWindow);
      return { alreadyOpen: true };
    }
    createProjectionSimWindow(args?.displayId ?? null, args?.explicit === true);
    return { alreadyOpen: false };
  });

  ipcMain.handle('projection_sim_window_closing', () => {
    if (projectionSimWindow && !projectionSimWindow.isDestroyed()) {
      projectionSimWindow.close();
    }
  });

  ipcMain.handle('projection_sim_set_fullscreen', (_, { fullScreen } = {}) => {
    if (!projectionSimWindow || projectionSimWindow.isDestroyed()) {
      return { ok: false, fullScreen: false, error: 'Projection Simulator window is not open' };
    }
    const next = !!fullScreen;
    projectionSimWindow.setFullScreen(next);
    publishProjectionSimFullscreenState(next);
    return { ok: true, fullScreen: next };
  });

  ipcMain.handle('projection_sim_get_fullscreen', () => ({
    ok: !!(projectionSimWindow && !projectionSimWindow.isDestroyed()),
    fullScreen: !!(projectionSimWindow && !projectionSimWindow.isDestroyed() && projectionSimWindow.isFullScreen()),
  }));

  ipcMain.handle('projection_sim_is_open', () => projectionSimWindow !== null && !projectionSimWindow.isDestroyed());

  // ── Stage 3D state relay ──────────────────────────────────────────
  // BroadcastChannel between two Electron BrowserWindows is flaky on
  // some macOS configurations — Chromium's agent-cluster boundaries
  // don't always allow same-origin cross-window broadcast. We instead
  // route the editor's project JSON through the main process: the
  // editor pushes serialised project state, Stage 3D polls for it.
  //
  // Full/layout state and live VJ state are held separately. The Stage 3D
  // receiver asks for only the streams whose ticks changed, which keeps
  // live clip/fader updates from re-sending or re-importing the whole
  // project during performance.
  let stage3dRelayedFullState = null;
  let stage3dRelayedLiveState = null;
  let stage3dRelayedSceneState = null;
  let stage3dRelayedSettingsState = null;
  // Cumulative per-layer patches (corners/opacity/meshGrid), merged by
  // layer id so a slow poller still converges on the latest values.
  // Cleared whenever a new full lands — the full already carries them.
  let stage3dRelayedPatchState = {};
  let stage3dRelayFullTick = 0;
  let stage3dRelayLiveTick = 0;
  let stage3dRelaySceneTick = 0;
  let stage3dRelaySettingsTick = 0;
  let stage3dRelayPatchTick = 0;
  // The sims used to poll stage3d_get_state 20 times a second whether or not
  // anything changed; now they are told, once per burst of publishes.
  let stage3dRelayNotifyQueued = false;
  const notifyStage3DRelayChanged = () => {
    if (stage3dRelayNotifyQueued) return;
    stage3dRelayNotifyQueued = true;
    setImmediate(() => {
      stage3dRelayNotifyQueued = false;
      for (const win of [stage3dWindow, projectionSimWindow]) {
        if (win && !win.isDestroyed()) { try { win.webContents.send('stage3d-relay-changed'); } catch { /* closing */ } }
      }
    });
  };
  ipcMain.handle('stage3d_publish_state', (_, payload) => {
    notifyStage3DRelayChanged();
    const kind = payload && typeof payload === 'object' ? payload.kind : 'full';
    const state = payload && typeof payload === 'object' && 'state' in payload ? payload.state : payload;
    if (kind === 'live') {
      stage3dRelayedLiveState = state;
      stage3dRelayLiveTick++;
    } else if (kind === 'scene') {
      stage3dRelayedSceneState = state;
      stage3dRelaySceneTick++;
    } else if (kind === 'settings') {
      stage3dRelayedSettingsState = state;
      stage3dRelaySettingsTick++;
    } else if (kind === 'patch') {
      if (Array.isArray(state)) {
        for (const patch of state) {
          if (!patch || typeof patch.id !== 'string') continue;
          stage3dRelayedPatchState[patch.id] = { ...stage3dRelayedPatchState[patch.id], ...patch };
        }
        stage3dRelayPatchTick++;
      }
    } else {
      stage3dRelayedFullState = state;
      stage3dRelayFullTick++;
      stage3dRelayedPatchState = {};
      if (state?.vjClipLauncher) {
        stage3dRelayedLiveState = state.vjClipLauncher;
        stage3dRelayLiveTick++;
      }
      if (state?.stage3dScene) {
        stage3dRelayedSceneState = state.stage3dScene;
        stage3dRelaySceneTick++;
      }
      if (state?.settings) {
        stage3dRelayedSettingsState = state.settings;
        stage3dRelaySettingsTick++;
      }
    }
  });
  ipcMain.handle('stage3d_get_state', (_, cursor = {}) => ({
    full: cursor.fullTick === stage3dRelayFullTick ? null : stage3dRelayedFullState,
    fullTick: stage3dRelayFullTick,
    live: cursor.liveTick === stage3dRelayLiveTick ? null : stage3dRelayedLiveState,
    liveTick: stage3dRelayLiveTick,
    scene: cursor.sceneTick === stage3dRelaySceneTick ? null : stage3dRelayedSceneState,
    sceneTick: stage3dRelaySceneTick,
    settings: cursor.settingsTick === stage3dRelaySettingsTick ? null : stage3dRelayedSettingsState,
    settingsTick: stage3dRelaySettingsTick,
    patch: cursor.patchTick === stage3dRelayPatchTick ? null : Object.values(stage3dRelayedPatchState),
    patchTick: stage3dRelayPatchTick,
  }));
  ipcMain.handle('stage3d_is_open', () => stage3dWindow !== null && !stage3dWindow.isDestroyed());

  // Pre-stage placement config for the next WebGPU zero-copy output
  // window opening. Called by the editor renderer immediately before
  // `window.open('?mode=webgpu-display', ...)`. The setWindowOpenHandler
  // (in createMainWindow) reads + clears this on the next matching open.
  // Auto-clears after 5s if no open follows — prevents accidental
  // staleness across user clicks.
  ipcMain.handle('configure_next_output_window', (_, config) => {
    pendingOutputWindowConfig = config && typeof config === 'object' ? { ...config } : null;
    if (pendingOutputWindowConfigTimer) {
      clearTimeout(pendingOutputWindowConfigTimer);
      pendingOutputWindowConfigTimer = null;
    }
    if (pendingOutputWindowConfig) {
      pendingOutputWindowConfigTimer = setTimeout(() => {
        pendingOutputWindowConfig = null;
        pendingOutputWindowConfigTimer = null;
        console.log('[Output] pending config cleared (5s timeout)');
      }, 5000);
    }
    return true;
  });

  // Returns the NATIVE pixel resolution of the display the output window is
  // currently on (or the would-be target if no output window is open yet).
  // Used by the "Match Resolution" button — sets the project canvas to the
  // exact pixel dimensions of the projector / external monitor so there's
  // zero scaling between source and final output.
  ipcMain.handle('get_output_display_info', () => {
    const primary = screen.getPrimaryDisplay();
    let target;
    let isExternal = false;
    if (outputWindow && !outputWindow.isDestroyed()) {
      const bounds = outputWindow.getBounds();
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      target = screen.getDisplayNearestPoint({ x: Math.round(cx), y: Math.round(cy) });
    } else {
      target = screen.getAllDisplays().find(d => d.id !== primary.id) || primary;
    }
    isExternal = target.id !== primary.id;
    const nativeW = Math.round(target.bounds.width * target.scaleFactor);
    const nativeH = Math.round(target.bounds.height * target.scaleFactor);
    return {
      displayId: target.id,
      label: target.label || (isExternal ? 'External display' : 'Primary display'),
      isExternal,
      logicalWidth: target.bounds.width,
      logicalHeight: target.bounds.height,
      scaleFactor: target.scaleFactor,
      nativeWidth: nativeW,
      nativeHeight: nativeH,
    };
  });

  ipcMain.handle('close_output_window', () => {
    if (outputWindow) {
      outputWindow.close();
      outputWindow = null;
    }
  });

  // --- Display enumeration ---
  ipcMain.handle('get_displays', () => {
    const primary = screen.getPrimaryDisplay();
    const all = screen.getAllDisplays();
    // `label` is the OS's own name, possibly empty, for matching a display
    // again later; `name` is what the interface shows. A "Display <id>"
    // fallback must not be stored as the label: Windows renumbers the ids.
    return all.map(d => ({
      id: d.id,
      label: d.label || '',
      name: d.label || `Display ${d.id}`,
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      isPrimary: d.id === primary.id,
      scaleFactor: d.scaleFactor,
      // The laptop's own panel: Rig setup shows it as this computer and
      // never offers it as an output.
      internal: !!d.internal,
      refreshRate: Number.isFinite(d.displayFrequency) && d.displayFrequency > 0 ? Math.round(d.displayFrequency * 100) / 100 : undefined,
    }));
  });

  // Rig setup's Identify: a big number on every display a Screen can go to,
  // for a few seconds, before anything opens. Numbered left to right, skipping
  // the operator's own screen (the built-in panel, else the primary), the
  // same order the Rig setup map uses (src/lib/outputs/displayMap.ts).
  ipcMain.handle('identify_displays', (_event, args = {}) => {
    const ms = Math.max(1000, Math.min(10000, Math.round(Number(args?.ms) || 4000)));
    const all = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const control = all.find((d) => d.internal) || primary;
    const outputs = all
      .filter((d) => d.id !== control.id)
      .sort((a, b) => (a.bounds.x - b.bounds.x) || (a.bounds.y - b.bounds.y) || (a.id - b.id));
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    outputs.forEach((d, i) => {
      const win = new BrowserWindow({
        x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
        frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
        alwaysOnTop: true, focusable: false, skipTaskbar: true, resizable: false, movable: false, show: false,
        roundedCorners: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
      });
      win.setIgnoreMouseEvents(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      const w = Math.round(d.bounds.width * d.scaleFactor);
      const h = Math.round(d.bounds.height * d.scaleFactor);
      const label = d.label ? `${esc(d.label)} · ` : '';
      const html = '<!doctype html><html><body style="margin:0;height:100vh;display:grid;place-items:center;background:rgba(6,8,14,.84);color:#fff;font-family:system-ui,sans-serif">'
        + `<div style="text-align:center"><div style="font-size:46vh;font-weight:800;line-height:1;color:#5278ff">${i + 1}</div>`
        + `<div style="margin-top:2vh;font-size:3.6vh;opacity:.85">${label}${w} × ${h}</div></div></body></html>`;
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive(); });
      setTimeout(() => { if (!win.isDestroyed()) win.close(); }, ms);
    });
    return outputs.map((d, i) => ({ id: d.id, number: i + 1 }));
  });

  // ── screen_sources_list ─────────────────────────────────────────────
  // Enumerate every capturable surface on this machine — physical
  // displays AND open application windows — for the SRC tab's "Capture"
  // chooser modal. Returns a thumbnail (data URL, ~320×180) + display
  // name + the desktopCapturer source id, which the renderer then feeds
  // into navigator.mediaDevices.getUserMedia({
  //   video: { mandatory: { chromeMediaSource: 'desktop',
  //                          chromeMediaSourceId: <id> } } })
  // to start the actual capture stream.
  //
  // Why we don't go through getDisplayMedia() for this: the platform
  // picker on Windows shows nothing (no native picker pre-Win11 24H2),
  // and on macOS pre-15 Electron's setDisplayMediaRequestHandler doesn't
  // forward source choice from the renderer. Building our own picker on
  // top of desktopCapturer.getSources() is the only way to give Windows
  // users the "pick a Chrome window" UX that Zoom/Slack/OBS provide.
  //
  // The thumbnails are PNG-encoded data URLs; ~30-50 KB each. With a
  // typical 5-15 capturable surfaces this is a few hundred KB total —
  // fine to send across IPC once when the modal opens.
  function screenSourceListOptions(options) {
    const raw = options && typeof options === 'object' ? options : {};
    const requestedSize = raw.thumbnailSize && typeof raw.thumbnailSize === 'object'
      ? raw.thumbnailSize
      : {};
    const width = Number.isFinite(Number(requestedSize.width))
      ? Math.max(0, Math.min(640, Math.round(Number(requestedSize.width))))
      : 320;
    const height = Number.isFinite(Number(requestedSize.height))
      ? Math.max(0, Math.min(360, Math.round(Number(requestedSize.height))))
      : 180;
    const timeoutMs = Number.isFinite(Number(raw.timeoutMs))
      ? Math.max(500, Math.min(10000, Math.round(Number(raw.timeoutMs))))
      : 5000;
    return {
      thumbnailSize: { width, height },
      fetchWindowIcons: raw.fetchWindowIcons !== false,
      timeoutMs,
    };
  }

  async function withScreenSourceTimeout(promise, timeoutMs) {
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`desktopCapturer.getSources timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  ipcMain.handle('screen_sources_list', async (_event, options = {}) => {
    try {
      const opts = screenSourceListOptions(options);
      const sources = await withScreenSourceTimeout(desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: opts.thumbnailSize,
        fetchWindowIcons: opts.fetchWindowIcons,
      }), opts.timeoutMs);
      return sources.map(s => ({
        id: s.id,
        name: s.name,
        display_id: s.display_id || null,
        // s.thumbnail is a NativeImage; serialize as a PNG data URL so
        // the renderer can drop it straight into an <img src=...>.
        thumbnailDataUrl: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        // Window icons (only present for window sources, may be null).
        appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        // Coarse type hint so the UI can show a Display badge vs Window badge.
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      }));
    } catch (err) {
      console.error('[screen_sources_list] failed:', err);
      return [];
    }
  });

  ipcMain.handle('native_live_capture_available', () => {
    const addon = loadLiveCaptureAddon();
    if (!addon && coreCaptureSupported()) {
      return { available: true, webcam: true, capture: true, transport: 'core' };
    }
    if (!addon) return { available: false, error: liveCaptureAddonLoadError };
    try {
      return { ...addon.available(), addonPath: liveCaptureAddonLoadPath };
    } catch (err) {
      return { available: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_list_cameras', async () => {
    const addon = loadLiveCaptureAddon();
    if (!addon && coreCaptureSupported()) {
      const cameras = await nativeRendererBroker.invoke('native_renderer_live_capture_list_cameras', {}).catch(() => null);
      return Array.isArray(cameras) ? cameras : [];
    }
    if (!addon) return [];
    try { return addon.listCameras(); }
    catch (err) {
      console.error('[LiveCapture] Camera enumeration failed:', err?.message || err);
      return [];
    }
  });

  // Camera use in the page (hand, body and face tracking) goes through
  // getUserMedia, which on macOS hands back a live track that never delivers a
  // frame until the system permission has been asked for here.
  ipcMain.handle('camera_access_ensure', async () => {
    if (process.platform !== 'darwin') return { ok: true, status: 'granted' };
    let status = 'unknown';
    try { status = systemPreferences.getMediaAccessStatus('camera'); } catch {}
    if (status === 'granted') return { ok: true, status };
    let granted = false;
    try { granted = await systemPreferences.askForMediaAccess('camera'); }
    catch (err) { console.warn('[Camera] askForMediaAccess threw:', err?.message || err); }
    console.log(`[Camera] permission was ${status}, after request: ${granted ? 'granted' : 'denied'}`);
    return { ok: granted, status: granted ? 'granted' : 'denied' };
  });

  ipcMain.handle('native_live_capture_start_camera', async (_event, args = {}) => {
    const addon = loadLiveCaptureAddon();
    if (!addon && !coreCaptureSupported()) return { ok: false, error: liveCaptureAddonLoadError || 'native capture unavailable' };
    // Ask through Electron before handing off to the addon. Capture moved
    // into the main process (AVFoundation) where a raw
    // requestAccessForMediaType can stall without ever drawing the TCC
    // prompt; Electron's request goes through Chromium's permission
    // plumbing, which reliably shows it. Without this the addon returns
    // success and then silently never produces a frame.
    if (process.platform === 'darwin') {
      const status = systemPreferences.getMediaAccessStatus('camera');
      console.log(`[LiveCapture] camera permission status: ${status}`);
      if (status !== 'granted') {
        let granted = false;
        try { granted = await systemPreferences.askForMediaAccess('camera'); }
        catch (err) { console.warn('[LiveCapture] askForMediaAccess threw:', err?.message || err); }
        console.log(`[LiveCapture] camera permission after request: ${granted ? 'granted' : 'denied'}`);
        if (!granted) {
          return {
            ok: false,
            error: 'Camera access was not granted. Enable it in System Settings › Privacy & Security › Camera.',
          };
        }
      }
    } else if (process.platform === 'win32') {
      // Windows blocks camera access for desktop apps behind a privacy
      // setting, and enumeration is not gated by it: cameras list fine and
      // then starting one fails. Without this the failure surfaced as
      // "camera did not start", which does not tell anyone what to change.
      //
      // There is no programmatic prompt on Windows -- askForMediaAccess is
      // macOS-only -- so the most that can be done is name the setting.
      //
      // Only an explicit refusal is treated as fatal. getMediaAccessStatus
      // returns 'granted' for every media type on older Windows and can
      // report 'not-determined' or 'unknown' on setups where capture works,
      // so failing on anything but denied/restricted would block working
      // machines to make a message nicer.
      let status = 'unknown';
      try { status = systemPreferences.getMediaAccessStatus('camera'); }
      catch (err) { console.warn('[LiveCapture] getMediaAccessStatus threw:', err?.message || err); }
      console.log(`[LiveCapture] camera permission status: ${status}`);
      if (status === 'denied' || status === 'restricted') {
        return {
          ok: false,
          error: 'Windows is blocking camera access for desktop apps. Enable it in '
            + 'Settings > Privacy & security > Camera, including "Let desktop apps access your camera".',
        };
      }
    }
    try {
      const sessionId = String(args.sessionId || '');
      const deviceId = String(args.deviceId || '');
      const adapterArgs = await liveCaptureAdapterArgs(addon);
      const startAddon = (captureAddon) => captureAddon.startCamera({ sessionId, deviceId, ...adapterArgs });
      if (await startCoreCapture(sessionId, { kind: 'camera', device_id: deviceId }, startAddon)) {
        return { ok: true, error: null, owner: 'core' };
      }
      if (!addon) return { ok: false, error: liveCaptureAddonLoadError || 'native capture unavailable' };
      const ok = !!startAddon(addon);
      if (ok) logLiveCaptureSessionAdapter(addon, sessionId, 'camera');
      return { ok, error: ok ? null : 'camera did not start' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_start_screen', async (_event, args = {}) => {
    const addon = loadLiveCaptureAddon();
    if (!addon && !coreCaptureSupported()) return { ok: false, error: liveCaptureAddonLoadError || 'native capture unavailable' };
    try {
      const adapterArgs = await liveCaptureAdapterArgs(addon);
      // Chromium's `display_id` (from desktopCapturer.getSources) is Chromium's
      // internal Display ID — NOT a DXGI IDXGIOutput index. Resolve it to
      // physical bounds so the addon can match by DesktopCoordinates. On macOS
      // the addon ignores these extra fields and continues to use `sourceId`.
      const displayId = String(args.displayId || '');
      let bounds = null;
      if (displayId) {
        const displays = screen.getAllDisplays();
        const match = displays.find(d => String(d.id) === displayId);
        if (match) {
          const b = match.bounds;
          bounds = { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
        }
      }
      const sessionId = String(args.sessionId || '');
      const sourceId = String(args.sourceId || '');
      const kind = args.kind === 'screen' ? 'screen' : 'window';
      const startAddon = (captureAddon) => captureAddon.startScreen({
        sessionId,
        sourceId,
        displayId,
        kind,
        boundsLeft: bounds?.left ?? 0,
        boundsTop: bounds?.top ?? 0,
        boundsRight: bounds?.right ?? 0,
        boundsBottom: bounds?.bottom ?? 0,
        hasBounds: !!bounds,
        ...adapterArgs,
      });
      if (await startCoreCapture(sessionId, { kind, source_id: sourceId, display_id: displayId }, startAddon)) {
        return { ok: true, error: null, owner: 'core' };
      }
      if (!addon) return { ok: false, error: liveCaptureAddonLoadError || 'native capture unavailable' };
      const ok = !!startAddon(addon);
      if (ok) logLiveCaptureSessionAdapter(addon, sessionId, 'screen capture');
      return { ok, error: ok ? null : 'screen capture did not start' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('native_live_capture_stop', (_event, args = {}) => {
    if (stopCoreCapture(String(args.sessionId || ''))) return { ok: true };
    const addon = loadLiveCaptureAddon();
    if (!addon) return { ok: false };
    try { return { ok: !!addon.stop({ sessionId: String(args.sessionId || '') }) }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });

  ipcMain.handle('native_live_capture_texture_info', async (_event, args = {}) => {
    const coreSessionId = String(args.sessionId || '');
    if (coreCaptureSessions.has(coreSessionId)) {
      const info = await coreCaptureTextureInfo(coreSessionId, Number(args.sinceFrame));
      if (info) return info;
      // Fell back to the addon: answer from it below.
    }
    const addon = loadLiveCaptureAddon();
    if (!addon) return { available: false, reason: liveCaptureAddonLoadError || 'native capture unavailable' };
    try {
      const info = addon.receiveTextureInfo({ sessionId: String(args.sessionId || '') });
      if (!info || !info.available) return info || null;
      // The editor polls each live source; when it already has this frame
      // there is nothing to hand over (no handle copy, no upload).
      const sinceFrame = Number(args.sinceFrame);
      if (Number.isFinite(sinceFrame) && sinceFrame > 0 && Number(info.frame) === sinceFrame) {
        return { available: true, unchanged: true, frame: sinceFrame };
      }
      const handle = normalizeSharedTextureHandle(info.handle);
      const handlePayload = sharedTextureHandlePayload(handle);
      if (!handlePayload) return null;
      // Windows returns a DXGI shared-texture HANDLE; the core's
      // `import_dxgi_source_frame` rejects anything not tagged `dxgi`.
      // The addon reports its own platform via `available()`; fall back
      // to the OS if the addon omits it (older mac builds).
      const platform = info.platform || (isMac ? 'iosurface' : 'dxgi');
      return {
        available: true,
        platform,
        label: info.kind === 'webcam' ? 'Webcam' : 'Capture',
        width: Number(info.width || 0),
        height: Number(info.height || 0),
        format: Number(info.format || 80),
        frame: Number(info.frame || 0),
        updated: true,
        isNewFrame: true,
        handle: handlePayload.handle,
        handleEncoding: handlePayload.handleEncoding,
        handleByteLength: handlePayload.handleByteLength,
        // Windows: the adapter the frames live on, so the editor can tell a
        // frame the core cannot open because it is on the other GPU.
        ...(info.adapterLuid ? { adapterLuid: normalizeAdapterLuid(info.adapterLuid) || null, adapterName: String(info.adapterName || '') } : {}),
      };
    } catch (err) {
      return { available: false, reason: err?.message || String(err) };
    }
  });

  // --- Output fullscreen on external monitor ---
  // Same fallback flags as create_output_window. Native fullscreen output
  // is opened before this IPC path when the render core is available.
  ipcMain.handle('output_fullscreen_external', (_, args) => {
    const allDisplays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const external = allDisplays.find(d => d.id !== primary.id);
    const target = external || primary;
    const experimentalWebRTC = !!(args && args.experimentalWebRTC);
    const experimentalZeroCopy = !!(args && args.experimentalZeroCopy);

    createOutputWindow(target.bounds.width, target.bounds.height, target.bounds.x, target.bounds.y, true, target.id, experimentalWebRTC, experimentalZeroCopy);
    return { displayId: target.id, isExternal: !!external };
  });

  // --- Toggle output fullscreen ---
  ipcMain.handle('output_toggle_fullscreen', () => {
    if (outputWindow && !outputWindow.isDestroyed()) {
      const isFs = isOutputFullScreen(outputWindow);
      setOutputFullScreen(outputWindow, !isFs);
      outputWindow.setMenuBarVisibility(isFs);
      return !isFs;
    }
    return false;
  });

  // --- Set cursor visibility on output window ---
  ipcMain.handle('output_set_cursor', (_e, show) => {
    if (outputWindow && !outputWindow.isDestroyed()) {
      outputWindow.webContents.insertCSS(
        show ? 'html, body { cursor: default !important; }' : 'html, body { cursor: none !important; }'
      );
      return true;
    }
    return false;
  });

  // --- Per-slice multi-output windows (Phase 2) -------------------------
  //
  // Opens a borderless fullscreen BrowserWindow on a specific physical
  // display for one OutputSlice. When the render core presents the Screen
  // (macOS, Windows, and Linux with a capable core) the window only hosts
  // the native presentation layer: it loads electron/slice-host.html, a
  // static page that is transparent, closes on Esc and shows a short close
  // hint, with no app bundle, renderer or state-sync behind it. Without a
  // native presenter (Linux fallback) the window mounts SliceOutputApp via
  // `?mode=slice-display&sliceId=X`, which renders the slice itself.
  //
  // Multiple slice windows can be open simultaneously — one per slice
  // assigned `targetType: 'display'`. The `sliceWindows` Map keeps the
  // references so we can close/move them later without re-opening.

  /** The display a Screen asks for, or null when it is not connected. A
   *  Screen never falls back to another display: the primary one is usually
   *  the operator's own, and a fullscreen projector window would cover it. */
  function sliceTargetDisplay(displayId) {
    const id = typeof displayId === 'number' ? displayId
      : typeof displayId === 'string' && displayId.trim() !== '' ? Number(displayId) : NaN;
    if (!Number.isFinite(id)) return null;
    return screen.getAllDisplays().find(d => d.id === id) || null;
  }

  /** Open one Screen window. `useNative` is the core's answer, asked once
   *  per batch by output_open_screens; a single open asks it here. */
  async function openSliceWindow(args, presentation = {}) {
    const { sliceId, displayId } = args || {};
    if (!sliceId || typeof sliceId !== 'string') {
      return { ok: false, error: 'sliceId required' };
    }
    const target = sliceTargetDisplay(displayId);
    if (!target) return { ok: false, sliceId, error: 'Display not connected' };
    // Decide the presentation path before creating the window: a native
    // slice needs a transparent window (the layer sits under the page),
    // while the WebGL fallback needs opaque black so the desktop never
    // shows through before its first painted frame.
    const useNative = typeof presentation.useNative === 'boolean'
      ? presentation.useNative
      : await probeSliceNativeAvailable();
    if ((isMac || isWin) && !useNative) {
      return { ok: false, sliceId, error: 'Native Screen output is unavailable. Wait for the renderer to start, then open the screen again. No uncalibrated fallback output was opened.' };
    }
    if (useNative) sliceNativePending.add(sliceId);

    // Close any existing window for this slice — re-opening should
    // always present a fresh state to the operator.
    const existing = sliceWindows.get(sliceId);
    if (existing && !existing.isDestroyed()) {
      try { existing.close(); } catch {}
      sliceWindows.delete(sliceId);
    }

    const bounds = target.bounds;
    const win = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      title: `Ghost Arcade Output — slice ${sliceId}`,
      frame: false,
      // Placed on its display, then shown fullscreen, below
      // (showOnDisplayFullscreen); macOS makes it a projector instead
      // (enterSliceFullscreen).
      show: isMac,
      fullscreen: false,
      enableLargerThanScreen: isMac,
      autoHideMenuBar: true,
      skipTaskbar: false,
      // Transparent only when the core will present this slice natively —
      // the layer is parented under the page, the same underlay arrangement
      // the editor preview uses.
      backgroundColor: useNative ? '#00000000' : '#000000',
      transparent: useNative,
      hasShadow: false,
      // macOS gives a frameless window rounded corners and a thin light
      // edge, which showed as a white line along the top of every TV.
      roundedCorners: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        // The native host page draws nothing; only the fallback renders.
        webgl: !useNative,
        backgroundThrottling: false,
      },
    });
    win.setMenuBarVisibility(false);
    if (isMac) enterSliceFullscreen(win);
    else showOnDisplayFullscreen(win, target);
    // Claim the window for native presentation before the page loads.
    const attached = useNative && (process.platform === 'linux'
      ? await attachSliceNativeLayerLinux(sliceId, win)
      : attachSliceNativeLayer(sliceId, win));
    if (useNative && !attached) {
      sliceNativePending.delete(sliceId);
      win.destroy();
      return { ok: false, sliceId, error: 'Could not attach the native Screen presenter. Close and reopen the screen; if this persists, export diagnostics. Calibration was not bypassed.' };
    }

    if (useNative) {
      // The core draws this Screen into the layer under the page; the page
      // only has to stay transparent and close on Esc.
      win.loadFile(path.join(__dirname, 'slice-host.html'), { query: { sliceId } });
    } else {
      const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
      // The fallback window doesn't use the S4 WebGPU pilot (it runs the
      // legacy Three.js Canvas via state-sync). The webgpu-disable URL
      // flag keeps the capability probe from spinning up GPU resources
      // we don't need.
      const queryParts = [`mode=slice-display`, `sliceId=${encodeURIComponent(sliceId)}`, 'webgpu-disable=1'];
      if (useRendererDevServer()) {
        win.loadURL(`${devUrl}?${queryParts.join('&')}`);
      } else {
        win.loadFile(rendererIndexHtml(), { query: { mode: 'slice-display', sliceId, 'webgpu-disable': '1' } });
      }
    }

    sliceWindows.set(sliceId, win);
    // The presenter is sized in physical pixels; a resize or a move to a
    // display with another scale has to reach it.
    if (useNative && isWin) win.on('resize', refreshSliceNativeLayerRects);
    // Re-attach after load as a safety net; monitorAttach reuses the view
    // already registered under this name, so a second call is a no-op.
    win.webContents.once('did-finish-load', () => {
      if (useNative && !sliceNativeAttached.has(sliceId) && process.platform !== 'linux') attachSliceNativeLayer(sliceId, win);
    });
    win.on('closed', () => {
      // The layer is registered by slice id. A reopen closes the old window
      // after the new one has attached, so only the window that still owns
      // the slice (or a slice nobody reopened) may take the layer down.
      if (!sliceWindows.has(sliceId) || sliceWindows.get(sliceId) === win) {
        detachSliceNativeLayer(sliceId);
      }
      if (sliceWindows.get(sliceId) === win) sliceWindows.delete(sliceId);
    });

    return { ok: true, sliceId, displayId: target.id };
  }

  ipcMain.handle('output_open_slice_window', (_e, args) => openSliceWindow(args));

  // Open several Screens in one call: the core is asked once whether it can
  // present them, and every window is created and attached at once rather
  // than one IPC round trip (and one core probe) after another. The editor
  // sends the Screens' outputs to the core before calling, so the core
  // composites them while the windows come up.
  ipcMain.handle('output_open_screens', async (_e, args) => {
    const requested = Array.isArray(args?.screens) ? args.screens : [];
    const seen = new Set();
    const screens = [];
    for (const entry of requested) {
      const sliceId = typeof entry?.sliceId === 'string' ? entry.sliceId : '';
      if (!sliceId || seen.has(sliceId)) continue;
      seen.add(sliceId);
      screens.push({ sliceId, displayId: entry.displayId });
    }
    if (screens.length === 0) return { ok: true, results: [] };
    // A Screen whose display is gone fails on its own; the rest still open.
    const anyConnected = screens.some((entry) => sliceTargetDisplay(entry.displayId));
    const useNative = anyConnected ? await probeSliceNativeAvailable() : false;
    const results = await Promise.all(screens.map((entry) => openSliceWindow(entry, { useNative })
      .catch((err) => ({ ok: false, sliceId: entry.sliceId, error: err?.message || String(err) }))));
    return { ok: results.every((result) => result.ok), results };
  });

  ipcMain.handle('output_close_slice_window', (_e, args) => {
    const { sliceId } = args || {};
    if (!sliceId) return { ok: false, error: 'sliceId required' };
    const win = sliceWindows.get(sliceId);
    if (win && !win.isDestroyed()) {
      try { win.close(); } catch {}
    }
    sliceWindows.delete(sliceId);
    return { ok: true };
  });

  ipcMain.handle('output_list_slice_windows', () => {
    // Returns the currently-open slice window IDs. The renderer uses
    // this to render an "Open / Close" toggle state per slice without
    // having to track window state locally.
    return openSliceWindowIds();
  });


  // --- Show and focus main window ---
  ipcMain.handle('show_main_window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  ipcMain.handle('open_external_url', async (_, args) => {
    const rawUrl = typeof args === 'string' ? args : args?.url;
    try {
      const url = new URL(rawUrl);
      const isGhostArcade = url.hostname === 'ghostarcade.live' || url.hostname === 'www.ghostarcade.live';
      const isReleaseRepo = url.hostname === 'github.com' && url.pathname.startsWith('/riskcapital/ghost-arcade-releases/');
      // The sketch editor's learning links: the p5.js reference, The Nature
      // of Code and The Coding Train.
      const isLearning = ['p5js.org', 'natureofcode.com', 'thecodingtrain.com'].includes(url.hostname.replace(/^www\./, ''));
      // Mobile Control's "Get the iPhone app": this app's own App Store listing only.
      const isIphoneApp = url.hostname === 'apps.apple.com' && /^\/(?:[a-z]{2}\/)?app\/ghost-arcade\/id6783072881$/.test(url.pathname);
      if (url.protocol !== 'https:' || (!isGhostArcade && !isReleaseRepo && !isLearning && !isIphoneApp)) {
        throw new Error('URL is not allowed');
      }
      await shell.openExternal(url.toString());
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  // --- Project save dialog ---
  const projectMedia = require('./project-media.cjs');
  ipcMain.handle('inspect_video_import', async (_, args) => {
    const inputPath = assertAbsolutePath(args?.inputPath, 'input video path');
    if (!fs.statSync(inputPath).isFile()) throw new Error('Choose a video file.');
    return require('./video-import.cjs').inspectVideoForImport(resolveFfmpegPath(), inputPath);
  });
  /** Point a project's media at files that are there (see project-media.cjs). */
  async function prepareProjectContent(content, dir) {
    let data;
    try { data = JSON.parse(content); } catch { return { content, media: null }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { content, media: null };
    try {
      const media = await projectMedia.prepareProjectMediaForOpen(data, dir);
      // Files still in iCloud start downloading now, so they are here by
      // the time the show needs them (a read would otherwise stall on them).
      if (media.icloud?.length) {
        mediaLocate.requestIcloudDownloads(media.icloud);
        media.icloud = media.icloud.map((item) => item.name);
      }
      return { content: JSON.stringify(data, null, 2), media };
    } catch (err) {
      console.warn('[Main] Could not check project media:', err?.message || err);
      return { content, media: null };
    }
  }
  const mediaRequest = args => {
    if (typeof args?.json !== 'string') throw new Error('Project data is required.');
    const data = JSON.parse(args.json);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid project data.');
    const dir = args.projectPath ? path.dirname(assertAbsolutePath(args.projectPath, 'project path')) : undefined;
    return { data, dir };
  };
  ipcMain.handle('project_media_scan', async (_, args) => {
    const { data, dir } = mediaRequest(args);
    return projectMedia.scanProjectMedia(data, dir);
  });
  ipcMain.handle('project_media_relink', async (_, args) => {
    const { data, dir } = mediaRequest(args);
    const replacement = assertAbsolutePath(args.replacementPath, 'replacement file');
    // The replacement comes from the Locate dialog, which granted it; a path
    // the renderer made up does not become readable here.
    if (!pathGrants.canRead(replacement)) throw new Error('That file was not chosen in a file dialog.');
    await projectMedia.relinkProjectMedia(data, dir, args.id, replacement);
    // A moved media folder: every other missing file there comes back too
    // (media files only).
    const alsoFound = await projectMedia.relinkMissingInFolder(data, dir, path.dirname(replacement));
    for (const file of alsoFound) {
      if (MEDIA_EXTENSIONS.has(path.extname(file).toLowerCase())) pathGrants.registerPickedFile(file);
    }
    return { json: JSON.stringify(data), alsoFound: alsoFound.length };
  });
  // ── Project packages: the show and its media in one .zip ──
  // The zip's location comes from a save dialog shown here, never from the
  // renderer. Progress goes to the window that asked; one pack at a time.
  const projectPackage = require('./project-package.cjs');
  let packing = null;
  ipcMain.handle('export_project_package', async (event, args) => {
    if (packing) throw new Error('A package is already being written.');
    const { data, dir } = mediaRequest(args);
    const projectName = typeof args?.projectName === 'string' ? args.projectName.slice(0, 120) : 'Project';
    const safeName = projectName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Project';
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const picked = await dialog.showSaveDialog(win, {
      title: 'Export Package',
      defaultPath: path.join(dir || app.getPath('documents'), `${safeName}.zip`),
      filters: [{ name: 'Ghost Arcade Package', extensions: ['zip'] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    const outputPath = /\.zip$/i.test(picked.filePath) ? picked.filePath : `${picked.filePath}.zip`;
    const controller = new AbortController();
    packing = controller;
    let lastSent = 0;
    try {
      const result = await projectPackage.exportProjectPackage(data, dir, outputPath, {
        projectName: safeName,
        signal: controller.signal,
        onProgress: (progress) => {
          const now = Date.now();
          if (now - lastSent < 100 && progress.done < progress.total) return;
          lastSent = now;
          if (!event.sender.isDestroyed()) event.sender.send('project-package-progress', progress);
        },
      });
      return { canceled: false, ...result };
    } catch (error) {
      if (error?.code === 'cancelled') return { canceled: true };
      throw error;
    } finally {
      packing = null;
    }
  });
  ipcMain.handle('cancel_project_package', () => {
    packing?.abort();
    return { cancelling: !!packing };
  });
  // Pick a package and a place to unpack it; the project inside becomes
  // the one the renderer may open and save back to.
  ipcMain.handle('open_project_package', async (event, args) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    // A package already picked in File → Open (and so readable), or ask for one.
    const given = typeof args?.zipPath === 'string' ? path.normalize(args.zipPath) : '';
    const zip = given && /\.zip$/i.test(given) && path.isAbsolute(given) && pathGrants.canRead(given)
      ? { canceled: false, filePaths: [given] }
      : await dialog.showOpenDialog(win, {
        title: 'Open Package',
        properties: ['openFile'],
        filters: [{ name: 'Ghost Arcade Package', extensions: ['zip'] }],
      });
    if (zip.canceled || !zip.filePaths[0]) return { canceled: true };
    const where = await dialog.showOpenDialog(win, {
      title: 'Choose where to unpack the project',
      buttonLabel: 'Unpack Here',
      defaultPath: path.dirname(zip.filePaths[0]),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (where.canceled || !where.filePaths[0]) return { canceled: true };
    const { folder, projectPath } = await projectPackage.unpackProjectPackage(zip.filePaths[0], where.filePaths[0]);
    pathGrants.registerPickedFile(projectPath);
    pathGrants.allowWriteFile(projectPath);
    return { canceled: false, folder, projectPath };
  });
  ipcMain.handle('project_media_collect', async (_, args) => {
    const { data, dir } = mediaRequest(args);
    return projectMedia.collectProjectMedia(data, dir, assertAbsolutePath(args.outputPath, 'output path'));
  });

  // Which of these media files are still on disk. Only paths the renderer
  // may already read are answered, so this cannot be used to probe the disk.
  // A path the renderer cannot read (one from another computer, or never
  // granted) cannot play either, so it counts as missing. Its disk is not
  // looked at, so this still cannot probe for files.
  ipcMain.handle('media_files_status', async (_, args) => {
    const asked = Array.isArray(args?.paths) ? args.paths.filter((p) => typeof p === 'string') : [];
    const status = await mediaLocate.mediaFilesStatus(asked.filter((p) => pathGrants.canRead(p)));
    for (const p of asked) if (!(p in status)) status[p] = false;
    return status;
  });
  // Start iCloud downloads of media the project uses (see media-locate.cjs).
  // Only files the app may already read, and only on macOS.
  ipcMain.handle('media_icloud_download', async (_, args) => {
    const items = (Array.isArray(args?.items) ? args.items : [])
      .filter((item) => typeof item?.file === 'string' && pathGrants.canRead(item.file))
      .map((item) => ({ file: item.file, state: item.state === 'placeholder' ? 'placeholder' : 'dataless' }));
    return { started: mediaLocate.requestIcloudDownloads(items) };
  });
  // After one file was located, look beside it for these other names. The
  // located file must be one the user picked, and only files found are granted.
  ipcMain.handle('media_find_beside', async (_, args) => {
    const file = typeof args?.file === 'string' ? path.normalize(args.file) : '';
    if (!file || !path.isAbsolute(file) || !pathGrants.canRead(file)) return { found: {} };
    const found = await mediaLocate.findMediaInFolder(path.dirname(file), args?.names, { maxDepth: 3 });
    for (const hit of Object.values(found)) pathGrants.registerPickedFile(hit);
    return { found };
  });
  // Ask for a folder and look inside it for files with these names. The
  // files found become readable; the folder itself does not.
  ipcMain.handle('media_find_in_folder', async (_, args) => {
    const win = mainWindow || BrowserWindow.getFocusedWindow();
    if (!win) return { canceled: true, dir: null, found: {} };
    const result = await dialog.showOpenDialog(win, {
      title: typeof args?.title === 'string' ? args.title.slice(0, 120) : 'Search a folder for missing media',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, dir: null, found: {} };
    const found = await mediaLocate.findMediaInFolder(result.filePaths[0], args?.names);
    for (const file of Object.values(found)) pathGrants.registerPickedFile(file);
    return { canceled: false, dir: result.filePaths[0], found };
  });

  // Returns the user-chosen file path (absolute) or null if cancelled.
  // Renderer uses this to save .gha files to a known directory so we can
  // materialize blob URLs alongside as portable sibling files.
  ipcMain.handle('save_project_dialog', async (event, args) => {
    const { defaultPath, title, filters } = args || {};
    // Attach the sheet to the window that asked (e.g. the Stage Simulator
    // window saving a recording) so it opens where the user is looking,
    // not behind it on the main window. Hidden helper windows fall back.
    const sender = BrowserWindow.fromWebContents(event.sender);
    const win = (sender && !sender.isDestroyed() && sender.isVisible() ? sender : null)
      || mainWindow || BrowserWindow.getFocusedWindow();
    if (!win) return { canceled: true, filePath: null };
    const result = await dialog.showSaveDialog(win, {
      title: title || 'Save Project As',
      defaultPath: defaultPath || 'project.gha',
      // Caller can override filters. Default keeps the .gha / All Files
      // combo for project saves.
      filters: Array.isArray(filters) && filters.length > 0
        ? filters
        : [
            { name: 'Ghost Arcade Project', extensions: ['gha'] },
            { name: 'All Files', extensions: ['*'] },
          ],
    });
    if (!result.canceled && result.filePath) pathGrants.allowWriteFile(result.filePath);
    return { canceled: result.canceled, filePath: result.filePath || null };
  });

  // --- Open file picker for projects ---
  // Returns the chosen absolute path so the renderer can call
  // read_project_file separately. Reusable for any "open .gha" need.
  // Full-screen in-app surfaces (the Analog Synth) hide the macOS window
  // buttons, which otherwise sit on top of their title bar.
  ipcMain.handle('set_window_buttons_visible', (event, args) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (process.platform === 'darwin' && win && win === mainWindow && !win.isDestroyed()) {
      win.setWindowButtonVisibility(args?.visible !== false);
    }
    return true;
  });

  ipcMain.handle('open_project_dialog', async (_, args) => {
    const { title, filters } = args || {};
    const win = mainWindow || BrowserWindow.getFocusedWindow();
    if (!win) return { canceled: true, filePath: null };
    const result = await dialog.showOpenDialog(win, {
      title: title || 'Open Project',
      properties: ['openFile'],
      filters: Array.isArray(filters) && filters.length > 0
        ? filters
        : [
            { name: 'Ghost Arcade Project', extensions: ['gha'] },
            { name: 'All Files', extensions: ['*'] },
          ],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, filePath: null };
    pathGrants.registerPickedFile(result.filePaths[0]);
    return { canceled: false, filePath: result.filePaths[0] };
  });

  // --- Save raw text content to a file path (for the .gha JSON itself).
  // Same security model as save_file_binary but for UTF-8 text.
  ipcMain.handle('save_file_text', async (_, args) => {
    try {
      if (!args || typeof args !== 'object') return { success: false, error: 'Invalid arguments' };
      const { path: filePath, content } = args;
      if (typeof filePath !== 'string' || !filePath) return { success: false, error: 'Invalid file path' };
      if (typeof content !== 'string') return { success: false, error: 'Content must be a string' };
      const normalized = path.normalize(filePath);
      if (!path.isAbsolute(normalized) || climbsUp(normalized)) {
        return { success: false, error: 'Invalid file path' };
      }
      if (!pathGrants.canWrite(normalized)) return PATH_NOT_ALLOWED;
      fs.writeFileSync(normalized, content, 'utf8');
      return { success: true };
    } catch (err) {
      console.error('[Main] save_file_text error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // Save a project file. Next to each media file's absolute location the
  // project records where it is from the project's folder, so the show
  // opens after the folder is moved or copied to another computer. The file
  // is written beside the target, flushed to disk and renamed over it: a
  // crash, a power cut or a full disk mid-save leaves the previous project
  // intact.
  ipcMain.handle('save_project_file', async (_, args) => {
    try {
      const filePath = typeof args?.path === 'string' ? path.normalize(args.path) : '';
      if (!filePath || !path.isAbsolute(filePath) || climbsUp(filePath)) return { success: false, error: 'Invalid file path' };
      if (typeof args?.content !== 'string') return { success: false, error: 'Content must be a string' };
      if (!pathGrants.canWrite(filePath)) return PATH_NOT_ALLOWED;
      let content = args.content;
      // The parsed project, so registering its media need not parse it again.
      let parsed = null;
      try {
        const data = JSON.parse(content);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          // Registered as written: the portable form, with its media paths.
          parsed = projectMedia.makeProjectPortable(data, path.dirname(filePath));
          content = JSON.stringify(parsed, null, 2);
        }
      } catch { /* not JSON: write it as given */ }
      await require('./atomic-write.cjs').writeFileAtomic(filePath, content);
      pathGrants.registerProjectFile(filePath, parsed ?? content);
      return { success: true };
    } catch (err) {
      console.error('[Main] save_project_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  function extensionFromMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('mp4')) return '.mp4';
    if (m.includes('webm')) return '.webm';
    if (m.includes('quicktime')) return '.mov';
    if (m.includes('png')) return '.png';
    if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
    if (m.includes('gif')) return '.gif';
    if (m.includes('svg')) return '.svg';
    return '.bin';
  }

  function safeGeneratedAssetFilename(filename, mime) {
    const parsed = path.parse(String(filename || 'asset'));
    const base = (parsed.name || 'asset')
      .replace(/[^a-zA-Z0-9._ -]/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 80) || 'asset';
    const ext = (parsed.ext && parsed.ext.length <= 12)
      ? parsed.ext.replace(/[^a-zA-Z0-9.]/g, '')
      : extensionFromMime(mime);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rand = Math.random().toString(36).slice(2, 8);
    return `${base}_${stamp}_${rand}${ext || extensionFromMime(mime)}`;
  }

  // --- Persist generated/session blobs to app-managed disk storage ---
  // AI videos, looped clips, and recordings do not have an original filesystem
  // path. The renderer sends their bytes here once, then project saves can keep
  // a normal disk-backed AssetRef instead of a dead blob: URL.
  ipcMain.handle('save_generated_asset', async (_, args) => {
    try {
      if (!args || typeof args !== 'object') return { success: false, error: 'Invalid arguments' };
      const { filename, mime, bytes } = args;
      let buffer;
      if (Buffer.isBuffer(bytes)) {
        buffer = bytes;
      } else if (bytes instanceof ArrayBuffer) {
        buffer = Buffer.from(bytes);
      } else if (ArrayBuffer.isView(bytes)) {
        buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      } else if (Array.isArray(bytes)) {
        buffer = Buffer.from(bytes);
      } else {
        return { success: false, error: 'Invalid bytes payload' };
      }
      if (!buffer.length) return { success: false, error: 'Generated asset is empty' };

      const dir = path.join(app.getPath('userData'), 'project-assets');
      fs.mkdirSync(dir, { recursive: true });
      const safeName = safeGeneratedAssetFilename(filename, mime);
      const dest = path.join(dir, safeName);
      // Async: a recording can be gigabytes, and a sync write stalls every
      // other IPC until it is on disk.
      await fs.promises.writeFile(dest, buffer);
      return { success: true, path: dest };
    } catch (err) {
      console.error('[Main] save_generated_asset error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- WAVs written as they record (electron/wav-stream-store.cjs) ---
  // Audio Lab's Record A/V streams its mix and stems here in blocks, so a long
  // take is never held whole in the renderer.
  let wavStreams = null;
  for (const [channel, method] of [
    ['wav_stream_begin', 'begin'], ['wav_stream_write', 'write'], ['wav_stream_finish', 'finish'], ['wav_stream_abort', 'abort'],
  ]) {
    ipcMain.handle(channel, async (_, args) => {
      try {
        // A new take needs Audio Lab (a paid add-on); one under way can always finish.
        if (method === 'begin' && !audioLabUsable()) return { success: false, error: 'Audio Lab is not unlocked on this computer.' };
        wavStreams ??= createWavStreamStore(path.join(app.getPath('userData'), 'project-assets'));
        return { success: true, ...(await wavStreams[method](args && typeof args === 'object' ? args : {})) };
      } catch (err) {
        return { success: false, error: err?.message || String(err) };
      }
    });
  }

  // --- Scans sent from a paired phone ---
  // The renderer relays the transfer; this side owns the folder (inside the
  // app's managed media folder), the file name and the integrity check. See
  // electron/phone-scan-store.cjs for why a phone cannot write anywhere else.
  let phoneScanStore = null;
  const phoneScans = () => {
    if (!phoneScanStore) {
      phoneScanStore = createPhoneScanStore(path.join(app.getPath('userData'), 'project-assets', 'Phone Scans'));
      phoneScanStore.cleanup();
    }
    return phoneScanStore;
  };
  for (const [channel, method] of [
    ['phone_scan_begin', 'begin'], ['phone_scan_write', 'write'], ['phone_scan_finish', 'finish'],
    ['phone_scan_abort', 'abort'], ['phone_scan_list', 'list'],
  ]) {
    ipcMain.handle(channel, async (_, args) => {
      try {
        const result = phoneScans()[method](args && typeof args === 'object' ? args : {});
        return method === 'list' ? { success: true, scans: result } : { success: true, ...result };
      } catch (err) {
        return { success: false, error: err?.message || String(err) };
      }
    });
  }

  // --- My loops (electron/user-loops-store.cjs) ---
  // Loops saved from the live looper, shared by every project. The renderer
  // names a loop only by the id the store issued; the folder is fixed here.
  let userLoopsStore = null;
  const userLoops = () => {
    if (!userLoopsStore) userLoopsStore = createUserLoopsStore(path.join(app.getPath('userData'), 'My Loops'));
    return userLoopsStore;
  };
  for (const [channel, method] of [
    ['user_loops_list', 'list'], ['user_loops_save', 'save'], ['user_loops_read', 'read'],
    ['user_loops_rename', 'rename'], ['user_loops_delete', 'remove'],
  ]) {
    ipcMain.handle(channel, async (_, args) => {
      try {
        // Saving or renaming a loop needs Audio Lab (a paid add-on); listing, reading and deleting do not.
        if ((method === 'save' || method === 'rename') && !audioLabUsable()) return { success: false, error: 'Audio Lab is not unlocked on this computer.' };
        const result = userLoops()[method](args && typeof args === 'object' ? args : {});
        return method === 'list' ? { success: true, loops: result } : { success: true, ...result };
      } catch (err) {
        return { success: false, error: err?.message || String(err) };
      }
    });
  }

  // --- Cloud shader persistence to disk ---
  // Synced shaders from the public catalog are written to {userData}/shaders/<id>.fs
  // so they survive localStorage clears + reinstalls. localStorage stays as the
  // hot cache; disk is the source of truth on cold start.
  const SHADER_ID_RE = /^[a-zA-Z0-9._-]+$/;
  function shadersDir() {
    return path.join(app.getPath('userData'), 'shaders');
  }
  function safeShaderId(id) {
    const s = String(id || '');
    if (!s || !SHADER_ID_RE.test(s) || s.length > 128) {
      throw new Error('Invalid shader id');
    }
    return s;
  }

  ipcMain.handle('save_shader_source', (_, args) => {
    try {
      const { id, code } = args || {};
      const safeId = safeShaderId(id);
      if (typeof code !== 'string' || !code.length) throw new Error('Invalid code');
      if (code.length > 5 * 1024 * 1024) throw new Error('Shader too large (5MB max)');
      const dir = shadersDir();
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${safeId}.fs`), code, 'utf8');
      return { success: true };
    } catch (e) {
      console.error('[IPC] save_shader_source error:', e.message);
      throw new Error(`Failed to save shader source: ${e.message}`);
    }
  });

  ipcMain.handle('list_shader_sources', () => {
    try {
      const dir = shadersDir();
      if (!fs.existsSync(dir)) return [];
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.fs'));
      return files
        .filter(f => SHADER_ID_RE.test(f.replace(/\.fs$/, '')))
        .map(f => {
          const id = f.replace(/\.fs$/, '');
          try {
            const code = fs.readFileSync(path.join(dir, f), 'utf8');
            return { id, code };
          } catch (e) {
            console.warn('[IPC] list_shader_sources skipped', f, e.message);
            return null;
          }
        })
        .filter(Boolean);
    } catch (e) {
      console.error('[IPC] list_shader_sources error:', e.message);
      return [];
    }
  });

  ipcMain.handle('delete_shader_source', (_, args) => {
    try {
      const safeId = safeShaderId(args && args.id);
      const fp = path.join(shadersDir(), `${safeId}.fs`);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      return { success: true };
    } catch (e) {
      console.error('[IPC] delete_shader_source error:', e.message);
      throw new Error(`Failed to delete shader source: ${e.message}`);
    }
  });

  // --- Save shader thumbnail to disk ---
  ipcMain.handle('save_shader_thumbnail', (_, args) => {
    try {
      const { dir_path, filename, data } = args;
      // Security: validate filename has no path traversal
      const safeFilename = path.basename(String(filename || ''));
      if (!safeFilename || safeFilename !== filename) {
        throw new Error('Invalid filename');
      }
      if (!/\.(png|jpe?g|webp)$/i.test(safeFilename)) throw new Error('Not an image file name');
      // Only the app's own thumbnail folder (a folder inside it is fine).
      const thumbRoot = path.join(app.getPath('userData'), 'shader-thumbnails');
      const dir = path.resolve(thumbRoot, String(dir_path || ''));
      const rel = path.relative(thumbRoot, dir);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('Path outside allowed directory');
      }
      fs.mkdirSync(dir, { recursive: true });
      // data is a base64 string or Uint8Array
      const buf = typeof data === 'string' ? Buffer.from(data, 'base64') : Buffer.from(data);
      if (buf.length > 10 * 1024 * 1024) throw new Error('File too large (10MB max)');
      fs.writeFileSync(path.join(dir, safeFilename), buf);
      return { success: true };
    } catch (e) {
      console.error('[IPC] save_shader_thumbnail error:', e.message);
      throw new Error('Failed to save thumbnail');
    }
  });

  // --- CORS-free HTTP proxy (Electron 33 has native fetch) ---
  // Security: only the hosts in electron/proxy-url.cjs; everything else throws.
  const { validateProxyUrl, fetchAllowed, readBodyCapped } = require('./proxy-url.cjs');
  const proxyRules = { allowLocal: !app.isPackaged };

  ipcMain.handle('http_fetch', async (_, args) => {
    try {
      const { method, url, headers, body } = args;
      console.log('[http_fetch]', method, url);
      const opts = { method: method || 'GET', headers: headers || {}, signal: AbortSignal.timeout(30000) };
      if (body && method !== 'GET') opts.body = body;
      const resp = await fetchAllowed(url, opts, proxyRules);
      const respBody = await resp.text();
      console.log('[http_fetch] Response:', resp.status, respBody.slice(0, 100));
      return {
        status: resp.status,
        body: respBody,
        headers: Object.fromEntries(resp.headers.entries()),
      };
    } catch (e) {
      console.error('[http_fetch] Error:', e.message);
      throw new Error(e.message || 'HTTP fetch failed');
    }
  });

  // --- SSE streaming fetch (for Director AI agent) ---
  // Returns a stream ID immediately, then sends chunks via webContents.send()
  let streamCounter = 0;
  ipcMain.handle('http_fetch_stream', async (event, args) => {
    const { url, headers, body } = args;
    const streamId = `stream_${++streamCounter}`;
    const sender = event.sender;

    try {
      console.log('[http_fetch_stream]', url, 'streamId:', streamId);

      const resp = await fetchAllowed(url, {
        method: 'POST',
        headers: { ...(headers || {}), 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(120000), // 2 min timeout for long AI responses
      }, proxyRules);

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        sender.send('director-stream-chunk', { streamId, type: 'error', error: `HTTP ${resp.status}: ${errBody.slice(0, 200)}` });
        sender.send('director-stream-end', { streamId });
        return { streamId, status: resp.status };
      }

      // Read SSE stream line by line
      const reader = resp.body?.getReader();
      if (!reader) {
        sender.send('director-stream-chunk', { streamId, type: 'error', error: 'No response body' });
        sender.send('director-stream-end', { streamId });
        return { streamId, status: 200 };
      }

      const decoder = new TextDecoder();
      let buffer = '';

      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed === ':' || trimmed.startsWith(': ')) continue;
              if (trimmed.startsWith('data: ')) {
                const data = trimmed.slice(6);
                if (data === '[DONE]') continue;
                try {
                  if (!sender.isDestroyed()) {
                    sender.send('director-stream-chunk', { streamId, ...JSON.parse(data) });
                  }
                } catch (parseErr) {
                  // Non-JSON SSE line — forward as raw text
                  if (!sender.isDestroyed()) {
                    sender.send('director-stream-chunk', { streamId, type: 'raw', text: data });
                  }
                }
              }
            }
          }
        } catch (streamErr) {
          if (!sender.isDestroyed()) {
            sender.send('director-stream-chunk', { streamId, type: 'error', error: streamErr.message });
          }
        } finally {
          if (!sender.isDestroyed()) {
            sender.send('director-stream-end', { streamId });
          }
        }
      })();

      return { streamId, status: resp.status };
    } catch (e) {
      console.error('[http_fetch_stream] Error:', e.message);
      if (!sender.isDestroyed()) {
        sender.send('director-stream-chunk', { streamId, type: 'error', error: e.message });
        sender.send('director-stream-end', { streamId });
      }
      return { streamId, status: 0 };
    }
  });

  // --- Binary download returning base64 ---
  ipcMain.handle('http_fetch_binary', async (_, args) => {
    try {
      const { url, headers } = args;
      const resp = await fetchAllowed(url, { headers: headers || {}, signal: AbortSignal.timeout(60000) }, proxyRules);
      const buf = await readBodyCapped(resp, 100 * 1024 * 1024);
      return {
        status: resp.status,
        data: buf.toString('base64'),
        headers: Object.fromEntries(resp.headers.entries()),
      };
    } catch (e) {
      throw new Error(e.message || 'Binary fetch failed');
    }
  });

  // --- Binary PUT from base64 ---
  ipcMain.handle('http_put_binary', async (_, args) => {
    try {
      const { url, headers, data, base64Body, contentType } = args;
      const encoded = data || base64Body;
      if (typeof encoded !== 'string') throw new Error('Missing binary payload');
      const buf = Buffer.from(encoded, 'base64');
      if (buf.length > 100 * 1024 * 1024) throw new Error('Payload too large (100MB max)');
      const requestHeaders = { ...(headers || {}) };
      if (!requestHeaders['Content-Type'] && !requestHeaders['content-type']) {
        requestHeaders['Content-Type'] = contentType || 'application/octet-stream';
      }
      const resp = await fetchAllowed(url, {
        method: 'PUT',
        headers: requestHeaders,
        body: buf,
        signal: AbortSignal.timeout(60000),
      }, proxyRules);
      return { status: resp.status };
    } catch (e) {
      throw new Error(e.message || 'Binary PUT failed');
    }
  });

  // --- Directory picker (native dialog) ---
  ipcMain.handle('pick_directory', async () => {
    const { dialog } = require('electron');
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose Save Location',
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const dirPath = result.filePaths[0];
    pathGrants.allowWriteDir(dirPath);
    const dirName = path.basename(dirPath);
    return { path: dirPath, name: dirName };
  });

  ipcMain.handle('jpeg_sequence_start', async (_, args = {}) => {
    try {
      const job = startJpegSequenceJob(args);
      return { success: true, ...job };
    } catch (err) {
      console.error('[Main] jpeg_sequence_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_write_frame', async (_, args = {}) => {
    try {
      return await writeJpegSequenceFrame(args);
    } catch (err) {
      console.error('[Main] jpeg_sequence_write_frame error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_write_frame_file', async (_, args = {}) => {
    try {
      return await writeJpegSequenceFrameFile(args);
    } catch (err) {
      console.error('[Main] jpeg_sequence_write_frame_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_finish', async (_, args = {}) => {
    try {
      return await finishJpegSequenceJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_sequence_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_sequence_cancel', async (_, args = {}) => {
    try {
      return await cancelJpegSequenceJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_sequence_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_start', async (_, args = {}) => {
    try {
      const job = startJpegFrameEncoderJob(args);
      return { success: true, ...job };
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_encode_file', async (_, args = {}) => {
    try {
      return await encodeJpegFrameFromFile(args);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_encode_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_finish', async (_, args = {}) => {
    try {
      return await finishJpegFrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('jpeg_frame_encoder_cancel', async (_, args = {}) => {
    try {
      return await cancelJpegFrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] jpeg_frame_encoder_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_start', async (event, args = {}) => {
    try {
      const { recordingCodec } = require('./recording-formats.cjs');
      const codec = recordingCodec(args.codec);
      let hardwareProRes = false;
      if (codec.id !== 'h264') {
        const probed = await nativeRecordingCodecs();
        if (!probed.codecs.find(entry => entry.id === codec.id)?.available) {
          throw new Error(`${codec.label} is not available in this FFmpeg build.`);
        }
        hardwareProRes = probed.hardwareProRes;
      }
      const started = startMp4FrameEncoderJob({ ...args, hardwareProRes });
      const job = activeMp4FrameEncoderJobs.get(started.jobId);
      if (job) {
        // Live REC from the editor keeps its own owner watch (it finishes
        // the take to keep the footage); every other job is cancelled.
        job.detachEncoderOwner = watchEncoderJobOwner(event?.sender, `MP4 job ${started.jobId}`,
          () => activeMp4FrameEncoderJobs.get(started.jobId) === job && !job.liveClock && !job.detachCaptureOwner,
          () => cancelMp4FrameEncoderJob(started.jobId));
      }
      return { success: true, ...started };
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_start error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_write_frame', async (_, args = {}) => {
    try {
      return await writeMp4FrameEncoderFrame(args);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_write_frame error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_capture_live', (_, args) => captureLiveMp4Frame(args));
  ipcMain.handle('mp4_frame_encoder_render_frame', (_, args) => renderMp4FrameEncoderFrame(args));
  ipcMain.handle('mp4_frame_encoder_live_control', async (event, args = {}) => {
    const job = activeMp4FrameEncoderJobs.get(String(args.jobId || ''));
    if (!job || job.cancelled || job.closing || job.settled) return { success: false, error: 'Recording encoder is not running' };
    if (args.action === 'start') {
      if (job.liveClock || job.captureBusy || job.writtenFrames) return { success: false, error: 'Recording already started' };
      const owner = event.sender;
      const ownerGone = () => {
        job.detachCaptureOwner?.();
        // Preserve completed footage if the editor closes or crashes.
        void finishMp4FrameEncoderJob(job.id).catch(() => cancelMp4FrameEncoderJob(job.id));
      };
      job.detachCaptureOwner = () => {
        owner.removeListener('destroyed', ownerGone);
        owner.removeListener('render-process-gone', ownerGone);
        job.detachCaptureOwner = null;
      };
      owner.once('destroyed', ownerGone);
      owner.once('render-process-gone', ownerGone);
      if (args.nativeAudio === true && !job.audioTap) {
        try { job.audioTap = await startRecordingAudioTap(); }
        catch (err) { console.warn('[NativeRec] clip audio tap unavailable:', err?.message || err); }
        if (job.cancelled || job.closing) { await job.audioTap?.cancel().catch(() => null); job.audioTap = null; return { success: false, error: 'Recording encoder is not running' }; }
      }
      const { createLiveCaptureClock } = require('./live-capture-clock.cjs');
      // Frame 0 is the REC press: the first capture fills the slots the
      // renderer spent probing and starting the encoder.
      job.liveStartedUnixMs = recordingStartUnixMs(args.startedAtUnixMs);
      job.liveClock = createLiveCaptureClock({ fps: job.fps, started: job.liveStartedUnixMs, now: Date.now, capture: async (fromIndex, toIndex) => {
        const result = await captureLiveMp4Frame({ jobId: job.id, fromIndex, toIndex }, true);
        if (!result.success) throw new Error(result.error);
      } });
    } else if (args.action === 'stop') {
      await job.liveClock?.stop();
    } else if (args.action !== 'status') return { success: false, error: 'Invalid live recording action' };
    return { success: true, ...job.liveClock?.status(), frames: job.writtenFrames,
      ...(args.action === 'start' ? { nativeAudio: !!job.audioTap } : {}) };
  });

  ipcMain.handle('mp4_frame_encoder_write_frame_file', async (_, args = {}) => {
    try {
      return await writeMp4FrameEncoderFrameFile(args);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_write_frame_file error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_finish', async (_, args = {}) => {
    try {
      return await finishMp4FrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_finish error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mp4_frame_encoder_cancel', async (_, args = {}) => {
    try {
      return await cancelMp4FrameEncoderJob(args.jobId);
    } catch (err) {
      console.error('[Main] mp4_frame_encoder_cancel error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- Native FFmpeg video loop creation ---
  ipcMain.handle('video_loop_create', async (event, args = {}) => {
    let input = null;
    let outputPath = '';
    try {
      const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `loop-${Date.now().toString(36)}`;
      input = resolveLoopInput(args, 'input');
      const outputName = typeof args.outputName === 'string' && args.outputName
        ? args.outputName
        : `${sanitizeOutputBase(args.inputName, 'Loop')} (Loop).mp4`;
      outputPath = safeGeneratedVideoPath(outputName);

      publishVideoLoopProgress(event.sender, {
        jobId,
        stage: 'processing',
        progress: 0.02,
        message: 'Preparing native loop encoder...',
        outputPath,
      });

      const meta = await probeVideoMetadata(input.filePath);
      let duration = meta.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        publishVideoLoopProgress(event.sender, {
          jobId,
          stage: 'processing',
          progress: 0.04,
          message: 'Scanning video duration...',
          outputPath,
        });
        duration = await probeVideoDurationByDecode(input.filePath);
        meta.duration = duration;
      }
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('Could not detect video duration.');
      }
      if (duration < 1) {
        throw new Error(`Video is too short to loop (${duration.toFixed(2)}s).`);
      }

      const midpoint = duration / 2;
      const secondHalfDuration = duration - midpoint;
      const fadeDuration = clampNumber(
        args.crossfadeDuration,
        0.1,
        Math.min(3, midpoint * 0.4),
        0.5,
      );
      const xfadeOffset = Math.max(0, secondHalfDuration - fadeDuration);
      // xfade is strict about matching dimensions, frame rate, format,
      // sample aspect ratio, and timebase. Normalize every boundary so
      // VFR camera/AI clips behave like the synthetic fixtures.
      const targetW = evenDimension(meta.width, 1920);
      const targetH = evenDimension(meta.height, 1080);
      const normalize =
        `fps=30,scale=${targetW}:${targetH}:flags=lanczos,setsar=1,format=yuv420p,settb=AVTB`;
      const xfadeFilter =
        `[0:v]trim=start=${midpoint.toFixed(3)},setpts=PTS-STARTPTS,${normalize}[v0];` +
        `[1:v]trim=end=${midpoint.toFixed(3)},setpts=PTS-STARTPTS,${normalize}[v1];` +
        `[v0][v1]xfade=${loopXfadeOptions(args.transitionType, fadeDuration, xfadeOffset)}[outv]`;

      const makeXfadeArgs = (preferHardware) => [
        '-hide_banner',
        '-nostdin',
        '-y',
        '-progress', 'pipe:2',
        '-nostats',
        '-i', input.filePath,
        '-i', input.filePath,
        '-filter_complex', xfadeFilter,
        ...videoLoopEncoderArgs(
          outputPath,
          { ...meta, transition: safeLoopTransition(args.transitionType) },
          preferHardware,
        ),
      ];

      try {
        try {
          await spawnFfmpegVideoLoop({
            sender: event.sender,
            jobId,
            durationSec: duration,
            outputPath,
            startMessage: process.platform === 'darwin'
              ? 'Creating loop with hardware H.264...'
              : 'Creating seamless loop with native FFmpeg...',
            completeMessage: 'Loop video complete.',
            args: makeXfadeArgs(true),
          });
        } catch (hardwareErr) {
          // macOS retried in software here while Windows threw, so a failed
          // NVENC/QSV encode lost the whole job instead of falling back to
          // x264. The software path is platform-neutral; both get the retry.
          console.warn('[VideoLoop] hardware encode failed, retrying software x264:', hardwareErr?.message || hardwareErr);
          try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
          await spawnFfmpegVideoLoop({
            sender: event.sender,
            jobId,
            durationSec: duration,
            outputPath,
            startMessage: 'Hardware encode failed; retrying software H.264...',
            completeMessage: 'Loop video complete.',
            args: makeXfadeArgs(false),
          });
        }
      } catch (xfadeErr) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
        const transition = safeLoopTransition(args.transitionType);
        throw new Error(
          `The ${transition} loop transition could not be rendered. `
          + `${xfadeErr?.message || xfadeErr}`,
        );
      }

      const stat = fs.statSync(outputPath);
      return {
        success: true,
        outputPath,
        size: stat.size,
        duration,
        transitionApplied: safeLoopTransition(args.transitionType),
      };
    } catch (err) {
      if (outputPath) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
      }
      console.error('[Main] video_loop_create error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    } finally {
      try { input?.cleanup?.(); } catch { /* ignore */ }
    }
  });

  ipcMain.handle('video_append_segment', async (event, args = {}) => {
    let input = null;
    let segment = null;
    let outputPath = '';
    try {
      const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `append-${Date.now().toString(36)}`;
      input = resolveLoopInput(args, 'input');
      segment = resolveLoopInput(args, 'segment');
      const outputName = typeof args.outputName === 'string' && args.outputName
        ? args.outputName
        : `${sanitizeOutputBase(args.inputName, 'Video')} (Assembled).mp4`;
      outputPath = safeGeneratedVideoPath(outputName);

      publishVideoLoopProgress(event.sender, {
        jobId,
        stage: 'processing',
        progress: 0.02,
        message: 'Preparing native video assembly...',
        outputPath,
      });

      const inputMeta = await probeVideoMetadata(input.filePath);
      const segmentMeta = await probeVideoMetadata(segment.filePath);
      if (!inputMeta.duration) inputMeta.duration = await probeVideoDurationByDecode(input.filePath);
      if (!segmentMeta.duration) segmentMeta.duration = await probeVideoDurationByDecode(segment.filePath);

      const targetW = evenDimension(args.width || inputMeta.width, 1920);
      const targetH = evenDimension(args.height || inputMeta.height, 1080);
      const durationSec = Math.max(1, (inputMeta.duration || 0) + (segmentMeta.duration || 0));
      const fitToTarget = `fps=30,scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,` +
        `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;

      const appendArgs = (preferHardware) => [
        '-hide_banner',
        '-nostdin',
        '-y',
        '-progress', 'pipe:2',
        '-nostats',
        '-i', input.filePath,
        '-i', segment.filePath,
        '-filter_complex',
        `[0:v]${fitToTarget}[v0];[1:v]${fitToTarget}[v1];[v0][v1]concat=n=2:v=1:a=0[outv]`,
        ...videoLoopEncoderArgs(outputPath, { width: targetW, height: targetH }, preferHardware),
      ];

      try {
        await spawnFfmpegVideoLoop({
          sender: event.sender,
          jobId,
          durationSec,
          outputPath,
          startMessage: process.platform === 'darwin'
            ? 'Appending segment with hardware H.264...'
            : 'Appending segment with native FFmpeg...',
          completeMessage: 'Video assembly complete.',
          args: appendArgs(true),
        });
      } catch (hardwareErr) {
        // macOS retried in software here while Windows threw, so a failed
        // NVENC/QSV encode lost the whole job instead of falling back to
        // x264. The software path is platform-neutral; both get the retry.
        console.warn('[VideoAppend] hardware encode failed, retrying software x264:', hardwareErr?.message || hardwareErr);
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
        await spawnFfmpegVideoLoop({
          sender: event.sender,
          jobId,
          durationSec,
          outputPath,
          startMessage: 'Hardware encode failed; retrying software H.264...',
          completeMessage: 'Video assembly complete.',
          args: appendArgs(false),
        });
      }

      const stat = fs.statSync(outputPath);
      return { success: true, outputPath, size: stat.size, width: targetW, height: targetH };
    } catch (err) {
      if (outputPath) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
      }
      console.error('[Main] video_append_segment error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    } finally {
      try { input?.cleanup?.(); } catch { /* ignore */ }
      try { segment?.cleanup?.(); } catch { /* ignore */ }
    }
  });

  // --- Native FFmpeg video converter ---
  ipcMain.handle('video_converter_pick_webm', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: 'Choose Video',
      filters: [
        { name: 'Video Files', extensions: ['webm', 'mkv', 'mov', 'mp4', 'm4v', 'mxf', 'avi', 'mts', 'm2ts', 'mpg', 'mpeg', 'wmv'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    pathGrants.allowRead(filePath);
    const stat = fs.statSync(filePath);
    const base = sanitizeOutputBase(path.basename(filePath));
    return {
      path: filePath,
      name: path.basename(filePath),
      size: stat.size,
      defaultOutputPath: path.join(path.dirname(filePath), `${base}.mp4`),
    };
  });

  ipcMain.handle('video_converter_pick_sequence_folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Choose Image Sequence Folder',
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const sequence = listImageSequenceFrames(result.filePaths[0]);
    pathGrants.allowReadDir(sequence.folder);
    const base = sanitizeOutputBase(path.basename(sequence.folder), 'image-sequence');
    return {
      path: sequence.folder,
      name: path.basename(sequence.folder),
      frameCount: sequence.frameCount,
      firstFrame: sequence.firstFrame,
      lastFrame: sequence.lastFrame,
      defaultOutputPath: path.join(path.dirname(sequence.folder), `${base}.mp4`),
    };
  });

  ipcMain.handle('video_converter_pick_output', async (_, args = {}) => {
    const format = conversionFormat(args.format);
    const suggested = typeof args.defaultPath === 'string' && args.defaultPath ? args.defaultPath
      : path.join(app.getPath('videos'), `${sanitizeOutputBase(args.defaultName, 'converted-video')}-${format.id}.${format.extension}`);
    const result = await dialog.showSaveDialog(mainWindow, { title: `Save ${format.label}`, defaultPath: suggested,
      filters: [{ name: format.label, extensions: [format.extension] }] });
    if (result.canceled || !result.filePath) return null;
    const chosen = result.filePath.toLowerCase().endsWith(`.${format.extension}`) ? result.filePath : `${result.filePath}.${format.extension}`;
    pathGrants.allowWriteFile(chosen);
    return { path: chosen };
  });

  ipcMain.handle('video_converter_reveal_path', async (_, args = {}) => {
    const filePath = assertAbsolutePath(args.path, 'output path');
    // Reveal only: openPath on a folder that is really an app bundle
    // (Something.app) would launch it.
    if (fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    else if (fs.existsSync(path.dirname(filePath))) shell.showItemInFolder(path.dirname(filePath));
    return { success: true };
  });

  ipcMain.handle('video_converter_cancel', async () => {
    const job = activeVideoConverterJob;
    if (!job) return { success: false, error: 'No active conversion.' };
    job.cancelled = true;
    try { job.process?.kill?.('SIGTERM'); } catch { /* ignore */ }
    setTimeout(() => {
      if (activeVideoConverterJob === job) {
        try { job.process?.kill?.('SIGKILL'); } catch { /* ignore */ }
      }
    }, 1500).unref?.();
    return { success: true };
  });

  ipcMain.handle('video_converter_start', async (event, args = {}) => {
    if (activeVideoConverterJob) throw new Error('A video conversion is already running.');
    const mode = args.mode === 'sequence' ? 'sequence' : 'webm';
    const format = conversionFormat(args.format);
    const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `vc-${Date.now().toString(36)}`;
    const outputPath = assertAbsolutePath(args.outputPath, 'output path');
    const staged = stageConversionOutput(outputPath, format.id);
    let sequenceTemp = null;
    const cleanup = () => {
      staged.cleanup();
      if (sequenceTemp) fs.rmSync(sequenceTemp, { recursive: true, force: true });
    };
    const reservedJob = { id: jobId, process: null, cancelled: false, cleanup };
    activeVideoConverterJob = reservedJob;
    try {
      const ffmpegPath = await require('./conversion-ffmpeg.cjs').resolveConversionFfmpeg(resolveFfmpegPath(), format.id);
      if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
      const input = [];
      let durationSec = 0, totalFrames = 0;
      if (mode === 'sequence') {
        const sequence = listImageSequenceFrames(args.folderPath);
        const fps = clampNumber(args.fps, 1, 240, 30);
        const { tmpDir, listPath } = makeConcatList(sequence.frames, fps);
        sequenceTemp = tmpDir;
        totalFrames = sequence.frameCount;
        durationSec = totalFrames / fps;
        input.push('-f', 'concat', '-safe', '0', '-i', listPath, '-r', String(fps), '-frames:v', String(totalFrames), '-an');
      } else {
        const inputPath = assertAbsolutePath(args.inputPath, 'input video path');
        if (!fs.existsSync(inputPath)) throw new Error('Input video not found.');
        const decoderArgs = format.alpha ? await probeConversionInput(ffmpegPath, inputPath, reservedJob) : [];
        if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
        input.push('-fflags', '+genpts', ...decoderArgs, '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?');
      }
      let outputOptions = args;
      let hdrSkipped = false;
      if (format.id === 'playback' && mode !== 'sequence') {
        const playback = await playbackConversionOptions(ffmpegPath, args.inputPath, reservedJob, args.longEdge);
        if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
        outputOptions = { ...args, ...playback.options };
        hdrSkipped = playback.hdrSkipped;
      }
      const result = await spawnFfmpegConversion({ sender: event.sender, jobId, durationSec, totalFrames, outputPath, reservedJob, ffmpegPath,
        startMessage: `Converting to ${format.label}...`, completeMessage: `${format.label} conversion complete.`,
        progressMode: mode === 'sequence' ? 'frames' : 'time', cleanup, finalize: () => staged.complete(),
        args: ['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:2', '-nostats', ...input,
          ...conversionOutputArgs(format.id, outputOptions), staged.temporaryPath],
      });
      return { ...result, hdrSkipped };
    } catch (error) {
      if (activeVideoConverterJob === reservedJob) activeVideoConverterJob = null;
      cleanup(); throw error;
    }
  });

  // Settings > Performance > Video Decoding: short clips in common formats
  // for the render core to probe, so the panel reports what really plays in
  // hardware here. Made once with the bundled ffmpeg and reused.
  ipcMain.handle('video_decode_test_clips', async () => {
    const dir = path.join(app.getPath('temp'), 'ghost-arcade-decode-check-v1');
    return require('./decode-test-clips.cjs').ensureDecodeTestClips(resolveFfmpegPath(), dir);
  });

  // "Convert for smooth playback" on a clip the core decodes in software:
  // the Playback preset, written beside the original (the renderer cannot
  // choose where), or under Videos/Ghost Arcade/Converted when that folder
  // is read-only. The renderer then points its layers and clips at it.
  ipcMain.handle('video_convert_for_playback', async (event, args = {}) => {
    if (activeVideoConverterJob) throw new Error('Another video conversion is running. Try again when it finishes.');
    const inputPath = assertAbsolutePath(args.inputPath, 'input video path');
    let stat = null;
    try { stat = fs.statSync(inputPath); } catch { /* reported below */ }
    if (!stat?.isFile()) throw new Error('The video file was not found.');
    const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : `vp-${Date.now().toString(36)}`;
    let outputPath = playbackOutputPath(inputPath);
    let staged;
    try {
      staged = stageConversionOutput(outputPath, 'playback');
    } catch (error) {
      if (!['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) throw error;
      const fallbackDir = path.join(app.getPath('videos'), 'Ghost Arcade', 'Converted');
      outputPath = playbackOutputPath(inputPath, fallbackDir);
      staged = stageConversionOutput(outputPath, 'playback');
    }
    const cleanup = () => staged.cleanup();
    const reservedJob = { id: jobId, process: null, cancelled: false, cleanup };
    activeVideoConverterJob = reservedJob;
    try {
      const ffmpegPath = resolveFfmpegPath();
      const playback = await playbackConversionOptions(ffmpegPath, inputPath, reservedJob, args.longEdge);
      if (reservedJob.cancelled) throw new Error('Conversion cancelled.');
      const result = await spawnFfmpegConversion({ sender: event.sender, jobId, durationSec: 0, totalFrames: 0, outputPath, reservedJob, ffmpegPath,
        startMessage: 'Converting for smooth playback...', completeMessage: 'Converted for smooth playback.',
        progressMode: 'time', cleanup, finalize: () => staged.complete(),
        args: ['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:2', '-nostats', '-fflags', '+genpts',
          '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?',
          ...conversionOutputArgs('playback', playback.options), staged.temporaryPath],
      });
      // The renderer swaps its layers and clips over to the new file: it has to
      // be readable (ghost-asset://, project media) like a file the user picked.
      pathGrants.allowRead(outputPath);
      return { ...result, outputPath, hdrSkipped: playback.hdrSkipped, encoder: playback.encoder };
    } catch (error) {
      if (activeVideoConverterJob === reservedJob) activeVideoConverterJob = null;
      cleanup(); throw error;
    }
  });

  // --- Save binary file from base64 ---
  // Previously: zero validation + zero error handling. A locked/read-only path,
  // disk-full condition, OneDrive sync contention, or `base64Data === undefined`
  // would throw uncaught and the renderer's bare `await invoke(...)` would
  // reject as an unhandled promise rejection. Now: validate shape, wrap
  // everything, and return a structured error object the renderer can display.
  ipcMain.handle('save_file_binary', async (_, args) => {
    try {
      if (!args || typeof args !== 'object') return { success: false, error: 'Invalid arguments' };
      const { path: filePath, base64Data } = args;
      if (typeof filePath !== 'string' || !filePath) return { success: false, error: 'Invalid file path' };
      if (typeof base64Data !== 'string') return { success: false, error: 'Invalid base64 data' };
      // Prevent writes to parent directories via path traversal in the filename
      // (the renderer gets its path from a dialog, so absolute is expected —
      // we just ensure the path is absolute and doesn't contain `..` segments
      // sneaking through user-constructed filenames).
      const normalized = path.normalize(filePath);
      if (!path.isAbsolute(normalized) || climbsUp(normalized)) {
        return { success: false, error: 'Invalid file path (must be absolute, no traversal)' };
      }
      if (!pathGrants.canWrite(normalized)) return PATH_NOT_ALLOWED;
      const buf = Buffer.from(base64Data, 'base64');
      if (buf.length === 0 && base64Data.length > 0) {
        return { success: false, error: 'base64 decode produced empty buffer (invalid encoding)' };
      }
      await fs.promises.writeFile(normalized, buf);
      return { success: true };
    } catch (err) {
      console.error('[Main] save_file_binary error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- Save binary file from structured-cloned bytes ---
  // Frame-sequence export writes thousands of JPEGs; sending Uint8Array bytes
  // avoids the CPU + memory hit of base64 expanding every frame by ~33%.
  ipcMain.handle('save_file_bytes', async (_, args) => {
    try {
      if (!args || typeof args !== 'object') return { success: false, error: 'Invalid arguments' };
      const { path: filePath, bytes } = args;
      if (typeof filePath !== 'string' || !filePath) return { success: false, error: 'Invalid file path' };
      const normalized = path.normalize(filePath);
      if (!path.isAbsolute(normalized) || climbsUp(normalized)) {
        return { success: false, error: 'Invalid file path (must be absolute, no traversal)' };
      }
      if (!pathGrants.canWrite(normalized)) return PATH_NOT_ALLOWED;

      let buffer;
      if (Buffer.isBuffer(bytes)) {
        buffer = bytes;
      } else if (bytes instanceof ArrayBuffer) {
        buffer = Buffer.from(bytes);
      } else if (ArrayBuffer.isView(bytes)) {
        buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      } else if (Array.isArray(bytes)) {
        buffer = Buffer.from(bytes);
      } else {
        return { success: false, error: 'Invalid bytes payload' };
      }
      await fs.promises.writeFile(normalized, buffer);
      return { success: true };
    } catch (err) {
      console.error('[Main] save_file_bytes error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- Copy an on-disk file to a project sibling path ---
  // Used by materializeBlobsInProject when saving — copies the user's original
  // picked-from-disk file (captured via webUtils.getPathForFile at import time)
  // alongside the .gha. Skips the base64 IPC round-trip that save_file_binary
  // requires for blob: URLs, which adds seconds per gigabyte for large videos.
  // Preload reports every path it hands out from getPathForFile (a file the
  // user picked or dropped). Not in the renderer's command allowlist: page
  // content cannot send it. Synchronous so the grant exists before the page
  // can ask ghost-asset:// for the file.
  ipcMain.on('path_grant_picked_file', (event, filePath) => {
    try { pathGrants.registerPickedFile(filePath); } catch { /* not a usable path */ }
    event.returnValue = true;
  });

  ipcMain.handle('copy_file_to_project', async (_, args) => {
    try {
      if (!args || typeof args !== 'object') return { success: false, error: 'Invalid arguments' };
      const { sourcePath, destPath } = args;
      if (typeof sourcePath !== 'string' || !sourcePath) {
        return { success: false, error: 'Invalid sourcePath' };
      }
      if (typeof destPath !== 'string' || !destPath) {
        return { success: false, error: 'Invalid destPath' };
      }
      const normSrc = path.normalize(sourcePath);
      const normDest = path.normalize(destPath);
      if (!path.isAbsolute(normSrc) || climbsUp(normSrc)) {
        return { success: false, error: 'sourcePath must be absolute (no traversal)' };
      }
      if (!path.isAbsolute(normDest) || climbsUp(normDest)) {
        return { success: false, error: 'destPath must be absolute (no traversal)' };
      }
      if (!pathGrants.canRead(normSrc)) {
        return { success: false, code: 'path-not-allowed', error: 'The source file is not one the app was given.' };
      }
      if (!pathGrants.canWrite(normDest)) return PATH_NOT_ALLOWED;
      // Same-file no-op — common when the project sits in the same dir as the
      // original media (Save in place to a project folder of curated assets).
      try {
        const srcStat = fs.statSync(normSrc);
        if (fs.existsSync(normDest)) {
          const dstStat = fs.statSync(normDest);
          if (srcStat.ino === dstStat.ino && srcStat.dev === dstStat.dev) {
            return { success: true, skipped: 'same-file' };
          }
        }
      } catch { /* fall through to the actual copy */ }
      // Async: this runs after REC stops and after an offline render, and a
      // multi-gigabyte sync copy would stall every other IPC for minutes.
      await fs.promises.copyFile(normSrc, normDest);
      return { success: true };
    } catch (err) {
      console.error('[Main] copy_file_to_project error:', err?.message || err);
      return { success: false, error: err?.message || String(err) };
    }
  });

  // --- Read a project file by absolute path (used by Recent Files reopen) ---
  // Returns { content, dir } on success. Restricted to .gha / .json / .shrnk files
  // to limit surface area from the renderer.
  ipcMain.handle('read_project_file', async (_, { path: filePath }) => {
    if (typeof filePath !== 'string' || !filePath) {
      throw new Error('Invalid file path');
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext !== '.gha' && ext !== '.json' && ext !== '.shrnk') {
      throw new Error(`Unsupported file type: ${ext}`);
    }
    // A .json can be any file on disk (a key, a config), so it has to be one
    // the user picked, dropped or opened before. .gha / .shrnk are projects
    // only.
    if (!path.isAbsolute(filePath) || filePath.split(/[\\/]/).includes('..')) {
      throw new Error('Invalid file path');
    }
    if (ext === '.json' && !pathGrants.canRead(filePath)) {
      throw new Error('That file was not opened from a file dialog, so the app will not read it.');
    }
    if (!fs.existsSync(filePath)) {
      throw new Error('File not found');
    }
    let content = fs.readFileSync(filePath, 'utf-8');
    const dir = path.dirname(filePath);
    const prepared = await prepareProjectContent(content, dir);
    content = prepared.content;
    // Save writes back to this file, and its media loads through ghost-asset://.
    pathGrants.registerProjectFile(filePath, content);
    return { content, dir, media: prepared.media };
  });
  // The same for project data the renderer already holds (a recovered
  // autosave): find its media, make what was found readable.
  ipcMain.handle('take_pending_project_open', () => {
    const filePath = pendingProjectOpen;
    pendingProjectOpen = null;
    return filePath;
  });
  ipcMain.handle('prepare_project_media', async (_, args) => {
    const { dir } = mediaRequest(args);
    const prepared = await prepareProjectContent(args.json, dir);
    try { pathGrants.registerProjectData(JSON.parse(prepared.content), dir); } catch { /* not JSON */ }
    return prepared;
  });

  // Window controls for the frameless editor. On Windows/Linux the native
  // preview underlay requires a transparent BrowserWindow, which drops the OS
  // title bar — so the DOM toolbar carries min/maximize/close, wired here.
  ipcMain.handle('win_minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.handle('win_maximize_toggle', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('win_is_maximized', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return !!(win && !win.isDestroyed() && win.isMaximized());
  });
  ipcMain.handle('win_close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });

  // Toolbar-as-title-bar drag. `-webkit-app-region: drag` can move the window
  // but Chromium then swallows all mouse input over that region in the browser
  // process, so the renderer never sees the double-click that should maximize.
  // Driving the move from here instead keeps both gestures working: the
  // renderer reports press/release, and we follow the OS cursor directly so no
  // renderer-side coordinate or DPI conversion is involved.
  let winDragTimer = null;
  let winDragOrigin = null;
  const stopWindowDrag = () => {
    if (winDragTimer) clearInterval(winDragTimer);
    winDragTimer = null;
    winDragOrigin = null;
  };
  ipcMain.handle('win_drag_start', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.isMaximized()) return false;
    stopWindowDrag();
    const cursor = screen.getCursorScreenPoint();
    const [wx, wy] = win.getPosition();
    winDragOrigin = { cx: cursor.x, cy: cursor.y, wx, wy };
    winDragTimer = setInterval(() => {
      if (!win || win.isDestroyed() || !winDragOrigin) return stopWindowDrag();
      const p = screen.getCursorScreenPoint();
      win.setPosition(
        winDragOrigin.wx + (p.x - winDragOrigin.cx),
        winDragOrigin.wy + (p.y - winDragOrigin.cy),
      );
    }, 8);
    return true;
  });
  ipcMain.handle('win_drag_end', () => {
    stopWindowDrag();
    return true;
  });

  // Native renderer bridge. Electron is the long-term UI shell for 2.0;
  // the render core runs as a separate Rust/wgpu process so a renderer
  // crash does not take the control surface down.
  ipcMain.handle('native_preview_attach', async (_event, args = {}) => {
    return attachNativeEditorPreview(args?.rect ?? args);
  });

  ipcMain.handle('native_preview_update', async (_event, args = {}) => {
    return updateNativeEditorPreview(args?.rect ?? args);
  });

  ipcMain.handle('native_preview_set_overlay', async (_event, args = {}) => {
    const addon = nativePreviewAddon || loadNativePreviewAddon();
    if (!addon || typeof addon.setOverlay !== 'function') return getNativePreviewStatus();
    try {
      addon.setOverlay(args?.overlay ?? args ?? {});
    } catch (err) {
      nativePreviewAddonLoadError = err?.message || String(err);
    }
    return getNativePreviewStatus();
  });

  ipcMain.handle('native_preview_detach', async (_event, args = {}) => {
    return detachNativeEditorPreview(args?.reason || 'ipc-detach');
  });

  ipcMain.handle('native_preview_get_status', async () => {
    return getNativePreviewStatus();
  });

  ipcMain.handle('native_preview_dome_view', async (_event, args = {}) => {
    const wanted = !!args?.on;
    if (wanted !== nativePreviewDomeViewWanted) {
      nativePreviewDomeViewWanted = wanted;
      // Switch on the next pump tick rather than after the cache's poll window.
      nativePreviewNextTexturePollAt = 0;
    }
    return { on: nativePreviewDomeViewWanted };
  });

  // ── Native output live recording (main-process IOSurface capture) ──
  ipcMain.handle('native_output_recording_start', async (event, args = {}) => {
    try {
      const result = await startNativeOutputRecording(args);
      if (result?.success) watchNativeRecordingOwner(nativeOutputRecording, event.sender);
      return result;
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('native_recording_codecs', async () => {
    try {
      return { success: true, ...(await nativeRecordingCodecs()) };
    } catch (err) {
      return { success: false, error: err?.message || String(err), codecs: [] };
    }
  });
  ipcMain.handle('native_output_recording_stop', async () => {
    try {
      return await stopNativeOutputRecording();
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── Deck confidence monitors ──
  // Two small named presenter views (deck-a / deck-b) fed by the core's
  // bank-monitor shared textures. The addon's per-view display-link pump
  // repaints on its own; this pump only refreshes surface bindings.
  // Lets a slice window ask whether the core is presenting it natively. If
  // so it skips its own WebGL render entirely and stays transparent.
  ipcMain.handle('slice_native_presentation_state', async (_event, args = {}) => {
    const sliceId = typeof args?.sliceId === 'string' ? args.sliceId : '';
    return {
      active: !!sliceId && sliceNativeAttached.has(sliceId),
      // `pending` tells the slice window to wait rather than start its own
      // renderer — the attach probe is still in flight.
      pending: !!sliceId && sliceNativePending.has(sliceId),
      platform: process.platform,
    };
  });

  ipcMain.handle('deck_monitor_attach', async (_event, args = {}) => {
    if (!['darwin', 'win32'].includes(process.platform)) return { attached: false, reason: 'unsupported platform' };
    const addon = nativePreviewAddon || loadNativePreviewAddon();
    if (!addon || typeof addon.monitorAttach !== 'function') {
      return { attached: false, reason: 'presenter addon lacks monitor support' };
    }
    if (!mainWindow || mainWindow.isDestroyed()) return { attached: false };
    const monitors = Array.isArray(args?.monitors) ? args.monitors : [];
    try {
      const handle = mainWindow.getNativeWindowHandle();
      if (!Buffer.isBuffer(handle) || handle.length === 0) return { attached: false };
      for (const monitor of monitors) {
        const name = typeof monitor?.name === 'string' ? monitor.name : '';
        if (!name || !monitor?.rect) continue;
        if (addon.monitorAttach(name, handle, nativePreviewAddonRect(normalizeNativePreviewRect(monitor.rect), monitor.rect))) {
          deckMonitorAttachedNames.add(name);
        }
      }
      startDeckMonitorPump();
      return { attached: deckMonitorAttachedNames.size > 0 };
    } catch (err) {
      console.warn('[DeckMonitor] attach failed:', err?.message || err);
      return { attached: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('deck_monitor_detach', async () => {
    stopDeckMonitorPump();
    const addon = nativePreviewAddon;
    if (addon && typeof addon.monitorDetach === 'function') {
      for (const name of deckMonitorAttachedNames) {
        try { addon.monitorDetach(name); } catch { /* teardown best-effort */ }
      }
    }
    deckMonitorAttachedNames.clear();
    return { attached: false };
  });

  // ── Stage Presenter: which screen is which, and the speaker monitor ──
  // Every display shows a big number for a few seconds, numbered left to
  // right, so someone setting up a room can match screens to the stage.
  // Stage Presenter: a deck's print layout (built in the renderer) as a PDF.
  // A hidden window with no node access loads it from a temp file, waits for
  // its slides to draw (the page sets its title to "ready"), and prints.
  ipcMain.handle('deck_print_pdf', async (_event, args = {}) => {
    const html = typeof args.html === 'string' ? args.html : '';
    const width = Math.max(200, Math.min(4000, Number(args.width) || 1280));
    const height = Math.max(200, Math.min(6000, Number(args.height) || 720));
    if (!html || html.length > 400 * 1024 * 1024) return { ok: false, error: 'Nothing to print.' };
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'ghost-deck-print-'));
    const file = path.join(dir, 'deck.html');
    let win = null;
    try {
      fs.writeFileSync(file, html, 'utf8');
      win = new BrowserWindow({
        show: false, width, height,
        // Offscreen: a hidden window runs no animation frames, and the
        // slides draw on their first few.
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true },
      });
      await win.loadFile(file);
      const started = Date.now();
      while (win.webContents.getTitle() !== 'ready' && Date.now() - started < 30000) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const data = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        margins: { marginType: 'none' },
      });
      return { ok: true, bytes: new Uint8Array(data) };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
  });

  // The speaker view on a monitor of its own (the floor monitor). The editor
  // sends it what to show; it sends back the presenter's clicks.
  ipcMain.handle('speaker_view_open', (_event, args = {}) => {
    const displayId = Number(args?.displayId);
    const display = screen.getAllDisplays().find((d) => d.id === displayId) || null;
    if (!display) return { ok: false, error: 'That display is not connected.' };
    if (speakerViewWindow && !speakerViewWindow.isDestroyed()) {
      showOnDisplayFullscreen(speakerViewWindow, display);
      return { ok: true };
    }
    const win = new BrowserWindow({
      x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
      title: 'Ghost Arcade Speaker view',
      frame: false, show: false, autoHideMenuBar: true, backgroundColor: '#07080c',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.setMenuBarVisibility(false);
    speakerViewWindow = win;
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
    if (useRendererDevServer()) win.loadURL(`${devUrl}?mode=speaker-view`);
    else win.loadFile(rendererIndexHtml(), { query: { mode: 'speaker-view' } });
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        showOnDisplayFullscreen(win, display);
        if (speakerViewState) win.webContents.send('speaker-view-state', speakerViewState);
      }
    });
    win.on('closed', () => {
      if (speakerViewWindow === win) speakerViewWindow = null;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('speaker-view-closed');
    });
    return { ok: true };
  });
  ipcMain.handle('speaker_view_close', () => {
    if (speakerViewWindow && !speakerViewWindow.isDestroyed()) speakerViewWindow.close();
    speakerViewWindow = null;
    speakerViewState = null;
    return { ok: true };
  });
  ipcMain.handle('speaker_view_state', (_event, state) => {
    // The deck comes only when it changed; steps and the timer come every time.
    speakerViewState = state && typeof state === 'object' ? { ...(speakerViewState || {}), ...state } : null;
    if (speakerViewWindow && !speakerViewWindow.isDestroyed() && state && typeof state === 'object') speakerViewWindow.webContents.send('speaker-view-state', state);
    return { ok: true };
  });
  // A click on the monitor's own buttons (or a clicker plugged into it).
  ipcMain.handle('speaker_view_command', (_event, args = {}) => {
    const command = args?.command;
    const allowed = ['next', 'back', 'stop', 'pause', 'reset', 'overview'];
    if (!allowed.includes(command)) return { ok: false };
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('speaker-view-command', command);
    return { ok: true };
  });

  // ── Preview monitor ──
  ipcMain.handle('preview_monitor_get_state', () => previewMonitorPublicState());
  ipcMain.handle('preview_monitor_open', (_event, args = {}) => {
    clearPreviewMonitorReopenTimer();
    const displayId = Number(args?.displayId);
    const display = screen.getAllDisplays().find((d) => d.id === displayId) || null;
    return openPreviewMonitor(display, args?.layout);
  });
  ipcMain.handle('preview_monitor_close', () => {
    // Closed on purpose: it does not come back when a display is plugged in.
    previewMonitorWanted = null;
    clearPreviewMonitorReopenTimer();
    closePreviewMonitorWindow();
    broadcastPreviewMonitorState();
    return { ok: true };
  });
  ipcMain.handle('preview_monitor_set_layout', (_event, args = {}) => {
    if (previewMonitorWanted) previewMonitorWanted = { ...previewMonitorWanted, layout: args?.layout === 'program' ? 'program' : 'multiview' };
    broadcastPreviewMonitorState();
    return previewMonitorPublicState();
  });
  // From the Preview monitor's page: where it drew each picture.
  ipcMain.handle('preview_monitor_tiles', (event, args = {}) => {
    if (!previewMonitorWindow || previewMonitorWindow.isDestroyed() || event.sender !== previewMonitorWindow.webContents) return { ok: false };
    return { ok: placePreviewMonitorTiles(args?.tiles, args?.pixelRatio) };
  });
  // From the main window: tempo, beat, block, crossfader, recording.
  ipcMain.handle('preview_monitor_status', (_event, status = {}) => {
    const decks = !!status?.decks;
    if (decks !== previewMonitorDecks) {
      previewMonitorDecks = decks;
      broadcastPreviewMonitorState();
    }
    if (previewMonitorWindow && !previewMonitorWindow.isDestroyed()) previewMonitorWindow.webContents.send('preview-monitor-status', status);
    return true;
  });

  // Pointer-rate viewport mutations must never wait behind scene rebuilds,
  // media uploads, readiness probes, or request/response timeouts. Keep only
  // the newest geometry for each layer and write it to the core on the next
  // main-process turn as an id=0 notification.
  const pendingNativeViewportInteractions = new Map();
  let nativeViewportInteractionFlushScheduled = false;
  const flushNativeViewportInteractions = () => {
    nativeViewportInteractionFlushScheduled = false;
    const pending = Array.from(pendingNativeViewportInteractions.values());
    pendingNativeViewportInteractions.clear();
    for (const interaction of pending) {
      nativeRendererBroker.notify('set_layer_interaction', interaction);
    }
  };
  ipcMain.handle('native_viewport_set_layer_interaction', async (_event, args = {}) => {
    const layerId = typeof args?.layer_id === 'string' ? args.layer_id.trim() : '';
    if (!layerId) return { accepted: false };
    pendingNativeViewportInteractions.set(layerId, { ...args, layer_id: layerId });
    if (!nativeViewportInteractionFlushScheduled) {
      nativeViewportInteractionFlushScheduled = true;
      setImmediate(flushNativeViewportInteractions);
    }
    return { accepted: true };
  });

  for (const cmd of nativeRendererCommandNames()) {
    ipcMain.handle(cmd, async (_event, args = {}) => {
      if (cmd === 'native_renderer_set_output_window' && process.platform === 'darwin') {
        // The core activates its own process to raise the output window,
        // which takes the menu bar from the editor (see output-focus.cjs).
        const focused = BrowserWindow.getFocusedWindow();
        const result = await nativeRendererBroker.invokeFromRenderer(cmd, args);
        const config = args?.config ?? args;
        const editor = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
        if (editor && focused && !focused.isDestroyed() && shouldRestoreEditorFocus({
          platform: process.platform,
          config,
          editorWasFocused: true,
          sameDisplay: outputOnEditorDisplay(screen, editor.getBounds(), config),
        })) {
          setTimeout(() => {
            if (focused.isDestroyed()) return;
            app.focus({ steal: true });
            focused.focus();
          }, 60);
        }
        return result;
      }
      if (cmd !== 'native_renderer_start') {
        if (cmd === 'native_renderer_stop') {
          detachNativeEditorPreview('native-renderer-stop');
          // Their frames have nowhere to go; the sync reopens them on restart.
          jsSourceHost.closeAll();
        }
        if (cmd === 'native_renderer_set_output_window' && isWin) {
          // DIP display bounds become physical pixels here, where every
          // display's scale is known (see output-window-placement.js).
          return nativeRendererBroker.invokeFromRenderer(cmd, physicalOutputWindowArgs(args,
            (rect) => screen.dipToScreenRect(null, rect)));
        }
        return nativeRendererBroker.invokeFromRenderer(cmd, args);
      }
      const startArgs = args && typeof args === 'object' ? { ...args } : {};
      const config = startArgs.config && typeof startArgs.config === 'object'
        ? { ...startArgs.config }
        : {};
      const wantsEditorPreviewWindowPresenter =
        config.editor_preview_window_presenter === true ||
        startArgs.editor_preview_window_presenter === true;
      if (wantsEditorPreviewWindowPresenter && mainWindow && !mainWindow.isDestroyed() && !config.editor_parent_window_handle_hex) {
        try {
          const handle = mainWindow.getNativeWindowHandle();
          if (Buffer.isBuffer(handle) && handle.length > 0) {
            config.editor_parent_window_handle_hex = handle.toString('hex');
            config.editor_parent_window_handle_platform =
              process.platform === 'darwin' ? 'appkit-nsview'
                : process.platform === 'win32' ? 'win32-hwnd'
                  : process.platform;
          }
        } catch (err) {
          console.warn('[NativeRenderer] failed to read main window native handle:', err?.message || err);
        }
      }
      return nativeRendererBroker.invokeFromRenderer(cmd, { ...startArgs, config });
    });
  }

  ipcMain.handle('js_source_open', (_event, args = {}) => jsSourceHost.open(args));
  ipcMain.handle('js_source_close', (_event, args = {}) => jsSourceHost.close(args?.id));
  ipcMain.handle('js_source_paint', (_event, args = {}) => jsSourceHost.setPainting(args?.id, args?.paint));
  ipcMain.handle('js_source_params', (_event, args = {}) => jsSourceHost.setParams(args?.id, args?.values));
  ipcMain.handle('js_source_audio', (_event, args = {}) => jsSourceHost.setAudio(args?.fields));
  ipcMain.handle('js_source_status', () => jsSourceHost.status());
  ipcMain.handle('js_source_thumbnail', (_event, args = {}) => jsSourceHost.thumbnail(args));
  ipcMain.handle('js_source_trial', (_event, args = {}) => jsSourceHost.trial(args));
  // Render to video: the pages on the render's clock, a frame at a time.
  ipcMain.handle('js_source_render_clock', (_event, args = {}) => jsSourceHost.setRenderClock(args));
  ipcMain.handle('js_source_step', (_event, args = {}) => jsSourceHost.step(args));
  ipcMain.on('ghost-js:stepped', (event, n) => jsSourceHost.noteStepped(event.sender, n));
  ipcMain.on('ghost-js:report', (event, report) => jsSourceHost.noteReport(event.sender, report));
  ipcMain.handle('js_source_midi', (_event, args = {}) => jsSourceHost.setMidi(args?.events));
  ipcMain.handle('js_source_resume', (_event, args = {}) => jsSourceHost.resume(args?.id));
  ipcMain.on('ghost-js:drew', (event, tick) => jsSourceHost.noteDrew(event.sender, tick));
  ipcMain.handle('js_source_message', (_event, args = {}) => jsSourceHost.message(args));
  // Public sketches from the p5.js Web Editor. The renderer passes only a
  // username and a sketch id; the URLs are built in p5-editor-import.cjs.
  const p5EditorImport = require('./p5-editor-import.cjs');
  ipcMain.handle('p5_editor_list_sketches', (_event, args = {}) => p5EditorImport.listSketches(args?.username));
  ipcMain.handle('p5_editor_get_sketch', (_event, args = {}) => p5EditorImport.getSketch(args?.username, args?.id));

  // License IPC removed in OSS build — every install is unlocked, no
  // activation, no machine fingerprinting, no online validation.

  // --- Error reporting to ghostarcade.live ---
  const ERROR_REPORT_URL = 'https://ghostarcade.live/api/error-report';
  const ERROR_REPORT_QUEUE = [];
  let errorReportInFlight = false;

  async function flushErrorReports() {
    if (errorReportInFlight || ERROR_REPORT_QUEUE.length === 0) return;
    errorReportInFlight = true;
    const report = ERROR_REPORT_QUEUE.shift();
    try {
      await fetch(ERROR_REPORT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(10000),
      });
    } catch (e) {
      // Silently drop — don't let error reporting break the app
      console.warn('[ErrorReport] Failed to send:', e.message);
    }
    errorReportInFlight = false;
    if (ERROR_REPORT_QUEUE.length > 0) setTimeout(flushErrorReports, 1000);
  }

  // Renderer → main log forwarding. Appends a line to the same
  // ghost-arcade-debug.log file the main process writes to, so debug
  // messages from renderer code end up in one place.
  ipcMain.handle('debug_log', (_e, msg) => {
    try {
      const line = typeof msg === 'string' ? msg : JSON.stringify(msg);
      fs.appendFileSync(_logFile, `[RENDERER] ${new Date().toISOString()} ${line}\n`);
    } catch {}
    return true;
  });

  // A phone's auto-map run, for debugging real scans: its photos, decode and
  // faces as the phone sent them, plus the overlay and verification photos.
  // Written to userData/diagnostics/automap/<stamp>/ (plain names only), with
  // a one-line summary in the debug log.
  ipcMain.handle('save_automap_diagnostics', (_e, args) => {
    try {
      const stamp = String(args?.stamp ?? '');
      if (!/^[\w.-]{1,80}$/.test(stamp) || /^\.+$/.test(stamp)) return { success: false, error: 'Invalid run name' };
      const dir = path.join(app.getPath('userData'), 'diagnostics', 'automap', stamp);
      fs.mkdirSync(dir, { recursive: true });
      const written = [];
      let total = 0;
      for (const [name, value] of Object.entries(args?.files ?? {})) {
        if (!/^[\w.-]{1,64}\.(json|jpg|png|txt)$/.test(name) || typeof value !== 'string') continue;
        // Images arrive as data URLs; everything else as text.
        const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(value);
        const body = match ? Buffer.from(match[2], 'base64') : Buffer.from(value, 'utf8');
        total += body.length;
        if (total > 80 * 1024 * 1024) break;
        fs.writeFileSync(path.join(dir, name), body);
        written.push(name);
      }
      if (typeof args?.summary === 'string') fs.appendFileSync(_logFile, `[AUTOMAP] ${new Date().toISOString()} ${args.summary.slice(0, 2000)} -> ${dir} (${written.join(', ')})\n`);
      return { success: true, path: dir, files: written };
    } catch (err) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // Help and the render-core error both offer the log: show the folder with
  // the current log selected, so the user can attach it to a report.
  ipcMain.handle('open_log_folder', async () => {
    _flushLogBuffer(true);
    if (fs.existsSync(_logFile)) shell.showItemInFolder(_logFile);
    else await shell.openPath(_logDir);
    return { success: true, path: _logFile };
  });

  ipcMain.handle('report_error', async (_, args) => {
    try {
      const { error, stack, context, severity } = args || {};
      if (!error) return { queued: false };

      // OSS build has no license / machine ID — leave both null in the
      // crash report so any self-hosted error endpoint can still parse the
      // payload shape but won't get user-identifying data.
      const licenseKey = null;
      const machineId = null;

      const report = {
        licenseKey,
        machineId,
        appVersion: app.getVersion(),
        product: PRODUCT_NAME,
        platform: process.platform,
        error: String(error).slice(0, 2000),
        stack: stack ? String(stack).slice(0, 10000) : undefined,
        context: context ? String(context).slice(0, 200) : undefined,
        severity: ['crash', 'error', 'warning'].includes(severity) ? severity : 'error',
        timestamp: new Date().toISOString(),
        metadata: {
          electron: process.versions.electron,
          node: process.versions.node,
          chrome: process.versions.chrome,
          arch: process.arch,
        },
      };

      // Queue up to 50 reports max
      if (ERROR_REPORT_QUEUE.length < 50) {
        ERROR_REPORT_QUEUE.push(report);
        flushErrorReports();
      }
      return { queued: true };
    } catch {
      return { queued: false };
    }
  });
}

// ============================================================
// Permissions — auto-grant webcam/media for fluid camera feed
// ============================================================
function setupPermissions() {
  // Whitelist of permissions the app legitimately needs.
  // 'midi' / 'midiSysex' added in v0.3.7 — without them, navigator.requestMIDIAccess()
  // was silently rejected on macOS (Chromium's macOS MIDI backend hard-requires the
  // granted permission), which is why MIDI controllers never appeared in Settings on
  // Mac. Windows happened to grant it via a different code path in older Electron
  // builds, masking the bug. Both platforms now go through this allowlist.
  const SAFE_PERMISSIONS = new Set([
    'media',
    'display-capture',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
    'local-fonts',
    'midi',
    'midiSysex',
    // Choosing the sound card the show audio plays on (AudioContext.setSinkId).
    'speaker-selection',
  ]);

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (SAFE_PERMISSIONS.has(permission)) {
      callback(true);
      return;
    }
    console.warn(`[Permissions] Denying '${permission}' request`);
    callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return SAFE_PERMISSIONS.has(permission);
  });

  // System audio capture: getDisplayMedia() needs an explicit handler in
  // Electron or it throws "Not supported". We now expose BOTH screens and
  // windows via the IPC `screen_sources_list` (used by the SRC tab's
  // capture chooser modal) and also keep this fallback handler for any
  // code path that still uses navigator.mediaDevices.getDisplayMedia()
  // directly — namely the audio analyzer's system-audio capture.
  //
  // The audio analyzer doesn't care which video source it gets back (it
  // uses the audio track and discards the video). It DOES care that the
  // returned stream has a loopback audio track.
  //
  // useSystemPicker is set to FALSE here on purpose. When true on macOS
  // 15+ Electron defers to the OS native picker; the OS picker may
  // return a stream WITHOUT an audio track unless the user explicitly
  // toggles "Share audio" in the picker. Result: the analyzer throws
  // "No audio track available" and the user has no idea what to do.
  // Setting useSystemPicker:false makes Electron invoke our callback
  // directly and honor our `audio: 'loopback'` request unconditionally
  // — system audio capture "just works" with no extra prompt. Screen
  // SELECTION (different feature) goes through the IPC path in
  // MediaTray.svelte's startScreenCapture(), unaffected by this.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const primaryScreen = sources.find(s => s.id.startsWith('screen:')) || sources[0];
      if (primaryScreen) {
        console.log(`[DisplayMedia] Granting loopback audio + auto-pick screen: ${primaryScreen.name}`);
        callback({ video: primaryScreen, audio: 'loopback' });
      } else {
        console.warn('[DisplayMedia] No screen sources available');
        callback({});
      }
    } catch (err) {
      console.error('[DisplayMedia] Error getting sources:', err);
      callback({});
    }
  }, { useSystemPicker: false });
}

// ============================================================
// Windows
// ============================================================

function createMainWindow() {
  mainWindow = new BrowserWindow({
    show: false,
    width: 1600,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    title: PRODUCT_NAME,
    // Keep the real OS window chrome even though the editor content is
    // transparent on macOS for the embedded Metal preview underlay. Relying
    // on Electron's implicit transparent-window style can drop the title bar
    // and traffic lights, leaving the editor looking like a floating panel.
    // Windows/Linux run frameless: the transparent window the native preview
    // underlay needs has no usable OS title bar anyway, and Chromium only
    // honours `-webkit-app-region: drag` (which makes the toolbar act as the
    // caption — drag to move, double-click to maximize) on a frameless window.
    frame: process.platform === 'darwin',
    ...(process.platform === 'darwin' ? {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 9 },
    } : {}),
    // Windows joins macOS in transparent-Chromium mode so the editor canvas is a
    // real hole the native preview underlay shows through (the whole DOM stack —
    // body/#app/canvas-container — already computes to rgba(0,0,0,0)). App panels
    // paint opaque, so nothing but the canvas hole is see-through.
    backgroundColor: process.platform === 'darwin' || process.platform === 'win32' ? '#00000000' : '#05070b',
    transparent: process.platform === 'darwin' || process.platform === 'win32',
    hasShadow: true,
    autoHideMenuBar: true,
    // Window icon — single source-of-truth lives in build-resources/icons.
    // Was previously pointing at src-tauri/icons/icon.png (legacy from a
    // Tauri prototype that no longer exists in this repo); Electron logged
    // "Failed to load image" on every launch and fell back to its default
    // icon. Switched to .png on all platforms here because BrowserWindow
    // accepts PNG everywhere; .icns/.ico are only needed for the packaged
    // bundles which electron-builder pulls automatically.
    icon: path.join(__dirname, '..', 'build-resources', 'icons', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webgl: true,
      zoomFactor: 1.0,
      // The editor's render loop drives Spout/NDI/WLED sends and the
      // audio/modulation broadcasts. Chromium suspends rAF in fully
      // occluded windows by default — minimizing the editor (or covering
      // it with another app) mid-show would freeze every editor-driven
      // output. Every other window in this file already disables it.
      backgroundThrottling: false,
    },
  });

  // Keep Chromium alpha-capable for the embedded Metal underlay, but make the
  // owning NSWindow itself opaque before the first renderer frame arrives.
  // The native addon reapplies this contract on every preview attach/update.
  stabilizeNativeEditorHost();
  mainWindow.once('ready-to-show', () => {
    stabilizeNativeEditorHost();
    // The editor opens filling the screen; the toolbar button restores it.
    mainWindow?.maximize();
    mainWindow?.show();
  });
  // Electron can recreate/reconfigure its native host on fullscreen and
  // renderer navigation. Reassert the backing without painting over Chromium.
  for (const event of ['show', 'hide', 'minimize', 'restore', 'enter-full-screen', 'leave-full-screen', 'resize', 'move']) {
    mainWindow.on(event, stabilizeNativeEditorHost);
  }
  // Windows raises only the editor window on activation; its native preview
  // and deck monitor underlays must be re-stacked behind it straight away or
  // the app in front shows through their holes.
  if (process.platform === 'win32') {
    mainWindow.on('focus', stabilizeNativeEditorHost);
    // Another app's window can also come between the editor and its underlays
    // without the editor being focused, and an idle preview never re-stacks
    // them, so check a few times a second (it only acts when something moved).
    const underlayWatch = setInterval(restackNativeEditorUnderlays, 200);
    mainWindow.once('closed', () => clearInterval(underlayWatch));
  }
  mainWindow.webContents.on('did-finish-load', stabilizeNativeEditorHost);

  if (process.platform === 'darwin') {
    mainWindow.setWindowButtonVisibility(true);
  } else {
    // Frameless editor: the toolbar draws its own maximise/restore button and
    // follows the window however it was maximised (double-click, snap, OS).
    let lastMaximized = null;
    const sendMaximized = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const maximized = mainWindow.isMaximized();
      if (maximized === lastMaximized) return;
      lastMaximized = maximized;
      mainWindow.webContents.send('win-maximized-changed', maximized);
    };
    for (const event of ['maximize', 'unmaximize', 'restore', 'resize']) mainWindow.on(event, sendMaximized);
    mainWindow.webContents.on('did-finish-load', () => { lastMaximized = null; sendMaximized(); });
  }

  if (process.platform === 'win32' && typeof mainWindow.hookWindowMessage === 'function') {
    // Double-click the toolbar to maximize/restore, like a real title bar.
    // Chromium handles mouse input over `-webkit-app-region: drag` inside the
    // browser process, so the renderer never receives a dblclick there — the
    // gesture arrives as a non-client caption double-click instead.
    const WM_NCLBUTTONDBLCLK = 0x00a3;
    if (process.env.GA_DEBUG_CAPTION === '1') {
      for (const msg of [0x00a1, 0x00a3, 0x0201, 0x0203, 0x00a0, 0x0084]) {
        try {
          mainWindow.hookWindowMessage(msg, () => console.log(`[Caption] msg 0x${msg.toString(16)}`));
        } catch {}
      }
    }
    try {
      mainWindow.hookWindowMessage(WM_NCLBUTTONDBLCLK, () => {
        if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isMaximizable()) return;
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
      });
    } catch (err) {
      console.warn('[Main] Could not hook caption double-click:', err?.message || err);
    }
  }

  // Force zoom factor to 1.0 to prevent DPI scaling from misaligning overlays
  mainWindow.webContents.setZoomFactor(1.0);

  // Platform-specific menu handling
  if (process.platform === 'darwin') {
    // macOS: native app menu required for Copy/Paste/Undo to work in text fields
    const { Menu } = require('electron');
    const template = [
      {
        label: PRODUCT_NAME,
        submenu: [
          { label: `About ${PRODUCT_NAME}`, role: 'about' },
          { type: 'separator' },
          { label: 'Settings', accelerator: 'Cmd+,', click: () => mainWindow?.webContents.send('open-settings') },
          { type: 'separator' },
          { label: 'Hide Ghost Arcade', accelerator: 'Cmd+H', role: 'hide' },
          { label: 'Hide Others', accelerator: 'Cmd+Alt+H', role: 'hideOthers' },
          { label: 'Show All', role: 'unhide' },
          { type: 'separator' },
          { label: 'Quit Ghost Arcade', accelerator: 'Cmd+Q', role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { label: 'Undo', accelerator: 'Cmd+Z', role: 'undo' },
          { label: 'Redo', accelerator: 'Shift+Cmd+Z', role: 'redo' },
          { type: 'separator' },
          { label: 'Cut', accelerator: 'Cmd+X', role: 'cut' },
          { label: 'Copy', accelerator: 'Cmd+C', role: 'copy' },
          { label: 'Paste', accelerator: 'Cmd+V', role: 'paste' },
          { label: 'Select All', accelerator: 'Cmd+A', role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { label: 'Toggle Full Screen', accelerator: 'Ctrl+Cmd+F', role: 'togglefullscreen' },
          { type: 'separator' },
          { label: 'Reload', accelerator: 'Cmd+R', role: 'reload' },
          { label: 'Developer Tools', accelerator: 'Alt+Cmd+I', role: 'toggleDevTools' },
        ],
      },
      {
        label: 'Window',
        submenu: [
          { label: 'Minimize', accelerator: 'Cmd+Alt+M', role: 'minimize' },
          { label: 'Close', accelerator: 'Cmd+W', role: 'close' },
          { type: 'separator' },
          { label: 'Bring All to Front', role: 'front' },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    // Windows/Linux: remove menu bar for clean UI
    mainWindow.setMenu(null);
  }

  // In development, load from Vite dev server
  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
  const isDev = useRendererDevServer();

  if (isDev) {
    mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(rendererIndexHtml());
    // An installed code update has a minute to say it started (see
    // electron/updates/code-update.cjs); on its second failed launch the
    // windows go back to the previous good code at once.
    codeUpdates.watchReady((dir) => reloadRendererWindowsFrom(dir));
  }

  // ── window.open() handler for the WebGPU zero-copy output window ──
  // The editor renderer opens the output window via window.open() with
  // `?mode=webgpu-display`. Same-origin window.open from a renderer
  // creates the new BrowserWindow in the SAME renderer process, which
  // is the only way to get true zero-copy VideoFrame transfer through
  // a MessageChannel (cross-process MessageChannelMain silently drops
  // GpuMemoryBuffer-backed VideoFrames in Chromium 130).
  //
  // Editor-side flow (see OutputWindow.svelte / outputSharedTexture-
  // Presenter.ts):
  //   1. invoke('configure_next_output_window', { displayId, width,
  //      height, fullscreen, x, y }) — pre-stages the placement config
  //      that setWindowOpenHandler will read on the next open call
  //   2. window.open(url, 'ga-output', '...') — synchronous; returns
  //      the Window object proxy
  //   3. await output's 'output-ready' message via window message
  //   4. Create local MessageChannel; post port2 to the new window;
  //      use port1 for the editor's pump
  //
  // The new BrowserWindow is captured into the existing `outputWindow`
  // global via `did-create-window` so all the existing placement IPCs
  // (output_toggle_fullscreen, output_set_cursor, move_output_window,
  // close_output_window) continue to operate on it transparently —
  // they see a normal BrowserWindow reference and don't care how it
  // was opened.
  mainWindow.webContents.setWindowOpenHandler((details) => {
    // Only the editor's own page with one of these modes (not any URL that
    // merely contains the text) gets the preload.
    const openMode = appPageMode(details.url, mainWindow.webContents.getURL());
    const isWebgpuOutput = openMode === 'webgpu-display';
    const isSliceDisplay = openMode === 'slice-display';
    if (!isWebgpuOutput && !isSliceDisplay) {
      // Block any other window.open from the renderer — the editor
      // shouldn't be opening arbitrary windows for any other reason.
      // The legacy output modes still go through the IPC create_output_window
      // path, which doesn't trigger this handler.
      return { action: 'deny' };
    }

    // Resolve placement from the pre-staged config (or sensible
    // defaults if the editor opened without configuring). Both the
    // webgpu-display output and the slice-display per-screen window
    // share the same staging IPC + handler so the slice window inherits
    // the same same-process / DOM-accessible properties that let it
    // read the editor's already-warped presentCanvas via window.opener.
    const cfg = pendingOutputWindowConfig || {};
    pendingOutputWindowConfig = null;
    const allDisplays = screen.getAllDisplays();
    let target = screen.getPrimaryDisplay();
    if (cfg.displayId) {
      const found = allDisplays.find(d => d.id === cfg.displayId);
      if (found) target = found;
    }
    const bounds = target.bounds;
    const fullscreen = !!cfg.fullscreen;
    const winW = fullscreen ? bounds.width : Math.max(320, Math.min(8192, Math.round(cfg.width || 1280)));
    const winH = fullscreen ? bounds.height : Math.max(240, Math.min(8192, Math.round(cfg.height || 720)));
    const winX = fullscreen ? bounds.x : Math.round(cfg.x ?? bounds.x + (bounds.width - winW) / 2);
    const winY = fullscreen ? bounds.y : Math.round(cfg.y ?? bounds.y + (bounds.height - winH) / 2);

    // Slice windows are projector-targeted: borderless + always fullscreen
    // matches the legacy `output_open_slice_window` behaviour. Output
    // windows keep the framed, resizable chrome for in-app preview.
    const isSliceWin = isSliceDisplay;
    nextOutputWindowFullscreen = !isSliceWin && fullscreen;
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: winW,
        height: winH,
        x: winX,
        y: winY,
        title: isSliceWin ? 'Ghost Arcade Output — slice' : 'Ghost Arcade Output',
        resizable: !isSliceWin,
        // macOS: slices and fullscreen outputs are borderless projectors,
        // entered once created (setOutputFullScreen).
        frame: !isSliceWin && !(isMac && fullscreen),
        enableLargerThanScreen: isMac && (isSliceWin || fullscreen),
        fullscreen: isMac ? false : (isSliceWin ? true : fullscreen),
        autoHideMenuBar: true,
        skipTaskbar: false,
        backgroundColor: '#000000',
        hasShadow: !isSliceWin && !(isMac && fullscreen),
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webgl: true,
          backgroundThrottling: false,
          // Critical: the new window MUST share the main window's
          // session/partition for window.open same-process semantics
          // to apply. Electron's default behaviour does this, but
          // setting it explicitly removes any future surprise.
          session: mainWindow.webContents.session,
        },
      },
    };
  });

  // Capture the BrowserWindow created via window.open into the
  // `outputWindow` global so existing placement IPCs continue to work
  // against it. Also wire the close handler so we clear the global
  // when the user closes the output window.
  mainWindow.webContents.on('did-create-window', (newWindow, details) => {
    const url = details.url || '';
    const createdMode = appPageMode(url, mainWindow.webContents.getURL());
    const isWebgpuOutput = createdMode === 'webgpu-display';
    const isSliceDisplay = createdMode === 'slice-display';
    if (!isWebgpuOutput && !isSliceDisplay) return;
    if (isSliceDisplay) {
      // Per-screen slice window opened via window.open from the editor.
      // Lives in the SAME renderer process as the editor (Electron groups
      // same-origin window.open targets), so SliceOutputApp can read the
      // editor's already-warped presentCanvas via window.opener.document
      // — that's the whole point of routing slice display through window.open
      // instead of the legacy `output_open_slice_window` IPC (which spawns
      // a separate process whose blendRenderer black-frames on hidden
      // texture upload).
      try {
        const m = url.match(/sliceId=([^&]+)/);
        const sliceId = m ? decodeURIComponent(m[1]) : null;
        if (sliceId) {
          const existing = sliceWindows.get(sliceId);
          if (existing && existing !== newWindow && !existing.isDestroyed()) {
            try { existing.close(); } catch { /* */ }
          }
          sliceWindows.set(sliceId, newWindow);
          newWindow.on('closed', () => {
            if (sliceWindows.get(sliceId) === newWindow) sliceWindows.delete(sliceId);
          });
          console.log(`[Output] slice display window captured (zero-copy) for slice ${sliceId}`);
        }
      } catch (err) {
        console.warn('[Output] slice display capture failed:', err);
      }
      try { newWindow.setMenuBarVisibility(false); } catch { /* */ }
      enterSliceFullscreen(newWindow);
      if (process.env.GHOSTARCADE_SLICE_DEVTOOLS === '1') {
        try { newWindow.webContents.openDevTools({ mode: 'detach' }); } catch { /* */ }
      }
      return;
    }
    outputWindow = newWindow;
    try { newWindow.setMenuBarVisibility(false); } catch { /* */ }
    if (nextOutputWindowFullscreen && isMac) {
      allowMacProjector(newWindow);
      setOutputFullScreen(newWindow, true);
    }
    nextOutputWindowFullscreen = false;
    console.log('[Output] zero-copy output window captured into outputWindow global');
    // DevTools opt-in via env var to match the perf baseline of the
    // legacy output path (devtools allocates extra GPU surfaces +
    // renderer threads). Set GHOSTARCADE_OUTPUT_DEVTOOLS=1 in the
    // shell that runs `npm run desktop` to enable.
    if (process.env.GHOSTARCADE_OUTPUT_DEVTOOLS === '1') {
      try { newWindow.webContents.openDevTools({ mode: 'detach' }); } catch { /* */ }
    }
    newWindow.on('closed', () => {
      if (outputWindow === newWindow) outputWindow = null;
    });
  });

  // Main-window renderer recovery (electron/editor-recovery.cjs): a crashed
  // or hung editor page is reloaded at most three times in a row; a page
  // that answers again, closes or starts loading by itself is never reloaded
  // by an old timer. When the attempts are used up the user is told what
  // happened and what to do, and the log says why (reason, exit code, the
  // render core's adapter and driver, Chromium's GPU, memory).
  const recoveryWindow = mainWindow;
  const editorRecovery = createEditorRecovery({
    reload: () => {
      if (!recoveryWindow.isDestroyed()) recoveryWindow.reload();
    },
    canReload: () => {
      if (recoveryWindow.isDestroyed() || recoveryWindow !== mainWindow) return false;
      const wc = recoveryWindow.webContents;
      return !wc.isDestroyed() && !wc.isCrashed() && !wc.isLoading();
    },
    diagnostics: describeRecoveryDiagnostics,
    log: { info: (m) => console.log(m), warn: (m) => console.warn(m), error: (m) => console.error(m) },
    flush: () => _flushLogBuffer(true),
    onExhausted: (info) => showEditorRecoveryMessage(recoveryWindow, editorRecovery, info),
  });
  // JavaScript sources run for the editor that opened them. A crashed or
  // reloaded editor reopens the ones it still uses; until then the hidden
  // windows would keep painting for nobody.
  // A quit the old page was asked about would never be answered either.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (!details?.isMainFrame || details.isSameDocument) return;
    editorRecovery.navigationStarted();
    jsSourceHost.closeAll();
    quitGuard.reset();
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    jsSourceHost.closeAll();
    quitGuard.reset();
    if (isQuitting || recoveryWindow.isDestroyed()) {
      editorRecovery.closed();
      return;
    }
    // Install mode restarts it under its own rate limit, escalating to a
    // relaunch instead of giving up after three crashes.
    if (installMode.rendererGone(details)) {
      console.error(`[Main] MAIN renderer process gone (reason=${details?.reason}, exitCode=${details?.exitCode}); install mode recovers it. ${describeRecoveryDiagnostics()}`);
      editorRecovery.handedOff('install mode');
      return;
    }
    editorRecovery.gone(details);
  });
  mainWindow.webContents.on('unresponsive', () => {
    // Install mode's heartbeat watchdog handles a hung editor.
    if (installMode.ownsRendererRecovery()) {
      console.warn('[Main] MAIN renderer unresponsive; install mode watchdog handles it');
      editorRecovery.handedOff('install mode');
      return;
    }
    editorRecovery.unresponsive();
  });
  mainWindow.webContents.on('responsive', () => {
    editorRecovery.responsive();
  });

  // Forward renderer console messages to main process log
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (
      message.includes('[Luma]') ||
      message.includes('[lumaFetch]') ||
      message.includes('[http_fetch]') ||
      message.includes('[AutoMap]') ||
      message.includes('AutoMap') ||
      message.includes('[KF') ||
      message.includes('[GPU]') ||       // surface WebGL renderer info from Canvas.svelte
      message.includes('[NativeRendererSync]') || // native render-core bridge diagnostics
      message.includes('[StageFX') ||    // stage-effects engine + native FX bridge diagnostics
      message.includes('[animate-') ||   // animate-tick / animate-dbg diagnostics
      message.includes('[syphon-') ||    // syphon-gate / syphon-path send-flow diagnostics
      message.includes('[Syphon')        // any Syphon-tagged renderer log
    ) {
      console.log(`[Renderer] ${message}`);
    }
    // Also log all errors from renderer
    if (level >= 2) {
      console.log(`[Renderer:err] ${message}`);
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[Main] Main window loaded');
    editorRecovery.loaded();
    logChromiumGpuOnce();
    installMode.pageLoaded();

    // Hot-reload: recreate OSR window when main window reloads (Vite HMR)
    if (spoutOsrWindow && spoutSendActive) {
      console.log(`[${textureShareLabel} OSR] Main window reloaded — recreating OSR window`);
      destroySpoutOsrWindow();
      setTimeout(() => {
        if (spoutSendActive) {
          createSpoutOsrWindow(spoutSendW, spoutSendH);
        }
      }, 3000);
    }
  });

  // Install mode: closing the editor window would end the show. It goes
  // through the same protection as a quit.
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    if (installMode.holdQuit()) event.preventDefault();
  });
  mainWindow.on('closed', () => {
    editorRecovery.closed();
    quitGuard.reset();
    mainWindow = null;
    // Close every performer/display pop-out so the app can actually exit.
    closeAuxiliaryWindows();
  });
}

// 3D Stage Designer pop-out window. Loads the Svelte app with
// `?mode=stage-3d` which mounts Stage3DWindowApp.svelte — an off-screen
// layer renderer (Canvas) + the Stage3DDesigner visible UI. State-sync
// over BroadcastChannel keeps the off-screen renderer's layers in
// lockstep with the editor.
//
// The window is resizable (so users can rearrange between monitors),
// frame: true (so they get OS chrome to drag + close), and persists
// across the editor lifetime only: closing the main app window also
// closes this pop-out so it cannot keep Electron alive by itself.

/*
 * Tell the editor where a sim window ended up.
 *
 * The user asked that dragging a window to another screen be remembered, so the
 * renderer maps these bounds back to a display and stores the assignment. Fired
 * on 'moved' (debounced -- macOS emits it continuously during a drag) and once
 * more when the window closes.
 */
function reportSimWindowDisplay(surface, win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getBounds();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sim-window-moved', { surface, bounds });
    }
  } catch { /* window torn down mid-report */ }
}

/*
 * Sims and the show's full-screen windows. A full-screen output or Screen sits
 * at a raised window level (macOS projector level, see enterMacProjector), so a
 * sim opened or dragged onto that display at the normal level ends up behind
 * it, where show()/focus() cannot bring it back. A sim only sits on a show
 * display when someone put it there; then it is raised above the show, and it
 * drops back to normal as soon as it leaves or the show window closes.
 */
function showWindowDisplayIds() {
  const ids = new Set();
  const add = (win) => {
    if (!win || win.isDestroyed() || !win.isVisible() || !isOutputFullScreen(win)) return;
    try { ids.add(screen.getDisplayMatching(win.getBounds()).id); } catch { /* closing */ }
  };
  add(outputWindow);
  for (const win of sliceWindows.values()) add(win);
  return ids;
}

/** The display a sim opens on: the one asked for, unless the show covers it and nobody chose it. */
function simTargetDisplay(targetDisplayId, explicit) {
  const allDisplays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  // No display asked for means "windowed": beside the editor.
  const asked = allDisplays.find((d) => d.id === targetDisplayId) || null;
  if (!asked) return primary;
  if (!explicit && showWindowDisplayIds().has(asked.id)) {
    const free = allDisplays.find((d) => d.id !== primary.id && !showWindowDisplayIds().has(d.id));
    return free || primary;
  }
  return asked;
}

function syncSimWindowLayer(win) {
  if (!win || win.isDestroyed()) return;
  let onShow = false;
  try { onShow = showWindowDisplayIds().has(screen.getDisplayMatching(win.getBounds()).id); } catch { /* closing */ }
  if (onShow && !win.isFullScreen()) {
    // One level above the projector windows ('status', 1).
    if (isMac) {
      win.setAlwaysOnTop(true, 'status', 2);
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    } else {
      win.setAlwaysOnTop(true, 'pop-up-menu');
    }
    win.__gaAboveShow = true;
    win.moveTop();
  } else if (win.__gaAboveShow) {
    win.setAlwaysOnTop(false);
    if (isMac) win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
    win.__gaAboveShow = false;
  }
}

/** A show window opened, closed or changed full-screen: re-layer both sims. */
function syncSimWindowLayers() {
  syncSimWindowLayer(stage3dWindow);
  syncSimWindowLayer(projectionSimWindow);
}

/** Bring an open sim to the front, above the show if it sits on a show display. */
function revealSimWindow(win) {
  if (!win || win.isDestroyed()) return;
  syncSimWindowLayer(win);
  win.show();
  win.moveTop();
  win.focus();
}

function trackSimWindowMoves(surface, win) {
  if (!win) return;
  let timer = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; reportSimWindowDisplay(surface, win); syncSimWindowLayer(win); }, 400);
  };
  win.on('moved', schedule);
  win.on('close', () => {
    if (timer) { clearTimeout(timer); timer = null; }
    reportSimWindowDisplay(surface, win);
  });
}

function createStage3DWindow(targetDisplayId = null, explicit = false) {
  // Default size: a wide 16:10 that's bigger than typical editor
  // sidebars but doesn't try to fill the whole screen. Users can
  // resize or drag to a second monitor freely.
  const winW = 1400;
  const winH = 900;

  /*
   * The renderer resolves which display this belongs on and passes the id --
   * see src/lib/output/displayAssignment.ts. Picking "first non-primary" here
   * is what made Live Output, Stage Sim and Map Sim all land on the same screen
   * on a projector-plus-monitor rig.
   */
  const target = simTargetDisplay(targetDisplayId, explicit);
  const winX = Math.round(target.bounds.x + (target.bounds.width - winW) / 2);
  const winY = Math.round(target.bounds.y + (target.bounds.height - winH) / 2);

  stage3dWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: winX,
    y: winY,
    title: 'Ghost Arcade — 3D Stage Designer',
    resizable: true,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: '#04060a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webgl: true,
      backgroundThrottling: false,
    },
  });
  stage3dWindow.setMenuBarVisibility(false);
  // While a stage recording or reel is still running or saving (the page
  // says so), closing the window asks before throwing it away. Quitting the
  // app (closeAuxiliaryWindows) does not ask.
  stage3dCaptureBusy = false;
  {
    const win = stage3dWindow;
    let allowClose = false;
    win.on('close', (event) => {
      if (!stage3dCaptureBusy || allowClose || win.__gaForceClose) return;
      event.preventDefault();
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Keep recording', 'Close anyway'],
        defaultId: 0,
        cancelId: 0,
        message: 'A stage recording is still running.',
        detail: 'Closing the Stage Sim now loses it. Stop the recording (or let the reel finish) to keep it.',
      });
      if (choice !== 1) return;
      allowClose = true;
      setImmediate(() => { if (!win.isDestroyed()) win.close(); });
    });
    win.webContents.on('did-start-navigation', (details) => {
      if (details?.isMainFrame && !details.isSameDocument) stage3dCaptureBusy = false;
    });
  }


  // Forward this window's console to the terminal. Only the main window was
  // wired up, so anything that went wrong inside the 3D stage window — the
  // render loop throwing, a WebGL failure — was invisible while debugging.
  stage3dWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2 || message.includes('[Canvas]') || message.includes('[GPU]') || message.includes('[animate-')) {
      console.log(`[Stage3DWindow${level >= 2 ? ':err' : ''}] ${message}`);
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
  const isDev = useRendererDevServer();
  if (isDev) {
    stage3dWindow.loadURL(`${devUrl}?mode=stage-3d`);
  } else {
    stage3dWindow.loadFile(rendererIndexHtml(), {
      search: 'mode=stage-3d',
    });
  }

  trackSimWindowMoves('stageSim', stage3dWindow);
  stage3dWindow.webContents.once('did-finish-load', () => syncSimWindowLayer(stage3dWindow));

  stage3dWindow.on('closed', () => {
    stage3dWindow = null;
    // The 3D stage window owns the native stage scene; when it closes the
    // core must drop the scene or the venue keeps compositing into the 2D
    // output as ghost washes.
    try {
      nativeRendererBroker
        .invoke('native_renderer_set_stage3d_scene', { scene: null })
        .catch(() => {});
    } catch {}
  });
  for (const event of ['minimize', 'restore', 'hide', 'show']) {
    stage3dWindow.on(event, () => publishStage3DVisibility(event === 'minimize' || event === 'hide'));
  }
  stage3dWindow.on('enter-full-screen', () => publishStage3DFullscreenState(true));
  stage3dWindow.on('leave-full-screen', () => publishStage3DFullscreenState(false));
}

function createProjectionSimWindow(targetDisplayId = null, explicit = false) {
  const winW = 1400;
  const winH = 900;

  // Same as Stage Sim: the renderer owns the assignment, this honours it.
  const target = simTargetDisplay(targetDisplayId, explicit);
  const winX = Math.round(target.bounds.x + (target.bounds.width - winW) / 2);
  const winY = Math.round(target.bounds.y + (target.bounds.height - winH) / 2);

  projectionSimWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: winX,
    y: winY,
    title: 'Ghost Arcade — Projection Simulator',
    resizable: true,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: '#05070b',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webgl: true,
      backgroundThrottling: false,
    },
  });
  projectionSimWindow.setMenuBarVisibility(false);

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
  const isDev = useRendererDevServer();
  if (isDev) {
    projectionSimWindow.loadURL(`${devUrl}?mode=projection-sim`);
  } else {
    projectionSimWindow.loadFile(rendererIndexHtml(), {
      search: 'mode=projection-sim',
    });
  }

  trackSimWindowMoves('mapSim', projectionSimWindow);
  projectionSimWindow.once('ready-to-show', () => syncSimWindowLayer(projectionSimWindow));
  projectionSimWindow.webContents.once('did-finish-load', () => syncSimWindowLayer(projectionSimWindow));

  projectionSimWindow.on('closed', () => {
    projectionSimWindow = null;
    // Mirror the stage3d window: drop the native projection-sim scene so
    // its overlay never lingers in the 2D output after the window closes.
    try {
      nativeRendererBroker
        .invoke('native_renderer_set_projection_sim_scene', { scene: null })
        .catch(() => {});
    } catch {}
  });
  projectionSimWindow.on('enter-full-screen', () => publishProjectionSimFullscreenState(true));
  projectionSimWindow.on('leave-full-screen', () => publishProjectionSimFullscreenState(false));
}

// macOS projector windows. Simple fullscreen auto-hides the menu bar and the
// Dock for the whole app, so they disappeared from the main screen while
// Ghost Arcade was in front, and setVisibleOnAllWorkspaces without
// skipTransformProcessType hid the app's Dock icon. Native fullscreen opens a
// separate Space, and a window built with `fullscreen` plus
// `simpleFullscreen` never finishes Electron's transition (close() then waits
// on it forever).
//
// A projector is a borderless window over its display's whole frame,
// menu-bar strip included, kept above the menu bar (level 24) and its status
// items (25), so another app's menu bar can't draw over it either. The rest
// of the Mac is left alone. Output windows that open fullscreen are built
// borderless on macOS so they can do this; a framed window (a windowed
// preview) can't cover the menu-bar strip and uses native fullscreen if it
// is toggled. Other platforms keep native fullscreen.
const macProjectorCapable = new WeakSet();
const macProjectorWindows = new WeakSet();

/** Mark a borderless output window as able to become a macOS projector. */
function allowMacProjector(win) {
  if (isMac && win && !win.isDestroyed()) macProjectorCapable.add(win);
}

function enterMacProjector(win) {
  const display = screen.getDisplayMatching(win.getBounds());
  macProjectorWindows.add(win);
  win.setAlwaysOnTop(true, 'status', 1);
  // skipTransformProcessType: otherwise Electron hides the app's Dock icon.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.setBounds(display.bounds);
}

function leaveMacProjector(win) {
  macProjectorWindows.delete(win);
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  win.setAlwaysOnTop(false);
  win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
  const width = Math.min(1280, Math.round(area.width * 0.8));
  const height = Math.min(720, Math.round(area.height * 0.8));
  win.setBounds({
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  });
}

function setOutputFullScreen(win, on) {
  if (!win || win.isDestroyed()) return;
  if (isMac && macProjectorCapable.has(win)) {
    if (on && !macProjectorWindows.has(win)) enterMacProjector(win);
    else if (!on && macProjectorWindows.has(win)) leaveMacProjector(win);
  } else {
    win.setFullScreen(!!on);
  }
  setImmediate(syncSimWindowLayers);
  if (!win.__gaSimLayerHooked) {
    win.__gaSimLayerHooked = true;
    for (const ev of ['enter-full-screen', 'leave-full-screen', 'closed', 'hide', 'show']) win.on(ev, () => setImmediate(syncSimWindowLayers));
  }
}

function isOutputFullScreen(win) {
  if (!win || win.isDestroyed()) return false;
  return macProjectorWindows.has(win) || win.isFullScreen();
}

/** Borderless full-display screen (slice) window: a projector on macOS.
 *  Other platforms place it with showOnDisplayFullscreen. */
function enterSliceFullscreen(win) {
  if (!isMac || !win || win.isDestroyed()) return;
  allowMacProjector(win);
  setOutputFullScreen(win, true);
}

/** Windows and Linux: show a hidden output window fullscreen on `display`.
 *  A window built with `fullscreen: true` and x/y goes fullscreen on whichever
 *  monitor it is first created on, and with displays at different scales the
 *  constructor's DIP position does not reliably land on the target. Moving the
 *  hidden window there first, then showing it, then going fullscreen, puts it
 *  on the display it was meant for -- and it is checked, and moved again if
 *  it is not. */
/** Stage Presenter's speaker view window, and what it last showed. */
let speakerViewWindow = null;
let speakerViewState = null;

function showOnDisplayFullscreen(win, display) {
  if (!win || win.isDestroyed() || !display?.bounds) return;
  win.setBounds(display.bounds);
  win.show();
  setOutputFullScreen(win, true);
  try {
    const landed = screen.getDisplayMatching(win.getBounds());
    if (landed && landed.id !== display.id) {
      console.warn(`[Output] window landed on display ${landed.id} instead of ${display.id}; moving it`);
      setOutputFullScreen(win, false);
      win.setBounds(display.bounds);
      setOutputFullScreen(win, true);
    }
  } catch (err) {
    console.warn('[Output] could not confirm the output window display:', err?.message || err);
  }
}

function createOutputWindow(width, height, x, y, fullscreen = false, displayId = null, experimentalWebRTC = false, experimentalZeroCopy = false) {
  // Validate dimensions
  width = Math.max(320, Math.min(8192, Number(width) || 1920));
  height = Math.max(240, Math.min(8192, Number(height) || 1080));
  x = Number(x) || 0;
  y = Number(y) || 0;

  if (outputWindow) {
    outputWindow.close();
  }

  // Find the target display
  let targetDisplay = null;
  if (displayId) {
    targetDisplay = screen.getAllDisplays().find(d => d.id === displayId);
  }
  if (!targetDisplay) {
    // Default: pick external display if available, otherwise primary
    const allDisplays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    targetDisplay = allDisplays.find(d => d.id !== primary.id) || primary;
  }

  const bounds = targetDisplay.bounds;

  // If fullscreen, use the display bounds
  const winX = fullscreen ? bounds.x : Math.round(x ?? bounds.x);
  const winY = fullscreen ? bounds.y : Math.round(y ?? bounds.y);
  const winW = fullscreen ? bounds.width : Math.round(width || 1280);
  const winH = fullscreen ? bounds.height : Math.round(height || 720);

  const win = new BrowserWindow({
    width: winW,
    height: winH,
    x: winX,
    y: winY,
    title: 'Ghost Arcade Output',
    resizable: true,
    // macOS fullscreen: a borderless projector, entered below. Elsewhere a
    // fullscreen output is placed hidden and then shown fullscreen on its
    // display (showOnDisplayFullscreen).
    frame: !(isMac && fullscreen),
    enableLargerThanScreen: isMac && fullscreen,
    show: isMac || !fullscreen,
    fullscreen: false,
    autoHideMenuBar: true,
    skipTaskbar: false,
    backgroundColor: '#000000',
    hasShadow: !(isMac && fullscreen),
    // Full screen on macOS: no rounded corners or light window edge, which
    // show as a thin white line round the picture.
    roundedCorners: !(isMac && fullscreen),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webgl: true,
      backgroundThrottling: false,
    },
  });
  outputWindow = win;
  if (fullscreen && isMac) {
    allowMacProjector(win);
    setOutputFullScreen(win, true);
  } else if (fullscreen) {
    showOnDisplayFullscreen(win, targetDisplay);
  }

  // Hide menu bar for clean look
  win.setMenuBarVisibility(false);

  // Load the same Svelte app but in output mode (canvas only, no UI).
  //
  // `webgpu-disable=1` is a belt-and-suspenders guard against the S4
  // WebGPU pilot ever spinning up in this renderer process. The
  // primary defense is the `!isOutputMode && !isOsrMode` gate on the
  // pilot lifecycle/handoff in Canvas.svelte, but the settings store
  // is shared via state-sync — if a future code path bypasses the
  // mode-flag check, this URL override forces the capability probe
  // (webgpuCapability.ts) to report unsupported, which the lifecycle
  // gate also honors. Two independent failsafes, neither of which
  // requires the other to work.
  // Fallback output mode selection. Native render-core output is selected
  // by the renderer before createOutputWindow is invoked; this function
  // covers the non-native paths, in precedence order:
  //
  //   webgpu-display → mounts OutputSharedTextureDisplayApp. Editor
  //                    side runs MediaStreamTrackProcessor on
  //                    canvas.captureStream(60), reads GPU-backed
  //                    VideoFrames, and ships them via a cross-process
  //                    MessagePort (paired below via MessageChannelMain).
  //                    Output side calls
  //                    `device.importExternalTexture({source: frame})`
  //                    and renders a fullscreen quad in WebGPU. True
  //                    zero-copy GPU pipeline — the primary fallback.
  //                    NOTE: `webgpu-disable=1` is NOT appended on this
  //                    path because we *need* WebGPU here. The output
  //                    process is still safe from the S4 pilot because
  //                    OutputSharedTextureDisplayApp doesn't import any
  //                    pilot code; the gate that mattered was the
  //                    legacy `output` mode.
  //
  //   webrtc-display → mounts OutputDisplayApp (legacy WebRTC peer).
  //                    Kept as fallback when WebGPU is unavailable.
  //
  //   output         → mounts SpoutOutputApp (the original full
  //                    renderer with state-sync + per-layer rendering).
  //                    Production default before zero-copy/native output.
  //
  // Auto-DevTools detached so the OutputDisplayApp logs (signaling
  // state, getStats() values when ?stats=1) are visible without
  // hunting for the window's hidden DevTools shortcut.
  let outputMode;
  if (experimentalZeroCopy) outputMode = 'webgpu-display';
  else if (experimentalWebRTC) outputMode = 'webrtc-display';
  else outputMode = 'output';
  console.log(`[Output] Selected mode "${outputMode}" (zeroCopy=${experimentalZeroCopy} webRTC=${experimentalWebRTC})`);
  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
  const isDev = useRendererDevServer();
  // The webgpu-disable URL flag is a belt-and-suspenders guard for
  // legacy / WebRTC display modes where we don't want the S4 pilot
  // capability probe to trip. The new webgpu-display mode requires
  // WebGPU so we omit the flag there.
  const wantWebgpuDisable = outputMode !== 'webgpu-display';
  const queryParts = [`mode=${outputMode}`];
  if (wantWebgpuDisable) queryParts.push('webgpu-disable=1');
  if (isDev) {
    win.loadURL(`${devUrl}?${queryParts.join('&')}`);
    // Auto-DevTools on output is a debugging convenience but it changes
    // the perf profile measurably (devtools allocates extra GPU surfaces
    // + renderer threads). Opt in via env or a launch arg so smoothness
    // benchmarks match the Pro folder's no-devtools baseline. Set
    // GHOSTARCADE_OUTPUT_DEVTOOLS=1 in the shell that runs `npm run
    // desktop` to enable.
    if (process.env.GHOSTARCADE_OUTPUT_DEVTOOLS === '1') {
      try { win.webContents.openDevTools({ mode: 'detach' }); } catch {}
    }
  } else {
    const filePath = rendererIndexHtml();
    const fileQuery = { mode: outputMode };
    if (wantWebgpuDisable) fileQuery['webgpu-disable'] = '1';
    win.loadFile(filePath, { query: fileQuery });
  }

  // (MessageChannelMain pairing removed for webgpu-display mode.
  // Cross-process VideoFrame transfer is silently dropped by Chromium
  // 130's Mojo IPC — only specific Mojo interfaces (RTCRtpSender,
  // MediaStreamTrack) preserve GpuMemoryBuffer handles cross-process,
  // not generic MessagePort. The webgpu-display path is now opened
  // via window.open() from the editor renderer (see
  // setWindowOpenHandler in createMainWindow), putting the output
  // window in the SAME renderer process where MessageChannel
  // transferables work as designed. This IPC path remains for the
  // legacy `output` and `webrtc-display` modes which are unaffected.)

  win.on('closed', () => {
    if (outputWindow === win) {
      outputWindow = null;
    }
  });

  console.log(`[Output] Window created on display "${targetDisplay.label || targetDisplay.id}" at ${winX},${winY} ${winW}x${winH} fullscreen=${fullscreen}`);
}

// ============================================================
// App Lifecycle
// ============================================================

// ── Opening a project from the desktop ──────────────────────────────────
// Double-clicking a .gha (or dropping one on the app icon) opens it here.
// macOS sends 'open-file', also for the file that launched the app; Windows
// and Linux pass it on the command line, to this process or, when the app
// is already running, to it as a second instance. The path waits here until
// the editor asks for it, so a file that arrives while the window is still
// loading is not lost.
let pendingProjectOpen = null;
// .drostic is a Drostic project: the same file, by its own name.
const PROJECT_OPEN_EXTENSIONS = new Set(['.gha', '.drostic']);
function projectFileFromArgs(argv) {
  for (const arg of (argv || []).slice(1)) {
    if (typeof arg !== 'string' || arg.startsWith('-')) continue;
    if (!PROJECT_OPEN_EXTENSIONS.has(path.extname(arg).toLowerCase())) continue;
    try { if (fs.statSync(arg).isFile()) return path.resolve(arg); } catch { /* not a file */ }
  }
  return null;
}
function queueProjectOpen(filePath) {
  if (!filePath || !PROJECT_OPEN_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return;
  // The user chose this file: it may be read and saved back to.
  pathGrants.registerPickedFile(filePath);
  pathGrants.allowWriteFile(filePath);
  pendingProjectOpen = filePath;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    if (!mainWindow.webContents.isLoading()) mainWindow.webContents.send('open-project-file');
  }
}
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  queueProjectOpen(filePath);
});
queueProjectOpen(projectFileFromArgs(process.argv));

app.on('second-instance', (_event, argv) => {
  // Focus existing window when user tries to launch a second instance
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  // Launched by double-clicking a project: open it in this window.
  const projectFile = projectFileFromArgs(argv);
  console.log(`[Main] Another launch handed over${projectFile ? ` ${projectFile}` : ''}`);
  queueProjectOpen(projectFile);
});

// Every web contents: no window.open unless its own handler allows it (the
// editor's, for the output and slice windows), and an app page never
// navigates off the app. A web link opens in the browser instead.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    let current = '';
    try { current = contents.getURL(); } catch { /* closing */ }
    if (!current || isInAppNavigation(url, current)) return;
    event.preventDefault();
    const fromAppPage = /^(file|https?):/i.test(current);
    if (fromAppPage && /^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
  });
});

app.whenReady().then(async () => {
  refreshChromiumGpuInfo();
  startPowerSaveBlocker();

  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    copyright: 'Copyright (c) 2024-2026 Risk Capital Media LLC',
    credits: 'NDI® is a registered trademark of Vizrt NDI AB. https://ndi.video/',
  });

  setupPermissions();
  registerIpcHandlers();

  // Temp folders a killed session left (raw frames, a soundtrack): swept a
  // little after launch, off the startup path. Ours still in use are kept.
  setTimeout(() => {
    require('./temp-dirs.cjs').sweepStaleTempDirs({ fs, path, root: app.getPath('temp'), inUse: liveEncoderTempDirs() })
      .then((removed) => { if (removed.length) console.log(`[Main] removed ${removed.length} stale temp folder(s) from earlier sessions`); })
      .catch(() => {});
  }, 15000).unref?.();

  // Wire up the ghost-asset:// protocol handler. The scheme was registered
  // as privileged at module top so the renderer treats URLs as standard
  // hierarchical (scheme://host/path); the actual byte-streaming happens
  // here. We map `ghost-asset:///<absPath>` → file at <absPath>.
  //
  // Path resolution is strict: only absolute paths, no traversal, and only
  // paths in pathGrants. We do NOT confine to a project directory: users
  // routinely save .gha files that reference media scattered across
  // `C:\Users\*\Videos`, network drives, external SSDs, etc. Instead a
  // path is served when the user picked or dropped it, a project file the
  // main process read refers to it as media, or it sits in an app asset
  // folder. Page content alone cannot name a file to read.
  // Wrap a Response to add CORS headers. WebGL refuses to sample a video
  // texture loaded cross-origin unless the response advertises
  // Access-Control-Allow-Origin AND the <video crossOrigin="anonymous">
  // attribute was set before src. Without these headers Three.js throws
  // "SecurityError: Failed to execute 'texImage2D' ... contains
  // cross-origin data" on every frame.
  const addCorsHeaders = (resp) => {
    const headers = new Headers(resp.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    headers.set('Access-Control-Allow-Headers', '*');
    headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    });
  };

  protocol.handle(SKETCH_PAGE_SCHEME, (request) => sketchPages.respond(request.url));

  protocol.handle('ghost-asset', async (request) => {
    try {
      // CORS preflight — answer immediately, no file read needed.
      if (request.method === 'OPTIONS') {
        return addCorsHeaders(new Response(null, { status: 204 }));
      }
      const url = new URL(request.url);
      // For URL "ghost-asset:///C:/Users/x/v.mp4":
      //   url.pathname = "/C:/Users/x/v.mp4"
      // Strip the leading slash and decode percent-encoding back to a
      // raw filesystem path. On Windows we get back drive-letter form
      // (`C:/Users/x/v.mp4`); on POSIX we get an absolute path.
      let p = decodeURIComponent(url.pathname);
      if (p.startsWith('/') && /^\/[A-Za-z]:\//.test(p)) {
        p = p.slice(1); // strip leading slash on Windows drive paths
      }
      const normalized = path.normalize(p);
      if (!path.isAbsolute(normalized) || climbsUp(normalized)) {
        return addCorsHeaders(new Response('Bad path', { status: 400 }));
      }
      if (!pathGrants.canRead(normalized)) {
        return addCorsHeaders(new Response('Forbidden', { status: 403 }));
      }
      // Re-emit as file:// for net.fetch — it handles range requests +
      // streaming for us, which <video> needs to seek without buffering
      // the whole file. We can't expose file:// to the renderer directly
      // (that's the bug we're fixing), but main-process net.fetch can.
      // Forward the Range header so <video> seek + decoder buffering work
      // correctly — without it net.fetch returns the whole file for every
      // request and the browser can't issue partial reads.
      // pathToFileURL encodes the name: built by hand, a '#' or '%' in a
      // file name cut the URL short and the file never loaded.
      const fileUrl = pathToFileURL(normalized).href;
      const fetchHeaders = new Headers();
      const range = request.headers.get('range');
      if (range) fetchHeaders.set('range', range);
      // No existence check up front: a video asks for every range read, and
      // a sync stat each time stalls the main thread (badly on a network
      // drive). A missing file is told apart only when the fetch fails.
      const notFound = async () => {
        try { await fs.promises.access(normalized); return false; } catch { return true; }
      };
      let resp;
      try {
        resp = await electronNet.fetch(fileUrl, {
          method: request.method,
          headers: fetchHeaders,
          bypassCustomProtocolHandlers: true,
        });
      } catch (err) {
        if (await notFound()) return addCorsHeaders(new Response('Not found', { status: 404 }));
        throw err;
      }
      if (!resp.ok && await notFound()) {
        resp.body?.cancel().catch(() => {});
        return addCorsHeaders(new Response('Not found', { status: 404 }));
      }
      return addCorsHeaders(resp);
    } catch (err) {
      console.error('[ghost-asset] handler error:', err?.message || err);
      return addCorsHeaders(new Response('Internal error', { status: 500 }));
    }
  });

  // Eagerly load Spout addon so we see errors immediately
  const addon = loadSpoutAddon();
  if (addon) {
    const senders = addon.listSenders();
    console.log('[Main] Spout addon loaded. Current senders:', JSON.stringify(senders));
  } else {
    console.error('[Main] Spout addon failed to load!');
  }

  await startNodeServer();

  // Create window after server is ready
  createMainWindow();
  installMode.start();
  // Output windows (the output and every Screen) hide the mouse pointer in
  // install mode.
  app.on('browser-window-created', (_e, win) => {
    win.webContents.on('did-finish-load', () => {
      if (win !== mainWindow && (win === outputWindow || [...sliceWindows.values()].includes(win))) {
        installMode.outputWindowLoaded(win);
      }
    });
  });

  // macOS: the old "Ghost-Arcade.app" stays beside the renamed app after a
  // drag install. Offer once to move it to the Trash, never during a show.
  if (app.isPackaged && process.platform === 'darwin') {
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (showStartup.get()?.session?.showMode) return;
      require('./old-app-cleanup.cjs').offerOldAppCleanup({
        line: 'pro',
        productName: PRODUCT_NAME,
        userDataDir: app.getPath('userData'),
        ownExePath: app.getPath('exe'),
        ask: (options) => dialog.showMessageBox(mainWindow, options),
        tell: (options) => dialog.showMessageBox(mainWindow, options),
        trash: (appPath) => shell.trashItem(appPath),
        log: (msg) => console.log(msg),
      }).catch((err) => console.warn('[Cleanup] Old app check failed:', err?.message || err));
    }, 12000);
  }

  // Display hotplug. On stage the performer can pull an HDMI cable at any
  // moment. Previously: if the output window was on the removed display, the
  // window either stayed at coords that are now off-screen (user can't find
  // it) or snapped somewhere unpredictable. Now: snap the output window
  // onto a still-present display so the performer can at least see it to
  // reposition.
  // A projector's scale or resolution changed under an open Screen (or the
  // Screen moved to another display): its presenter must cover the new
  // physical client area.
  screen.on('display-metrics-changed', () => refreshSliceNativeLayerRects());

  // The editor re-reads the displays when one is plugged in, unplugged or
  // changes resolution or scale, instead of polling get_displays.
  let displaysChangedQueued = false;
  const notifyDisplaysChanged = () => {
    if (displaysChangedQueued) return;
    displaysChangedQueued = true;
    setImmediate(() => {
      displaysChangedQueued = false;
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try { mainWindow.webContents.send('displays-changed'); } catch { /* closing */ }
    });
  };
  screen.on('display-added', notifyDisplaysChanged);
  screen.on('display-removed', notifyDisplaysChanged);
  screen.on('display-metrics-changed', notifyDisplaysChanged);

  // The Preview monitor's display unplugged: close it, and remember it so it
  // comes back when that display does.
  screen.on('display-removed', (_ev, removedDisplay) => {
    if (previewMonitorWindow && !previewMonitorWindow.isDestroyed() && removedDisplay?.id === previewMonitorDisplayId) {
      console.log('[PreviewMonitor] its display was unplugged; it reopens when the display is back');
      closePreviewMonitorWindow();
    }
  });
  screen.on('display-added', () => reopenPreviewMonitorIfItsDisplayReturned());

  screen.on('display-removed', (_ev, removedDisplay) => {
    try {
      if (!outputWindow || outputWindow.isDestroyed()) return;
      const bounds = outputWindow.getBounds();
      // If the output window's top-left is inside any remaining display,
      // leave it alone — moving it could be more disruptive than helpful.
      const remaining = screen.getAllDisplays();
      const onSomewhere = remaining.some(d => {
        const b = d.bounds;
        return bounds.x >= b.x && bounds.x < b.x + b.width
            && bounds.y >= b.y && bounds.y < b.y + b.height;
      });
      if (onSomewhere) return;
      // Move to the primary display's top-left.
      const primary = screen.getPrimaryDisplay();
      console.warn(`[Main] Display removed (id=${removedDisplay?.id}); snapping output window to primary display.`);
      outputWindow.setBounds({
        x: primary.bounds.x + 40,
        y: primary.bounds.y + 40,
        width: Math.min(1280, primary.bounds.width - 80),
        height: Math.min(720, primary.bounds.height - 80),
      });
      setOutputFullScreen(outputWindow, false);
    } catch (err) {
      console.error('[Main] display-removed handler failed:', err?.message || err);
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  cleanupAndQuit();
});

// Cmd+Q, Quit in the Dock and logging out ask the editor first, so it can
// offer to save unsaved changes (see quit-guard.cjs).
const quitGuard = createQuitGuard({
  ask: () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isCrashed()) return false;
    mainWindow.webContents.send('app-quit-requested');
    return true;
  },
  quit: () => cleanupAndQuit(),
});

app.on('before-quit', (event) => {
  if (!isQuitting) {
    event.preventDefault();
    // Install mode: confirm, or only through the exit key combo.
    if (installMode.holdQuit()) return;
    if (quitGuard.shouldHoldQuit()) return;
    cleanupAndQuit();
    return;
  }

  // Menu/Cmd+Q quits should tear down performer/display pop-outs too.
  closeAuxiliaryWindows();
});

let isQuitting = false;
let hardExitTimer = null;

function scheduleHardExit(delayMs) {
  if (hardExitTimer) return;
  hardExitTimer = setTimeout(() => {
    console.log('[Main] Force exiting after cleanup timeout');
    app.exit(0);
  }, delayMs);
  hardExitTimer.unref?.();
}

function destroyNdiSenders() {
  // Stop the composite output pump first — it owns one of the senders
  // and would otherwise keep sending into a destroyed instance.
  try { stopNdiOutput(); } catch { /* best effort on quit */ }
  if (!ndiAddon || ndiSenders.size === 0) return;
  for (const name of Array.from(ndiSenders)) {
    runCleanupStep(`NDI sender ${name}`, () => ndiAddon.destroySender({ name }));
    ndiSenders.delete(name);
  }
}

function destroyNdiReceivers() {
  if (!ndiAddon || ndiReceivers.size === 0) return;
  for (const sourceName of Array.from(ndiReceivers.keys())) {
    runCleanupStep(`NDI receiver ${sourceName}`, () => ndiAddon.destroyReceiver({ sourceName }));
    ndiReceivers.delete(sourceName);
  }
}

function killPluginProcesses() {
  if (typeof plugins === 'undefined' || !plugins || typeof plugins !== 'object') return;

  for (const [name, plugin] of Object.entries(plugins)) {
    const child = plugin?.process;
    if (!child) continue;
    console.log(`[Cleanup] Killing plugin: ${name}`);
    killChildProcess(child, `plugin ${name}`);
    plugin.process = null;
  }
}

function cleanupAndQuit() {
  if (isQuitting) {
    scheduleHardExit(250);
    return;
  }
  // "Restart now" for a code update: the quit is going ahead (nothing held
  // it), and it ends in app.exit(), which skips will-quit.
  if (codeUpdateRelaunch) app.relaunch();
  isQuitting = true;
  console.log('[Main] Cleaning up before quit...');
  runCleanupStep('installMode', () => installMode.markCleanExit());
  // app.exit skips renderer beforeunload. Notify MIDI owners explicitly so
  // Cmd+Q also clears pads and releases controller modes before exiting.
  runCleanupStep('notifyRendererQuit', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app-before-quit');
  });

  // Schedule first so a stuck native addon/socket teardown cannot keep the
  // single-instance lock alive in Task Manager.
  scheduleHardExit(750);

  runCleanupStep('stopVideoConverter', () => {
    if (!activeVideoConverterJob) return;
    activeVideoConverterJob.cancelled = true;
    killChildProcess(activeVideoConverterJob.process, 'video converter');
    activeVideoConverterJob.cleanup?.();
    activeVideoConverterJob = null;
  });
  runCleanupStep('closeAuxiliaryWindows', closeAuxiliaryWindows);
  runCleanupStep('detachNativeEditorPreview', () => detachNativeEditorPreview('app-quit'));
  runCleanupStep('stopSpoutSender', stopSpoutSender);
  runCleanupStep('stopSpoutReceiver', stopSpoutReceiver);
  runCleanupStep('stopAbletonBridge', () => abletonBridge.stop());
  runCleanupStep('destroyNdiSenders', destroyNdiSenders);
  runCleanupStep('destroyNdiReceivers', destroyNdiReceivers);
  runCleanupStep('stopNativeRenderer', () => nativeRendererBroker.shutdownSync());
  runCleanupStep('shutdownLink', shutdownLink);
  runCleanupStep('stopNativeMidi', () => nativeMidiHost.stop());
  runCleanupStep('stopOSC', stopOSC);
  runCleanupStep('stopPowerSaveBlocker', stopPowerSaveBlocker);
  runCleanupStep('stopServer', stopServer);
  runCleanupStep('closeAllWledSockets', closeAllWledSockets);
  runCleanupStep('stopPixelMapOutput', () => pixelMapRoute.stop());
  runCleanupStep('stopDmxInput', () => dmxInput.stop());
  runCleanupStep('killPluginProcesses', killPluginProcesses);
  console.log('[Main] Cleanup done; exiting');

  setTimeout(() => {
    console.log('[Main] app.exit(0)');
    app.exit(0);
  }, 150);
}
