import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileGraph } from '../compiler';
import { parseBundle } from '../schema';
import { bundleProducer } from '../registry';
import { autoControls } from './autoControls';
import { GRAPH_TEMPLATES } from './templates';
import { randomize } from './random';
import { cityGraph, NOCTURNE } from './cityscape';
import { buildGraph } from './templates';

const NEW_SERIES = ['coal-bloom', 'verdant-echo', 'black-iris', 'vitreous', 'nerve-garden', 'phase-estate', 'split-equinox', 'relay-vault', 'bias-loop', 'tidal-score',
  'lichen-negative', 'spectral-bore', 'ovum-drift', 'photon-duct', 'white-rot', 'synapse-lace', 'ink-voltage', 'fault-jewel', 'fall-in', 'rift-survey'];
const FIXTURES = join(process.cwd(), 'native-renderer/src/ghost_forge/apparition/fixtures');

/** What Studio sends the core on New layer / Save: the producer of a compiled draft. */
function producer(g: ReturnType<typeof buildGraph>) {
  const { files, issues } = compileGraph(autoControls(g));
  expect(issues, g.label).toEqual([]);
  const { bundle } = parseBundle(files!);
  return bundleProducer(bundle!);
}

describe('city drafts can become layers', () => {
  it('declares a world span on every city pass, and the core test render gets the drafts (layer_ready_tests.rs)', () => {
    const drafts: Array<{ name: string; producer: unknown }> = [];
    // Random Borough rolls, at every intensity.
    let rolls = 0;
    for (let seed = 1; seed <= 400 && rolls < 6; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      if (!g.nodes.some(n => n.type === 'phaseCity')) continue;
      rolls++;
      drafts.push({ name: `roll-${seed}`, producer: producer(g) });
    }
    // The template at its largest: megacity, endless sprawl, biggest lots and skyline, in space.
    const big = { ...NOCTURNE, city: { ...NOCTURNE.city, size: 'megacity', sprawl: 'endless', pitch: 1.2, height: 8, gap: 6, world: 'space' } };
    drafts.push({ name: 'largest', producer: producer(cityGraph(buildGraph, big)) });
    drafts.push({ name: 'template', producer: producer(GRAPH_TEMPLATES.find(t => t.id === 'nocturne-borough')!.make()) });

    for (const d of drafts) {
      const meshes = (d.producer as { meshes: Array<{ span?: number }> }).meshes;
      expect(meshes.every(m => (m.span ?? 0) > 60), d.name).toBe(true);
    }
    // Every other new Specter too (no span of its own: they stay within the stage).
    for (const id of NEW_SERIES) drafts.push({ name: `series-${id}`, producer: producer(GRAPH_TEMPLATES.find(t => t.id === id)!.make()) });
    const file = join(FIXTURES, 'layer-ready.json');
    const text = JSON.stringify(drafts);
    if (process.env.UPDATE_APPARITION_FIXTURES || !existsSync(file)) writeFileSync(file, text);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });
});
