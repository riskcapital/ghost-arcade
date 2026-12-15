'use strict';

// Export for iPad, pre-render: a finished pre-render into the export temp
// folder (see electron/ipad-export-prerender.cjs). Registered from
// electron/main.js (registerIpcHandlers).
//
//   ipad_export_prerender_adopt { path, crop?: { x, y, width, height } } → { tempName, bytes }
//   ipad_export_prerender_discard { tempName?, path? } → { removed }

const { app, ipcMain } = require('electron');

function register(ctx) {
  const prerender = require('../ipad-export-prerender.cjs');
  const { ipadExportTempDir } = require('../ipad-export.cjs');
  const dirs = () => ({ generatedDir: prerender.generatedVideoDir(app.getPath('userData')), tempDir: ipadExportTempDir() });
  ipcMain.handle('ipad_export_prerender_adopt', async (_event, args = {}) =>
    prerender.adoptPrerender({ ...dirs(), sourcePath: args.path, crop: args.crop || null, ffmpegPath: ctx.resolveFfmpegPath() }));
  ipcMain.handle('ipad_export_prerender_discard', async (_event, args = {}) =>
    prerender.discardPrerender({ ...dirs(), tempName: args.tempName, sourcePath: args.path }));
}

module.exports = { register };
