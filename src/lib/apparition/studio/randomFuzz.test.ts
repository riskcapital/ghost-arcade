import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileGraph } from '../compiler';
import { bundleProducer } from '../registry';
import { RECIPE_SETS, randomize, type Intensity } from './random';
import { NODE_BY_TYPE } from './nodes';

/** What kind of thing a node is, for coverage. */
function familyOf(type: string): string {
  const def = NODE_BY_TYPE.get(type);
  if (!def) return 'unknown';
  if (def.family === 'signal') return def.bus ? 'sound-motion' : 'signal';
  if (type === 'pDancer' || type === 'dancerSignal') return 'dancer';
  if (type === 'goo') return 'goo';
  if (type === 'matterSystem') return 'matter';
  if (type === 'clothSheet') return 'cloth';
  if (type === 'sdfSurface' || type === 'customMagic') return 'custom-sdf';
  if (type === 'mediaForm') return 'media';
  return def.family;
}

const MEDIA = [{ kind: 'model' as const, source: 'Statue' }, { kind: 'splat' as const, source: 'Forest scan' }, { kind: 'svg' as const, source: 'Logo' }];

describe('Random draws (fuzz)', () => {
  it('2,000 draws across every recipe set all compile, spanning the node families', () => {
    const intensities: Intensity[] = ['low', 'medium', 'wild'];
    const families = new Map<string, number>();
    const perSet = new Map<string, Set<string>>();
    const failures: string[] = [];
    let wired = 0;
    let effects = 0;
    const N = 2000;
    const dump = process.env.GA_WILD_MIX_DUMP;
    if (dump) mkdirSync(dump, { recursive: true });
    for (let i = 0; i < N; i++) {
      const [set] = RECIPE_SETS[i % RECIPE_SETS.length];
      const r = randomize(null, { mode: 'surprise', seed: 7919 * i + 13, intensity: intensities[i % 3], set, media: i % 2 ? MEDIA : [] });
      if (!r.graph) {
        failures.push(`${set} #${i}: ${r.reason}`);
        continue;
      }
      const c = compileGraph(r.graph);
      if (!c.bundle || c.issues.length) failures.push(`${set} #${i}: ${c.issues[0]?.message}`);
      else expect(Object.keys(bundleProducer(c.bundle)).length).toBeGreaterThan(0);
      const seen = new Set(r.graph.nodes.map((n) => familyOf(n.type)));
      for (const f of seen) families.set(f, (families.get(f) ?? 0) + 1);
      perSet.set(set, new Set([...(perSet.get(set) ?? []), ...seen]));
      if (r.graph.wires.some((w) => w.range)) wired++;
      if (r.graph.wires.some((w) => w.to.port === 'picture')) effects++;
      if (dump && set === 'mix' && i < 280) writeFileSync(join(dump, `mix-${i}.json`), JSON.stringify(r.graph));
    }
    expect(failures).toEqual([]);
    const coverage = Object.fromEntries([...families].sort((a, b) => b[1] - a[1]));
    if (dump) writeFileSync(join(dump, 'coverage.json'), JSON.stringify({ coverage, mix: [...(perSet.get('mix') ?? [])].sort(), wired, effects }, null, 1));
    console.log('family coverage (draws containing each):', JSON.stringify(coverage));
    console.log('wild mix families:', [...(perSet.get('mix') ?? [])].sort().join(', '));
    console.log(`draws with signal-bus wiring: ${wired}, with picture effects: ${effects}`);
    for (const f of ['ink', 'particle', 'goo', 'matter', 'cloth', 'world', 'form', 'look', 'sound-motion', 'dancer', 'fx', 'custom-sdf', 'media']) expect(families.get(f) ?? 0, f).toBeGreaterThan(0);
    expect(perSet.get('mix')!.size).toBeGreaterThanOrEqual(10);
  }, 600_000);

  it('Remix makes structural changes (music wiring, effects, materials) and still compiles', () => {
    let structural = 0;
    for (let i = 0; i < 120; i++) {
      const base = randomize(null, { mode: 'surprise', seed: 31 * i + 5, set: i % 2 ? 'specters' : 'particles' }).graph!;
      const r = randomize(base, { mode: 'mutate', seed: 97 * i + 1, intensity: i % 2 ? 'wild' : 'medium' });
      if (!r.graph) continue;
      expect(compileGraph(r.graph).issues).toEqual([]);
      const types = (g: typeof base) => g.nodes.map((n) => n.type).sort().join();
      if (types(base) !== types(r.graph) || r.graph.wires.length !== base.wires.length) structural++;
    }
    expect(structural).toBeGreaterThan(60);
  });
});
