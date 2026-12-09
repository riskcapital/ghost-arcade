'use strict';
// The only bridge a data script page has: inputs in, numbers or an error out.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ghostData', {
  onInput: (cb) => ipcRenderer.on('data-script-input', (_event, input) => cb(input)),
  result: (values) => ipcRenderer.send('data-script-result', values),
  error: (message) => ipcRenderer.send('data-script-error', String(message)),
});
