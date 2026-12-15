'use strict';

// Apparition bundles on disk: userData/apparition-systems/<id>/ holding
// manifest.json, mesh.wgsl, optional field.wgsl and thumbnail.jpg. A
// `.apparition` file is a zip of one such folder. The folder is watched so
// saving a file in any editor reloads the live system (debounced 150 ms).
//
// The editor validates bundles (src/lib/apparition/); this module only
// moves files, and never reads or writes outside the bundles folder.

const fs = require('node:fs');
const path = require('node:path');

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
// graph.json: the Apparition Studio graph a bundle was compiled from, when it was.
const FILES = ['manifest.json', 'mesh.wgsl', 'field.wgsl', 'graph.json', 'thumbnail.jpg'];
const TEXT_LIMIT = 256 * 1024;
const THUMB_LIMIT = 2 * 1024 * 1024;
const ZIP_LIMIT = 4 * 1024 * 1024;

function createApparitionStore(root) {
  const ensure = () => fs.mkdirSync(root, { recursive: true });
  const dirOf = (id) => {
    if (!ID_PATTERN.test(String(id))) throw new Error('Not a bundle id');
    return path.join(root, id);
  };

  function readFolder(dir) {
    const text = (name) => {
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) return '';
      if (fs.statSync(file).size > TEXT_LIMIT) throw new Error(`${name} is larger than ${TEXT_LIMIT / 1024} KB`);
      return fs.readFileSync(file, 'utf8');
    };
    const thumbFile = path.join(dir, 'thumbnail.jpg');
    let thumbnail;
    if (fs.existsSync(thumbFile) && fs.statSync(thumbFile).size <= THUMB_LIMIT) {
      thumbnail = `data:image/jpeg;base64,${fs.readFileSync(thumbFile).toString('base64')}`;
    }
    return { manifest: text('manifest.json'), mesh: text('mesh.wgsl'), field: text('field.wgsl'), graph: text('graph.json'), thumbnail };
  }

  /** Every bundle folder's files, with a read error in place of files that failed. */
  function list() {
    ensure();
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && ID_PATTERN.test(e.name))
      .map((e) => {
        try {
          return { id: e.name, files: readFolder(path.join(root, e.name)) };
        } catch (err) {
          return { id: e.name, error: String(err?.message ?? err) };
        }
      });
  }

  function read(id) {
    return { id, files: readFolder(dirOf(id)) };
  }

  /** Write a bundle's files (replacing the folder's), atomically per file. */
  function save(id, files) {
    const dir = dirOf(id);
    fs.mkdirSync(dir, { recursive: true });
    const put = (name, data) => {
      const tmp = path.join(dir, `.${name}.tmp`);
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, path.join(dir, name));
    };
    for (const name of ['manifest.json', 'mesh.wgsl']) {
      const text = String(files?.[name === 'manifest.json' ? 'manifest' : 'mesh'] ?? '');
      if (text.length > TEXT_LIMIT) throw new Error(`${name} is too large`);
      put(name, text);
    }
    for (const [key, name] of [['field', 'field.wgsl'], ['graph', 'graph.json']]) {
      const text = String(files?.[key] ?? '');
      if (text.length > TEXT_LIMIT) throw new Error(`${name} is too large`);
      if (text.trim()) put(name, text);
      else fs.rmSync(path.join(dir, name), { force: true });
    }
    const thumb = typeof files?.thumbnail === 'string' ? /^data:image\/jpeg;base64,(.+)$/.exec(files.thumbnail) : null;
    if (thumb) {
      const bytes = Buffer.from(thumb[1], 'base64');
      if (bytes.length <= THUMB_LIMIT) put('thumbnail.jpg', bytes);
    }
    return { id, dir };
  }

  /** Move a bundle folder to the system trash. */
  async function remove(id, trashItem) {
    const dir = dirOf(id);
    if (!fs.existsSync(dir)) return false;
    await trashItem(dir);
    return true;
  }

  /** The files of a `.apparition` zip (or a bundle folder), not yet installed. */
  function readArchive(file) {
    const stat = fs.statSync(file);
    if (stat.isDirectory()) return readFolder(file);
    if (stat.size > ZIP_LIMIT) throw new Error('The .apparition file is larger than 4 MB');
    const { unzipSync, strFromU8 } = require('fflate');
    const entries = unzipSync(new Uint8Array(fs.readFileSync(file)), {
      // Only the bundle's own files, at the top level or in one folder.
      filter: (f) => FILES.includes(path.posix.basename(f.name)) && f.name.split('/').length <= 2 && f.originalSize <= THUMB_LIMIT,
    });
    const pick = (name) => Object.keys(entries).find((k) => path.posix.basename(k) === name);
    const text = (name) => (pick(name) ? strFromU8(entries[pick(name)]) : '');
    const thumbKey = pick('thumbnail.jpg');
    return {
      manifest: text('manifest.json'),
      mesh: text('mesh.wgsl'),
      field: text('field.wgsl'),
      graph: text('graph.json'),
      thumbnail: thumbKey ? `data:image/jpeg;base64,${Buffer.from(entries[thumbKey]).toString('base64')}` : undefined,
    };
  }

  /** Zip a bundle folder into a `.apparition` file. */
  function exportTo(id, dest) {
    const dir = dirOf(id);
    const { zipSync } = require('fflate');
    const entries = {};
    for (const name of FILES) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) entries[`${id}/${name}`] = new Uint8Array(fs.readFileSync(file));
    }
    if (!entries[`${id}/manifest.json`]) throw new Error('The bundle has no manifest.json');
    fs.writeFileSync(dest, zipSync(entries, { level: 6 }));
    return dest;
  }

  /** Call `onChange(id)` when a bundle's files change; returns a stop function. */
  function watch(onChange) {
    ensure();
    const timers = new Map();
    let watcher;
    try {
      watcher = fs.watch(root, { recursive: true }, (_event, name) => {
        const id = String(name ?? '').split(/[\\/]/)[0];
        if (!ID_PATTERN.test(id) || String(name).includes('.tmp')) return;
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => {
          timers.delete(id);
          onChange(id);
        }, 150));
      });
    } catch {
      return () => {};
    }
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      watcher.close();
    };
  }

  return { root, list, read, save, remove, readArchive, exportTo, watch };
}

module.exports = { createApparitionStore, ID_PATTERN };
