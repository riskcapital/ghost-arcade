'use strict';

// Project files: open/save dialogs, project media and packages, files the editor writes, shader sources.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function register(ctx) {
  const { assertAbsolutePath, climbsUp, MEDIA_EXTENSIONS, mediaLocate, PATH_NOT_ALLOWED, pathGrants,
    resolveFfmpegPath } = ctx;
  // Live state, read and set through main.js: ctx.mainWindow ctx.pendingProjectOpen

  // --- Project save dialog ---
  const projectMedia = require('../project-media.cjs');
  const projectPackage = require('../project-package.cjs');
  const apparitionDir = () => path.join(app.getPath('userData'), 'apparition-systems');
  const notifyInstalledApparitions = (ids) => {
    if (!Array.isArray(ids) || !ids.length) return;
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      for (const id of ids) ctx.mainWindow.webContents.send('apparition-changed', { id });
    }
  };
  ipcMain.handle('inspect_video_import', async (_, args) => {
    const inputPath = assertAbsolutePath(args?.inputPath, 'input video path');
    if (!fs.statSync(inputPath).isFile()) throw new Error('Choose a video file.');
    return require('../video-import.cjs').inspectVideoForImport(resolveFfmpegPath(), inputPath);
  });
  /** Point a project's media at files that are there (see project-media.cjs). */
  async function prepareProjectContent(content, dir) {
    let data;
    try { data = JSON.parse(content); } catch { return { content, media: null }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { content, media: null };
    try {
      if (dir) {
        const installed = await projectPackage.installBundledApparitionsFromDir(dir, apparitionDir());
        notifyInstalledApparitions(installed);
      }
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
  let packing = null;
  ipcMain.handle('export_project_package', async (event, args) => {
    if (packing) throw new Error('A package is already being written.');
    const { data, dir } = mediaRequest(args);
    const projectName = typeof args?.projectName === 'string' ? args.projectName.slice(0, 120) : 'Project';
    const safeName = projectName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Project';
    const win = BrowserWindow.fromWebContents(event.sender) || ctx.mainWindow;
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
        apparitionDir: apparitionDir(),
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
    const win = BrowserWindow.fromWebContents(event.sender) || ctx.mainWindow;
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
    const { folder, projectPath, installedApparitions } = await projectPackage.unpackProjectPackage(zip.filePaths[0], where.filePaths[0], {
      apparitionDir: apparitionDir(),
    });
    notifyInstalledApparitions(installedApparitions);
    pathGrants.registerPickedFile(projectPath);
    pathGrants.allowWriteFile(projectPath);
    return { canceled: false, folder, projectPath, installedApparitions };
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
    const win = ctx.mainWindow || BrowserWindow.getFocusedWindow();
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
      || ctx.mainWindow || BrowserWindow.getFocusedWindow();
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

  ipcMain.handle('open_project_dialog', async (_, args) => {
    const { title, filters } = args || {};
    const win = ctx.mainWindow || BrowserWindow.getFocusedWindow();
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
      await require('../atomic-write.cjs').writeFileAtomic(filePath, content);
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

  // --- Directory picker (native dialog) ---
  ipcMain.handle('pick_directory', async () => {
    const { dialog } = require('electron');
    const result = await dialog.showOpenDialog(ctx.mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose Save Location',
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const dirPath = result.filePaths[0];
    pathGrants.allowWriteDir(dirPath);
    const dirName = path.basename(dirPath);
    return { path: dirPath, name: dirName };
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
    const filePath = ctx.pendingProjectOpen;
    ctx.pendingProjectOpen = null;
    return filePath;
  });
  ipcMain.handle('prepare_project_media', async (_, args) => {
    const { dir } = mediaRequest(args);
    const prepared = await prepareProjectContent(args.json, dir);
    try { pathGrants.registerProjectData(JSON.parse(prepared.content), dir); } catch { /* not JSON */ }
    return prepared;
  });
}

module.exports = { register };
