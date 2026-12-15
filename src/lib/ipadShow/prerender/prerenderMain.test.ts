import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const prerender = require('../../../../electron/ipad-export-prerender.cjs');
const ffmpeg: string = require('ffmpeg-static');

let root: string;
let generatedDir: string;
let tempDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ipad-prerender-test-'));
  generatedDir = prerender.generatedVideoDir(join(root, 'userData'));
  tempDir = join(root, 'export-temp');
  mkdirSync(generatedDir, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function made(name: string, bytes = 'video'): string {
  const file = join(generatedDir, name);
  writeFileSync(file, bytes);
  return file;
}

describe('adoptPrerender', () => {
  it('moves a pre-render into the export temp folder under a bare name', async () => {
    const source = made('ipad-prerender-particles-ab12_2026-12-11T10-00-00-000Z_x1y2z3.mp4', 'loop bytes');
    const result = await prerender.adoptPrerender({ sourcePath: source, generatedDir, tempDir });
    expect(result.tempName).toMatch(/^prerender-[a-f0-9]{16}\.mp4$/);
    expect(result.bytes).toBe(10);
    expect(readFileSync(join(tempDir, result.tempName), 'utf8')).toBe('loop bytes');
    expect(existsSync(source)).toBe(false);
  });

  it('refuses files the pre-render did not make', async () => {
    const userVideo = made('My Render_2026.mp4');
    await expect(prerender.adoptPrerender({ sourcePath: userVideo, generatedDir, tempDir })).rejects.toThrow(/not a pre-render/);
    const elsewhere = join(root, 'ipad-prerender-x.mp4');
    writeFileSync(elsewhere, 'x');
    await expect(prerender.adoptPrerender({ sourcePath: elsewhere, generatedDir, tempDir })).rejects.toThrow(/not a pre-render/);
    await expect(prerender.adoptPrerender({ sourcePath: join(generatedDir, '..', 'ipad-prerender-x.mp4'), generatedDir, tempDir })).rejects.toThrow(/not a pre-render/);
    await expect(prerender.adoptPrerender({ sourcePath: 'ipad-prerender-x.mp4', generatedDir, tempDir })).rejects.toThrow(/no file/);
    expect(existsSync(userVideo)).toBe(true);
    expect(existsSync(elsewhere)).toBe(true);
  });

  it('crops a Show video to the Screen\'s program frame', async () => {
    const source = join(generatedDir, 'ipad-prerender-show-1.mp4');
    // Left half red, right half blue.
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=128x72:d=1:r=30',
      '-f', 'lavfi', '-i', 'color=blue:s=128x72:d=1:r=30', '-filter_complex', '[0][1]hstack', '-pix_fmt', 'yuv420p', source]);
    const result = await prerender.adoptPrerender({ sourcePath: source, generatedDir, tempDir, ffmpegPath: ffmpeg, crop: { x: 128, y: 0, width: 128, height: 72 } });
    const out = join(tempDir, result.tempName);
    const px = execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    expect(px.length).toBe(128 * 72 * 3);
    const mid = (36 * 128 + 64) * 3;
    expect(px[mid + 2]).toBeGreaterThan(200); // blue
    expect(px[mid]).toBeLessThan(40);
    expect(existsSync(source)).toBe(false);
  });

  it('refuses an odd or impossible crop', async () => {
    const source = made('ipad-prerender-show-2.mp4');
    await expect(prerender.adoptPrerender({ sourcePath: source, generatedDir, tempDir, ffmpegPath: ffmpeg, crop: { x: 0, y: 0, width: 101, height: 72 } }))
      .rejects.toThrow(/crop/);
    expect(existsSync(source)).toBe(true);
  });
});

describe('discardPrerender', () => {
  it('deletes a pre-render by temp name or generated path, nothing else', async () => {
    const source = made('ipad-prerender-a.mp4');
    const user = made('holiday.mp4');
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(join(tempDir, 'prerender-0123456789abcdef.mp4'), 'x');
    writeFileSync(join(tempDir, 'soundtrack.m4a'), 'x');
    expect(await prerender.discardPrerender({ tempName: 'prerender-0123456789abcdef.mp4', sourcePath: source, generatedDir, tempDir })).toEqual({ removed: 2 });
    expect(await prerender.discardPrerender({ tempName: 'soundtrack.m4a', sourcePath: user, generatedDir, tempDir })).toEqual({ removed: 0 });
    expect(await prerender.discardPrerender({ tempName: '../x/prerender-0123456789abcdef.mp4', generatedDir, tempDir })).toEqual({ removed: 0 });
    expect(existsSync(source)).toBe(false);
    expect(existsSync(user)).toBe(true);
    expect(existsSync(join(tempDir, 'soundtrack.m4a'))).toBe(true);
  });
});

describe('IPC wiring', () => {
  it('is registered from main and allowed by the preload', () => {
    const main = readFileSync(join(process.cwd(), 'electron', 'main.js'), 'utf8');
    const preload = readFileSync(join(process.cwd(), 'electron', 'preload.cjs'), 'utf8');
    expect(main).toContain("'ipad-export-prerender'");
    expect(readFileSync(join(process.cwd(), 'electron', 'ipc', 'ipad-export-prerender.cjs'), 'utf8')).toContain("ipcMain.handle('ipad_export_prerender_adopt'");
    for (const name of ['ipad_export_prerender_adopt', 'ipad_export_prerender_discard', 'video_loop_create', 'mp4_frame_encoder_render_frame']) {
      expect(preload).toContain(`'${name}'`);
    }
  });
});
