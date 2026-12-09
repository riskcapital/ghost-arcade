import { writable } from 'svelte/store';

/**
 * Copied shader settings, so one box's look can be pasted onto another box
 * running the same (or a similar) shader. Holds the values by input name;
 * pasting applies only the inputs the target shader has.
 */
export interface CopiedShaderParams {
  /** The shader's name when copied, for the paste button's tooltip. */
  shaderName: string;
  /** Its source path, to tell an exact match from a partial one. */
  src: string;
  values: Record<string, number | boolean | number[]>;
}

export const copiedShaderParams = writable<CopiedShaderParams | null>(null);

type Value = number | boolean | number[];
const isValue = (v: unknown): v is Value =>
  typeof v === 'number' || typeof v === 'boolean' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));

/** The values to copy: every input that has a plain value (images are left out). */
export function copyableValues(inputNames: string[], values: Record<string, unknown>): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const name of inputNames) {
    const v = values[name];
    if (isValue(v)) out[name] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

/** The copied values the target shader can take, by its input names. */
export function pastableValues(copied: CopiedShaderParams, inputNames: string[]): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const name of inputNames) {
    const v = copied.values[name];
    if (v !== undefined) out[name] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}
