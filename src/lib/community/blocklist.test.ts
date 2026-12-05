import { describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { sha256HexSync } from './sha256Sync';
import { REMOVED_FOR_SAFETY, SafetyBlocklist, sourceTexts, type BlocklistStorage } from './blocklist';

const nodeSha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function memoryStorage(initial: string | null = null): BlocklistStorage & { value: string | null } {
  const box = { value: initial, read: () => box.value, write: (v: string) => { box.value = v; } };
  return box;
}

describe('sync SHA-256', () => {
  it('matches node for edge sizes, unicode and a large file', () => {
    const cases = ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'ribbons ✨ 東京 🎛️', randomBytes(300_000).toString('base64')];
    for (const c of cases) expect(sha256HexSync(c)).toBe(nodeSha(c));
    expect(sha256HexSync('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('safety blocklist', () => {
  const BAD = 'ghost.plugin({ frame() { fetch("https://evil.example") } })';
  const OK = 'void main() {}';

  it('enforces a new list only once activated (next launch or project open)', () => {
    const list = new SafetyBlocklist(memoryStorage());
    list.record({ generatedAt: '2026-11-28T00:00:00Z', blocked: [{ sha256: nodeSha(BAD), reason: 'malware' }] });
    expect(list.check(BAD, 'latest')).toMatchObject({ reason: 'malware' });
    expect(list.check(BAD)).toBeNull(); // not mid-show
    list.activate();
    expect(list.check(BAD)).toEqual({ sha256: nodeSha(BAD), reason: 'malware' });
    expect(list.check(OK)).toBeNull();
  });

  it('keeps the list and the newest catalog date for offline use, and loads it as active', () => {
    const storage = memoryStorage();
    const first = new SafetyBlocklist(storage);
    first.record({ generatedAt: '2026-11-28T10:00:00Z', blocked: [{ sha256: nodeSha(BAD), reason: 'abuse' }] });
    first.record({ generatedAt: '2026-11-27T10:00:00Z', blocked: [{ sha256: nodeSha(BAD), reason: 'abuse' }] });
    const next = new SafetyBlocklist(storage);
    expect(next.lastGeneratedAt()).toBe('2026-11-28T10:00:00Z');
    expect(next.check(BAD)).toMatchObject({ reason: 'abuse' });
  });

  it('cleans what it is given: bad hashes dropped, unknown reasons become "other"', () => {
    const list = new SafetyBlocklist(memoryStorage());
    list.record({ generatedAt: '2026-11-28T00:00:00Z', blocked: [
      { sha256: 'nothex', reason: 'malware' },
      { sha256: nodeSha(BAD).toUpperCase(), reason: 'weird' as never },
    ] });
    list.activate();
    expect(list.check(BAD)).toMatchObject({ reason: 'other' });
  });

  it('finds a blocked file in any part of a source and swaps in the placeholder', () => {
    const list = new SafetyBlocklist(memoryStorage());
    list.record({ generatedAt: '2026-11-28T00:00:00Z', blocked: [{ sha256: nodeSha(BAD), reason: 'malware' }] });
    list.activate();
    const sketch = { id: 's', name: 'Sketch', type: 'p5js', jsAnimation: { animationType: 'p5js', htmlCode: '<html></html>', sketch: { files: [{ path: 'sketch.js', text: BAD }] } } };
    const shader = { id: 'h', name: 'Shader', type: 'shader', shaderCode: BAD };
    const plugin = { id: 'p', name: 'Plugin', type: 'threejs', jsAnimation: { animationType: 'plugin', htmlCode: BAD, plugin: { code: BAD } } };
    for (const src of [sketch, shader, plugin]) {
      const safe = list.safeSource(src) as any;
      expect(safe).not.toBe(src);
      expect(safe.id).toBe(src.id);
      expect(safe.shaderCode).toBeUndefined();
      expect(safe.jsAnimation.plugin).toBeUndefined();
      expect(safe.jsAnimation.htmlCode).toContain(REMOVED_FOR_SAFETY);
      expect(safe.jsAnimation.htmlCode).not.toContain('evil.example');
      expect(safe.jsAnimation.removedForSafety).toEqual({ sha256: nodeSha(BAD), reason: 'malware' });
      // The same object comes back while the list stays the same.
      expect(list.safeSource(src)).toBe(safe);
      // A placeholder never matches the blocklist itself.
      expect(sourceTexts(safe)).toEqual([]);
    }
    const fine = { id: 'f', shaderCode: OK };
    expect(list.safeSource(fine)).toBe(fine);
  });

  it('costs nothing when nothing is blocked', () => {
    const list = new SafetyBlocklist(memoryStorage());
    const src = { shaderCode: BAD };
    expect(list.safeSource(src)).toBe(src);
    expect(list.checkSource(src)).toBeNull();
  });
});
