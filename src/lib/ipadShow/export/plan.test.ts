import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IPAD_REPORT_TEMPLATES, normalizeIpadManifest, normalizeIpadReport, normalizeIpadShow, type IpadShow, type IpadShowManifest } from '../ipadShowSchema';
import { openShowPackage } from '../showPackage';
import { sha256Of, writeStoredZip } from '../storedZip';
import { fixtureProject } from '../fixtures/fixtureProject';
import { canonical, canonicalJson } from './ids';
import { applyConvertedMedia, applyPrerenderResults, buildIpadExportPlan } from './plan';
import { toPackagePlan } from './packagePlan';
import type { ExportedProject, IpadExportPlan } from './types';

/** Set UPDATE_IPAD_FIXTURES=1 to rewrite the fixture files from the code. */
const UPDATE = process.env.UPDATE_IPAD_FIXTURES === '1';
const fixture = (name: string) => new URL(`../fixtures/${name}`, import.meta.url);

/** A manifest listing every file the plan says the package holds. */
function manifestFor(plan: IpadExportPlan, show: IpadShow, extra: { path: string; bytes: number; sha256: string; type: string }[] = []): IpadShowManifest {
  const files = [
    { path: 'show.json', bytes: 1, sha256: '0'.repeat(64), type: 'application/json' },
    { path: 'report.json', bytes: 1, sha256: '0'.repeat(64), type: 'application/json' },
    ...plan.media.filter((m) => m.file).map((m) => ({ path: m.file!, bytes: 1, sha256: '0'.repeat(64), type: 'application/octet-stream' })),
    ...plan.thumbs.map((t) => ({ path: t.file, bytes: 1, sha256: '0'.repeat(64), type: 'image/jpeg' })),
    ...extra,
  ];
  void show;
  return normalizeIpadManifest({ format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'fixture-export', projectId: plan.projectId, name: plan.name, created: '2026-12-11T00:00:00Z', producer: { app: 'Ghost Arcade Pro', version: 'test', platform: 'win32' }, target: plan.target, requires: plan.requires, files, totalBytes: 0, show: 'show.json', report: 'report.json' });
}

/** A few-KB package of the fixture: the files that need no conversion (shaders), the rest left out. */
async function tinyPackage(plan: IpadExportPlan): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const converted = plan.show.media.filter((m) => m.kind === 'video' || m.kind === 'image').map((m) => m.id);
  const show = canonical({ ...applyConvertedMedia(plan.show, [], converted), programs: plan.show.programs.map((p) => ({ ...p, audio: [] })) });
  const shaders = plan.media.filter((m) => m.action === 'write-shader' && m.file && m.text).map((m) => ({ name: m.file!, data: enc.encode(m.text!), type: 'text/plain' }));
  const files = [
    { name: 'show.json', data: enc.encode(canonicalJson(show)), type: 'application/json' },
    { name: 'report.json', data: enc.encode(canonicalJson(plan.report)), type: 'application/json' },
    ...shaders,
  ];
  const manifest: IpadShowManifest = {
    format: 'ghost-arcade-show-package', version: 1, minor: 0, id: 'fixture-tiny', projectId: plan.projectId, name: plan.name, created: '2026-12-11T00:00:00Z',
    producer: { app: 'Ghost Arcade Pro', version: 'fixture', platform: 'win32' }, target: plan.target, requires: plan.requires,
    files: await Promise.all(files.map(async (f) => ({ path: f.name, bytes: f.data.length, sha256: await sha256Of(f.data), type: f.type }))),
    totalBytes: files.reduce((s, f) => s + f.data.length, 0), show: 'show.json', report: 'report.json',
  };
  return writeStoredZip([{ name: 'manifest.json', data: enc.encode(canonicalJson(manifest)) }, ...files]);
}

describe('buildIpadExportPlan on the fixture', () => {
  const project = fixtureProject();
  const plan = buildIpadExportPlan({ exported: project as unknown as ExportedProject });

  it('keeps the fixture project file in step with its code', () => {
    const text = `${JSON.stringify(project, null, 2)}\n`;
    if (UPDATE || !existsSync(fixture('fixture-project.json'))) writeFileSync(fixture('fixture-project.json'), text);
    expect(readFileSync(fixture('fixture-project.json'), 'utf8')).toBe(text);
  });

  it('produces the expected show.json (stable ids, sorted keys), from the saved file too', () => {
    const text = canonicalJson(plan.show, true);
    if (UPDATE || !existsSync(fixture('expected-show.json'))) writeFileSync(fixture('expected-show.json'), text);
    expect(text).toBe(readFileSync(fixture('expected-show.json'), 'utf8'));
    const fromFile = buildIpadExportPlan({ exported: JSON.parse(readFileSync(fixture('fixture-project.json'), 'utf8')) });
    expect(canonicalJson(fromFile.show, true)).toBe(text);
    // Keys sorted at every level.
    const sorted = (v: unknown): boolean => (Array.isArray(v) ? v.every(sorted) : v && typeof v === 'object' ? Object.keys(v).join() === Object.keys(v).sort().join() && Object.values(v).every(sorted) : true);
    expect(sorted(plan.show)).toBe(true);
  });

  it('is accepted by the schema as it is', () => {
    const manifest = manifestFor(plan, plan.show);
    const normalized = normalizeIpadShow(JSON.parse(JSON.stringify(plan.show)), manifest);
    // Everything is kept as it is, except points of surfaces reaching past the schema's frame
    // (−0.5..1.5), which it clamps; geometry reports those as clamped.
    const clamped = new Set(plan.report.filter((r) => r.code === 'output.surface-clamped').map((r) => r.subject));
    const strip = (show: IpadShow) => canonical({ ...show, surfaces: show.surfaces.map((x) => (clamped.has(x.name) ? { ...x, corners: undefined, points: undefined, outline: undefined } : x)) });
    expect(strip(normalized)).toEqual(strip(plan.show));
    expect(normalized.surfaces.map((x) => x.id)).toEqual(plan.show.surfaces.map((x) => x.id));
    expect(normalizeIpadReport(plan.report)).toHaveLength(plan.report.length);
  });

  it('covers the fixture: surfaces, presets, programs, cues', () => {
    const s = plan.show;
    expect(s.canvas).toEqual({ width: 1920, height: 1080 });
    expect(plan.target.output.sliceId).toBe('slice-left');
    const ids = s.surfaces.map((x) => x.id);
    // Bottom first: the editor's top layer (the logo) is near the end; the added layer over it.
    expect(ids.indexOf('sub:row-logo-add')).toBe(ids.indexOf('logo') + 1);
    expect(s.surfaces.find((x) => x.id === 'sub:row-logo-add')?.linkedTo).toBe('logo');
    expect(ids).toContain('p-drop/wall-mesh');
    expect(s.surfaces.find((x) => x.id === 'wall-mesh')?.kind).toBe('mesh');
    expect(s.groups.map((g) => g.id)).toEqual(['group-u']); // The panels are on the right projector only.
    expect(s.presets.map((p) => p.id)).toEqual(['current', 'p-intro', 'p-drop']);
    expect(s.presets.find((p) => p.id === 'p-intro')!.states.find((x) => x.surface === 'logo')!.loops?.envelopes[0].target).toBe('surface/logo/opacity');
    expect(s.presets.find((p) => p.id === 'p-drop')!.states.find((x) => x.surface === 'logo')!.z).toBe(0);
    expect(s.programs.map((p) => p.label)).toEqual(['Show', 'Timeline']);
    const [show, timeline] = s.programs;
    expect(show.sections.map((x) => x.action)).toEqual(['through', 'hold', 'vamp', 'jump', 'through']);
    expect(show.presetsAt.map((p) => p.preset)).toEqual(['p-intro', 'p-drop', 'p-intro', 'p-drop']);
    expect(show.markers).toEqual([{ cue: 'cue-1', time: 0 }, { cue: 'cue-2', time: 20 }]);
    expect(show.audio).toEqual([{ file: 'media/audio/show.m4a', gain: 1, start: 0 }]);
    expect(timeline.markers).toEqual([{ cue: 'cue-3', time: 5 }]);
    expect(timeline.endAction).toBe('blackout');
    // 26 blends on the blend strip.
    const blends = new Set(timeline.tracks.find((t) => t.surface === 'blend-strip')!.segments.map((g) => g.state.blend));
    expect(blends.size).toBe(26);
    // A crossfade, a hold and a stop on the back wall.
    const wall = timeline.tracks.find((t) => t.surface === 'wall-mesh')!.segments;
    expect(wall.some((g) => g.endBehaviour === 'hold')).toBe(true);
    expect(wall.some((g) => g.endBehaviour === 'stop' && g.rate === 2)).toBe(true);
    expect(timeline.envelopes.some((e) => e.target === 'surface/shape-warp/opacity')).toBe(true);
    // The arch is on the right projector: its lane shows up on the whole canvas.
    const whole = buildIpadExportPlan({ exported: project as unknown as ExportedProject }, { sliceId: null });
    expect(whole.show.programs[1].envelopes.some((e) => e.target === 'surface/rest-mesh/param/speed')).toBe(true);
    expect(whole.show.groups.map((g) => g.id)).toEqual(['group-i', 'group-u']);
    expect(s.cues!.map((c) => c.actions.map((a) => a.kind))).toEqual([['preset'], ['preset', 'blackout'], ['timeline', 'surfaceOpacity'], []]);
  });

  it('lists the media with the largest size each is shown at', () => {
    const byId = new Map(plan.media.map((m) => [m.id, m]));
    expect(byId.get('lib-wall')?.action).toBe('convert-video');
    expect(byId.get('lib-wall')?.need.width).toBeGreaterThan(500);
    expect(byId.get('lib-orbital')?.action).toBe('write-shader');
    expect(plan.media.find((m) => m.action === 'prerender')?.prerender?.layerId).toBe('particles');
    // Nothing is made for surfaces off this Screen: the floor and the arch are on the right projector.
    expect(plan.media.some((m) => m.usedBy.length && m.usedBy.every((s) => !plan.show.surfaces.some((x) => x.id === s)))).toBe(false);
    expect(plan.media.some((m) => m.usedBy.includes('masked'))).toBe(false);
    const whole = buildIpadExportPlan({ exported: project as unknown as ExportedProject }, { sliceId: null });
    const right = buildIpadExportPlan({ exported: project as unknown as ExportedProject }, { sliceId: 'slice-right' });
    expect(right.media.some((m) => m.action === 'prerender')).toBe(false);
    expect(right.show.media.some((m) => m.id.startsWith('pre-'))).toBe(false);
    expect(plan.media.find((m) => m.action === 'soundtrack')?.file).toBe('media/audio/show.m4a');
    const floor = whole.media.find((m) => m.usedBy.includes('masked'))!;
    expect(floor.trim).toEqual({ start: 0.1, end: 0.9 });
    for (const m of plan.media) if (m.file) expect(m.file).toMatch(/^(media|shaders|thumbs)\/[a-z0-9_-]+(\/[a-z0-9_-]+)*\.[a-z0-9]+$/);
  });

  it('reports with the shared codes', () => {
    const codes = new Set(plan.report.map((r) => r.code));
    for (const c of ['content.live-input', 'content.camera', 'effect.missing', 'content.prerendered', 'show.left-out']) expect(codes).toContain(c);
    for (const r of plan.report) if (!['mask.dropped', 'output.surface-clamped', 'output.warp-simplified', 'output.warp-unsolved', 'deck.group-feed', 'deck.row-mapped', 'geometry.shape-follow-approximated'].includes(r.code)) expect(IPAD_REPORT_TEMPLATES[r.code], r.code).toBeTruthy();
  });

  it('is the same plan twice', () => {
    const again = buildIpadExportPlan({ exported: fixtureProject() as unknown as ExportedProject });
    expect(canonicalJson(again.show)).toBe(canonicalJson(plan.show));
    expect(again.report).toEqual(plan.report);
    expect(again.media).toEqual(plan.media);
  });

  it('follows the options: Screen, presets, programs, target', () => {
    const right = buildIpadExportPlan({ exported: project as unknown as ExportedProject }, { sliceId: 'slice-right', include: { presets: false, timeline: false, cues: false } });
    expect(right.target.output.sliceId).toBe('slice-right');
    expect(right.show.output.grade?.brightness).toBe(0.9);
    expect(right.show.programs.map((p) => p.label)).toEqual(['Show']);
    // Only the presets the Show plays.
    expect(right.show.presets.map((p) => p.id).sort()).toEqual(['p-drop', 'p-intro']);
    expect(right.show.cues).toBeUndefined();
    const whole = buildIpadExportPlan({ exported: project as unknown as ExportedProject }, { sliceId: null, prerender: 'leave' });
    expect(whole.show.canvas).toEqual({ width: 3840, height: 1080 });
    expect(whole.media.some((m) => m.action === 'prerender')).toBe(false);
  });

  it('writes a tiny package the reader opens', async () => {
    const bytes = await tinyPackage(plan);
    if (UPDATE || !existsSync(fixture('tiny.ghostshow'))) writeFileSync(fixture('tiny.ghostshow'), bytes);
    const saved = new Uint8Array(readFileSync(fixture('tiny.ghostshow')));
    expect(Buffer.from(saved).equals(Buffer.from(bytes))).toBe(true);
    const opened = await openShowPackage(new Blob([saved as BlobPart]));
    expect(opened.show.surfaces.length).toBe(plan.show.surfaces.length);
    expect(opened.show.programs).toHaveLength(2);
    expect(saved.length).toBeLessThan(200 * 1024);
  });

  it('takes the converted files back into show.json', () => {
    const vid = plan.show.media.find((m) => m.kind === 'video' && !('origin' in m && m.origin))!;
    const next = applyConvertedMedia(plan.show, [{ id: vid.id, width: 1280, height: 720, codec: 'h264', duration: 5.5 }]);
    expect(next.media.find((m) => m.id === vid.id)).toMatchObject({ width: 1280, height: 720, codec: 'h264', duration: 5.5 });
  });

  it('hands the package writer its plan', () => {
    const pkg = toPackagePlan(plan, { temp: { show: 'show-mix.wav' }, jobFor: (m) => ({ kind: m.kind }) });
    expect(pkg.shaders.map((s) => s.path).sort()).toEqual(plan.media.filter((m) => m.action === 'write-shader').map((m) => m.file).sort());
    expect(pkg.media.find((m) => m.path === 'media/audio/show.m4a')?.source).toEqual({ temp: 'show-mix.wav' });
    // No pre-render made yet: left out.
    expect(pkg.media.some((m) => m.path.includes('pre-particles'))).toBe(false);
    expect(pkg.media.find((m) => m.path === 'media/video/lib-wall.mp4')).toEqual({ path: 'media/video/lib-wall.mp4', name: 'wall.mov', source: { project: 'C:/Shows/Fixture/wall.mov' }, job: { kind: 'video' } });
    for (const m of pkg.media) if ('project' in m.source) expect(m.source.project).toMatch(/^C:\/Shows\/Fixture\//);
    expect(pkg.thumbs[0].data.startsWith('data:image/')).toBe(true);
  });
});

describe('applyPrerenderResults', () => {
  it('draws a pre-rendered loop as rendered and keeps it on the music', () => {
    const plan = buildIpadExportPlan({ exported: fixtureProject() as unknown as ExportedProject }, { sliceId: null });
    const pre = plan.media.find((m) => m.action === 'prerender')!;
    // Give one state a crop and flip, as the layer may have.
    const show = JSON.parse(JSON.stringify(plan.show)) as IpadShow;
    const st = show.presets[0].states.find((s) => s.content && 'media' in s.content && s.content.media === pre.id)!;
    st.placement = { x: 0.5, y: 0.5, w: 0.5, h: 1, angle: 0, flipH: true };
    st.fit = 'contain';
    const next = applyPrerenderResults(show, [{ id: pre.id, durationSec: 19, start: 0, width: 640, height: 360, fps: 30, loop: { startsAt: 10, renderedZeroAt: 9, crossfade: 1 } }]);
    expect(next.media.find((m) => m.id === pre.id)).toMatchObject({ width: 640, height: 360, duration: 19 });
    const after = next.presets[0].states.find((s) => s.surface === st.surface)!;
    expect(after.fit).toBe('stretch');
    expect(after.placement).toBeUndefined();
    const segs = next.programs.flatMap((p) => p.tracks.flatMap((t) => t.segments)).filter((g) => g.state.content && 'media' in g.state.content && g.state.content.media === pre.id);
    expect(segs.length).toBeGreaterThan(0);
    for (const g of segs) {
      expect(g.endBehaviour).toBe('loop');
      expect(g.rate).toBe(1);
      expect(g.mediaIn).toBeCloseTo(((g.start + 9) % 19 + 19) % 19, 6);
    }
    // Not a loop: holds, from rendered time.
    const once = applyPrerenderResults(show, [{ id: pre.id, durationSec: 20, start: 5, width: 640, height: 360, fps: 30, loop: null }]);
    const g0 = once.programs.flatMap((p) => p.tracks.flatMap((t) => t.segments)).find((g) => g.state.content && 'media' in g.state.content && g.state.content.media === pre.id)!;
    expect(g0.endBehaviour).toBe('hold');
    expect(g0.mediaIn).toBe(Math.max(0, Math.min(20, g0.start - 5)));
    // Other media is untouched.
    expect(next.media.filter((m) => m.id !== pre.id)).toEqual(plan.show.media.filter((m) => m.id !== pre.id));
  });
});
