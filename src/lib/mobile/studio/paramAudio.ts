import type { ISFInput } from '../../isf/parser';

/** The part of the music a parameter follows. */
export type AudioBand = 'bass' | 'mid' | 'high' | 'beat' | 'level';
/** One parameter riding the music: how far it moves, as a share of its range, at a full band. */
export type ParamAudio = { band: AudioBand; depth: number };
export type BandLevels = { audioBass: number; audioMid: number; audioHigh: number; audioBeat: number; audioLevel: number };

export const AUDIO_BANDS: { id: AudioBand; label: string }[] = [
  { id: 'bass', label: 'Bass' },
  { id: 'mid', label: 'Mid' },
  { id: 'high', label: 'High' },
  { id: 'beat', label: 'Beat' },
  { id: 'level', label: 'Level' },
];
const KEY: Record<AudioBand, keyof BandLevels> = { bass: 'audioBass', mid: 'audioMid', high: 'audioHigh', beat: 'audioBeat', level: 'audioLevel' };

/** Only number sliders follow the music: a menu of choices would flicker between its items. */
export const followsAudio = (p: ISFInput) => p.TYPE === 'float' || (p.TYPE === 'long' && !p.VALUES?.length);

export function normalizeParamAudio(v: unknown): Record<string, ParamAudio> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, ParamAudio> = {};
  for (const [name, b] of Object.entries(v as Record<string, unknown>).slice(0, 64)) {
    const band = (b as ParamAudio)?.band, depth = Number((b as ParamAudio)?.depth);
    if (!(band in KEY) || !Number.isFinite(depth) || depth === 0) continue;
    out[name] = { band, depth: Math.max(-1, Math.min(1, depth)) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** A layer's parameters with every bound one moved by its band, clamped to the parameter's range. */
export function modulateParams<T extends Record<string, unknown>>(params: T, inputs: ISFInput[], bindings: Record<string, ParamAudio> | undefined, audio: BandLevels): T {
  if (!bindings) return params;
  let out: Record<string, unknown> | undefined;
  for (const p of inputs) {
    const b = bindings[p.NAME];
    if (!b || !followsAudio(p)) continue;
    const min = typeof p.MIN === 'number' ? p.MIN : 0, max = typeof p.MAX === 'number' ? p.MAX : 1;
    const raw = params[p.NAME] ?? p.DEFAULT;
    const base = typeof raw === 'number' && Number.isFinite(raw) ? raw : min;
    const band = Math.max(0, Math.min(1, Number(audio[KEY[b.band]]) || 0));
    let v = Math.max(Math.min(min, max), Math.min(Math.max(min, max), base + b.depth * (max - min) * band));
    if (p.TYPE === 'long') v = Math.round(v);
    (out ??= { ...params })[p.NAME] = v;
  }
  return (out ?? params) as T;
}
