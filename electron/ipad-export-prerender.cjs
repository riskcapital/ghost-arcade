'use strict';
/**
 * Export for iPad, pre-render: main's side.
 *
 * A pre-render is encoded by the native frame encoder and made seamless by
 * the loop maker (video_loop_create); both write into the app's generated
 * video folder (userData/project-assets). The package writer only takes
 * files from its own export temp folder (ipadExportTempDir()), named by a
 * bare file name. This moves a finished pre-render there (cropping it to a
 * Screen's program frame first when asked) and gives back that name.
 *
 * Only files the pre-render made itself can be moved or deleted: directly in
 * the generated video folder and named `ipad-prerender-…` (the renderer
 * names them, src/lib/ipadShow/prerender/plan.ts); in the temp folder only
 * `prerender-….mp4`, which are named here.
 *
 *   ipad_export_prerender_adopt { path, crop?: { x, y, width, height } }
 *     → { tempName, bytes }
 *   ipad_export_prerender_discard { tempName?, path? } → { removed }
 */
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');

const SOURCE_PREFIX = 'ipad-prerender-';
const SOURCE_NAME = /^ipad-prerender-[A-Za-z0-9._-]{1,200}\.mp4$/;
const TEMP_NAME = /^prerender-[a-f0-9]{16}\.mp4$/;

/** The app's generated video folder (where the encoder and the loop maker write). */
function generatedVideoDir(userDataDir) {
  return path.join(userDataDir, 'project-assets');
}

async function realDir(dir) {
  try { return await fs.realpath(dir); } catch { return path.resolve(dir); }
}

/** The pre-render file at `sourcePath`, checked to be one the pre-render made. */
async function prerenderSource(sourcePath, generatedDir) {
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) throw new Error('A pre-render has no file.');
  const name = path.basename(sourcePath);
  if (!SOURCE_NAME.test(name)) throw new Error('That file is not a pre-render.');
  const dir = await realDir(path.dirname(sourcePath));
  if (dir !== (await realDir(generatedDir))) throw new Error('That file is not a pre-render.');
  const file = path.join(dir, name);
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw new Error('That file is not a pre-render.');
  return file;
}

function cropFilter(crop) {
  if (!crop) return null;
  const n = (v, lo) => (Number.isInteger(v) && v >= lo && v <= 16384 ? v : null);
  const x = n(crop.x, 0), y = n(crop.y, 0), w = n(crop.width, 2), h = n(crop.height, 2);
  if (x === null || y === null || w === null || h === null || w % 2 || h % 2) throw new Error('The Screen crop is not a size the encoder takes.');
  return `crop=${w}:${h}:${x}:${y}`;
}

function runFfmpeg(ffmpegPath, args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
    const abort = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => { signal?.removeEventListener('abort', abort); reject(error); });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(Object.assign(new Error('Pre-render cancelled'), { code: 'cancelled' }));
      else if (code === 0) resolve();
      else reject(new Error(`The pre-render could not be cropped: ${stderr.trim().split('\n').pop() || `ffmpeg exited with ${code}`}`));
    });
  });
}

/**
 * Move a finished pre-render into the export temp folder (cropped when
 * `crop` is given, in pixels of the file). Returns its bare name there.
 */
async function adoptPrerender({ sourcePath, crop, generatedDir, tempDir, ffmpegPath, signal }) {
  const source = await prerenderSource(sourcePath, generatedDir);
  const filter = cropFilter(crop);
  await fs.mkdir(tempDir, { recursive: true });
  const tempName = `prerender-${crypto.randomBytes(8).toString('hex')}.mp4`;
  const target = path.join(tempDir, tempName);
  try {
    if (filter) {
      if (!ffmpegPath) throw new Error('FFmpeg is not available to crop the pre-render.');
      await runFfmpeg(ffmpegPath, [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', source,
        '-vf', `${filter},setsar=1`, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '14',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target,
      ], signal);
      await fs.rm(source, { force: true });
    } else {
      try {
        await fs.rename(source, target);
      } catch (error) {
        if (error?.code !== 'EXDEV') throw error;
        await fs.copyFile(source, target);
        await fs.rm(source, { force: true });
      }
    }
  } catch (error) {
    await fs.rm(target, { force: true }).catch(() => {});
    throw error;
  }
  const { size } = await fs.stat(target);
  return { tempName, bytes: size };
}

/** Delete a pre-render: one in the temp folder by name, or an intermediate in the generated folder. */
async function discardPrerender({ tempName, sourcePath, generatedDir, tempDir }) {
  let removed = 0;
  if (typeof tempName === 'string' && TEMP_NAME.test(tempName)) {
    await fs.rm(path.join(tempDir, tempName), { force: true });
    removed++;
  }
  if (typeof sourcePath === 'string' && sourcePath) {
    const file = await prerenderSource(sourcePath, generatedDir).catch(() => null);
    if (file) {
      await fs.rm(file, { force: true });
      removed++;
    }
  }
  return { removed };
}

function register(ctx) {
  const { app, ipcMain } = require('electron');
  const { ipadExportTempDir } = require('./ipad-export.cjs');
  const dirs = () => ({ generatedDir: generatedVideoDir(app.getPath('userData')), tempDir: ipadExportTempDir() });
  ipcMain.handle('ipad_export_prerender_adopt', async (_event, args = {}) =>
    adoptPrerender({ ...dirs(), sourcePath: args.path, crop: args.crop || null, ffmpegPath: ctx.resolveFfmpegPath() }));
  ipcMain.handle('ipad_export_prerender_discard', async (_event, args = {}) =>
    discardPrerender({ ...dirs(), tempName: args.tempName, sourcePath: args.path }));
}

module.exports = { adoptPrerender, discardPrerender, generatedVideoDir, register, SOURCE_PREFIX };
