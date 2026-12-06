'use strict';

// Helpers every network connector shares: a bounded, time-limited JSON fetch,
// a JSONPath-lite selector and number coercion.

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10000;

class FeedError extends Error {
  constructor(message, { status = 0, retryAfterMs = 0 } = {}) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Only http(s) URLs: a feed may never read file:, data: or anything else. */
function checkUrl(raw, allowed = ['http:', 'https:']) {
  let url;
  try {
    url = new URL(String(raw || ''));
  } catch {
    throw new FeedError('not a valid URL');
  }
  if (!allowed.includes(url.protocol)) throw new FeedError(`${url.protocol} URLs are not allowed here`);
  return url;
}

/**
 * GET (or POST) a URL and parse its JSON. Gives up after `timeoutMs` and
 * refuses bodies past MAX_BODY_BYTES, so a stuck or hostile server costs the
 * worker one bounded request and nothing more.
 */
async function fetchJson(env, url, { timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, method = 'GET', body, text = false } = {}) {
  const doFetch = env.fetch || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch(String(url), {
      method,
      headers: { accept: text ? 'text/plain, */*' : 'application/json', ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok) {
      const retryAfter = Number(response.headers?.get?.('retry-after'));
      throw new FeedError(`HTTP ${response.status}`, {
        status: response.status,
        retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : 0,
      });
    }
    const length = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) throw new FeedError('response is too large');
    const raw = await response.text();
    if (raw.length > MAX_BODY_BYTES) throw new FeedError('response is too large');
    if (text) return raw;
    try {
      return JSON.parse(raw);
    } catch {
      throw new FeedError('response is not JSON');
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw new FeedError(`timed out after ${timeoutMs} ms`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** A finite number from a number or numeric string, else undefined. */
function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

// --- JSONPath-lite ---------------------------------------------------------
//
//   $.current.wind_speed_10m      keys
//   $.features[0].properties.mag  indices (negative counts from the end)
//   $['odd key'].value            quoted keys
//   $.items[*].price | max        wildcard + one reducer:
//                                 max min sum avg count first last
//
// Anything else is refused when the feed is configured, not at poll time.

const REDUCERS = {
  max: (xs) => (xs.length ? Math.max(...xs) : undefined),
  min: (xs) => (xs.length ? Math.min(...xs) : undefined),
  sum: (xs) => xs.reduce((a, b) => a + b, 0),
  avg: (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined),
  count: (xs) => xs.length,
  first: (xs) => xs[0],
  last: (xs) => xs[xs.length - 1],
};

function compileSelector(selector) {
  const source = String(selector || '').trim();
  const [pathPart, reducerPart] = source.split('|').map((part) => part.trim());
  if (reducerPart !== undefined && !REDUCERS[reducerPart]) throw new Error(`unknown reducer "${reducerPart}" in ${source}`);
  if (!pathPart.startsWith('$')) throw new Error(`selector must start with $: ${source}`);
  const steps = [];
  let i = 1;
  while (i < pathPart.length) {
    const ch = pathPart[i];
    if (ch === '.') {
      const match = /^[A-Za-z_$][\w$-]*/.exec(pathPart.slice(i + 1));
      if (!match) throw new Error(`bad key at ${i} in ${source}`);
      steps.push({ key: match[0] });
      i += 1 + match[0].length;
    } else if (ch === '[') {
      const close = pathPart.indexOf(']', i);
      if (close < 0) throw new Error(`unclosed [ in ${source}`);
      const inner = pathPart.slice(i + 1, close).trim();
      if (inner === '*') steps.push({ wildcard: true });
      else if (/^-?\d+$/.test(inner)) steps.push({ index: Number(inner) });
      else if (/^(['"]).*\1$/.test(inner)) steps.push({ key: inner.slice(1, -1) });
      else throw new Error(`bad bracket [${inner}] in ${source}`);
      i = close + 1;
    } else {
      throw new Error(`unexpected "${ch}" in ${source}`);
    }
  }
  if (steps.filter((step) => step.wildcard).length > 1) throw new Error(`one [*] per selector: ${source}`);
  const hasWildcard = steps.some((step) => step.wildcard);
  const reducer = reducerPart ? REDUCERS[reducerPart] : (hasWildcard ? REDUCERS.last : null);

  const walk = (value, from) => {
    let current = [value];
    let spread = false;
    for (let s = from; s < steps.length; s++) {
      const step = steps[s];
      const next = [];
      for (const item of current) {
        if (item === null || item === undefined) continue;
        if (step.wildcard) {
          if (Array.isArray(item)) next.push(...item);
          else if (typeof item === 'object') next.push(...Object.values(item));
          spread = true;
        } else if (step.index !== undefined) {
          if (Array.isArray(item)) next.push(item[step.index < 0 ? item.length + step.index : step.index]);
        } else if (typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, step.key)) {
          next.push(item[step.key]);
        }
      }
      current = next;
    }
    return spread ? current : current[0];
  };

  return (document) => {
    const found = walk(document, 0);
    if (Array.isArray(found) && reducer) {
      return reducer(found.map(num).filter((x) => x !== undefined));
    }
    if (reducer && !Array.isArray(found)) return reducer([num(found)].filter((x) => x !== undefined));
    return num(found);
  };
}

/** `{ field: selector }` -> function(document) -> { field: number }. */
function compileSelectors(map) {
  const entries = Object.entries(map || {});
  if (!entries.length) throw new Error('add at least one field selector');
  if (entries.length > 64) throw new Error('at most 64 fields per feed');
  const compiled = entries.map(([field, selector]) => {
    if (!/^[A-Za-z_][\w]{0,31}$/.test(field)) throw new Error(`field name "${field}" must be a short identifier`);
    return [field, compileSelector(selector)];
  });
  return (document) => {
    const values = {};
    for (const [field, read] of compiled) {
      const value = read(document);
      if (value !== undefined) values[field] = value;
    }
    return values;
  };
}

/** `${env:NAME}` placeholders in header values, from the worker's environment. */
function expandEnv(value, env = process.env) {
  return String(value).replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => env[name] ?? '');
}

/** Great-circle distance in km. */
function haversineKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function latLon(config, type) {
  const lat = Number(config?.lat);
  const lon = Number(config?.lon ?? config?.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`${type} needs lat (-90..90) and lon (-180..180)`);
  }
  return { lat, lon };
}

function intervalMs(config, fallback, min) {
  const value = Number(config?.intervalMs);
  return Math.max(min, Number.isFinite(value) && value > 0 ? value : fallback);
}

module.exports = {
  FeedError,
  checkUrl,
  fetchJson,
  num,
  compileSelector,
  compileSelectors,
  expandEnv,
  haversineKm,
  latLon,
  intervalMs,
  MAX_BODY_BYTES,
};
