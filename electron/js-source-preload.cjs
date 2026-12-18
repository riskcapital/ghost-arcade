// Preload for the offscreen three.js / p5.js source hosts (js-source-host.js).
//
// The page is user-supplied HTML, so it gets these and nothing else from
// Electron: parameter changes from the editor's sliders, the live audio
// analysis, keys while the user drives the page, and in a render the
// render's clock steps (and its answer when a step is drawn).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ghostHost', {
  onParams: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:params', (_event, values) => callback(values));
  },
  onAudio: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:audio', (_event, values) => callback(values));
  },
  onStep: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:step', (_event, step) => callback(step));
  },
  // Keys from the layer's Drive switch, for pages that ask for the keyboard.
  onKeys: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:keys', (_event, events) => callback(events));
  },
  stepped: (n) => {
    if (Number.isSafeInteger(n)) ipcRenderer.send('ghost-js:stepped', n);
  },
  // Plugins only (js-plugin-page.js): MIDI the manifest asked for, the
  // watchdog's pause, and the runtime's once-a-second frame report.
  onMidi: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:midi', (_event, events) => callback(events));
  },
  onPause: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:pause', () => callback());
  },
  report: (report) => {
    if (!report || typeof report !== 'object') return;
    ipcRenderer.send('ghost-js:report', {
      frames: Number(report.frames) || 0,
      busyMs: Number(report.busyMs) || 0,
      maxMs: Number(report.maxMs) || 0,
      errors: Number(report.errors) || 0,
    });
  },
  // A deck's edits arrive while it runs, and each screen of a stage says
  // which moment it drew, so the screens go to the core together.
  onMessage: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ghost-js:message', (_event, message) => callback(message));
  },
  drew: (tick) => {
    if (Number.isSafeInteger(tick)) ipcRenderer.send('ghost-js:drew', tick);
  },
});
