import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
  STAGE_POS_MAX,
  STAGE_POS_MIN,
  STAGE_SCALE_MAX,
  STAGE_SCALE_MIN,
  clampStagePlacePatch,
  resolveStageSelection,
  selectStageInstance,
  stageSelection,
} from './stageSelection';
import type { StageInstance } from '../forge/apparitionStage';

const inst = (id: string, extra: Partial<StageInstance> = {}): StageInstance => ({
  id,
  system: 'forge-orrery',
  params: {},
  place: { position: [0, 0, 0], turn: 0, scale: 1 },
  ...extra,
});

describe('stageSelection & gizmo transform helpers', () => {
  it('prefers the explicitly selected readable object, falling back to first visible', () => {
    const list = [
      inst('a', { hidden: true }),
      inst('b'),
      inst('c'),
    ];
    expect(resolveStageSelection(list, 'c')?.id).toBe('c');
    expect(resolveStageSelection(list, 'missing')?.id).toBe('b');
    expect(resolveStageSelection(list, null)?.id).toBe('b');
    expect(resolveStageSelection([inst('a', { hidden: true })], null)?.id).toBe('a');
    expect(resolveStageSelection([inst('a', { broken: 'bad' })], 'a')).toBeNull();
    expect(resolveStageSelection([], null)).toBeNull();
  });

  it('tracks selected instance per stage layer id', () => {
    selectStageInstance('layer-1', 'obj-2');
    selectStageInstance('layer-2', 'obj-1');
    expect(get(stageSelection)['layer-1']).toBe('obj-2');
    expect(get(stageSelection)['layer-2']).toBe('obj-1');
    selectStageInstance('layer-1', null);
    expect(get(stageSelection)['layer-1']).toBeNull();
  });

  it('clamps Stage position/scale and wraps turn/pitch/roll angles from gizmo drags', () => {
    const base = { position: [1, 0, -1] as [number, number, number], turn: 10, scale: 1 };
    const patch = clampStagePlacePatch(base, {
      positionX: 99,
      positionY: -99,
      rotationY: 200,
      rotationX: -195,
      rotationZ: 540,
      scaleUniform: 12,
    });
    expect(patch).toEqual({
      position: [STAGE_POS_MAX, STAGE_POS_MIN, -1],
      turn: -160,
      pitch: 165,
      roll: -180,
      scale: STAGE_SCALE_MAX,
    });

    const tiny = clampStagePlacePatch(base, { scaleUniform: 0.01 });
    expect(tiny).toEqual({ scale: STAGE_SCALE_MIN });
  });
});
