'use strict';

// MIDI, OSC, Ableton Link / Link Audio and the Ableton bridge.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, dialog, ipcMain, shell } = require('electron');
const path = require('path');

function register(ctx) {
  const { abletonBridge, closeOscSendSocket, __dirname, loadLinkAddon, nativeMidiHost, sendOscBatch,
    startOSC, stopOSC } = ctx;
  // __dirname here is electron/, as it was in main.js.
  // Live state, read and set through main.js: ctx.linkAddonLoadError ctx.linkSession ctx.mainWindow
  // ctx.oscLastError ctx.oscPort ctx.oscSocket

  // --- OSC ---
  ipcMain.handle('osc_start', async (_, { port }) => {
    return startOSC(port || 8000, ctx.mainWindow);
  });
  ipcMain.handle('osc_stop', () => {
    stopOSC();
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow?.webContents.send('osc-status', { listening: false, port: ctx.oscPort, error: null });
    }
    return { ok: true };
  });
  ipcMain.handle('osc_status', () => ({
    listening: ctx.oscSocket !== null,
    port: ctx.oscPort,
    error: ctx.oscLastError,
  }));
  ipcMain.handle('osc_send', (_, { host, port, messages }) => sendOscBatch(host, port, messages));

  // --- Ableton bridge ---
  const appRoot = path.join(__dirname, '..');
  ipcMain.handle('ableton_bridge_start', () => {
    // LAN mode as saved: the listener binds the network only when it is on.
    abletonBridge.configureLan(abletonBridge.lanSettings(app));
    return abletonBridge.start(ctx.mainWindow);
  });
  // LAN mode: Live on another computer, every datagram signed with a shared key.
  ipcMain.handle('ableton_bridge_lan', () => ({ ...abletonBridge.status().lan, addresses: abletonBridge.lanAddresses() }));
  ipcMain.handle('ableton_bridge_lan_set', (_, args = {}) => abletonBridge.setLan(app, { enabled: !!args.enabled, newKey: !!args.newKey }));
  ipcMain.handle('ableton_bridge_lan_export', async (_, args = {}) => {
    const picked = await dialog.showOpenDialog(ctx.mainWindow, {
      title: 'Choose where to save the Live script for the other computer',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    const result = abletonBridge.exportLanScript(app, appRoot, picked.filePaths[0], String(args.appHost || ''));
    if (result.ok) shell.showItemInFolder(path.join(result.path, 'config.json'));
    return result;
  });
  ipcMain.handle('ableton_bridge_stop', () => {
    abletonBridge.stop();
    return { ok: true };
  });
  ipcMain.handle('ableton_bridge_status', () => abletonBridge.status());
  ipcMain.handle('ableton_bridge_send', (_, { message } = {}) => abletonBridge.send(message));
  ipcMain.handle('ableton_script_status', () => abletonBridge.scriptStatus(app, appRoot));
  ipcMain.handle('ableton_script_install', async (_, { chooseFolder = false } = {}) => {
    let folder = null;
    if (chooseFolder) {
      const picked = await dialog.showOpenDialog(ctx.mainWindow, {
        title: 'Choose your Ableton "Remote Scripts" folder',
        defaultPath: abletonBridge.remoteScriptsFolder(app),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      folder = picked.filePaths[0];
    }
    return abletonBridge.installScript(app, appRoot, folder);
  });
  ipcMain.handle('ableton_script_reveal', () => {
    const { path: target, installed } = abletonBridge.scriptStatus(app, appRoot);
    if (installed) shell.showItemInFolder(path.join(target, '__init__.py'));
    else shell.openPath(abletonBridge.remoteScriptsFolder(app));
    return { ok: true };
  });

  ipcMain.handle('osc_send_stop', () => {
    closeOscSendSocket();
    return { ok: true };
  });

  // --- NDI ---
  // available() reflects WHETHER WE CAN SEND: addon built + NDI runtime
  // initialized. Renderer uses this to disable the NDI option in the
  // slice output-type picker on machines where NDI isn't ready.
  // --- Ableton Link ---
  // Renderer polls link_get_state (~4Hz) and re-anchors a local phase
  // extrapolation; tempo writes flow both ways (tap tempo → setTempo,
  // session tempo → audioStore.manualBPM in sync/abletonLink.ts).
  ipcMain.handle('native_midi_status', () => nativeMidiHost.status());
  ipcMain.handle('native_midi_start', (event) => nativeMidiHost.start(event.sender));
  ipcMain.handle('native_midi_ports', () => nativeMidiHost.ports());
  ipcMain.handle('native_midi_send', (_, args) => nativeMidiHost.send(args?.id, args?.data));

  ipcMain.handle('link_enable', (_, args) => {
    const addon = loadLinkAddon();
    if (!addon) return { ok: false, error: ctx.linkAddonLoadError || 'Link addon unavailable' };
    try {
      const bpm = Number(args?.bpm) || 120;
      if (!ctx.linkSession) {
        ctx.linkSession = new addon.LinkSession(bpm);
        // Start/stop sync stays on while the session exists: it is what lets
        // Ghost Arcade read the session's transport at all (the show's Link
        // chase follows it), and Link only maps the session's playing state
        // into ours on the next change, so turning it on later would read a
        // stale state. Nothing here starts or stops the session unless the
        // renderer asks (Audio Lab's Start/Stop Sync).
        ctx.linkSession.enableStartStopSync(true);
        // An addon built before the push events: the renderer keeps polling.
        if (typeof ctx.linkSession.setEventHandler === 'function') {
          ctx.linkSession.setEventHandler((ev) => {
            if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
            ctx.mainWindow.webContents.send('link-event', ev);
          });
        }
      }
      ctx.linkSession.enable(true);
      console.log(`[Link] Enabled (initial ${bpm} BPM)`);
      return { ok: true };
    } catch (err) {
      console.error('[Link] enable failed:', err?.message || err);
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_disable', () => {
    try { ctx.linkSession?.enable(false); } catch {}
    console.log('[Link] Disabled');
    return { ok: true };
  });

  ipcMain.handle('link_set_tempo', (_, args) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    const bpm = Number(args?.bpm);
    if (!Number.isFinite(bpm)) return { ok: false, error: 'bad bpm' };
    try {
      return { ok: !!ctx.linkSession.setTempo(bpm) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Start/stop: Ghost Arcade's own Play and Stop, when Audio Lab's Start/Stop
  // Sync is on. The session's starts and stops come back as 'link-event'.
  ipcMain.handle('link_set_playing', (_, args) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    try {
      ctx.linkSession.setIsPlaying(!!args?.playing);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Play from `beat` (a bar line on the session's beats against `quantum`):
  // the transport starts when the session reaches it, so peers start there.
  ipcMain.handle('link_set_playing_at_beat', (_, args) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    const beat = Number(args?.beat);
    const quantum = Number(args?.quantum) || 4;
    if (!Number.isFinite(beat) || typeof ctx.linkSession.setIsPlayingAndRequestBeatAtTime !== 'function') {
      return { ok: false, error: 'bad beat' };
    }
    try {
      const at = ctx.linkSession.timeAtBeat(beat, quantum);
      ctx.linkSession.setIsPlayingAndRequestBeatAtTime(args?.playing !== false, at, beat, quantum);
      return { ok: true, atMicros: at, nowMicros: ctx.linkSession.clockMicros() };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_request_beat_at_start', (_, args) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    const beat = Number(args?.beat);
    const quantum = Number(args?.quantum) || 4;
    if (!Number.isFinite(beat) || typeof ctx.linkSession.requestBeatAtStartPlayingTime !== 'function') {
      return { ok: false, error: 'bad beat' };
    }
    try {
      ctx.linkSession.requestBeatAtStartPlayingTime(beat, quantum);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('link_get_state', (_, args) => {
    if (!ctx.linkSession) return { available: !!loadLinkAddon(), enabled: false };
    try {
      // A show following Link reads the beat against its own bar length
      // (3 quarters in 6/8). Everything else keeps the default quantum of 4.
      const quantum = Number(args?.quantum);
      if (Number.isFinite(quantum) && quantum >= 1 && quantum <= 64 && quantum !== 4) {
        ctx.linkSession.setQuantum(quantum);
        try {
          return { available: true, ...ctx.linkSession.getState() };
        } finally {
          ctx.linkSession.setQuantum(4);
        }
      }
      return { available: true, ...ctx.linkSession.getState() };
    } catch (err) {
      return { available: true, enabled: false, error: err?.message || String(err) };
    }
  });

  // A first free loop sets the session's tempo, puts a bar line where the
  // loop starts over, and can start the session there. Refused while the
  // session plays (the native side checks too).
  ipcMain.handle('link_take_tempo_at', (_, args) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    if (typeof ctx.linkSession.takeTempoAt !== 'function') return { ok: false, error: 'This build cannot set the bar line' };
    const bpm = Number(args?.bpm);
    const atMicros = Number(args?.atMicros);
    const beat = Number(args?.beat ?? 0);
    if (!Number.isFinite(bpm) || !Number.isFinite(atMicros) || !Number.isFinite(beat)) return { ok: false, error: 'bad arguments' };
    try {
      const ok = ctx.linkSession.takeTempoAt(bpm, atMicros, beat, Number(args?.quantum) || 4, !!args?.start);
      return ok ? { ok: true } : { ok: false, error: 'the session is playing' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // Link Audio (Live 12.1+ and other Link Audio apps): audio channels shared
  // in the Link session. Needs Link on and an addon built with LinkAudio.
  const linkAudio = (run) => {
    if (!ctx.linkSession) return { ok: false, error: 'Ableton Link is disabled' };
    if (typeof ctx.linkSession.enableAudio !== 'function') return { ok: false, error: 'This build has no Link Audio' };
    try {
      return run(ctx.linkSession);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  };
  ipcMain.handle('link_audio_enable', (_, args) => linkAudio((link) => {
    link.enableAudio(args?.on !== false);
    return { ok: true, enabled: link.isAudioEnabled() };
  }));
  ipcMain.handle('link_audio_channels', () => linkAudio((link) => ({
    ok: true, enabled: link.isAudioEnabled(), channels: link.isAudioEnabled() ? link.audioChannels() : [],
  })));
  ipcMain.handle('link_audio_subscribe', (_, args) => linkAudio((link) => ({ ok: !!link.subscribeAudio(String(args?.id ?? '')) })));
  ipcMain.handle('link_audio_unsubscribe', (_, args) => linkAudio((link) => {
    link.unsubscribeAudio(String(args?.id ?? ''));
    return { ok: true };
  }));
  ipcMain.handle('link_audio_read', (_, args) => linkAudio((link) => {
    const read = link.readAudio(String(args?.id ?? ''), Math.max(0, Math.min(65536, Number(args?.maxFrames) || 4096)));
    return read ? { ok: true, ...read } : { ok: false, error: 'not listening' };
  }));
  ipcMain.handle('link_audio_publish', (_, args) => linkAudio((link) => ({ ok: !!link.publishAudio(String(args?.name || 'Ghost Arcade').slice(0, 256)) })));
  ipcMain.handle('link_audio_unpublish', () => linkAudio((link) => {
    link.unpublishAudio();
    return { ok: true };
  }));
  ipcMain.handle('link_audio_write', (_, args) => linkAudio((link) => {
    const samples = args?.samples;
    if (!(samples instanceof Float32Array)) return { ok: false, error: 'samples must be a Float32Array' };
    const beat = Number(args?.beat);
    const sent = Number.isFinite(beat)
      ? link.writeAudio(samples, Number(args?.channels) || 2, Number(args?.sampleRate) || 48000, beat)
      : link.writeAudio(samples, Number(args?.channels) || 2, Number(args?.sampleRate) || 48000);
    return { ok: true, sent: !!sent };
  }));
}

module.exports = { register };
