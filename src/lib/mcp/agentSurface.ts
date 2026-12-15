/**
 * Pure helpers behind the agent tools (agentTools.ts): how a layer's shader
 * inputs are described to a model, how requested values are checked against
 * those inputs, and which LED patterns an agent may run.
 *
 * Kept free of stores so the rules can be tested without the app. The rules
 * are deliberately strict: an autonomous agent drives these, nobody is
 * watching each call, and a value outside an input's range is refused or
 * clamped here rather than discovered on the projector.
 */
import type { ISFInputDef, MediaSource, WLEDPatternId } from '../types';

export type ShaderValue = number | boolean | number[];

export interface DescribedInput {
  name: string;
  type: ISFInputDef['TYPE'];
  label?: string;
  min?: number;
  max?: number;
  default?: ShaderValue | string;
  value?: ShaderValue;
  /** For `long` inputs with named choices. */
  choices?: Array<{ value: number; label: string }>;
}

/** Inputs an agent can set: not images, audio buffers or events. */
const SETTABLE: ReadonlySet<string> = new Set(['float', 'bool', 'long', 'point2D', 'color']);

export function describeShaderInputs(
  inputs: readonly ISFInputDef[] | undefined,
  values: Record<string, ShaderValue> | undefined,
): DescribedInput[] {
  return (inputs ?? [])
    .filter((i) => SETTABLE.has(i.TYPE))
    .map((i) => {
      const d: DescribedInput = { name: i.NAME, type: i.TYPE };
      if (i.LABEL) d.label = i.LABEL;
      if (typeof i.MIN === 'number') d.min = i.MIN;
      if (typeof i.MAX === 'number') d.max = i.MAX;
      if (i.DEFAULT !== undefined) d.default = i.DEFAULT as ShaderValue | string;
      if (values && i.NAME in values) d.value = values[i.NAME];
      if (i.TYPE === 'long' && Array.isArray(i.VALUES)) {
        d.choices = i.VALUES.map((v, k) => ({ value: v, label: i.LABELS?.[k] ?? String(v) }));
      }
      return d;
    });
}

export interface ValueCheck {
  applied: Record<string, ShaderValue>;
  /** Names that were changed to fit (clamped or snapped). */
  adjusted: string[];
  /** name -> why it was refused. */
  rejected: Record<string, string>;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Checks requested values against a shader's inputs. Unknown names, wrong
 * types and non-finite numbers are refused; numbers outside MIN..MAX are
 * clamped; colours are clamped to 0..1 per channel with alpha defaulting to 1;
 * `long` inputs snap to the nearest allowed value.
 */
export function checkShaderValues(
  inputs: readonly ISFInputDef[] | undefined,
  requested: Record<string, unknown>,
): ValueCheck {
  const byName = new Map((inputs ?? []).map((i) => [i.NAME.toLowerCase(), i]));
  const out: ValueCheck = { applied: {}, adjusted: [], rejected: {} };

  for (const [rawName, raw] of Object.entries(requested ?? {})) {
    const input = byName.get(rawName.toLowerCase());
    if (!input) { out.rejected[rawName] = 'no such input on this layer'; continue; }
    if (!SETTABLE.has(input.TYPE)) { out.rejected[rawName] = `${input.TYPE} inputs cannot be set`; continue; }
    const name = input.NAME;

    switch (input.TYPE) {
      case 'bool': {
        if (typeof raw === 'boolean') out.applied[name] = raw;
        else if (finite(raw)) out.applied[name] = raw > 0.5;
        else out.rejected[name] = 'expected true/false';
        break;
      }
      case 'float': {
        if (!finite(raw)) { out.rejected[name] = 'expected a number'; break; }
        const lo = finite(input.MIN) ? input.MIN : -Infinity;
        const hi = finite(input.MAX) ? input.MAX : Infinity;
        const v = clamp(raw, lo, hi);
        if (v !== raw) out.adjusted.push(name);
        out.applied[name] = v;
        break;
      }
      case 'long': {
        if (!finite(raw)) { out.rejected[name] = 'expected a number'; break; }
        let v = Math.round(raw);
        if (Array.isArray(input.VALUES) && input.VALUES.length) {
          v = input.VALUES.reduce((best, c) => (Math.abs(c - raw) < Math.abs(best - raw) ? c : best), input.VALUES[0]);
        } else {
          v = clamp(v, finite(input.MIN) ? input.MIN : -Infinity, finite(input.MAX) ? input.MAX : Infinity);
        }
        if (v !== raw) out.adjusted.push(name);
        out.applied[name] = v;
        break;
      }
      case 'point2D': {
        if (!Array.isArray(raw) || raw.length < 2 || !finite(raw[0]) || !finite(raw[1])) {
          out.rejected[name] = 'expected [x, y]';
          break;
        }
        const lo = Array.isArray(input.MIN) ? (input.MIN as unknown as number[]) : null;
        const hi = Array.isArray(input.MAX) ? (input.MAX as unknown as number[]) : null;
        const p = [0, 1].map((k) => clamp(raw[k] as number, lo ? lo[k] : -Infinity, hi ? hi[k] : Infinity));
        if (p[0] !== raw[0] || p[1] !== raw[1]) out.adjusted.push(name);
        out.applied[name] = p;
        break;
      }
      case 'color': {
        const rgba = parseColor(raw);
        if (!rgba) { out.rejected[name] = 'expected [r, g, b] or [r, g, b, a] in 0..1, or "#rrggbb"'; break; }
        if (rgba.clamped) out.adjusted.push(name);
        out.applied[name] = rgba.value;
        break;
      }
    }
  }
  return out;
}

/** A colour as 0..1 RGBA from an array or a #rrggbb string. */
export function parseColor(raw: unknown): { value: number[]; clamped: boolean } | null {
  if (typeof raw === 'string') {
    const hex = normalizeHex(raw);
    if (!hex) return null;
    const n = parseInt(hex.slice(1), 16);
    return { value: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1], clamped: false };
  }
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 4 || !raw.every(finite)) return null;
  const v = (raw as number[]).map((c) => clamp(c, 0, 1));
  const clamped = v.some((c, k) => c !== raw[k]);
  if (v.length === 3) v.push(1);
  return { value: v, clamped };
}

export function normalizeHex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  const m = /^#?([0-9a-f]{6})$/.exec(s) ?? /^#?([0-9a-f]{3})$/.exec(s);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h}`;
}

/**
 * LED patterns that flash hard (strobes, random blinks, blackouts, bursts).
 * Agents are refused these outright: full-field flashing faster than about
 * three times a second is a photosensitive-seizure risk, and no agent is in a
 * position to judge a room it cannot see.
 */
export const FLASH_RISK_PATTERNS: ReadonlySet<WLEDPatternId> = new Set<WLEDPatternId>([
  'strobe', 'random-blink', 'lightning', 'random-blackout', 'signal-burst', 'packet-drop',
  'scan-tear', 'noise-blocks', 'beat-pulse', 'bass-hits', 'hi-hat-sparkle',
]);

export function agentMayUsePattern(pattern: string, known: readonly string[]): string | null {
  if (!known.includes(pattern)) return `unknown pattern "${pattern}"`;
  if (FLASH_RISK_PATTERNS.has(pattern as WLEDPatternId)) return `"${pattern}" flashes and is not available to agents`;
  return null;
}

/** The brightness ceiling for anything an agent sets on an LED controller. */
export const AGENT_LED_BRIGHTNESS_MAX = 0.85;

export function agentBrightness(raw: unknown): number | null {
  if (!finite(raw)) return null;
  return clamp(raw, 0, AGENT_LED_BRIGHTNESS_MAX);
}

/** An ISF file name as the library lists it: no directory escapes, .fs only. */
export function safeIsfRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  const r = ref.trim();
  if (!r || r.includes('..') || r.startsWith('/') || r.includes('\\') || !/\.fs$/i.test(r)) return null;
  if (!/^[A-Za-z0-9 _.\-/()]+$/.test(r)) return null;
  return r;
}

/** Shaders that strobe by design. Agents are refused these, as with the LED patterns. */
const FLASH_RISK_SHADERS: ReadonlySet<string> = new Set(['stage-strobe.fs', 'dm-strobe.fs', 'strobeflash.fs']);

export function agentMayCast(ref: unknown): boolean {
  return typeof ref === 'string' && !FLASH_RISK_SHADERS.has((ref.split('/').pop() ?? '').toLowerCase());
}

/** The layer source a cast puts down: the shader with its inputs and starting values. */
export function shaderSourceFor(
  ref: string,
  code: string,
  inputs: ISFInputDef[],
  values: Record<string, ShaderValue>,
  idSuffix: string,
): MediaSource {
  const name = ref.replace(/\.fs$/i, '').split('/').pop() ?? ref;
  return {
    id: `agent:${ref}-${idSuffix}`,
    type: 'shader',
    src: `./ISF/${ref.split('/').map(encodeURIComponent).join('/')}`,
    name,
    shaderCode: code,
    shaderInputs: inputs,
    shaderValues: { ...values },
    shaderImageInputs: {},
  } as MediaSource;
}
