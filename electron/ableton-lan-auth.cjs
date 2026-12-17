// Signed datagrams for the Ableton bridge over a network (LAN mode).
//
// On one computer the bridge stays on loopback with plain JSON. Between two
// computers every datagram is wrapped and signed with a key both sides hold
// (made here, carried to the Live computer inside the exported script's
// config.json), so nothing on the network can drive Live or the visuals
// without it:
//
//   {"ga":1,"t":<ms since 1970>,"n":<nonce>,"b":"<the message as JSON>","s":"<hex HMAC-SHA256>"}
//
// The signature covers "ga1|t|n|b". A datagram more than 30 s from this
// clock, or one already seen, is dropped. Messages are not encrypted (a set's
// track names and launches are not secret); they cannot be forged or replayed.
// ableton/GhostArcade/lan.py is the same in Python for the script in Live.

const crypto = require('crypto');

const VERSION = 1;
const WINDOW_MS = 30000;
const SEEN_LIMIT = 8192;

/** A new key: 32 random bytes as hex. */
function newKey() {
  return crypto.randomBytes(32).toString('hex');
}

function validKey(key) {
  return typeof key === 'string' && /^[0-9a-f]{64}$/.test(key);
}

/** Six characters both screens show, to check the two sides hold the same key. */
function pairingCode(key) {
  if (!validKey(key)) return null;
  const digest = crypto.createHash('sha256').update(`ghost-arcade-pairing|${key}`).digest();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[digest[i] % alphabet.length];
  return code;
}

function signature(key, t, n, body) {
  return crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(`ga${VERSION}|${t}|${n}|${body}`).digest('hex');
}

let counter = 0;
/** Wrap and sign one message (an object). */
function seal(key, message, now = Date.now()) {
  const body = JSON.stringify(message);
  counter = (counter + 1) % 0x7fffffff;
  const n = `${crypto.randomBytes(6).toString('hex')}${counter.toString(16)}`;
  return JSON.stringify({ ga: VERSION, t: now, n, b: body, s: signature(key, now, n, body) });
}

/** Remembers recent signatures, so a datagram replayed inside the window is dropped. */
function createReplayGuard() {
  const seen = new Map();
  return {
    /** True the first time a signature is seen. */
    first(sig, t, now) {
      for (const [k, at] of seen) {
        if (Math.abs(now - at) <= WINDOW_MS && seen.size <= SEEN_LIMIT) break;
        seen.delete(k);
      }
      if (seen.has(sig)) return false;
      seen.set(sig, t);
      return true;
    },
    get size() { return seen.size; },
  };
}

/**
 * Open a datagram: the message, or null with why it was dropped.
 * `guard` (createReplayGuard) drops repeats.
 */
function open(key, text, guard, now = Date.now()) {
  let packet;
  try { packet = JSON.parse(text); } catch { return { message: null, reason: 'not JSON' }; }
  if (!packet || packet.ga !== VERSION || typeof packet.b !== 'string' || typeof packet.s !== 'string' || typeof packet.n !== 'string' || !Number.isFinite(packet.t)) {
    return { message: null, reason: 'unsigned' };
  }
  if (!validKey(key)) return { message: null, reason: 'no key' };
  const expected = Buffer.from(signature(key, packet.t, packet.n, packet.b), 'hex');
  const given = Buffer.from(packet.s.length === 64 ? packet.s : '', 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return { message: null, reason: 'bad signature' };
  if (Math.abs(now - packet.t) > WINDOW_MS) return { message: null, reason: 'stale' };
  if (guard && !guard.first(packet.s, packet.t, now)) return { message: null, reason: 'replayed' };
  try { return { message: JSON.parse(packet.b), reason: null }; } catch { return { message: null, reason: 'bad body' }; }
}

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1' || /^127\./.test(address);
}

module.exports = { VERSION, WINDOW_MS, newKey, validKey, pairingCode, seal, open, createReplayGuard, isLoopback };
