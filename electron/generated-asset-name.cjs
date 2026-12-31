'use strict';
/**
 * The name a file made in the app is stored under in project-assets: a clean
 * base, a stamp, and an extension that is media. The window hands over the
 * bytes and the name, so a name that would run when opened is not kept.
 */
const path = require('path');
const { MEDIA_EXTENSIONS } = require('./path-grants.cjs');

const ALSO_KEPT = new Set(['.json', '.txt', '.csv', '.tsv', '.aifc', '.bvh', '.data', '.mesh', '.lrc', '.srt', '.vtt']);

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

function generatedAssetFilename(filename, mime) {
  const parsed = path.parse(String(filename || 'asset'));
  const base = (parsed.name || 'asset')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'asset';
  const asked = parsed.ext.toLowerCase();
  const ext = MEDIA_EXTENSIONS.has(asked) || ALSO_KEPT.has(asked) ? parsed.ext : extensionFromMime(mime);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(36).slice(2, 8);
  return `${base}_${stamp}_${rand}${ext}`;
}

module.exports = { generatedAssetFilename };
