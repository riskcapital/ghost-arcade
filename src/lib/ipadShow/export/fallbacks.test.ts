import { describe, expect, it } from 'vitest';
import { normalizeIpadManifest, normalizeIpadShow } from '../ipadShowSchema';
import { fixtureProject } from '../fixtures/fixtureProject';
import { addShaderFallbacks, fallbackId } from './fallbacks';
import { buildIpadExportPlan } from './plan';
import { lookOf, CUSTOM_LOOK_ID } from './content';
import type { ExportedProject } from './types';
import type { IpadReportItem } from '../ipadShowSchema';
import type { Layer } from '../../types';

const plan = buildIpadExportPlan({ exported: fixtureProject() as unknown as ExportedProject }, { sliceId: null });

describe('shader fallbacks', () => {
  it('adds a pre-rendered video, points the shader at it and lists the pre-render', () => {
    const next = addShaderFallbacks(plan, [{ media: 'lib-orbital', name: 'Orbital Wireframe', reason: 'heavy', surfaces: ['Arch'] }], { seconds: 12 });
    const id = fallbackId('lib-orbital');
    expect(next.show.media.find((m) => m.id === 'lib-orbital')).toMatchObject({ fallback: id });
    expect(next.show.media.find((m) => m.id === id)).toMatchObject({ kind: 'video', duration: 12, origin: { prerendered: true } });
    const work = next.media.find((m) => m.id === id)!;
    expect(work.action).toBe('prerender');
    expect(work.prerender).toMatchObject({ seconds: 12, reason: 'shader:heavy', shader: { media: 'lib-orbital', libraryPath: 'ISF/01_OrbitalWireframe.fs' } });
    expect(work.prerender!.shader!.text).toContain('void main');
    expect(work.need).toEqual(next.media.find((m) => m.id === 'lib-orbital')!.need);
    expect(work.usedBy.length).toBeGreaterThan(0);
    // The plan it came from is untouched; the result is still a valid show.
    expect(plan.show.media.some((m) => m.id === id)).toBe(false);
    const files = [{ path: 'show.json', bytes: 1, sha256: '0'.repeat(64) }, ...next.media.filter((m) => m.file).map((m) => ({ path: m.file!, bytes: 1, sha256: '0'.repeat(64) }))];
    const show = normalizeIpadShow(JSON.parse(JSON.stringify(next.show)), normalizeIpadManifest({ format: 'ghost-arcade-show-package', version: 1, id: 'x', files }));
    expect(show.media.find((m) => m.id === 'lib-orbital')).toMatchObject({ fallback: id });
    // Twice is the same as once; an unknown id changes nothing.
    expect(addShaderFallbacks(next, [{ media: 'lib-orbital', name: 'x', reason: 'heavy' }], { seconds: 12 }).media).toEqual(next.media);
    expect(addShaderFallbacks(plan, [{ media: 'nope', name: 'x', reason: 'uncertain' }]).show).toEqual(plan.show);
  });
});

describe('edge looks', () => {
  it('carries a hand-made stack, and reports what the iPad does not draw', () => {
    const effect = (id: string, stroke: string, fill: string) => ({ id, enabled: true, stroke: { type: stroke }, fill: { type: fill } });
    const items: IpadReportItem[] = [];
    const layer = { name: 'Wall', edgeEffects: { enabled: true, effects: [effect('a', 'neon', 'none'), effect('b', 'laserWeb', 'none')] } } as unknown as Layer;
    const look = lookOf(layer, 1, (i) => items.push(i))!;
    expect(look.id).toBe(CUSTOM_LOOK_ID);
    expect(look.stack).toHaveLength(1);
    expect(items.map((i) => i.code)).toEqual(['look.part-dropped']);
    items.length = 0;
    expect(lookOf({ name: 'Wall', edgeEffects: { enabled: true, effects: [effect('b', 'laserWeb', 'none')] } } as unknown as Layer, 1, (i) => items.push(i))).toBeNull();
    expect(items).toEqual([{ code: 'look.dropped', category: 'looks-different', subject: 'Wall' }]);
  });

  it('names a missing effect by its label', () => {
    const missing = plan.report.filter((r) => r.code === 'effect.missing');
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.map((r) => r.values?.effect)).toContain('Datamosh');
    expect(missing.map((r) => r.values?.effect)).not.toContain('datamoshLite');
  });
});
