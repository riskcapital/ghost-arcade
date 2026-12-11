// Ghost Arcade Pro: every surface keeps its own copy of what it shows; "Same on all" syncs values.
import { describe, expect, it } from 'vitest';
import { defaultShow, newSurface, type Show } from './model';
import { clipSource, putOnSurface, sameOnAllSurfaces, sameSourceSurfaces } from './surfaceClips';
import { MOBILE_SHADERS } from '../standaloneShaderList';
import { standaloneShaderPaths } from './shaderAvailability';

const shader = MOBILE_SHADERS.find((s) => !s.requiresImage && standaloneShaderPaths.has(s.path))!.id;
function mapped(count: number): Show {
  const show = defaultShow();
  show.mapping = true;
  show.surfaces = Array.from({ length: count }, (_, i) => newSurface(i));
  show.clips = [...show.clips, { id: 'vid', name: 'Waves', kind: 'video', assetId: 'a1' }];
  return show;
}
const put = (show: Pick<Show, 'clips' | 'surfaces'>, i: number, choice: Parameters<typeof putOnSurface>[2]) => ({ ...show, ...putOnSurface(show, i, choice, true) }) as Show;

describe('each surface has its own copy (Pro)', () => {
  it('the same visual on two surfaces is two clips with their own values', () => {
    let show = put(put(mapped(3), 0, { shader }), 1, { shader });
    const [a, b] = [0, 1].map((i) => show.clips.find((c) => c.id === show.surfaces[i].clipId)!);
    expect(a.id).not.toBe(b.id);
    expect([a.shaderId, b.shaderId]).toEqual([shader, shader]);
    expect(clipSource(a)).toBe(clipSource(b));
    show = { ...show, clips: show.clips.map((c) => (c.id === a.id ? { ...c, params: { speed: 3 } } : c)) };
    expect(show.clips.find((c) => c.id === b.id)!.params).toBeUndefined();
  });

  it('the same video on two surfaces is two copies of it (own playback); the media list keeps one', () => {
    const show = put(put(mapped(2), 0, { clip: 'vid' }), 1, { clip: 'vid' });
    const copies = show.clips.filter((c) => c.copyOf === 'vid');
    expect(copies).toHaveLength(2);
    expect(copies.every((c) => c.assetId === 'a1')).toBe(true);
    expect(show.clips.filter((c) => c.kind === 'video' && !c.copyOf).map((c) => c.id)).toEqual(['vid']);
  });

  it('putting the same thing on a surface again keeps its copy and values; a copy no surface shows goes', () => {
    let show = put(mapped(2), 0, { shader });
    const id = show.surfaces[0].clipId!;
    show = { ...show, clips: show.clips.map((c) => (c.id === id ? { ...c, params: { speed: 2 } } : c)) };
    expect(put(show, 0, { shader }).surfaces[0].clipId).toBe(id);
    const after = put(show, 0, { clip: 'vid' });
    expect(after.clips.some((c) => c.id === id)).toBe(false);
    expect(put(after, 0, { deck: true }).clips.some((c) => c.copyOf)).toBe(false);
  });

  it('Same on all gives every surface with that visual these values, and no other', () => {
    let show = put(put(put(mapped(3), 0, { shader }), 1, { shader }), 2, { clip: 'vid' });
    const id = show.surfaces[0].clipId!;
    show = { ...show, clips: show.clips.map((c) => (c.id === id ? { ...c, params: { speed: 2.5 } } : c)) };
    expect(sameSourceSurfaces(show, id)).toBe(1);
    const r = sameOnAllSurfaces(show, id);
    expect(r.count).toBe(1);
    expect(r.clips.find((c) => c.id === show.surfaces[1].clipId)!.params).toEqual({ speed: 2.5 });
    expect(r.clips.find((c) => c.id === show.surfaces[2].clipId)!.params).toBeUndefined();
    // The values are copied, not shared.
    expect(r.clips.find((c) => c.id === show.surfaces[1].clipId)!.params).not.toBe(r.clips.find((c) => c.id === id)!.params);
  });

  it('the phone app keeps one shared clip per visual', () => {
    const show = mapped(2);
    const a = { ...show, ...putOnSurface(show, 0, { shader }, false) };
    const b = { ...a, ...putOnSurface(a, 1, { shader }, false) };
    expect(b.surfaces[0].clipId).toBe(b.surfaces[1].clipId);
  });
});

describe('older sets and templates (Pro)', () => {
  it('a set where surfaces share a clip gives each its own copy with the same values, once', async () => {
    const { ownSurfaceCopies } = await import('./model');
    const show = mapped(3);
    const shared = show.clips.find((c) => c.kind === 'shader')!;
    show.clips = show.clips.map((c) => (c.id === shared.id ? { ...c, params: { speed: 2 } } : c));
    show.surfaces = show.surfaces.map((s, i) => (i < 2 ? { ...s, clipId: shared.id } : { ...s, clipId: 'vid' }));
    let n = 0;
    const out = ownSurfaceCopies(show, () => `copy-${++n}`);
    expect(out.surfaces.map((s) => s.clipId)).toEqual(['copy-1', 'copy-2', 'copy-3']);
    expect(out.clips.find((c) => c.id === 'copy-1')).toMatchObject({ shaderId: shared.shaderId, params: { speed: 2 }, copyOf: `shader:${shared.shaderId}` });
    expect(out.clips.find((c) => c.id === 'copy-3')).toMatchObject({ copyOf: 'vid', assetId: 'a1' });
    // The deck pad's clip and the media clip stay; converting again changes nothing.
    expect(out.clips.some((c) => c.id === shared.id)).toBe(true);
    expect(ownSurfaceCopies(out)).toBe(out);
    // A desktop show's set is the runner's: left alone.
    expect(ownSurfaceCopies({ ...show, showId: 's1' }).surfaces).toBe(show.surfaces);
  });

  it('a template gives every surface its own copy; the phone app keeps them shared', async () => {
    const { applyTemplate } = await import('./templates');
    const { findTemplate, DEMO_TEMPLATE_ID } = await import('./stageScenes');
    const template = findTemplate(DEMO_TEMPLATE_ID)!;
    const pro = applyTemplate(mapped(0), template, 0, true);
    const ids = pro.surfaces.map((s) => s.clipId).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => pro.clips.find((c) => c.id === id)?.copyOf)).toBe(true);
    const phone = applyTemplate(mapped(0), template, 0, false);
    expect(phone.clips.some((c) => c.copyOf)).toBe(false);
  });
});
