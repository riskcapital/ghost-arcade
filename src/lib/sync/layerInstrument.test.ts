import { describe, expect, it } from 'vitest';
import { layerInstrument, readInstrumentParam } from './layerInstrument';
import { getShaderDef } from '$lib/renderer/gpuShaderCatalog';

const schema = (id: string) => getShaderDef(id)?.paramSchema;

describe('Touch Stage instruments, said per layer (sidecar M0)', () => {
  it('a new Glass & Liquid layer (type apparition) is a liquid pad, as an old one (type gpu) was', () => {
    for (const type of ['apparition', 'gpu']) {
      const i = layerInstrument({ id: 'g', type, gpuLayerContent: { shaderId: 'forge-matter', params: {} } } as never, schema);
      expect(i.kind).toBe('liquid');
      expect(i.params.length).toBeGreaterThan(0);
      expect(i.params.length).toBeLessThanOrEqual(12);
      for (const p of i.params) expect(p.max).toBeGreaterThan(p.min);
    }
  });

  it('names the other pads, and the signal pad for everything else', () => {
    expect(layerInstrument({ id: 'a', type: 'lightpainting' } as never, schema).kind).toBe('neon');
    expect(layerInstrument({ id: 'b', type: 'splat' } as never, schema).kind).toBe('splat');
    expect(layerInstrument({ id: 'c', type: 'gpu', gpuLayerContent: { shaderId: '3d-smoke' } } as never, schema).kind).toBe('smoke');
    expect(layerInstrument({ id: 'd', type: 'media' } as never, schema)).toEqual({ version: 1, kind: 'bus', params: [] });
  });

  it("carries the layer's own values", () => {
    const def = getShaderDef('forge-matter')!;
    const slider = def.paramSchema.find((c) => c.kind === 'slider')!;
    const i = layerInstrument({ id: 'g', type: 'apparition', gpuLayerContent: { shaderId: 'forge-matter', params: { [slider.key]: (slider as { max: number }).max } } } as never, schema);
    expect(i.params.find((p) => p.key === slider.key)!.value).toBe((slider as { max: number }).max);
  });

  it('an iPad may move only an advertised control, inside its range', () => {
    const def = getShaderDef('forge-matter')!;
    const slider = def.paramSchema.find((c) => c.kind === 'slider')! as { key: string; min: number; max: number };
    const layer = { id: 'g', type: 'apparition', gpuLayerContent: { shaderId: 'forge-matter', params: {} } } as never;
    expect(readInstrumentParam(layer, schema, slider.key, slider.max + 100)).toEqual({ key: slider.key, value: slider.max });
    expect(readInstrumentParam(layer, schema, slider.key, slider.min - 100)).toEqual({ key: slider.key, value: slider.min });
    expect(readInstrumentParam(layer, schema, 'not-a-control', 1)).toBeNull();
    expect(readInstrumentParam(layer, schema, slider.key, Number.NaN)).toBeNull();
    expect(readInstrumentParam({ id: 'm', type: 'media' } as never, schema, slider.key, 1)).toBeNull();
    expect(readInstrumentParam(undefined, schema, slider.key, 1)).toBeNull();
  });
});
