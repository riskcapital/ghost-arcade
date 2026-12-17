// The main process's bundle store, against a disposable library folder.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createApparitionStore } = require('../../../electron/apparition-store.cjs');

const roots: string[] = [];
function library() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apparition-store-'));
  roots.push(root);
  return { root, store: createApparitionStore(root) };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

const files = (tag: string) => ({ manifest: `{"id":"${tag}"}`, mesh: `// ${tag}`, graph: `{"g":"${tag}"}` });

describe('apparition bundle store', () => {
  it('writes the whole bundle and keeps the previous version as a rollback', () => {
    const { root, store } = library();
    store.save('petal-fan', files('a'));
    store.save('petal-fan', { manifest: '{"id":"b"}', mesh: '// b' });
    expect(fs.readFileSync(path.join(root, 'petal-fan', 'mesh.wgsl'), 'utf8')).toBe('// b');
    // graph.json from version a must not survive into version b.
    expect(fs.existsSync(path.join(root, 'petal-fan', 'graph.json'))).toBe(false);
    expect(fs.readFileSync(path.join(root, '.rollback-petal-fan', 'mesh.wgsl'), 'utf8')).toBe('// a');
    expect(store.list().map((b: { id: string }) => b.id)).toEqual(['petal-fan']);
  });

  it('checks every file before touching the installed version', () => {
    const { root, store } = library();
    store.save('petal-fan', files('a'));
    expect(() => store.save('petal-fan', { ...files('b'), field: 'x'.repeat(300 * 1024) })).toThrow(/too large/);
    expect(fs.readFileSync(path.join(root, 'petal-fan', 'mesh.wgsl'), 'utf8')).toBe('// a');
    expect(fs.readdirSync(root).filter((n) => n.startsWith('.stage-'))).toEqual([]);
  });

  it('leaves the installed version intact when a write is interrupted', () => {
    const { root, store } = library();
    store.save('petal-fan', files('a'));
    const write = fs.writeFileSync;
    let calls = 0;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((...args: Parameters<typeof fs.writeFileSync>) => {
      if (++calls === 2) throw new Error('disk full');
      return write(...args);
    });
    expect(() => store.save('petal-fan', files('b'))).toThrow('disk full');
    vi.restoreAllMocks();
    expect(store.read('petal-fan').files.mesh).toBe('// a');
    expect(fs.readdirSync(root).filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('never replaces an existing id when exclusive', () => {
    const { store } = library();
    store.save('petal-fan', files('a'), { exclusive: true });
    expect(() => store.save('petal-fan', files('b'), { exclusive: true })).toThrow(/already exists/);
    expect(store.read('petal-fan').files.mesh).toBe('// a');
  });
});
