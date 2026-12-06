'use strict';

// The render core's commands, passed through to the broker.
// Registered from electron/main.js (registerIpcHandlers); everything this file
// uses from main.js arrives on ctx (see createIpcContext there).

const { app, BrowserWindow, ipcMain, screen } = require('electron');

function register(ctx) {
  const { detachNativeEditorPreview, isWin, jsSourceHost, nativeRendererBroker,
    nativeRendererCommandNames, outputOnEditorDisplay, physicalOutputWindowArgs,
    shouldRestoreEditorFocus } = ctx;
  // Live state, read and set through main.js: ctx.mainWindow

  for (const cmd of nativeRendererCommandNames()) {
    ipcMain.handle(cmd, async (_event, args = {}) => {
      if (cmd === 'native_renderer_set_output_window' && process.platform === 'darwin') {
        // The core activates its own process to raise the output window,
        // which takes the menu bar from the editor (see output-focus.cjs).
        const focused = BrowserWindow.getFocusedWindow();
        const result = await nativeRendererBroker.invokeFromRenderer(cmd, args);
        const config = args?.config ?? args;
        const editor = ctx.mainWindow && !ctx.mainWindow.isDestroyed() ? ctx.mainWindow : null;
        if (editor && focused && !focused.isDestroyed() && shouldRestoreEditorFocus({
          platform: process.platform,
          config,
          editorWasFocused: true,
          sameDisplay: outputOnEditorDisplay(screen, editor.getBounds(), config),
        })) {
          setTimeout(() => {
            if (focused.isDestroyed()) return;
            app.focus({ steal: true });
            focused.focus();
          }, 60);
        }
        return result;
      }
      if (cmd !== 'native_renderer_start') {
        if (cmd === 'native_renderer_stop') {
          detachNativeEditorPreview('native-renderer-stop');
          // Their frames have nowhere to go; the sync reopens them on restart.
          jsSourceHost.closeAll();
        }
        if (cmd === 'native_renderer_set_output_window' && isWin) {
          // DIP display bounds become physical pixels here, where every
          // display's scale is known (see output-window-placement.js).
          return nativeRendererBroker.invokeFromRenderer(cmd, physicalOutputWindowArgs(args,
            (rect) => screen.dipToScreenRect(null, rect)));
        }
        return nativeRendererBroker.invokeFromRenderer(cmd, args);
      }
      const startArgs = args && typeof args === 'object' ? { ...args } : {};
      const config = startArgs.config && typeof startArgs.config === 'object'
        ? { ...startArgs.config }
        : {};
      const wantsEditorPreviewWindowPresenter =
        config.editor_preview_window_presenter === true ||
        startArgs.editor_preview_window_presenter === true;
      if (wantsEditorPreviewWindowPresenter && ctx.mainWindow && !ctx.mainWindow.isDestroyed() && !config.editor_parent_window_handle_hex) {
        try {
          const handle = ctx.mainWindow.getNativeWindowHandle();
          if (Buffer.isBuffer(handle) && handle.length > 0) {
            config.editor_parent_window_handle_hex = handle.toString('hex');
            config.editor_parent_window_handle_platform =
              process.platform === 'darwin' ? 'appkit-nsview'
                : process.platform === 'win32' ? 'win32-hwnd'
                  : process.platform;
          }
        } catch (err) {
          console.warn('[NativeRenderer] failed to read main window native handle:', err?.message || err);
        }
      }
      return nativeRendererBroker.invokeFromRenderer(cmd, { ...startArgs, config });
    });
  }
}

module.exports = { register };
