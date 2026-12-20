import { describe, expect, it } from 'vitest';
import { compileGraph } from '../compiler';
import { MAX_MESH_VERTICES, MAX_VERTICES } from '../schema';
import { apparitionParams, packParams } from '../scene';
import { autoControls } from './autoControls';
import { GRAPH_TEMPLATES } from './templates';
import { NODE_BY_TYPE } from './nodes';
import { randomize, prng } from './random';
import { CITY_SIZES, CITY_SPRAWL, cityPlan } from './phaseForms';
import { NOCTURNE, cityGraph, randomCity, syncCityPasses } from './cityscape';
import { buildGraph } from './templates';

const borough = () => GRAPH_TEMPLATES.find(t => t.id === 'nocturne-borough')!.make();
const PARTS = ['crowns', 'frames', 'landmarks', 'mass', 'sprawl', 'water', 'windows'];
const verts = (g: ReturnType<typeof borough>) => compileGraph(g).bundle!.manifest.meshes.map(m => m.maxStrips * 24);

describe('Nocturne Borough', () => {
  it('is five passes of one Phase City plan, windows and frames run by Glow Chases', () => {
    const g = borough();
    expect(g.nodes.filter(n => n.type === 'phaseCity').map(n => n.values.part).sort()).toEqual(PARTS);
    expect(g.wires.some(w => w.from.node === 'windows' && w.to.node === 'windowsChase')).toBe(true);
    expect(g.wires.some(w => w.from.node === 'frames' && w.to.node === 'framesChase')).toBe(true);
    const { bundle, issues, files } = compileGraph(autoControls(g));
    expect(issues).toEqual([]);
    expect(files!.mesh).toContain('fn prismProfile');
    expect(String(bundle!.manifest.stage.fog?.far)).toMatch(/^\$/);
    // Thousands of buildings beyond the detailed city.
    expect(cityPlan('city', 'metropolis').sprawl).toBeGreaterThanOrEqual(150);
    const labels = bundle!.manifest.controls.map(c => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Skyline height', 'Rebuild rate', 'Morph wave', 'Windows lit', 'Steps per beat',
      'City width', 'Sprawl depth', 'World', 'Floor', 'Floor colour', 'Bay in front', 'Layout', 'Landmark shapes', 'Chase style', 'Palette', 'Haze reach', 'Reflection strength', 'Water colour', 'Water glow', 'Water ripple', 'Camera height']));
    expect(new Set(bundle!.manifest.controls.map(c => c.group))).toEqual(new Set(['City', 'World', 'Buildings', 'Motion', 'Windows', 'Look', 'Camera', 'Lighting']));
    expect(bundle!.manifest.controls.length).toBeLessThanOrEqual(64);
  });

  it.each(Object.keys(CITY_SIZES).flatMap(size => Object.keys(CITY_SPRAWL).map(sprawl => [size, sprawl])))('keeps a %s with %s sprawl inside the vertex budget, every layout compiling', (size, sprawl) => {
    const plan = cityPlan(size, sprawl);
    const total = Object.values(plan.strips).reduce((n, s) => n + s * 24, 0);
    expect(total).toBeLessThanOrEqual(MAX_VERTICES);
    for (const s of Object.values(plan.strips)) expect(s * 24).toBeLessThanOrEqual(MAX_MESH_VERTICES);
    const layouts = NODE_BY_TYPE.get('phaseCity')!.params.find(p => p.key === 'layout')!.options!.map(o => o.value);
    for (const layout of layouts) {
      const g = cityGraph(buildGraph, { ...NOCTURNE, city: { ...NOCTURNE.city, size, sprawl, layout, world: layout === 'grid' ? 'space' : 'ground' } });
      expect(compileGraph(g).issues, `${size} ${layout}`).toEqual([]);
      expect(verts(g).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it('takes every layer control at its min and max, live, without a rebuild', () => {
    const { bundle } = compileGraph(autoControls(borough()));
    const manifest = bundle!.manifest;
    const ends = (pick: 'min' | 'max') => Object.fromEntries(manifest.controls.map(c => [c.key,
      c.kind === 'slider' ? c[pick] : c.kind === 'select' ? c.options[pick === 'min' ? 0 : c.options.length - 1].value
        : c.kind === 'toggle' ? pick === 'max' : c.kind === 'color' ? (pick === 'min' ? [0, 0, 0] : [255, 255, 255]) : undefined]));
    for (const pick of ['min', 'max'] as const) {
      const values = ends(pick);
      const packed = packParams(manifest, values);
      expect(packed.flat().every(Number.isFinite)).toBe(true);
      const { forge } = apparitionParams(bundle!, values) as { forge: Record<string, any> };
      expect([...forge.camera.position, ...forge.camera.target].every(Number.isFinite)).toBe(true);
      expect(forge.fog.far).toBeGreaterThanOrEqual(4);
      expect(forge.fog.far).toBeLessThanOrEqual(200);
      expect(Number.isFinite(forge.optics.ssr ?? 0)).toBe(true);
    }
    // Every choice is live: the kernel reads it from a slot, so no setting rebuilds geometry.
    const select = manifest.controls.filter(c => c.kind === 'select').map(c => c.label);
    expect(select).toEqual(expect.arrayContaining(['World', 'Layout', 'Landmark shapes', 'Palette', 'Chase style', 'Wave source']));
  });

  it('picks frame lots with a scatter whose inverse the towers use', () => {
    for (const size of Object.keys(CITY_SIZES)) {
      const p = cityPlan(size);
      expect((p.prime * p.inv) % p.lots).toBe(1);
      const lots = new Set(Array.from({ length: p.frames }, (_, t) => (t * p.prime) % p.lots));
      expect(lots.size).toBe(p.frames);
    }
  });

  it('draws whole random cities that compile and differ (palette, layout, size, camera)', () => {
    const seen = { layout: new Set<unknown>(), size: new Set<unknown>(), label: new Set<string>() };
    for (let seed = 1; seed <= 60; seed++) {
      const w = randomCity({
        range: (lo, hi, mid = (lo + hi) / 2) => Math.min(hi, Math.max(lo, mid + (prng(seed)() * 2 - 1) * (hi - lo) * 0.5)),
        int: (lo, hi) => lo + Math.floor(prng(seed * 3)() * (hi - lo + 1)),
        pick: list => list[Math.floor(prng(seed * 7 + list.length)() * list.length)],
        chance: p => prng(seed * 11)() < p,
      }, seed);
      const g = cityGraph(buildGraph, w);
      expect(compileGraph(g).issues, w.label).toEqual([]);
      seen.layout.add(w.city.layout); seen.size.add(w.city.size); seen.label.add(w.label.split(' ').slice(0, -1).join(' '));
    }
    expect(seen.layout.size).toBeGreaterThanOrEqual(4);
    expect(seen.size.size).toBeGreaterThanOrEqual(3);
    expect(seen.label.size).toBeGreaterThanOrEqual(10);
  });

  it('Surprise draws city worlds lit for night, and Mutate keeps every pass on one plan', () => {
    let found = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const g = randomize(null, { mode: 'surprise', seed, intensity: (['low', 'medium', 'wild'] as const)[seed % 3] }).graph!;
      if (!g.nodes.some(n => n.type === 'phaseCity')) continue;
      found++;
      expect(compileGraph(g).issues).toEqual([]);
      expect(g.nodes.filter(n => n.type === 'phaseCity').map(n => n.values.part).sort()).toEqual(PARTS);
      // Its own night rig: no bright studio key.
      expect(g.nodes.some(n => n.type === 'spotlight' && Number(n.values.intensity) > 700)).toBe(false);
    }
    expect(found).toBeGreaterThan(5);
    for (let seed = 1; seed <= 10; seed++) {
      const g = randomize(borough(), { mode: 'mutate', seed, intensity: 'wild' }).graph!;
      expect(compileGraph(g).issues).toEqual([]);
      const passes = g.nodes.filter(n => n.type === 'phaseCity');
      const { part: _p, ...plan } = passes[0].values;
      for (const n of passes) expect({ ...n.values, part: undefined }).toEqual({ ...plan, part: undefined });
    }
  });

  it('syncs a nudged pass back to the towers', () => {
    const g = borough();
    g.nodes.find(n => n.id === 'windows')!.values.pitch = 0.9;
    syncCityPasses(g);
    expect(g.nodes.find(n => n.id === 'windows')!.values.pitch).toBe(g.nodes.find(n => n.id === 'towers')!.values.pitch);
  });
});
