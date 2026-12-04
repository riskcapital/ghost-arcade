import { describe, expect, it, beforeEach, vi } from 'vitest';
import { get, writable } from 'svelte/store';

vi.mock('./layers', () => ({ selectedLayerId: writable<string | null>(null) }));
import {
  clearMappingPointSelection,
  mappingMeshGroup,
  mappingPointSelection,
  selectMappingPoint,
  toggleMeshPointInGroup,
} from './mappingPointSelection';
import { meshPointsMovedBy } from '../utils/mappingNudge';

describe('mesh point group (Shift-click)', () => {
  beforeEach(() => clearMappingPointSelection());

  it('Shift-click adds to the point selected before it', () => {
    selectMappingPoint({ kind: 'mesh', layerId: 'a', row: 1, col: 1 });
    toggleMeshPointInGroup('a', 1, 2);
    expect(get(mappingMeshGroup)).toEqual([{ row: 1, col: 1 }, { row: 1, col: 2 }]);
    expect(get(mappingPointSelection)).toEqual({ kind: 'mesh', layerId: 'a', row: 1, col: 2 });
  });

  it('pressing a grouped point keeps the group; another point or a tangent lets go', () => {
    selectMappingPoint({ kind: 'mesh', layerId: 'a', row: 0, col: 0 });
    toggleMeshPointInGroup('a', 0, 1);
    selectMappingPoint({ kind: 'mesh', layerId: 'a', row: 0, col: 0 });
    expect(get(mappingMeshGroup)).toHaveLength(2);
    selectMappingPoint({ kind: 'mesh', layerId: 'a', row: 0, col: 0, tangent: 'right' });
    expect(get(mappingMeshGroup)).toEqual([]);
  });

  it('Shift-click on a grouped point takes it out', () => {
    selectMappingPoint({ kind: 'mesh', layerId: 'a', row: 0, col: 0 });
    toggleMeshPointInGroup('a', 0, 1);
    toggleMeshPointInGroup('a', 0, 2);
    toggleMeshPointInGroup('a', 0, 1);
    expect(get(mappingMeshGroup)).toEqual([{ row: 0, col: 0 }, { row: 0, col: 2 }]);
    expect(get(mappingPointSelection)).toMatchObject({ row: 0, col: 2 });
  });
});

describe('meshPointsMovedBy', () => {
  const grid = [
    [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 0 }],
    [{ x: 0, y: 1 }, { x: 0.5, y: 1 }, { x: 1, y: 1 }],
  ];

  it('moves only the listed points, by the same canvas offset', () => {
    const corners = { topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 }, bottomRight: { x: 1, y: 0 }, bottomLeft: { x: 0, y: 0 } };
    const out = meshPointsMovedBy(grid, corners, [{ row: 0, col: 1 }, { row: 1, col: 1 }], { x: 0.1, y: 0 })!;
    expect(out[0][1].x).toBeCloseTo(0.6);
    expect(out[1][1].x).toBeCloseTo(0.6);
    expect(out[0][0]).toEqual(grid[0][0]);
    expect(grid[0][1].x).toBe(0.5);
  });

  it('maps the move through a half-size quad', () => {
    const corners = { topLeft: { x: 0, y: 0.5 }, topRight: { x: 0.5, y: 0.5 }, bottomRight: { x: 0.5, y: 0 }, bottomLeft: { x: 0, y: 0 } };
    const out = meshPointsMovedBy(grid, corners, [{ row: 0, col: 1 }], { x: 0.1, y: 0 })!;
    expect(out[0][1].x).toBeCloseTo(0.7);
  });
});
