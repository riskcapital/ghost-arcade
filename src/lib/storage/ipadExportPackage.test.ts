import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openShowPackage } from '../ipadShow/showPackage';
import { readZipEntries, type ByteSource } from '../ipadShow/storedZip';
import { sampleReport, sampleShow } from '../ipadShow/sampleShow';

const require = createRequire(import.meta.url);
const { exportIpadShow, normalizeIpadExportPlan } = require('../../../electron/ipad-export.cjs');

// Export for iPad writes one .ghostshow: manifest first, every file hashed as
// it is written, sources found by main, and no file at all when cancelled.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-ipad-export-test-'));
afterAll(() => fs.rm(root, { recursive: true, force: true }));
const write = async (file: string, data: string | Buffer) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const systemUnzipOk = (zip: string) => {
  try { execFileSync('unzip', ['-tq', zip], { stdio: 'pipe' }); return true; } catch (e: any) { if (e.code === 'ENOENT') return true; throw new Error(String(e.stdout || e.message)); }
};
const sha = (data: Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');
const source = async (file: string): Promise<ByteSource> => new Blob([await fs.readFile(file)]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A project with a clip, a picture and a file that has gone, plus the plan the renderer would send. */
async function fixture(name: string, { clipBytes = 'video bytes '.repeat(500) as string | Buffer } = {}) {
  const dir = path.join(root, name);
  const projectDir = path.join(dir, 'show');
  const tempDir = path.join(dir, 'temp');
  const libraryRoot = path.join(dir, 'app');
  await write(path.join(projectDir, 'footage', 'clip.mov'), clipBytes);
  await write(path.join(projectDir, 'footage', 'logo.png'), PNG);
  await write(path.join(tempDir, 'soundtrack.m4a'), 'aac bytes');
  await write(path.join(libraryRoot, 'ISF', 'Featured-prism.fs'), '/*{"DESCRIPTION":"Prism"}*/ void main(){gl_FragColor=vec4(1.0);}');
  await write(path.join(dir, 'secret.txt'), 'not for the iPad');
  const data = {
    layers: [
      { source: { src: '', _assetRef: { projectPath: './footage/clip.mov', name: 'clip.mov' } } },
      { source: { src: './footage/logo.png' } },
      { source: { _assetRef: { originalPath: path.join(projectDir, 'gone.mov'), name: 'gone.mov' } } },
    ],
  };
  const show: any = sampleShow();
  show.media.push(
    { id: 'clip', kind: 'video', name: 'Wall loop', file: 'media/video/clip.mp4', width: 1920, height: 1080, fps: 30, duration: 8, codec: 'hevc', alpha: 'none' },
    { id: 'logo', kind: 'image', name: 'Logo', file: 'media/image/logo.png', width: 1, height: 1, alpha: false },
  );
  const plan = {
    projectId: 'project-1', name: 'Harbour Hall',
    target: { tier: 'all', output: { sliceId: null, name: 'Main projector', width: 1920, height: 1080 }, fps: 30 },
    requires: ['core', 'program', 'cues'],
    show, report: sampleReport(),
    thumbs: [{ path: 'thumbs/cover.png', data: `data:image/png;base64,${PNG.toString('base64')}` }],
    media: [
      { path: 'media/video/clip.mp4', name: 'Wall loop', source: { project: './footage/clip.mov' }, job: { kind: 'video', need: { width: 1920, height: 1080 } } },
      { path: 'media/image/logo.png', name: 'Logo', source: { project: 'file://' + path.join(projectDir, 'footage', 'logo.png') } },
      { path: 'media/audio/soundtrack.m4a', name: 'Soundtrack', source: { temp: 'soundtrack.m4a' } },
      { path: 'media/video/gone.mp4', name: 'gone.mov', source: { project: path.join(projectDir, 'gone.mov') } },
      // Not a file of the project: a path the renderer made up is never read.
      { path: 'media/image/secret.png', name: 'secret.txt', source: { project: path.join(dir, 'secret.txt') } },
    ],
    shaders: [
      { path: 'shaders/lumen.fs', text: '/*{"DESCRIPTION":"Lumen"}*/ void main(){gl_FragColor=vec4(0.5);}' },
      { path: 'shaders/prism.fs', library: 'ISF/Featured-prism.fs' },
      { path: 'shaders/custom-waves.fs', text: '/*{"DESCRIPTION":"Waves"}*/ void main(){gl_FragColor=vec4(0.2);}' },
    ],
  };
  const cacheDir = path.join(dir, 'cache');
  const conversions: { input: string; job: unknown }[] = [];
  /** Stands in for the media conversion module: copies the source into its cache. */
  const convert = async ({ input, job, onProgress }: any) => {
    conversions.push({ input, job });
    const output = path.join(cacheDir, `${path.basename(input)}.mp4`);
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.copyFile(input, output);
    onProgress?.(0.5);
    return output;
  };
  return { dir, projectDir, tempDir, libraryRoot, data, plan, convert, conversions, outputPath: path.join(dir, 'out', 'Harbour Hall.ghostshow') };
}

async function run(f: Awaited<ReturnType<typeof fixture>>, extra: Record<string, unknown> = {}) {
  await fs.mkdir(path.dirname(f.outputPath), { recursive: true });
  return exportIpadShow(f.plan, {
    data: f.data, projectDir: f.projectDir, tempDir: f.tempDir, libraryRoot: f.libraryRoot,
    outputPath: f.outputPath, appVersion: '2.3.0', convert: f.convert, ...extra,
  });
}

/** Every entry hashed independently of the iPad reader, against the manifest. */
async function checkHashes(file: string) {
  const bytes = await fs.readFile(file);
  const entries = await readZipEntries(new Blob([bytes]));
  const manifest = JSON.parse(bytes.subarray(entries[0].offset, entries[0].offset + entries[0].size).toString('utf8'));
  expect(entries.map((e) => e.name).sort()).toEqual(['manifest.json', ...manifest.files.map((f: any) => f.path)].sort());
  for (const listed of manifest.files) {
    const entry = entries.find((e) => e.name === listed.path)!;
    expect(entry.size, listed.path).toBe(listed.bytes);
    expect(sha(bytes.subarray(entry.offset, entry.offset + entry.size)), listed.path).toBe(listed.sha256);
  }
  return { entries, manifest };
}

describe('Export for iPad package', () => {
  it('writes a package the iPad reader opens, every hash matching', async () => {
    const f = await fixture('full');
    const progress: any[] = [];
    const result = await run(f, { onProgress: (p: any) => progress.push(p) });
    expect(systemUnzipOk(f.outputPath)).toBe(true);
    await expect(fs.stat(f.outputPath + '.partial')).rejects.toThrow();
    expect(result.bytes).toBe((await fs.stat(f.outputPath)).size);

    const { entries, manifest } = await checkHashes(f.outputPath);
    expect(entries.map((e) => e.name)).toEqual([
      'manifest.json', 'show.json', 'report.json', 'thumbs/cover.png',
      'media/video/clip.mp4', 'media/image/logo.png', 'media/audio/soundtrack.m4a',
      'shaders/lumen.fs', 'shaders/prism.fs', 'shaders/custom-waves.fs',
    ]);
    expect(result.files).toBe(entries.length);
    expect(manifest).toMatchObject({
      format: 'ghost-arcade-show-package', version: 1, projectId: 'project-1', name: 'Harbour Hall',
      producer: { app: 'Ghost Arcade Pro', version: '2.3.0' }, target: { tier: 'all', fps: 30 }, show: 'show.json', report: 'report.json',
    });
    expect(manifest.files.find((x: any) => x.path === 'media/video/clip.mp4').type).toBe('video/mp4');

    // The iPad's own reader: manifest first, every file listed, sizes and hashes.
    const opened = await openShowPackage(await source(f.outputPath));
    expect(opened.show.media.map((m) => m.id)).toEqual(expect.arrayContaining(['clip', 'logo', 'prism']));
    // The renderer's items first, then what main could not find.
    expect(opened.report.slice(sampleReport().length).map((r) => [r.code, r.subject])).toEqual([['media.missing', 'gone.mov'], ['media.missing', 'secret.txt']]);
    expect(result.report).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'media.missing', subject: 'secret.txt' })]));

    // The project's own file was converted; the made-up path was never read.
    expect(f.conversions).toEqual([{ input: path.join(f.projectDir, 'footage', 'clip.mov'), job: f.plan.media[0].job }]);
    const shown = (await fs.readFile(f.outputPath)).toString('latin1');
    expect(shown).not.toContain('not for the iPad');

    expect(progress.some((p) => p.phase === 'converting' && p.done === 0.5 && p.item === 'Wall loop')).toBe(true);
    expect(progress.at(-1)).toMatchObject({ phase: 'packing' });
    expect(progress.at(-1).done).toBe(progress.at(-1).total);
  });

  it('writes ZIP64 records that unzip and the iPad reader accept', async () => {
    const f = await fixture('zip64');
    // Every size and offset past 64 bytes takes the ZIP64 path, as a 4 GB+ show would.
    await run(f, { zip64Threshold: 64 });
    const raw = await fs.readFile(f.outputPath);
    expect(raw.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(true); // ZIP64 end record
    expect(systemUnzipOk(f.outputPath)).toBe(true);
    await checkHashes(f.outputPath);
    const opened = await openShowPackage(await source(f.outputPath));
    expect(opened.manifest.files.length).toBe(9);
  });

  it('leaves no file when cancelled half way through packing', async () => {
    const f = await fixture('cancel', { clipBytes: Buffer.alloc(24 << 20, 7) });
    const controller = new AbortController();
    let at = 0;
    const done = run(f, {
      signal: controller.signal,
      onProgress: (p: any) => {
        if (p.phase === 'packing' && p.total && p.done / p.total >= 0.5 && !controller.signal.aborted) { at = p.done / p.total; controller.abort(); }
      },
    });
    await expect(done).rejects.toMatchObject({ code: 'cancelled' });
    expect(at).toBeGreaterThanOrEqual(0.5);
    expect(at).toBeLessThan(1);
    expect(await fs.readdir(path.dirname(f.outputPath))).toEqual([]);
  });

  it('leaves no file when cancelled while converting', async () => {
    const f = await fixture('cancel-convert');
    const controller = new AbortController();
    const convert = async () => { controller.abort(); throw new Error('ffmpeg was stopped'); };
    await expect(run(f, { signal: controller.signal, convert })).rejects.toMatchObject({ code: 'cancelled' });
    expect(await fs.readdir(path.dirname(f.outputPath))).toEqual([]);
  });

  it('leaves out and reports media that cannot be converted', async () => {
    const f = await fixture('unreadable');
    const result = await run(f, { convert: async () => { throw new Error('No decoder.'); } });
    const opened = await openShowPackage(await source(f.outputPath));
    expect(opened.manifest.files.map((x) => x.path)).not.toContain('media/video/clip.mp4');
    expect(opened.show.media.map((m) => m.id)).not.toContain('clip');
    expect(result.report).toEqual(expect.arrayContaining([{ code: 'media.unreadable', category: 'missing', subject: 'Wall loop' }]));
  });

  it('writes show.json from the converted files: real sizes, codecs and extensions', async () => {
    const f = await fixture('converted');
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
    await write(path.join(f.projectDir, 'footage', 'photo.heic'), 'heic bytes');
    f.data.layers.push({ source: { src: './footage/photo.heic' } });
    const show: any = f.plan.show;
    // Planned as JPEG at the output size; the picture has alpha, so it comes back as a small PNG.
    show.media.find((m: any) => m.id === 'logo').file = 'media/image/logo.jpg';
    show.media.find((m: any) => m.id === 'logo').width = 1920;
    // Planned as PNG; the converter makes a JPEG (and names the wrong format: the bytes decide).
    show.media.push({ id: 'photo', kind: 'image', name: 'Photo', file: 'media/image/photo.png', width: 4000, height: 3000, alpha: true });
    show.presets[0].thumb = 'media/image/logo.jpg'; // any reference to a renamed file follows it
    f.plan.media[1] = { path: 'media/image/logo.jpg', name: 'Logo', source: { project: './footage/logo.png' }, job: { kind: 'image' } } as any;
    f.plan.media.push({ path: 'media/image/photo.png', name: 'Photo', source: { project: './footage/photo.heic' }, job: { kind: 'image' } } as any);
    const cache = path.join(f.dir, 'cache');
    await fs.mkdir(cache, { recursive: true });
    const convert = async ({ input }: any) => {
      const name = path.basename(input);
      const output = path.join(cache, `${name}.out`);
      if (name === 'logo.png') { await fs.writeFile(output, PNG); return { outputPath: output, ext: 'png', meta: { width: 1, height: 1, alpha: true, codec: 'png' } }; }
      if (name === 'photo.heic') { await fs.writeFile(output, JPEG); return { outputPath: output, ext: 'png', meta: { width: 2048, height: 1536, alpha: false } }; }
      await fs.copyFile(input, output);
      return { outputPath: output, ext: 'mp4', meta: { width: 960, height: 1080, pictureHeight: 540, fps: 25, duration: 4, codec: 'h264', alpha: 'stacked' } };
    };
    await run(f, { convert });
    expect(systemUnzipOk(f.outputPath)).toBe(true);
    const { entries, manifest } = await checkHashes(f.outputPath);
    const names = entries.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['media/image/logo.png', 'media/image/photo.jpg', 'media/video/clip.mp4']));
    expect(names).not.toContain('media/image/logo.jpg');
    expect(names).not.toContain('media/image/photo.png');
    expect(manifest.files.find((x: any) => x.path === 'media/image/logo.png').type).toBe('image/png');
    expect(manifest.files.find((x: any) => x.path === 'media/image/photo.jpg').type).toBe('image/jpeg');

    const opened = await openShowPackage(await source(f.outputPath));
    const byId = new Map(opened.show.media.map((m: any) => [m.id, m]));
    expect(byId.get('logo')).toMatchObject({ file: 'media/image/logo.png', width: 1, height: 1, alpha: true });
    expect(byId.get('photo')).toMatchObject({ file: 'media/image/photo.jpg', width: 2048, height: 1536, alpha: false });
    expect(byId.get('clip')).toMatchObject({ file: 'media/video/clip.mp4', width: 960, height: 1080, fps: 25, duration: 4, codec: 'h264', alpha: 'stacked' });
    const showJson = JSON.parse((await fs.readFile(f.outputPath)).subarray(entries[1].offset, entries[1].offset + entries[1].size).toString('utf8'));
    expect(showJson.presets[0].thumb).toBe('media/image/logo.png');
    expect(JSON.stringify(showJson)).not.toMatch(/logo\.jpg|photo\.png/);
  });

  it('refuses a plan with paths the iPad cannot take, and temp files outside its folder', async () => {
    const f = await fixture('refuse');
    const bad = (change: (plan: any) => void) => { const plan = structuredClone(f.plan); change(plan); return () => normalizeIpadExportPlan(plan); };
    expect(bad((p) => { p.media[0].path = '../evil.mp4'; })).toThrow();
    expect(bad((p) => { p.media[0].path = 'media/video/Clip.MP4'; })).toThrow();
    expect(bad((p) => { p.thumbs[0].path = 'media/cover.png'; })).toThrow();
    expect(bad((p) => { p.media[1].path = p.media[0].path; })).toThrow('twice');
    expect(bad((p) => { p.media[0].source = { temp: '../show/footage/clip.mov' }; })).toThrow();
    expect(bad((p) => { p.shaders[1].library = 'ISF/../../secret.fs'; })).toThrow();
    expect(bad((p) => { delete p.show; })).toThrow();
    await expect(run(f, { outputPath: path.join(f.dir, 'out', 'Show.zip') })).rejects.toThrow('.ghostshow');
    // A link in the temp folder that leads out of it is not followed.
    await fs.symlink(path.join(f.dir, 'secret.txt'), path.join(f.tempDir, 'linked.m4a'));
    f.plan.media = [{ path: 'media/audio/soundtrack.m4a', name: 'Soundtrack', source: { temp: 'linked.m4a' } }];
    const result = await run(f);
    expect(result.report.at(-1)).toMatchObject({ code: 'media.missing', subject: 'Soundtrack' });
    expect((await fs.readFile(f.outputPath)).toString('latin1')).not.toContain('not for the iPad');
  });
});
