import { describe, expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { apparitionParams } from './scene';
import { SignalRuntime, bindSignals, isSigRef, normalizeSlots, restSignals, type SignalInputs, type SignalSlot } from './signals';
import { GRAPH_TEMPLATES } from './studio/templates';
import { NODE_BY_TYPE, defaultValues } from './studio/nodes';
import type { ApparitionGraph, GraphNode } from './studio/graph';

const node = (id: string, type: string, values: Record<string, unknown> = {}): GraphNode => ({
  id, type, x: 0, y: 0, values: { ...defaultValues(NODE_BY_TYPE.get(type)!), ...values } as GraphNode['values'],
});

/** Kick → Goo glow, Bass → Particle Field speed, Vocal → Spotlight power. */
export function gateGraph(): ApparitionGraph {
  const base = GRAPH_TEMPLATES.find((t) => t.id.startsWith('particles-'))!.make();
  const out = base.nodes.find((n) => n.type === 'output')!;
  const hub = base.nodes.find((n) => n.type === 'particleField')!;
  base.nodes.push(node('goo1', 'goo'), node('spot1', 'spotlight'), node('beat1', 'beatStems'));
  base.wires = base.wires.filter((w) => !(w.to.node === out.id && w.to.port === 'lights'));
  base.wires.push(
    { id: 'w-goo', from: { node: 'goo1', port: 'out' }, to: { node: out.id, port: 'goo' } },
    { id: 'w-spot', from: { node: 'spot1', port: 'out' }, to: { node: out.id, port: 'lights' } },
    { id: 'w-kick', from: { node: 'beat1', port: 'kick' }, to: { node: 'goo1', port: 'glow' }, range: [0, 4] },
    { id: 'w-bass', from: { node: 'beat1', port: 'bass' }, to: { node: hub.id, port: 'speed' }, range: [0.6, 2.4] },
    { id: 'w-vocal', from: { node: 'beat1', port: 'vocal' }, to: { node: 'spot1', port: 'intensity' }, range: [400, 3200] },
  );
  return base;
}

class FakeInputs implements SignalInputs {
  t = 0;
  b = 0;
  values: Record<string, number> = {};
  read(source: string) {
    return this.values[source] ?? 0;
  }
  time() {
    return this.t;
  }
  beats() {
    return this.b;
  }
}

describe('the signal bus', () => {
  it('wires live signals into Goo, a particle field and a light with no compile errors', () => {
    const r = compileGraph(gateGraph());
    expect(r.issues).toEqual([]);
    const m = r.bundle!.manifest;
    expect(m.signals?.length).toBeGreaterThanOrEqual(6);
    expect(isSigRef(m.stage.goo!.glow)).toBe(true);
    expect(isSigRef((m.stage.field as Record<string, unknown>).speed)).toBe(true);
    expect(isSigRef(m.stage.lights![0].intensity)).toBe(true);
    // Silence: every setting rests at its range's low end.
    const quiet = apparitionParams(r.bundle!).forge as { producers: Array<Record<string, unknown>>; lights?: Array<Record<string, unknown>> };
    const goo = quiet.producers.find((p) => p.kind === 'goo')!;
    expect(goo.glow).toBe(0);
    expect(quiet.producers.find((p) => p.kind === 'particleField')!.speed).toBeCloseTo(0.6, 5);
    expect(JSON.stringify(quiet)).not.toContain('$sig');
    // A loud kick, bass and vocal for half a second.
    const bus = new SignalRuntime();
    const inputs = new FakeInputs();
    inputs.values = { 'onset:kick': 1, 'onset:bass': 1, 'onset:vocal': 1 };
    let v = bus.evaluate(m.signals!, inputs);
    for (let i = 1; i <= 30; i++) {
      inputs.t = i / 60;
      v = bus.evaluate(m.signals!, inputs);
    }
    const hit = apparitionParams(r.bundle!, null, null, null, v).forge as typeof quiet;
    expect(Number(hit.producers.find((p) => p.kind === 'goo')!.glow)).toBeGreaterThan(3.5);
    expect(Number(hit.producers.find((p) => p.kind === 'particleField')!.speed)).toBeGreaterThan(2.2);
    expect(JSON.stringify(hit)).toContain('3');
  });

  it('kernels read Sound & Motion blocks through sig()', () => {
    const g = GRAPH_TEMPLATES[0].make();
    const deform = g.nodes.find((n) => NODE_BY_TYPE.get(n.type)?.family === 'deform' && NODE_BY_TYPE.get(n.type)!.params.some((p) => p.kind === 'number'))!;
    const key = NODE_BY_TYPE.get(deform.type)!.params.find((p) => p.kind === 'number' && p.key !== 'count')!.key;
    g.nodes.push(node('mm', 'musicMotion'));
    g.wires = g.wires.filter((w) => !(w.to.node === deform.id && w.to.port === key));
    g.wires.push({ id: 'w-mm', from: { node: 'mm', port: 'pulse' }, to: { node: deform.id, port: key } });
    const r = compileGraph(g);
    expect(r.issues).toEqual([]);
    expect(r.files!.mesh).toMatch(/sig\(\d+u\)/);
    const forge = apparitionParams(r.bundle!).forge as { producers: Array<Record<string, unknown>> };
    expect(Array.isArray(forge.producers.find((p) => p.kind === 'apparition')!.signals)).toBe(true);
  });

  it('a count cannot follow a live signal', () => {
    const g = gateGraph();
    const hub = g.nodes.find((n) => n.type === 'particleField')!;
    g.wires.push({ id: 'w-count', from: { node: 'beat1', port: 'kick' }, to: { node: hub.id, port: 'count' } });
    expect(compileGraph(g).issues.some((i) => /fixed when the system builds/.test(i.message))).toBe(true);
  });

  it('per-point signals still cannot drive a stage setting', () => {
    const g = gateGraph();
    g.nodes.push(node('sc', 'strandCoords'));
    g.wires = g.wires.filter((w) => w.id !== 'w-kick');
    g.wires.push({ id: 'w-sc', from: { node: 'sc', port: 'along' }, to: { node: 'goo1', port: 'glow' } });
    expect(compileGraph(g).issues.some((i) => /changes along the shape/.test(i.message))).toBe(true);
  });

  it('Math and LFO blocks drive stage settings on the host', () => {
    const g = gateGraph();
    g.nodes.push(node('lfo1', 'lfo', { rate: 1, depth: 1, offset: 1 }), node('m1', 'math', { op: 'multiply', b: 2 }));
    g.wires = g.wires.filter((w) => w.id !== 'w-kick');
    g.wires.push({ id: 'a', from: { node: 'lfo1', port: 'out' }, to: { node: 'm1', port: 'a' } }, { id: 'b', from: { node: 'm1', port: 'out' }, to: { node: 'goo1', port: 'glow' } });
    const r = compileGraph(g);
    expect(r.issues).toEqual([]);
    const slot = (r.bundle!.manifest.stage.goo!.glow as unknown as { $sig: number }).$sig;
    const bus = new SignalRuntime();
    const inputs = new FakeInputs();
    inputs.t = 0.25; // sin(π/2) = 1 → (1 + 1) * 2
    expect(bus.evaluate(r.bundle!.manifest.signals!, inputs)[slot]).toBeCloseTo(4, 4);
  });

  it('feel: threshold gates, smooth eases, beat lock steps on the beat', () => {
    const slots: SignalSlot[] = [
      { kind: 'source', source: 'x', feel: { smooth: 0, punch: 0, threshold: 0.5 } },
      { kind: 'source', source: 'x', feel: { smooth: 1, punch: 0, threshold: 0 } },
      { kind: 'source', source: 'x', feel: { smooth: 0, punch: 0, threshold: 0, beatLock: 1 } },
    ];
    const bus = new SignalRuntime();
    const inputs = new FakeInputs();
    inputs.values.x = 0.4;
    let v = bus.evaluate(slots, inputs);
    expect(v[0]).toBe(0);
    inputs.values.x = 1;
    inputs.t = 1 / 60;
    v = bus.evaluate(slots, inputs);
    expect(v[0]).toBe(1);
    expect(v[1]).toBeGreaterThan(0);
    expect(v[1]).toBeLessThan(0.2);
    // Locked: held at the first reading (0.4) until the next beat.
    expect(v[2]).toBeCloseTo(0.4, 5);
    inputs.b = 1.01;
    inputs.t = 2 / 60;
    expect(bus.evaluate(slots, inputs)[2]).toBeCloseTo(1, 5);
  });

  it('bindings are swapped without copying unbound branches', () => {
    const root = { a: { b: { $sig: 1 }, c: [1, { $sig: 0 }] }, d: { e: 5 } };
    const out = bindSignals(root, [7, 9]);
    expect(out).toEqual({ a: { b: 9, c: [1, 7] }, d: { e: 5 } });
    expect(out.d).toBe(root.d);
    expect(root.a.b).toEqual({ $sig: 1 });
  });

  it('a manifest with bad slots loads with safe ones', () => {
    const slots = normalizeSlots([{ kind: 'map', of: 4, range: [0, 1] }, { kind: 'nope' }, { kind: 'source', source: 'onset:kick', feel: { smooth: 9 } }]);
    expect(slots[0].kind).toBe('math');
    expect((slots[2] as { feel: { smooth: number } }).feel.smooth).toBe(1);
    expect(restSignals(slots).length).toBe(256);
  });

  it('only templates with joint-driven geometry require the joint bus', () => {
    for (const t of GRAPH_TEMPLATES) {
      const graph = t.make();
      const r = compileGraph(graph);
      expect(r.issues, t.id).toEqual([]);
      if (graph.nodes.some(n => n.type === 'poseSilk')) {
        expect(r.bundle!.manifest.signals?.every(s => s.kind === 'joint'), t.id).toBe(true);
        expect(r.files!.mesh, t.id).toMatch(/\bsig\(/);
        continue;
      }
      expect(r.bundle!.manifest.signals, t.id).toBeUndefined();
      expect(r.files!.mesh, t.id).not.toMatch(/\bsig\(/);
    }
  });
});

describe('a held moment of music (agent previews)', () => {
  it('settles the draft\'s signals: quiet rests, a kick lights the Goo', async () => {
    const { heldSignals, normalizeAudio, heldCoreAudio } = await import('./studio/syntheticAudio');
    const r = compileGraph(gateGraph());
    const m = r.bundle!.manifest;
    const glow = (m.stage.goo!.glow as unknown as { $sig: number }).$sig;
    const quiet = heldSignals(m.signals!, normalizeAudio({}));
    const hit = heldSignals(m.signals!, normalizeAudio({ kick: 1, bass: 1, vocal: 1 }));
    expect(quiet[glow]).toBeLessThan(0.05);
    expect(hit[glow]).toBeGreaterThan(3.5);
    expect(heldCoreAudio(normalizeAudio({ kick: 1 }))[2][1]).toBe(1);
  });
});

describe('media forms', () => {
  it('show the person\'s own model through the core\'s model producer, sized by its signal', async () => {
    const { setMediaResolver } = await import('./scene');
    const { buildGraph } = await import('./studio/templates');
    setMediaResolver((source, kind) => (kind === 'model' && source === 'Statue' ? { id: 'L1', sourceId: 'gpu:L1:model3d', diagonal: 2 } : kind === 'splat' && source === 'Scan' ? { id: 'L2', path: '/scans/forest.ply' } : null));
    const g = buildGraph('m', 'M', [['model', 'mediaForm', { kind: 'model', source: 'Statue', scale: 1 }], ['scan', 'mediaForm', { kind: 'splat', source: 'Scan' }], ['bs', 'beatStems'], ['out', 'output']],
      [['model', 'out.media'], ['scan', 'out.media'], ['bs.bass', 'model.scale']]);
    const r = compileGraph(g);
    expect(r.issues).toEqual([]);
    const forge = apparitionParams(r.bundle!).forge as { producers: Array<Record<string, unknown>> };
    const model = forge.producers.find((p) => p.kind === 'model')!;
    expect(model.sourceId).toBe('gpu:L1:model3d');
    const splat = forge.producers.find((p) => p.kind === 'splat')!;
    expect(splat.path).toBe('/scans/forest.ply');
    expect(Number(splat.maxSplats)).toBeLessThanOrEqual(600_000);
    // A media form naming something that is not in the project shows nothing (and reads nothing else).
    setMediaResolver(() => null);
    expect((apparitionParams(r.bundle!).forge as { producers: Array<Record<string, unknown>> }).producers.some((p) => p.kind === 'model' || p.kind === 'splat')).toBe(false);
  });
});
