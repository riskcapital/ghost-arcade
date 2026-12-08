import { describe, expect, it } from 'vitest';
import type { ISFInput } from '../../isf/parser';
import { modulateParams, normalizeParamAudio } from './paramAudio';

const inputs = [
  { NAME: 'zoom', TYPE: 'float', MIN: 0, MAX: 2, DEFAULT: 1 },
  { NAME: 'count', TYPE: 'long', MIN: 0, MAX: 10, DEFAULT: 2 },
  { NAME: 'mode', TYPE: 'long', VALUES: [0, 1], DEFAULT: 0 },
] as ISFInput[];
const audio = { audioBass: 0.5, audioMid: 0, audioHigh: 0, audioBeat: 1, audioLevel: 0.2 };

describe('param audio', () => {
  it('moves a bound slider by its band and depth, clamped', () => {
    const out = modulateParams({ zoom: 1 }, inputs, { zoom: { band: 'bass', depth: 0.5 } }, audio);
    expect(out.zoom).toBeCloseTo(1.5);
    expect(modulateParams({ zoom: 1.9 }, inputs, { zoom: { band: 'beat', depth: 1 } }, audio).zoom).toBe(2);
  });
  it('rounds whole-number sliders and leaves menus and unbound params alone', () => {
    const params = { count: 2, mode: 0 };
    const out = modulateParams(params, inputs, { count: { band: 'level', depth: 0.3 }, mode: { band: 'beat', depth: 1 } }, audio);
    expect(out.count).toBe(3);
    expect(out.mode).toBe(0);
    expect(modulateParams(params, inputs, undefined, audio)).toBe(params);
  });
  it('drops bad bindings when a set loads', () => {
    expect(normalizeParamAudio({ a: { band: 'bass', depth: 3 }, b: { band: 'nope', depth: 1 }, c: { band: 'mid', depth: 0 } })).toEqual({ a: { band: 'bass', depth: 1 } });
    expect(normalizeParamAudio({})).toBeUndefined();
  });
});
