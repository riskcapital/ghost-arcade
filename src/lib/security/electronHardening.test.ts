import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAiKeyVault, resetAiKeyVaultForTests, storeAiKeys, aiKeyVaultActive, emptyAiKeys } from '../stores/aiKeyVault';
import { mainProcessSource } from '../testing/mainProcessSource';

/**
 * W1-4 hardening: every window sandboxed, a Content-Security-Policy on the
 * app's pages, sketch pages served from ghost-page:// so they keep their own
 * policy, and AI keys kept by the main process in safeStorage.
 */

const require = createRequire(import.meta.url);
const root = process.cwd();
const electronDir = join(root, 'electron');
const { createSketchPages } = require(join(electronDir, 'sketch-pages.cjs'));
const { createAiKeyStore } = require(join(electronDir, 'ai-keys.cjs'));
const mainSource = mainProcessSource();
const preloadSource = readFileSync(join(electronDir, 'preload.cjs'), 'utf8');

function cspOf(file: string): Map<string, string[]> {
  const html = readFileSync(join(root, file), 'utf8');
  const match = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  expect(match, `${file} has a CSP meta`).not.toBeNull();
  const directives = new Map<string, string[]>();
  for (const part of match![1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives.set(name, values);
  }
  return directives;
}

describe('BrowserWindow sandbox', () => {
  it('sandboxes every window the main process opens', () => {
    const at = [...mainSource.matchAll(/contextIsolation: true/g)].map((m) => m.index ?? 0);
    expect(at.length).toBeGreaterThan(8);
    for (const i of at) expect(mainSource.slice(i - 80, i + 80)).toMatch(/sandbox: true/);
    expect(mainSource).not.toMatch(/sandbox:\s*false/);
  });

  it('keeps the preload to modules a sandboxed preload has', () => {
    const required = [...preloadSource.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
    expect(new Set(required)).toEqual(new Set(['electron']));
  });
});

describe('Content-Security-Policy', () => {
  for (const file of ['index.html', 'output.html']) {
    it(`${file} allows no remote or inline script`, () => {
      const csp = cspOf(file);
      const script = csp.get('script-src') ?? [];
      expect(script).toContain("'self'");
      expect(script).not.toContain("'unsafe-inline'");
      expect(script.some((s) => /^https?:|^\*$|^data:|^blob:/.test(s))).toBe(false);
      expect(csp.get('object-src')).toEqual(["'none'"]);
      const html = readFileSync(join(root, file), 'utf8');
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    });
  }

  it('output.html allows no eval at all', () => {
    expect(cspOf('output.html').get('script-src')).toEqual(["'self'"]);
  });

  it('lets the editor frame sketch pages from ghost-page:', () => {
    const csp = cspOf('index.html');
    expect(csp.get('frame-src')).toContain('ghost-page:');
    for (const scheme of ['ghost-asset:', 'blob:', 'data:']) expect(csp.get('img-src')).toContain(scheme);
  });

  it('lets the editor reach every https service the renderer calls', () => {
    const connect = cspOf('index.html').get('connect-src') ?? [];
    for (const origin of [
      'https://api.anthropic.com',
      'https://generativelanguage.googleapis.com',
      'https://api.lumalabs.ai',
      'https://agents.lumalabs.ai',
      'https://ghostarcade.live',
      'https://api.github.com',
      'https://lrclib.net',
      'https://storage.googleapis.com',
    ]) expect(connect).toContain(origin);
  });
});

describe('sketch pages', () => {
  it('serves a page by id and forgets it when dropped', async () => {
    const pages = createSketchPages();
    const id = pages.put('<p>hi</p>', 1);
    const url = `ghost-page://page/${id}/index.html`;
    const response = pages.respond(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/text\/html/);
    expect(await response.text()).toBe('<p>hi</p>');
    pages.drop(id, 2); // not the owner
    expect(pages.respond(url).status).toBe(200);
    pages.drop(id, 1);
    expect(pages.respond(url).status).toBe(404);
  });

  it('refuses addresses that are not a page', () => {
    const pages = createSketchPages();
    const id = pages.put('x', 1);
    for (const url of [`ghost-page://other/${id}/index.html`, `ghost-page://page/${id}/../x`, 'ghost-page://page/zz/index.html', 'nonsense']) {
      expect(pages.respond(url).status).toBe(404);
    }
  });

  it('drops a window\'s pages with it and caps how many it holds', () => {
    const pages = createSketchPages({ maxPerOwner: 2 });
    const a = pages.put('a', 1);
    pages.put('b', 1);
    pages.put('c', 1);
    pages.put('other', 2);
    expect(pages.respond(`ghost-page://page/${a}/index.html`).status).toBe(404);
    expect(pages.size()).toBe(3);
    pages.dropOwner(1);
    expect(pages.size()).toBe(1);
  });
});

function fakeSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text: string) => Buffer.from(`sealed:${text}`).reverse(),
    decryptString: (buf: Buffer) => Buffer.from(buf).reverse().toString().replace(/^sealed:/, ''),
  };
}

describe('AI key store (main)', () => {
  const dirs: string[] = [];
  const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ga-aikeys-')); dirs.push(d); return d; };
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('keeps keys encrypted on disk and reads them back', () => {
    const dir = tempDir();
    const store = createAiKeyStore({ safeStorage: fakeSafeStorage(), dir });
    expect(store.set({ claudeApiKey: 'sk-ant-secret', geminiApiKey: 'AIza-secret' }).ok).toBe(true);
    const disk = readFileSync(join(dir, 'ai-keys.json'), 'utf8');
    expect(disk).not.toContain('secret');
    const again = createAiKeyStore({ safeStorage: fakeSafeStorage(), dir });
    expect(again.get()).toEqual({ ok: true, available: true, keys: { claudeApiKey: 'sk-ant-secret', geminiApiKey: 'AIza-secret', lumaApiKey: '' } });
    again.set({ claudeApiKey: '' });
    expect(again.get().keys.claudeApiKey).toBe('');
    expect(again.get().keys.geminiApiKey).toBe('AIza-secret');
  });

  it('writes nothing without encryption', () => {
    const dir = tempDir();
    const store = createAiKeyStore({ safeStorage: fakeSafeStorage(false), dir });
    expect(store.get().available).toBe(false);
    expect(store.set({ claudeApiKey: 'x' }).ok).toBe(false);
    expect(existsSync(join(dir, 'ai-keys.json'))).toBe(false);
  });

  it('refuses values that are not text', () => {
    const store = createAiKeyStore({ safeStorage: fakeSafeStorage(), dir: tempDir() });
    expect(store.set({ claudeApiKey: 42 }).ok).toBe(false);
    expect(store.set(null).ok).toBe(false);
  });
});

describe('AI key vault (renderer)', () => {
  afterEach(() => resetAiKeyVaultForTests(undefined));

  function stubHost(store: ReturnType<typeof createAiKeyStore>) {
    const calls: string[] = [];
    return {
      calls,
      host: {
        invoke: async (command: string, args?: unknown) => {
          calls.push(command);
          if (command === 'ai_keys_get') return store.get();
          if (command === 'ai_keys_set') return store.set(args);
          throw new Error(`unexpected ${command}`);
        },
      },
    };
  }

  it('moves local keys into the vault once, without overwriting ones it has', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ga-aivault-'));
    try {
      const store = createAiKeyStore({ safeStorage: fakeSafeStorage(), dir });
      store.set({ geminiApiKey: 'vault-gemini' });
      const { host } = stubHost(store);
      resetAiKeyVaultForTests(host);
      const keys = await openAiKeyVault({ ...emptyAiKeys(), claudeApiKey: 'local-claude', geminiApiKey: 'local-gemini' });
      expect(keys).toEqual({ claudeApiKey: 'local-claude', geminiApiKey: 'vault-gemini', lumaApiKey: '' });
      expect(aiKeyVaultActive()).toBe(true);
      expect(store.get().keys.claudeApiKey).toBe('local-claude');
      expect(await storeAiKeys({ lumaApiKey: 'luma' })).toBe(true);
      expect(store.get().keys.lumaApiKey).toBe('luma');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stays local when there is no vault or no encryption', async () => {
    resetAiKeyVaultForTests(null);
    expect(await openAiKeyVault(emptyAiKeys())).toBeNull();
    expect(aiKeyVaultActive()).toBe(false);
    const store = createAiKeyStore({ safeStorage: fakeSafeStorage(false), dir: join(tmpdir(), 'ga-never-written') });
    resetAiKeyVaultForTests(stubHost(store).host);
    expect(await openAiKeyVault({ ...emptyAiKeys(), claudeApiKey: 'k' })).toBeNull();
    expect(await storeAiKeys({ claudeApiKey: 'k' })).toBe(false);
  });
});
