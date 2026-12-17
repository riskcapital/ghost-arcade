// Ableton bridge — the main-process end of the link to Ghost Arcade's Live
// control surface (ableton/GhostArcade). The script sends JSON datagrams to
// 127.0.0.1:11050 describing the set and every clip and scene launch; we
// forward them to the renderer and send its requests back to the script on
// 127.0.0.1:11051. Both ends stay on loopback.
//
// LAN mode (opt-in, for Live on a stage laptop and Ghost Arcade on the visuals
// computer): the listener binds every interface, and anything that does not
// come from this computer must be signed with the shared key
// (ableton-lan-auth.cjs); unsigned or badly signed datagrams from the network
// are dropped and counted. Replies go to the address the signed script last
// spoke from, signed. The key goes to the Live computer inside the exported
// script's config.json.

const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { writeFileAtomicSync } = require('./atomic-write.cjs');
const lanAuth = require('./ableton-lan-auth.cjs');

// GA_ABLETON_APP_PORT / GA_ABLETON_SCRIPT_PORT move both ends for a test
// copy (a fake Live peer), so it never talks to the Live set on this machine.
function portFromEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : fallback;
}
const APP_PORT = portFromEnv('GA_ABLETON_APP_PORT', 11050);
const SCRIPT_PORT = portFromEnv('GA_ABLETON_SCRIPT_PORT', 11051);
const HOST = '127.0.0.1';
const SCRIPT_FOLDER = 'GhostArcade';
const REMOTE_SCRIPTS = 'Remote Scripts';
const SETTINGS_FILE = 'ableton-bridge.json';

/** LAN mode: on, with its key (configureLan). */
let lan = { enabled: false, key: null };
/** The signed script on another computer that last spoke, and when. */
let lanPeer = null;
let lanRejected = 0;
let lastRejectReason = null;
const replayGuard = lanAuth.createReplayGuard();
/** A busy port is tried again this often while the bridge is wanted. */
const REBIND_MS = 2000;
let rebindTimer = null;

let socket = null;
let lastError = null;
let targetWindow = null;
/** The bind in progress, so a repeat start() waits for it and stop() can end it. */
let pendingStart = null;
// Launch events must reach the renderer quickly, so batching is limited to
// what arrives within one task.
let queue = [];
let flushScheduled = false;

function emit(channel, payload) {
  if (targetWindow && !targetWindow.isDestroyed()) targetWindow.webContents.send(channel, payload);
}

function flush() {
  flushScheduled = false;
  const batch = queue;
  queue = [];
  if (batch.length) emit('ableton-bridge-msg', batch);
}

function stop() {
  if (rebindTimer) {
    clearTimeout(rebindTimer);
    rebindTimer = null;
  }
  lanPeer = null;
  if (socket) {
    try { socket.close(); } catch { /* already closed */ }
    socket = null;
  }
  if (pendingStart) {
    pendingStart.settle({ ok: false, error: 'stopped' });
    pendingStart = null;
  }
  queue = [];
}

function start(win) {
  targetWindow = win;
  if (pendingStart) return pendingStart.promise;
  if (socket) return Promise.resolve({ ok: true, port: APP_PORT });
  lastError = null;
  let settle;
  const promise = new Promise((resolve) => {
    let settled = false;
    settle = (result) => {
      if (settled) return;
      settled = true;
      if (pendingStart?.promise === promise) pendingStart = null;
      resolve(result);
    };
  });
  pendingStart = { promise, settle };
  const sock = dgram.createSocket({ type: 'udp4' });
  socket = sock;
  sock.on('error', (err) => {
    const busy = err?.code === 'EADDRINUSE';
    lastError = busy
      ? `Port ${APP_PORT} is in use by another app (another copy of Ghost Arcade?). Trying again…`
      : String(err?.message || err);
    console.error('[Ableton] bridge socket error:', err);
    try { sock.close(); } catch { /* already closed */ }
    if (socket === sock) socket = null;
    emit('ableton-bridge-status', { listening: false, error: lastError });
    settle({ ok: false, error: lastError });
    // A busy port is usually a moment (Live or another copy letting go): try again while wanted.
    if (busy && !rebindTimer) {
      rebindTimer = setTimeout(() => {
        rebindTimer = null;
        if (!socket) void start(targetWindow);
      }, REBIND_MS);
    }
  });
  sock.on('message', (buf, rinfo) => {
    const message = accept(buf.toString('utf8'), rinfo);
    if (!message) return;
    queue.push(message);
    if (queue.length > 4096) queue.splice(0, queue.length - 4096);
    if (!flushScheduled) {
      flushScheduled = true;
      setImmediate(flush);
    }
  });
  sock.once('listening', () => {
    console.log('[Ableton] bridge listening on', `${HOST}:${APP_PORT}`);
    emit('ableton-bridge-status', { listening: true, error: null });
    settle({ ok: true, port: APP_PORT });
  });
  sock.bind({ port: APP_PORT, address: lan.enabled ? '0.0.0.0' : HOST, exclusive: true });
  return promise;
}

/**
 * A datagram as a message, or null when it is dropped. From this computer,
 * plain JSON is fine (the script in a local Live). From the network, only a
 * signed one, and only in LAN mode.
 */
function accept(text, rinfo) {
  const local = lanAuth.isLoopback(rinfo?.address ?? '');
  if (lan.enabled && lanAuth.validKey(lan.key)) {
    const opened = lanAuth.open(lan.key, text, replayGuard);
    if (opened.message && typeof opened.message === 'object') {
      if (!local) lanPeer = { address: rinfo.address, port: rinfo.port, at: Date.now() };
      return opened.message;
    }
    if (!local || opened.reason !== 'unsigned') {
      lanRejected += 1;
      lastRejectReason = `${opened.reason} from ${rinfo?.address}`;
      return null;
    }
  } else if (!local) {
    return null;
  }
  try {
    const message = JSON.parse(text);
    return message && typeof message === 'object' ? message : null;
  } catch {
    return null;
  }
}

/** Turn LAN mode on or off with its key; a running listener is rebound to match. */
let lanLoaded = false;
function configureLan(next) {
  lanLoaded = true;
  const enabled = !!next?.enabled && lanAuth.validKey(next?.key);
  const changed = enabled !== lan.enabled || next?.key !== lan.key;
  lan = { enabled, key: lanAuth.validKey(next?.key) ? next.key : null };
  if (!changed) return;
  lanPeer = null;
  if (socket || pendingStart) {
    const win = targetWindow;
    stop();
    void start(win);
  }
}

/** This computer's network addresses, for the exported script to send to. */
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  }
  return out;
}

/** A peer that has not spoken for this long is gone; requests go to the local script again. */
const PEER_TIMEOUT_MS = 10000;

function send(message) {
  if (!socket || !message || typeof message !== 'object') return { ok: false };
  const peer = lan.enabled && lanPeer && Date.now() - lanPeer.at < PEER_TIMEOUT_MS ? lanPeer : null;
  const text = peer ? lanAuth.seal(lan.key, message) : JSON.stringify(message);
  const data = Buffer.from(text, 'utf8');
  socket.send(data, peer ? peer.port : SCRIPT_PORT, peer ? peer.address : HOST, (err) => {
    if (err) console.warn('[Ableton] send failed:', err.message || err);
  });
  return { ok: true };
}

function status() {
  return {
    listening: socket !== null,
    port: APP_PORT,
    error: lastError,
    lan: {
      enabled: lan.enabled,
      pairingCode: lanAuth.pairingCode(lan.key),
      peer: lanPeer && Date.now() - lanPeer.at < PEER_TIMEOUT_MS ? lanPeer.address : null,
      rejected: lanRejected,
      lastReject: lastRejectReason,
    },
  };
}

/** LAN settings as saved (the key stays in the main process and the exported script). */
function lanSettings(app) {
  const saved = readSettings(app).lan || {};
  return { enabled: !!saved.enabled && lanAuth.validKey(saved.key), key: lanAuth.validKey(saved.key) ? saved.key : null };
}

/** Save and apply LAN mode. A key is made the first time it is turned on; `newKey` makes a fresh one (the old script stops working). */
function setLan(app, { enabled, newKey = false } = {}) {
  const current = lanSettings(app);
  const key = !current.key || newKey ? lanAuth.newKey() : current.key;
  const next = { enabled: !!enabled, key };
  writeSettings(app, { ...readSettings(app), lan: next });
  configureLan(next);
  return { ok: true, ...status().lan, addresses: lanAddresses() };
}

/**
 * LAN mode as Settings shows it, with this computer's addresses. Read from
 * the saved settings the first time, so it is right after a restart before
 * the bridge has started (the listener still binds only when started).
 */
function lanStatus(app) {
  if (!lanLoaded) configureLan(lanSettings(app));
  return { ...status().lan, addresses: lanAddresses() };
}

/** The script with a config.json for the Live computer: sends to `appHost`, signed with the key. */
function exportLanScript(app, appRoot, dest, appHost) {
  const source = bundledScriptFolder(app, appRoot);
  if (!source) return { ok: false, error: 'The Live script is missing from this install' };
  const settings = lanSettings(app);
  if (!settings.key) return { ok: false, error: 'Turn on the LAN bridge first' };
  // An IPv4 address or a host name: the script's socket is IPv4 only.
  if (typeof appHost !== 'string' || !/^[0-9a-zA-Z.-]{1,253}$/.test(appHost)) return { ok: false, error: 'Pick this computer’s address' };
  // A GhostArcade folder picked as the destination is the script's own folder: no GhostArcade inside it.
  const root = path.basename(path.resolve(dest)) === SCRIPT_FOLDER ? path.dirname(path.resolve(dest)) : dest;
  const target = installInto(source, root);
  const pairingCode = lanAuth.pairingCode(settings.key);
  const config = { app_host: appHost, app_port: APP_PORT, bind_host: '0.0.0.0', script_port: SCRIPT_PORT, key: settings.key, pairing_code: pairingCode };
  // The key is a secret: readable by its owner only.
  const file = path.join(target, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* not on this file system */ }
  return { ok: true, path: target, pairingCode };
}

// ── Where Live looks for the script ─────────────────────────────────────

function readSettings(app) {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), SETTINGS_FILE), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeSettings(app, settings) {
  try {
    writeFileAtomicSync(path.join(app.getPath('userData'), SETTINGS_FILE), JSON.stringify(settings, null, 2));
  } catch (err) {
    console.warn('[Ableton] could not save bridge settings:', err?.message || err);
  }
}

// Live keeps one preferences folder per version ("Live 10.1.43", "Live
// 12.1"); its Library.cfg records where the User Library lives.
function livePreferenceFolders(app) {
  const root = process.platform === 'darwin'
    ? path.join(app.getPath('home'), 'Library', 'Preferences', 'Ableton')
    : path.join(app.getPath('appData'), 'Ableton');
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^Live \d/.test(entry.name))
      .map((entry) => path.join(root, entry.name, process.platform === 'darwin' ? '' : 'Preferences'));
  } catch { /* Live has never run here */ }
  const modified = (folder) => {
    try { return fs.statSync(path.join(folder, 'Library.cfg')).mtimeMs; } catch { return 0; }
  };
  return entries.sort((a, b) => modified(b) - modified(a));
}

function decodeXml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * The versions of Live that have run on this computer, most recently used
 * first ("12.1.5", "10.1.43"), from their preference folders. The setup steps
 * use the newest to name the right menu: Live 12 says Settings where Live 10
 * and 11 say Preferences.
 */
function installedLiveVersions(app) {
  const versions = [];
  for (const folder of livePreferenceFolders(app)) {
    // The nearest "Live x.y" folder is Live's own (…\Live 10.1.43\Preferences
    // on Windows, …/Live 12.1 on macOS), not a user folder above it that
    // happens to be called "Live 2024".
    const match = folder.split(/[\\/]/).reverse().map((part) => /^Live (\d+(?:\.\d+)*)/.exec(part)).find(Boolean);
    if (match && !versions.includes(match[1])) versions.push(match[1]);
  }
  return versions;
}

/** Every User Library the installed versions of Live use, newest first. */
function configuredUserLibraries(app) {
  const libraries = [];
  for (const folder of livePreferenceFolders(app)) {
    try {
      const config = fs.readFileSync(path.join(folder, 'Library.cfg'), 'utf8');
      const block = config.match(/<UserLibrary>([\s\S]*?)<\/UserLibrary>/)?.[1] ?? '';
      const projectPath = block.match(/<ProjectPath Value="([^"]+)"/)?.[1];
      if (!projectPath) continue;
      const projectName = block.match(/<ProjectName Value="([^"]+)"/)?.[1] || 'User Library';
      const library = path.join(decodeXml(projectPath), decodeXml(projectName));
      if (!libraries.some((known) => known.toLowerCase() === library.toLowerCase())) libraries.push(library);
    } catch { /* unreadable; try the next version */ }
  }
  return libraries;
}

/** Live's default User Library when it has never recorded one. */
function defaultUserLibrary(app) {
  return path.join(process.platform === 'darwin' ? app.getPath('music') : app.getPath('documents'), 'Ableton', 'User Library');
}

/** A folder the user picked, corrected to the "Remote Scripts" folder Live
 *  reads: picking the script's own folder or the User Library both work. */
function normalizeChosenFolder(folder) {
  if (path.basename(folder) === SCRIPT_FOLDER) return path.dirname(folder);
  if (path.basename(folder) === REMOTE_SCRIPTS) return folder;
  const nested = path.join(folder, REMOTE_SCRIPTS);
  if (fs.existsSync(nested) || path.basename(folder) === 'User Library') return nested;
  return folder;
}

/** Every "Remote Scripts" folder to install into: a folder the user chose,
 *  else each User Library Live records (or Live's default). */
function remoteScriptsFolders(app) {
  const chosen = readSettings(app).remoteScripts;
  if (typeof chosen === 'string' && chosen && fs.existsSync(path.dirname(chosen))) return [chosen];
  const libraries = configuredUserLibraries(app);
  return (libraries.length ? libraries : [defaultUserLibrary(app)]).map((library) => path.join(library, REMOTE_SCRIPTS));
}

function remoteScriptsFolder(app) {
  return remoteScriptsFolders(app)[0];
}

function bundledScriptFolder(app, appRoot) {
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'ableton', SCRIPT_FOLDER) : null,
    path.join(appRoot, 'ableton', SCRIPT_FOLDER),
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, '__init__.py'))) || null;
}

function scriptFiles(folder) {
  return fs.readdirSync(folder).filter((name) => name.endsWith('.py'));
}

function scriptStatus(app, appRoot) {
  const target = path.join(remoteScriptsFolder(app), SCRIPT_FOLDER);
  try {
    const source = bundledScriptFolder(app, appRoot);
    const installed = fs.existsSync(path.join(target, '__init__.py'));
    let current = false;
    if (installed && source) {
      current = scriptFiles(source).every((name) => {
        const installedFile = path.join(target, name);
        return fs.existsSync(installedFile)
          && fs.readFileSync(installedFile).equals(fs.readFileSync(path.join(source, name)));
      });
    }
    return {
      installed,
      current,
      liveVersions: installedLiveVersions(app),
      path: target,
      libraryFound: fs.existsSync(path.dirname(path.dirname(target))),
      available: !!source,
    };
  } catch (err) {
    return { installed: false, current: false, path: target, libraryFound: false, available: false, error: String(err?.message || err) };
  }
}

function installInto(source, root) {
  const target = path.join(root, SCRIPT_FOLDER);
  fs.mkdirSync(target, { recursive: true });
  for (const name of scriptFiles(source)) {
    fs.copyFileSync(path.join(source, name), path.join(target, name));
  }
  // Stale bytecode from an older version would shadow the new files.
  fs.rmSync(path.join(target, '__pycache__'), { recursive: true, force: true });
  return target;
}

/** Copy the script into Live's "Remote Scripts" folder(s). A folder the
 *  user picks is remembered for status checks and later updates. */
function installScript(app, appRoot, folder = null) {
  const source = bundledScriptFolder(app, appRoot);
  if (!source) return { ok: false, error: 'The Live script is missing from this install' };
  let roots;
  if (folder) {
    const chosen = normalizeChosenFolder(folder);
    writeSettings(app, { ...readSettings(app), remoteScripts: chosen });
    roots = [chosen];
  } else {
    roots = remoteScriptsFolders(app);
  }
  const installed = [];
  try {
    for (const root of roots) installed.push(installInto(source, root));
    return { ok: true, path: installed[0], paths: installed };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), path: path.join(roots[installed.length] ?? roots[0], SCRIPT_FOLDER) };
  }
}

module.exports = {
  configureLan,
  lanAddresses,
  lanSettings,
  lanStatus,
  setLan,
  exportLanScript,
  APP_PORT,
  SCRIPT_PORT,
  start,
  stop,
  send,
  status,
  scriptStatus,
  installScript,
  remoteScriptsFolder,
};
