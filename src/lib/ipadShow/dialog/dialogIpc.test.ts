import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { projectTracks, installTestSavePath, TEMP_NAME } = require('../../../../electron/ipc/ipad-export-dialog.cjs');

// The dialog's helpers in main take only the project's own music files, name
// temp files themselves, and answer the save dialog only in development.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-ipad-dialog-test-'));
afterAll(() => fs.rm(root, { recursive: true, force: true }));

describe('ipad-export-dialog.cjs', () => {
  it('mixes only tracks that are media files of the project', async () => {
    const song = path.join(root, 'show', 'song.wav');
    const other = path.join(root, 'secret.wav');
    await fs.mkdir(path.dirname(song), { recursive: true });
    await fs.writeFile(song, 'RIFF');
    await fs.writeFile(other, 'RIFF');
    const data = { project: { showTimeline: { show: { audioTracks: [{ url: '', assetRef: { originalPath: song, name: 'song.wav' } }] } } } };
    const tracks = projectTracks([
      { path: song, startTime: 2, offset: 1, duration: 30, volume: 0.8 },
      { path: other, startTime: 0, offset: 0, duration: 10, volume: 1 },
      { path: 'relative.wav', duration: 10 },
      { path: song, duration: 0 },
    ], data, path.join(root, 'show'));
    expect(tracks).toEqual([{ path: song, startTime: 2, offset: 1, duration: 30, volume: 0.8 }]);
  });

  it('names temp files itself', () => {
    expect(TEMP_NAME.test('mask-0123456789abcdef.png')).toBe(true);
    expect(TEMP_NAME.test('soundtrack-0123456789abcdef.m4a')).toBe(true);
    expect(TEMP_NAME.test('../mask-0123456789abcdef.png')).toBe(false);
    expect(TEMP_NAME.test('prerender-0123456789abcdef.mp4')).toBe(false);
  });

  it('answers the save dialog with a test path only in development', () => {
    expect(installTestSavePath({ GA_IPAD_EXPORT_SAVE_PATH: '/tmp/x.ghostshow' }, true)).toBe(false);
    expect(installTestSavePath({ GA_IPAD_EXPORT_SAVE_PATH: 'x.ghostshow' }, false)).toBe(false);
    expect(installTestSavePath({}, false)).toBe(false);
  });

  it('is registered in main and allowed in the preload', () => {
    const electronDir = path.join(process.cwd(), 'electron');
    expect(readFileSync(path.join(electronDir, 'main.js'), 'utf8')).toMatch(/IPC_REGISTRARS = \[[^\]]*'ipad-export-dialog'/);
    const preload = readFileSync(path.join(electronDir, 'preload.cjs'), 'utf8');
    for (const name of ['ipad_export_temp_write', 'ipad_export_soundtrack', 'ipad_export_temp_discard', 'ipad_export_reveal']) expect(preload).toContain(`'${name}'`);
  });
});
