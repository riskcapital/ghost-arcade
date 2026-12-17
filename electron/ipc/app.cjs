'use strict';

// The app shell: startup, updates, install mode, windows, network fetches, remote and MCP, diagnostics.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, BrowserWindow, ipcMain, screen, shell } = require('electron');
const fs = require('fs');

function register(ctx) {
  const { aiKeyStore, autoInterfaceScale, codeUpdates, collectLinuxGpuSetup, _flushLogBuffer,
    installMode, _logDir, _logFile, mcpPending, PRODUCT_NAME, quitGuard, remotePairingInfo,
    resetRemotePairing, setInterfaceZoom, showStartup, sketchPageOwners, sketchPages,
    startMcpServer, setMcpOffer, stopMcpServer, watchInterfaceScale, wledRoute } = ctx;
  // Live state, read and set through main.js: ctx.codeUpdateProgressAt ctx.codeUpdateRelaunch
  // ctx.interfaceScaleAuto ctx.mainWindow ctx.mcpPort ctx.mcpServer ctx.mcpToken

  ipcMain.on('show_startup_session', (event) => {
    // Show mode as this launch runs it (fixed at launch, off once left), so a
    // reloaded editor agrees with the watchdog and quit protection here.
    try { event.returnValue = installMode.sessionInfo(showStartup.get()); } catch { event.returnValue = null; }
  });
  ipcMain.handle('show_startup_get', () => showStartup.get());
  // macOS: hide the window's traffic lights while a full-window editor
  // (Interactive Studio) draws its own bar across the top.
  ipcMain.handle('window_buttons_visible', (_event, args) => {
    const visible = args?.visible;
    const win = ctx.mainWindow;
    if (process.platform !== 'darwin' || !win || win.isDestroyed()) return false;
    win.setWindowButtonVisibility(visible !== false);
    return true;
  });
  ipcMain.handle('sketch_page_put', (event, args) => {
    const sender = event.sender;
    const owner = sender.id;
    if (!sketchPageOwners.has(owner)) {
      sketchPageOwners.add(owner);
      sender.once('destroyed', () => {
        sketchPageOwners.delete(owner);
        sketchPages.dropOwner(owner);
      });
    }
    return sketchPages.put(args?.html, owner);
  });
  ipcMain.handle('sketch_page_drop', (event, args) => {
    if (typeof args?.id === 'string') sketchPages.drop(args.id, event.sender.id);
    return true;
  });
  ipcMain.handle('show_startup_set', (_, patch) => showStartup.set(patch));
  ipcMain.handle('code_update_status', () => codeUpdates.status());
  ipcMain.handle('code_update_check', () => codeUpdates.check());
  ipcMain.handle('code_update_install', (event) => {
    const sender = event.sender;
    return codeUpdates.install({
      onProgress: (progress) => {
        const now = Date.now();
        if (now - ctx.codeUpdateProgressAt < 150 && progress.received < progress.total) return;
        ctx.codeUpdateProgressAt = now;
        try { if (!sender.isDestroyed()) sender.send('code-update-progress', progress); } catch { /* window gone */ }
      },
    }).catch(() => {}).then(() => codeUpdates.status());
  });
  ipcMain.handle('code_update_cancel', () => codeUpdates.cancel());
  ipcMain.handle('code_update_revert', () => codeUpdates.revert());
  // Only the editor window's word counts as "the new code started".
  ipcMain.handle('code_update_ready', (event) => (
    ctx.mainWindow && !ctx.mainWindow.isDestroyed() && event.sender === ctx.mainWindow.webContents ? codeUpdates.ready() : codeUpdates.status()
  ));
  // "Restart now": an ordinary quit (unsaved work and show mode still ask),
  // then the app starts again on the installed update.
  ipcMain.handle('code_update_restart', () => {
    ctx.codeUpdateRelaunch = true;
    app.quit();
    return true;
  });
  ipcMain.handle('linux_gpu_setup', () => (process.platform === 'linux' ? collectLinuxGpuSetup(app) : null));
  ipcMain.handle('ai_keys_get', () => aiKeyStore.get());
  ipcMain.handle('ai_keys_set', (_event, patch) => aiKeyStore.set(patch));
  ipcMain.handle('install_status', () => ({ ...installMode.status(), wled: wledRoute.list() }));
  ipcMain.handle('install_heartbeat', (_, payload) => installMode.heartbeat(payload));
  ipcMain.handle('install_log', (_, { kind, message } = {}) => { installMode.log(String(kind || 'info').slice(0, 16), String(message ?? '').slice(0, 2000)); return true; });
  ipcMain.handle('install_leave', () => installMode.pause('settings'));
  ipcMain.handle('install_anchor', () => installMode.anchor());
  ipcMain.handle('install_reveal_log', () => { try { shell.showItemInFolder(installMode.logFile); } catch {} return installMode.logFile; });

  // --- Diagnostics ---
  ipcMain.handle('set_interface_scale', (event, { scale } = {}) => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || event.sender !== ctx.mainWindow.webContents) {
      throw new Error('Interface scale is only available in the main editor');
    }
    if (scale === 'auto') {
      ctx.interfaceScaleAuto = true;
      watchInterfaceScale(ctx.mainWindow);
      const value = autoInterfaceScale(ctx.mainWindow);
      setInterfaceZoom(ctx.mainWindow, value);
      return { scale: value, auto: true };
    }
    const value = Number(scale);
    if (!Number.isFinite(value) || value < 0.75 || value > 2) throw new Error('Invalid interface scale');
    ctx.interfaceScaleAuto = false;
    setInterfaceZoom(ctx.mainWindow, value);
    return { scale: value };
  });

  ipcMain.handle('ping', () => {
    console.log('[IPC] ping received from renderer!');
    return 'pong';
  });

  // --- LAN remote pairing ---
  // The editor shows the token beside the Connect Mobile QR code, puts it in
  // the QR link, and presents it on its own connection to the server.
  // Only the editor is the host. Output and Screen windows still get the token
  // for their own reads, as before, but not the host credential.
  ipcMain.handle('remote_pairing_info', (event) => remotePairingInfo({ host: event.sender === ctx.mainWindow?.webContents }));
  ipcMain.handle('remote_pairing_reset', (event) => event.sender === ctx.mainWindow?.webContents ? resetRemotePairing() : null);

  // --- MCP ---
  // Only the main editor runs the server, reads its token and answers its
  // tool calls: an Output, Screen or page window must not.
  const fromEditor = (event) => {
    const win = ctx.mainWindow;
    return !!win && !win.isDestroyed() && event?.sender === win.webContents;
  };
  const editorOnly = (event) => {
    if (!fromEditor(event)) throw new Error('MCP can only be controlled from the main editor');
  };
  ipcMain.handle('mcp_start', async (event, { port, presenter, groups } = {}) => {
    editorOnly(event);
    return startMcpServer(ctx.mainWindow, port, presenter === true, groups);
  });
  ipcMain.handle('mcp_set_offer', (event, { presenter, groups } = {}) => {
    editorOnly(event);
    return setMcpOffer({ presenter, groups });
  });
  ipcMain.handle('mcp_stop', (event) => { editorOnly(event); stopMcpServer(); return { ok: true }; });
  ipcMain.handle('mcp_status', (event) => {
    editorOnly(event);
    return { running: ctx.mcpServer !== null, port: ctx.mcpPort, token: ctx.mcpToken };
  });
  // The renderer answers a tool call here; resolve whoever is waiting on it.
  ipcMain.on('mcp-tool-result', (event, { callId, result, error } = {}) => {
    if (!fromEditor(event)) return;
    const pending = mcpPending.get(callId);
    if (!pending) return;
    mcpPending.delete(callId);
    clearTimeout(pending.timer);
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
  });

  // Restart the app. Used when toggling experimental flags
  // (editorWebGPU, etc.) that change which renderer path the
  // process boots into — those decisions are made at startup so
  // changing them mid-run leaves the UI in a half-broken state.
  // app.relaunch schedules a fresh process for after exit;
  // app.exit(0) kills the current one without running quit handlers
  // (avoids "are you sure?" dialogs / save prompts hanging the relaunch).
  // The editor's answer to app-quit-requested (see quit-guard.cjs).
  ipcMain.handle('app_quit_ack', () => { quitGuard.acknowledged(); });
  ipcMain.handle('app_quit_proceed', () => { quitGuard.proceed(); });
  ipcMain.handle('app_quit_cancel', () => { ctx.codeUpdateRelaunch = false; quitGuard.cancel(); installMode.quitCalledOff(); });

  ipcMain.handle('app_relaunch', () => {
    console.log('[IPC] app_relaunch — restarting');
    app.relaunch();
    app.exit(0);
  });

  // --- Show and focus main window ---
  ipcMain.handle('show_main_window', () => {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.show();
      ctx.mainWindow.focus();
    }
  });

  ipcMain.handle('open_external_url', async (_, args) => {
    const rawUrl = typeof args === 'string' ? args : args?.url;
    try {
      const url = new URL(rawUrl);
      const isGhostArcade = url.hostname === 'ghostarcade.live' || url.hostname === 'www.ghostarcade.live';
      const isReleaseRepo = url.hostname === 'github.com' && url.pathname.startsWith('/riskcapital/ghost-arcade-releases/');
      // The sketch editor's learning links: the p5.js reference, The Nature
      // of Code and The Coding Train.
      const isLearning = ['p5js.org', 'natureofcode.com', 'thecodingtrain.com'].includes(url.hostname.replace(/^www\./, ''));
      // Mobile Control's "Get the iPhone app": this app's own App Store listing only.
      const isIphoneApp = url.hostname === 'apps.apple.com' && /^\/(?:[a-z]{2}\/)?app\/ghost-arcade\/id6783072881$/.test(url.pathname);
      if (url.protocol !== 'https:' || (!isGhostArcade && !isReleaseRepo && !isLearning && !isIphoneApp)) {
        throw new Error('URL is not allowed');
      }
      await shell.openExternal(url.toString());
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  // --- Open file picker for projects ---
  // Returns the chosen absolute path so the renderer can call
  // read_project_file separately. Reusable for any "open .gha" need.
  // Full-screen in-app surfaces (the Analog Synth) hide the macOS window
  // buttons, which otherwise sit on top of their title bar.
  ipcMain.handle('set_window_buttons_visible', (event, args) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (process.platform === 'darwin' && win && win === ctx.mainWindow && !win.isDestroyed()) {
      win.setWindowButtonVisibility(args?.visible !== false);
    }
    return true;
  });

  // --- CORS-free HTTP proxy (Electron 33 has native fetch) ---
  // Security: only the hosts in electron/proxy-url.cjs; everything else throws.
  const { validateProxyUrl, fetchAllowed, readBodyCapped } = require('../proxy-url.cjs');
  const proxyRules = { allowLocal: !app.isPackaged };

  ipcMain.handle('http_fetch', async (_, args) => {
    try {
      const { method, url, headers, body } = args;
      console.log('[http_fetch]', method, url);
      const opts = { method: method || 'GET', headers: headers || {}, signal: AbortSignal.timeout(30000) };
      if (body && method !== 'GET') opts.body = body;
      const resp = await fetchAllowed(url, opts, proxyRules);
      const respBody = await resp.text();
      console.log('[http_fetch] Response:', resp.status, respBody.slice(0, 100));
      return {
        status: resp.status,
        body: respBody,
        headers: Object.fromEntries(resp.headers.entries()),
      };
    } catch (e) {
      console.error('[http_fetch] Error:', e.message);
      throw new Error(e.message || 'HTTP fetch failed');
    }
  });

  // --- SSE streaming fetch (for Director AI agent) ---
  // Returns a stream ID immediately, then sends chunks via webContents.send()
  let streamCounter = 0;
  ipcMain.handle('http_fetch_stream', async (event, args) => {
    const { url, headers, body } = args;
    const streamId = `stream_${++streamCounter}`;
    const sender = event.sender;

    try {
      console.log('[http_fetch_stream]', url, 'streamId:', streamId);

      const resp = await fetchAllowed(url, {
        method: 'POST',
        headers: { ...(headers || {}), 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(120000), // 2 min timeout for long AI responses
      }, proxyRules);

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        sender.send('director-stream-chunk', { streamId, type: 'error', error: `HTTP ${resp.status}: ${errBody.slice(0, 200)}` });
        sender.send('director-stream-end', { streamId });
        return { streamId, status: resp.status };
      }

      // Read SSE stream line by line
      const reader = resp.body?.getReader();
      if (!reader) {
        sender.send('director-stream-chunk', { streamId, type: 'error', error: 'No response body' });
        sender.send('director-stream-end', { streamId });
        return { streamId, status: 200 };
      }

      const decoder = new TextDecoder();
      let buffer = '';

      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed === ':' || trimmed.startsWith(': ')) continue;
              if (trimmed.startsWith('data: ')) {
                const data = trimmed.slice(6);
                if (data === '[DONE]') continue;
                try {
                  if (!sender.isDestroyed()) {
                    sender.send('director-stream-chunk', { streamId, ...JSON.parse(data) });
                  }
                } catch (parseErr) {
                  // Non-JSON SSE line — forward as raw text
                  if (!sender.isDestroyed()) {
                    sender.send('director-stream-chunk', { streamId, type: 'raw', text: data });
                  }
                }
              }
            }
          }
        } catch (streamErr) {
          if (!sender.isDestroyed()) {
            sender.send('director-stream-chunk', { streamId, type: 'error', error: streamErr.message });
          }
        } finally {
          if (!sender.isDestroyed()) {
            sender.send('director-stream-end', { streamId });
          }
        }
      })();

      return { streamId, status: resp.status };
    } catch (e) {
      console.error('[http_fetch_stream] Error:', e.message);
      if (!sender.isDestroyed()) {
        sender.send('director-stream-chunk', { streamId, type: 'error', error: e.message });
        sender.send('director-stream-end', { streamId });
      }
      return { streamId, status: 0 };
    }
  });

  // --- Binary download returning base64 ---
  ipcMain.handle('http_fetch_binary', async (_, args) => {
    try {
      const { url, headers } = args;
      const resp = await fetchAllowed(url, { headers: headers || {}, signal: AbortSignal.timeout(60000) }, proxyRules);
      const buf = await readBodyCapped(resp, 100 * 1024 * 1024);
      return {
        status: resp.status,
        data: buf.toString('base64'),
        headers: Object.fromEntries(resp.headers.entries()),
      };
    } catch (e) {
      throw new Error(e.message || 'Binary fetch failed');
    }
  });

  // --- Binary PUT from base64 ---
  ipcMain.handle('http_put_binary', async (_, args) => {
    try {
      const { url, headers, data, base64Body, contentType } = args;
      const encoded = data || base64Body;
      if (typeof encoded !== 'string') throw new Error('Missing binary payload');
      const buf = Buffer.from(encoded, 'base64');
      if (buf.length > 100 * 1024 * 1024) throw new Error('Payload too large (100MB max)');
      const requestHeaders = { ...(headers || {}) };
      if (!requestHeaders['Content-Type'] && !requestHeaders['content-type']) {
        requestHeaders['Content-Type'] = contentType || 'application/octet-stream';
      }
      const resp = await fetchAllowed(url, {
        method: 'PUT',
        headers: requestHeaders,
        body: buf,
        signal: AbortSignal.timeout(60000),
      }, proxyRules);
      return { status: resp.status };
    } catch (e) {
      throw new Error(e.message || 'Binary PUT failed');
    }
  });

  // Window controls for the frameless editor. On Windows/Linux the native
  // preview underlay requires a transparent BrowserWindow, which drops the OS
  // title bar — so the DOM toolbar carries min/maximize/close, wired here.
  ipcMain.handle('win_minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.handle('win_maximize_toggle', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('win_is_maximized', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return !!(win && !win.isDestroyed() && win.isMaximized());
  });
  ipcMain.handle('win_close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });

  // Toolbar-as-title-bar drag. `-webkit-app-region: drag` can move the window
  // but Chromium then swallows all mouse input over that region in the browser
  // process, so the renderer never sees the double-click that should maximize.
  // Driving the move from here instead keeps both gestures working: the
  // renderer reports press/release, and we follow the OS cursor directly so no
  // renderer-side coordinate or DPI conversion is involved.
  let winDragTimer = null;
  let winDragOrigin = null;
  const stopWindowDrag = () => {
    if (winDragTimer) clearInterval(winDragTimer);
    winDragTimer = null;
    winDragOrigin = null;
  };
  ipcMain.handle('win_drag_start', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.isMaximized()) return false;
    stopWindowDrag();
    const cursor = screen.getCursorScreenPoint();
    const [wx, wy] = win.getPosition();
    winDragOrigin = { cx: cursor.x, cy: cursor.y, wx, wy };
    winDragTimer = setInterval(() => {
      if (!win || win.isDestroyed() || !winDragOrigin) return stopWindowDrag();
      const p = screen.getCursorScreenPoint();
      win.setPosition(
        winDragOrigin.wx + (p.x - winDragOrigin.cx),
        winDragOrigin.wy + (p.y - winDragOrigin.cy),
      );
    }, 8);
    return true;
  });
  ipcMain.handle('win_drag_end', () => {
    stopWindowDrag();
    return true;
  });

  // License IPC removed in OSS build — every install is unlocked, no
  // activation, no machine fingerprinting, no online validation.

  // --- Error reporting to ghostarcade.live ---
  const ERROR_REPORT_URL = 'https://ghostarcade.live/api/error-report';
  const ERROR_REPORT_QUEUE = [];
  let errorReportInFlight = false;

  async function flushErrorReports() {
    if (errorReportInFlight || ERROR_REPORT_QUEUE.length === 0) return;
    errorReportInFlight = true;
    const report = ERROR_REPORT_QUEUE.shift();
    try {
      await fetch(ERROR_REPORT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(10000),
      });
    } catch (e) {
      // Silently drop — don't let error reporting break the app
      console.warn('[ErrorReport] Failed to send:', e.message);
    }
    errorReportInFlight = false;
    if (ERROR_REPORT_QUEUE.length > 0) setTimeout(flushErrorReports, 1000);
  }

  // Renderer → main log forwarding. Appends a line to the same
  // ghost-arcade-debug.log file the main process writes to, so debug
  // messages from renderer code end up in one place.
  ipcMain.handle('debug_log', (_e, msg) => {
    try {
      const line = typeof msg === 'string' ? msg : JSON.stringify(msg);
      fs.appendFileSync(_logFile, `[RENDERER] ${new Date().toISOString()} ${line}\n`);
    } catch {}
    return true;
  });

  // Help and the render-core error both offer the log: show the folder with
  // the current log selected, so the user can attach it to a report.
  ipcMain.handle('open_log_folder', async () => {
    _flushLogBuffer(true);
    if (fs.existsSync(_logFile)) shell.showItemInFolder(_logFile);
    else await shell.openPath(_logDir);
    return { success: true, path: _logFile };
  });

  ipcMain.handle('report_error', async (_, args) => {
    try {
      const { error, stack, context, severity } = args || {};
      if (!error) return { queued: false };

      // OSS build has no license / machine ID — leave both null in the
      // crash report so any self-hosted error endpoint can still parse the
      // payload shape but won't get user-identifying data.
      const licenseKey = null;
      const machineId = null;

      const report = {
        licenseKey,
        machineId,
        appVersion: app.getVersion(),
        product: PRODUCT_NAME,
        platform: process.platform,
        error: String(error).slice(0, 2000),
        stack: stack ? String(stack).slice(0, 10000) : undefined,
        context: context ? String(context).slice(0, 200) : undefined,
        severity: ['crash', 'error', 'warning'].includes(severity) ? severity : 'error',
        timestamp: new Date().toISOString(),
        metadata: {
          electron: process.versions.electron,
          node: process.versions.node,
          chrome: process.versions.chrome,
          arch: process.arch,
        },
      };

      // Queue up to 50 reports max
      if (ERROR_REPORT_QUEUE.length < 50) {
        ERROR_REPORT_QUEUE.push(report);
        flushErrorReports();
      }
      return { queued: true };
    } catch {
      return { queued: false };
    }
  });
}

module.exports = { register };
