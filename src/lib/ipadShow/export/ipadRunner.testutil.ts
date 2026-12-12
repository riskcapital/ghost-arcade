/**
 * The iPad's program evaluation (spec 4.3), as Ghost Arcade Pro for iPad runs it
 * (`mobile/studio/pro/show/showRunner.ts` on the iPad branch): per surface the newest segment that
 * shows wins, the one it fades in over is drawn beneath it, envelopes scale the newest. Tests use
 * it to read a baked program the way the iPad will.
 */
import type { IpadEnvelope, IpadProgram, IpadSegment, IpadSurfaceState } from '../ipadShowSchema';

export type SurfaceNow = { state: IpadSurfaceState; opacity: number; mediaTime: number | null; from?: { state: IpadSurfaceState; opacity: number; mediaTime: number | null } };

export function envelopeAt(points: readonly [number, number][], t: number): number {
  if (!points.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, v1] = points[i];
    if (t < t1) {
      const [t0, v0] = points[i - 1];
      return t1 - t0 < 1e-9 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return points[points.length - 1][1];
}

export function segmentWeight(g: IpadSegment, t: number): number {
  if (t < g.start || t >= g.end) return 0;
  const inW = g.fadeIn > 0 ? Math.min(1, (t - g.start) / g.fadeIn) : 1;
  const outW = g.fadeOut > 0 ? Math.min(1, (g.end - t) / g.fadeOut) : 1;
  return Math.max(0, Math.min(inW, outW));
}

export function mediaTimeAt(g: IpadSegment, t: number, duration: number | null, freeRun = 0): number | null {
  const raw = g.mediaIn + (t - g.start + freeRun) * g.rate;
  if (!duration || duration <= 0) return raw;
  if (g.endBehaviour === 'hold') return Math.min(raw, duration);
  if (g.endBehaviour === 'stop') return raw > duration ? null : raw;
  const from = Math.min(g.loopStart ?? 0, duration - 1e-3);
  return raw < duration ? raw : from + ((raw - from) % Math.max(1e-3, duration - from));
}

export function evaluateProgram(program: IpadProgram, t: number, opts: { duration?: (media: string) => number | null } = {}): Map<string, SurfaceNow> {
  const out = new Map<string, SurfaceNow>();
  for (const track of program.tracks) {
    let best: IpadSegment | null = null, weight = 0;
    let prev: IpadSegment | null = null, prevWeight = 0;
    for (const g of track.segments) {
      if (g.start > t) break;
      const w = segmentWeight(g, t);
      if (w > 0 && (!best || g.start >= best.start)) { if (best) { prev = best; prevWeight = weight; } best = g; weight = w; }
      else if (w > 0 && (!prev || g.start >= prev.start)) { prev = g; prevWeight = w; }
    }
    if (!best) continue;
    const timeOf = (g: IpadSegment) => {
      const media = g.state.content && 'media' in g.state.content ? g.state.content.media : null;
      return media ? mediaTimeAt(g, t, opts.duration?.(media) ?? null) : null;
    };
    const now: SurfaceNow = { state: best.state, opacity: best.state.opacity * weight, mediaTime: timeOf(best) };
    if (prev && weight < 1 && prev.state.content) now.from = { state: prev.state, opacity: prev.state.opacity * prevWeight, mediaTime: timeOf(prev) };
    out.set(track.surface, now);
  }
  applyEnvelopes(out, program.envelopes, t);
  return out;
}

export function applyEnvelopes(frame: Map<string, SurfaceNow>, envelopes: readonly IpadEnvelope[], t: number): void {
  for (const e of envelopes) {
    const m = /^surface\/(.+)\/(opacity|param\/(.+))$/.exec(e.target);
    if (!m) continue;
    const now = frame.get(m[1]);
    if (!now) continue;
    const v = envelopeAt(e.points, t);
    if (m[2] === 'opacity') now.opacity = Math.max(0, Math.min(1, now.opacity * v));
    else if (now.state.content && 'media' in now.state.content) now.state = { ...now.state, content: { ...now.state.content, params: { ...(now.state.content.params ?? {}), [m[3]]: v } } };
  }
}
