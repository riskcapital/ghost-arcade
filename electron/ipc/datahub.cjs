'use strict';

// DataHub IPC: live data feeds (weather, sun/moon, quakes, space weather,
// REST/WS/SSE/MQTT/file) run in their own worker process (electron/datahub);
// this file wires that worker to the renderer and the render core.
//
// Renderer -> main (invoke; each is in preload.cjs ALLOWED_IPC_COMMANDS):
//   datahub_list_connectors, datahub_get_state, datahub_set_feeds,
//   datahub_test_feed, datahub_history, datahub_pick_file
// Main -> renderer (preload `on` allowlist):
//   datahub-frame   { t, layoutVersion, values, raw: Float32Array, trig: Uint8Array } at ~30 Hz
//   datahub-layout  { version, signals: [{ name: 'data:<feed>.<field>', row, column, ... }] }
//   datahub-status  [{ id, state, warning, error, ... }]
//   datahub-event   { signal, kind, value, label, t }
// Main -> core: update_data_texture { slot, width, height, floats_b64 } with
// the floats as a raw attachment (dataTex0 table, dataTex1 history).
//
// register(ctx) uses ctx.nativeRendererBroker, ctx.mainWindow (getter) and,
// when present, ctx.pathGrants.

const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, utilityProcess } = require('electron');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../atomic-write.cjs');
const { createDataHubHost, utilityProcessSpawner } = require('../datahub/host.cjs');
const { describeConnectors } = require('../datahub/connectors/index.cjs');
const { validateFeeds } = require('../datahub/engine.cjs');
const { createSecretStore } = require('../pjlink-credentials.cjs');
const { withSecretsResolved, moveSecretsOut, SECRET_NAME } = require('../datahub/secrets.cjs');
const { createScriptHost } = require('../datahub/script-host.cjs');
const shared = require('../datahub/connectors/shared.cjs');

const CONFIG_FILE = 'datahub.json';
const FILE_EXTENSIONS = new Set(['.csv', '.tsv', '.txt', '.json']);

let registered = false;

function register(ctx = {}) {
  if (registered) return;
  registered = true;
  const userData = app.getPath('userData');
  const configPath = path.join(userData, CONFIG_FILE);
  const cacheDir = path.join(userData, 'datahub-cache');
  const pickedFiles = new Set();
  let config = loadConfig(configPath);
  // Feed API keys and logins: encrypted on this computer, out of the
  // config file, resolved into the feeds only as they go to the worker.
  const secrets = createSecretStore({ safeStorage, dir: userData, fileName: 'datahub-secrets.json' });
  const resolved = (feeds) => withSecretsResolved(feeds, (name) => secrets.get(name));
  for (const feed of config.feeds) if (feed.type === 'file:watch' && feed.config?.path) pickedFiles.add(feed.config.path);

  const mainWindow = () => {
    const win = ctx.mainWindow;
    return win && !win.isDestroyed() ? win : null;
  };
  const isMainSender = (event) => {
    const win = mainWindow();
    return !win || event.sender === win.webContents;
  };
  const broadcast = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      try { win.webContents.send(channel, payload); } catch { /* closing */ }
    }
  };
  const toMain = (channel, payload) => {
    const win = mainWindow();
    if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
    else if (!ctx.mainWindow) broadcast(channel, payload);
  };

  const broker = ctx.nativeRendererBroker;
  const coreReady = () => {
    const methods = broker?.capabilities?.implemented_methods;
    return !Array.isArray(methods) || methods.includes('update_data_texture');
  };
  const host = createDataHubHost({
    spawn: utilityProcessSpawner(utilityProcess),
    cacheDir,
    sendTexture: broker
      ? (texture) => {
        if (!broker.child || !coreReady()) return null;
        return broker.invoke('native_renderer_update_data_texture', {
          slot: texture.slot,
          width: texture.width,
          height: texture.height,
          floats_b64: texture.floats,
        });
      }
      : null,
    onFrame: (frame) => (lastFrame = frame, toMain('datahub-frame', {
      t: frame.t,
      layoutVersion: frame.layoutVersion,
      values: frame.values,
      raw: frame.raw,
      trig: frame.trig,
    })),
    onLayout: (layout) => (lastLayout = layout, toMain('datahub-layout', layout)),
    onStatus: (feeds) => toMain('datahub-status', feeds),
    onEvent: (event) => toMain('datahub-event', event),
    log: (text) => console.log(text),
  });

  // Script feeds run in sandboxed pages here; their numbers go to the worker.
  let lastFrame = null;
  let lastLayout = null;
  const scriptHost = createScriptHost({
    BrowserWindow,
    session,
    ipcMain,
    preloadPath: path.join(__dirname, '..', 'data-script-preload.cjs'),
    fetchJson: (url, headers) => {
      shared.checkUrl(url, ['https:', 'http:']);
      return shared.fetchJson({}, url, { headers });
    },
    onValues: (id, values) => host.pushExternal(id, values),
    onError: (id, message) => host.pushExternal(id, {}, message),
    // Every signal's latest raw reading (NaN-free), by name.
    signals: () => {
      const out = {};
      const raw = lastFrame?.raw;
      for (const sig of lastLayout?.signals || []) {
        const v = raw ? Number(raw[sig.index]) : NaN;
        if (Number.isFinite(v)) out[sig.name.replace(/^data:/, '')] = v;
      }
      return out;
    },
    log: (text) => console.log(text),
  });

  const hasLiveFeeds = () => config.enabled !== false && config.feeds.some((feed) => feed.enabled !== false);
  if (hasLiveFeeds()) scriptHost.configure(resolved(config.feeds));
  if (hasLiveFeeds()) host.configure(resolved(config.feeds)).catch((err) => console.warn('[DataHub] start failed:', err.message));

  app.on('will-quit', () => { scriptHost.stop(); void host.stop(); });

  ipcMain.handle('datahub_list_connectors', () => describeConnectors());

  ipcMain.handle('datahub_get_state', () => ({ ...host.state(), enabled: config.enabled !== false, config: config.feeds }));

  ipcMain.handle('datahub_set_feeds', async (event, args = {}) => {
    if (!isMainSender(event)) throw new Error('DataHub feeds can only be changed from the main editor');
    const incoming = validateFeeds(Array.isArray(args) ? args : args.feeds);
    for (const feed of incoming) checkFilePath(feed);
    // A login typed straight into a feed goes to the keychain; the config keeps a reference.
    const feeds = moveSecretsOut(incoming, (name, value) => secrets.set(name, value).ok);
    config = { version: 1, enabled: args.enabled !== false, feeds };
    await writeFileAtomic(configPath, JSON.stringify(config, null, 2));
    scriptHost.configure(hasLiveFeeds() ? resolved(feeds) : []);
    if (hasLiveFeeds()) return host.configure(resolved(feeds));
    await host.stop();
    return { feeds: 0, signals: 0 };
  });

  ipcMain.handle('datahub_test_feed', async (event, feed) => {
    if (!isMainSender(event)) throw new Error('DataHub feeds can only be tested from the main editor');
    const [spec] = validateFeeds([feed]);
    checkFilePath(spec);
    if (!host.state().running) host.start();
    return host.test(resolved([spec])[0]);
  });

  // Secrets: set or clear by name; list names only. Values never come back.
  ipcMain.handle('datahub_set_secret', async (event, { name, value } = {}) => {
    if (!isMainSender(event)) throw new Error('DataHub secrets can only be changed from the main editor');
    if (!SECRET_NAME.test(String(name || ''))) throw new Error('Name a secret with letters, digits, - or _ (up to 64)');
    const result = secrets.set(String(name), typeof value === 'string' ? value : '');
    if (result.ok && hasLiveFeeds()) await host.configure(resolved(config.feeds));
    return { ok: result.ok, persisted: result.persisted, error: result.error };
  });
  ipcMain.handle('datahub_list_secrets', () => secrets.names());

  ipcMain.handle('datahub_history', async (_event, { feed, field, hours } = {}) => {
    if (!host.state().running) return [];
    return host.history(String(feed || ''), String(field || ''), Number(hours) || 24);
  });

  ipcMain.handle('datahub_pick_file', async (event) => {
    if (!isMainSender(event)) throw new Error('Only the main editor can pick a data file');
    const result = await dialog.showOpenDialog(mainWindow() || undefined, {
      title: 'Choose a data file to watch',
      properties: ['openFile'],
      filters: [{ name: 'Data', extensions: ['csv', 'tsv', 'txt', 'json'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    const picked = result.filePaths[0];
    pickedFiles.add(picked);
    return picked;
  });

  /** A watched file must have been picked by the user here (or granted elsewhere). */
  function checkFilePath(feed) {
    if (feed.type !== 'file:watch') return;
    const file = String(feed.config?.path || '');
    if (!FILE_EXTENSIONS.has(path.extname(file).toLowerCase())) throw new Error('Watch a .csv, .tsv, .txt or .json file');
    const granted = pickedFiles.has(file) || (ctx.pathGrants?.canRead?.(file) === true);
    if (!granted) throw new Error('Pick the data file with the file chooser first');
  }

  return host;
}

function loadConfig(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { version: 1, enabled: parsed.enabled !== false, feeds: validateFeeds(parsed.feeds || []) };
  } catch {
    return { version: 1, enabled: true, feeds: [] };
  }
}

module.exports = { register };
