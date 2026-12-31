import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { exportProjectPackage, unpackProjectPackage } = require('../../../electron/project-package.cjs');
const { prepareProjectMediaForOpen } = require('../../../electron/project-media.cjs');

// A show packed into one .zip opens anywhere: the project at the top, its
// media in Media/, every reference relative.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-package-'));
afterAll(() => fs.rm(root, { recursive: true, force: true }));
const write = async (file: string, text: string) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const systemUnzipOk = (zip: string) => {
  try { execFileSync('unzip', ['-tq', zip], { stdio: 'pipe' }); return true; } catch (e: any) { if (e.code === 'ENOENT') return true; throw new Error(String(e.stdout || e.message)); }
};

async function show() {
  const media = path.join(root, 'source');
  await write(path.join(media, 'clip.mov'), 'video bytes '.repeat(1000));
  await write(path.join(media, 'other', 'clip.mov'), 'a different clip');
  await write(path.join(media, 'logo.png'), 'png');
  await write(path.join(media, 'model', 'robot.gltf'), JSON.stringify({ buffers: [{ uri: 'robot.bin' }] }));
  await write(path.join(media, 'model', 'robot.bin'), 'bin');
  return {
    name: 'Tour',
    layers: [
      { source: { src: '', _assetRef: { originalPath: path.join(media, 'clip.mov') } } },
      { source: { src: '', _assetRef: { originalPath: path.join(media, 'other', 'clip.mov') } } },
      { source: { src: 'file://' + path.join(media, 'logo.png') } },
      { model3dContent: { _assetRef: { originalPath: path.join(media, 'model', 'robot.gltf') } } },
      { source: { _assetRef: { originalPath: path.join(media, 'gone.mov'), name: 'gone.mov' } } },
      { textContent: { fontFamily: '"Bebas Neue", sans-serif' } },
    ],
    vj: { decks: [{ _assetRef: { originalPath: path.join(media, 'clip.mov') } }] },
  };
}

describe('project packages', () => {
  it('packs the project and its media, and opens unpacked in a new place', async () => {
    const data: any = await show();
    const zip = path.join(root, 'out', 'Tour.zip');
    await fs.mkdir(path.dirname(zip), { recursive: true });
    const progress: number[] = [];
    const result = await exportProjectPackage(data, root, zip, { projectName: 'Tour', onProgress: (p: any) => progress.push(p.done / p.total) });
    expect(result.files).toBe(5);
    expect(result.missing).toEqual(['gone.mov']);
    expect(result.fonts).toEqual(['Bebas Neue']);
    expect(progress.at(-1)).toBe(1);
    expect(systemUnzipOk(zip)).toBe(true);
    await expect(fs.stat(zip + '.partial')).rejects.toThrow();

    const elsewhere = path.join(root, 'elsewhere');
    await fs.mkdir(elsewhere);
    const { folder, projectPath } = await unpackProjectPackage(zip, elsewhere);
    expect(projectPath).toBe(path.join(elsewhere, 'Tour', 'Tour.gha'));
    const opened = JSON.parse(await fs.readFile(projectPath, 'utf8'));
    expect(opened.layers[0].source._assetRef).toEqual(expect.objectContaining({ projectPath: './Media/clip.mov' }));
    expect(opened.layers[0].source._assetRef).not.toHaveProperty('originalPath');
    expect(opened.layers[1].source._assetRef.projectPath).toBe('./Media/clip (2).mov');
    expect(opened.layers[3].model3dContent._assetRef.projectPath).toBe('./Media/robot/robot.gltf');
    expect(await fs.readFile(path.join(folder, 'Media', 'robot', 'robot.bin'), 'utf8')).toBe('bin');
    expect(await fs.readFile(path.join(folder, 'Media', 'clip (2).mov'), 'utf8')).toBe('a different clip');
    const media = await prepareProjectMediaForOpen(opened, folder);
    expect(media.missing).toEqual(['gone.mov']);
    // A plain src field stays relative; the editor resolves it against the project folder.
    expect(opened.layers[2].source.src).toBe('./Media/logo.png');
    expect(await fs.readFile(path.join(folder, 'Media', 'logo.png'), 'utf8')).toBe('png');
    // A second unpack beside the first gets its own folder.
    expect((await unpackProjectPackage(zip, elsewhere)).folder).toBe(path.join(elsewhere, 'Tour 2'));
  });

  // A hand-built zip: stored entries, with the file type in the attributes.
  const rawZip = (entries: { name: string; body: string; mode: number }[]) => {
    const { crc32 } = require('node:zlib');
    const parts: Buffer[] = []; const index: Buffer[] = []; let at = 0;
    for (const { name, body, mode } of entries) {
      const n = Buffer.from(name); const b = Buffer.from(body); const crc = crc32(b);
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc, 14);
      head.writeUInt32LE(b.length, 18); head.writeUInt32LE(b.length, 22); head.writeUInt16LE(n.length, 26);
      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE((3 << 8) | 20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt32LE(crc, 16);
      dir.writeUInt32LE(b.length, 20); dir.writeUInt32LE(b.length, 24); dir.writeUInt16LE(n.length, 28);
      dir.writeUInt32LE((mode << 16) >>> 0, 38); dir.writeUInt32LE(at, 42);
      parts.push(head, n, b); index.push(dir, n); at += 30 + n.length + b.length;
    }
    const size = index.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, ...index, end]);
  };

  it('writes nothing outside the new folder, whatever the zip holds', async () => {
    const home = path.join(root, 'home');
    const into = path.join(home, 'Shows');
    await fs.mkdir(into, { recursive: true });
    const kept = path.join(home, 'settings.txt');
    await fs.writeFile(kept, 'mine');
    const project = { name: 'Show.gha', body: '{}', mode: 0o100644 };
    const link = { name: 'Media/clip.mp4', body: '../../../settings.txt', mode: 0o120777 };
    const second = { name: 'Media/clip.mp4', body: 'changed', mode: 0o100644 };
    const cases = {
      'link then file': [project, link, second],
      'only a link': [project, link],
      'a linked folder': [project, { name: 'Media', body: '../..', mode: 0o120777 }, { name: 'Media/settings.txt', body: 'changed', mode: 0o100644 }],
      'the same name twice': [project, second, { ...second, name: 'media/CLIP.mp4' }],
      'a path upwards': [project, { ...second, name: '../../settings.txt' }],
    };
    for (const [name, entries] of Object.entries(cases)) {
      const zip = path.join(root, `${name}.zip`);
      await fs.writeFile(zip, rawZip(entries));
      await expect(unpackProjectPackage(zip, into), name).rejects.toThrow('Could not unpack');
      expect(await fs.readFile(kept, 'utf8'), name).toBe('mine');
      expect(await fs.readdir(into), name).toEqual([]);
    }
    // The same builder with plain files opens: it is the content that is refused.
    const plain = path.join(root, 'Plain.zip');
    await fs.writeFile(plain, rawZip([project, { ...second, mode: 0o100755 }]));
    expect((await unpackProjectPackage(plain, into)).projectPath).toBe(path.join(into, 'Plain', 'Show.gha'));
    // Nothing in it may be run.
    expect((await fs.stat(path.join(into, 'Plain', 'Media', 'clip.mp4'))).mode & 0o111).toBe(0);
  });

  it('writes ZIP64 records that unzip tools and the unpacker read', async () => {
    const data: any = await show();
    const zip = path.join(root, 'zip64', 'Big.zip');
    await fs.mkdir(path.dirname(zip), { recursive: true });
    // Every size and offset past 16 bytes takes the ZIP64 path.
    await exportProjectPackage(data, root, zip, { zip64Threshold: 16 });
    expect(systemUnzipOk(zip)).toBe(true);
    const { folder } = await unpackProjectPackage(zip, path.dirname(zip));
    expect(await fs.readFile(path.join(folder, 'Media', 'clip.mov'), 'utf8')).toBe('video bytes '.repeat(1000));
  });

  it('cancels without leaving a file behind', async () => {
    const data: any = await show();
    const zip = path.join(root, 'cancel', 'Show.zip');
    await fs.mkdir(path.dirname(zip), { recursive: true });
    const controller = new AbortController();
    controller.abort();
    await expect(exportProjectPackage(data, root, zip, { signal: controller.signal })).rejects.toThrow('cancelled');
    expect(await fs.readdir(path.dirname(zip))).toEqual([]);
  });

  it('opens a zip made by hand from a show folder, and refuses one without a project', async () => {
    const folder = path.join(root, 'byhand', 'My Show');
    await write(path.join(folder, 'My Show.gha'), '{}');
    const zip = path.join(root, 'byhand', 'My Show.zip');
    try { execFileSync('zip', ['-rq', zip, 'My Show'], { cwd: path.dirname(folder) }); } catch { return; }
    const target = path.join(root, 'byhand', 'open');
    await fs.mkdir(target);
    expect((await unpackProjectPackage(zip, target)).projectPath).toBe(path.join(target, 'My Show', 'My Show', 'My Show.gha'));
    const empty = path.join(root, 'byhand', 'empty.zip');
    await write(path.join(root, 'byhand', 'notes.txt'), 'x');
    execFileSync('zip', ['-q', empty, 'notes.txt'], { cwd: path.join(root, 'byhand') });
    await expect(unpackProjectPackage(empty, target)).rejects.toThrow('no Ghost Arcade project');
    await expect(fs.stat(path.join(target, 'empty'))).rejects.toThrow();
  });
});
