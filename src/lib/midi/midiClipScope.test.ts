import { describe, expect, it, vi } from 'vitest';
import { clipNameById, clipScopeAllows, clipSettingRow, playingClipIdFor } from './midiClipScope';
import { mergeMappings, parseMappingFile, serializeMappingFile } from './mappingFile';
import type { MidiMapping } from './midiTypes';

const state = (aId: string | null, bId: string | null = null) => ({
  layerStates: [{ activeClip: null }, { activeClip: aId ? { id: aId } : null }],
  bankBLayerStates: [{ activeClip: null }, { activeClip: bId ? { id: bId } : null }],
  clipGrid: [[null, { id: 'c1', name: 'Tunnel' }], [{ id: 'c2', name: 'Grid' }]],
  bankBClipGrid: [[{ id: 'c9', name: 'B clip' }]],
}) as any;

const mapping = (path: string, clipId?: string): MidiMapping => ({
  id: Math.random().toString(36), channel: 0, type: 'cc', number: 1, path, min: 0, max: 1, step: 0, mode: 'absolute', label: path,
  ...(clipId ? { clipId } : {}),
});

describe('clip-scoped mappings', () => {
  it('finds the row a clip setting acts on, on either deck', () => {
    expect(clipSettingRow('vj:1:shader:speed')).toEqual({ bank: 'A', row: 1 });
    expect(clipSettingRow('vj-b:0:svg:extrudedepth')).toEqual({ bank: 'B', row: 0 });
    expect(clipSettingRow('vj:1:opacity')).toBeNull();
    expect(clipSettingRow('map:layer:opacity')).toBeNull();
  });

  it('a mapping tied to a clip acts only while that clip plays on its row', () => {
    const m = mapping('vj:1:shader:speed', 'c1');
    expect(clipScopeAllows(m, state('c1'))).toBe(true);
    expect(clipScopeAllows(m, state('c2'))).toBe(false);
    expect(clipScopeAllows(m, state(null))).toBe(false);
    expect(clipScopeAllows(mapping('vj:1:shader:speed'), state('c2'))).toBe(true);
    expect(clipScopeAllows(mapping('vj-b:1:shader:speed', 'c9'), state('c1', 'c9'))).toBe(true);
  });

  it('a clip id on a non-clip path never blocks it', () => {
    expect(clipScopeAllows(mapping('vj:1:opacity', 'c1'), state('c2'))).toBe(true);
  });

  it('knows the playing clip and clip names', () => {
    expect(playingClipIdFor('vj:1:js:density', state('c1'))).toBe('c1');
    expect(clipNameById(state(null), 'c2')).toBe('Grid');
    expect(clipNameById(state(null), 'c9')).toBe('B clip');
    expect(clipNameById(state(null), 'nope')).toBeNull();
  });

  it('loading a mapping file keeps one mapping per path per clip', () => {
    const a = mapping('vj:0:shader:speed', 'c1');
    const b = mapping('vj:0:shader:speed', 'c2');
    const merged = mergeMappings([a, b], [{ ...mapping('vj:0:shader:speed', 'c1'), number: 9 }]);
    expect(merged.filter((m) => m.clipId === 'c1').map((m) => m.number)).toEqual([9]);
    expect(merged.some((m) => m.clipId === 'c2')).toBe(true);
  });

  it('a saved mapping file keeps each mapping\'s clip', () => {
    let n = 0;
    const text = serializeMappingFile([mapping('vj:0:shader:speed', 'c1'), mapping('vj:0:shader:speed')]);
    const parsed = parseMappingFile(text, () => `id-${n++}`);
    expect(parsed.mappings.map((m) => m.clipId)).toEqual(['c1', undefined]);
  });
});

describe('MIDI learn with "this clip only"', () => {
  it('ties the learned mapping to the playing clip and keeps other clips\' mappings', async () => {
    vi.resetModules();
    const { midiStore, setLearnClipResolver } = await import('./midiStore');
    const { get } = await import('svelte/store');
    midiStore.clearAllMappings();
    let playing = 'c1';
    setLearnClipResolver(() => playing);
    midiStore.setLearnToClip(true);
    const learn = (n: number) => {
      midiStore.startLearn('vj:0:shader:speed', 'Speed', 0, 1, 0, 'absolute');
      midiStore.completeLearn(0, 'cc', n);
    };
    learn(1);
    playing = 'c2';
    learn(2);
    const maps = get(midiStore).mappings.filter((m) => m.path === 'vj:0:shader:speed');
    expect(maps.map((m) => [m.clipId, m.number])).toEqual([['c1', 1], ['c2', 2]]);
    midiStore.setLearnToClip(false);
  });
});

describe('"this clip only" after a missing file is relinked', () => {
  it('moves mappings to the clip\'s new id and leaves the rest', async () => {
    vi.resetModules();
    const { midiStore, setLearnClipResolver } = await import('./midiStore');
    const { get } = await import('svelte/store');
    midiStore.clearAllMappings();
    let playing = 'old';
    setLearnClipResolver(() => playing);
    midiStore.setLearnToClip(true);
    midiStore.startLearn('vj:0:shader:speed', 'Speed', 0, 1, 0, 'absolute');
    midiStore.completeLearn(0, 'cc', 1);
    playing = 'other';
    midiStore.startLearn('vj:0:shader:speed', 'Speed', 0, 1, 0, 'absolute');
    midiStore.completeLearn(0, 'cc', 2);
    midiStore.remapMappingClips(new Map([['old', 'new']]));
    expect(get(midiStore).mappings.map((m) => [m.number, m.clipId])).toEqual([[1, 'new'], [2, 'other']]);
    midiStore.setLearnToClip(false);
  });
});
