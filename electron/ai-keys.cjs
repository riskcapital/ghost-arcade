/**
 * AI provider API keys (Claude, Gemini, Luma), kept by the main process.
 *
 * The keys used to sit in the renderer's localStorage, "encrypted" with a
 * key that sat in the same localStorage, so anything that could read one
 * could read both. They now live in userData/ai-keys.json, each value
 * encrypted with Electron's safeStorage (Keychain on macOS, DPAPI on
 * Windows, the secret service on Linux).
 *
 * The renderer calls the providers itself, so ai_keys_get hands the keys
 * back to the app's own windows; what changes is the keys at rest.
 *
 * When encryption is not available (Linux without a keyring) nothing is
 * written here and `available: false` tells the renderer to keep its own
 * copy, as before: plain text is never written to disk by this module.
 */

'use strict';

const nodeFs = require('fs');
const nodePath = require('path');

const FILE_NAME = 'ai-keys.json';
const PROVIDERS = ['claudeApiKey', 'geminiApiKey', 'lumaApiKey'];
const MAX_KEY_LENGTH = 4096;

function createAiKeyStore({ safeStorage, dir, fs = nodeFs, path = nodePath } = {}) {
  const file = path.join(dir, FILE_NAME);
  /** field -> base64 ciphertext, as on disk. Loaded on first use. */
  let entries = null;

  function available() {
    try {
      return !!(safeStorage && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function load() {
    if (entries) return entries;
    entries = {};
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object' && raw.keys && typeof raw.keys === 'object') {
        for (const field of PROVIDERS) {
          const value = raw.keys[field];
          if (typeof value === 'string' && value) entries[field] = value;
        }
      }
    } catch {
      /* no file yet, or unreadable: start empty */
    }
    return entries;
  }

  function save() {
    const body = JSON.stringify({ version: 1, keys: load() }, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function decrypt(cipher) {
    try {
      return safeStorage.decryptString(Buffer.from(cipher, 'base64'));
    } catch {
      return '';
    }
  }

  return {
    file,

    /** Every key, decrypted ('' when unset), and whether they are kept here at all. */
    get() {
      const keys = Object.fromEntries(PROVIDERS.map((field) => [field, '']));
      if (!available()) return { ok: true, available: false, keys };
      const store = load();
      for (const field of PROVIDERS) if (store[field]) keys[field] = decrypt(store[field]);
      return { ok: true, available: true, keys };
    },

    /**
     * Store the keys given (an empty string deletes one); fields not given are
     * left alone. Refused, with nothing written, when encryption is not available.
     */
    set(patch) {
      if (!patch || typeof patch !== 'object') return { ok: false, available: available(), error: 'keys must be an object' };
      if (!available()) return { ok: false, available: false, error: 'encryption is not available' };
      const store = load();
      const next = { ...store };
      for (const field of PROVIDERS) {
        if (!(field in patch)) continue;
        const value = patch[field];
        if (value !== null && value !== undefined && typeof value !== 'string') {
          return { ok: false, available: true, error: `${field} must be text` };
        }
        const key = (value || '').trim();
        if (key.length > MAX_KEY_LENGTH) return { ok: false, available: true, error: `${field} is too long` };
        if (!key) delete next[field];
        else next[field] = safeStorage.encryptString(key).toString('base64');
      }
      const changed = PROVIDERS.some((field) => next[field] !== store[field]);
      if (!changed) return { ok: true, available: true };
      entries = next;
      try {
        save();
      } catch (err) {
        entries = store;
        return { ok: false, available: true, error: String((err && err.message) || err) };
      }
      return { ok: true, available: true };
    },
  };
}

module.exports = { createAiKeyStore, AI_KEY_FIELDS: PROVIDERS, FILE_NAME };
