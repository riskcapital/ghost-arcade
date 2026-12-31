import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * window.open from the editor used to attach the preload to any URL whose
 * text contained "mode=webgpu-display", so an outside page could get the
 * whole electronAPI. The URL now has to be the editor's own page.
 */

const require = createRequire(import.meta.url);
const electronDir = join(process.cwd(), 'electron');
const { appPageMode, isSameAppPage, isInAppNavigation } = require(join(electronDir, 'app-page-url.cjs'));
const mainSource = readFileSync(join(electronDir, 'main.js'), 'utf8');

const packaged = 'file:///Applications/Ghost%20Arcade.app/Contents/Resources/app.asar/dist/index.html';
const dev = 'http://localhost:1420/';

describe('app page URLs', () => {
  it('reads the mode of the editor page only', () => {
    expect(appPageMode(`${packaged}?mode=webgpu-display`, packaged)).toBe('webgpu-display');
    expect(appPageMode(`${dev}?mode=slice-display&sliceId=a`, dev)).toBe('slice-display');
    expect(appPageMode('https://evil.example/?mode=webgpu-display', packaged)).toBeNull();
    expect(appPageMode('https://evil.example/?mode=webgpu-display', dev)).toBeNull();
    expect(appPageMode('http://localhost:1421/?mode=webgpu-display', dev)).toBeNull();
    expect(appPageMode('file:///tmp/evil.html?mode=webgpu-display', packaged)).toBeNull();
    expect(appPageMode(`http://user:pw@localhost:1420/?mode=webgpu-display`, dev)).toBeNull();
    expect(appPageMode('not a url', dev)).toBeNull();
  });

  it('keeps navigation inside the app', () => {
    expect(isInAppNavigation(`${packaged}?mode=stage-3d`, packaged)).toBe(true);
    expect(isInAppNavigation('http://localhost:1420/src/x', dev)).toBe(true);
    expect(isInAppNavigation('https://ghostarcade.live/', packaged)).toBe(false);
    expect(isInAppNavigation('file:///etc/passwd', packaged)).toBe(false);
    expect(isInAppNavigation('javascript:alert(1)', dev)).toBe(false);
    expect(isSameAppPage(packaged, 'ghost-js://abc/index.html')).toBe(false);
  });

  it('is what main.js uses for the output and slice windows', () => {
    const start = mainSource.indexOf('mainWindow.webContents.setWindowOpenHandler(');
    const handler = mainSource.slice(start, start + 600);
    expect(handler).toContain('appPageMode(details.url');
    expect(handler).not.toContain("details.url.includes('mode=");
    expect(mainSource).toContain("app.on('web-contents-created'");
  });
});
