import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mainProcessSource } from '../testing/mainProcessSource';

/**
 * The CORS-free HTTP proxy (http_fetch and friends) had a host allowlist
 * that logged "Blocked host" and then fetched anyway, unless the host was a
 * private IPv4 literal. It now refuses every host that is not listed.
 */

const require = createRequire(import.meta.url);
const electronDir = join(process.cwd(), 'electron');
const mainSource = mainProcessSource();

function mainHandler(name: string): string {
  const start = mainSource.indexOf(`ipcMain.handle('${name}'`);
  expect(start, `${name} handler not found`).toBeGreaterThan(-1);
  const next = mainSource.indexOf('ipcMain.handle(', start + 1);
  return mainSource.slice(start, next === -1 ? undefined : next);
}

describe('hosts the HTTP proxy may reach', () => {
  const { validateProxyUrl, fetchAllowed, readBodyCapped } = require(join(electronDir, 'proxy-url.cjs'));

  it('refuses a host that is not on the list', () => {
    for (const url of [
      'https://example.com/collect',
      'https://evil-ghostarcade.live/api',
      'https://ghostarcade.live.example.com/api',
      'http://192.168.1.1/admin',
      'http://10.0.0.5:8080/',
      'http://169.254.169.254/latest/meta-data/',
      'http://8.8.8.8/',
      'http://[::1]:9000/',
      'http://0.0.0.0/',
    ]) {
      expect(() => validateProxyUrl(url), url).toThrow();
    }
  });

  it('refuses anything that is not http or https', () => {
    expect(() => validateProxyUrl('file:///etc/passwd')).toThrow();
    expect(() => validateProxyUrl('ftp://ghostarcade.live/x')).toThrow();
    expect(() => validateProxyUrl('not a url')).toThrow();
  });

  it('allows the hosts the app calls', () => {
    for (const url of [
      // Director chat and support (src/lib/director/DirectorClient.ts)
      'https://ghostarcade.live/api/director/chat',
      'https://ghostarcade.live/api/director/support',
      // Luma video generation and its finished-video download (src/lib/api/ai-client.ts)
      'https://api.lumalabs.ai/dream-machine/v1/generations',
      'https://storage.cdn-luma.com/dream_machine/abc/video.mp4',
    ]) {
      expect(() => validateProxyUrl(url), url).not.toThrow();
    }
  });

  it('allows a local Director server only in an unpackaged build', () => {
    expect(() => validateProxyUrl('http://localhost:3000/api/director/chat')).toThrow();
    expect(() => validateProxyUrl('http://127.0.0.1:3000/x')).toThrow();
    expect(() => validateProxyUrl('http://localhost:3000/api/director/chat', { allowLocal: true })).not.toThrow();
  });

  function fakeFetch(routes: Record<string, { status: number; location?: string }>) {
    const calls: Array<{ url: string; init: any }> = [];
    const impl = async (url: string, init: any) => {
      calls.push({ url, init });
      const r = routes[url];
      if (!r) throw new Error(`unexpected fetch ${url}`);
      return new Response(r.location ? null : 'ok', { status: r.status, headers: r.location ? { location: r.location } : {} });
    };
    return { impl, calls };
  }

  it('checks every redirect hop against the list', async () => {
    const off = fakeFetch({ 'https://api.lumalabs.ai/x': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' } });
    await expect(fetchAllowed('https://api.lumalabs.ai/x', {}, { fetchImpl: off.impl })).rejects.toThrow(/not allowed/);
    expect(off.calls).toHaveLength(1);
    expect(off.calls[0].init.redirect).toBe('manual');

    const on = fakeFetch({
      'https://api.lumalabs.ai/x': { status: 302, location: 'https://storage.cdn-luma.com/v.mp4' },
      'https://storage.cdn-luma.com/v.mp4': { status: 200 },
    });
    const resp = await fetchAllowed('https://api.lumalabs.ai/x', { headers: { Authorization: 'Bearer k', Accept: '*/*' } }, { fetchImpl: on.impl });
    expect(resp.status).toBe(200);
    // The key is not sent on to the CDN.
    expect(on.calls[1].init.headers).toEqual({ Accept: '*/*' });
  });

  it('stops after a few redirects', async () => {
    const loop = fakeFetch({ 'https://ghostarcade.live/a': { status: 301, location: '/a' } });
    await expect(fetchAllowed('https://ghostarcade.live/a', {}, { fetchImpl: loop.impl })).rejects.toThrow(/Too many redirects/);
  });

  it('refuses a body once it passes the cap', async () => {
    await expect(readBodyCapped(new Response(new Uint8Array(2048)), 1024)).rejects.toThrow(/too large/);
    expect((await readBodyCapped(new Response(new Uint8Array(512)), 1024)).length).toBe(512);
  });

  it('fetches through the checked helper in every proxy handler', () => {
    for (const name of ['http_fetch', 'http_fetch_stream', 'http_fetch_binary', 'http_put_binary']) {
      const handler = mainHandler(name);
      expect(handler, name).toContain('fetchAllowed(url,');
      expect(handler, name).not.toContain('await fetch(');
    }
    expect(mainSource).toContain('allowLocal: !app.isPackaged');
    expect(mainSource).toContain("require('../proxy-url.cjs')");
    expect(mainSource).not.toContain('function validateProxyUrl');
  });
});
