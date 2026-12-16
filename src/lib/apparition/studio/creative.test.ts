import { expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { randomGraph, suggestions, connect, mutateTopology } from './creative';
import { GRAPH_TEMPLATES, buildGraph } from './templates';
import { autoControlPicks, autoControls } from './autoControls';

const sculpture = (seed: number) => randomGraph(seed, 'sculpture');

it('produces reproducible compilable variations', () => {
  const forms = new Set<string>();
  for (let i = 0; i < 128; i++) {
    const g = sculpture(Math.imul(i, 2654435761) >>> 0);
    forms.add(g.nodes[0].type);
    const result = compileGraph(g);
    expect(result.issues).toEqual([]);
    expect(result.bundle).toBeTruthy();
  }
  expect(forms.size).toBeGreaterThan(4);
  expect(sculpture(42)).toEqual(sculpture(42));
});
it('inserts suggestions inline without mutating the original', () => {
  for (const t of GRAPH_TEMPLATES) {
    const g = t.make(),
      before = JSON.stringify(g);
    const edge = g.wires.find((w) => w.to.port === 'meshA')?.id ?? null;
    for (const action of suggestions(g, null, edge)) {
      expect(compileGraph(action.apply()).issues).toEqual([]);
      expect(JSON.stringify(g)).toBe(before);
    }
  }
});
it('rejects cycles and duplicates without detaching', () => {
  const g = sculpture(1);
  const before = JSON.stringify(g);
  expect(connect(g, g.wires[0])).toBe(false);
  expect(connect(g, { from: { node: 'flow', port: 'out' }, to: { node: 'wave', port: 'in' } })).toBe(false);
  expect(JSON.stringify(g)).toBe(before);
});

it('keeps simulated smoke separate from haze',()=>{
  const g=buildGraph('smoke-test','Smoke test',[['body','petals'],['air','fluidSmoke',{density:0.13,swirl:0.43}],['out','output']],[['body','out.meshA'],['air','out.fluid']]);
  const b=compileGraph(g).bundle!;
  expect(b.manifest.capabilities).toContain('fluid');
  expect(b.manifest.stage.smoke?.density).toBe(0.13);
  expect(b.manifest.stage.fog?.density).toBe(0.008);
});

it('publishes layer controls across sculpture graphs: Save picks them, pins keep stable keys', async () => {
  const { apparitionParams } = await import('../scene');
  for (let seed = 0; seed < 32; seed++) {
    const g = sculpture(Math.imul(seed, 2654435761) >>> 0);
    // Save's automatic picks (autoControls.ts) become real controls.
    const saved = compileGraph(autoControls(g)).bundle!;
    const controls = saved.manifest.controls;
    expect(controls.length).toBeGreaterThanOrEqual(6);
    expect(controls.length).toBeLessThanOrEqual(16);
    expect(new Set(controls.map((c) => c.key)).size).toBe(controls.length);
    const surface = controls.find((c) => c.label === 'Surface color')!;
    expect(surface).toBeTruthy();
    const producer = (apparitionParams(saved, { [surface.key]: [0, 255, 0] }).forge.producers as any[]).find((p) => p.kind === 'apparition');
    expect(producer.meshes[0].material.albedo).toEqual([0, 1, 0]);
    // A pin publishes through the compiler under a key that survives renaming.
    g.nodes.find((n) => n.id === 'flow')!.layerControls = { amount: { mode: 'pin', label: 'Surge' } };
    const pinned = compileGraph(JSON.parse(JSON.stringify(g)));
    const flow = pinned.settings!.find((s) => s.node === 'flow' && s.param === 'amount')!;
    expect(pinned.bundle?.manifest.controls).toMatchObject([{ key: flow.control.key, label: 'Surge' }]);
    expect(pinned.bundle!.mesh).toContain('param(' + flow.slot + 'u)');
    const live = (apparitionParams(pinned.bundle!, { [flow.control.key]: 0.42 }).forge.producers as any[]).find((p) => p.kind === 'apparition');
    expect(live.params[flow.slot!]).toBe(0.42);
    // Save never doubles a pinned setting.
    expect(autoControlPicks(g).has('flow:amount')).toBe(false);
  }
});

it('keeps wired pins, hidden settings and disconnected nodes out of the automatic picks', () => {
  const g = sculpture(3);
  g.nodes.push({ id: 'gain', type: 'expose', x: 0, y: 0, values: { name: 'Gain' } },
    { id: 'loose', type: 'twist', x: 0, y: 0, values: {} });
  g.wires.push({ from: { node: 'gain', port: 'out' }, to: { node: 'flow', port: 'amount' } });
  const result = compileGraph(g);
  expect(result.issues).toEqual([]);
  expect(result.bundle?.manifest.controls[0].key).toBe('gain');
  const picks = autoControlPicks(g);
  expect([...picks.keys()].some((k) => k.startsWith('loose:') || k === 'flow:amount')).toBe(false);
  const color = [...picks.keys()].find((k) => k.endsWith(':albedo'))!;
  const [node, param] = color.split(':');
  g.nodes.find((n) => n.id === node)!.layerControls = { [param]: { mode: 'hide' } };
  expect(autoControlPicks(g).has(color)).toBe(false);
  g.nodes.find((n) => n.id === node)!.layerControls = { [param]: { label: 'Skin' } };
  expect(autoControlPicks(g).get(color)).toBe('Skin');
});

it('mutates graph topology structurally without breaking compilation', () => {
  for (const t of GRAPH_TEMPLATES.slice(0, 6)) {
    const base = t.make();
    const mutated = mutateTopology(base, 1337);
    expect(compileGraph(mutated).issues).toEqual([]);
    expect(JSON.stringify(mutated)).not.toBe(JSON.stringify(base));
  }
});
