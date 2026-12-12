'use strict';

// Export for iPad, the dialog's helpers in main (the package itself is
// electron/ipc/ipad-export.cjs). Files the renderer makes for an export go
// into main's export temp folder (ipadExportTempDir()) under names made
// here, so the package writer can take them as `{ temp }` sources:
//
//   ipad_export_temp_write { kind: 'mask', data: Uint8Array (PNG) } → { tempName, bytes }
//   ipad_export_soundtrack { json, projectPath?, tracks: [{ path, startTime, offset, duration, volume }], duration }
//     → { tempName, bytes } | { tempName: null }
//     The Show's music mixed to AAC (.m4a) by the media conversion
//     (ipad-export-media.cjs). Every track must be one of the project's own
//     media files (mediaEntries(), as the package writer checks); others are
//     left out.
//   ipad_export_temp_discard { names: string[] } → { removed }
//   ipad_export_reveal { path } → { success }   (Show in folder, a .ghostshow only)
//
// Development only: GA_IPAD_EXPORT_SAVE_PATH=<abs path>.ghostshow answers the
// save dialog of an export for iPad with that path (for driven tests). It is
// ignored in packaged builds.

const { app, dialog, ipcMain, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const TEMP_NAME = /^(mask|soundtrack)-[a-f0-9]{16}\.(png|m4a)$/;
const MAX_MASK_BYTES = 8 * 1024 * 1024;
const MAX_TRACKS = 64;

/** Save dialogs for a .ghostshow answer with the test path (unpackaged builds only). */
function installTestSavePath(env = process.env, packaged = app.isPackaged) {
  const forced = env.GA_IPAD_EXPORT_SAVE_PATH;
  if (packaged || !forced || !path.isAbsolute(forced) || !/\.ghostshow$/i.test(forced)) return false;
  const original = dialog.showSaveDialog.bind(dialog);
  dialog.showSaveDialog = (...args) => {
    const options = args.find((a) => a && typeof a === 'object' && 'defaultPath' in a);
    if (options && /\.ghostshow$/i.test(String(options.defaultPath || ''))) {
      console.log(`[iPad export] test save path: ${forced}`);
      return Promise.resolve({ canceled: false, filePath: forced });
    }
    return original(...args);
  };
  return true;
}

/** Where `value` is, as the project data holds it (absolute path or file URL). */
function localPath(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    if (/^ghost-asset:\/\/localhost\//.test(value)) return require('url').fileURLToPath(value.replace('ghost-asset://localhost', 'file://'));
    if (/^file:/i.test(value)) return require('url').fileURLToPath(value);
  } catch { return null; }
  return path.isAbsolute(value) ? path.normalize(value) : null;
}

/** The tracks whose file is one of the project's own media files, at the file found on disk. */
function projectTracks(tracks, data, projectDir) {
  const { mediaEntries } = require('../project-media.cjs');
  const entries = data ? mediaEntries(data, projectDir) : [];
  const out = [];
  for (const track of (Array.isArray(tracks) ? tracks : []).slice(0, MAX_TRACKS)) {
    const location = localPath(track?.path);
    const duration = Number(track?.duration);
    if (!location || !(duration > 0)) continue;
    const entry = entries.find((e) => e.candidates.includes(location));
    const file = entry?.candidates.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } });
    if (!file) continue;
    const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : 0));
    out.push({ path: file, startTime: num(track.startTime, 0, 86400), offset: num(track.offset, 0, 86400), duration, volume: num(track.volume ?? 1, 0, 1) });
  }
  return out;
}

const tempName = (kind, ext) => `${kind}-${crypto.randomBytes(8).toString('hex')}.${ext}`;

function register(ctx) {
  const { assertAbsolutePath, resolveFfmpegPath } = ctx;
  const { ipadExportTempDir } = require('../ipad-export.cjs');
  installTestSavePath();

  ipcMain.handle('ipad_export_temp_write', async (_event, args = {}) => {
    if (args.kind !== 'mask') throw new Error('Unknown export file.');
    const data = args.data instanceof Uint8Array ? Buffer.from(args.data) : null;
    if (!data || !data.length || data.length > MAX_MASK_BYTES) throw new Error('A painted mask is empty or too large.');
    if (data.readUInt32BE(0) !== 0x89504e47) throw new Error('A painted mask is not a PNG.');
    const dir = ipadExportTempDir();
    await fsp.mkdir(dir, { recursive: true });
    const name = tempName('mask', 'png');
    await fsp.writeFile(path.join(dir, name), data);
    return { tempName: name, bytes: data.length };
  });

  ipcMain.handle('ipad_export_soundtrack', async (_event, args = {}) => {
    let data = null;
    if (typeof args.json === 'string') {
      data = JSON.parse(args.json);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid project data.');
    }
    const projectDir = args.projectPath ? path.dirname(assertAbsolutePath(args.projectPath, 'project path')) : undefined;
    const tracks = projectTracks(args.tracks, data, projectDir);
    if (!tracks.length) return { tempName: null };
    const duration = Math.max(0, Math.min(86400, Number(args.duration) || 0));
    const media = require('../ipad-export-media.cjs');
    const cacheDir = path.join(app.getPath('userData'), 'ipad-export-cache');
    const result = await media.convertIpadMedia(tracks[0].path, { kind: 'soundtrack', tracks, duration }, {
      ffmpegPath: resolveFfmpegPath(), cacheDir, isVideoConverterBusy: () => !!ctx.activeVideoConverterJob,
    });
    const dir = ipadExportTempDir();
    await fsp.mkdir(dir, { recursive: true });
    const name = tempName('soundtrack', 'm4a');
    await fsp.copyFile(result.outputPath, path.join(dir, name));
    const { size } = await fsp.stat(path.join(dir, name));
    return { tempName: name, bytes: size };
  });

  ipcMain.handle('ipad_export_temp_discard', async (_event, args = {}) => {
    const dir = ipadExportTempDir();
    let removed = 0;
    for (const name of Array.isArray(args.names) ? args.names : []) {
      if (typeof name !== 'string' || !TEMP_NAME.test(name)) continue;
      await fsp.rm(path.join(dir, name), { force: true });
      removed++;
    }
    return { removed };
  });

  ipcMain.handle('ipad_export_reveal', async (_event, args = {}) => {
    const filePath = assertAbsolutePath(args.path, 'package path');
    if (!/\.ghostshow$/i.test(filePath)) throw new Error('Not an export for iPad.');
    // Reveal only, never open.
    if (fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    return { success: true };
  });
}

module.exports = { register, projectTracks, installTestSavePath, TEMP_NAME };
