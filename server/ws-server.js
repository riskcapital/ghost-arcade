/**
 * GhostArcade WebSocket Server
 *
 * Standalone WebSocket server for mobile control.
 * Run with: node server/ws-server.js
 *
 * Only paired devices get in: every WebSocket upgrade and HTTP request must
 * carry the pairing token (see pairing.cjs). Run on its own, the server uses
 * GA_PAIRING_TOKEN or prints a fresh code to type into the phone.
 *
 * This will be integrated into Tauri/Rust backend later.
 */

import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

// Get current directory for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const {
  PAIRING_QUERY_PARAM,
  PAIRING_RESET_CLOSE_CODE,
  generatePairingToken,
  normalizePairingToken,
  pairingTokenMatches,
  presentedPairingToken,
} = require('./pairing.cjs');
const { HOST_MESSAGES, authorizedHost, permittedSource, scanMessageAllowed, scanMessageEnds, depthMessageAllowed, depthMessageEnds, diagnosticsMessageAllowed, calibrationChunkAllowed, describeClient, deckCommandAllowed, deckInkStep } = require('./remote-access.cjs');
const { writeFileAtomicSync } = require('../electron/atomic-write.cjs');

// Shader library directory - in packaged Electron, extraResources land in resources/
// while __dirname is inside app.asar/server/, so we need to go up two levels to resources/
const _isPackaged = __dirname.includes('app.asar');
const SHADERS_DIR = _isPackaged
  ? path.join(__dirname, '..', '..', 'user-shaders')   // resources/user-shaders/
  : path.join(__dirname, '..', 'user-shaders');          // dev: project-root/user-shaders/

const PORT = process.env.WS_PORT || 9001;
const HTTP_PORT = process.env.HTTP_PORT || 9002;
const BIND_HOST = process.env.GA_REMOTE_BIND_HOST || '0.0.0.0';

function isMainModule() {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return false;
  }
}

// Every WebSocket upgrade and every HTTP request has to present this. Inside
// the desktop app, main hands over the per-install token with
// setPairingToken() right after import. Run on its own, the server takes
// GA_PAIRING_TOKEN or makes one up and prints it. Until one arrives it is
// null, which matches nothing, so the moment between listening and hand-over
// refuses everyone rather than admitting everyone.
const runStandalone = isMainModule();
let pairingToken = normalizePairingToken(process.env.GA_PAIRING_TOKEN || '') || null;
const generatedStandaloneToken = !pairingToken && runStandalone;
if (generatedStandaloneToken) pairingToken = generatePairingToken();

// Per port, so two copies of the app on one machine do not overwrite each
// other's cookie (cookies ignore ports).
const PAIRING_COOKIE = `ga_pair_${HTTP_PORT}`;

const UNPAIRED_MESSAGE = "This device isn't paired. Scan the QR code in Ghost Arcade to pair it again.";

// Shown when a browser opens the app without a valid token: a stale bookmark,
// a home screen icon, or a phone that was unpaired. The form is for devices
// that cannot scan: it reloads the app with the code as ?pair=.
const UNPAIRED_PAGE = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Ghost Arcade</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
  </head>
  <body style="font-family: sans-serif; padding: 24px; text-align: center; background: #111; color: #eee;">
    <h1>Ghost Arcade</h1>
    <p>${UNPAIRED_MESSAGE}</p>
    <form method="get" action="/#/mobile" style="margin-top: 24px;">
      <p><label for="pair">Or type the pairing code from Connect Mobile in Ghost Arcade:</label></p>
      <input id="pair" name="${PAIRING_QUERY_PARAM}" autocomplete="off" autocapitalize="characters" spellcheck="false"
        style="font-size: 18px; padding: 10px; text-align: center; width: 16em; max-width: 90%;">
      <p><button type="submit" style="font-size: 16px; padding: 10px 24px;">Pair</button></p>
    </form>
  </body>
</html>`;

// Something probing the ports can be refused thousands of times a second. One
// line every few seconds is enough to see that it is happening.
let refusedSinceReport = 0;
let lastRefusalReportAt = 0;
function noteRefused(req, what) {
  refusedSinceReport++;
  const now = Date.now();
  if (now - lastRefusalReportAt < 5000) return;
  console.warn(`[!] Refused unpaired ${what} from ${req.socket.remoteAddress} (${refusedSinceReport} since last report)`);
  refusedSinceReport = 0;
  lastRefusalReportAt = now;
}

function requestPathname(req) {
  try {
    return new URL(req.url || '/', 'http://localhost').pathname;
  } catch {
    return '';
  }
}

// Get local IP addresses
function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }

  return ips;
}

// Create a mesh grid with uniform distribution
function createMeshGrid(rows, cols) {
  const points = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        x: c / (cols - 1),
        y: r / (rows - 1),
      });
    }
    points.push(row);
  }
  return { rows, cols, points };
}

const ALLOWED_LAYER_SHAPES = new Set([
  'rectangle',
  'circle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'line',
  'polyline',
  'custom',
]);

function createDefaultLayerShape(type = 'rectangle') {
  const baseParams = { feather: 0, rotation: 0 };
  switch (type) {
    case 'circle':
      return {
        type,
        enabled: true,
        params: { ...baseParams, radiusX: 1.0, radiusY: 1.0 },
        controlPoints: [
          { x: 0.2, y: 0.8 },
          { x: 0.8, y: 0.8 },
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.5, y: 0.5 },
        ],
      };
    case 'ellipse':
      return { type, enabled: true, params: { ...baseParams, radiusX: 1.0, radiusY: 0.7 } };
    case 'triangle':
      return {
        type,
        enabled: true,
        params: { ...baseParams, triangleType: 'equilateral' },
        controlPoints: [
          { x: 0.5, y: 0.88 },
          { x: 0.14, y: 0.14 },
          { x: 0.86, y: 0.14 },
        ],
      };
    case 'polygon':
      return { type, enabled: true, params: { ...baseParams, sides: 6 } };
    case 'star':
      return { type, enabled: true, params: { ...baseParams, sides: 5, innerRadius: 0.4 } };
    case 'line':
      return {
        type,
        enabled: true,
        params: {
          ...baseParams,
          lineWidth: 0.05,
          linePoints: [{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }],
          lineCap: 'round',
        },
      };
    case 'polyline':
      return {
        type,
        enabled: true,
        params: {
          ...baseParams,
          lineWidth: 0.03,
          linePoints: [
            { x: 0.1, y: 0.5 },
            { x: 0.3, y: 0.2 },
            { x: 0.5, y: 0.8 },
            { x: 0.7, y: 0.3 },
            { x: 0.9, y: 0.6 },
          ],
          lineCap: 'round',
        },
      };
    case 'custom':
      return { type: 'custom', enabled: true, params: { ...baseParams, customPoints: [], customClosed: false } };
    case 'rectangle':
    default:
      return { type: 'rectangle', enabled: true, params: baseParams };
  }
}

// Current project state (synchronized from desktop app)
let projectState = {
  id: 'default',
  name: 'Untitled Project',
  width: 1920,
  height: 1080,
  layers: [],
  selectedLayerId: null,
};

// What the desktop said it understands (its sync's `capabilities`), passed on
// with every sync so a linked iPad can tell a desktop that takes its newer
// messages from a released one that drops them.
let desktopCapabilities = null;
// Who the desktop is and what the linked iPad may do (its sync's `link`), checked and passed on.
let desktopLinkInfo = null;
// Whether the desktop has sent a project yet. Until then projectState is an empty stand-in: a
// linked iPad is told so (pending) and waits for the real one instead of taking it as an empty desktop.
let desktopSynced = false;
function syncMessage() {
  const out = desktopCapabilities ? { type: 'sync', project: projectState, capabilities: desktopCapabilities } : { type: 'sync', project: projectState };
  if (!desktopSynced) out.pending = true;
  // A linked iPad trusts a snapshot only while the desktop that sent it is still here.
  if (desktopLinkInfo) { out.link = desktopLinkInfo; out.desktopOnline = !!desktopClient && desktopClient.readyState === 1; }
  return out;
}
const linkText = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
/** The desktop's identity, project, outputs and permissions, bounded; null when it sends none (an older desktop). */
/**
 * A gesture-tagged edit from a linked iPad (`gestureId`): it goes to the desktop only and never
 * into the cached project, because the desktop may refuse it as a conflict. The desktop's next
 * sync is what other phones (and ones that connect later) see. Untagged edits from older phones
 * keep the old behaviour. Returns true when the message was handled here.
 */
function tagged(msg) {
  return typeof msg.gestureId === 'string' && msg.gestureId.length > 0 && msg.gestureId.length <= 64;
}

function cleanLinkInfo(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const desktopId = linkText(v.desktopId, 64), projectId = linkText(v.projectId, 128);
  if (!desktopId || !projectId) return null;
  const outputs = Array.isArray(v.outputs) ? v.outputs.slice(0, 16).flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const id = linkText(o.id, 128), width = Number(o.width), height = Number(o.height);
    if (!id || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 32768 || height > 32768) return [];
    return [{ id, name: linkText(o.name, 80) ?? id, width, height }];
  }) : [];
  const p = v.permissions && typeof v.permissions === 'object' ? v.permissions : {};
  return {
    version: 1,
    desktopId,
    name: linkText(v.name, 80) ?? 'Ghost Arcade',
    projectId,
    revision: Number.isSafeInteger(v.revision) && v.revision >= 0 ? v.revision : 0,
    outputs,
    permissions: { geometry: p.geometry === true, performance: p.performance === true, patterns: p.patterns === true },
    history: { canUndo: v.history?.canUndo === true, canRedo: v.history?.canRedo === true },
    project: { name: linkText(v.project?.name, 120) ?? '', dirty: v.project?.dirty === true, saved: v.project?.saved === true },
    app: { version: linkText(v.app?.version, 32) ?? '', protocol: Number.isSafeInteger(v.app?.protocol) && v.app.protocol >= 0 && v.app.protocol < 1000 ? v.app.protocol : 0 },
  };
}
function cleanCapabilities(v) {
  if (!Array.isArray(v)) return null;
  return v.filter((c) => typeof c === 'string' && /^[a-z0-9-]{1,40}$/.test(c)).slice(0, 64);
}

// Media library state (synchronized from desktop app)
let mediaLibraryState = [];

// VJ Clip Launcher state (synchronized from desktop app)
let vjClipsState = null;

// Compositions/presets state (synchronized from desktop app)
let compositionsState = [];

// Output-frozen state (true when desktop's outputFrozen store is set).
// Cached so newly-connected mobiles see the right play/pause icon on
// the freeze pill from the moment they mount. Updated by the
// `output_freeze_state` message the desktop broadcasts on every change.
let outputFrozenState = false;
// The show as the desktop last reported it (read-only: time, section, GO,
// takeover, install health), so a phone that connects is told at once.
// Only the desktop sends it (HOST_MESSAGES); it goes when the desktop does.
let showStateCache = null;
// The presentation being given, for a phone used as its remote. Desktop only.
let deckStateCache = null;

// User shader library (synchronized from desktop's shaderLibrary store).
// Mobile shader tab uses this to mirror desktop's add/remove of custom
// shaders so the picker stays in lockstep across both surfaces.
let shaderLibraryState = [];

// Connected clients
const clients = new Set();
let desktopClient = null;
// Never included in QR links, sync data or logs. Delivered by Electron IPC.
let desktopCredential = process.env.GA_DESKTOP_CREDENTIAL || null;
export function setDesktopCredential(value) {
  desktopCredential = typeof value === 'string' && value.length >= 32 ? value : null;
  if (desktopClient) { desktopClient.close(4401, 'host credential changed'); desktopClient = null; }
}
const privateRoutes = new Map();

// The WebSocket port's own HTTP server. Upgrades go to the WebSocket server
// below; the only plain request it answers is /pair/check. Browsers hide why a
// WebSocket handshake failed, so a phone whose socket was refused asks there
// whether its token was the reason, and can say so instead of blaming the
// Wi-Fi.
const wsHttpServer = http.createServer((req, res) => {
  const paired = pairingTokenMatches(pairingToken, presentedPairingToken(req));
  if (requestPathname(req) === '/pair/check') {
    // Readable from any origin. It only says whether the presented token is
    // right, which a WebSocket attempt from any page already reveals.
    res.writeHead(paired ? 204 : 401, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (!paired) noteRefused(req, 'request');
  res.writeHead(paired ? 426 : 401, { 'Content-Type': 'text/plain' });
  res.end(paired ? 'Upgrade Required' : 'Unauthorized');
});
wsHttpServer.on('error', (err) => {
  console.error(`[!] WebSocket server could not listen on port ${PORT}:`, err.message);
});

// Bound to 0.0.0.0 so mobile devices on the LAN can connect, which is why an
// upgrade without the pairing token is refused before a socket exists.
const wss = new WebSocketServer({
  server: wsHttpServer,
  maxPayload: 10 * 1024 * 1024, // 10 MB max message size (prevents OOM DoS)
  verifyClient: ({ req }) => {
    const paired = pairingTokenMatches(pairingToken, presentedPairingToken(req));
    if (!paired) noteRefused(req, 'WebSocket connection');
    return paired; // false answers 401 Unauthorized
  },
});
wss.on('error', err => console.error('[Remote] WebSocket listener error:', err.message));
wsHttpServer.listen(PORT, BIND_HOST);

// A phone that drops off the Wi-Fi without closing leaves a half-open socket
// that would stay in `clients` for good, queueing every sync sent to it. Ping
// every client; one not heard from for two rounds is dropped (a phone
// reconnects by itself and gets the current state again).
const HEARTBEAT_MS = 10_000;
const HEARTBEAT_TIMEOUT_MS = 25_000;
let lastHeartbeatAt = Date.now();
const heartbeat = setInterval(() => {
  const now = Date.now();
  // A stalled event loop has not read the pongs that came in meanwhile, so
  // after one nobody is judged until the next round.
  const onTime = now - lastHeartbeatAt < HEARTBEAT_MS * 1.5;
  lastHeartbeatAt = now;
  for (const client of clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (onTime && now - (client.lastHeardAt ?? now) > HEARTBEAT_TIMEOUT_MS) {
      console.warn(`[!] No answer from ${client.remoteAddress} for ${Math.round((now - client.lastHeardAt) / 1000)}s, dropping it`);
      client.terminate();
      continue;
    }
    try { client.ping(); } catch { /* closing */ }
  }
}, HEARTBEAT_MS);
heartbeat.unref?.();

// The most a client may have queued and unsent. Past this it is not keeping
// up (or not there at all): it is dropped rather than queueing without bound,
// and reconnects to the current state.
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

/** Send to one open client unless it is too far behind. */
function sendTo(client, data) {
  if (client.bufferedAmount > MAX_BUFFERED_BYTES) {
    console.warn(`[!] ${client.remoteAddress} has ${(client.bufferedAmount / 1048576).toFixed(0)}MB unsent, dropping it`);
    client.terminate();
    return;
  }
  client.send(data);
}

console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                      GhostArcade Server                            ║
╠═══════════════════════════════════════════════════════════════╣
║  WebSocket Server running on port ${PORT}                       ║
║                                                               ║
║  Connect your mobile device:                                  ║`);

const ips = getLocalIPs();
for (const ip of ips) {
  console.log(`║  ws://${ip}:${PORT}`.padEnd(64) + '║');
}

if (generatedStandaloneToken && pairingToken) {
  console.log('║                                                               ║');
  console.log(`║  Pairing code: ${pairingToken.replace(/(.{4})(?=.)/g, '$1-')}`.padEnd(64) + '║');
}

console.log(`║                                                               ║
║  Or scan the QR code displayed in the desktop app             ║
╚═══════════════════════════════════════════════════════════════╝
`);

/**
 * Replace the pairing token. Every connection open now was made with the old
 * one, the desktop's own included, so all of them are closed: that is what
 * makes a reset cut off a phone that is connected right now, not just the
 * next one to try. The desktop reconnects with the new token.
 */
export function setPairingToken(token) {
  const next = normalizePairingToken(token) || null;
  if (next === pairingToken) return;
  pairingToken = next;
  for (const client of Array.from(clients)) {
    try {
      client.close(PAIRING_RESET_CLOSE_CODE, 'unpaired');
    } catch {}
    // A client can stall the closing handshake for up to 30 seconds. Nothing
    // it sends meanwhile is handled (see the readyState check below), and
    // this makes sure the socket is actually gone.
    const reap = setTimeout(() => {
      try { client.terminate(); } catch {}
    }, 1000);
    reap.unref?.();
  }
}

// ── Thumbnails for the phone app ──────────────────────────────────────
// The desktop sends thumbnails as paths into its own app (./ISF/...). A
// phone browser loads its page from this machine, so they resolve here. The
// native phone app runs from its own bundle, which only has the shaders it
// shipped with, so anything added since showed a broken image. For an app
// connection, point them at this machine's HTTP server instead, at the
// address the phone dialled, with the pairing token an <img> cannot send as
// a header.
const THUMBNAIL_MESSAGES = new Set(['vj_clips_sync', 'library_sync', 'shader_library_sync']);

/** The app shell's origin: capacitor:// on iOS, http(s)://localhost (no port) on Android. */
function isPhoneAppOrigin(origin) {
  return /^(capacitor|ionic):\/\/localhost$/i.test(origin) || /^https?:\/\/localhost$/i.test(origin);
}

function assetBaseFor(req) {
  if (!isPhoneAppOrigin(String(req.headers.origin || ''))) return null;
  let host = '';
  try { host = new URL(`http://${req.headers.host || ''}`).hostname; } catch { return null; }
  return host ? `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${HTTP_PORT}` : null;
}

function rewriteThumbnails(value, base, token) {
  const fix = (src) => {
    if (typeof src !== 'string' || !(src.startsWith('./') || (src.startsWith('/') && !src.startsWith('//')))) return src;
    const pathPart = src.replace(/^\.?\//, '');
    return `${base}/${pathPart}${pathPart.includes('?') ? '&' : '?'}${PAIRING_QUERY_PARAM}=${encodeURIComponent(token)}`;
  };
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [key, v] of Object.entries(node)) out[key] = key === 'thumbnail' ? fix(v) : walk(v);
    return out;
  };
  return walk(value);
}

/** The message as this client should receive it, serialized. */
function payloadFor(client, msg, shared) {
  if (!client.assetBase || !pairingToken || !THUMBNAIL_MESSAGES.has(msg.type)) return shared;
  return JSON.stringify(rewriteThumbnails(msg, client.assetBase, pairingToken));
}

wss.on('connection', (ws, req) => {
  const clientIp = req.socket.remoteAddress;
  console.log(`[+] Client connected: ${clientIp}`);
  clients.add(ws);
  ws.assetBase = assetBaseFor(req);
  // Interactive Studio: one phone keeps one identity across reconnects.
  ws.studioAddress = String(clientIp || 'unknown').replace(/[^\w.:-]/g, '_').slice(0, 39);
  ws.studioPeers = new Set();
  ws.remoteAddress = clientIp;
  ws.lastHeardAt = Date.now();
  ws.on('pong', () => { ws.lastHeardAt = Date.now(); });

  // Send current state to new client
  ws.send(JSON.stringify(syncMessage()));

  // Send media library state to new client
  if (mediaLibraryState.length > 0) {
    const msg = { type: 'library_sync', library: mediaLibraryState };
    ws.send(payloadFor(ws, msg, JSON.stringify(msg)));
  }

  // Send VJ clips state to new client
  if (vjClipsState) {
    const msg = { type: 'vj_clips_sync', vjClips: vjClipsState };
    ws.send(payloadFor(ws, msg, JSON.stringify(msg)));
  }

  // Send compositions state to new client
  if (compositionsState.length > 0) {
    ws.send(JSON.stringify({
      type: 'compositions_sync',
      compositions: compositionsState,
    }));
  }

  // Send current output-frozen state so the mobile pause/play pill
  // shows the right icon from the first paint.
  ws.send(JSON.stringify({
    type: 'output_freeze_state',
    frozen: outputFrozenState,
  }));

  if (showStateCache) ws.send(JSON.stringify({ type: 'show_state', state: showStateCache }));
  if (deckStateCache) ws.send(JSON.stringify({ type: 'deck_state', state: deckStateCache }));

  // Send user shader library so mobile mirrors desktop's custom adds.
  if (shaderLibraryState.length > 0) {
    const msg = { type: 'shader_library_sync', shaders: shaderLibraryState };
    ws.send(payloadFor(ws, msg, JSON.stringify(msg)));
  }

  // Broadcast client count
  broadcastClientCount();

  // Rate limiting: max 200 messages per second per client
  let msgCount = 0;
  let msgResetTime = Date.now();

  ws.on('message', (data) => {
    // A socket being closed (a pairing reset, say) still delivers whatever
    // its peer sends until the closing handshake ends. It no longer speaks
    // for a paired device, so none of that is handled.
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.lastHeardAt = Date.now();
    try {
      // Rate limit check
      const now = Date.now();
      if (now - msgResetTime > 1000) { msgCount = 0; msgResetTime = now; }
      msgCount++;
      if (msgCount > 200) { return; } // silently drop excessive messages

      const msg = JSON.parse(data.toString());
      // Basic message validation
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        console.warn('[!] Invalid message structure, ignoring');
        return;
      }
      if (msg.type.length > 64) return; // reject absurdly long type strings
      handleMessage(ws, msg);
    } catch (err) {
      console.error('[!] Failed to parse message:', err);
    }
  });

  ws.on('close', () => {
    console.log(`[-] Client disconnected: ${clientIp}`);
    clients.delete(ws);
    for (const [key, owner] of privateRoutes) {
      if (owner !== ws) continue;
      privateRoutes.delete(key);
      // A phone that goes away mid-feed never sends its stop: tell the desktop,
      // so it lets go of the session at once instead of waiting for WebRTC to
      // notice the silence.
      if (ws !== desktopClient) phoneRouteGone(key);
    }
    if (ws.studioClient) sendStudioPeers();

    if (ws === desktopClient) {
      desktopClient = null;
      showStateCache = null;
      deckStateCache = null;
      console.log('[!] Desktop client disconnected');
      // A linked iPad shows the last snapshot as no longer live (recovering) until the desktop is back.
      if (desktopLinkInfo) broadcast(ws, syncMessage());
    }

    broadcastClientCount();
  });

  ws.on('error', (err) => {
    console.error('[!] WebSocket error:', err);
    clients.delete(ws);
  });
});

function handleMessage(sender, msg) {
  if (HOST_MESSAGES.has(msg.type) && sender !== desktopClient) return;
  switch (msg.type) {
    case 'register_desktop':
      // Possession of the QR pairing code never grants host authority.
      if (!authorizedHost(desktopCredential, msg.credential, sender.remoteAddress)) {
        sender.send(JSON.stringify({ type: 'error', code: 'host_authorization_required' }));
        break;
      }
      if (desktopClient && desktopClient !== sender) desktopClient.close(4409, 'host replaced');
      desktopClient = sender;
      // A desktop (re)starting may have another project: what is kept is a stand-in until it syncs.
      desktopSynced = false;
      sender.send(JSON.stringify({ type: 'desktop_registered' }));
      sendStudioPeers();
      console.log('[*] Desktop client registered');
      break;

    case 'sync':
      // Desktop sends full state update
      projectState = msg.project;
      desktopSynced = true;
      desktopCapabilities = cleanCapabilities(msg.capabilities);
      desktopLinkInfo = cleanLinkInfo(msg.link);
      // Broadcast to all other clients
      broadcast(sender, syncMessage());
      break;

    case 'control_point': {
      // Mobile sends corner control point update. Validate `msg.corner` against
      // a whitelist to prevent prototype pollution via `__proto__`/`constructor`
      // and ensure `msg.position` has numeric x/y. A malicious LAN client
      // sending `{corner: '__proto__'}` could otherwise poison Object.prototype.
      //
      // The canonical key names match the WarpCorners type in src/lib/types.ts
      // (topLeft/topRight/bottomLeft/bottomRight). An earlier revision of this
      // whitelist used the shorter 'tl'/'tr'/'bl'/'br' which never matched
      // what mobile actually sends (MobileApp.svelte passes `keyof WarpCorners`
      // directly into the message), so every mapping-warp gesture from the
      // tablet was rejected at this line and the desktop never saw the drag.
      const ALLOWED_CORNERS = new Set(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']);
      if (!ALLOWED_CORNERS.has(msg.corner)) break;
      if (!msg.position || typeof msg.position.x !== 'number' || typeof msg.position.y !== 'number') break;
      if (!Number.isFinite(msg.position.x) || !Number.isFinite(msg.position.y)) break;
      if (tagged(msg)) { sendDesktop({ type: 'control_point', layerId: msg.layerId, corner: msg.corner, position: { x: msg.position.x, y: msg.position.y }, gestureId: msg.gestureId }); break; }
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer && layer.corners) {
        layer.corners[msg.corner] = { x: msg.position.x, y: msg.position.y };
      }
      // Forward to all clients (including desktop)
      broadcastAll(msg);
      break;
    }

    case 'mesh_point': {
      // Mobile sends mesh warp point update. Validate that row/col are finite
      // non-negative integers within the existing grid bounds so a hostile
      // `row=99999, col=99999` can't allocate giant sparse arrays (OOM DoS).
      if (!Number.isInteger(msg.row) || !Number.isInteger(msg.col)) break;
      if (msg.row < 0 || msg.col < 0) break;
      if (!msg.position || typeof msg.position.x !== 'number' || typeof msg.position.y !== 'number') break;
      if (!Number.isFinite(msg.position.x) || !Number.isFinite(msg.position.y)) break;
      if (tagged(msg)) { sendDesktop({ type: 'mesh_point', layerId: msg.layerId, row: msg.row, col: msg.col, position: { x: msg.position.x, y: msg.position.y }, gestureId: msg.gestureId }); break; }
      const meshLayer = projectState.layers.find(l => l.id === msg.layerId);
      if (meshLayer && meshLayer.meshGrid && Array.isArray(meshLayer.meshGrid.points)) {
        const row = meshLayer.meshGrid.points[msg.row];
        if (Array.isArray(row) && msg.col < row.length) {
          row[msg.col] = { x: msg.position.x, y: msg.position.y };
        }
      }
      // Forward to all clients
      broadcastAll(msg);
      break;
    }

    // Curves and masks from a paired iPad editing the mapping. Checked like
    // mesh_point: bounded sizes and finite numbers only, then kept in the
    // cached project (for clients that connect later) and forwarded.
    case 'mesh_bezier': {
      if (typeof msg.layerId !== 'string') break;
      const bezier = msg.bezier === true;
      if (tagged(msg)) { sendDesktop({ type: 'mesh_bezier', layerId: msg.layerId, bezier, gestureId: msg.gestureId }); break; }
      const l = projectState.layers.find(x => x.id === msg.layerId);
      if (l && l.meshGrid) l.meshGrid.bezier = bezier;
      broadcast(sender, { type: 'mesh_bezier', layerId: msg.layerId, bezier });
      break;
    }

    case 'mesh_tangents': {
      if (typeof msg.layerId !== 'string' || !Number.isInteger(msg.row) || !Number.isInteger(msg.col)) break;
      if (msg.row < 0 || msg.col < 0 || msg.row >= 32 || msg.col >= 32) break;
      const tangents = cleanTangents(msg.tangents);
      if (tangents === undefined) break;
      if (tagged(msg)) { sendDesktop({ type: 'mesh_tangents', layerId: msg.layerId, row: msg.row, col: msg.col, tangents, gestureId: msg.gestureId }); break; }
      const l = projectState.layers.find(x => x.id === msg.layerId);
      const g = l && l.meshGrid;
      if (g && msg.row < g.rows && msg.col < g.cols) {
        if (!Array.isArray(g.tangents)) g.tangents = Array.from({ length: g.rows }, () => Array(g.cols).fill(null));
        if (Array.isArray(g.tangents[msg.row])) g.tangents[msg.row][msg.col] = tangents;
      }
      broadcast(sender, { type: 'mesh_tangents', layerId: msg.layerId, row: msg.row, col: msg.col, tangents });
      break;
    }

    case 'layer_mask': {
      if (typeof msg.layerId !== 'string') break;
      const mask = cleanMask(msg.mask);
      if (mask === undefined) break;
      if (tagged(msg)) { sendDesktop({ type: 'layer_mask', layerId: msg.layerId, mask, gestureId: msg.gestureId }); break; }
      const l = projectState.layers.find(x => x.id === msg.layerId);
      if (l) l.mask = mask;
      broadcast(sender, { type: 'layer_mask', layerId: msg.layerId, mask });
      break;
    }

    case 'parameter': {
      // Mobile sends parameter update. Whitelist param names and coerce value
      // types to prevent injection/pollution.
      if (typeof msg.param !== 'string') break;
      const ALLOWED_PARAMS = new Set(['opacity', 'blendMode', 'visible']);
      if (!ALLOWED_PARAMS.has(msg.param)) break;
      const targetLayer = projectState.layers.find(l => l.id === msg.layerId);
      if (targetLayer) {
        if (msg.param === 'opacity' && typeof msg.value === 'number' && Number.isFinite(msg.value)) {
          targetLayer.opacity = Math.max(0, Math.min(1, msg.value));
        } else if (msg.param === 'blendMode' && typeof msg.value === 'string' && msg.value.length < 32) {
          targetLayer.blendMode = msg.value;
        } else if (msg.param === 'visible' && typeof msg.value === 'boolean') {
          targetLayer.visible = msg.value;
        }
      }
      // Forward to all clients
      broadcastAll(msg);
      break;
    }

    case 'sync_request':
      // Client requests full state
      sender.send(JSON.stringify(syncMessage()));
      break;

    case 'select_layer':
      // Mobile selects a layer
      projectState.selectedLayerId = msg.layerId;
      broadcastAll(msg);
      break;

    case 'warp_mode':
      // Mobile changes warp mode (corners/mesh)
      if (tagged(msg)) { if (msg.mode === 'corners' || msg.mode === 'mesh') sendDesktop({ type: 'warp_mode', layerId: msg.layerId, mode: msg.mode, gestureId: msg.gestureId }); break; }
      const warpLayer = projectState.layers.find(l => l.id === msg.layerId);
      if (warpLayer) {
        warpLayer.warpMode = msg.mode;
        // Initialize mesh grid if switching to mesh and no grid exists
        if (msg.mode === 'mesh' && !warpLayer.meshGrid) {
          warpLayer.meshGrid = createMeshGrid(4, 4);
        }
      }
      broadcastAll(msg);
      break;

    case 'mesh_resize': {
      // Mobile requests mesh grid resize. Validate dims before allocating —
      // createMeshGrid multiplies rows*cols so a hostile {rows:99999,cols:99999}
      // message would OOM the server. Bounds match the slider range in
      // MobileApp's mesh UI (2..16 on each axis) with slack.
      if (!Number.isInteger(msg.rows) || !Number.isInteger(msg.cols)) break;
      if (msg.rows < 2 || msg.rows > 32 || msg.cols < 2 || msg.cols > 32) break;
      if (tagged(msg)) { sendDesktop({ type: 'mesh_resize', layerId: msg.layerId, rows: msg.rows, cols: msg.cols, gestureId: msg.gestureId }); break; }
      const resizeLayer = projectState.layers.find(l => l.id === msg.layerId);
      if (resizeLayer) {
        resizeLayer.meshGrid = createMeshGrid(msg.rows, msg.cols);
      }
      // Forward the message itself (not a full 'sync'). Desktop's
      // handleServerMessage has a 'mesh_resize' case that calls
      // project.setMeshGridSize; it has NO 'sync' case — a previous revision
      // of this handler broadcast {type:'sync', project} and desktop silently
      // dropped it, so mobile could resize the grid visually but desktop
      // would stay on the old dims. Mobile clients other than the sender
      // still get the fresh state via broadcastAll of the mesh_resize msg.
      broadcastAll(msg);
      break;
    }

    case 'set_layer_source':
      if (!permittedSource(msg, mediaLibraryState, shaderLibraryState)) break;
      // Mobile triggers a media source on a layer
      // Forward to desktop to handle the actual media loading
      console.log(`[*] Set layer source: ${msg.layerId} -> ${msg.sourceType}:${msg.sourceName}`);
      broadcastAll(msg);
      break;

    case 'add_mapping_layer_effect': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer && msg.effect && typeof msg.effect.id === 'string' && typeof msg.effect.type === 'string') {
        if (!Array.isArray(layer.effects)) layer.effects = [];
        if (!layer.effects.some(e => e.id === msg.effect.id)) {
          layer.effects.push(msg.effect);
        }
        console.log(`[*] Add mapping layer effect: ${msg.layerId} -> ${msg.effect.type}`);
        broadcast(sender, msg);
      }
      break;
    }

    case 'remove_mapping_layer_effect': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer && typeof msg.effectId === 'string') {
        layer.effects = (layer.effects || []).filter(e => e.id !== msg.effectId);
        console.log(`[*] Remove mapping layer effect: ${msg.layerId} -> ${msg.effectId}`);
        broadcast(sender, msg);
      }
      break;
    }

    case 'toggle_mapping_layer_effect': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      const effect = layer?.effects?.find(e => e.id === msg.effectId);
      if (effect) {
        effect.enabled = !effect.enabled;
        console.log(`[*] Toggle mapping layer effect: ${msg.layerId} -> ${msg.effectId}`);
        broadcast(sender, msg);
      }
      break;
    }

    case 'update_mapping_layer_effect_params': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      const effect = layer?.effects?.find(e => e.id === msg.effectId);
      if (effect && msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)) {
        effect.params = { ...(effect.params || {}), ...msg.params };
        broadcast(sender, msg);
      }
      break;
    }

    case 'set_mapping_layer_shape': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      const shapeType = msg.shapeType === null ? null : msg.shapeType;
      if (layer && (shapeType === null || ALLOWED_LAYER_SHAPES.has(shapeType))) {
        layer.cropRegion = null;
        layer.layerShape = shapeType ? createDefaultLayerShape(shapeType) : null;
        console.log(`[*] Set mapping layer shape: ${msg.layerId} -> ${shapeType || 'none'}`);
        broadcast(sender, msg);
      }
      break;
    }

    case 'toggle_mapping_layer_shape': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer?.layerShape) {
        layer.layerShape.enabled = !layer.layerShape.enabled;
        broadcast(sender, msg);
      }
      break;
    }

    case 'clear_mapping_layer_shape': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer) {
        layer.layerShape = null;
        broadcast(sender, msg);
      }
      break;
    }

    case 'update_mapping_layer_shape_params': {
      const layer = projectState.layers.find(l => l.id === msg.layerId);
      if (layer?.layerShape && msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)) {
        layer.layerShape.params = { ...(layer.layerShape.params || {}), ...msg.params };
        broadcast(sender, msg);
      }
      break;
    }

    case 'library_sync':
      // Desktop sends media library update
      mediaLibraryState = msg.library || [];
      console.log(`[*] Media library updated: ${mediaLibraryState.length} items`);
      // Broadcast to all other clients (mobile devices)
      broadcast(sender, {
        type: 'library_sync',
        library: mediaLibraryState,
      });
      break;

    case 'vj_clips_sync':
      // Desktop sends VJ clips update
      vjClipsState = msg.vjClips || null;
      const clipCount = vjClipsState?.blocks?.reduce((acc, b) =>
        acc + b.clipGrid.flat().filter(c => c !== null).length, 0) || 0;
      console.log(`[*] VJ clips updated: ${clipCount} clips in ${vjClipsState?.blocks?.length || 0} blocks`);
      // Broadcast to all other clients (mobile devices)
      broadcast(sender, {
        type: 'vj_clips_sync',
        vjClips: vjClipsState,
      });
      break;

    case 'compositions_sync':
      // Desktop sends compositions/presets update
      compositionsState = msg.compositions || [];
      console.log(`[*] Compositions updated: ${compositionsState.length} presets`);
      // Broadcast to all other clients (mobile devices)
      broadcast(sender, {
        type: 'compositions_sync',
        compositions: compositionsState,
      });
      break;

    // ───────────────────────────────────────────────────────────────
    //  Mobile-originated state writes
    // ───────────────────────────────────────────────────────────────
    //  All of these are user-input messages from a mobile client that
    //  the desktop should receive and apply. They use `broadcast(sender,
    //  msg)` (NOT broadcastAll) so the originating mobile client does
    //  NOT see its own message echoed back.
    //
    //  Why echo is bad: mobile applies the update OPTIMISTICALLY at
    //  pointerdown for tactile feedback. The echo would then arrive
    //  ~1 frame later carrying the same value, race the in-flight
    //  drag, and visibly fight the local optimistic state. With
    //  broadcast(sender) the desktop is the only consumer, and the
    //  authoritative state flows back via the throttled vj_clips_sync.
    //  Other mobile clients still get the message via broadcast(sender)
    //  since it goes to every OTHER client, just not the originator.
    //  (Fix v17.1)
    case 'trigger_vj_clip':
      console.log(`[*] Trigger VJ clip: layer ${msg.layerIndex}, column ${msg.columnIndex}`);
      broadcast(sender, msg);
      break;

    case 'trigger_vj_column':
      console.log(`[*] Trigger VJ column: ${msg.columnIndex}`);
      broadcast(sender, msg);
      break;

    case 'stop_vj_layer':
      console.log(`[*] Stop VJ layer: ${msg.layerIndex}`);
      broadcast(sender, msg);
      break;

    case 'stop_all_vj':
      console.log(`[*] Stop all VJ clips`);
      broadcast(sender, msg);
      break;

    case 'set_vj_block':
      console.log(`[*] Set VJ block: ${msg.blockId}`);
      broadcast(sender, msg);
      break;

    case 'set_vj_live':
      console.log(`[*] Set VJ live: ${msg.isLive}`);
      broadcast(sender, msg);
      break;

    case 'set_vj_layer_opacity':
      console.log(`[*] Set VJ layer ${msg.layerIndex} opacity: ${msg.opacity}`);
      broadcast(sender, msg);
      break;

    case 'set_vj_layer_blend_mode':
      console.log(`[*] Set VJ layer ${msg.layerIndex} blend: ${msg.blendMode}`);
      broadcast(sender, msg);
      break;

    case 'set_vj_master_opacity':
      // Broadcast master opacity changes from mobile → desktop. Without
      // this case the message was silently dropped at the server and
      // the master fader on iPad appeared to do nothing.
      broadcast(sender, msg);
      break;

    case 'load_composition':
      console.log(`[*] Load composition: ${msg.compositionId}`);
      broadcast(sender, msg);
      break;

    case 'add_vj_layer_effect':
      console.log(`[*] Add VJ layer ${msg.layerIndex} effect: ${msg.effect?.type}`);
      broadcast(sender, msg);
      break;

    case 'remove_vj_layer_effect':
      console.log(`[*] Remove VJ layer ${msg.layerIndex} effect: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'toggle_vj_layer_effect':
      console.log(`[*] Toggle VJ layer ${msg.layerIndex} effect: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'update_vj_layer_effect_params':
      console.log(`[*] Update VJ layer ${msg.layerIndex} effect params: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'update_vj_shader_value':
      console.log(`[*] Update VJ layer ${msg.layerIndex} shader param: ${msg.paramName}`);
      broadcast(sender, msg);
      break;

    // ═══ Composition effect messages ═══
    case 'add_vj_comp_effect':
      console.log(`[*] Add VJ composition effect: ${msg.effect?.type}`);
      broadcast(sender, msg);
      break;

    case 'remove_vj_comp_effect':
      console.log(`[*] Remove VJ composition effect: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'toggle_vj_comp_effect':
      console.log(`[*] Toggle VJ composition effect: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'update_vj_comp_effect_params':
      console.log(`[*] Update VJ composition effect params: ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    // ═══ Clip effect messages ═══
    case 'add_vj_clip_effect':
      console.log(`[*] Add VJ clip effect: layer ${msg.layerIndex} col ${msg.columnIndex} type ${msg.effect?.type}`);
      broadcast(sender, msg);
      break;

    case 'remove_vj_clip_effect':
      console.log(`[*] Remove VJ clip effect: layer ${msg.layerIndex} col ${msg.columnIndex} id ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'toggle_vj_clip_effect':
      console.log(`[*] Toggle VJ clip effect: layer ${msg.layerIndex} col ${msg.columnIndex} id ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    case 'update_vj_clip_effect_params':
      console.log(`[*] Update VJ clip effect params: layer ${msg.layerIndex} col ${msg.columnIndex} id ${msg.effectId}`);
      broadcast(sender, msg);
      break;

    // Light painting from mobile (iPad Apple Pencil) — these are
    // many-per-frame stroke samples; the desktop is the only consumer
    // and we don't want them echoed back to the originator.
    case 'lightpainting_hover':
    case 'lightpainting_stroke_start':
    case 'lightpainting_stroke_point':
    case 'lightpainting_stroke_end':
    case 'lightpainting_undo':
    case 'lightpainting_clear':
    case 'lightpainting_bounce':
    // Ghost Arcade Pro (iPad): a stroke sent whole again, strokes its Undo
    // took away, and a whole painting at once ("Send to desktop").
    case 'lightpainting_stroke_add':
    case 'lightpainting_stroke_remove':
    case 'lightpainting_strokes_add':
    // A Touch Stage control the layer advertises (the desktop checks key and range).
    case 'instrument_param':
      broadcast(sender, msg);
      break;
    // The iPad's paint-mask brush: one finished stroke (its points as base64, bounded), its removal, Clear and Invert.
    // Undo / redo on the desktop from a linked iPad (its own history, as Cmd+Z there).
    case 'desktop_history':
      if (msg.op === 'undo' || msg.op === 'redo') sendDesktop({ type: 'desktop_history', op: msg.op });
      break;
    case 'paint_mask_stroke':
      if (typeof msg.layerId !== 'string' || !msg.stroke || typeof msg.stroke.points !== 'string' || msg.stroke.points.length > 22000) break;
      broadcast(sender, msg);
      break;
    case 'paint_mask_stroke_remove':
    case 'paint_mask_set':
      if (typeof msg.layerId !== 'string') break;
      broadcast(sender, msg);
      break;
    // The desktop's answer to lightpainting_strokes_add (host only).
    case 'lightpainting_strokes_added':
      broadcast(sender, msg);
      break;

    // Output preview for an iPad editing the mapping: the iPad asks, the
    // desktop answers with small JPEG frames for as long as it keeps asking.
    case 'output_preview_request':
      sendDesktop({ type: 'output_preview_request', on: msg.on === true, width: msg.width });
      break;
    case 'output_preview_frame':
      broadcast(sender, msg);
      break;

    // Phone Vision: WebRTC media path. The WebSocket server only
    // relays setup/control messages; camera video travels as a native
    // RTCPeerConnection media track.
    case 'studio_scene':
      // The desktop keeps one session per phone, so every scene is stamped
      // with who sent it. A client cannot choose another phone's id.
      sendDesktop({ ...msg, from: studioPeerId(sender, msg) });
      break;
    case 'studio_scene_status':
      // Desktop's answer to one phone (a rejected scene): deliver it there.
      sendToStudioPeer(sender, msg);
      break;
    case 'studio_calibration_offer':
    case 'studio_calibration_status':
      relayPrivate(sender, msg, 'calibration', msg.requestId, msg.type === 'studio_calibration_offer');
      break;
    // A large calibration package in pieces (calibrationTransfer.ts), phone to desktop only.
    case 'studio_calibration_chunk':
      if (sender === desktopClient || !calibrationChunkAllowed(msg)) break;
      relayPrivate(sender, msg, 'calibration', msg.requestId, true);
      break;
    // A saved scan travelling from one phone to the desktop, in chunks. Only
    // the phone that made the offer can add to it, and only the desktop can
    // answer (studio_scan_status is a host message).
    case 'studio_scan_offer':
    case 'studio_scan_chunk':
    case 'studio_scan_abort':
    case 'studio_scan_status':
      if (!scanMessageAllowed(msg)) break;
      relayPrivate(sender, msg, 'scan', msg.requestId, msg.type === 'studio_scan_offer');
      break;
    // A room scan for Depth mode: one phone offers it, only that phone hears
    // the desktop's answer. The offer is stamped with who sent it, so the
    // desktop keeps one offer per phone.
    case 'studio_depth_capture_offer':
      if (!depthMessageAllowed(msg, JSON.stringify(msg.capture ?? null).length)) break;
      relayPrivate(sender, { ...msg, from: studioPeerId(sender, msg) }, 'depth', msg.requestId, true);
      break;
    case 'studio_depth_capture_status':
      if (!depthMessageAllowed(msg, 0)) break;
      relayPrivate(sender, msg, 'depth', msg.requestId, false);
      break;
    // Auto-map: one phone asks the desktop to show stripe frames on a Screen
    // while it photographs them; only that phone gets the answers.
    // One auto-map run's diagnostics, phone to desktop only, in chunks.
    case 'studio_automap_diagnostics':
      if (sender === desktopClient || !diagnosticsMessageAllowed(msg)) break;
      sendDesktop({ ...msg, from: studioPeerId(sender, msg) });
      break;
    case 'studio_automap_request':
    case 'studio_automap_reply':
      relayPrivate(sender, msg, 'automap', msg.requestId, msg.type === 'studio_automap_request');
      break;
    // Flux played on a paired phone, applied to the desktop's outputs.
    case 'studio_flux':
      sendDesktop(msg);
      break;
    // Desktop Link mapping gestures (begin, commit), so the desktop makes one history step per gesture.
    case 'mapping_edit_begin':
    case 'mapping_edit_commit':
      if (typeof msg.gestureId === 'string' && msg.gestureId.length <= 64 && typeof msg.layerId === 'string' && msg.layerId.length <= 128) sendDesktop(msg);
      break;
    // The desktop's answer to a gesture: accepted (with the new revision) or in conflict.
    case 'mapping_edit_ack':
    case 'mapping_edit_conflict':
    // Desktop Link ink answers and the Test panel's round trip (host only, see remote-access.cjs).
    case 'ink_committed':
    case 'ink_layer_created':
    case 'link_pong':
    case 'desktop_saved':
    case 'desktop_catalog':
    case 'lines_added':
    case 'layer_content_done':
      broadcast(sender, msg);
      break;
    // Desktop Link ink (protocol 2): to the desktop only, bounded. A stream's samples arrive once per iPad frame.
    case 'ink_begin':
    case 'ink_samples':
    case 'ink_end':
    case 'ink_cancel':
      if (typeof msg.streamId !== 'string' || msg.streamId.length > 100) break;
      if (msg.points !== undefined && (!Array.isArray(msg.points) || msg.points.length > 4096)) break;
      sendDesktop(msg);
      break;
    case 'ink_layer_new':
    case 'link_ping':
    case 'desktop_save':
    case 'layer_content_set':
    case 'desktop_catalog_request':
    case 'lines_style':
    case 'lightpainting_stroke_style':
      sendDesktop(msg);
      break;
    case 'lines_add':
    case 'lines_trace':
      if (msg.points !== undefined && (!Array.isArray(msg.points) || msg.points.length > 4096)) break;
      sendDesktop(msg);
      break;
    // Ghost Arcade Pro's Touch Stage: the Pencil, up to eight fingers and the
    // iPad's tilt, about 60 times a second. Desktop only, never logged.
    case 'studio_live_input':
      if (!Array.isArray(msg.touches) || msg.touches.length <= 8) sendDesktop(msg);
      break;
    case 'studio_capabilities_request': {
      // Stamped like a scene, so the desktop can name and ask this phone.
      const from = studioPeerId(sender, msg);
      const client = describeClient(msg.client);
      const seen = JSON.stringify({ from, client });
      if (client && sender.studioClientSeen !== seen) {
        sender.studioClient = { id: from, ...client };
        sender.studioClientSeen = seen;
        sendStudioPeers();
      }
      sendDesktop({ ...msg, from });
      break;
    }
    // The phone's editor: a zone's Test acting on the 3D world, and its Orbit view.
    case 'studio_world_action':
    case 'studio_world_view':
      sendDesktop({ ...msg, from: studioPeerId(sender, msg) });
      break;
    // Interactive Studio's Depth setup asks one phone for a room scan. The
    // route belongs to that phone from here on: only it can report progress
    // and send the scan.
    case 'studio_depth_scan_request': {
      if (!depthMessageAllowed(msg, 0)) break;
      let target = null;
      for (const client of clients) if (client !== sender && client.readyState === WebSocket.OPEN && client.studioPeers?.has(msg.to)) { target = client; break; }
      if (!target) {
        sendDesktop({ type: 'studio_depth_scan_progress', requestId: msg.requestId, stage: 'error', message: 'That phone is no longer connected.' });
        break;
      }
      const mine = [...privateRoutes].filter(([, peer]) => peer === target);
      if (mine.length >= 8) privateRoutes.delete(mine[0][0]);
      privateRoutes.set(`depth:${msg.requestId}`, target);
      sendTo(target, JSON.stringify(msg));
      break;
    }
    case 'studio_depth_scan_progress':
      if (!depthMessageAllowed(msg, 0)) break;
      relayPrivate(sender, msg, 'depth', msg.requestId, false);
      break;
    case 'studio_capabilities':
      broadcast(sender, msg);
      break;
    case 'phone_camera_offer':
    case 'phone_camera_answer':
    case 'phone_camera_ice':
    case 'phone_camera_stop':
    case 'phone_vision_native_start':
    case 'phone_vision_command':
    case 'phone_vision_status':
    case 'phone_vision_native_frame':
      // A session belongs to the first phone that uses its id, whichever
      // message comes first (ICE can precede the offer, and a phone that
      // reconnects carries on with frames). Another phone cannot reuse it or
      // receive its SDP/depth frames.
      relayPrivate(sender, msg, 'camera', msg.sessionId, msg.type !== 'phone_camera_stop');
      break;

    // ═══ Crossfader messages (dual-deck mode) ═══
    case 'set_vj_crossfader_enabled':
    case 'set_vj_crossfader_value':
    case 'set_vj_crossfader_transition':
    case 'set_vj_crossfader_curve':
    case 'set_vj_crossfader_blend_mode':
    case 'vj_cut_to_a':
    case 'vj_cut_to_b':
      broadcast(sender, msg);
      break;

    // ═══ Quantization ═══
    case 'set_vj_quantization':
    case 'clear_vj_pending_triggers':
      broadcast(sender, msg);
      break;

    // ═══ Macros ═══
    case 'set_vj_macro_value':
      broadcast(sender, msg);
      break;

    // ═══ Snapshots ═══
    case 'recall_vj_snapshot':
    case 'save_vj_snapshot':
      broadcast(sender, msg);
      break;

    // ═══ Tempo / tap tempo ═══
    case 'vj_tap_tempo':
    case 'vj_clear_manual_bpm':
      broadcast(sender, msg);
      break;

    // ═══ Per-bank layer controls (Bank A or B) ═══
    // Reuse the existing handlers when the message includes a `bank`
    // field — desktop reads it and routes to the right deck.
    case 'toggle_vj_layer_solo':
    case 'toggle_vj_layer_mute':
      broadcast(sender, msg);
      break;

    // ═══ Beat pulse (desktop → mobile only) ═══
    // Tiny dedicated message emitted by the desktop on every detected
    // beat (rising edge of audio analyzer's isBeat). Bypasses the
    // syncVJClips throttle so the mobile TAP button can pulse in
    // tempo. Sender is always the desktop, so broadcast-to-others
    // sends only to mobile clients.
    case 'beat_pulse':
      broadcast(sender, msg);
      break;

    // ═══ Output freeze (mobile pause/play in mapping mode) ═══
    // Bidirectional: mobile sends `set_output_freeze` to ask the
    // desktop to freeze/resume; desktop replies + broadcasts
    // `output_freeze_state` so every connected client (including
    // future mobiles that connect after the toggle) shows the right
    // play/pause icon. We cache the latest value on the server so a
    // freshly-connected mobile can be told the current state on
    // connect (see initial-sync block above).
    case 'set_output_freeze':
      console.log(`[*] Mobile → set_output_freeze: ${msg.frozen}`);
      broadcast(sender, msg);
      break;
    case 'output_freeze_state':
      outputFrozenState = !!msg.frozen;
      console.log(`[*] Desktop → output_freeze_state: ${outputFrozenState}`);
      broadcast(sender, msg);
      break;

    // ═══ Show state (desktop → phones, read-only) ═══
    // Up to 10 a second while the show plays; nothing while it is paused.
    case 'show_state':
      if (!msg.state || typeof msg.state !== 'object') break;
      showStateCache = msg.state;
      broadcast(sender, { type: 'show_state', state: showStateCache });
      break;

    // ═══ Stage Presenter: a phone as the presentation's remote ═══
    // The desktop sends where the talk is (slide, notes, clock); a phone
    // sends next, back and the like. Nothing else passes.
    case 'deck_state':
      if (!msg.state || typeof msg.state !== 'object' || Array.isArray(msg.state)) break;
      deckStateCache = msg.state;
      broadcast(sender, { type: 'deck_state', state: deckStateCache });
      break;
    case 'deck_command':
      if (sender === desktopClient || !deckCommandAllowed(msg)) break;
      sendDesktop({ type: 'deck_command', command: msg.command });
      break;
    case 'deck_ink': {
      if (sender === desktopClient) break;
      const step = deckInkStep(msg);
      if (step) sendDesktop(step);
      break;
    }

    // ═══ Shader library sync (desktop MediaTray → mobile) ═══
    // Sent by the desktop whenever its MediaTray shader list changes so
    // the mobile picker mirrors exactly what the user sees on desktop —
    // built-in catalog + user-added + AI-generated + cloud-synced.
    // Cached so newly-connected mobiles get the current list immediately.
    case 'shader_library_sync':
      shaderLibraryState = Array.isArray(msg.shaders) ? msg.shaders : [];
      console.log(`[*] Shader library updated: ${shaderLibraryState.length} shaders`);
      broadcast(sender, {
        type: 'shader_library_sync',
        shaders: shaderLibraryState,
      });
      break;

    default:
      console.log('[?] Unknown message type:', msg.type);
  }
}

/** Phones that said which app they are (capabilities request), for the desktop's list. */
function sendStudioPeers() {
  const peers = [];
  for (const client of clients) if (client !== desktopClient && client.readyState === WebSocket.OPEN && client.studioClient && peers.length < 8) peers.push(client.studioClient);
  sendDesktop({ type: 'studio_peers', peers });
}

/**
 * A phone that goes away mid-task never sends its end: tell the desktop, so
 * it lets go at once instead of waiting for a timeout. Each route kind gets
 * the message the desktop already understands as "this one is over".
 */
function phoneRouteGone(key) {
  const at = key.indexOf(':'), kind = key.slice(0, at), id = key.slice(at + 1);
  const reason = 'phone-disconnected';
  if (kind === 'camera') sendDesktop({ type: 'phone_camera_stop', sessionId: id, reason });
  // Auto map: a phone-driven run stops showing stripes; a waiting camera is no longer there.
  else if (kind === 'automap') sendDesktop({ type: 'studio_automap_request', requestId: id, seq: 0, op: 'camera_gone', reason });
  else if (kind === 'depth') sendDesktop({ type: 'studio_depth_scan_progress', requestId: id, stage: 'error', message: 'The phone disconnected.', reason });
  else if (kind === 'scan') sendDesktop({ type: 'studio_scan_abort', requestId: id, reason });
}

function sendDesktop(msg) {
  if (desktopClient?.readyState === WebSocket.OPEN) sendTo(desktopClient, JSON.stringify(msg));
}
function relayPrivate(sender, msg, kind, id, mayStart) {
  if (typeof id !== 'string' || !/^[\w.:-]{1,128}$/.test(id)) return;
  const key = `${kind}:${id}`;
  let owner = privateRoutes.get(key);
  if (sender === desktopClient) {
    if (owner?.readyState === WebSocket.OPEN) sendTo(owner, JSON.stringify(msg));
  } else {
    // A route whose phone has gone can be claimed again (a scan resumed after
    // the phone reconnected).
    if (owner && owner !== sender && owner.readyState !== WebSocket.OPEN && mayStart) owner = undefined;
    if (!owner && mayStart) {
      // A phone that restarts sessions without stopping them keeps its newest 8.
      const mine = [...privateRoutes].filter(([, peer]) => peer === sender);
      if (mine.length >= 8) privateRoutes.delete(mine[0][0]);
      privateRoutes.set(key, sender); owner = sender;
    }
    if (owner !== sender) return;
    sendDesktop(msg);
  }
  if (msg.type === 'phone_camera_stop' || msg.type === 'studio_calibration_status' || (msg.type === 'studio_automap_reply' && msg.done === true) || (kind === 'scan' && scanMessageEnds(msg)) || (kind === 'depth' && depthMessageEnds(msg))) privateRoutes.delete(key);
}

/**
 * Who a `studio_scene` came from. The address survives a Wi-Fi reconnect and
 * tells two phones apart; a client may add an id of its own (`clientId`) so
 * several tabs or devices behind one address stay separate too.
 */
function studioPeerId(ws, msg) {
  const own = typeof msg.clientId === 'string' && /^[\w-]{1,40}$/.test(msg.clientId) ? `:${msg.clientId}` : '';
  const id = `${ws.studioAddress || 'unknown'}${own}`;
  if (ws.studioPeers && ws.studioPeers.size < 8) ws.studioPeers.add(id);
  return id;
}

function sendToStudioPeer(sender, msg) {
  if (typeof msg.to !== 'string') return;
  const data = JSON.stringify(msg);
  for (const client of clients) {
    if (client !== sender && client.readyState === WebSocket.OPEN && client.studioPeers?.has(msg.to)) {
      sendTo(client, data);
    }
  }
}

// ═══ Checks for iPad mapping edits (same rules as src/lib/sync/remoteMapEdits.ts) ═══
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function cleanPoint(v, lo = -2, hi = 3) {
  return v && typeof v === 'object' && isNum(v.x) && isNum(v.y) ? { x: clampNum(v.x, lo, hi), y: clampNum(v.y, lo, hi) } : null;
}
function cleanTangents(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object') return undefined;
  const out = {};
  for (const side of ['right', 'down', 'left', 'up']) {
    const p = cleanPoint(v[side], -2, 2);
    if (p) out[side] = p;
  }
  return Object.keys(out).length ? out : null;
}
function cleanMask(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || !Array.isArray(v.shapes)) return undefined;
  const shapes = [];
  for (const s of v.shapes.slice(0, 16)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.points)) continue;
    const points = [];
    for (const q of s.points.slice(0, 256)) {
      const a = cleanPoint(q);
      if (!a) continue;
      const cpIn = cleanPoint(q.cpIn), cpOut = cleanPoint(q.cpOut);
      points.push({ ...a, ...(cpIn ? { cpIn } : {}), ...(cpOut ? { cpOut } : {}) });
    }
    if (points.length) shapes.push({ points, closed: s.closed !== false });
  }
  return { enabled: v.enabled !== false, inverted: v.inverted === true, feather: isNum(v.feather) ? clampNum(v.feather, 0, 1) : 0, shapes };
}

// Broadcast to all clients except sender
function broadcast(sender, msg) {
  const data = JSON.stringify(msg);
  for (const client of clients) {
    if (client !== sender && client.readyState === WebSocket.OPEN) {
      sendTo(client, payloadFor(client, msg, data));
    }
  }
}

// Broadcast to ALL clients including sender
function broadcastAll(msg) {
  const data = JSON.stringify(msg);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      sendTo(client, payloadFor(client, msg, data));
    }
  }
}

function broadcastClientCount() {
  const count = clients.size;
  broadcastAll({
    type: 'client_count',
    count,
  });
}

// Ensure shader directory exists
function ensureShadersDir() {
  if (!fs.existsSync(SHADERS_DIR)) {
    fs.mkdirSync(SHADERS_DIR, { recursive: true });
    console.log(`[*] Created shader library directory: ${SHADERS_DIR}`);
  }
}

// Get file extension for shader type
const VALID_SHADER_TYPES = { 'shader-isf': '.fs', 'threejs': '.three.html', 'p5js': '.p5.html' };

function getShaderExtension(type) {
  return VALID_SHADER_TYPES[type] || '.shader';
}

// Get shader filename from shader object
function getShaderFilename(shader) {
  const safeName = String(shader.name || 'untitled').replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 50);
  const safeId = String(shader.id || '').replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 64);
  if (!safeId) throw new Error('Invalid shader ID');
  return `${safeName}-${safeId}${getShaderExtension(shader.type)}`;
}

// Load all shaders from disk
function loadShadersFromDisk() {
  ensureShadersDir();
  const shaders = [];

  try {
    // Read index file if it exists
    const indexPath = path.join(SHADERS_DIR, 'index.json');
    if (fs.existsSync(indexPath)) {
      const indexData = fs.readFileSync(indexPath, 'utf-8');
      const index = JSON.parse(indexData);
      return index.shaders || [];
    }
  } catch (e) {
    console.error('[!] Failed to load shader index:', e);
  }

  return shaders;
}

/**
 * The shader index, to change and write back. A missing one starts empty.
 * One that is there but does not parse is moved aside, never overwritten,
 * so its entries can still be recovered. One that cannot be read at all
 * (held by another program, say) fails the save.
 */
function readShaderIndexForUpdate(indexPath) {
  let text;
  try {
    text = fs.readFileSync(indexPath, 'utf-8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { shaders: [] };
    throw err;
  }
  try {
    const index = JSON.parse(text);
    if (index && Array.isArray(index.shaders)) return index;
  } catch { /* moved aside below */ }
  const aside = `${indexPath}.unreadable-${Date.now()}`;
  fs.renameSync(indexPath, aside);
  console.warn(`[!] Shader index could not be parsed; kept it as ${aside} and started a new one`);
  return { shaders: [] };
}

// Save shader to disk
function saveShaderToDisk(shader) {
  ensureShadersDir();

  try {
    const filename = getShaderFilename(shader);
    // Read the index before writing anything: a save must never replace an
    // index it could not read.
    const indexPath = path.join(SHADERS_DIR, 'index.json');
    const index = readShaderIndexForUpdate(indexPath);

    // Save the shader code file
    const filepath = path.join(SHADERS_DIR, filename);
    writeFileAtomicSync(filepath, shader.code);

    // Remove code from index entry (it's in the file)
    const indexEntry = { ...shader, filename };
    delete indexEntry.code;

    // Update or add shader in index
    const existingIndex = index.shaders.findIndex(s => s.id === shader.id);
    if (existingIndex >= 0) {
      index.shaders[existingIndex] = indexEntry;
    } else {
      index.shaders.push(indexEntry);
    }

    writeFileAtomicSync(indexPath, JSON.stringify(index, null, 2));
    console.log(`[+] Saved shader: ${filename}`);

    return true;
  } catch (e) {
    console.error('[!] Failed to save shader:', e);
    return false;
  }
}

// Delete shader from disk
function deleteShaderFromDisk(shaderId) {
  ensureShadersDir();

  try {
    const indexPath = path.join(SHADERS_DIR, 'index.json');
    if (!fs.existsSync(indexPath)) return false;

    const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    const shaderEntry = index.shaders.find(s => s.id === shaderId);

    if (shaderEntry) {
      // Delete the code file
      const filepath = path.join(SHADERS_DIR, shaderEntry.filename);
      if (fs.existsSync(filepath)) {
        fs.unlinkSync(filepath);
      }

      // Remove from index
      index.shaders = index.shaders.filter(s => s.id !== shaderId);
      writeFileAtomicSync(indexPath, JSON.stringify(index, null, 2));

      console.log(`[-] Deleted shader: ${shaderEntry.filename}`);
      return true;
    }
  } catch (e) {
    console.error('[!] Failed to delete shader:', e);
  }

  return false;
}

// Get shader with code loaded
function getShaderWithCode(shaderEntry) {
  try {
    const filepath = path.join(SHADERS_DIR, shaderEntry.filename);
    if (fs.existsSync(filepath)) {
      const code = fs.readFileSync(filepath, 'utf-8');
      return { ...shaderEntry, code };
    }
  } catch (e) {
    console.error(`[!] Failed to load shader code for ${shaderEntry.id}:`, e);
  }
  return shaderEntry;
}

// Parse request body with size limit (default 5MB)
const MAX_BODY_SIZE = 5 * 1024 * 1024;
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// A browser opening a page gets something it can act on; anything else gets
// a status it can check.
function sendUnpaired(req, res) {
  const wantsPage = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
  if (wantsPage) {
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(UNPAIRED_PAGE);
  } else {
    res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'unpaired' }));
  }
}

// Simple HTTP server to serve mobile PWA and shader API
const httpServer = http.createServer(async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  // Add CORS headers — allow local origins only (desktop app + mobile on LAN)
  const origin = req.headers.origin || '';
  const isLocalOrigin = !origin || /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(origin);
  res.setHeader('Access-Control-Allow-Origin', isLocalOrigin ? (origin || '*') : 'null');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-GA-Desktop');

  // Handle preflight requests. Browsers never send credentials on these, and
  // answering one reads and changes nothing, so it comes before the token check.
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (!pairingTokenMatches(pairingToken, presentedPairingToken(req, { cookieName: ['GET', 'HEAD'].includes(req.method) ? PAIRING_COOKIE : undefined }))) {
    noteRefused(req, 'HTTP request');
    sendUnpaired(req, res);
    return;
  }

  const url = new URL(req.url, `http://localhost:${HTTP_PORT}`);

  // A phone that came through the QR code has the token in its URL, but the
  // page's own scripts, styles and images do not, so hand it a cookie for
  // those. SameSite=Strict keeps pages from other sites from riding on it.
  if (url.searchParams.has(PAIRING_QUERY_PARAM)) {
    res.setHeader('Set-Cookie', `${PAIRING_COOKIE}=${pairingToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
  }

  if (!['GET', 'HEAD'].includes(req.method)
      && !authorizedHost(desktopCredential, req.headers['x-ga-desktop'], req.socket.remoteAddress)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'desktop_authorization_required' }));
    return;
  }

  // Shader API endpoints
  if (url.pathname === '/api/shaders') {
    if (req.method === 'GET') {
      // List all shaders with their code
      try {
        const index = loadShadersFromDisk();
        const shadersWithCode = index.map(s => getShaderWithCode(s));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(shadersWithCode));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }

    if (req.method === 'POST') {
      // Save a new shader
      try {
        const shader = await parseBody(req);
        const success = saveShaderToDisk(shader);
        if (success) {
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, id: shader.id }));
        } else {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Failed to save shader' }));
        }
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }
  }

  // Delete shader by ID
  if (url.pathname.startsWith('/api/shaders/') && req.method === 'DELETE') {
    const shaderId = url.pathname.split('/').pop();
    // Validate shader ID format (alphanumeric, hyphens, underscores only)
    if (!shaderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(shaderId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid shader ID' }));
      return;
    }
    const success = deleteShaderFromDisk(shaderId);
    res.writeHead(success ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success }));
    return;
  }

  if (url.pathname === '/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      wsPort: PORT,
      httpPort: HTTP_PORT,
      ips: getLocalIPs(),
    }));
    return;
  }

  // ── Serve the built Svelte app for mobile devices ──
  // Resolve the dist directory (built by Vite)
  // In asar: __dirname = app.asar/server → dist is at app.asar/dist
  // In dev: __dirname = project-root/server → dist is at project-root/dist
  const distDir = path.join(__dirname, '..', 'dist');

  // CORS already set at top of handler

  // Map URL path to file in dist/
  let filePath;
  let reqPath;
  try { reqPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname); }
  catch { res.writeHead(400); res.end('Invalid path'); return; }

  // For hash-based routing (#/mobile), always serve index.html
  filePath = path.resolve(distDir, '.' + reqPath);

  // Security: prevent path traversal outside dist directory
  if (path.relative(distDir, filePath).startsWith('..') || path.isAbsolute(path.relative(distDir, filePath))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  // A development checkout's dist/ is whatever was built last, so files
  // added to public/ since (new shader thumbnails) are missing from it; the
  // source folder still has them. A packaged app has no public/ beside it.
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const publicDir = path.join(__dirname, '..', 'public');
    const fromPublic = path.resolve(publicDir, '.' + reqPath);
    const inside = !path.relative(publicDir, fromPublic).startsWith('..') && !path.isAbsolute(path.relative(publicDir, fromPublic));
    if (inside && fs.existsSync(fromPublic) && fs.statSync(fromPublic).isFile()) filePath = fromPublic;
  }
  // If the file doesn't exist, serve index.html (SPA fallback)
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, 'index.html');
  }

  if (fs.existsSync(filePath)) {
    // Determine content type
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.ico': 'image/x-icon',
      '.wasm': 'application/wasm',
      '.glsl': 'text/plain',
      '.fs': 'text/plain',
      '.vs': 'text/plain',
    };
    const contentType = mimeTypes[ext] || 'application/octet-stream';

    try {
      const data = fs.readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(data);
    } catch (err) {
      res.writeHead(500);
      res.end('Internal Server Error');
    }
  } else {
    // Fallback: serve a help page
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Ghost Arcade Mobile</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
        </head>
        <body style="font-family: sans-serif; padding: 20px; text-align: center; background: #111; color: #eee;">
          <h1>Ghost Arcade Mobile</h1>
          <p>WebSocket Server: ws://${getLocalIPs()[0] || 'localhost'}:${PORT}</p>
          <p>Mobile interface not found. Please rebuild the app.</p>
        </body>
      </html>
    `);
  }
});

httpServer.on('error', (err) => {
  console.error(`[!] HTTP server could not listen on port ${HTTP_PORT}:`, err.message);
});
httpServer.listen(HTTP_PORT, BIND_HOST, () => {
  console.log(`[*] HTTP server on port ${HTTP_PORT} (${BIND_HOST})`);
});

function onceListening(server) {
  return new Promise((resolve, reject) => {
    server.once('listening', () => resolve(server.address().port));
    server.once('error', reject);
  });
}

/** Resolves with the bound ports once both servers are listening. */
export const listening = Promise.all([onceListening(wsHttpServer), onceListening(httpServer)])
  .then(([wsPort, httpPort]) => ({ wsPort, httpPort }));
// The error handlers above already report a failure to listen.
listening.then(() => { if (process.send) process.send({ type: 'remote-server-ready' }); }, () => {});

let serverShuttingDown = false;

export function shutdownServer({ force = false } = {}) {
  if (serverShuttingDown) return;
  serverShuttingDown = true;

  console.log('[*] Shutting down GhostArcade server...');
  clearInterval(heartbeat);

  for (const client of Array.from(clients)) {
    try {
      if (force) {
        client.terminate();
      } else if (client.readyState === WebSocket.OPEN) {
        client.close(1001, 'server shutting down');
      }
    } catch {}
  }
  clients.clear();
  desktopClient = null;

  try { wss.close(); } catch {}
  // wss.close() leaves a server it was handed alone.
  try { wsHttpServer.closeAllConnections?.(); } catch {}
  try { wsHttpServer.close(); } catch {}
  try { httpServer.closeIdleConnections?.(); } catch {}
  try { httpServer.closeAllConnections?.(); } catch {}
  try { httpServer.close(); } catch {}
}

// Graceful shutdown
process.on('SIGINT', () => {
  shutdownServer({ force: true });
  process.exit(0);
});
