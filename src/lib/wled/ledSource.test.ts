import { describe, expect, it } from 'vitest';
import type { WLEDController, WLEDEffect } from '../types';
import { applyWLEDEffects, createWLEDEffect, ledFxTakeover } from './effects';
import { createLedSourceState, ledSourceNeedsPicture, renderLedSource } from './ledSource';
import { coreWLEDBlocker } from './corePlan';

const COUNT = 12;

function strip(fields: Partial<WLEDController> = {}): WLEDController {
  return { id: 'strip', name: 'Strip', ipAddr: '192.168.1.182', port: 21324, ledCount: COUNT, enabled: true, ...fields };
}

function chase(fields: Partial<WLEDEffect> = {}): WLEDEffect {
  return { ...createWLEDEffect('theater-chase'), active: true, amount: 1, blendMode: 'replace', ...fields };
}

function filled(value: number): Uint8Array {
  return new Uint8Array(COUNT * 3).fill(value);
}

function lit(buffer: Uint8Array): number {
  let count = 0;
  for (let index = 0; index < buffer.length; index += 3) {
    if (Math.max(buffer[index], buffer[index + 1], buffer[index + 2]) > 40) count += 1;
  }
  return count;
}

function render(controller: WLEDController, source: Uint8Array, effects: WLEDEffect[], times: number[]) {
  const state = createLedSourceState(COUNT);
  const output = new Uint8Array(COUNT * 3);
  for (const now of times) renderLedSource(source, output, state, controller, [], effects, undefined, now, 120);
  return { output, state };
}

describe('LED FX over a dark picture', () => {
  it('draws a picture-coloured chase in its own colours when the picture is black', () => {
    const output = new Uint8Array(COUNT * 3);
    applyWLEDEffects(filled(0), output, strip(), [], [chase({ colorSource: 'palette' })], undefined, 1000, 120);
    expect(lit(output)).toBeGreaterThan(0);
  });

  it('still takes its colours from a bright picture', () => {
    const source = new Uint8Array(COUNT * 3);
    for (let index = 0; index < COUNT; index += 1) source[index * 3] = 220; // red picture
    const output = new Uint8Array(COUNT * 3);
    applyWLEDEffects(source, output, strip(), [], [chase({ colorSource: 'palette' })], undefined, 1000, 120);
    for (let index = 0; index < output.length; index += 3) {
      expect(output[index + 1]).toBeLessThan(40);
      expect(output[index + 2]).toBeLessThan(40);
    }
  });
});

describe('LEDs show', () => {
  it('the picture: unchanged with no LED FX playing', () => {
    const { output } = render(strip(), filled(90), [], [0]);
    expect(Array.from(output)).toEqual(Array.from(filled(90)));
  });

  it('LED FX on their own: ignores the picture', () => {
    const effect = chase({ colorSource: 'custom', color: '#ff0000', secondaryColor: '#ff0000' });
    const onBright = render(strip({ ledSource: 'fx' }), filled(200), [effect], [1000]).output;
    const onBlack = render(strip({ ledSource: 'fx' }), filled(0), [effect], [1000]).output;
    expect(Array.from(onBright)).toEqual(Array.from(onBlack));
    expect(lit(onBlack)).toBeGreaterThan(0);
    expect(ledSourceNeedsPicture(strip({ ledSource: 'fx' }))).toBe(false);
  });

  it('auto: the picture while it is bright, the LED FX once it goes dark', () => {
    const effect = chase({ colorSource: 'custom', color: '#00ff00', secondaryColor: '#00ff00' });
    const controller = strip({ ledSource: 'auto' });
    const times = Array.from({ length: 40 }, (_, index) => index * 50);

    const bright = render(controller, filled(180), [effect], times);
    expect(bright.state.mix).toBe(0);
    expect(Array.from(bright.output)).toEqual(Array.from(filled(180)));

    const dark = render(controller, filled(0), [effect], times);
    expect(dark.state.mix).toBe(1);
    expect(lit(dark.output)).toBeGreaterThan(0);
  });

  it('auto: fades in rather than snapping on', () => {
    const effect = chase({ colorSource: 'custom' });
    const { state } = render(strip({ ledSource: 'auto' }), filled(0), [effect], [0, 50]);
    expect(state.mix).toBeGreaterThan(0);
    expect(state.mix).toBeLessThan(1);
  });

  it('auto: full LED FX at the dark level, none from twice it', () => {
    expect(ledFxTakeover(0.05, 0.08)).toBe(1);
    expect(ledFxTakeover(0.08, 0.08)).toBe(1);
    expect(ledFxTakeover(0.12, 0.08)).toBeCloseTo(0.5);
    expect(ledFxTakeover(0.2, 0.08)).toBe(0);
  });

  it('keeps LED FX strips with the editor, not the render core', () => {
    const ctx = { timeline: null, lines: null, groups: [], effects: [], automation: undefined };
    expect(coreWLEDBlocker(strip(), ctx as any)).toBeNull();
    expect(coreWLEDBlocker(strip({ ledSource: 'fx' }), ctx as any)).toBe('led source');
    expect(coreWLEDBlocker(strip({ ledSource: 'auto' }), ctx as any)).toBe('led source');
  });

  it('LED FX on their own: a Multiply effect still lights the strip', () => {
    const effect = chase({ colorSource: 'custom', color: '#ff0000', secondaryColor: '#ff0000', blendMode: 'multiply' });
    expect(lit(render(strip({ ledSource: 'fx' }), filled(0), [effect], [1000]).output)).toBeGreaterThan(0);
  });

  it('new LED FX add by default', () => {
    expect(createWLEDEffect('breathing').blendMode).toBe('add');
  });

  it('a fallback color lights the LEDs the pattern leaves off', () => {
    const effect = chase({ colorSource: 'custom', color: '#00ff00', secondaryColor: '#00ff00', fallbackColor: '#800080' });
    const out = render(strip({ ledSource: 'fx' }), filled(0), [effect], [1000]).output;
    let green = 0;
    let purple = 0;
    for (let i = 0; i < out.length; i += 3) {
      if (out[i + 1] > 200) green += 1;
      else if (out[i] > 100 && out[i + 2] > 100) purple += 1;
      expect(Math.max(out[i], out[i + 1], out[i + 2])).toBeGreaterThan(40);
    }
    expect(green).toBeGreaterThan(0);
    expect(purple).toBeGreaterThan(0);
  });
});
