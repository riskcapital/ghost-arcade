import { expect, it } from 'vitest';
import type { WLEDController, WLEDEffect } from '../types';
import { applyWLEDEffects, createWLEDEffect, effectsTouchOutput } from './effects';

const strip = (id: string) => ({ id, ledCount: 4, ranges: [] }) as unknown as WLEDController;
const solid = (id: string, color: string, extra: Partial<WLEDEffect>): WLEDEffect =>
  ({ ...createWLEDEffect('solid-color'), id, color, secondaryColor: color, active: true, blendMode: 'replace', ...extra });
const agent = (c: string, color: string) => solid(`agent-${c}`, color, { agent: true, enabled: false, target: { mode: 'controller', controllerId: c } });
const first = (c: string, effects: WLEDEffect[]) => {
  const out = new Uint8Array(12);
  applyWLEDEffects(new Uint8Array(12), out, strip(c), [], effects, undefined, 0);
  return [...out.slice(0, 3)];
};

it('every strip plays its own agent effect at the same time', () => {
  const fx = [agent('a', '#ff0000'), agent('b', '#0000ff')];
  expect(first('a', fx)).toEqual([255, 0, 0]);
  expect(first('b', fx)).toEqual([0, 0, 255]);
  expect(['a', 'b', 'c'].map((c) => effectsTouchOutput(strip(c), [], fx, undefined))).toEqual([true, true, false]);
});

it('the operator\'s latched effect wins where it reaches', () => {
  const fx = [agent('a', '#ff0000'), agent('b', '#0000ff'), solid('mine', '#00ff00', { target: { mode: 'controller', controllerId: 'a' } })];
  expect(first('a', fx)).toEqual([0, 255, 0]);
  expect(first('b', fx)).toEqual([0, 0, 255]);
});
