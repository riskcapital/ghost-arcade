/**
 * The signal bus's evaluator: modes, curves, the attenuverter, followers,
 * several routes into one target, and saved routes made safe.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  compileSignalBus, evaluateSignalBus, makeSignalRoute, normalizeSignalRoutes, registerSignalProvider,
  refreshSignalTargets, sourceReader, targetScopeOf,
  type SignalRoute, type SignalTargetInfo, type SignalTargetResolver,
} from './signalBus';

const values: Record<string, number> = {};
const readers = (id: string) => () => values[id] ?? 0;
const range = (min = 0, max = 1, base = 0.5, kind: SignalTargetInfo['kind'] = 'continuous', step = 0.01): SignalTargetInfo => ({ min, max, base, kind, step });
const resolveAll = (info: SignalTargetInfo = range()): SignalTargetResolver => () => info;

function route(fields: Partial<SignalRoute> & Pick<SignalRoute, 'source' | 'targetPath'>): SignalRoute {
  return { id: `r${Math.random()}`, mode: 'env', amount: 1, attackMs: 0, releaseMs: 0, curve: 'linear', layerId: 'L', ...fields };
}

function run(routes: SignalRoute[], resolve: SignalTargetResolver = resolveAll(), frames = 1, dt = 1 / 60) {
  const bus = compileSignalBus(routes, resolve, readers);
  for (let i = 0; i < frames; i++) evaluateSignalBus(bus, dt);
  return bus;
}

afterEach(() => { for (const k of Object.keys(values)) delete values[k]; });

describe('signal bus evaluator', () => {
  it('env sets the value across the range; a negative amount turns it upside down', () => {
    values['audio:bass'] = 0.25;
    const bus = run([route({ source: 'audio:bass', targetPath: 'shader:a' }), route({ source: 'audio:bass', targetPath: 'shader:b', amount: -1 })], resolveAll(range(10, 20)));
    expect(bus.out[0]).toBeCloseTo(12.5, 5);
    expect(bus.out[1]).toBeCloseTo(17.5, 5);
  });

  it('several env routes into one target add up, clipped to the range', () => {
    values['audio:bass'] = 0.7;
    values['audio:mid'] = 0.6;
    const bus = run([route({ source: 'audio:bass', targetPath: 'shader:a' }), route({ source: 'audio:mid', targetPath: 'shader:a' })]);
    expect(bus.targetCount).toBe(1);
    expect(bus.out[0]).toBe(1);
  });

  it('add offsets the stored value; mul scales it down toward the minimum', () => {
    values['lfo:sine/1'] = 0.5;
    const bus = run([
      route({ source: 'lfo:sine/1', targetPath: 'shader:add', mode: 'add', amount: 0.4 }),
      route({ source: 'lfo:sine/1', targetPath: 'shader:mul', mode: 'mul', amount: 1 }),
      route({ source: 'lfo:sine/1', targetPath: 'shader:mulinv', mode: 'mul', amount: -0.5 }),
    ], resolveAll(range(0, 2, 1)));
    expect(bus.out[0]).toBeCloseTo(1 + 0.4 * 0.5 * 2, 5);
    expect(bus.out[1]).toBeCloseTo(0.5, 5);
    expect(bus.out[2]).toBeCloseTo(1 * (1 - 0.5 * 0.5), 5);
  });

  it('env, then add, then mul on one target', () => {
    values.a = 0.5;
    const bus = run([
      route({ source: 'a' as never, targetPath: 'k' }),
      route({ source: 'a' as never, targetPath: 'k', mode: 'add', amount: 0.2 }),
      route({ source: 'a' as never, targetPath: 'k', mode: 'mul', amount: 1 }),
    ]);
    expect(bus.out[0]).toBeCloseTo((0.5 + 0.1) * 0.5, 5);
  });

  it('shapes the source by its curve', () => {
    values.x = 0.5;
    const curves = ['linear', 'exp', 'log', 'step'] as const;
    const bus = run(curves.map((curve) => route({ source: 'x' as never, targetPath: `k:${curve}`, curve })));
    expect(bus.out[0]).toBeCloseTo(0.5, 5);
    expect(bus.out[1]).toBeLessThan(0.3);
    expect(bus.out[2]).toBeGreaterThan(0.7);
    expect(bus.out[3]).toBe(1);
  });

  it('follows with attack and release', () => {
    values.x = 1;
    const bus = run([route({ source: 'x' as never, targetPath: 'k', attackMs: 100, releaseMs: 1000 })], resolveAll(), 6);
    // 100 ms of a 100 ms attack: 1 - e^-1.
    expect(bus.out[0]).toBeCloseTo(1 - Math.exp(-1), 2);
    values.x = 0;
    for (let i = 0; i < 6; i++) evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBeCloseTo((1 - Math.exp(-1)) * Math.exp(-0.1), 2);
  });

  it('trig fires a full pulse on a hit and lets it fall over the release', () => {
    values.x = 0;
    const bus = run([route({ source: 'x' as never, targetPath: 'k', mode: 'trig', releaseMs: 100 })]);
    expect(bus.out[0]).toBe(0);
    values.x = 0.9;
    evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBe(1);
    // Held high: no new hit, the pulse falls.
    for (let i = 0; i < 6; i++) evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBeCloseTo(Math.exp(-1), 2);
    values.x = 0;
    evaluateSignalBus(bus, 1 / 60);
    values.x = 1;
    evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBe(1);
  });

  it('a stepped target moves in whole steps and a switch is on or off', () => {
    values.x = 0.43;
    const bus = run([
      route({ source: 'x' as never, targetPath: 'stepped' }),
      route({ source: 'x' as never, targetPath: 'switch' }),
    ], (_s, _l, key) => (key === 'stepped' ? range(0, 8, 0, 'stepped', 1) : range(0, 1, 0, 'bool', 1)));
    expect(bus.out[0]).toBe(3);
    expect(bus.out[1]).toBe(0);
  });

  it('a source with no reading holds its last value', () => {
    values.x = 0.6;
    const bus = run([route({ source: 'x' as never, targetPath: 'k' })]);
    values.x = NaN;
    evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBeCloseTo(0.6, 5);
  });

  it('leaves out off routes, unknown targets and colours', () => {
    values.x = 1;
    const bus = run([
      route({ source: 'x' as never, targetPath: 'off', enabled: false }),
      route({ source: 'x' as never, targetPath: 'gone' }),
      route({ source: 'x' as never, targetPath: 'colour' }),
      route({ source: 'x' as never, targetPath: 'shader:a', layerId: undefined }),
    ], (_s, _l, key) => (key === 'colour' ? range(0, 0xffffff, 0, 'colour') : key === 'gone' ? null : range()));
    expect(bus.routeCount).toBe(3);
    expect([...bus.targetLive]).toEqual([0, 0, 0]);
  });

  it('keeps the followers of routes still there when the patch changes', () => {
    values.x = 1;
    const a = route({ source: 'x' as never, targetPath: 'k', attackMs: 500 });
    const first = run([a], resolveAll(), 10);
    const held = first.follow[0];
    const second = compileSignalBus([route({ source: 'x' as never, targetPath: 'other' }), a], resolveAll(), readers, first);
    expect(second.follow[1]).toBe(held);
    expect(second.follow[0]).toBe(0);
  });

  it('re-reads stored values when the project changes', () => {
    values.x = 0;
    let base = 0.2;
    const resolve: SignalTargetResolver = () => range(0, 1, base);
    const bus = run([route({ source: 'x' as never, targetPath: 'k', mode: 'add' })], resolve);
    expect(bus.out[0]).toBeCloseTo(0.2, 5);
    base = 0.7;
    refreshSignalTargets(bus, resolve);
    evaluateSignalBus(bus, 1 / 60);
    expect(bus.out[0]).toBeCloseTo(0.7, 5);
  });

  it('reads sources through their provider, 0 for one not here', () => {
    const off = registerSignalProvider({ prefix: 'pencil', label: 'Pencil', reader: (name) => (name === 'pressure' ? () => 0.8 : null) });
    expect(sourceReader('pencil:pressure')()).toBe(0.8);
    expect(sourceReader('pencil:nope')()).toBe(0);
    expect(sourceReader('nonsense')()).toBe(0);
    off();
    expect(sourceReader('pencil:pressure')()).toBe(0);
  });

  it('knows a target key’s scope', () => {
    expect(targetScopeOf('stage:fx:a:amount')).toBe('stage');
    expect(targetScopeOf('led:c1:brightness')).toBe('led');
    expect(targetScopeOf('ledfx:e1:speed')).toBe('led');
    expect(targetScopeOf('text:fontSize')).toBe('layer');
  });
});

describe('saved routes', () => {
  it('fills defaults, clips ranges and drops junk', () => {
    const routes = normalizeSignalRoutes([
      { id: 'a', source: 'audio:bass', targetPath: 'shader:speed', layerId: 'L', amount: 7, attackMs: -3, mode: 'wobble', curve: 'exp' },
      { id: 'a', source: 'audio:mid', targetPath: 'shader:x' },
      { source: 'audio:mid', targetPath: 'shader:x' },
      { id: 'b', source: 'nope', targetPath: 'x' },
      { id: 'c', source: 'future:thing', targetPath: 'led:c1:brightness', enabled: false },
      null, 4,
    ]);
    expect(routes).toEqual([
      { id: 'a', source: 'audio:bass', targetPath: 'shader:speed', layerId: 'L', mode: 'env', amount: 1, attackMs: 0, releaseMs: 120, curve: 'exp' },
      { id: 'c', source: 'future:thing', targetPath: 'led:c1:brightness', mode: 'env', amount: 1, attackMs: 5, releaseMs: 120, curve: 'linear', enabled: false },
    ]);
    expect(normalizeSignalRoutes(undefined)).toEqual([]);
    expect(normalizeSignalRoutes({})).toEqual([]);
  });

  it('makes a route with defaults and a fresh id', () => {
    const a = makeSignalRoute({ source: 'lfo:sine/4', targetPath: 'layer:opacity', layerId: 'L' });
    const b = makeSignalRoute({ source: 'lfo:sine/4', targetPath: 'layer:opacity', layerId: 'L' });
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({ mode: 'env', amount: 1, attackMs: 5, releaseMs: 120, curve: 'linear' });
  });
});
