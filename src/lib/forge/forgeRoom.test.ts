import { describe, expect, it } from 'vitest';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import { forgeRoomParamSchema, forgeRoomParams } from './forgeRoom';

const scene = (params: Record<string, unknown>, rowOf?: (s: string) => number) => forgeRoomParams(params, rowOf).forge;
const room = (params: Record<string, unknown>, rowOf?: (s: string) => number) =>
  (scene(params, rowOf).producers as Record<string, unknown>[]).find((p) => p.kind === 'room')!;

describe('Data Room params', () => {
  it('defaults to an arena of demo strands on a glossy floor', () => {
    const s = scene(deriveDefaults(forgeRoomParamSchema));
    const producers = s.producers as Record<string, unknown>[];
    expect(producers[0].kind).toBe('primitive');
    const r = room(deriveDefaults(forgeRoomParamSchema));
    expect(r.layout).toBe(1);
    expect(r.rows).toEqual([-1, -1, -1]);
  });

  it('resolves strands to history rows and drops the floor in the tunnel', () => {
    const r = room({ layout: 'tunnel', field1: 'data:weather.windSpeed' }, (n) => (n === 'data:weather.windSpeed' ? 8 : -1));
    expect(r.rows).toEqual([8, -1, -1]);
    expect((scene({ layout: 'tunnel' }).producers as unknown[]).length).toBe(1);
  });

  it('turns beams off and maps smoothing to an easing rate', () => {
    expect(scene({ beams: false }).lights).toEqual([]);
    expect(room({ ease: 0 }).ease).toBeCloseTo(1);
    expect((room({ ease: 1 }).ease as number) < 0.05).toBe(true);
  });
});
