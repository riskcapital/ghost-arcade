'use strict';
// Which disk paths the renderer may write, copy to, or read back.
//
// The renderer is not trusted with the whole disk. A path is usable only when
// the main process learned it from the user: a native open/save dialog, a file
// the user picked or dropped (preload's getPathForFile), a project file the
// main process read, or one of the app's own asset folders. Media that a
// project file refers to is readable too, but only by media file type, so a
// forged project cannot name a key or a config file.
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const { writeFileAtomicSync } = require('./atomic-write.cjs');
const { networkHost } = require('./network-paths.cjs');

const PROJECT_EXTENSIONS = new Set(['.gha', '.shrnk', '.json']);
const MEDIA_EXTENSIONS = new Set([
  // video
  '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.wmv', '.flv', '.mpg', '.mpeg', '.mts', '.m2ts', '.ts', '.3gp', '.ogv', '.mxf', '.hap',
  '.m2v', '.mp2', '.vob', '.f4v', '.dv', '.asf', '.y4m',
  // image
  '.png', '.jpg', '.jpeg', '.jfif', '.gif', '.webp', '.avif', '.bmp', '.tif', '.tiff', '.svg', '.ico', '.heic', '.heif', '.exr', '.hdr', '.tga', '.dds', '.ktx', '.ktx2', '.psd',
  '.apng', '.jxl', '.jp2', '.pbm', '.pgm', '.ppm',
  // audio
  '.mp3', '.wav', '.ogg', '.oga', '.flac', '.aac', '.m4a', '.aif', '.aiff', '.opus', '.wma', '.mid', '.midi', '.caf', '.weba',
  // 3D models, splats, point clouds
  '.glb', '.gltf', '.bin', '.obj', '.mtl', '.fbx', '.stl', '.ply', '.splat', '.ksplat', '.spz', '.sog', '.usdz', '.dae', '.3ds',
  // looks, fonts, shaders, vector animation
  '.cube', '.3dl', '.ttf', '.otf', '.woff', '.woff2', '.fs', '.vs', '.frag', '.vert', '.glsl', '.isf', '.wgsl', '.lottie', '.milk', '.html', '.htm', '.dmfx',
]);
// Models that load further files from beside themselves: a .gltf's buffers
// and textures, an .obj's materials and theirs.
const MODELS_WITH_FILES = new Set(['.gltf', '.obj', '.mtl']);
const MEDIA_DIR_LIMIT = 2000;
const REF_FIELDS = ['_assetRef', '_textureAssetRef', '_sourceAssetRef', 'assetRef'];
const MEDIA_FIELDS = ['src', 'mediaSrc', 'modelData', 'filePath', 'texturePath', 'sourceUrl', 'assetUrl', 'url', 'thumbnail'];
const PERSIST_LIMIT = 20000;

function createPathGrants({ assetDirs = [], storePath = null, protectedPaths = [], platform = process.platform } = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const caseless = platform === 'win32';

  /** Normalized absolute path, or null when the value cannot be one. */
  function canon(value) {
    if (typeof value !== 'string' || !value || value.includes('\0')) return null;
    if (!pathApi.isAbsolute(value)) return null;
    // Refuse traversal outright instead of resolving it: no caller builds one.
    if (value.split(/[\\/]/).includes('..')) return null;
    const resolved = pathApi.normalize(value).replace(/[\\/]+$/, '') || pathApi.sep;
    return caseless ? resolved.toLowerCase() : resolved;
  }
  /** canon(), refusing the fenced paths. */
  function grantable(value) {
    const key = canon(value);
    return key && !isFenced(key) ? key : null;
  }
  function isInside(dir, target) {
    if (target === dir) return true;
    return target.startsWith(dir.endsWith(pathApi.sep) ? dir : dir + pathApi.sep);
  }

  const fixedDirs = assetDirs.map(canon).filter(Boolean);
  // The app's own keys, licence, updates and this store: never readable or
  // writable through a grant, whatever a project or the renderer names.
  const fencedPaths = [...protectedPaths, storePath].map(canon).filter(Boolean);
  function isFenced(key) {
    return fencedPaths.some(fenced => isInside(fenced, key));
  }
  const writeFiles = new Set();
  const writeDirs = new Set();
  const readFiles = new Set();
  const readDirs = new Set();
  // Kept across launches: the renderer remembers these paths itself (recent
  // files, the autosave, the media library) and comes back with them.
  const projectFiles = new Set();
  const persistedReads = new Set();
  // Folders whose media files (by type only) are readable: a model's own.
  const mediaDirs = new Set();
  // Servers whose files may be looked at (see network-paths.cjs): those of
  // paths the user picked or opened, and those they said yes to.
  const networkHosts = new Set();
  let saveTimer = null;

  function learnHost(key) {
    const host = networkHost(key, platform);
    if (host) allowNetworkHost(host);
  }
  function allowNetworkHost(host) {
    if (!host || networkHosts.has(host)) return;
    networkHosts.add(host);
    scheduleSave();
  }
  const knowsNetworkHost = host => networkHosts.has(host);

  function load() {
    if (!storePath) return;
    try {
      const stored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      for (const entry of Array.isArray(stored?.projectFiles) ? stored.projectFiles : []) {
        const key = canon(entry);
        if (key) projectFiles.add(key);
      }
      for (const entry of Array.isArray(stored?.readFiles) ? stored.readFiles : []) {
        const key = canon(entry);
        if (key) persistedReads.add(key);
      }
      for (const entry of Array.isArray(stored?.mediaDirs) ? stored.mediaDirs.slice(-MEDIA_DIR_LIMIT) : []) {
        const key = canon(entry);
        if (key) mediaDirs.add(key);
      }
      for (const host of Array.isArray(stored?.networkHosts) ? stored.networkHosts : []) if (typeof host === 'string') networkHosts.add(host);
      // From before servers were kept: the ones already in use.
      if (!Array.isArray(stored?.networkHosts)) {
        for (const key of [...projectFiles, ...persistedReads]) { const host = networkHost(key, platform); if (host) networkHosts.add(host); }
      }
    } catch (err) {
      // First run, or an unreadable store: start empty.
      if (err?.code !== 'ENOENT') console.warn('[PathGrants] could not read the saved grants:', err?.message || err);
    }
  }
  function trim(set) {
    while (set.size > PERSIST_LIMIT) set.delete(set.values().next().value);
  }
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!storePath) return;
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      // Sync: this also runs at quit, when nothing waits for a promise.
      writeFileAtomicSync(storePath, JSON.stringify({ projectFiles: [...projectFiles], readFiles: [...persistedReads], mediaDirs: [...mediaDirs], networkHosts: [...networkHosts] }));
    } catch { /* the grants still hold for this launch */ }
  }
  function scheduleSave() {
    if (!storePath || saveTimer) return;
    saveTimer = setTimeout(flush, 500);
    saveTimer.unref?.();
  }
  function remember(set, key) {
    if (set.has(key)) return;
    set.add(key);
    trim(set);
    scheduleSave();
  }
  /** A readable model file makes the media files beside it readable. */
  function rememberModelFolder(key) {
    if (!MODELS_WITH_FILES.has(pathApi.extname(key).toLowerCase())) return;
    const dir = pathApi.dirname(key);
    if (mediaDirs.has(dir)) return;
    mediaDirs.add(dir);
    while (mediaDirs.size > MEDIA_DIR_LIMIT) mediaDirs.delete(mediaDirs.values().next().value);
    scheduleSave();
  }

  function isProjectFile(key) {
    return PROJECT_EXTENSIONS.has(pathApi.extname(key).toLowerCase());
  }

  /** A file the user picked, dropped, or opened: readable from now on. */
  function allowRead(value) {
    const key = grantable(value);
    if (!key) return false;
    learnHost(key);
    remember(persistedReads, key);
    rememberModelFolder(key);
    return true;
  }
  /** A folder the user picked to read from (an image sequence). */
  function allowReadDir(value) {
    const key = grantable(value);
    if (!key) return false;
    learnHost(key);
    readDirs.add(key);
    return true;
  }
  /** A file the user named in a save dialog. Project files stay writable across launches. */
  function allowWriteFile(value) {
    const key = grantable(value);
    if (!key) return false;
    learnHost(key);
    if (isProjectFile(key)) remember(projectFiles, key);
    else writeFiles.add(key);
    return true;
  }
  /** A folder the user picked to export into, or a temp folder the main process made. */
  function allowWriteDir(value) {
    const key = grantable(value);
    if (!key) return false;
    learnHost(key);
    writeDirs.add(key);
    return true;
  }

  function canWrite(value) {
    const key = grantable(value);
    if (!key) return false;
    if (writeFiles.has(key) || projectFiles.has(key)) return true;
    for (const dir of fixedDirs) if (isInside(dir, key)) return true;
    for (const dir of writeDirs) if (isInside(dir, key)) return true;
    return false;
  }
  function canRead(value) {
    const key = grantable(value);
    if (!key) return false;
    if (readFiles.has(key) || persistedReads.has(key)) return true;
    for (const dir of readDirs) if (isInside(dir, key)) return true;
    if (MEDIA_EXTENSIONS.has(pathApi.extname(key).toLowerCase())) {
      for (const dir of mediaDirs) if (isInside(dir, key)) return true;
    }
    return canWrite(key);
  }

  function mediaPath(value, projectDir) {
    if (typeof value !== 'string' || !value || value.length > 4096) return null;
    let candidate = value;
    try {
      // Read the URL by the rules of the platform the grants are for, not
      // whichever one this process happens to run on.
      const urlRules = { windows: platform === 'win32' };
      if (/^ghost-asset:\/\/localhost\//i.test(candidate)) candidate = fileURLToPath(candidate.replace(/^ghost-asset:\/\/localhost/i, 'file://'), urlRules);
      else if (/^file:/i.test(candidate)) candidate = fileURLToPath(candidate, urlRules);
      else if (/^[a-z][a-z0-9+.-]+:/i.test(candidate) && !/^[a-z]:[\\/]/i.test(candidate)) return null;
    } catch { return null; }
    if (!pathApi.isAbsolute(candidate)) {
      if (!projectDir) return null;
      candidate = pathApi.join(projectDir, candidate);
    }
    const key = grantable(candidate);
    if (!key || !MEDIA_EXTENSIONS.has(pathApi.extname(key).toLowerCase())) return null;
    const host = networkHost(key, platform);
    if (host && !networkHosts.has(host)) return null;
    return key;
  }
  /** Make the media a project refers to readable. Returns how many paths it found. */
  function registerProjectData(data, projectDir) {
    const dir = projectDir ? canon(projectDir) : null;
    let found = 0;
    const add = value => {
      const key = mediaPath(value, dir);
      if (!key) return;
      found++;
      remember(persistedReads, key);
      rememberModelFolder(key);
    };
    const visit = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 64) return;
      if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return; }
      for (const field of REF_FIELDS) {
        const ref = node[field];
        if (!ref || typeof ref !== 'object') continue;
        add(ref.originalPath);
        add(ref.projectPath);
        add(ref.relativePath);
        add(ref.url);
      }
      for (const field of MEDIA_FIELDS) add(node[field]);
      for (const value of Object.values(node)) visit(value, depth + 1);
    };
    visit(data, 0);
    return found;
  }
  /**
   * A project file the user opened or the main process read. It becomes
   * writable (Save writes back to it) and its media becomes readable.
   * `content` is the file's text, or its already parsed data.
   */
  function registerProjectFile(value, content) {
    const key = grantable(value);
    if (!key || !isProjectFile(key)) return false;
    learnHost(key);
    remember(projectFiles, key);
    try {
      const data = content && typeof content === 'object'
        ? content
        : JSON.parse(typeof content === 'string' ? content : fs.readFileSync(value, 'utf8'));
      registerProjectData(data, pathApi.dirname(key));
    } catch { /* not a readable project: nothing to register */ }
    return true;
  }
  /** A path from preload's getPathForFile: a file the user picked or dropped. */
  function registerPickedFile(value) {
    const key = grantable(value);
    if (!key) return false;
    learnHost(key);
    remember(persistedReads, key);
    rememberModelFolder(key);
    if (isProjectFile(key)) registerProjectFile(value);
    return true;
  }

  load();
  return {
    allowRead, allowReadDir, allowWriteFile, allowWriteDir,
    canRead, canWrite,
    registerProjectData, registerProjectFile, registerPickedFile,
    allowNetworkHost, knowsNetworkHost, flush,
  };
}

module.exports = { createPathGrants, MEDIA_EXTENSIONS, PROJECT_EXTENSIONS };
