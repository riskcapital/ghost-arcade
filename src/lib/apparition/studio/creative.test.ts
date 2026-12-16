import { expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { randomGraph, suggestions, connect, mutateTopology } from './creative';
import { GRAPH_TEMPLATES } from './templates';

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
    const edge = g.wires.findIndex((w) => w.to.port === 'meshA');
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
  const g=GRAPH_TEMPLATES.find(t=>t.id==='tide')!.make();
  const b=compileGraph(g).bundle!;
  expect(b.manifest.capabilities).toContain('fluid');
  expect(b.manifest.stage.smoke?.density).toBe(0.13);
  expect(b.manifest.stage.fog?.density).toBe(0.008);
});

it('publishes real layer controls across random graphs and retains stable keys after renaming', async () => {
  const { apparitionParams } = await import('../scene');
  for (let seed = 0; seed < 32; seed++) {
    const g = sculpture(Math.imul(seed, 2654435761) >>> 0);
    const result = compileGraph(g);
    const bundle = result.bundle!;
    const controls = bundle.manifest.controls;
    expect(controls.length).toBeGreaterThanOrEqual(10);
    expect(controls.length).toBeLessThanOrEqual(16);
    expect(new Set(controls.map(c => c.key)).size).toBe(controls.length);
    const active = result.settings!.filter(s => s.slot !== undefined);
    expect(active.some(s => s.node === 'body')).toBe(true);
    expect(active.some(s => s.node === 'wave')).toBe(true);
    expect(active.some(s => s.node === 'surface')).toBe(true);
    const flow = active.find(s => s.node === 'flow' && s.param === 'amount')!;
    const color = active.find(s => s.node === 'glow' && s.param === 'color')!;
    const surface = active.find(s => s.node === 'surface' && s.param === 'albedo')!;
    expect(bundle.mesh).toContain('param(' + flow.slot + 'u)');
    expect(bundle.mesh).toContain('paramColor(' + color.slot + 'u)');
    const { forge } = apparitionParams(bundle, {
      [flow.control.key]: 0.42, [color.control.key]: [255, 0, 0], [surface.control.key]: [0, 255, 0],
    });
    const producer = (forge.producers as any[]).find(p => p.kind === 'apparition');
    expect(producer.params[flow.slot!]).toBe(0.42);
    expect(producer.params[color.slot!]).toEqual([1, 0, 0]);
    expect(producer.meshes[0].material.albedo).toEqual([0, 1, 0]);
    g.nodes.find(n => n.id === 'flow')!.layerControls = { amount: { mode: 'pin', label: 'Surge' } };
    g.autoControls = false;
    const edited = compileGraph(JSON.parse(JSON.stringify(g)));
    expect(edited.bundle?.manifest.controls).toMatchObject([{ key: flow.control.key, label: 'Surge' }]);
  }
});

it('keeps wired pins and disconnected nodes out of auto controls', () => {
  const g = sculpture(3);
  g.nodes.push({ id: 'gain', type: 'expose', x: 0, y: 0, values: { name: 'Gain' } },
    { id: 'loose', type: 'twist', x: 0, y: 0, values: {} });
  g.wires.push({ from: { node: 'gain', port: 'out' }, to: { node: 'flow', port: 'amount' } });
  const result = compileGraph(g);
  expect(result.issues).toEqual([]);
  expect(result.bundle?.manifest.controls[0].key).toBe('gain');
  expect(result.settings?.some(s => s.node === 'loose' || (s.node === 'flow' && s.param === 'amount'))).toBe(false);
});

it('mutates graph topology structurally without breaking compilation', () => {
  for (const t of GRAPH_TEMPLATES.slice(0, 6)) {
    const base = t.make();
    const mutated = mutateTopology(base, 1337);
    expect(compileGraph(mutated).issues).toEqual([]);
    expect(JSON.stringify(mutated)).not.toBe(JSON.stringify(base));
  }
});
