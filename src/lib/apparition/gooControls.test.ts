import { describe, expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { allControls, apparitionParams } from './scene';
import type { ApparitionBundle } from './schema';
import { autoControls } from './studio/autoControls';
import { FEATURED_SPECTERS, FEATURED_VERSIONS, GRAPH_TEMPLATES } from './studio/templates';
import type { ApparitionGraph } from './studio/graph';

const make = (id: string) => GRAPH_TEMPLATES.find((t) => t.id === id)!.make();
function bundle(g: ApparitionGraph): ApparitionBundle {
  const r = compileGraph(g);
  expect(r.issues).toEqual([]);
  return r.bundle!;
}
const gooOf = (b: ApparitionBundle, values: Record<string, unknown> = {}) => {
  const forge = apparitionParams(b, values).forge as { producers: Array<Record<string, unknown>>; optics: Record<string, unknown> };
  return { goo: forge.producers.find((p) => p.kind === 'goo')!, forge };
};

describe('Goo layer controls', () => {
  it('give every Goo Specter its look, shape, motion, balls, background and center object on the layer', () => {
    for (const id of ['goo-milk', 'goo-chrome', 'goo-reliquary', 'goo-paint-splash', 'goo-pastel-vortex']) {
      const controls = allControls(bundle(autoControls(make(id))).manifest);
      const keys = new Set(controls.map((c) => c.key));
      for (const k of ['goo_finish', 'goo_motion', 'goo_count', 'goo_tip', 'goo_speed', 'goo_roughness', 'goo_beads', 'goo_beadSize',
        'goo_beadVariety', 'goo_vortexWidth', 'goo_background', 'goo_backdropTop', 'goo_centre', 'goo_centreFinish', 'goo_centreSpin']) {
        expect(keys, `${id}: ${k}`).toContain(k);
      }
      // No setting twice: what the Studio publishes as a kernel control (Color A, Strand length) is not repeated.
      expect(controls.some((c) => c.group === 'Goo look' && c.label === 'Color A' && !c.key.startsWith('goo_'))).toBe(true);
      expect(keys.has('goo_colorA') || keys.has('goo_stretch')).toBe(false);
      expect(new Set(controls.map((c) => c.key)).size).toBe(controls.length);
    }
  });

  it('honour the node’s layer-control preferences: hidden settings go, labels rename', () => {
    const g = make('goo-chrome');
    g.nodes.find((n) => n.type === 'goo')!.layerControls = { wobble: { mode: 'hide' }, speed: { label: 'Tempo' } };
    const controls = allControls(bundle(g).manifest);
    expect(controls.some((c) => c.key === 'goo_wobble')).toBe(false);
    expect(controls.find((c) => c.key === 'goo_speed')?.label).toBe('Tempo');
  });

  it('remove the background: transparent cuts the layer out and drops the floor; a sweep drops the floor too', () => {
    const b = bundle(make('goo-milk'));
    const stage = gooOf(b);
    expect(stage.goo.backdrop).toBe(0);
    expect(stage.forge.producers.some((p) => p.kind === 'primitive' && p.shape === 'plane')).toBe(true);
    const clear = gooOf(b, { goo_background: 'transparent' });
    expect(clear.forge.optics.cutout).toBe(true);
    expect(clear.goo.backdrop).toBe(0);
    expect(clear.goo.floor).toBeUndefined();
    expect(clear.forge.producers.some((p) => p.kind === 'primitive' && p.shape === 'plane')).toBe(false);
    const sweep = gooOf(b, { goo_background: 'sweep', goo_backdropTop: [255, 0, 0] });
    expect(Number(sweep.goo.backdrop)).toBeGreaterThan(0);
    expect((sweep.goo.backdropTop as number[])[0]).toBeCloseTo(1);
    expect(sweep.forge.optics.cutout).toBeUndefined();
  });

  it('count balls on the layer and send the core a share of the blobs', () => {
    const b = bundle(make('goo-pastel-vortex'));
    const balls = allControls(b.manifest).find((c) => c.key === 'goo_beads')!;
    expect(balls.kind === 'slider' && balls.max).toBe(130);
    expect(balls.kind === 'slider' && balls.default).toBe(39);
    const { goo } = gooOf(b, { goo_beads: 65, goo_vortexWidth: 2, goo_beadSize: 2.5, goo_beadVariety: 0.6 });
    expect(goo.beads).toBeCloseTo(0.5);
    expect(goo).toMatchObject({ vortexWidth: 2, beadSize: 2.5, beadVariety: 0.6 });
  });

  it('put the center object where the sphere was, and let the layer swap it', () => {
    const b = bundle(make('goo-milk'));
    const { goo } = gooOf(b);
    expect(goo).toMatchObject({ centre: 'sphere', centreSize: 0.35 });
    (goo.centrePos as number[]).forEach((v, i) => expect(v).toBeCloseTo([0, 1.1, 0][i]));
    expect(gooOf(b, { goo_centre: 'atom', goo_centreFinish: 'gold' }).goo).toMatchObject({ centre: 'atom', centreFinish: 'gold' });
    // Chrome Goo, Paint Splash: no sphere, no center object.
    expect(gooOf(bundle(make('goo-chrome'))).goo.centre).toBe('none');
    const splash = gooOf(bundle(make('goo-paint-splash')));
    expect(splash.goo.colliders).toEqual([]);
    expect(splash.forge.producers.filter((p) => p.shape === 'sphere')).toEqual([]);
  });

  it('read graphs saved before Background: a drawn sweep stays a sweep', () => {
    const g = make('goo-reliquary');
    delete g.nodes.find((n) => n.type === 'goo')!.values.background;
    expect(bundle(g).manifest.stage.goo?.background).toBe('sweep');
  });

  it('version only featured Specters', () => {
    for (const id of Object.keys(FEATURED_VERSIONS)) expect(FEATURED_SPECTERS as readonly string[]).toContain(id);
  });
});

describe('the Goo layer panel', () => {
  it('shows the Goo sections in order, menus first within each', () => {
    const controls = allControls(bundle(autoControls(make('goo-milk'))).manifest);
    const groups = [...new Set(controls.map((c) => c.group))];
    const goo = groups.filter((g) => ['Goo look', 'Goo shape', 'Goo motion', 'Balls', 'Background', 'Center object'].includes(g ?? ''));
    expect(goo).toEqual(['Goo look', 'Goo shape', 'Goo motion', 'Balls', 'Background', 'Center object']);
    for (const g of goo) {
      const kinds = controls.filter((c) => c.group === g).map((c) => c.kind);
      expect(kinds.join(' '), g).toMatch(/^(select )*(color )*(slider ?)*$/);
    }
  });
});
