'use strict';
/**
 * Three.js / p5.js pages the editor plays in sandboxed iframes, served at
 * `ghost-page://page/<id>/index.html`.
 *
 * They used to be `blob:` documents. A blob document takes on the
 * Content-Security-Policy of the page that made it, and the editor's policy
 * allows no inline script and no eval, so no sketch would run under it.
 * Served from a scheme of their own, the pages have no policy but their
 * own, as before, and still play in an opaque-origin `sandbox="allow-scripts"`
 * frame that cannot reach the editor.
 *
 * Main holds each page's HTML until the editor lets it go, or the window
 * that put it there goes away.
 */
const crypto = require('crypto');

const SCHEME = 'ghost-page';
/** Pages one window may hold at once; the oldest goes first. */
const MAX_PAGES_PER_OWNER = 64;
/** A page bigger than this is refused (libraries are inlined, so pages are a few MB). */
const MAX_PAGE_BYTES = 64 * 1024 * 1024;

function createSketchPages({ maxPerOwner = MAX_PAGES_PER_OWNER, maxBytes = MAX_PAGE_BYTES } = {}) {
  /** id → { html, owner } in insertion order. */
  const pages = new Map();

  function put(html, owner) {
    if (typeof html !== 'string') throw new Error('page html must be a string');
    if (Buffer.byteLength(html, 'utf8') > maxBytes) throw new Error('page is too big');
    const id = crypto.randomBytes(16).toString('hex');
    pages.set(id, { html, owner });
    let held = 0;
    for (const page of pages.values()) if (page.owner === owner) held++;
    if (held > maxPerOwner) {
      for (const [oldId, page] of pages) {
        if (page.owner !== owner) continue;
        pages.delete(oldId);
        if (--held <= maxPerOwner) break;
      }
    }
    return id;
  }

  function drop(id, owner) {
    const page = pages.get(id);
    if (page && page.owner === owner) pages.delete(id);
  }

  function dropOwner(owner) {
    for (const [id, page] of pages) if (page.owner === owner) pages.delete(id);
  }

  /** The id in a `ghost-page://page/<id>/…` address, or null. */
  function idOf(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== `${SCHEME}:` || parsed.hostname !== 'page') return null;
    const match = /^\/([a-f0-9]{32})\/index\.html$/.exec(parsed.pathname);
    return match ? match[1] : null;
  }

  /** The Response for a request to the scheme. */
  function respond(url) {
    const id = idOf(url);
    const page = id ? pages.get(id) : null;
    if (!page) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    return new Response(page.html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        // The dev server sends the editor cross-origin isolated (COEP
        // credentialless, for SharedArrayBuffer); a frame inside it has to
        // say it fits, or Chromium blocks it. Harmless without isolation.
        'Cross-Origin-Embedder-Policy': 'credentialless',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  }

  return { put, drop, dropOwner, respond, idOf, size: () => pages.size };
}

module.exports = { createSketchPages, SKETCH_PAGE_SCHEME: SCHEME };
