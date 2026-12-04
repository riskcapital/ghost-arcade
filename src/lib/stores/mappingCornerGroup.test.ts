import { describe, expect, it, beforeEach, vi } from 'vitest';
import { get, writable } from 'svelte/store';

vi.mock('./layers', () => ({ selectedLayerId: writable<string | null>(null) }));
import {
  clearMappingPointSelection,
  mappingCornerGroup,
  mappingPointSelection,
  selectMappingPoint,
  toggleCornerInGroup,
} from './mappingPointSelection';

describe('corner group (Shift-click)', () => {
  beforeEach(() => clearMappingPointSelection());

  it('Shift-click adds to the corner selected before it', () => {
    selectMappingPoint({ kind: 'corner', layerId: 'a', corner: 'topLeft' });
    toggleCornerInGroup('a', 'topRight');
    expect(get(mappingCornerGroup).sort()).toEqual(['topLeft', 'topRight']);
    expect(get(mappingPointSelection)).toEqual({ kind: 'corner', layerId: 'a', corner: 'topRight' });
  });

  it('pressing a grouped corner keeps the group; pressing another lets go', () => {
    selectMappingPoint({ kind: 'corner', layerId: 'a', corner: 'topLeft' });
    toggleCornerInGroup('a', 'topRight');
    selectMappingPoint({ kind: 'corner', layerId: 'a', corner: 'topLeft' });
    expect(get(mappingCornerGroup)).toHaveLength(2);
    selectMappingPoint({ kind: 'corner', layerId: 'a', corner: 'bottomLeft' });
    expect(get(mappingCornerGroup)).toEqual([]);
  });

  it('Shift-click on a grouped corner takes it out', () => {
    selectMappingPoint({ kind: 'corner', layerId: 'a', corner: 'topLeft' });
    toggleCornerInGroup('a', 'topRight');
    toggleCornerInGroup('a', 'bottomRight');
    toggleCornerInGroup('a', 'topRight');
    expect(get(mappingCornerGroup).sort()).toEqual(['bottomRight', 'topLeft']);
  });
});
