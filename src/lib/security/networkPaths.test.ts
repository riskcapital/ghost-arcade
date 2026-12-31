import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { networkHost, settleNetworkHosts, unknownHosts } = require('../../../electron/network-paths.cjs');
const { createPathGrants } = require('../../../electron/path-grants.cjs');
const { createAssetGate } = require('../../../electron/asset-gate.cjs');
const win = (value: unknown) => networkHost(value, 'win32');

describe('which server a path leads to on Windows', () => {
  it('reads every way of writing one', () => {
    for (const value of ['\\\\NAS\\media\\a.png', '//nas/media/a.png', '/\\nas/media/a.png', '\\\\\\nas\\media\\a.png', '\\\\?\\UNC\\nas\\media\\a.png', '\\\\.\\UNC\\nas\\a.png', '\\??\\UNC\\nas\\a.png',
      'file://nas/media/a.png', 'FILE://NAS/media/a.png', 'file:////nas/media/a.png', 'file:\\\\nas\\media\\a.png', 'file://%6eas/media/a.png', 'ghost-asset://localhost//nas/media/a.png', 'ghost-asset://localhost/%5Cnas/media/a.png', '  \\\\nas\\media\\a.png']) {
      expect(win(value), value).toBe('nas');
    }
    expect(win('\\\\?\\GLOBALROOT\\Device\\Mup\\nas\\a.png')).toBe('?');
  });

  it('leaves drives, relative names, web addresses and plain text alone', () => {
    for (const value of ['C:\\Shows\\a.png', 'C:/Shows//a.png', '\\\\?\\C:\\Shows\\a.png', 'file:///C:/Shows/a.png', 'file://localhost/C:/a.png', 'ghost-asset://localhost/C:/a.png', './Media/a.png', 'Media\\a.png', 'https://example.com/a.png',
      '// a comment', '//comment only', '// My shader/v2.fs\nvoid main() {}', 'blob:file:///123', '', null, 5]) {
      expect(win(value), String(value)).toBeNull();
    }
    expect(networkHost('\\\\nas\\media\\a.png', 'darwin')).toBeNull();
  });
});

describe('a show that names a server', () => {
  const show = () => ({ layers: [
    { source: { src: 'file://elsewhere/share/x.png', _assetRef: { name: 'clip.mp4', originalPath: '\\\\elsewhere\\share\\clip.mp4' } } },
    { source: { _assetRef: { originalPath: '\\\\nas\\media\\own.mp4' } }, text: '//elsewhere/lyrics' },
  ] });
  const settle = (data: any, answer: boolean) => {
    const known = new Set(['nas']); const ask = vi.fn(async (_hosts: string[]) => answer);
    return settleNetworkHosts(data, { knows: (h: string) => known.has(h), allow: (h: string) => known.add(h), ask, platform: 'win32' }).then((out: any) => ({ out, ask, known }));
  };

  it('asks about the ones the app does not know, once', async () => {
    const { out, ask, known } = await settle(show(), true);
    expect(ask.mock.calls).toEqual([[['elsewhere']]]);
    expect(out).toEqual(show());
    expect(known.has('elsewhere')).toBe(true);
  });

  it('on no, keeps only the file names, so they can be found again', async () => {
    const { out } = await settle(show(), false);
    expect(out.layers[0].source).toEqual({ src: 'x.png', _assetRef: { name: 'clip.mp4', originalPath: 'clip.mp4' } });
    expect(out.layers[1]).toEqual(show().layers[1]);
  });

  it('asks nothing for known servers, on other systems, or for a device path, which is dropped', async () => {
    expect(unknownHosts(show(), () => true, 'win32').size).toBe(0);
    expect(unknownHosts(show(), () => false, 'darwin').size).toBe(0);
    const { out, ask } = await settle({ a: '\\\\?\\GLOBALROOT\\Device\\Mup\\x\\a.png' }, true);
    expect(ask).not.toHaveBeenCalled();
    expect(out.a).toBe('a.png');
  });
});

describe('file rights on a server', () => {
  it('come from what the person picked, not from what a show names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ghost-net-'));
    const storePath = join(dir, 'grants.json');
    const grants = createPathGrants({ platform: 'win32', storePath });
    const named = { src: '\\\\elsewhere\\share\\a.png' };
    expect(grants.registerProjectData(named, 'C:\\Shows')).toBe(0);
    expect(grants.canRead('\\\\elsewhere\\share\\a.png')).toBe(false);
    grants.registerPickedFile('\\\\NAS\\media\\one.png');
    expect(grants.knowsNetworkHost('nas')).toBe(true);
    expect(grants.registerProjectData({ src: '//nas/media/two.png' }, 'C:\\Shows')).toBe(1);
    expect(grants.canRead('\\\\nas\\media\\two.png')).toBe(true);
    grants.flush();
    // Kept for the next start; and taken over from a store without servers.
    expect(createPathGrants({ platform: 'win32', storePath }).knowsNetworkHost('nas')).toBe(true);
    expect(JSON.parse(readFileSync(storePath, 'utf8')).networkHosts).toEqual(['nas']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('the editor page reaches no unknown server through a file address', () => {
    const gate = createAssetGate({ ownOrigins: ['file://'], mayUseServer: (url: string) => url.startsWith('file://nas/') });
    const page = { origin: 'file://', url: 'file:///C:/app/index.html' };
    let hook: any; let filter: any;
    gate.watch({ onBeforeRequest: (f: any, run: any) => { filter = f; hook = run; }, onBeforeSendHeaders() {} });
    const goes = (url: string) => { let out: any; hook({ url, frame: page }, (r: any) => { out = r; }); return !out.cancel; };
    expect(filter.urls).toContain('file://*/*');
    expect(goes('file:///C:/app/index.html')).toBe(true);
    expect(goes('file://nas/media/a.png')).toBe(true);
    expect(goes('file://elsewhere/share/a.png')).toBe(false);
  });
});
