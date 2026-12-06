'use strict';

// Mapping: viewport layer interaction and auto-map diagnostics.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function register(ctx) {
  const { _logFile, nativeRendererBroker } = ctx;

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
}

module.exports = { register };
