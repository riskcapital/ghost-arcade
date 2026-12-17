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

  /**
   * Write a bundle as one unit. Every file is checked first, the complete
   * version is staged in a hidden sibling folder, then switched in with one
   * rename. The replaced version stays as `.rollback-<id>` until the next
   * save of that id. With `exclusive`, an existing id is never replaced.
   */
  function save(id, files, options = {}) {
    const dir = dirOf(id);
    const out = [];
    const text = (key, name, required) => {
      const value = String(files?.[key] ?? '');
      if (Buffer.byteLength(value) > TEXT_LIMIT) throw new Error(`${name} is too large`);
      if (required && !value.trim()) throw new Error(`${name} is empty`);
      if (value.trim()) out.push([name, value]);
    };
    text('manifest', 'manifest.json', true);
    text('mesh', 'mesh.wgsl', true);
    text('field', 'field.wgsl', false);
    text('graph', 'graph.json', false);
    const thumb = typeof files?.thumbnail === 'string' ? /^data:image\/jpeg;base64,(.+)$/.exec(files.thumbnail) : null;
    if (thumb) {
      const bytes = Buffer.from(thumb[1], 'base64');
      if (bytes.length > THUMB_LIMIT) throw new Error('thumbnail.jpg is too large');
      out.push(['thumbnail.jpg', bytes]);
    }
    ensure();
    if (options.exclusive && fs.existsSync(dir)) throw new Error(`A system with the id ${id} already exists`);
    // Hidden names never match ID_PATTERN, so list() and watch() ignore them.
    const stage = path.join(root, `.stage-${id}-${process.pid}-${Date.now().toString(36)}`);
    const rollback = path.join(root, `.rollback-${id}`);
    fs.mkdirSync(stage);
    try {
      for (const [name, data] of out) fs.writeFileSync(path.join(stage, name), data);
      if (options.exclusive && fs.existsSync(dir)) throw new Error(`A system with the id ${id} already exists`);
      if (fs.existsSync(dir)) {
        fs.rmSync(rollback, { recursive: true, force: true });
        fs.renameSync(dir, rollback);
        try {
          fs.renameSync(stage, dir);
        } catch (err) {
          fs.renameSync(rollback, dir);
          throw err;
        }
      } else {
        fs.renameSync(stage, dir);
      }
    } catch (err) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw err;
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
