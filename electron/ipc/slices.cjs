'use strict';

// Output slice windows (multi-screen) and how the core presents them.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { closeOutputOnEscape } = require('../output-escape.cjs');
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');

function register(ctx) {
  const { attachSliceNativeLayer, attachSliceNativeLayerLinux, detachSliceNativeLayer, __dirname,
    enterSliceFullscreen, isMac, isWin, openSliceWindowIds, probeSliceNativeAvailable,
    refreshSliceNativeLayerRects, rendererIndexHtml, showOnDisplayFullscreen, sliceNativeAttached,
    sliceNativePending, sliceWindows, useRendererDevServer } = ctx;
  // __dirname here is electron/, as it was in main.js.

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
    // Esc on a Screen closes it (as on the core's own output window).
    closeOutputOnEscape(win);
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
}

module.exports = { register };
