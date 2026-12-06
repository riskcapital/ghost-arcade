'use strict';

// Inputs from the room: DMX / Art-Net input and phone LiDAR scans.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, ipcMain } = require('electron');
const path = require('path');

function register(ctx) {
  const { createPhoneScanStore, dmxInput } = ctx;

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
}

module.exports = { register };
