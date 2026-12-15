import { describe, expect, it } from 'vitest';
import type { IpadContent, IpadMedia, IpadProgram } from '../ipadShowSchema';
import { fixtureProject } from '../fixtures/fixtureProject';
import { bakeProgram, pictureContent, sampleTimes } from './bake';
import { readShowDoc, type DocKind } from './doc';
import { simplifyEnvelope, envelopeValue } from './envelope';
import { evaluateProgram } from './ipadRunner.testutil';
import { prepareExport } from './plan';
import { DesktopScene } from './scene';
import type { ExportedProject } from './types';
import { bigTimelineProject } from './bigTimeline.testutil';

/** A small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a surface shows, without the values envelopes move (shader inputs). */
const key = (c: IpadContent) => (c && 'media' in c ? `media:${c.media}` : JSON.stringify(c));
const FRAME = 1 / 30;

interface Mismatch { t: number; surface: string; why: string }

/**
 * Bake a document, then at `n` random times compare every surface of the desktop's own scene
 * with what the iPad's runner makes of the baked program.
 */
function compare(exported: ExportedProject, kind: DocKind, n: number, seed: number) {
  const ctx = prepareExport({ exported });
  const doc = readShowDoc(exported.project.showTimeline, kind)!;
  const { program } = bakeProgram(ctx.model, doc, ctx.registry, undefined, { boxPx: ctx.boxPx, screen: ctx.screen, report: () => {} });
  const media = new Map<string, IpadMedia>(ctx.registry.mediaList().map((m) => [m.id, m]));
  const duration = (id: string) => { const m = media.get(id); return m && m.kind === 'video' && m.duration > 0 ? m.duration : null; };
  const scene = new DesktopScene({ model: ctx.model, doc });
  const content = pictureContent(ctx.registry, ctx.boxPx);
  const random = rng(seed);
  const mismatches: Mismatch[] = [];
  let checked = 0, crossfades = 0, worstFrom = 0;
  for (let i = 0; i < n; i++) {
    const t = random() * doc.duration;
    const desk = new Map<string, Array<{ c: IpadContent; opacity: number; mediaTime: number | null; video: boolean }>>();
    for (const pic of scene.at(t).pictures) {
      if (pic.opacity <= 1e-6) continue;
      const c = content(pic).content;
      if (!c) continue;
      const list = desk.get(pic.surface) ?? [];
      const isVideo = 'media' in c && media.get(c.media)?.kind === 'video';
      list.push({ c, opacity: pic.opacity, mediaTime: pic.clock.kind === 'clip' && isVideo ? pic.clock.clip.mediaTime : null, video: isVideo });
      desk.set(pic.surface, list);
    }
    const ipad = evaluateProgram(program, t, { duration });
    const surfaces = new Set([...desk.keys(), ...ipad.keys()]);
    for (const surface of surfaces) {
      checked++;
      const d = desk.get(surface) ?? [];
      const p = ipad.get(surface);
      const shown = p ? [{ c: p.state.content, opacity: p.opacity, mediaTime: p.mediaTime }, ...(p.from && p.from.opacity > 1e-6 ? [{ c: p.from.state.content, opacity: p.from.opacity, mediaTime: p.from.mediaTime }] : [])].filter((x) => x.opacity > 1e-6 && x.c) : [];
      if (!d.length) {
        if (shown.some((x) => x.opacity > 0.01)) mismatches.push({ t, surface, why: `iPad shows ${key(shown[0].c)} at ${shown[0].opacity}, desktop nothing` });
        continue;
      }
      if (d.length === 1) {
        const want = d[0];
        const got = shown.find((x) => key(x.c) === key(want.c));
        if (!got) { mismatches.push({ t, surface, why: `desktop ${key(want.c)}, iPad ${shown.map((x) => key(x.c)).join(' + ') || 'nothing'}` }); continue; }
        const total = shown.filter((x) => key(x.c) === key(want.c)).reduce((s, x) => s + x.opacity, 0);
        if (Math.abs(total - want.opacity) > 0.01) mismatches.push({ t, surface, why: `opacity desktop ${want.opacity.toFixed(4)} iPad ${total.toFixed(4)}` });
        for (const x of shown) if (key(x.c) !== key(want.c) && x.opacity > 0.01) mismatches.push({ t, surface, why: `iPad also shows ${key(x.c)} at ${x.opacity}` });
        if (want.mediaTime !== null && got.mediaTime !== null) {
          const dur = want.c && 'media' in want.c ? duration(want.c.media) : null;
          let diff = Math.abs(want.mediaTime - got.mediaTime);
          if (dur) diff = Math.min(diff, Math.abs(dur - diff));
          if (diff > FRAME + 1e-6) mismatches.push({ t, surface, why: `media time desktop ${want.mediaTime.toFixed(4)} iPad ${got.mediaTime.toFixed(4)}` });
        }
        continue;
      }
      // Two pictures crossing over on one surface: the incoming one exactly, the outgoing one by
      // the linear fade the package can say (≤ 0.21 off a constant-power dissolve).
      crossfades++;
      if (!p) { mismatches.push({ t, surface, why: 'crossfade missing on the iPad' }); continue; }
      // Either desktop picture may be the incoming one (both sides can show the same media).
      const options = d.filter((x) => key(x.c) === key(p.state.content));
      const newest = options.sort((a, b) => Math.abs(a.opacity - p.opacity) - Math.abs(b.opacity - p.opacity))[0];
      if (!newest) { mismatches.push({ t, surface, why: `crossfade: iPad top ${key(p.state.content)} not on the desktop` }); continue; }
      if (Math.abs(newest.opacity - p.opacity) > 0.01) mismatches.push({ t, surface, why: `crossfade incoming desktop ${newest.opacity.toFixed(4)} iPad ${p.opacity.toFixed(4)}` });
      const older = d.find((x) => x !== newest);
      if (older && p.from && key(p.from.state.content) === key(older.c)) worstFrom = Math.max(worstFrom, Math.abs(older.opacity - p.from.opacity));
      else if (older && older.opacity > 0.01) mismatches.push({ t, surface, why: 'crossfade outgoing missing' });
    }
  }
  return { mismatches, checked, crossfades, worstFrom, program };
}

describe('program bake', () => {
  it('matches the desktop scene at 200 random times (Show)', () => {
    const r = compare(fixtureProject() as unknown as ExportedProject, 'show', 200, 1);
    expect(r.mismatches.slice(0, 10)).toEqual([]);
    expect(r.checked).toBeGreaterThan(1000);
    expect(r.worstFrom).toBeLessThanOrEqual(0.22);
  });

  it('matches the desktop scene at 200 random times (Timeline)', () => {
    const r = compare(fixtureProject() as unknown as ExportedProject, 'timeline', 200, 2);
    expect(r.mismatches.slice(0, 10)).toEqual([]);
    expect(r.checked).toBeGreaterThan(1000);
    expect(r.worstFrom).toBeLessThanOrEqual(0.22);
  });

  it('bakes a 5-minute Timeline with 40 rows in under 10 s and still matches it', () => {
    const project = bigTimelineProject(40, 300);
    const began = performance.now();
    const ctx = prepareExport({ exported: project });
    const doc = readShowDoc(project.project.showTimeline, 'timeline')!;
    const { program } = bakeProgram(ctx.model, doc, ctx.registry, undefined, { boxPx: ctx.boxPx, screen: ctx.screen, report: () => {} });
    const ms = performance.now() - began;
    expect(doc.duration).toBeGreaterThanOrEqual(300);
    expect(program.tracks.length).toBe(40);
    console.log(`bake: ${Math.round(ms)} ms, ${program.tracks.reduce((n, t) => n + t.segments.length, 0)} segments, ${program.envelopes.length} envelopes`);
    expect(ms).toBeLessThan(10000);
    const r = compare(project, 'timeline', 200, 3);
    expect(r.mismatches.slice(0, 10)).toEqual([]);
  }, 60000);

  it('samples just inside every event interval and on the grid', () => {
    const s = sampleTimes([0, 1, 1.00001, 2], 4);
    expect(s[0]).toEqual({ t: 0.0001, k: 0 });
    expect(s.filter((x) => x.k === 1)).toHaveLength(1);
    expect(s.filter((x) => x.k === 0).map((x) => x.t)).toEqual([0.0001, 0.25, 0.5, 0.75, 0.9999]);
  });
});

describe('envelopes', () => {
  it('simplify within the tolerance and keep steps', () => {
    const samples: [number, number][] = [];
    for (let i = 0; i <= 200; i++) samples.push([i / 20, Math.sin(i / 20)]);
    samples.push([10, 5]);
    const env = simplifyEnvelope(samples, 0.004);
    expect(env.length).toBeLessThan(80);
    for (const [t, v] of samples.slice(0, -1)) if (t < 10) expect(Math.abs(envelopeValue(env, t) - v)).toBeLessThanOrEqual(0.004 + 1e-9);
    expect(envelopeValue(env, 10)).toBe(5);
    expect(simplifyEnvelope([[0, 1], [1, 1], [2, 1]], 0.01)).toEqual([[0, 1]]);
  });
});

export type { IpadProgram };
