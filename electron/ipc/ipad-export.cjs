'use strict';

// Export for iPad: the open show as one .ghostshow file (see electron/ipad-export.cjs).
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).
//
//   ipad_export_start { plan, json?, projectPath?, name }
//     → { canceled: false, outputPath, bytes, files, report } | { canceled: true }
//     plan: the export plan (object or JSON text); json + projectPath: the project, for its media.
//   ipad_export_cancel → { cancelling }
//   event ipad-export-progress { phase: 'converting' | 'packing', done, total, item }

const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function register(ctx) {
  const { assertAbsolutePath, resolveFfmpegPath, rendererIndexHtml } = ctx;
  // Live state, read through main.js: ctx.activeVideoConverterJob ctx.mainWindow

  const ipadExport = require('../ipad-export.cjs');
  // The folder holding the app's ISF/ shader library (the built renderer, or public/ in development).
  const libraryRoot = () => {
    const built = path.dirname(rendererIndexHtml());
    return fs.existsSync(path.join(built, 'ISF')) ? built : path.join(ctx.__dirname, '..', 'public');
  };
  let exporting = null;
  const exportCacheDir = () => path.join(app.getPath('userData'), 'ipad-export-cache');

  // The file's location comes from a save dialog shown here, never from the
  // renderer; every source file is resolved here (ipad-export.cjs).
  ipcMain.handle('ipad_export_start', async (event, args) => {
    if (exporting) throw new Error('An export for iPad is already running.');
    if (ctx.activeVideoConverterJob) throw new Error('Wait for the Video Converter to finish, then export again.');
    const plan = ipadExport.normalizeIpadExportPlan(args?.plan);
    let data = null;
    if (typeof args?.json === 'string') {
      data = JSON.parse(args.json);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid project data.');
    }
    const projectDir = args?.projectPath ? path.dirname(assertAbsolutePath(args.projectPath, 'project path')) : undefined;
    const name = typeof args?.name === 'string' ? args.name.slice(0, 120) : plan.name;
    const safeName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Show';
    const win = BrowserWindow.fromWebContents(event.sender) || ctx.mainWindow;
    const picked = await dialog.showSaveDialog(win, {
      title: 'Export for iPad',
      defaultPath: path.join(projectDir || app.getPath('documents'), `${safeName}.ghostshow`),
      filters: [{ name: 'Ghost Arcade Show', extensions: ['ghostshow'] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    const outputPath = /\.ghostshow$/i.test(picked.filePath) ? picked.filePath : `${picked.filePath}.ghostshow`;
    const controller = new AbortController();
    exporting = controller;
    let lastSent = 0;
    try {
      const result = await ipadExport.exportIpadShow(args.plan, {
        data,
        projectDir,
        outputPath,
        tempDir: ipadExport.ipadExportTempDir(),
        libraryRoot: libraryRoot(),
        appVersion: app.getVersion(),
        convert: ipadExport.defaultConvert({
          ffmpegPath: resolveFfmpegPath(),
          cacheDir: exportCacheDir(),
          // Conversions wait while the Video Converter runs (one ffmpeg job at a time).
          isVideoConverterBusy: () => !!ctx.activeVideoConverterJob,
        }),
        signal: controller.signal,
        onProgress: (progress) => {
          const now = Date.now();
          if (now - lastSent < 100 && progress.done < progress.total) return;
          lastSent = now;
          if (!event.sender.isDestroyed()) event.sender.send('ipad-export-progress', progress);
        },
      });
      return { canceled: false, ...result };
    } catch (error) {
      if (error?.code === 'cancelled') return { canceled: true };
      throw error;
    } finally {
      exporting = null;
      // Files this export used may now be evicted by the cache's size cap.
      try { require('../ipad-export-media.cjs').endIpadMediaSession(exportCacheDir()); } catch { /* cache is best effort */ }
    }
  });
  ipcMain.handle('ipad_export_cancel', () => {
    exporting?.abort();
    return { cancelling: !!exporting };
  });
}

module.exports = { register };
