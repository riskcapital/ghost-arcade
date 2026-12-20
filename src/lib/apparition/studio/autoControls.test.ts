import { describe, expect, it } from 'vitest';
import { CONTROL_NODE_TYPES } from './nodes';
import { compileGraph } from '../compiler';
import { allControls } from '../scene';
import { autoControls } from './autoControls';
import { randomize } from './random';
import { GRAPH_TEMPLATES } from './templates';

describe('layer controls for saved systems', () => {
  it('wires colour, shape, motion, glow, material and light settings to inspector controls, and still compiles', () => {
    for (const t of GRAPH_TEMPLATES) {
      const g = autoControls(t.make());
      const r = compileGraph(g);
      expect(r.issues, t.id).toEqual([]);
      const controls = allControls(r.bundle!.manifest);
      const groups = new Set(controls.map((c) => c.group));
      const world = !r.bundle!.manifest.meshes.length;
      const particles = !!r.bundle!.manifest.stage.field;
      // A template with its own full panel (Nocturne Borough) keeps only its groups.
      const authored = g.nodes.filter((n) => CONTROL_NODE_TYPES.has(n.type)).length >= 20;
      const want = authored ? ['Camera', 'Lighting'] : r.bundle!.manifest.stage.goo ? ['Goo look', 'Goo shape', 'Goo motion', 'Background', 'Center object', 'Camera', 'Lighting'] : particles ? ['Particles', 'Camera'] : world ? ['World', 'Camera'] : ['Color', 'Shape', 'Camera', 'Lighting'];
      for (const group of want) expect(groups, `${t.id}: ${group}`).toContain(group);
      if (!world) expect(controls.some((c) => c.kind === 'color')).toBe(true);
    }
  });

  it('gives every Random draft editable controls and leaves wired settings alone', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      const before = new Set(g.wires.map((w) => `${w.to.node}:${w.to.port}`));
      const withControls = autoControls(g);
      const r = compileGraph(withControls);
      expect(r.issues, `seed ${seed}`).toEqual([]);
      expect(r.bundle!.manifest.controls.length).toBeGreaterThanOrEqual(6);
      // No setting gets two wires.
      const targets = withControls.wires.map((w) => `${w.to.node}:${w.to.port}`).filter((k) => !k.includes(':lights') && !k.includes(':forms'));
      expect(new Set(targets).size).toBe(targets.length);
      for (const k of before) expect(targets.filter((x) => x === k).length).toBeLessThanOrEqual(1);
    }
  });

  it('is a no-op on an empty graph and does not change its input', () => {
    const g = GRAPH_TEMPLATES[0].make();
    const snap = JSON.stringify(g);
    autoControls(g);
    expect(JSON.stringify(g)).toBe(snap);
  });
});
