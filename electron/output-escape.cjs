'use strict';
/**
 * Esc on a focused output window (a Screen, or the Live Output's page window)
 * closes it, as Esc does on the render core's own output window
 * (native-renderer main.rs). The page's own Esc only left browser
 * fullscreen, and these windows are placed fullscreen by Electron, so Esc
 * did nothing and a fullscreen output could not be left from the keyboard.
 * Only a bare Esc: with a modifier it stays the page's.
 */
function closeOutputOnEscape(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    if (input.alt || input.control || input.meta || input.shift) return;
    event.preventDefault();
    if (!win.isDestroyed()) win.close();
  });
}

module.exports = { closeOutputOnEscape };
