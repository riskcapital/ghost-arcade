import { describe, expect, it } from 'vitest';
import { AgentGlides, ChangePacer, AGENT_MIN_CHANGE_MS, OPACITY } from './agentGlides';
import type { ShaderValue } from './agentSurface';

function rig(values: Record<string, ShaderValue | undefined>) {
  const g = new AgentGlides();
  const at = (now: number) => g.step(now, () => values, (_id, v) => Object.assign(values, v));
  return { g, at, values };
}

describe('AgentGlides', () => {
  it('a second glide leaves the first one moving smoothly', () => {
    const { g, at, values } = rig({ a: 0, b: 0 });
    g.start('l', { a: { from: 0, to: 1 } }, 10, 0);
    at(2000);
    const before = values.a as number;
    g.start('l', { b: { from: 0, to: 1 } }, 10, 2000);
    at(2040);
    expect((values.a as number) - before).toBeLessThan(0.01);
    at(10000);
    expect(values.a).toBe(1);
    expect(values.b).toBeLessThan(1);
    at(12000);
    expect(values.b).toBe(1);
    expect(g.size).toBe(0);
  });

  it('stopping one input leaves the others running', () => {
    const { g, at, values } = rig({ a: 0, b: 0, [OPACITY]: 1 });
    g.start('l', { a: { from: 0, to: 1 }, b: { from: 0, to: 1 }, [OPACITY]: { from: 1, to: 0 } }, 1, 0);
    g.stop('l', ['b']);
    at(1000);
    expect(values).toEqual({ a: 1, b: 0, [OPACITY]: 0 });
  });

  it('choices switch at the end, never to a value in between', () => {
    const { g, at, values } = rig({ mode: 0 });
    g.start('l', { mode: { from: 0, to: 4, step: true } }, 1, 0);
    at(500);
    expect(values.mode).toBe(0);
    at(1000);
    expect(values.mode).toBe(4);
  });

  it('lets go when a person moves the value, the input is gone or the layer is gone', () => {
    const { g, at, values } = rig({ a: 0 });
    g.start('l', { a: { from: 0, to: 1 }, gone: { from: 0, to: 1 } }, 1, 0);
    at(300);
    values.a = 0.05;
    at(600);
    expect(values).toEqual({ a: 0.05 });
    expect(g.size).toBe(0);
    g.start('l', { a: { from: 0, to: 1 } }, 1, 0);
    g.step(100, () => null, () => { throw new Error('written'); });
    expect(g.size).toBe(0);
  });
});

describe('ChangePacer', () => {
  it('spaces out changes to one surface, not to others, and gives up on a flood', () => {
    const p = new ChangePacer();
    expect(p.reserve('a', 0)).toBe(0);
    expect(p.reserve('a', 0)).toBe(AGENT_MIN_CHANGE_MS);
    expect(p.reserve('b', 0)).toBe(0);
    expect(p.reserve('a', 5000)).toBe(0);
    let refused = false;
    for (let i = 0; i < 100; i++) refused ||= p.reserve('a', 5000) === null;
    expect(refused).toBe(true);
  });
});
