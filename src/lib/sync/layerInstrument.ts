/**
 * What a linked iPad's Touch Stage can play on each layer, said per layer in the sync
 * (`layer.instrument`), so the iPad does not have to know every layer kind and shader id:
 *   kind    the pad (smoke, ink, liquid, splat, neon, world, or bus for the generic signal pad);
 *   params  the layer's own controls a pad may move (key, label, range, value), at most twelve.
 * An iPad that does not read it falls back to its own list; one that does always has the signal pad.
 */
import type { Layer } from '$lib/types';
import { hasShaderContent } from '$lib/types';
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';

export type InstrumentKind = 'smoke' | 'ink' | 'liquid' | 'splat' | 'neon' | 'world' | 'bus';
export type InstrumentParam = { key: string; label: string; min: number; max: number; value: number };
export type LayerInstrument = { version: 1; kind: InstrumentKind; params: InstrumentParam[] };

const SMOKE = new Set(['3d-smoke']);
const MAX_PARAMS = 12;

export function layerInstrument(layer: Layer, schemaOf: (shaderId: string) => ParamControl[] | undefined): LayerInstrument {
  const shader = String(layer.gpuLayerContent?.shaderId ?? '').trim().toLowerCase();
  const shaded = hasShaderContent(layer.type);
  const kind: InstrumentKind =
    shaded && SMOKE.has(shader) ? 'smoke'
      : shaded && shader === 'ink-cloud' ? 'ink'
        : shaded && shader === 'forge-matter' ? 'liquid'
          : layer.type === 'splat' ? 'splat'
            : layer.type === 'lightpainting' ? 'neon'
              : (layer as { source?: { effectSource?: { interactiveScene?: unknown } } }).source?.effectSource?.interactiveScene ? 'world'
                : 'bus';
  const params: InstrumentParam[] = [];
  if (shaded && shader) {
    const values = (layer.gpuLayerContent?.params ?? {}) as Record<string, unknown>;
    for (const c of schemaOf(shader) ?? []) {
      if (c.kind !== 'slider' || params.length >= MAX_PARAMS) continue;
      const v = Number(values[c.key]);
      params.push({ key: c.key, label: c.label.slice(0, 60), min: c.min, max: c.max, value: Number.isFinite(v) ? v : c.default });
    }
  }
  return { version: 1, kind, params };
}

/**
 * A linked iPad moving one of a layer's advertised controls (`instrument_param`): the key must be one
 * the layer's instrument lists, the value is clamped to its range. Null when the layer or key is not.
 */
export function readInstrumentParam(layer: Layer | undefined, schemaOf: (shaderId: string) => ParamControl[] | undefined, key: unknown, value: unknown): { key: string; value: number } | null {
  if (!layer || typeof key !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) return null;
  const p = layerInstrument(layer, schemaOf).params.find((x) => x.key === key);
  if (!p) return null;
  const lo = Math.min(p.min, p.max), hi = Math.max(p.min, p.max);
  return { key, value: Math.min(hi, Math.max(lo, value)) };
}
