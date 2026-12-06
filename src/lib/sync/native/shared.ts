// Small helpers the native sync modules share: hashes, number guards, blend names.
// Split out of nativeRendererSync.ts, which re-exports what it always exported.

export type NativeVec4 = [number, number, number, number];

export function canonicalBlendMode(mode: string): string {
  const m = String(mode || '').trim().toLowerCase();
  if (m === 'plus' || m === 'linear_dodge' || m === 'linear-dodge' || m === 'lineardodge') return 'add';
  if (m === 'minus' || m === 'linear_burn' || m === 'linear-burn' || m === 'linearburn') return 'subtract';
  if (m === 'hard_light' || m === 'hard-light') return 'hardlight';
  if (m === 'soft_light' || m === 'soft-light') return 'softlight';
  if (m === 'pin_light' || m === 'pin-light') return 'pin-light';
  if (m === 'vivid_light' || m === 'vivid-light') return 'vivid-light';
  if (m === 'linearlight' || m === 'linear_light') return 'linear-light';
  if (m === 'hardmix' || m === 'hard_mix') return 'hard-mix';
  if (m === 'avg') return 'average';
  if (m === 'color_dodge' || m === 'colordodge' || m === 'dodge') return 'color-dodge';
  if (m === 'color_burn' || m === 'colorburn' || m === 'burn') return 'color-burn';
  if (m === 'luma') return 'luminosity';
  return m || 'normal';
}

// Shader code and graph keys are hashed for every layer on every flush.
// The same strings come back each frame, so long inputs are remembered
// (Map lookups on a string reuse the engine's cached string hash).
const longHashCache = new Map<string, string>();
const LONG_HASH_MIN = 256;
const LONG_HASH_LIMIT = 512;

export function hashString(input: string): string {
  if (input.length >= LONG_HASH_MIN) {
    const cached = longHashCache.get(input);
    if (cached !== undefined) return cached;
    const value = fnvHash(input);
    if (longHashCache.size >= LONG_HASH_LIMIT) longHashCache.clear();
    longHashCache.set(input, value);
    return value;
  }
  return fnvHash(input);
}

function fnvHash(input: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/** Change-detection key for a number at 5 decimals; cheaper than toFixed. */
export function sigNum(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1e5)) : 'nan';
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function finiteParam(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function firstFiniteParam(params: Record<string, any>, keys: string[], fallback: number): number {
  for (const key of keys) {
    const n = finiteParam(params[key]);
    if (n !== null) return n;
  }
  return fallback;
}

export function hashUnit(input: string): number {
  const hex = hashString(input);
  const n = parseInt(hex.slice(-6), 16);
  if (!Number.isFinite(n)) return 0;
  return n / 0xffffff;
}
