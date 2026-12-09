/**
 * GPU layer settings as Timeline values (`gpu:<key>`).
 *
 * Sliders, angles and toggles are numbers and booleans already. The rest
 * go on a line as a number and back:
 *   select  the option's index, on a stepped line
 *   color   0xRRGGBB, on a color line (stored on the layer as [r, g, b], 0-255)
 * A slider that rebuilds the shader's simulation (`resets`: particle count,
 * columns, rows) moves in steps, so a line does not rebuild it every frame.
 * A DataHub field picker is a choice among the feeds of the moment, so it
 * stays off the Timeline.
 */
import { getShaderDef } from '../renderer/gpuShaderCatalog';
import type { ParamControl } from '../renderer/gpuShaderTypes';

export function gpuControl(shaderId: string | undefined, key: string): ParamControl | undefined {
  if (!shaderId) return undefined;
  return getShaderDef(shaderId)?.paramSchema.find((p) => p.key === key);
}

const byte = (v: unknown) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));

export function packRgb(rgb: unknown): number | undefined {
  if (!Array.isArray(rgb) || rgb.length < 3) return undefined;
  return (byte(rgb[0]) << 16) | (byte(rgb[1]) << 8) | byte(rgb[2]);
}

export function unpackRgb(value: number | boolean): [number, number, number] {
  const n = Math.max(0, Math.min(0xffffff, Math.round(Number(value) || 0)));
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A stored GPU setting as its Timeline value, or undefined when it has none. */
export function gpuLineValue(control: ParamControl | undefined, stored: unknown): number | boolean | undefined {
  if (control?.kind === 'select') {
    const i = control.options.findIndex((o) => o.value === String(stored ?? control.default));
    return i >= 0 ? i : Math.max(0, control.options.findIndex((o) => o.value === control.default));
  }
  if (control?.kind === 'color') return packRgb(stored ?? control.default);
  return typeof stored === 'number' || typeof stored === 'boolean' ? stored : undefined;
}

/** A Timeline value as the GPU setting to store. */
export function gpuStoredValue(control: ParamControl | undefined, value: number | boolean): unknown {
  if (control?.kind === 'select') {
    const i = Math.max(0, Math.min(control.options.length - 1, Math.round(Number(value) || 0)));
    return control.options[i]?.value ?? control.default;
  }
  if (control?.kind === 'color') return unpackRgb(value);
  if (control?.kind === 'toggle') return typeof value === 'boolean' ? value : Number(value) >= 0.5;
  return value;
}
