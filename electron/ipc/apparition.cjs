'use strict';

// Apparition bundles: list, read, save, delete, import and export the
// user's `.apparition` systems (electron/apparition-store.cjs), and tell the
// editor when a bundle's files change on disk ('apparition-changed').
// Registered from electron/main.js (registerIpcHandlers).

const path = require('node:path');
const fs = require('node:fs');
const { app, dialog, ipcMain, shell } = require('electron');
const { createApparitionStore } = require('../apparition-store.cjs');

function register(ctx) {
  const store = createApparitionStore(path.join(app.getPath('userData'), 'apparition-systems'));
  const send = (channel, payload) => {
    const win = ctx.mainWindow;
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  // Saves from this app also fire the watcher; the editor reloads either way.
  app.whenReady().then(() => store.watch((id) => send('apparition-changed', { id })));

  ipcMain.handle('apparition_list', () => ({ root: store.root, bundles: store.list() }));
  ipcMain.handle('apparition_read', (_e, args = {}) => store.read(String(args.id ?? '')));
  ipcMain.handle('apparition_save', (_e, args = {}) => store.save(String(args.id ?? ''), args.files ?? {}, { exclusive: args.exclusive === true }));
  ipcMain.handle('apparition_delete', (_e, args = {}) => store.remove(String(args.id ?? ''), (dir) => shell.trashItem(dir)));
  ipcMain.handle('apparition_open_folder', async () => {
    fs.mkdirSync(store.root, { recursive: true });
    return shell.openPath(store.root);
  });
  // A dropped `.apparition` file or bundle folder: its files, for the editor to check and install.
  ipcMain.handle('apparition_read_archive', (_e, args = {}) => {
    const file = String(args.path ?? '');
    if (!path.isAbsolute(file)) throw new Error('Not an absolute path');
    const isFolder = fs.existsSync(file) && fs.statSync(file).isDirectory();
    if (!isFolder && path.extname(file).toLowerCase() !== '.apparition') throw new Error('Not a .apparition file');
    if (isFolder && !fs.existsSync(path.join(file, 'manifest.json'))) throw new Error('The folder has no manifest.json');
    return store.readArchive(file);
  });
  ipcMain.handle('apparition_pick_import', async () => {
    const result = await dialog.showOpenDialog(ctx.mainWindow ?? undefined, {
      title: 'Import Apparition system',
      filters: [{ name: 'Apparition system', extensions: ['apparition'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return store.readArchive(result.filePaths[0]);
  });
  ipcMain.handle('apparition_export', async (_e, args = {}) => {
    const id = String(args.id ?? '');
    const result = await dialog.showSaveDialog(ctx.mainWindow ?? undefined, {
      title: 'Export Apparition system',
      defaultPath: `${id}.apparition`,
      filters: [{ name: 'Apparition system', extensions: ['apparition'] }],
    });
    if (result.canceled || !result.filePath) return null;
    return store.exportTo(id, result.filePath);
  });
}

module.exports = { register };
