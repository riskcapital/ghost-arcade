'use strict';

// Stage Sim and Map Sim (projection sim) windows and their shared state.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { ipcMain } = require('electron');

function register(ctx) {
  const { attachSimSharedTexture, createProjectionSimWindow, createStage3DWindow,
    publishProjectionSimFullscreenState, publishStage3DFullscreenState, revealSimWindow } = ctx;
  // Live state, read and set through main.js: ctx.projectionSimWindow ctx.stage3dCaptureBusy
  // ctx.stage3dWindow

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
    if (ctx.stage3dWindow && !ctx.stage3dWindow.isDestroyed()) {
      revealSimWindow(ctx.stage3dWindow);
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
    if (ctx.stage3dWindow && !ctx.stage3dWindow.isDestroyed() && event.sender === ctx.stage3dWindow.webContents) {
      ctx.stage3dCaptureBusy = args?.busy === true;
    }
    return { ok: true };
  });

  ipcMain.handle('stage3d_window_closing', () => {
    if (ctx.stage3dWindow && !ctx.stage3dWindow.isDestroyed()) {
      ctx.stage3dWindow.close();
    }
  });

  ipcMain.handle('stage3d_set_fullscreen', (_, { fullScreen } = {}) => {
    if (!ctx.stage3dWindow || ctx.stage3dWindow.isDestroyed()) {
      return { ok: false, fullScreen: false, error: 'Stage 3D window is not open' };
    }
    const next = !!fullScreen;
    ctx.stage3dWindow.setFullScreen(next);
    publishStage3DFullscreenState(next);
    return { ok: true, fullScreen: next };
  });

  ipcMain.handle('stage3d_get_fullscreen', () => ({
    ok: !!(ctx.stage3dWindow && !ctx.stage3dWindow.isDestroyed()),
    fullScreen: !!(ctx.stage3dWindow && !ctx.stage3dWindow.isDestroyed() && ctx.stage3dWindow.isFullScreen()),
  }));

  // ── Projection Simulator pop-out window ───────────────────────────
  // Same performer workflow as Stage 3D: keep the editor/mapping UI
  // available while the 3D simulation lives on another monitor.
  ipcMain.handle('open_projection_sim_window', (_event, args = {}) => {
    if (ctx.projectionSimWindow && !ctx.projectionSimWindow.isDestroyed()) {
      revealSimWindow(ctx.projectionSimWindow);
      return { alreadyOpen: true };
    }
    createProjectionSimWindow(args?.displayId ?? null, args?.explicit === true);
    return { alreadyOpen: false };
  });

  ipcMain.handle('projection_sim_window_closing', () => {
    if (ctx.projectionSimWindow && !ctx.projectionSimWindow.isDestroyed()) {
      ctx.projectionSimWindow.close();
    }
  });

  ipcMain.handle('projection_sim_set_fullscreen', (_, { fullScreen } = {}) => {
    if (!ctx.projectionSimWindow || ctx.projectionSimWindow.isDestroyed()) {
      return { ok: false, fullScreen: false, error: 'Projection Simulator window is not open' };
    }
    const next = !!fullScreen;
    ctx.projectionSimWindow.setFullScreen(next);
    publishProjectionSimFullscreenState(next);
    return { ok: true, fullScreen: next };
  });

  ipcMain.handle('projection_sim_get_fullscreen', () => ({
    ok: !!(ctx.projectionSimWindow && !ctx.projectionSimWindow.isDestroyed()),
    fullScreen: !!(ctx.projectionSimWindow && !ctx.projectionSimWindow.isDestroyed() && ctx.projectionSimWindow.isFullScreen()),
  }));

  ipcMain.handle('projection_sim_is_open', () => ctx.projectionSimWindow !== null && !ctx.projectionSimWindow.isDestroyed());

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
      for (const win of [ctx.stage3dWindow, ctx.projectionSimWindow]) {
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
  ipcMain.handle('stage3d_is_open', () => ctx.stage3dWindow !== null && !ctx.stage3dWindow.isDestroyed());
}

module.exports = { register };
