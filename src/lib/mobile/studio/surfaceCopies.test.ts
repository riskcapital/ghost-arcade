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
