import { describe, expect, it } from 'vitest';
import { deriveDefaults } from '$lib/renderer/gpuShaderTypes';
import { forgeSculptureParamSchema, forgeSculptureParams, sculptureFieldKeys } from './forgeSculpture';

const producer = (params: Record<string, unknown>, rowOf?: (s: string) => number) =>
  (forgeSculptureParams(params, rowOf).forge.producers as Record<string, unknown>[])[0];

describe('Data Sculpture params', () => {
  it('defaults to a held helix of demo strands', () => {
    const p = producer(deriveDefaults(forgeSculptureParamSchema));
    expect(p.kind).toBe('sculpture');
    expect(p.form).toBe(3);
    expect(p.hold).toBe(1);
    expect(p.rows).toEqual([-1, -1, -1]);
    expect(p.accent).toBe(-1);
    expect(p.labels).toBe(false);
  });

  it('resolves strands to DataHub history rows, Off drops one, Demo is -1', () => {
    const rows = { 'data:weather.windSpeed': 8, 'data:weather.temperature': 13 } as Record<string, number>;
    const p = producer({ field1: 'data:weather.windSpeed', field2: '', field3: 'data:weather.temperature', field4: 'off' }, (s) => rows[s] ?? -1);
    expect(p.rows).toEqual([8, -1, 13]);
    expect(sculptureFieldKeys({ field1: 'off' })).toEqual(['', '', '', '']);
  });

  it('maps styles, peaks and the custom palette (0-255 panel colours)', () => {
    const p = producer({ style: 'ribbons', accent: 'pearls', palette: 'custom', c1: [255, 0, 0], labels: true, decimals: '2' });
    expect(p.style).toBe(2);
    expect(p.accent).toBe(1);
    expect((p.palette as number[][])[0]).toEqual([1, 0, 0]);
    expect(p.labels).toBe(true);
    expect(p.decimals).toBe(2);
  });

  it('keeps the look steady as the particle count changes', () => {
    const few = producer({ count: '150000' });
    const many = producer({ count: '1500000' });
    expect((few.brightness as number) > (many.brightness as number)).toBe(true);
  });
});
