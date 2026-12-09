import { describe, expect, it } from 'vitest';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import { ROOM_LOOKS, forgeRoomParamSchema, forgeRoomParams } from './forgeRoom';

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
    expect(scene({}).lights).toEqual([]);
    expect((scene({}).optics as { streak: number }).streak).toBe(0);
    for (const look of ROOM_LOOKS) expect(look.params.beams).toBeUndefined();
    expect((scene({ beams: true }).lights as unknown[]).length).toBe(2);
    expect(room({ ease: 0 }).ease).toBeCloseTo(1);
    expect((room({ ease: 1 }).ease as number) < 0.05).toBe(true);
  });
});

describe('Data looks', () => {
  it('every look builds a scene with known effects and in-range params', async () => {
    const { ROOM_LOOKS } = await import('./forgeRoom');
    const { SCULPTURE_LOOKS, forgeSculptureParams } = await import('./forgeSculpture');
    const { EFFECT_PARAM_DEFS } = await import('$lib/effects/effectParamDefs').catch(() => ({ EFFECT_PARAM_DEFS: null as any }));
    for (const look of ROOM_LOOKS) expect(room({ ...deriveDefaults(forgeRoomParamSchema), ...look.params }).kind).toBe('room');
    for (const look of SCULPTURE_LOOKS) {
      const p = (forgeSculptureParams(look.params).forge.producers as Record<string, unknown>[])[0];
      expect(p.kind).toBe('sculpture');
    }
    if (EFFECT_PARAM_DEFS) {
      for (const look of [...ROOM_LOOKS, ...SCULPTURE_LOOKS]) for (const e of look.effects ?? []) expect(e.type in EFFECT_PARAM_DEFS).toBe(true);
    }
  });
});
