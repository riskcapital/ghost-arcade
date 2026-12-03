'use strict';
// Hosts the renderer may reach through the CORS-free HTTP proxy
// (http_fetch, http_fetch_stream, http_fetch_binary, http_put_binary).
// A host matches itself and its subdomains. Anything else is refused.
const ALLOWED_PROXY_HOSTS = [
  'api.anthropic.com', 'generativelanguage.googleapis.com',
  // Luma: the API, and the CDN its finished videos download from.
  'api.lumalabs.ai', 'lumalabs.ai', 'luma.ai', 'cdn-luma.com',
  'replicate.com', 'api.replicate.com', 'replicate.delivery',
  'storage.googleapis.com', 'pbxt.replicate.delivery',
  'ghostarcade.live', 'ghostarcade.app',
  // LRCLIB: timed lyrics by song name (Text layer > Find lyrics).
  'lrclib.net',
];
// A Director server under development: unpackaged builds only.
const LOCAL_PROXY_HOSTS = ['127.0.0.1', 'localhost'];

function validateProxyUrl(urlStr, { allowLocal = false } = {}) {
  let parsed;
  try { parsed = new URL(urlStr); } catch { throw new Error('Invalid URL'); }
  // Only allow http/https
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS URLs allowed');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const hosts = allowLocal ? [...ALLOWED_PROXY_HOSTS, ...LOCAL_PROXY_HOSTS] : ALLOWED_PROXY_HOSTS;
  const isAllowed = hosts.some(h => host === h || host.endsWith('.' + h));
  if (!isAllowed) {
    console.warn('[Proxy] Blocked host:', host);
    throw new Error(`Host not allowed: ${host}`);
  }
  return parsed;
}

const CREDENTIAL_HEADERS = new Set(['authorization', 'x-api-key', 'x-goog-api-key', 'cookie', 'proxy-authorization']);

/**
 * fetch() with redirects followed by hand, so every hop is checked against
 * the allowlist (redirect: 'follow' only checked the first URL). Credentials
 * are not sent on to another origin. `fetchImpl` is for tests.
 */
async function fetchAllowed(urlStr, init = {}, { allowLocal = false, maxHops = 5, fetchImpl = fetch } = {}) {
  let url = validateProxyUrl(urlStr, { allowLocal });
  let opts = { ...init, headers: { ...(init.headers || {}) }, redirect: 'manual' };
  for (let hop = 0; hop <= maxHops; hop++) {
    const resp = await fetchImpl(url.href, opts);
    const location = resp.status >= 300 && resp.status < 400 ? resp.headers.get('location') : null;
    if (!location) return resp;
    try { await resp.body?.cancel?.(); } catch { /* nothing to drain */ }
    const next = validateProxyUrl(new URL(location, url).href, { allowLocal });
    const method = String(opts.method || 'GET').toUpperCase();
    if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method !== 'GET' && method !== 'HEAD')) {
      opts = { ...opts, method: 'GET' };
      delete opts.body;
    }
    if (next.origin !== url.origin) {
      const headers = {};
      for (const [k, v] of Object.entries(opts.headers)) if (!CREDENTIAL_HEADERS.has(k.toLowerCase())) headers[k] = v;
      opts = { ...opts, headers };
    }
    url = next;
  }
  throw new Error('Too many redirects');
}

/** A response body as a Buffer, refusing it once it passes `maxBytes`. */
async function readBodyCapped(resp, maxBytes) {
  const declared = Number(resp.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`Response too large (${Math.round(maxBytes / 1048576)}MB max)`);
  if (!resp.body?.getReader) return Buffer.from(await resp.arrayBuffer());
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error(`Response too large (${Math.round(maxBytes / 1048576)}MB max)`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

module.exports = { validateProxyUrl, fetchAllowed, readBodyCapped, ALLOWED_PROXY_HOSTS, LOCAL_PROXY_HOSTS };
