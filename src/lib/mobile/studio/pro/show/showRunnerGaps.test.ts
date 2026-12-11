// The show runner's later gaps: stacked-alpha videos, effects on a picture, preload.
import { describe, expect, it } from 'vitest';
import { normalizeIpadShow, type IpadShow, type IpadShowManifest } from '../../../../ipadShow/ipadShowSchema';
import { sampleReport, sampleShow } from '../../../../ipadShow/sampleShow';
import { MOBILE_SHADERS } from '../../../standaloneShaderList';
import { normalizeShow } from '../../model';
import { planSurfaceClips, preloadWanted } from '../../surfaceClips';
import { importShow } from './showImport';
import { applyFrame, evaluateProgram, presetFrame, stateClip, upcomingSegments } from './showRunner';
import { segmentUseKeys, useKey } from './showUses';
import { USE_PHASE_STEP } from './showImport';

const manifest = (files: string[]): IpadShowManifest => ({
  format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'sample-0001', projectId: 'sample', name: 'Gaps', created: '',
  producer: { app: 'Ghost Arcade Pro', version: '', platform: 'win32' }, target: { tier: 'all', output: { sliceId: null, name: 'Main', width: 1920, height: 1080 }, fps: 30 },
  requires: ['core', 'program', 'cues', 'stacked-alpha'], files: files.map((path) => ({ path, bytes: 1, sha256: 'a'.repeat(64), type: '' })), totalBytes: 0, show: 'show.json', report: 'report.json',
});
const ctx = { tier: 'balanced' as const, shaders: MOBILE_SHADERS, runnable: () => true, mediaUrl: (p: string) => `ghostcapture://show/sample-0001/${p}`, maxSurfaces: 64 };

/** The sample with a stacked-alpha video on the left wall and effects on two of its pictures. */
function gapsShow(): IpadShow {
  const s = sampleShow();
  s.media.push({ id: 'smoke', kind: 'video', name: 'Smoke', file: 'media/smoke.mp4', width: 1280, height: 1440, fps: 30, duration: 10, codec: 'h264', alpha: 'stacked' } as never);
  const intro = s.presets[0];
  intro.states[0] = { ...intro.states[0], content: { media: 'smoke' } };
  // The same picture twice: once plain, once inverted; plus an effect the iPad does not have.
  intro.states[2] = { ...intro.states[2], effects: [{ type: 'invert', enabled: true, params: {} }, { type: 'desktop-only-fx', enabled: true, params: {} }] };
  s.programs[0].tracks[0].segments[0].state = intro.states[0];
  s.programs[0].tracks[2].segments[0].state = intro.states[2];
  return s;
}
const opened = () => {
  const files = ['show.json', 'report.json', 'shaders/lumen.fs', 'shaders/prism.fs', 'shaders/custom-waves.fs', 'media/smoke.mp4'];
  const m = manifest(files);
  return { manifest: m, show: normalizeIpadShow(JSON.parse(JSON.stringify(gapsShow())), m), report: sampleReport() };
};

describe('stacked alpha', () => {
  it('a stacked-matte video keeps its alpha layout on the clip; the phone app drops it with the package file', () => {
    const { set } = importShow(opened(), ctx);
    const smoke = set.clips.find((c) => c.name === 'Smoke')!;
    expect(smoke).toMatchObject({ kind: 'video', alpha: 'stacked', src: 'ghostcapture://show/sample-0001/media/smoke.mp4' });
    // Tests run as the phone edition: the normaliser drops a package file, and the matte with it.
    const phone = normalizeShow(set).clips.find((c) => c.id === smoke.id);
    expect(phone?.src).toBeUndefined();
    expect(phone?.alpha).toBeUndefined();
  });
});

describe('effects on a picture', () => {
  it('one clip per picture and effect chain, carrying the effects the iPad has', () => {
    const { set, imported } = importShow(opened(), ctx);
    const right = imported.show.presets[0].states[2];
    const key = useKey(right)!;
    const fxClip = set.clips.find((c) => c.id === imported.clipOf[key])!;
    expect(fxClip.shaderId).toBe('featured-lumenstrata');
    expect(fxClip.effects?.map((e) => e.type)).toEqual(['invert']);
    // Another use of the same picture is a clip of its own, without the effect.
    const plain = stateClip(imported.clipOf, imported.show.presets[2].states[1])!;
    expect(plain).not.toBe(fxClip.id);
    expect(set.clips.find((c) => c.id === plain)?.effects ?? []).toEqual([]);
    // The set opens with the effect clip on the right wall.
    expect(set.surfaces[2].clipId).toBe(fxClip.id);
    // Only the effect the iPad lacks is reported.
    expect(imported.report.find((r) => r.subject === 'Effects on a picture')?.values).toEqual({ count: 1 });
  });

  it('the timeline puts the effect clip on its surface', () => {
    const { set, imported } = importShow(opened(), ctx);
    const frame = evaluateProgram(imported.show.programs[0], 5);
    const next = applyFrame(set.surfaces, frame, imported.surfaceAt, imported.clipOf);
    expect(set.clips.find((c) => c.id === next[2].clipId)?.effects?.[0].type).toBe('invert');
  });
});

describe('preload', () => {
  it('lists segments starting in the next seconds, soonest first', () => {
    const program = opened().show.programs[0];
    const soon = upcomingSegments(program, 38, 3);
    expect(soon.map((g) => g.start)).toEqual([40, 40, 40, 40].slice(0, soon.length));
    expect(soon.length).toBeGreaterThan(0);
    expect(upcomingSegments(program, 10, 3)).toEqual([]);
  });

  it('keeps preloaded clips loaded while the cap has room, never ones that cannot play', () => {
    const { set } = importShow(opened(), ctx);
    const plan = planSurfaceClips(set, 3);
    const extra = set.clips.map((c) => c.id).filter((id) => !plan.playing.includes(id));
    const wanted = preloadWanted(plan, extra, set.clips);
    expect(wanted.slice(0, plan.playing.length)).toEqual(plan.playing);
    expect(wanted.length).toBeLessThanOrEqual(3);
    expect(preloadWanted(plan, ['no-such-clip'], set.clips)).toEqual(plan.playing);
  });
});

describe('every use is its own instance', () => {
  /** Two surfaces and two sections using the same video and the same shader. */
  function reuseShow(): IpadShow {
    const s = sampleShow();
    s.media.push({ id: 'clip', kind: 'video', name: 'Clip', file: 'media/clip.mp4', width: 640, height: 360, fps: 30, duration: 10, codec: 'h264', alpha: 'none' } as never);
    const st = (surface: string, media: string, params?: Record<string, number>) => ({ surface, visible: true, z: 0, content: params ? { media, params } : { media }, opacity: 1, blend: 'normal', fit: 'fill' as const });
    const seg = (start: number, end: number, state: ReturnType<typeof st>, more = {}) => ({ start, end, state, mediaIn: 0, rate: 1, endBehaviour: 'loop' as const, fadeIn: 0, fadeOut: 0, ...more });
    s.programs[0].tracks = [
      // The same video on two surfaces at once, from different points in it.
      { surface: 'left-wall', segments: [seg(0, 40, st('left-wall', 'clip')), seg(40, 80, st('left-wall', 'prism', { speed: 0.5 })), seg(80, 120, st('left-wall', 'prism', { speed: 3 }))] },
      { surface: 'right-wall', segments: [seg(0, 40, st('right-wall', 'clip'), { mediaIn: 5 }), seg(40, 120, st('right-wall', 'prism', { speed: 0.5 }))] },
      // The same shader in two sections in a row, same values: one instance carries on.
      { surface: 'centre', segments: [seg(0, 60, st('centre', 'lumen')), seg(60, 120, st('centre', 'lumen'))] },
      // A crossfade from a video into itself: two instances.
      { surface: 'floor', segments: [seg(0, 62, st('floor', 'clip'), { fadeOut: 4 }), seg(58, 120, st('floor', 'clip'), { fadeIn: 4, mediaIn: 3 })] },
    ];
    return s;
  }
  const open = () => {
    const files = ['show.json', 'report.json', 'shaders/lumen.fs', 'shaders/prism.fs', 'shaders/custom-waves.fs', 'media/clip.mp4'];
    const m = manifest(files);
    return importShow({ manifest: m, show: normalizeIpadShow(JSON.parse(JSON.stringify(reuseShow())), m), report: [] }, ctx);
  };
  const clipAt = (r: ReturnType<typeof open>, t: number) => applyFrame(r.set.surfaces, evaluateProgram(r.imported.show.programs[0], t), r.imported.surfaceAt, r.imported.clipOf);

  it('the same video on two surfaces plays as two clips, each with its own media time', () => {
    const r = open();
    const at = clipAt(r, 10);
    expect(at[0].clipId).not.toBe(at[2].clipId);
    const [a, b] = [at[0], at[2]].map((s) => r.set.clips.find((c) => c.id === s.clipId)!);
    expect(a.src).toBe(b.src);
    const frame = evaluateProgram(r.imported.show.programs[0], 10);
    expect(frame.get('left-wall')!.mediaTime).toBe(10);
    expect(frame.get('right-wall')!.mediaTime).toBe(15);
  });

  it('the same shader with different values in two sections: two clips, each with its own values', () => {
    const r = open();
    const slow = r.set.clips.find((c) => c.id === clipAt(r, 50)[0].clipId)!;
    const fast = r.set.clips.find((c) => c.id === clipAt(r, 90)[0].clipId)!;
    expect(slow.shaderId).toBe('featured-prism');
    expect(slow.id).not.toBe(fast.id);
    expect(slow.params?.speed).toBe(0.5);
    expect(fast.params?.speed).toBe(3);
  });

  it('the same shader with the same values on two surfaces still moves on its own', () => {
    const r = open();
    const at = clipAt(r, 50);
    const [left, right] = [at[0], at[2]].map((s) => r.set.clips.find((c) => c.id === s.clipId)!);
    expect(left.id).not.toBe(right.id);
    expect(left.params).toEqual(right.params);
    expect(new Set([left.phase ?? 0, right.phase ?? 0]).size).toBe(2);
    expect(Math.max(left.phase ?? 0, right.phase ?? 0) % USE_PHASE_STEP).toBe(0);
  });

  it('one surface carries the same use on across sections; a crossfade into itself gets a second instance', () => {
    const r = open();
    expect(clipAt(r, 30)[1].clipId).toBe(clipAt(r, 90)[1].clipId);
    const program = r.imported.show.programs[0];
    const floorKeys = segmentUseKeys(program.tracks.find((t) => t.surface === 'floor')!);
    expect(floorKeys[0]).not.toBe(floorKeys[1]);
    const mid = clipAt(r, 60)[3];
    expect(mid.fadeFrom?.clipId).toBeTruthy();
    expect(mid.fadeFrom?.clipId).not.toBe(mid.clipId);
  });

  it('presets and envelopes keep the use: an envelope changing a value never swaps the clip', () => {
    const r = open();
    const p = presetFrame(r.imported.show, 'p-drop');
    expect(p.get('left-wall')!.use).toBe(useKey(r.imported.show.presets[1].states[0]));
    const program = { ...r.imported.show.programs[0], envelopes: [{ target: 'surface/left-wall/param/speed', points: [[40, 0], [80, 2]] as [number, number][] }] };
    const f = evaluateProgram(program, 60).get('left-wall')!;
    expect(f.state.content && 'params' in f.state.content ? f.state.content.params?.speed : null).toBe(1);
    expect(stateClip(r.imported.clipOf, f.state, f.use)).toBe(clipAt(r, 50)[0].clipId);
  });
});
