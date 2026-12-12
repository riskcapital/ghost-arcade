import { describe, expect, it } from 'vitest';
import { fixtureProject } from '../fixtures/fixtureProject';
import type { ExportedProject, IpadExportMediaItem } from '../export/types';
import { encodePaintPoints } from '../../utils/paintMask';
import { createPaintMaskCollector, paintMaskAlpha, paintMaskPath } from './paintMask';
import { estimateExport, formatBytes, formatPrepareTime } from './estimate';
import { projectFacts } from './facts';
import { conversionJob, planExport, withoutMissing, type DialogOptions } from './run';
import { projectLocation } from '../export/packagePlan';
import type { IpadExportSource } from './inputs';

const exported = fixtureProject() as unknown as ExportedProject;
const source: IpadExportSource = { input: { exported }, json: JSON.stringify(exported) };
const base: DialogOptions = { tier: 'all', sliceId: undefined, include: { show: true, timeline: true, presets: true, cues: true }, prerender: 'video', fps: 30 };
const fakePng = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const plan = (o: Partial<DialogOptions> = {}) => planExport(source, { ...base, ...o, include: { ...base.include, ...(o.include ?? {}) } }, 2, createPaintMaskCollector(fakePng));

describe('painted masks', () => {
  const stroke = (mode: 'erase' | 'restore', pts: Array<[number, number]>, extra: Partial<{ rx: number; ry: number; softness: number; opacity: number }> = {}) => ({
    id: `${mode}-${pts.length}`, mode, rx: 0.1, ry: 0.1, softness: 0, opacity: 1, ...extra,
    points: encodePaintPoints(pts.map(([x, y]) => ({ x, y }))),
  });
  const at = (a: Float32Array, size: number, u: number, v: number) => a[Math.floor(v * size) * size + Math.floor(u * size)];

  it('starts shown, erases where painted and restores on top (y down)', () => {
    const erased = paintMaskAlpha({ strokes: [stroke('erase', [[0.5, 0.25]])] }, 64);
    expect(at(erased, 64, 0.5, 0.25)).toBe(0);
    expect(at(erased, 64, 0.5, 0.75)).toBe(1);
    expect(at(erased, 64, 0.9, 0.9)).toBe(1);
    const restored = paintMaskAlpha({ strokes: [stroke('erase', [[0.5, 0.25]]), stroke('restore', [[0.5, 0.25]], { opacity: 0.5 })] }, 64);
    expect(at(restored, 64, 0.5, 0.25)).toBeCloseTo(0.5, 5);
  });

  it('applies a stroke once at its opacity, however often its path crosses itself', () => {
    const a = paintMaskAlpha({ strokes: [stroke('erase', [[0.3, 0.5], [0.7, 0.5], [0.3, 0.5], [0.7, 0.5]], { opacity: 0.4 })] }, 64);
    expect(at(a, 64, 0.5, 0.5)).toBeCloseTo(0.6, 5);
  });

  it('softens from (1 − softness) of the radius to the edge', () => {
    const a = paintMaskAlpha({ strokes: [stroke('erase', [[0.5, 0.5]], { rx: 0.25, ry: 0.25, softness: 1 })] }, 128);
    const centre = at(a, 128, 0.5, 0.5), mid = at(a, 128, 0.5 + 0.125, 0.5), edge = at(a, 128, 0.5 + 0.26, 0.5);
    expect(centre).toBeLessThan(0.01);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(edge).toBe(1);
  });

  it('maps a region of the content onto the whole picture', () => {
    const a = paintMaskAlpha({ strokes: [stroke('erase', [[0.75, 0.75]], { rx: 0.05, ry: 0.05 })] }, 64, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(at(a, 64, 0.5, 0.5)).toBe(0);
    expect(at(a, 64, 0.1, 0.1)).toBe(1);
  });

  it('names files by layer (and region) within the package rules', () => {
    expect(paintMaskPath('Layer 1')).toMatch(/^media\/masks\/layer-1-[0-9a-f]{8}\.png$/);
    expect(paintMaskPath('wall')).toBe('media/masks/wall.png');
    expect(paintMaskPath('wall', { x: 0, y: 0, w: 0.5, h: 1 })).toMatch(/^media\/masks\/wall-[0-9a-f]{8}\.png$/);
  });
});

describe('the dialog on the fixture project', () => {
  it('offers what the project has', () => {
    const facts = projectFacts(source.input);
    expect(facts.screens.map((s) => s.sliceId)).toEqual([...facts.screens.slice(0, -1).map((s) => s.sliceId), null]);
    expect(facts.screens.at(-1)!.name).toBe('Whole canvas');
    expect(facts.screenCount).toBe(2);
    expect(facts.defaultScreen).toBe('slice-left');
    expect(facts).toMatchObject({ hasShow: true, hasTimeline: true, hasPresets: true, hasCues: true });
  });

  it('plans, reports and estimates', () => {
    const p = plan();
    expect(p.plan.show.programs.map((x) => x.label)).toEqual(['Show', 'Timeline']);
    expect(p.preflight.groups.length).toBeGreaterThan(0);
    expect(p.preflight.report.length).toBeGreaterThanOrEqual(p.plan.report.length);
    expect(p.estimate.bytes).toBeGreaterThan(0);
  });

  it('paints the painted mask the plan references (the floor is on the right projector)', () => {
    const whole = plan({ sliceId: null });
    const masks = [...whole.masks.files.keys()];
    expect(masks).toEqual(['media/masks/masked.png']);
    expect(JSON.stringify(whole.plan.show)).toContain('media/masks/masked.png');
    expect(whole.plan.report.some((r) => r.code === 'mask.image-dropped')).toBe(false);
  });

  it('keeps each painted mask it makes, once per stroke set', () => {
    let encoded = 0;
    const masks = createPaintMaskCollector((alpha) => { encoded++; return alpha.length ? fakePng() : null; });
    const pm = { enabled: true, inverted: false, strokes: [{ id: 's', mode: 'erase' as const, rx: 0.1, ry: 0.1, softness: 0, opacity: 1, points: encodePaintPoints([{ x: 0.5, y: 0.5 }]) }] };
    expect(masks.rasterize(pm, { layerId: 'masked', size: 512 })).toEqual({ file: 'media/masks/masked.png' });
    expect(masks.rasterize(pm, { layerId: 'masked', size: 512 })).toEqual({ file: 'media/masks/masked.png' });
    expect(encoded).toBe(1);
    expect([...masks.files.keys()]).toEqual(['media/masks/masked.png']);
  });

  it('every option changes show.json', () => {
    const a = plan();
    // iPad: the M-series target allows more (limits), the manifest target says which.
    expect(plan({ tier: 'high' }).plan.target.tier).toBe('high');
    // Screen: the whole canvas is another program size.
    const whole = plan({ sliceId: null }).plan.show;
    expect(whole.canvas).not.toEqual(a.plan.show.canvas);
    // Include.
    expect(plan({ include: { show: false } as DialogOptions['include'] }).plan.show.programs.map((x) => x.label)).toEqual(['Timeline']);
    expect(plan({ include: { timeline: false } as DialogOptions['include'] }).plan.show.programs.map((x) => x.label)).toEqual(['Show']);
    expect(plan({ include: { presets: false } as DialogOptions['include'] }).plan.show.presets.length).toBeLessThan(a.plan.show.presets.length);
    expect(a.plan.show.cues?.length).toBeGreaterThan(0);
    expect(plan({ include: { cues: false } as DialogOptions['include'] }).plan.show.cues).toBeUndefined();
    // Content the iPad can't run.
    const prerendered = (x: ReturnType<typeof plan>) => x.plan.media.filter((m) => m.action === 'prerender').length;
    expect(prerendered(a)).toBeGreaterThan(0);
    expect(prerendered(plan({ prerender: 'leave' }))).toBe(0);
    // Frame rate.
    expect(plan({ fps: 60 }).plan.target.fps).toBe(60);
  });

  it('gives each converted file its conversion spec', () => {
    const p = plan();
    const video = p.plan.media.find((m) => m.action === 'convert-video')!;
    const job = conversionJob(video, { tier: 'all', fps: 30 })!;
    expect(job).toMatchObject({ kind: 'video', target: { tier: 'all', fps: 30 } });
    expect((job.need as { longEdge: number }).longEdge).toBe(Math.round(Math.max(video.need.width, video.need.height)));
    const image = p.plan.media.find((m) => m.action === 'convert-image' && !m.file?.endsWith('.mp4'))!;
    expect(conversionJob(image, { tier: 'high', fps: 60 })).toMatchObject({ kind: 'image', target: { tier: 'high', fps: 60 } });
    expect(conversionJob({ action: 'write-shader' } as IpadExportMediaItem, { tier: 'all', fps: 30 })).toBeUndefined();
  });

  it('names project files by their location, which main can find', () => {
    const item = { source: { libraryId: 'lib-a', src: 'ghost-asset://localhost/show/a.mp4', assetRef: { kind: 'local-file', originalPath: '/show/a.mp4', name: 'a.mp4' } } } as unknown as IpadExportMediaItem;
    expect(projectLocation(item, 'lib-a')).toBe('/show/a.mp4');
    expect(projectLocation({ source: { libraryId: 'lib-a', src: 'ghost-asset://localhost/show/a.mp4' } } as IpadExportMediaItem, 'lib-a')).toBe('ghost-asset://localhost/show/a.mp4');
    expect(projectLocation(undefined, 'lib-a')).toBe('lib-a');
  });

  it('drops what was not made from show.json', () => {
    const p = plan();
    const pre = p.plan.media.find((m) => m.action === 'prerender')!;
    const show = withoutMissing(p.plan.show, new Set(), [], [pre.id]);
    expect(show.media.some((m) => m.id === pre.id)).toBe(false);
    expect(show.programs.every((x) => x.audio.length === 0)).toBe(true);
    const kept = withoutMissing(p.plan.show, new Set(['media/audio/show.m4a']), [], []);
    expect(kept.programs[0].audio).toEqual([{ file: 'media/audio/show.m4a', gain: 1, start: 0 }]);
  });
});

describe('the estimate', () => {
  it('grows with the target and the pre-renders, and reads plainly', () => {
    const p = plan().plan;
    const all = estimateExport(p, { tier: 'all', fps: 30, prerender: true });
    const leave = estimateExport(p, { tier: 'all', fps: 30, prerender: false });
    const high = estimateExport(p, { tier: 'high', fps: 60, prerender: true });
    expect(all.bytes).toBeGreaterThan(leave.bytes);
    expect(high.bytes).toBeGreaterThanOrEqual(all.bytes);
    expect(formatBytes(1.84e9)).toBe('1.8 GB');
    expect(formatBytes(640e6)).toBe('640 MB');
    expect(formatPrepareTime(20)).toBe('under a minute to prepare');
    expect(formatPrepareTime(6 * 60)).toBe('about 6 minutes to prepare');
  });
});
