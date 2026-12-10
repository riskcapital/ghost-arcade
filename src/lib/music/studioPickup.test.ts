import { describe, expect, it } from 'vitest';
import { CATCH, SoftTakeover, encoderPosition } from './studioPickup';

describe('knob pickup (soft takeover)', () => {
  it('ignores a knob far from the value until it reaches it', () => {
    const p = new SoftTakeover();
    // A recall set the level to 0.3; the knob sits at 0.9.
    expect(p.accept('mix.master', 0.9, 0.3)).toBe(false);
    expect(p.accept('mix.master', 0.8, 0.3)).toBe(false);
    expect(p.accept('mix.master', 0.3 + CATCH / 2, 0.3)).toBe(true);
  });

  it('picks up when the knob sweeps across the value in one move', () => {
    const p = new SoftTakeover();
    expect(p.accept('x', 0.1, 0.5)).toBe(false);
    expect(p.accept('x', 0.7, 0.5)).toBe(true);
  });

  it('once picked up, follows the knob however fast it turns', () => {
    const p = new SoftTakeover();
    expect(p.accept('x', 0.5, 0.5)).toBe(true);
    expect(p.accept('x', 0.9, 0.5)).toBe(true); // the control still reads what the knob last set
  });

  it('lets go when something else moves the control (a song recall)', () => {
    const p = new SoftTakeover();
    expect(p.accept('x', 0.5, 0.5)).toBe(true);
    // The recall moved it to 0.2; the knob at 0.55 must catch it again.
    expect(p.accept('x', 0.55, 0.2)).toBe(false);
    expect(p.accept('x', 0.15, 0.2)).toBe(true);
  });

  it('keeps each control apart', () => {
    const p = new SoftTakeover();
    expect(p.accept('a', 0.5, 0.5)).toBe(true);
    expect(p.accept('b', 0.9, 0.1)).toBe(false);
  });
});

describe('relative encoders', () => {
  it('turn a position by steps and stay in range', () => {
    expect(encoderPosition(0.5, 5)).toBeCloseTo(0.55);
    expect(encoderPosition(0.5, -10)).toBeCloseTo(0.4);
    expect(encoderPosition(0.99, 20)).toBe(1);
    expect(encoderPosition(0.01, -20)).toBe(0);
  });
});
