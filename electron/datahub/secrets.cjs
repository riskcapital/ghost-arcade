'use strict';

// `${secret:name}` in a feed's config (URL, headers, MQTT login) stands for
// a value kept in the OS keychain (electron/ipc/datahub.cjs). The config on
// disk and in projects holds only the reference; the main process swaps in
// the values as the feeds go to the worker.

const SECRET_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET_REF = /\$\{secret:([A-Za-z0-9_-]{1,64})\}/g;

/** Config keys that hold a login secret when typed in plain. */
const SECRET_KEYS = { 'mqtt:client': ['password'] };

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

/** Copies of `feeds` with every `${secret:name}` replaced by `get(name)` ('' if unknown). */
function withSecretsResolved(feeds, get) {
  return feeds.map((feed) => ({
    ...feed,
    config: mapStrings(feed.config || {}, (s) => s.replace(SECRET_REF, (_, name) => String(get(name) ?? ''))),
  }));
}

/**
 * Plain logins in known secret fields move to the keychain (`set(name,
 * value)` returns true when stored) and are replaced with a reference.
 * Anything already a reference, or empty, is left alone.
 */
function moveSecretsOut(feeds, set) {
  return feeds.map((feed) => {
    const keys = SECRET_KEYS[feed.type];
    if (!keys || !feed.config) return feed;
    const config = { ...feed.config };
    for (const key of keys) {
      const value = config[key];
      if (typeof value !== 'string' || !value || /^\$\{secret:/.test(value)) continue;
      const name = `${String(feed.id || 'feed').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 48)}-${key}`;
      if (set(name, value)) config[key] = `\${secret:${name}}`;
    }
    return { ...feed, config };
  });
}

module.exports = { withSecretsResolved, moveSecretsOut, SECRET_NAME, SECRET_REF };
