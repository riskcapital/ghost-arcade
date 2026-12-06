'use strict';

// Stage Presenter: deck PDF printing and the speaker view.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');

function register(ctx) {
  const { __dirname, rendererIndexHtml, showOnDisplayFullscreen, useRendererDevServer } = ctx;
  // __dirname here is electron/, as it was in main.js.
  // Live state, read and set through main.js: ctx.mainWindow ctx.speakerViewState
  // ctx.speakerViewWindow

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
    if (ctx.speakerViewWindow && !ctx.speakerViewWindow.isDestroyed()) {
      showOnDisplayFullscreen(ctx.speakerViewWindow, display);
      return { ok: true };
    }
    const win = new BrowserWindow({
      x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
      title: 'Ghost Arcade Speaker view',
      frame: false, show: false, autoHideMenuBar: true, backgroundColor: '#07080c',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.setMenuBarVisibility(false);
    ctx.speakerViewWindow = win;
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:1420';
    if (useRendererDevServer()) win.loadURL(`${devUrl}?mode=speaker-view`);
    else win.loadFile(rendererIndexHtml(), { query: { mode: 'speaker-view' } });
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        showOnDisplayFullscreen(win, display);
        if (ctx.speakerViewState) win.webContents.send('speaker-view-state', ctx.speakerViewState);
      }
    });
    win.on('closed', () => {
      if (ctx.speakerViewWindow === win) ctx.speakerViewWindow = null;
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('speaker-view-closed');
    });
    return { ok: true };
  });
  ipcMain.handle('speaker_view_close', () => {
    if (ctx.speakerViewWindow && !ctx.speakerViewWindow.isDestroyed()) ctx.speakerViewWindow.close();
    ctx.speakerViewWindow = null;
    ctx.speakerViewState = null;
    return { ok: true };
  });
  ipcMain.handle('speaker_view_state', (_event, state) => {
    // The deck comes only when it changed; steps and the timer come every time.
    ctx.speakerViewState = state && typeof state === 'object' ? { ...(ctx.speakerViewState || {}), ...state } : null;
    if (ctx.speakerViewWindow && !ctx.speakerViewWindow.isDestroyed() && state && typeof state === 'object') ctx.speakerViewWindow.webContents.send('speaker-view-state', state);
    return { ok: true };
  });
  // A click on the monitor's own buttons (or a clicker plugged into it).
  ipcMain.handle('speaker_view_command', (_event, args = {}) => {
    const command = args?.command;
    const allowed = ['next', 'back', 'stop', 'pause', 'reset', 'overview'];
    if (!allowed.includes(command)) return { ok: false };
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('speaker-view-command', command);
    return { ok: true };
  });
}

module.exports = { register };
