/**
 * What a controller (MIDI, OSC, DMX, keyboard, show control) writes into an
 * SVG layer's settings for a `map:svg:<field>` or `vj:<row>:svg:<field>`
 * path. Paths arrive from loaded mapping files and other machines as well as
 * from Learn, so only a field the layer has (or the param schema names) of
 * the matching kind is written: a path can never replace the artwork itself
 * or its Auto settings.
 */
import type { SVGContent } from '../types';
import { matchControlKey } from '../control/controlPaths';
import { SVG_AUTOMATABLE_PARAM_MAP } from './svgParamSchema';

const SCHEMA_KEYS: Record<string, true> = Object.fromEntries([...SVG_AUTOMATABLE_PARAM_MAP.keys()].map((key) => [key, true]));
const NEVER_WRITTEN = new Set(['svgSource', 'paramAuto']);

export interface SvgControlInput {
  mode: 'absolute' | 'toggle' | 'relative';
  discreteValues?: readonly string[];
}

/** The settings patch a control value makes, or null when it names nothing writable. */
export function svgControlPatch(
  content: Partial<SVGContent> | null | undefined,
  name: string,
  value: number,
  input: SvgControlInput,
): Partial<SVGContent> | null {
  if (!content || !name) return null;
  const key = matchControlKey(name, content, SCHEMA_KEYS);
  if (NEVER_WRITTEN.has(key)) return null;
  const current = (content as Record<string, unknown>)[key];
  if (input.mode === 'toggle') {
    return typeof current === 'boolean' ? { [key]: !current } as Partial<SVGContent> : null;
  }
  if (input.discreteValues && input.discreteValues.length > 0) {
    if (typeof current !== 'string' || !Number.isFinite(value)) return null;
    const index = Math.max(0, Math.min(input.discreteValues.length - 1, Math.round(value)));
    return { [key]: input.discreteValues[index] } as Partial<SVGContent>;
  }
  if (!Number.isFinite(value)) return null;
  if (typeof current !== 'number' && !SVG_AUTOMATABLE_PARAM_MAP.has(key)) return null;
  return { [key]: value } as Partial<SVGContent>;
}
