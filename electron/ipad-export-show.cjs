'use strict';
/**
 * show.json after conversion: the renderer plans each media file's size,
 * codec and name before anything is converted; the converter decides the
 * real ones (an image with alpha becomes PNG, a large one is scaled down, an
 * encoder falls back to H.264). These bring show.json and the package paths
 * in line with the bytes that are actually packed.
 */
const fs = require('fs/promises');
const path = require('path');

const EXT = /^[a-z0-9]{1,8}$/;

/** The file's format from its first bytes, for the kinds a show packs. */
async function sniffExt(file) {
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const head = Buffer.alloc(12);
    const { bytesRead } = await handle.read(head, 0, 12, 0);
    if (bytesRead >= 8 && head.readUInt32BE(0) === 0x89504e47 && head.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
    if (bytesRead >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
    if (bytesRead >= 12 && head.toString('latin1', 4, 8) === 'ftyp') {
      return /^M4A /.test(head.toString('latin1', 8, 12)) ? 'm4a' : 'mp4';
    }
    return null;
  } catch { return null; } finally { await handle?.close(); }
}

/**
 * The package path for a converted file: the planned one with the extension
 * of its real format. `taken` (package paths already used) keeps it unique.
 */
function convertedPath(planned, ext, taken) {
  const want = typeof ext === 'string' ? ext.toLowerCase().replace(/^\./, '') : '';
  const current = path.posix.extname(planned).slice(1);
  if (!EXT.test(want) || want === current || (want === 'jpg' && current === 'jpeg')) return planned;
  const stem = planned.slice(0, planned.length - current.length - 1);
  let next = `${stem}.${want}`;
  for (let n = 2; taken.has(next); n++) next = `${stem}-${n}.${want}`;
  return next;
}

const positive = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** The fields of a show media item that the converted file decides. */
function mediaFields(kind, meta) {
  if (!meta || typeof meta !== 'object') return {};
  const out = {};
  const width = positive(meta.width), height = positive(meta.height);
  if (width) out.width = Math.round(width);
  // A stacked-alpha video's file is twice the picture's height (colour on top,
  // alpha below); show.json carries the picture's size, and alpha: 'stacked'
  // tells the iPad to split the frame.
  const stacked = kind === 'video' && meta.alpha === 'stacked';
  const shown = stacked ? positive(meta.pictureHeight) ?? (height ? height / 2 : null) : height;
  if (shown) out.height = Math.round(shown);
  if (kind === 'video') {
    if (positive(meta.fps)) out.fps = meta.fps;
    if (typeof meta.duration === 'number' && Number.isFinite(meta.duration) && meta.duration >= 0) out.duration = meta.duration;
    if (meta.codec === 'hevc' || meta.codec === 'h264') out.codec = meta.codec;
    if (meta.alpha === 'stacked' || meta.alpha === 'none') out.alpha = meta.alpha;
  } else if (kind === 'image') {
    if (typeof meta.alpha === 'boolean') out.alpha = meta.alpha;
  }
  return out;
}

/**
 * A new show: every reference to a renamed file follows it, and each media
 * item whose file was converted takes the converted file's size, fps,
 * duration, codec and alpha. `changes`: [{ from, to, meta }].
 */
function applyConvertedMedia(show, changes) {
  const renamed = new Map(changes.filter((c) => c.from !== c.to).map((c) => [c.from, c.to]));
  const rename = (value) => {
    if (typeof value === 'string') return renamed.get(value) ?? value;
    if (Array.isArray(value)) return value.map(rename);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rename(v)]));
    return value;
  };
  const next = renamed.size ? rename(show) : structuredClone(show);
  const byFile = new Map(changes.map((c) => [c.to, c.meta]));
  if (Array.isArray(next.media)) {
    next.media = next.media.map((m) => (m && typeof m === 'object' && byFile.has(m.file) ? { ...m, ...mediaFields(m.kind, byFile.get(m.file)) } : m));
  }
  return next;
}

module.exports = { sniffExt, convertedPath, applyConvertedMedia, mediaFields };
