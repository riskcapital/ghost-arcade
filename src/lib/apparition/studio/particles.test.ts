import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { compileGraph } from '../compiler';
import { apparitionParams } from '../scene';
import { PARTICLE_LOOKS } from './particleTemplates';
import { GRAPH_TEMPLATES } from './templates';

const PARTICLE_TEMPLATES = GRAPH_TEMPLATES.filter((t) => t.id.startsWith('particles-'));
import { fitPalette, mergeField, PARTICLE_BUDGET } from './particleNodes';
import { autoControlPicks, autoControls } from './autoControls';

describe('particle field nodes', () => {
  it('Random draws compilable particle systems from the looks', async () => {
    const { randomize } = await import('./random');
    for (let seed = 1; seed <= 12; seed++) {
      const r = randomize(null, { mode: 'surprise', seed, set: 'particles' });
      expect(r.graph, String(seed)).toBeTruthy();
      expect(compileGraph(r.graph!).bundle!.manifest.stage.field).toBeTruthy();
    }
  });

  it('compile every template into a valid particle field', () => {
    expect(PARTICLE_TEMPLATES.length).toBe(8);
    const dir = process.env.GA_PARTICLE_SCENES;
    if (dir) mkdirSync(dir, { recursive: true });
    for (const t of PARTICLE_TEMPLATES) {
      const r = compileGraph(t.make());
      expect(r.issues, t.id).toEqual([]);
      const field = r.bundle!.manifest.stage.field as Record<string, unknown>;
      expect(field, t.id).toBeTruthy();
      const forge = apparitionParams(r.bundle!, { fieldPicture: 'LAYER' }).forge as { producers: Array<Record<string, unknown>> };
      const p = forge.producers.find((x) => x.kind === 'particleField')!;
      expect(p, t.id).toBeTruthy();
      expect(Number(p.count)).toBeLessThanOrEqual(PARTICLE_BUDGET.grains);
      expect(JSON.stringify(p)).not.toContain('"$');
      if (dir) writeFileSync(join(dir, `${t.id}.json`), JSON.stringify({ forge }, null, 1));
      // The same system with no background, to composite over other layers.
      if (dir) writeFileSync(join(dir, `${t.id}-clear.json`), JSON.stringify({ forge: apparitionParams(r.bundle!, { fieldPicture: 'LAYER', backgroundFill: 0 }).forge }, null, 1));
    }
  });

  it('gives every particle system a background control that can fade to nothing', () => {
    for (const t of PARTICLE_TEMPLATES) {
      const r = compileGraph(t.make());
      const forge = (v: Record<string, unknown>) => apparitionParams(r.bundle!, v).forge as { optics: { background?: { fill: number; color: number[] } } };
      expect(forge({}).optics.background?.fill, t.id).toBe(1);
      expect(forge({ backgroundFill: 0 }).optics.background?.fill, t.id).toBe(0);
    }
  });

  it('wires a picture template to the chosen layer and keeps picture mode', () => {
    const r = compileGraph(PARTICLE_LOOKS.born());
    const forge = apparitionParams(r.bundle!, { fieldPicture: 'abc' }).forge as { producers: Array<Record<string, unknown>> };
    const p = forge.producers.find((x) => x.kind === 'particleField')!;
    expect(p.pictureSource).toBe('layer-frame:abc');
    expect((p.target as number[])[0]).toBe(3);
  });

  it('clamps modes to the measured budget', () => {
    const g = PARTICLE_LOOKS.murmuration();
    g.nodes.find((n) => n.type === 'particleField')!.values.count = 2_000_000;
    const r = compileGraph(g);
    const modes = (r.bundle!.manifest.stage.field as { modes: { spheres: number } }).modes;
    expect(modes.spheres * 2_000_000).toBeLessThanOrEqual(PARTICLE_BUDGET.spheres + 1);
  });

  it('keeps counts and mode shares when the count follows an Expose control', () => {
    for (const key of ['glass', 'murmuration', 'constellation']) {
      const plain = compileGraph(PARTICLE_LOOKS[key]()).bundle!.manifest.stage.field as Record<string, unknown>;
      const g = PARTICLE_LOOKS[key]();
      const hub = g.nodes.find((n) => n.type === 'particleField')!;
      g.nodes.push({ id: 'ctlCount', type: 'expose', x: 0, y: 0, values: { name: 'Particles', group: 'Particles', min: 1000, max: 2_000_000, default: Number(hub.values.count) } });
      g.wires.push({ id: 'wCount', from: { node: 'ctlCount', port: 'out' }, to: { node: hub.id, port: 'count' } });
      const field = compileGraph(g).bundle!.manifest.stage.field as Record<string, unknown>;
      expect(field.count, key).toBe(plain.count);
      expect(field.modes, key).toEqual(plain.modes);
    }
  });

  it('never puts the particle count on a live layer fader', () => {
    for (const key of Object.keys(PARTICLE_LOOKS)) {
      const g = PARTICLE_LOOKS[key]();
      const hub = g.nodes.find((n) => n.type === 'particleField')!;
      expect([...autoControlPicks(g).keys()], key).not.toContain(`${hub.id}:count`);
      const field = compileGraph(autoControls(g)).bundle!.manifest.stage.field as Record<string, unknown>;
      expect(typeof field.count, key).toBe('number');
    }
  });

  it('merges partial vectors entry by entry', () => {
    const m = mergeField({ look: [1, 2, 3, 4], modes: { grains: true } }, { look: [null, 9], modes: { spheres: 0.5 } });
    expect(m).toEqual({ look: [1, 9, 3, 4], modes: { grains: true, spheres: 0.5 } });
  });

  it('fits a cosine palette through three colours', () => {
    const cols: [number, number, number][] = [[0.9, 0.3, 0.05], [0.03, 0.05, 0.15], [0.85, 0.8, 0.7]];
    const p = fitPalette(cols);
    const at = (t: number, ch: number) => p.a[ch] + p.b[ch] * Math.cos(2 * Math.PI * (p.c[ch] * t + p.d[ch]));
    [0, 0.5, 1].forEach((t, k) => cols[k].forEach((v, ch) => expect(Math.abs(at(t, ch) - v)).toBeLessThan(0.03)));
  });
});
