import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileGraph } from '../compiler';
import { parseBundle } from '../schema';
import { bundleDef, bundleProducer } from '../registry';
import { autoControls } from './autoControls';
import { GRAPH_TEMPLATES } from './templates';
import { randomize } from './random';
import { exactLoopGraph } from './loopSafe';

/** The new series and how each one loops (blended: why). */
const EXPECTED: Record<string, 'exact' | string> = {
  'sun-eater': 'exact', 'glasswing': 'exact', 'red-crossing': 'exact', 'soft-signal': 'exact',
  'coal-bloom': 'exact', 'phase-estate': 'exact', 'split-equinox': 'exact', 'relay-vault': 'exact', 'bias-loop': 'exact',
  'tidal-score': 'exact', 'nerve-garden': 'exact', 'nocturne-borough': 'exact',
  'verdant-echo': 'motion capture', 'black-iris': 'Goo simulation', 'vitreous': 'Goo simulation',
  'lichen-negative': 'field study', 'spectral-bore': 'field study', 'ovum-drift': 'field study', 'photon-duct': 'field study',
  'white-rot': 'field study', 'synapse-lace': 'field study', 'ink-voltage': 'field study', 'fault-jewel': 'field study',
  'fall-in': 'field study', 'rift-survey': 'field study',
};
const FIXTURES = join(process.cwd(), 'native-renderer/src/ghost_forge/apparition/fixtures');

describe('Perfect Loop capability', () => {
  it.each(Object.entries(EXPECTED))('%s loops %s', (id, want) => {
    const t = GRAPH_TEMPLATES.find(x => x.id === id);
    expect(t, id).toBeDefined();
    const g = autoControls(t!.make());
    const { bundle } = parseBundle(compileGraph(g).files!);
    const exact = want === 'exact';
    expect(exactLoopGraph(g)).toBe(exact);
    expect(bundle!.manifest.loop === 'exact').toBe(exact);
    // The Render to video dialog reads the shader def.
    expect(!!bundleDef(bundle!).exactLoop).toBe(exact);
    if (!exact) return;
    // The producer the core's loop-closure test runs (loop_closure_tests.rs).
    const file = join(FIXTURES, `${id}.loop.json`);
    const text = JSON.stringify(bundleProducer(bundle!), null, 0);
    if (process.env.UPDATE_APPARITION_FIXTURES || !existsSync(file)) writeFileSync(file, text);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it('classifies Random drafts by what they are made of', () => {
    const seen = { exact: 0, blended: 0 };
    for (let seed = 1; seed <= 120; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      const { bundle } = parseBundle(compileGraph(g).files!);
      const exact = exactLoopGraph(g);
      expect(bundle!.manifest.loop === 'exact').toBe(exact);
      seen[exact ? 'exact' : 'blended']++;
      // A Borough or District roll is built only from loop-safe nodes.
      if (g.nodes.some(n => n.type === 'phaseCity')) expect(exact, g.label).toBe(true);
    }
    expect(seen.exact).toBeGreaterThan(0);
    expect(seen.blended).toBeGreaterThan(0);
  });
});
