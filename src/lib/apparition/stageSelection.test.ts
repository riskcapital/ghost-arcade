import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
  STAGE_POS_MAX,
  STAGE_POS_MIN,
  STAGE_SCALE_MAX,
  STAGE_SCALE_MIN,
  clampStagePlacePatch,
  mat3ToStageEuler,
  resolveStageSelection,
  rotateStagePlaceInCameraSpace,
  selectStageInstance,
  stageEulerToMat3,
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

  it('rotates Stage objects in camera space without X/Y/Z inversion even after 180° turns', () => {
    // Round-trip Euler <-> Mat3
    const m = stageEulerToMat3(37, -24, 51);
    const back = mat3ToStageEuler(m);
    expect(back.turn).toBeCloseTo(37, 0);
    expect(back.pitch).toBeCloseTo(-24, 0);
    expect(back.roll).toBeCloseTo(51, 0);

    // Front camera looking down -Z: right=+X, up=+Y, forward=-Z.
    const camBasis = {
      right: [1, 0, 0] as [number, number, number],
      up: [0, 1, 0] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
    };
    const apply = (r: number[], v: [number, number, number]) => [
      r[0] * v[0] + r[3] * v[1] + r[6] * v[2],
      r[1] * v[0] + r[4] * v[1] + r[7] * v[2],
      r[2] * v[0] + r[5] * v[1] + r[8] * v[2],
    ];

    // Even when an object starts turned 180°, dragging DOWN (+pitchDeg) must move
    // its camera-facing side (+Z in world = -Z in local) DOWN (-Y in world).
    const start = { turn: 180, pitch: 0, roll: 0 };
    const pitched = rotateStagePlaceInCameraSpace(start, camBasis, { pitchDeg: 30 });
    const rMat = stageEulerToMat3(pitched.turn, pitched.pitch, pitched.roll);
    const frontPoint = apply(rMat, [0, 0, -1]); // local -Z faces the camera when turn=180
    expect(frontPoint[1]).toBeLessThan(-0.4);

    // Dragging clockwise (+rollDeg) around camera forward moves top (+Y) to the RIGHT (+X).
    const rolled = rotateStagePlaceInCameraSpace({ turn: 0, pitch: 0, roll: 0 }, camBasis, { rollDeg: 30 });
    const topAfterRoll = apply(stageEulerToMat3(rolled.turn, rolled.pitch, rolled.roll), [0, 1, 0]);
    expect(topAfterRoll[0]).toBeGreaterThan(0.4);
  });
});
