'use strict';

// Runs the DataHub's script feeds (connectors/script.cjs), each in a hidden
// sandboxed window of its own: a session in memory that cancels every
// request (the page is a data: URL; the host fetches any URL itself and
// passes the reply in), every permission denied, no navigation, no new
// windows. Each interval the host sends the input and waits for the
// answer; a script that does not answer within the watchdog is reloaded
// and its feed reports the stall.

const { scriptPageUrl } = require('./script-page.cjs');

const PARTITION = 'ghost-data-scripts';
const WATCHDOG_MS = 2000;
/** How long the URL a script reads may take before that tick gives up. */
const FETCH_DEADLINE_MS = 8000;

function createScriptHost({ BrowserWindow, session, ipcMain, preloadPath, fetchJson, onValues, onError, signals = () => ({}), log = () => {} }) {
  const scripts = new Map(); // feed id -> { win, timer, waiting, code, key }
  let walled = null;

  function walledSession() {
    if (walled) return walled;
    walled = session.fromPartition(PARTITION);
    walled.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !details.url.startsWith('data:') }));
    walled.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    walled.setPermissionCheckHandler(() => false);
    return walled;
  }

  const byContents = new Map(); // webContents id -> feed id
  ipcMain.on('data-script-result', (event, values) => {
    const id = byContents.get(event.sender.id);
    const s = id && scripts.get(id);
    if (!s) return;
    // An answer to input sent before the feed's URL or headers changed is
    // not this configuration's value.
    const current = s.waitingRev === s.rev;
    s.waiting = null;
    if (current) onValues(id, values && typeof values === 'object' ? values : {});
  });
  ipcMain.on('data-script-error', (event, message) => {
    const id = byContents.get(event.sender.id);
    const s = id && scripts.get(id);
    if (!s) return;
    const current = s.waitingRev === s.rev;
    s.waiting = null;
    if (current) onError(id, String(message).slice(0, 300));
  });

  function openWindow(id, code) {
    const win = new BrowserWindow({
      show: false,
      width: 64,
      height: 64,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        session: walledSession(),
        preload: preloadPath,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    // Read the id now: after the window closes its webContents is gone.
    const contentsId = win.webContents.id;
    byContents.set(contentsId, id);
    win.on('closed', () => byContents.delete(contentsId));
    void win.loadURL(scriptPageUrl(code));
    return win;
  }

  async function step(id) {
    const s = scripts.get(id);
    if (!s || s.win.isDestroyed()) return;
    if (s.waiting && Date.now() - s.waiting > WATCHDOG_MS) {
      onError(id, `Your script took longer than ${WATCHDOG_MS / 1000} s and was restarted`);
      s.win.destroy();
      s.win = openWindow(id, s.code);
      s.waiting = null;
      return;
    }
    // One phase at a time: a slow URL admits no further ticks, and the
    // script gets one input per fetch.
    if (s.waiting || s.fetching) return;
    const rev = s.rev;
    let json = null;
    if (s.url) {
      s.fetching = Date.now();
      try {
        let deadline;
        json = await Promise.race([
          fetchJson(s.url, s.headers),
          new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error(`no answer in ${FETCH_DEADLINE_MS / 1000} s`)), FETCH_DEADLINE_MS); }),
        ]).finally(() => clearTimeout(deadline));
      } catch (err) {
        if (scripts.get(id) === s && s.rev === rev) onError(id, `Fetching the script's URL failed: ${err.message}`);
        return;
      } finally {
        s.fetching = null;
      }
    }
    // Stopped, replaced or reconfigured while fetching: this reply is stale.
    if (scripts.get(id) !== s || s.rev !== rev || s.win.isDestroyed()) return;
    s.waiting = Date.now();
    s.waitingRev = rev;
    s.win.webContents.send('data-script-input', { json, signals: signals(), time: Date.now() / 1000 });
  }

  return {
    /** Run exactly these script feeds (resolved feed specs); others stop. */
    configure(feeds) {
      const wanted = new Map(feeds.filter((f) => f.type === 'script:js' && f.enabled !== false).map((f) => [f.id, f]));
      for (const [id, s] of scripts) {
        const next = wanted.get(id);
        if (!next || next.config.code !== s.code) {
          clearInterval(s.timer);
          if (!s.win.isDestroyed()) s.win.destroy();
          scripts.delete(id);
        }
      }
      for (const [id, feed] of wanted) {
        const interval = Math.max(500, Number(feed.config.intervalMs) || 2000);
        const existing = scripts.get(id);
        if (existing) {
          const url = String(feed.config.url || '');
          const headers = feed.config.headers || {};
          if (url !== existing.url || JSON.stringify(headers) !== JSON.stringify(existing.headers)) existing.rev += 1;
          existing.url = url;
          existing.headers = headers;
          if (existing.interval !== interval) {
            clearInterval(existing.timer);
            existing.interval = interval;
            existing.timer = setInterval(() => void step(id), interval);
          }
          continue;
        }
        const s = { code: String(feed.config.code || ''), url: String(feed.config.url || ''), headers: feed.config.headers || {}, interval, waiting: null, fetching: null, rev: 0, waitingRev: -1 };
        s.win = openWindow(id, s.code);
        s.timer = setInterval(() => void step(id), interval);
        scripts.set(id, s);
        log(`[DataHub] script ${id} running`);
      }
    },
    stop() {
      for (const s of scripts.values()) {
        clearInterval(s.timer);
        if (!s.win.isDestroyed()) s.win.destroy();
      }
      scripts.clear();
    },
  };
}

module.exports = { createScriptHost, PARTITION, WATCHDOG_MS, FETCH_DEADLINE_MS };
