'use strict';
// The iPad export's conversion cache and its one-at-a-time queue.
//
// Cache: <userData>/ipad-export-cache/, one file per conversion named by its
// key, plus index.json (key -> file, bytes, last use, what the file is).
// Least recently used entries go first once the folder passes its cap
// (20 GB), except entries the running export has used: those stay until the
// export ends (endSession), so a package never loses a file it is about to pack.
//
// Queue: one conversion at a time in this process, and none while the Video
// Converter runs (the caller says so through isVideoConverterBusy).

const fs = require('fs');
const path = require('path');
const { writeFileAtomicSync } = require('./atomic-write.cjs');
const { replaceFileSync } = require('./replace-file.cjs');

const IPAD_EXPORT_CACHE_DIRNAME = 'ipad-export-cache';
const IPAD_EXPORT_CACHE_CAP_BYTES = 20 * 1024 ** 3;
const INDEX_FILE = 'index.json';
const PARTIAL_MARK = '.partial';

function ipadExportCacheDir(userDataDir) {
  if (!userDataDir || !path.isAbsolute(String(userDataDir))) throw new Error('The iPad export cache needs an absolute user data folder.');
  return path.join(userDataDir, IPAD_EXPORT_CACHE_DIRNAME);
}

function createIpadMediaCache({ dir, capBytes = IPAD_EXPORT_CACHE_CAP_BYTES, now = Date.now } = {}) {
  if (!dir || !path.isAbsolute(String(dir))) throw new Error('The iPad export cache needs an absolute folder.');
  fs.mkdirSync(dir, { recursive: true });
  const indexPath = path.join(dir, INDEX_FILE);
  /** @type {Map<string, { key: string, file: string, bytes: number, usedAt: number, meta: object }>} */
  const entries = new Map();
  const session = new Set();
  let clock = 0;
  const stamp = () => { clock = Math.max(clock + 1, now()); return clock; };

  try {
    const saved = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    for (const entry of Array.isArray(saved?.entries) ? saved.entries : []) {
      if (!entry || typeof entry.key !== 'string' || !/^[a-f0-9]{16,64}$/.test(entry.key)) continue;
      if (typeof entry.file !== 'string' || path.basename(entry.file) !== entry.file) continue;
      entries.set(entry.key, { key: entry.key, file: entry.file, bytes: Number(entry.bytes) || 0,
        usedAt: Number(entry.usedAt) || 0, meta: entry.meta && typeof entry.meta === 'object' ? entry.meta : {} });
      clock = Math.max(clock, Number(entry.usedAt) || 0);
    }
  } catch { /* no index yet, or a damaged one: start empty */ }

  // Drop entries whose file went missing or changed size, and files nobody
  // indexes (partials of a conversion that was cut off, older formats).
  for (const [key, entry] of entries) {
    try { if (fs.statSync(path.join(dir, entry.file)).size !== entry.bytes) entries.delete(key); }
    catch { entries.delete(key); }
  }
  const known = new Set([INDEX_FILE, ...[...entries.values()].map(e => e.file)]);
  for (const name of safeList(dir)) {
    if (known.has(name) || name.startsWith(`${INDEX_FILE}.saving-`)) continue;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
  save();

  function safeList(folder) {
    try { return fs.readdirSync(folder); } catch { return []; }
  }

  function save() {
    fs.mkdirSync(dir, { recursive: true }); // someone may have emptied the folder
    const list = [...entries.values()].sort((a, b) => a.usedAt - b.usedAt);
    writeFileAtomicSync(indexPath, JSON.stringify({ version: 1, entries: list }));
  }

  function totalBytes() {
    let sum = 0;
    for (const entry of entries.values()) sum += entry.bytes;
    return sum;
  }

  /** Oldest first, never what this export has used. */
  function trim() {
    let total = totalBytes();
    if (total <= capBytes) return [];
    const removed = [];
    for (const entry of [...entries.values()].sort((a, b) => a.usedAt - b.usedAt)) {
      if (total <= capBytes) break;
      if (session.has(entry.key)) continue;
      fs.rmSync(path.join(dir, entry.file), { force: true });
      entries.delete(entry.key);
      total -= entry.bytes;
      removed.push(entry.key);
    }
    return removed;
  }

  return {
    dir,
    capBytes,
    /** The cached file for a key, or null. A hit counts as a use. */
    lookup(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      const file = path.join(dir, entry.file);
      let size = -1;
      try { size = fs.statSync(file).size; } catch { /* gone */ }
      if (size !== entry.bytes || size <= 0) {
        entries.delete(key);
        save();
        return null;
      }
      entry.usedAt = stamp();
      session.add(key);
      save();
      return { key, path: file, bytes: entry.bytes, meta: entry.meta };
    },
    /** A temp path in the cache folder for a conversion of `key`. */
    partialPath(key, ext) {
      fs.mkdirSync(dir, { recursive: true });
      return path.join(dir, `${key}${PARTIAL_MARK}-${process.pid}-${stamp()}.${ext}`);
    },
    /** Move a finished conversion into the cache and trim to the cap. */
    put(key, tempPath, fileName, meta = {}) {
      const bytes = fs.statSync(tempPath).size;
      if (!bytes) throw new Error('The converted file is empty.');
      const target = path.join(dir, fileName);
      replaceFileSync(tempPath, target);
      entries.set(key, { key, file: fileName, bytes, usedAt: stamp(), meta });
      session.add(key);
      trim();
      save();
      return { key, path: target, bytes, meta };
    },
    /** The export is packed: its entries may be evicted again. */
    endSession() {
      session.clear();
      const removed = trim();
      save();
      return removed;
    },
    trim() { const removed = trim(); save(); return removed; },
    totalBytes,
    keys() { return [...entries.keys()]; },
    has(key) { return entries.has(key); },
  };
}

const caches = new Map();
/** One cache object per folder, shared by every job in this process. */
function sharedIpadMediaCache(dir, capBytes) {
  const key = path.resolve(dir);
  if (!caches.has(key)) caches.set(key, createIpadMediaCache({ dir: key, capBytes }));
  return caches.get(key);
}

function abortError() {
  const error = new Error('Conversion cancelled.');
  error.name = 'AbortError';
  error.cancelled = true;
  return error;
}

function waitFor(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * One job at a time. `acquire` resolves with a release function once no other
 * iPad conversion runs and the Video Converter is idle; it rejects with an
 * AbortError when the signal fires while waiting.
 */
function createSerialQueue({ pollMs = 500 } = {}) {
  let tail = Promise.resolve();
  let running = false;
  return {
    get busy() { return running; },
    async acquire({ signal, isVideoConverterBusy } = {}) {
      let release;
      const turn = new Promise(resolve => { release = resolve; });
      const previous = tail;
      tail = previous.then(() => turn);
      try {
        await Promise.race([previous, new Promise((_, reject) => {
          if (signal?.aborted) reject(abortError());
          signal?.addEventListener?.('abort', () => reject(abortError()), { once: true });
        })]);
        while (typeof isVideoConverterBusy === 'function' && isVideoConverterBusy()) await waitFor(pollMs, signal);
        if (signal?.aborted) throw abortError();
      } catch (error) {
        // Give the turn up only once the job before it is done, so order holds.
        previous.then(() => release());
        throw error;
      }
      running = true;
      return () => { running = false; release(); };
    },
  };
}

module.exports = {
  IPAD_EXPORT_CACHE_DIRNAME, IPAD_EXPORT_CACHE_CAP_BYTES, ipadExportCacheDir, createIpadMediaCache,
  sharedIpadMediaCache, createSerialQueue, abortError,
};
