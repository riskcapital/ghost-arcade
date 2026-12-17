import { describe, expect, it } from 'vitest';
import { normalizeOnsetSource, onsetSourceFromKey, onsetSourceKey } from './stemOnsetRuntime';

describe('stem onset sources and signals', () => {
  it('reads and writes the source choice, falling back to the audio input', () => {
    for (const s of [{ kind: 'input' }, { kind: 'master' }, { kind: 'band', index: 2 }, { kind: 'link', id: '0123456789abcdef' }] as const) {
      expect(onsetSourceFromKey(onsetSourceKey(s))).toEqual(s);
    }
    expect(normalizeOnsetSource({ kind: 'band', index: 99 })).toEqual({ kind: 'input' });
    expect(normalizeOnsetSource({ kind: 'link', id: 'nope' })).toEqual({ kind: 'input' });
    expect(normalizeOnsetSource(null)).toEqual({ kind: 'input' });
  });

});
