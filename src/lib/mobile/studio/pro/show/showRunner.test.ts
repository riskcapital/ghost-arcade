import { describe, expect, it } from 'vitest';
import { normalizeIpadShow, type IpadShowManifest } from '../../../../ipadShow/ipadShowSchema';
import { sampleReport, sampleShow } from '../../../../ipadShow/sampleShow';
import { MOBILE_SHADERS } from '../../../standaloneShaderList';
import { applyFrame, envelopeAt, mediaTimeAt, sameSurfaces, ShowRunner, soundtrackAt } from './showRunner';
import { planSurfaceClips } from '../../surfaceClips';
import { colorImage, importShow } from './showImport';
import { barBeatLabel } from './showTempo';

const manifest = (files: string[]): IpadShowManifest => ({
  format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'sample-0001', projectId: 'sample', name: 'Harbour Hall · Sample', created: '',
  producer: { app: 'Ghost Arcade Pro', version: '', platform: 'win32' }, target: { tier: 'all', output: { sliceId: null, name: 'Main', width: 1920, height: 1080 }, fps: 30 },
  requires: ['core', 'program', 'cues', 'output-effects'], files: files.map((path) => ({ path, bytes: 1, sha256: 'a'.repeat(64), type: '' })), totalBytes: 0, show: 'show.json', report: 'report.json',
});
const files = ['show.json', 'report.json', 'shaders/lumen.fs', 'shaders/prism.fs', 'shaders/custom-waves.fs'];
const opened = () => { const m = manifest(files); return { manifest: m, show: normalizeIpadShow(JSON.parse(JSON.stringify(sampleShow())), m), report: sampleReport() }; };
/** The picture a clip plays (every use is its own clip, `show-<media>@<n>`). */
const pic = (id: string | undefined) => id?.replace(/^show-/, '').replace(/@\d+$/, '');
const ctx = { tier: 'balanced' as const, shaders: MOBILE_SHADERS, runnable: () => true, mediaUrl: (p: string) => `ghostcapture://show/sample-0001/${p}`, maxSurfaces: 64 };

describe('show import', () => {
  it('makes a set with the map, a clip per picture and the first preset on the surfaces', () => {
    const { set, imported, summary } = importShow(opened(), ctx);
    expect(set.surfaces.map((s) => s.name)).toEqual(['Left wall', 'Centre', 'Right wall', 'Floor']);
    expect(set.surfaces[1].mode).toBe('mesh');
    expect(set.surfaces[2].shape?.points).toHaveLength(4);
    expect(set.surfaces[3].masks?.[0].kind).toBe('ellipse');
    // One clip per picture, then one per use of it (surface and values).
    expect(set.clips.slice(0, 4).map((c) => c.shaderId ?? c.kind)).toEqual(['featured-lumenstrata', 'featured-prism', 'shader', 'image']);
    expect(set.clips.slice(4).every((c) => /@\d+$/.test(c.id))).toBe(true);
    expect(set.surfaces.map((s) => pic(s.clipId))).toEqual(['lumen', 'prism', 'lumen', 'coral']);
    expect(set.surfaces[0].clipId).not.toBe(set.surfaces[2].clipId); // Lumenstrata twice: two uses
    // The show's own shader is compiled from the package's file; the colour plays as an image.
    expect(set.clips[2]).toMatchObject({ name: 'House waves', kind: 'shader', src: 'ghostcapture://show/sample-0001/shaders/custom-waves.fs' });
    expect(set.clips[3]).toMatchObject({ name: 'Coral wash', src: colorImage([1, 0.47, 0.35, 1]) });
    expect(set.surfaces.map((s) => s.enabled)).toEqual([true, true, true, true]); // the floor's colour plays as an image
    expect(set.showId).toBe('sample-0001');
    expect(summary).toMatchObject({ surfaces: 4, presets: 3, cues: 4, sections: 5, seconds: 120 });
    const codes = imported.report.map((r) => r.code);
    expect(codes).not.toContain('shader.compile-failed');
    expect(codes).not.toContain('content.color');
    expect(codes).toContain('feature.unknown'); // output-effects
    expect(imported.report.slice(0, 4)).toEqual(sampleReport()); // the desktop's items first
  });

  it('keeps only the surfaces this iPad holds', () => {
    const { set, imported } = importShow(opened(), { ...ctx, maxSurfaces: 2 });
    expect(set.surfaces).toHaveLength(2);
    expect(imported.report.find((r) => r.code === 'limit.surfaces')?.values).toEqual({ count: 4, max: 2 });
  });
});

describe('show runner', () => {
  const runner = () => new ShowRunner(opened().show);

  it('evaluates envelopes and media time', () => {
    expect(envelopeAt([[0, 0], [10, 1]], 5)).toBe(0.5);
    expect(envelopeAt([[0, 0], [5, 0], [5, 1]], 5)).toBe(1);
    expect(envelopeAt([[2, 3]], 0)).toBe(3);
    const g = { start: 10, end: 20, mediaIn: 1, rate: 1, endBehaviour: 'loop' as const, fadeIn: 0, fadeOut: 0, state: {} as never };
    expect(mediaTimeAt(g, 15, 4)).toBe(2);
    expect(mediaTimeAt({ ...g, endBehaviour: 'hold' }, 15, 4)).toBe(4);
    expect(mediaTimeAt({ ...g, endBehaviour: 'stop' }, 15, 4)).toBeNull();
  });

  it('plays, fires cues at markers, holds at a hold section until GO', () => {
    const r = runner();
    let now = 100;
    const fired: string[] = [];
    const log = (events: ReturnType<ShowRunner['tick']>) => events.forEach((e) => { if (e.type === 'cue') fired.push(e.cue.name); if (e.type === 'section') fired.push(`${e.kind} ${e.name}`); });
    log(r.go(now));
    expect(r.playing).toBe(true);
    expect(fired).toEqual(['Intro']);
    const run = (seconds: number) => { for (let i = 0; i < seconds * 10; i++) log(r.tick((now += 0.1))); };
    run(45);
    expect(r.holding).toBe(true);
    expect(r.t).toBeCloseTo(40, 3);
    expect(fired).toEqual(['Intro', 'hold Build']);
    expect(r.goLabel()).toBe('Resume');
    log(r.go(now));
    run(1);
    expect(r.t).toBeGreaterThan(40.5);
    expect(fired).toEqual(['Intro', 'hold Build', 'resume Build', 'Drop']);
    // The Drop vamps: at 70 it goes back to 40 until GO leaves it.
    run(31);
    expect(r.t).toBeLessThan(45);
    expect(fired).toContain('loop Drop');
    log(r.go(now));
    run(31);
    expect(r.t).toBeGreaterThan(70);
    expect(r.section()?.name).toBe('Breakdown');
  });

  it('shows the program on the set, with fades and the floor envelope', () => {
    const o = opened();
    const { set, imported } = importShow(o, ctx);
    const r = new ShowRunner(o.show);
    r.seek(40.5);
    const frame = r.frame(0);
    expect(frame.get('centre')?.opacity).toBeCloseTo(0.5, 5); // half way through a 1 s fade in
    expect(frame.get('floor')?.opacity).toBeCloseTo(0.8 * 0.5 * (0.2 + 0.8 * (0.5 / 15)), 5);
    const surfaces = applyFrame(set.surfaces, frame, imported.surfaceAt, imported.clipOf);
    expect(pic(surfaces[0].clipId)).toBe('prism');
    expect(pic(surfaces[1].clipId)).toBe('custom-waves'); // the show's own shader
    r.recall('p-outro');
    expect(pic(applyFrame(set.surfaces, r.frame(0), imported.surfaceAt, imported.clipOf)[1].clipId)).toBe('lumen');
  });

  it('puts the output correction on the set; only output effects are left out', () => {
    const o = opened();
    o.show.output = { rotation: 0, warp: { corners: [{ x: 0.1, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }, edgeBlend: { left: 0, right: 0.15, top: 0, bottom: 0, gamma: 1.8 } };
    const { set, imported } = importShow(o, ctx);
    expect(set.output).toEqual({ corners: o.show.output.warp!.corners, edgeBlend: o.show.output.edgeBlend });
    expect(imported.report.some((r) => r.subject === 'Output warp and colour')).toBe(false);
  });

  it('runs the output effects this iPad has and reports the rest', () => {
    const o = opened();
    o.show.output.effects = [{ type: 'vignette', enabled: true, params: { amount: 0.5 } }, { type: 'nonesuch', enabled: true, params: {} }];
    const { set, imported } = importShow(o, ctx);
    expect(set.outputEffects).toEqual([{ id: 'out-0', type: 'vignette', enabled: true, params: { amount: 0.5 } }]);
    expect(imported.report).toContainEqual(expect.objectContaining({ code: 'show.left-out', subject: 'Output effects', values: { count: 1 } }));
  });

  it('counts bars and beats as the desktop does', () => {
    const tempo = { offset: 0, segments: [{ bar: 1, bpm: 120, beatsPerBar: 4, beatUnit: 4 }] };
    expect(barBeatLabel(tempo, 0)).toBe('1.1.1');
    expect(barBeatLabel(tempo, 2.75)).toBe('2.2.3');
  });
});

describe('presets on the timeline', () => {
  it('a cue recalling the preset the program is already in leaves the timeline segments playing', () => {
    const show = opened().show;
    show.programs[0].tracks[0].segments[0].state = { ...show.programs[0].tracks[0].segments[0].state, content: { media: 'prism' } };
    const r = new ShowRunner(show);
    r.play(0); // cue 1 at 0:00 recalls Intro, which the program is in
    expect(r.cue).toBe(0);
    expect(r.override).toBeNull();
    expect(r.frame(0).get('left-wall')?.state.content).toEqual({ media: 'prism' });
    r.recall('p-outro'); // another preset still takes over
    expect(r.frame(0).get('left-wall')?.state.content).toEqual({ media: 'coral' });
  });
});

describe('live sections', () => {
  it('hand their pieces to the deck until GO, then the timeline has them again', () => {
    const o = opened();
    const sections = o.show.programs[0].sections;
    sections[0] = { ...sections[0], action: 'live', livePieces: ['left-wall', 'floor'] }; // Intro, 0–20
    const { set, imported } = importShow(o, ctx);
    const r = new ShowRunner(o.show);
    r.play(0);
    r.tick(0.5);
    expect(r.liveSection()?.name).toBe('Intro');
    const surfaces = applyFrame(set.surfaces, r.frame(0.5), imported.surfaceAt, imported.clipOf);
    expect(surfaces[0]).toMatchObject({ enabled: true, source: 'mix', opacity: 1 });
    expect(surfaces[0].clipId).toBeUndefined();
    expect(pic(surfaces[1].clipId)).toBe('prism'); // not a live piece: the timeline keeps it
    for (let t = 1; t <= 30; t++) r.tick(t);
    expect(r.t).toBeLessThan(20); // the live section waits at its end
    expect(r.goLabel()).toBe('Leave Intro');
    r.go(31);
    for (let t = 32; t <= 34; t++) r.tick(t);
    expect(r.liveSection()).toBeNull();
    expect(pic(applyFrame(surfaces, r.frame(34), imported.surfaceAt, imported.clipOf)[0].clipId)).toBe('lumen');
  });
});

describe('crossfades', () => {
  it('an overlap draws the older segment under the newer one at its fade, then hands over', () => {
    const o = opened();
    const track = o.show.programs[0].tracks[0]; // left wall: Lumenstrata 0–40, Prism 40–90 (1 s fades)
    track.segments[0] = { ...track.segments[0], end: 42, fadeOut: 0 };
    const { set, imported } = importShow(o, ctx);
    const r = new ShowRunner(o.show);
    r.seek(40.25);
    const now = r.frame(0).get('left-wall')!;
    expect(now.state.content).toEqual({ media: 'prism' });
    expect(now.opacity).toBeCloseTo(0.25, 5);
    expect(now.from?.state.content).toEqual({ media: 'lumen' });
    expect(now.from?.opacity).toBeCloseTo(1, 5);
    const surfaces = applyFrame(set.surfaces, r.frame(0), imported.surfaceAt, imported.clipOf);
    expect(surfaces[0]).toMatchObject({ opacity: 0.25, fadeFrom: { opacity: 1 } });
    expect([pic(surfaces[0].clipId), pic(surfaces[0].fadeFrom?.clipId)]).toEqual(['prism', 'lumen']);
    expect(planSurfaceClips({ ...set, surfaces }, 8).playing).toEqual(expect.arrayContaining([surfaces[0].clipId, surfaces[0].fadeFrom!.clipId]));
    r.seek(41.5); // the fade in is done: no crossfade, even while the older segment runs on
    const after = applyFrame(surfaces, r.frame(0), imported.surfaceAt, imported.clipOf);
    expect(after[0].fadeFrom).toBeUndefined();
    expect(sameSurfaces(surfaces, after)).toBe(false);
  });
});

describe('soundtrack', () => {
  it('gives each audio file its own time from the show clock, silent outside it', () => {
    const program = { ...opened().show.programs[0], audio: [{ file: 'media/audio/a.m4a', start: 10, gain: 1.5 }, { file: 'media/audio/b.m4a', start: 0, gain: 0.5 }] };
    expect(soundtrackAt(program, 4, [null, 3])).toEqual([{ index: 0, time: null, volume: 1 }, { index: 1, time: null, volume: 0.5 }]);
    expect(soundtrackAt(program, 12.5, [null, 30])).toEqual([{ index: 0, time: 2.5, volume: 1 }, { index: 1, time: 12.5, volume: 0.5 }]);
    expect(soundtrackAt(null, 5)).toEqual([]);
  });
  it('the show clock eases toward the soundtrack, at most 2 ms a frame, and ignores jumps', () => {
    const r = new ShowRunner(opened().show);
    r.play(0);
    r.tick(0.5);
    const t = r.t;
    r.followClock(t + 0.1);
    expect(r.t).toBeCloseTo(t + 0.002, 6);
    r.followClock(t + 5);
    expect(r.t).toBeCloseTo(t + 0.002, 6);
    r.pause();
    r.followClock(t + 0.1);
    expect(r.t).toBeCloseTo(t + 0.002, 6);
  });
});

describe('colour layers', () => {
  it('become a 2 × 2 PNG of the colour, alpha folded in', () => {
    const url = colorImage([1, 0.5, 0, 0.5]);
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
    const at = bytes.findIndex((_, i) => String.fromCharCode(...bytes.slice(i, i + 4)) === 'IDAT');
    // One stored deflate block: zlib header (2 bytes), block header (5), then the rows as they are.
    const raw = bytes.slice(at + 4 + 7, at + 4 + 7 + 14);
    expect([...raw]).toEqual([0, 128, 64, 0, 128, 64, 0, 0, 128, 64, 0, 128, 64, 0]);
  });
});

describe('cue follows', () => {
  const withFollows = () => {
    const show = opened().show;
    show.programs = [];
    show.cues![0].follow = { mode: 'auto', wait: 2, unit: 'seconds', target: 'next', jumpTo: null };
    show.cues![1].follow = { mode: 'auto', wait: 4, unit: 'beats', target: 'jump', jumpTo: 'c4' };
    show.cues![3].follow = { mode: 'go', wait: 0, unit: 'seconds', target: 'loop', jumpTo: null };
    return new ShowRunner(show);
  };
  it('fires an auto follow after its wait, on the clock, with no timeline playing', () => {
    const r = withFollows();
    r.go(10);
    expect(r.cue).toBe(0);
    expect(r.following).toBe(true);
    r.tick(11.9);
    expect(r.cue).toBe(0);
    r.tick(12);
    expect(r.cue).toBe(1);
    // Four beats with no tempo count at 120 bpm: two seconds, then the jump to cue 4.
    r.tick(13.9);
    expect(r.cue).toBe(1);
    r.tick(14);
    expect(r.cue).toBe(3);
    expect(r.following).toBe(false);
    expect(r.blackout).toBe(true);
  });
  it('GO takes the follow target: a loop goes back to the first cue', () => {
    const r = withFollows();
    r.fireCue(3, 0);
    expect(r.goLabel()).toBe('Cue 1 Intro');
    r.go(1);
    expect(r.cue).toBe(0);
  });
  it('a cue fired by hand, a seek or Stop cancels the waiting follow', () => {
    const r = withFollows();
    r.go(0);
    r.fireCue(2, 1);
    r.tick(5);
    expect(r.cue).toBe(2);
    r.go(6);
    r.stop();
    expect(r.following).toBe(false);
  });
});
