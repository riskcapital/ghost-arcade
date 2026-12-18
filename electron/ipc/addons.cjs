'use strict';

// Add-ons and plugins: licences, Audio Lab recording and loops, three.js / p5.js sources.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, ipcMain } = require('electron');
const path = require('path');

function register(ctx) {
  const { addonEntitlements, audioLabUsable, createUserLoopsStore, createWavStreamStore,
    jsSourceHost } = ctx;

  ipcMain.on('addons_launch_status', (event, args) => {
    try {
      event.returnValue = args?.editor ? addonEntitlements.checkpoint() : addonEntitlements.status();
    } catch (err) {
      console.warn('[Add-ons] status failed:', err?.message ?? err);
      event.returnValue = null;
    }
  });
  ipcMain.handle('addons_status', (_, args) => (args?.checkpoint ? addonEntitlements.checkpoint() : addonEntitlements.status()));
  ipcMain.handle('addons_activate', (_, args) => addonEntitlements.activate(args?.licenceKey));
  ipcMain.handle('addons_free_seat', (_, args) => addonEntitlements.freeSeatAndActivate(args?.licenceKey, args?.machineRecordId));
  ipcMain.handle('addons_refresh', () => addonEntitlements.refresh());
  ipcMain.handle('addons_deactivate', () => addonEntitlements.deactivate());
  ipcMain.handle('addons_extend', () => addonEntitlements.useEmergencyExtension());

  // --- WAVs written as they record (electron/wav-stream-store.cjs) ---
  // Audio Lab's Record A/V streams its mix and stems here in blocks, so a long
  // take is never held whole in the renderer.
  let wavStreams = null;
  for (const [channel, method] of [
    ['wav_stream_begin', 'begin'], ['wav_stream_write', 'write'], ['wav_stream_finish', 'finish'], ['wav_stream_abort', 'abort'],
  ]) {
    ipcMain.handle(channel, async (_, args) => {
      try {
        // A new take needs Audio Lab (a paid add-on); one under way can always finish.
        if (method === 'begin' && !audioLabUsable()) return { success: false, error: 'Audio Lab is not unlocked on this computer.' };
        wavStreams ??= createWavStreamStore(path.join(app.getPath('userData'), 'project-assets'));
        return { success: true, ...(await wavStreams[method](args && typeof args === 'object' ? args : {})) };
      } catch (err) {
        return { success: false, error: err?.message || String(err) };
      }
    });
  }

  // --- My loops (electron/user-loops-store.cjs) ---
  // Loops saved from the live looper, shared by every project. The renderer
  // names a loop only by the id the store issued; the folder is fixed here.
  let userLoopsStore = null;
  const userLoops = () => {
    if (!userLoopsStore) userLoopsStore = createUserLoopsStore(path.join(app.getPath('userData'), 'My Loops'));
    return userLoopsStore;
  };
  for (const [channel, method] of [
    ['user_loops_list', 'list'], ['user_loops_save', 'save'], ['user_loops_read', 'read'],
    ['user_loops_rename', 'rename'], ['user_loops_delete', 'remove'],
  ]) {
    ipcMain.handle(channel, async (_, args) => {
      try {
        // Saving or renaming a loop needs Audio Lab (a paid add-on); listing, reading and deleting do not.
        if ((method === 'save' || method === 'rename') && !audioLabUsable()) return { success: false, error: 'Audio Lab is not unlocked on this computer.' };
        const result = userLoops()[method](args && typeof args === 'object' ? args : {});
        return method === 'list' ? { success: true, loops: result } : { success: true, ...result };
      } catch (err) {
        return { success: false, error: err?.message || String(err) };
      }
    });
  }

  ipcMain.handle('js_source_open', (_event, args = {}) => jsSourceHost.open(args));
  ipcMain.handle('js_source_close', (_event, args = {}) => jsSourceHost.close(args?.id));
  ipcMain.handle('js_source_paint', (_event, args = {}) => jsSourceHost.setPainting(args?.id, args?.paint));
  ipcMain.handle('js_source_params', (_event, args = {}) => jsSourceHost.setParams(args?.id, args?.values));
  ipcMain.handle('js_source_audio', (_event, args = {}) => jsSourceHost.setAudio(args?.fields));
  ipcMain.handle('js_source_status', () => jsSourceHost.status());
  ipcMain.handle('js_source_thumbnail', (_event, args = {}) => jsSourceHost.thumbnail(args));
  ipcMain.handle('js_source_trial', (_event, args = {}) => jsSourceHost.trial(args));
  // Render to video: the pages on the render's clock, a frame at a time.
  ipcMain.handle('js_source_render_clock', (_event, args = {}) => jsSourceHost.setRenderClock(args));
  ipcMain.handle('js_source_step', (_event, args = {}) => jsSourceHost.step(args));
  ipcMain.on('ghost-js:stepped', (event, n) => jsSourceHost.noteStepped(event.sender, n));
  ipcMain.on('ghost-js:report', (event, report) => jsSourceHost.noteReport(event.sender, report));
  ipcMain.handle('js_source_midi', (_event, args = {}) => jsSourceHost.setMidi(args?.events));
  ipcMain.handle('js_source_keys', (_event, args = {}) => jsSourceHost.sendKeys(args?.id, args?.events));
  ipcMain.handle('js_source_resume', (_event, args = {}) => jsSourceHost.resume(args?.id));
  ipcMain.on('ghost-js:drew', (event, tick) => jsSourceHost.noteDrew(event.sender, tick));
  ipcMain.handle('js_source_message', (_event, args = {}) => jsSourceHost.message(args));
  // Public sketches from the p5.js Web Editor. The renderer passes only a
  // username and a sketch id; the URLs are built in p5-editor-import.cjs.
  const p5EditorImport = require('../p5-editor-import.cjs');
  ipcMain.handle('p5_editor_list_sketches', (_event, args = {}) => p5EditorImport.listSketches(args?.username));
  ipcMain.handle('p5_editor_get_sketch', (_event, args = {}) => p5EditorImport.getSketch(args?.username, args?.id));
}

module.exports = { register };
