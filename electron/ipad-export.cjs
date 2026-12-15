'use strict';
/**
 * Export for iPad: a plan in, one `<Name>.ghostshow` out.
 *
 * The package is a stored zip (`createZipWriter`: ZIP64 when large, written
 * to `<name>.partial` and renamed into place, so a cancelled or failed export
 * leaves no file). Entry order: manifest.json, show.json, report.json, thumbs,
 * media, shaders. The manifest lists every other file with its size and
 * SHA-256, hashed while the file is written (never read twice).
 *
 * ── The plan (sent by the renderer; every field is checked here) ──────────
 *
 *   {
 *     projectId: string,                 // the project's id; a re-export keeps it
 *     name: string,                      // shown on the iPad
 *     target: { tier: 'all' | 'high',
 *               output: { sliceId: string | null, name: string, width: number, height: number },
 *               fps: 30 | 60 },
 *     requires: string[],                // features the show uses ('program', 'cues', …)
 *     show: object,                      // show.json (IpadShow, ipadShowSchema.ts)
 *     report: object[] | { items },      // report.json (IpadReportItem[])
 *     thumbs: [{ path: 'thumbs/….jpg|png', data: 'data:image/jpeg;base64,…' }],
 *     media: [{
 *       path: 'media/video/<id>.mp4',    // where it goes in the package
 *       name?: string,                   // for the report and progress ("Wall loop")
 *       source: { project: string }      // a media file of the project: its mediaEntries() id, or the
 *                                        //   location as the project data holds it (path, file:// URL,
 *                                        //   project-relative path); resolved here against the project
 *             | { temp: string },        // a file name in main's own export temp folder
 *                                        //   (ipadExportTempDir(): pre-renders, paint masks, soundtrack)
 *       job?: object,                    // a media conversion spec (electron/ipad-export-media.cjs);
 *                                        //   without one the source is packed as it is
 *     }],
 *     shaders: [{ path: 'shaders/<id>.fs', text: string }      // the source itself
 *             | { path: 'shaders/<id>.fs', library: 'ISF/….fs' }],  // a shader that ships with the app
 *   }
 *
 * A source is never a path the renderer made up: a project source must be one
 * of the project's own media files (mediaEntries(), as Export Package does);
 * a temp source must sit in the export temp folder; a library shader in the
 * app's ISF folder. A source that can't be found is left out and reported
 * (`media.missing`); one that can't be converted is left out and reported
 * (`media.unreadable`). The iPad drops references to files not in the package.
 *
 * Progress: onProgress({ phase: 'converting' | 'packing', done, total, item }):
 * converting counts items (fractions while one converts), packing counts bytes.
 */
const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const { createZipWriter, PackageCancelled } = require('./project-package.cjs');
const { mediaEntries } = require('./project-media.cjs');
const { patchStoredEntry } = require('./ipad-export-zip.cjs');
const { applyConvertedMedia, convertedPath, sniffExt } = require('./ipad-export-show.cjs');

/** Package paths: the iPad's IPAD_SHOW_PATH (ipadShowSchema.ts). */
const PACKAGE_PATH = /^(media|shaders|thumbs)\/[a-z0-9_-]+(\/[a-z0-9_-]+)*\.[a-z0-9]+$/;
const ID = /^[A-Za-z0-9._:/-]{1,160}$/;
const MAX_FILES = 20000;
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const MAX_THUMB_BYTES = 16 * 1024 * 1024;
const MAX_SHADER_BYTES = 2 * 1024 * 1024;
const HASH_PLACEHOLDER = '0'.repeat(64);
const TYPES = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.fs': 'text/plain', '.json': 'application/json',
};
const typeOf = (file) => TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

/** Main's own folder for files made for an export (pre-renders, paint masks, soundtrack). */
function ipadExportTempDir(root = os.tmpdir()) {
  return path.join(root, `ghost-ipad-export-${process.pid}`);
}

const cancelled = () => new PackageCancelled();
const text = (value, fallback, max = 200) =>
  (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) || fallback;
const int = (value, lo, hi, fallback) => (Number.isFinite(value) ? Math.round(Math.max(lo, Math.min(hi, value))) : fallback);
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function packagePath(value, folder) {
  if (typeof value !== 'string' || !PACKAGE_PATH.test(value) || value.includes('..') || !value.startsWith(`${folder}/`)) {
    throw new Error(`The export plan has a file the iPad can't take: ${String(value).slice(0, 120)}`);
  }
  return value;
}

/** Image bytes from a data URL or plain base64. */
function imageBytes(data) {
  if (typeof data !== 'string') throw new Error('A thumbnail has no picture.');
  const match = /^data:image\/(?:jpeg|png);base64,/i.exec(data);
  const bytes = Buffer.from(match ? data.slice(match[0].length) : data, 'base64');
  if (!bytes.length || bytes.length > MAX_THUMB_BYTES) throw new Error('A thumbnail is empty or too large.');
  return bytes;
}

/** The plan, checked. Throws on anything that isn't a plan. */
function normalizeIpadExportPlan(raw) {
  const plan = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!isObject(plan)) throw new Error('The export plan is missing.');
  if (!isObject(plan.show) || plan.show.format !== 'ghost-arcade-show') throw new Error('The export plan has no show.');
  const target = isObject(plan.target) ? plan.target : {};
  const output = isObject(target.output) ? target.output : {};
  const report = Array.isArray(plan.report) ? plan.report : isObject(plan.report) && Array.isArray(plan.report.items) ? plan.report.items : [];
  const seen = new Set(['manifest.json', 'show.json', 'report.json']);
  const claim = (p) => {
    if (seen.has(p)) throw new Error(`The export plan lists ${p} twice.`);
    seen.add(p);
    return p;
  };
  const list = (value) => (Array.isArray(value) ? value : []);
  const thumbs = list(plan.thumbs).map((t) => ({ path: claim(packagePath(t?.path, 'thumbs')), data: imageBytes(t?.data) }));
  const media = list(plan.media).map((m) => {
    const source = isObject(m?.source) ? m.source : {};
    const from = typeof source.project === 'string' && source.project ? { project: source.project }
      : typeof source.temp === 'string' && /^[A-Za-z0-9._-]{1,160}$/.test(source.temp) && !source.temp.startsWith('.') ? { temp: source.temp }
        : null;
    if (!from) throw new Error(`The export plan has no source for ${String(m?.path).slice(0, 120)}.`);
    const filePath = claim(packagePath(m.path, 'media'));
    return { path: filePath, name: text(m.name, path.posix.basename(filePath), 160), source: from, job: isObject(m.job) ? m.job : null };
  });
  const shaders = list(plan.shaders).map((s) => {
    const filePath = claim(packagePath(s?.path, 'shaders'));
    if (typeof s.text === 'string') {
      const bytes = Buffer.from(s.text, 'utf8');
      if (bytes.length > MAX_SHADER_BYTES) throw new Error(`${filePath} is too large.`);
      return { path: filePath, bytes };
    }
    if (typeof s.library === 'string' && /^ISF\/[^\\:]+\.fs$/i.test(s.library) && !s.library.split('/').includes('..')) return { path: filePath, library: s.library };
    throw new Error(`The export plan has no source for ${filePath}.`);
  });
  if (seen.size - 3 > MAX_FILES) throw new Error('The show has too many files for the iPad.');
  return {
    projectId: typeof plan.projectId === 'string' && ID.test(plan.projectId) ? plan.projectId : null,
    name: text(plan.name, text(plan.show.name, 'Desktop show')),
    target: {
      tier: target.tier === 'high' ? 'high' : 'all',
      output: {
        sliceId: typeof output.sliceId === 'string' && ID.test(output.sliceId) ? output.sliceId : null,
        name: text(output.name, 'Output'),
        width: int(output.width, 16, 16384, 1920),
        height: int(output.height, 16, 16384, 1080),
      },
      fps: target.fps === 60 ? 60 : 30,
    },
    requires: list(plan.requires).filter((r) => typeof r === 'string' && /^[a-z0-9-]{1,40}$/.test(r)).slice(0, 64),
    show: plan.show,
    report,
    thumbs,
    media,
    shaders,
  };
}

async function regularFile(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() ? { file, size: stat.size } : null;
  } catch { return null; }
}

/** `child` is inside `root` once links are followed. */
async function inside(root, child) {
  try {
    const [r, c] = await Promise.all([fs.realpath(root), fs.realpath(child)]);
    const rel = path.relative(r, c);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch { return false; }
}

/** A location as the project data holds it, as an absolute path (or null). */
function projectLocation(value, projectDir) {
  try {
    if (/^ghost-asset:\/\/localhost\//.test(value)) return fileURLToPath(value.replace('ghost-asset://localhost', 'file://'));
    if (/^file:/i.test(value)) return fileURLToPath(value);
  } catch { return null; }
  if (/^[a-z][a-z0-9+.-]+:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null;
  if (path.isAbsolute(value)) return path.normalize(value);
  return projectDir ? path.resolve(projectDir, value) : null;
}

/**
 * Where each source is on disk, decided here: a project media file found
 * through mediaEntries() (the renderer only says which one), or a file in
 * the export temp folder.
 */
function createSourceResolver({ data, projectDir, tempDir }) {
  const entries = data ? mediaEntries(data, projectDir) : [];
  return async (source) => {
    if (source.temp) {
      if (!tempDir) return null;
      const file = path.join(tempDir, source.temp);
      return (await inside(tempDir, file)) ? regularFile(file) : null;
    }
    const location = projectLocation(source.project, projectDir);
    const entry = entries.find((e) => e.id === source.project)
      || (location && entries.find((e) => e.candidates.includes(location)));
    if (!entry) return null;
    for (const candidate of entry.candidates) {
      const found = await regularFile(candidate);
      if (found) return found;
    }
    return null;
  };
}

/**
 * Converts one media item with the media conversion module
 * (electron/ipad-export-media.cjs: convertIpadMedia probes, plans with
 * planIpadMediaJob and runs runIpadMediaJob) and returns the converted file,
 * which lives in main's own cache. `job`: { kind?, need?, target?, playback?,
 * frames?, fps?, tracks?, duration? }. Waits while the Video Converter runs
 * when `isVideoConverterBusy` is given.
 */
function defaultConvert({ ffmpegPath, cacheDir, isVideoConverterBusy } = {}) {
  return async ({ input, job, signal, onProgress }) => {
    let media;
    try { media = require('./ipad-export-media.cjs'); } catch {
      throw new Error('Media conversion for the iPad is not available in this build.');
    }
    const result = await media.convertIpadMedia(input, job || {}, { ffmpegPath, cacheDir, signal, onProgress, isVideoConverterBusy });
    return { outputPath: result.outputPath, ext: result.ext, meta: result.meta };
  };
}

function manifestFor(plan, { id, created, appVersion, files }) {
  return {
    format: 'ghost-arcade-show-package',
    version: 1,
    minor: 0,
    id,
    projectId: plan.projectId || id,
    name: plan.name,
    created,
    producer: { app: 'Ghost Arcade Pro', version: String(appVersion || ''), platform: ['win32', 'darwin', 'linux'].includes(process.platform) ? process.platform : 'linux' },
    target: plan.target,
    requires: plan.requires,
    files: files.map((f) => ({ path: f.path, bytes: f.size, sha256: f.sha256, type: f.type })),
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
    show: 'show.json',
    report: 'report.json',
  };
}

/**
 * Write the show to `outputPath` (.ghostshow). Returns
 * `{ outputPath, bytes, files, report }`; throws PackageCancelled (code
 * 'cancelled') when `signal` aborts.
 *
 * options: data + projectDir (the project, for its media), tempDir (the export
 * temp folder), libraryRoot (the folder holding the app's ISF/), appVersion,
 * convert (see defaultConvert), signal, onProgress, zip64Threshold (tests).
 */
async function exportIpadShow(rawPlan, options = {}) {
  const { outputPath, signal, onProgress, zip64Threshold, libraryRoot, appVersion } = options;
  if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath) || path.extname(outputPath).toLowerCase() !== '.ghostshow') {
    throw new Error('Choose a .ghostshow file name.');
  }
  const plan = normalizeIpadExportPlan(rawPlan);
  const convert = options.convert || defaultConvert(options);
  const check = () => { if (signal?.aborted) throw cancelled(); };
  const report = [...plan.report];
  const progress = (phase, done, total, item) => onProgress?.({ phase, done, total, item });

  // 1. Every source, found here.
  const resolve = createSourceResolver(options);
  const media = [];
  for (const item of plan.media) {
    check();
    const found = await resolve(item.source);
    if (found) media.push({ ...item, ...found });
    else report.push({ code: 'media.missing', category: 'missing', subject: item.name });
  }

  // 2. Conversion, one item at a time.
  const jobs = media.filter((m) => m.job);
  let converted = 0;
  for (const item of jobs) {
    check();
    progress('converting', converted, jobs.length, item.name);
    try {
      const output = await convert({
        input: item.file, job: item.job, signal,
        onProgress: (fraction) => { if (Number.isFinite(fraction)) progress('converting', converted + Math.max(0, Math.min(1, fraction)), jobs.length, item.name); },
      });
      // A path, or { outputPath, ext, meta } (the converted file's real format and size).
      const outputPath = typeof output === 'string' ? output : output?.outputPath;
      const file = typeof outputPath === 'string' && path.isAbsolute(outputPath) ? await regularFile(outputPath) : null;
      if (!file) throw new Error('The conversion made no file.');
      Object.assign(item, file, { ext: typeof output === 'object' ? output.ext : null, meta: typeof output === 'object' ? output.meta : null, converted: true });
    } catch (error) {
      if (signal?.aborted || error?.code === 'cancelled') throw cancelled();
      console.warn(`[iPad export] ${item.name} could not be converted:`, error?.message || error);
      item.failed = true;
      report.push({ code: 'media.unreadable', category: 'missing', subject: item.name });
    }
    converted += 1;
  }
  if (jobs.length) progress('converting', jobs.length, jobs.length, null);

  // show.json follows the packed bytes: each file's real extension (its first
  // bytes, else what the converter says) and the converted size and codec.
  const taken = new Set([...plan.thumbs, ...plan.media, ...plan.shaders].map((f) => f.path));
  const changes = [];
  for (const item of media) {
    if (item.failed) continue;
    const ext = (await sniffExt(item.file)) || item.ext;
    const to = convertedPath(item.path, ext, taken);
    if (to !== item.path) { taken.add(to); changes.push({ from: item.path, to, meta: item.meta }); item.path = to; }
    else if (item.converted) changes.push({ from: to, to, meta: item.meta });
  }
  const show = applyConvertedMedia(plan.show, changes);

  // 3. Shaders that ship with the app.
  const shaders = [];
  for (const shader of plan.shaders) {
    if (shader.bytes) { shaders.push(shader); continue; }
    const file = libraryRoot ? path.join(libraryRoot, ...shader.library.split('/')) : null;
    const found = file && (await inside(libraryRoot, file)) ? await regularFile(file) : null;
    if (found && found.size <= MAX_SHADER_BYTES) shaders.push({ path: shader.path, bytes: await fs.readFile(found.file) });
    else report.push({ code: 'media.missing', category: 'missing', subject: path.posix.basename(shader.library) });
  }

  // 4. The entries, in package order. Buffers are hashed now, files as they are written.
  const json = (value, name) => {
    const bytes = Buffer.from(JSON.stringify(value), 'utf8');
    if (bytes.length > MAX_JSON_BYTES) throw new Error(`${name} is too large for the iPad.`);
    return bytes;
  };
  const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const buffer = (p, bytes) => ({ path: p, bytes, size: bytes.length, sha256: sha(bytes), type: typeOf(p) });
  const files = [
    buffer('show.json', json(show, 'show.json')),
    buffer('report.json', json(report, 'report.json')),
    ...plan.thumbs.map((t) => buffer(t.path, t.data)),
    ...media.filter((m) => !m.failed).map((m) => ({ path: m.path, file: m.file, size: m.size, sha256: HASH_PLACEHOLDER, type: typeOf(m.path) })),
    ...shaders.map((s) => buffer(s.path, s.bytes)),
  ];
  const id = options.id || crypto.randomUUID();
  const created = (options.now || new Date()).toISOString();
  const placeholder = json(manifestFor(plan, { id, created, appVersion, files }), 'manifest.json');
  const total = placeholder.length + files.reduce((sum, f) => sum + f.size, 0);

  // 5. The package, beside the target until it is complete.
  check();
  const partial = `${outputPath}.partial`;
  const zip = await createZipWriter(partial, { zip64Threshold });
  let done = 0;
  try {
    progress('packing', 0, total, null);
    await zip.addBuffer('manifest.json', placeholder);
    done += placeholder.length;
    for (const file of files) {
      check();
      if (file.bytes) {
        await zip.addBuffer(file.path, file.bytes);
        done += file.size;
        progress('packing', done, total, file.path);
        continue;
      }
      const hash = crypto.createHash('sha256');
      let hashed = 0;
      await zip.addFile(file.path, file.file, {
        signal,
        onData: (part) => { hash.update(part); hashed += part.length; },
        onBytes: (bytes) => { done += bytes; progress('packing', done, total, file.path); },
      });
      if (hashed !== file.size) throw new Error(`${path.basename(file.file)} changed while it was being packed.`);
      file.sha256 = hash.digest('hex');
    }
    check();
    await zip.finish();
    const manifest = json(manifestFor(plan, { id, created, appVersion, files }), 'manifest.json');
    await patchStoredEntry(partial, 'manifest.json', manifest);
    check();
    await fs.rename(partial, outputPath);
  } catch (error) {
    await zip.abort();
    await fs.rm(partial, { force: true });
    if (signal?.aborted) throw cancelled();
    throw error;
  }
  progress('packing', total, total, null);
  const { size } = await fs.stat(outputPath);
  return { outputPath, bytes: size, files: files.length + 1, report };
}

module.exports = { exportIpadShow, normalizeIpadExportPlan, ipadExportTempDir, defaultConvert, PackageCancelled };
