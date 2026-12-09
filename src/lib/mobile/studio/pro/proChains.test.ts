import { describe, expect, it } from 'vitest';
import { applyChain, parseChains, saveChain, MAX_SAVED_CHAINS } from './proChains';
import type { EffectChain } from '../model';

const chain: EffectChain = [
  { id: 'a', type: 'bloom', params: { intensity: 2 }, enabled: true, opacity: 0.5 },
  { id: 'b', type: 'vignette', params: {}, enabled: false },
];

describe('saved effect chains', () => {
  it('saves a chain under a name, newest first, replacing one of the same name', () => {
    let list = saveChain([], 'Warm', chain);
    list = saveChain(list, 'Cold', chain.slice(0, 1));
    list = saveChain(list, 'warm', chain.slice(1));
    expect(list.map((c) => c.name)).toEqual(['warm', 'Cold']);
    expect(list[0].effects).toEqual([{ type: 'vignette', params: {}, enabled: false }]);
    expect(saveChain(list, '   ', chain)).toBe(list);
    expect(saveChain(list, 'Empty', [])).toBe(list);
  });
  it('keeps at most 32 chains', () => {
    let list = parseChains([]);
    for (let i = 0; i < MAX_SAVED_CHAINS + 5; i++) list = saveChain(list, `Chain ${i}`, chain);
    expect(list).toHaveLength(MAX_SAVED_CHAINS);
    expect(list[0].name).toBe(`Chain ${MAX_SAVED_CHAINS + 4}`);
  });
  it('adds a saved chain after the current one or replaces it, with new ids, up to eight', () => {
    const [saved] = saveChain([], 'Two', chain);
    let n = 0;
    const id = () => `new-${n++}`;
    const added = applyChain(chain, saved, 'add', id);
    expect(added.map((e) => e.id)).toEqual(['a', 'b', 'new-0', 'new-1']);
    expect(added[2]).toMatchObject({ type: 'bloom', opacity: 0.5, params: { intensity: 2 } });
    expect(applyChain(chain, saved, 'replace', id).map((e) => e.type)).toEqual(['bloom', 'vignette']);
    const long = Array.from({ length: 7 }, (_, i) => ({ ...chain[0], id: `x${i}` }));
    expect(applyChain(long, saved, 'add', id)).toHaveLength(8);
  });
  it('reads back only sound chains of effects this build has', () => {
    const list = parseChains([
      { name: 'Good', effects: [{ type: 'bloom', params: { intensity: 1, bad: 'x' }, enabled: true, opacity: 3 }, { type: 'noSuchEffect', params: {} }] },
      { name: '', effects: [{ type: 'bloom' }] },
      { name: 'Unknown only', effects: [{ type: 'noSuchEffect' }] },
      'junk',
    ]);
    expect(list).toEqual([{ name: 'Good', effects: [{ type: 'bloom', params: { intensity: 1 }, enabled: true, opacity: 1 }] }]);
    expect(parseChains(null)).toEqual([]);
  });
});
