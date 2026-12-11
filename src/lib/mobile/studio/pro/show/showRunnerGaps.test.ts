// The show runner's later gaps: stacked-alpha videos, effects on a picture, preload.
import { describe, expect, it } from 'vitest';
import { normalizeIpadShow, type IpadShow, type IpadShowManifest } from '../../../../ipadShow/ipadShowSchema';
import { sampleReport, sampleShow } from '../../../../ipadShow/sampleShow';
import { MOBILE_SHADERS } from '../../../standaloneShaderList';
import { normalizeShow } from '../../model';
import { planSurfaceClips, preloadWanted } from '../../surfaceClips';
import { importShow } from './showImport';
import { applyFrame, evaluateProgram, stateClip, stateKey, upcomingSegments } from './showRunner';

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
    const key = stateKey(right)!;
    expect(key).not.toBe('lumen');
    const fxClip = set.clips.find((c) => c.id === imported.clipOf[key])!;
    expect(fxClip.shaderId).toBe('featured-lumenstrata');
    expect(fxClip.effects?.map((e) => e.type)).toEqual(['invert']);
    // The plain use of the same picture keeps the plain clip.
    expect(stateClip(imported.clipOf, imported.show.presets[2].states[1])).toBe(imported.clipOf.lumen);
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
