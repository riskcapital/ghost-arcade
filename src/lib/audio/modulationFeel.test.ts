/**
 * A setting linked to the music, end to end: the source's jumps must reach the
 * layer as a glide, `raw` must stay the old instant answer, and nothing may
 * push a setting past its range.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let modulation: typeof import('./modulation');
let visual: typeof import('./visualAudio');
let feel: typeof import('./modSmoothing');
const frames: ((t: number) => void)[] = [];
let written: number[] = [];
let level = 0;
let nowMs = 0;

function installDomShim(): void {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(),
    key: () => null,
    length: 0,
  };
  const el = (): any => ({
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    appendChild: (c: any) => c, removeChild: (c: any) => c,
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], getContext: () => null,
  });
  (globalThis as any).document = {
    documentElement: el(), body: el(), head: el(), createElement: () => el(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {}, visibilityState: 'visible',
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
}

beforeAll(async () => {
  installDomShim();
  (globalThis as any).requestAnimationFrame = (cb: (t: number) => void) => frames.push(cb);
  (globalThis as any).cancelAnimationFrame = () => {};
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  visual = await import('./visualAudio');
  modulation = await import('./modulation');
  feel = await import('./modSmoothing');
});

beforeEach(() => {
  written = [];
  level = 0;
  vi.spyOn(visual.visualAudio, 'getSnapshot').mockImplementation(() => ({ bass: level, kick: level, kickHit: level, swell: level }) as any);
  modulation.registerMappingLayerCallbacks(
    () => {}, () => undefined, () => true, undefined, undefined, undefined, undefined,
    (_i, values) => { if ('speed' in values) written.push(values.speed); },
    () => 0,
  );
  modulation.registerGPUParamRange(0, 'speed', 0, 1);
});

function unlink(): void {
  modulation.modulationStore.clearAll();
  modulation.modulationEngine.stop();
  frames.length = 0;
}

afterEach(unlink);

function link(patch: Record<string, unknown>): void {
  modulation.modulationStore.bulkLoad([{ key: 'map:0:gpu:speed', mod: { source: 'bass', amount: 1, speed: 1, invert: false, target: 'mapping', ...patch } as any }]);
  modulation.modulationEngine.start();
}

function run(count: number): void {
  for (let i = 0; i < count; i++) {
    nowMs += 1000 / 60;
    const next = frames.splice(0);
    for (const cb of next) cb(nowMs);
  }
}

const biggestStep = (v: number[]) => v.slice(1).reduce((m, x, i) => Math.max(m, Math.abs(x - v[i])), 0);

describe('a setting on the music', () => {
  it('glides by default where raw jumps, and both arrive at the same place', () => {
    const play = (patch: Record<string, unknown>) => {
      written = [];
      level = 0;
      link(patch);
      run(10);
      level = 1;
      run(60);
      const got = [...written];
      unlink();
      return got;
    };
    const raw = play({ feel: 'raw' });
    const silky = play({});
    expect(raw.length).toBeGreaterThan(50);
    expect(silky.length).toBeGreaterThan(50);
    expect(biggestStep(raw)).toBeGreaterThan(0.4);
    expect(biggestStep(silky)).toBeLessThan(biggestStep(raw) * 0.45);
    expect(silky.at(-1)!).toBeCloseTo(raw.at(-1)!, 1);
    for (const v of [...raw, ...silky]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it('keeps the feel when its source is changed', () => {
    link({ feel: 'liquid' });
    modulation.setParamModSource(0, 'gpu:speed', 'swell', 'A', 'mapping');
    const m = modulation.modulationStore.getModulation(0, 'gpu:speed', 'A', 'mapping');
    expect(m?.source).toBe('swell');
    expect(m?.feel).toBe('liquid');
    expect(feel.resolveModFeel(m)).toBe('liquid');
    expect(feel.resolveModFeel({ feel: 'nonsense' })).toBe('silky');
  });

  it('an old link with an LFO moves exactly as before', () => {
    link({ source: 'lfo-square', speed: 2 });
    run(60);
    expect([...new Set(written)].sort()).toEqual([0, 0.5]);
  });
});
