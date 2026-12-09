import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { withSecretsResolved, moveSecretsOut } = require('../../../electron/datahub/secrets.cjs');
const { createSecretStore } = require('../../../electron/pjlink-credentials.cjs');

describe('DataHub secrets', () => {
  it('moves a typed MQTT password to the keychain and leaves a reference', () => {
    const stored = new Map<string, string>();
    const [feed] = moveSecretsOut([{ id: 'site', type: 'mqtt:client', config: { password: 'hunter2' } }], (n: string, v: string) => (stored.set(n, v), true));
    expect(feed.config.password).toBe('${secret:site-password}');
    expect(stored.get('site-password')).toBe('hunter2');
  });

  it('keeps the plain value when the keychain refuses, and leaves references alone', () => {
    const [kept] = moveSecretsOut([{ id: 's', type: 'mqtt:client', config: { password: 'pw' } }], () => false);
    expect(kept.config.password).toBe('pw');
    const [ref] = moveSecretsOut([{ id: 's', type: 'mqtt:client', config: { password: '${secret:x}' } }], () => { throw new Error('not called'); });
    expect(ref.config.password).toBe('${secret:x}');
  });

  it('resolves references anywhere in the config, unknown ones to empty', () => {
    const [feed] = withSecretsResolved(
      [{ id: 'a', type: 'http:json', config: { url: 'https://x/?k=${secret:key}', headers: { A: 'Bearer ${secret:tok}', B: '${secret:none}' } } }],
      (n: string) => ({ key: 'K', tok: 'T' } as Record<string, string>)[n],
    );
    expect(feed.config.url).toBe('https://x/?k=K');
    expect(feed.config.headers).toEqual({ A: 'Bearer T', B: '' });
  });

  it('stores encrypted on disk and lists names only', () => {
    const files = new Map<string, string>();
    const fs = {
      readFileSync: (f: string) => { if (!files.has(f)) throw new Error('none'); return files.get(f)!; },
      writeFileSync: (f: string, body: string) => { files.set(f, body); },
      renameSync: (a: string, b: string) => { files.set(b, files.get(a)!); files.delete(a); },
      mkdirSync: () => {},
    };
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`enc:${s}`),
      decryptString: (b: Buffer) => b.toString().slice(4),
    };
    const store = createSecretStore({ safeStorage, dir: '/d', fs, fileName: 'datahub-secrets.json' });
    expect(store.set('token', 'abc').ok).toBe(true);
    expect(store.names()).toEqual(['token']);
    expect(store.get('token')).toBe('abc');
    expect([...files.values()].join('')).not.toContain('"abc"');
  });
});
