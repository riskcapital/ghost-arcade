/**
 * Peak load (D1 item 6): from the baked segments, the most different pictures (shader and video
 * renders) and videos playing at once, with when; compared with the target tier's limits
 * (spec 1.12) as `limit.*` report items. Presets recalled by hand are checked the same way.
 */
import { IPAD_TIER_LIMITS, type IpadMedia, type IpadPreset, type IpadProgram, type IpadReportItem, type IpadTier } from '../ipadShowSchema';
import type { IpadExportTier } from './types';

export function tierOf(target: IpadExportTier): IpadTier {
  return target === 'high' ? 'high' : 'balanced';
}

export interface PeakLoad {
  pictures: { count: number; time: number };
  videos: { count: number; time: number };
}

const isPicture = (m: IpadMedia | undefined) => !!m && (m.kind === 'video' || m.kind === 'shader' || m.kind === 'voice');

interface Span { start: number; end: number; count: number; dark: string[] }

/** Spans where a program plays more than `max` pictures (or videos), and the peak. */
function overSpans(program: IpadProgram, media: ReadonlyMap<string, IpadMedia>, names: ReadonlyMap<string, string>, max: number, counts: (m: IpadMedia) => boolean): { spans: Span[]; peak: { count: number; time: number } } {
  const cuts = new Set<number>();
  for (const tr of program.tracks) for (const g of tr.segments) { cuts.add(g.start); cuts.add(g.end); }
  const times = [...cuts].sort((a, b) => a - b);
  const spans: Span[] = [];
  const peak = { count: 0, time: 0 };
  for (let i = 0; i + 1 < times.length; i++) {
    const a = times[i], b = times[i + 1];
    if (b - a < 1e-6) continue;
    const t = (a + b) / 2;
    // Media in first-start order: the ones started last are the ones the iPad leaves dark.
    const active: Array<{ media: string; start: number; surface: string }> = [];
    for (const tr of program.tracks) for (const g of tr.segments) {
      if (g.start > t || g.end <= t || !g.state.content || !('media' in g.state.content)) continue;
      const m = media.get(g.state.content.media);
      if (m && counts(m)) active.push({ media: m.id, start: g.start, surface: tr.surface });
    }
    active.sort((x, y) => x.start - y.start || (x.surface < y.surface ? -1 : 1));
    const order: string[] = [];
    for (const x of active) if (!order.includes(x.media)) order.push(x.media);
    if (order.length > peak.count) { peak.count = order.length; peak.time = a; }
    if (order.length <= max) continue;
    const late = new Set(order.slice(max));
    const dark = [...new Set(active.filter((x) => late.has(x.media)).map((x) => names.get(x.surface) ?? x.surface))];
    const last = spans[spans.length - 1];
    if (last && Math.abs(last.end - a) < 1e-6) { last.end = b; last.count = Math.max(last.count, order.length); for (const d of dark) if (!last.dark.includes(d)) last.dark.push(d); }
    else spans.push({ start: a, end: b, count: order.length, dark });
  }
  return { spans, peak };
}

/** "Booth", "Booth and Floor", "Booth, Floor and 3 more". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export function peakLoad(programs: readonly IpadProgram[], presets: readonly IpadPreset[], media: readonly IpadMedia[], surfaceNames: ReadonlyMap<string, string>, surfaceCount: number, target: IpadExportTier, report: (item: IpadReportItem) => void): PeakLoad {
  const limits = IPAD_TIER_LIMITS[tierOf(target)];
  const byId = new Map(media.map((m) => [m.id, m]));
  const result: PeakLoad = { pictures: { count: 0, time: 0 }, videos: { count: 0, time: 0 } };
  for (const program of programs) {
    const pics = overSpans(program, byId, surfaceNames, limits.pictures, isPicture);
    const vids = overSpans(program, byId, surfaceNames, limits.videos, (m) => m.kind === 'video');
    if (pics.peak.count > result.pictures.count) result.pictures = pics.peak;
    if (vids.peak.count > result.videos.count) result.videos = vids.peak;
    for (const s of pics.spans) report({ code: 'limit.pictures-at-once', category: 'limit', subject: nameList(s.dark), where: { time: [s.start, s.end] }, values: { count: s.count, max: limits.pictures }, ...(target === 'all' ? { fix: 'target-high' } : {}) });
    for (const s of vids.spans) report({ code: 'limit.videos-at-once', category: 'limit', subject: nameList(s.dark), where: { time: [s.start, s.end] }, values: { count: s.count, max: limits.videos }, ...(target === 'all' ? { fix: 'target-high' } : {}) });
  }
  for (const p of presets) {
    const ids = [...new Set(p.states.filter((s) => s.visible && s.content && 'media' in s.content && isPicture(byId.get(s.content.media))).map((s) => (s.content as { media: string }).media))];
    if (ids.length > limits.pictures) {
      const late = new Set(ids.slice(limits.pictures));
      const dark = p.states.filter((s) => s.content && 'media' in s.content && late.has(s.content.media)).map((s) => surfaceNames.get(s.surface) ?? s.surface);
      report({ code: 'limit.pictures-at-once', category: 'limit', subject: nameList([...new Set(dark)]), where: { preset: p.name }, values: { count: ids.length, max: limits.pictures, time: p.name }, ...(target === 'all' ? { fix: 'target-high' } : {}) });
    }
  }
  if (surfaceCount > limits.surfaces) report({ code: 'limit.surfaces', category: 'limit', subject: 'Surfaces', values: { count: surfaceCount, max: limits.surfaces }, ...(target === 'all' ? { fix: 'target-high' } : {}) });
  return result;
}
