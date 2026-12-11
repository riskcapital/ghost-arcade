/**
 * Runs an imported desktop show (spec 4.3): the program's clock, its sections and GO (the desktop's
 * section player), the cue list, manual preset recall, end action and blackout. Pure apart from the
 * clock, which is passed in, so a test plays a whole show with a fake one.
 *
 * Each frame the runner says, per surface, what it shows (`frame`), and `applyFrame` turns that
 * into the set's surfaces for the engine. Overlapping segments on one surface cross over by their
 * fades: the newer segment takes over (one picture per surface; a real two-picture crossfade is a
 * renderer change still to come).
 */
import type { IpadCue, IpadEnvelope, IpadProgram, IpadSegment, IpadShow, IpadSurfaceState } from '../../../../ipadShow/ipadShowSchema';
import type { BlendMode } from '../../blendModes';
import type { Surface } from '../../model';
import { createSectionPlayerState, freeRunOffset, goSections, nextStop, resetSections, stepSections, type SectionPlayerState } from './sectionPlayer';
import { bpmAt, sectionAt } from './showTempo';
import { segmentUseKeys, useKey } from './showUses';

/** What one surface shows now. */
/** `from`: the segment an overlap is crossfading away from, drawn under this one at full strength. */
/** `deck`: a Live section has handed this surface to the operator (it shows Play's deck). */
/** `use`: which instance of the picture plays (showUses.ts): every use has its own clip. */
export type SurfaceNow = { state: IpadSurfaceState; opacity: number; mediaTime: number | null; use?: string | null; deck?: true; from?: { state: IpadSurfaceState; opacity: number; mediaTime: number | null; use?: string | null } };
export type ShowFrame = Map<string, SurfaceNow>;

/** Value of an envelope at `t`: linear between points, a step where two share a time, held past the ends. */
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

/** How much of a segment shows at `t` from its own fades (0..1). */
export function segmentWeight(g: IpadSegment, t: number): number {
  if (t < g.start || t >= g.end) return 0;
  const inW = g.fadeIn > 0 ? Math.min(1, (t - g.start) / g.fadeIn) : 1;
  const outW = g.fadeOut > 0 ? Math.min(1, (g.end - t) / g.fadeOut) : 1;
  return Math.max(0, Math.min(inW, outW));
}

/** Media seconds at show time `t` for a segment (null after a stopped clip's end). */
export function mediaTimeAt(g: IpadSegment, t: number, duration: number | null, freeRun = 0): number | null {
  const raw = g.mediaIn + (t - g.start + freeRun) * g.rate;
  if (!duration || duration <= 0) return raw;
  if (g.endBehaviour === 'hold') return Math.min(raw, duration);
  if (g.endBehaviour === 'stop') return raw > duration ? null : raw;
  const from = Math.min(g.loopStart ?? 0, duration - 1e-3);
  return raw < duration ? raw : from + ((raw - from) % Math.max(1e-3, duration - from));
}

/** Per surface at `t`: the segment that shows (the newest one fading in wins an overlap). */
export function evaluateProgram(program: IpadProgram, t: number, opts: { freeRun?: (start: number, end: number) => number; duration?: (media: string) => number | null } = {}): ShowFrame {
  const out: ShowFrame = new Map();
  for (const track of program.tracks) {
    let best: IpadSegment | null = null, weight = 0, bestI = -1;
    let prev: IpadSegment | null = null, prevWeight = 0, prevI = -1;
    for (let i = 0; i < track.segments.length; i++) {
      const g = track.segments[i];
      if (g.start > t) break;
      const w = segmentWeight(g, t);
      if (w > 0 && (!best || g.start >= best.start)) { if (best) { prev = best; prevWeight = weight; prevI = bestI; } best = g; weight = w; bestI = i; }
      else if (w > 0 && (!prev || g.start >= prev.start)) { prev = g; prevWeight = w; prevI = i; }
    }
    if (!best) continue;
    const keys = segmentUseKeys(track);
    const timeOf = (g: IpadSegment) => {
      const media = g.state.content && 'media' in g.state.content ? g.state.content.media : null;
      const free = g.holdStops ? 0 : opts.freeRun?.(g.start, g.end) ?? 0;
      return media ? mediaTimeAt(g, t, opts.duration?.(media) ?? null, free) : null;
    };
    // Fading out with nothing after it: the fade is the segment's own weight. An overlap crossfades:
    // the older segment is drawn at its own strength and the newer one over it at its fade.
    const now: SurfaceNow = { state: best.state, opacity: best.state.opacity * weight, mediaTime: timeOf(best), use: keys[bestI] };
    if (prev && weight < 1 && prev.state.content) now.from = { state: prev.state, opacity: prev.state.opacity * prevWeight, mediaTime: timeOf(prev), use: keys[prevI] };
    out.set(track.surface, now);
  }
  applyEnvelopes(out, program.envelopes, t);
  return out;
}

/**
 * Segments that start after `t` and within `horizon` seconds, soonest first: what the iPad loads
 * ahead (preload), so a cut lands on a picture that is already decoded.
 */
export function upcomingSegments(program: IpadProgram, t: number, horizon = 3): (IpadSegment & { use: string | null })[] {
  const out: (IpadSegment & { use: string | null })[] = [];
  for (const track of program.tracks) {
    const keys = segmentUseKeys(track);
    track.segments.forEach((g, i) => { if (g.start > t && g.start <= t + horizon && g.state.visible && g.state.content) out.push({ ...g, use: keys[i] }); });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** surface/<id>/opacity scales; surface/<id>/param/<name> sets a shader input (kept on the state). */
export function applyEnvelopes(frame: ShowFrame, envelopes: readonly IpadEnvelope[], t: number) {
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

/** The set's clip for a surface state: its own instance (`use`) when it has one, else the picture's. */
export function stateClip(clipOf: Record<string, string>, state: IpadSurfaceState | undefined, use?: string | null): string | undefined {
  const c = state?.content;
  if (!state || !c || !('media' in c)) return undefined;
  return (use ? clipOf[use] : undefined) ?? clipOf[useKey(state) ?? ''] ?? clipOf[c.media];
}

/** A preset as a frame: every surface it lists, at its own opacity. */
export function presetFrame(show: IpadShow, presetId: string): ShowFrame {
  const out: ShowFrame = new Map();
  for (const st of show.presets.find((p) => p.id === presetId)?.states ?? []) out.set(st.surface, { state: st, opacity: st.opacity, mediaTime: null, use: useKey(st) });
  return out;
}

/**
 * The set's surfaces showing a frame. Surfaces the frame does not name go dark; `clipOf` maps
 * package media to the set's clips (media with no clip here leaves its surface dark).
 */
export function applyFrame(surfaces: readonly Surface[], frame: ShowFrame, surfaceAt: Record<string, number>, clipOf: Record<string, string>, extraOpacity: Record<string, number> = {}): Surface[] {
  const next = surfaces.map((s) => ({ ...s }));
  const lit = new Set<number>();
  for (const [id, now] of frame) {
    const i = surfaceAt[id];
    if (i === undefined || !next[i]) continue;
    const clipId = stateClip(clipOf, now.state, now.use);
    const opacity = Math.max(0, Math.min(1, now.opacity * (extraOpacity[id] ?? 1)));
    if (now.deck) {
      // Handed to the operator: the surface shows the deck mix (Play), at full strength.
      lit.add(i);
      const { fadeFrom: _f, clipId: _c, ...rest } = next[i];
      next[i] = { ...rest, enabled: true, source: 'mix', opacity: 1, blend: 'normal' };
      continue;
    }
    const fromClip = now.from && now.from.state.visible ? stateClip(clipOf, now.from.state, now.from.use) : undefined;
    const fromOpacity = Math.max(0, Math.min(1, (now.from?.opacity ?? 0) * (extraOpacity[id] ?? 1)));
    const fading = fromClip && fromClip !== clipId && fromOpacity > 0.001 ? { clipId: fromClip, opacity: fromOpacity } : undefined;
    if (!now.state.visible || !clipId || (opacity <= 0.001 && !fading)) continue;
    lit.add(i);
    const { fadeFrom: _old, ...rest } = next[i];
    next[i] = { ...rest, enabled: true, clipId, opacity, blend: now.state.blend as BlendMode, fit: now.state.fit, ...(fading ? { fadeFrom: fading } : {}) };
  }
  next.forEach((s, i) => { if (!lit.has(i)) { const { fadeFrom: _old, ...rest } = s; next[i] = { ...rest, enabled: false }; } });
  return next;
}

/** Same pictures, same opacities to 1%: nothing to hand the engine. */
export const sameSurfaces = (a: readonly Surface[], b: readonly Surface[]) =>
  a.length === b.length && a.every((s, i) => s.enabled === b[i].enabled && s.clipId === b[i].clipId && s.source === b[i].source && s.blend === b[i].blend && s.fit === b[i].fit && Math.abs((s.opacity ?? 1) - (b[i].opacity ?? 1)) < 0.01
    && s.fadeFrom?.clipId === b[i].fadeFrom?.clipId && Math.abs((s.fadeFrom?.opacity ?? 0) - (b[i].fadeFrom?.opacity ?? 0)) < 0.01);

export type RunnerEvent =
  | { type: 'cue'; cue: IpadCue }
  | { type: 'section'; kind: 'hold' | 'resume' | 'loop' | 'jump' | 'leave' | 'liveStart' | 'liveEnd'; name: string }
  | { type: 'end'; action: IpadProgram['endAction'] }
  | { type: 'blackout'; on: boolean };

/**
 * The soundtrack at program time `t`: each audio file's own time, or null where it is silent (before
 * its start, or after its end once its length is known). Gain above 1 plays at full volume.
 */
export function soundtrackAt(program: IpadProgram | null, t: number, lengths: readonly (number | null)[] = []): { index: number; time: number | null; volume: number }[] {
  return (program?.audio ?? []).map((a, index) => {
    const local = t - a.start;
    const length = lengths[index] ?? null;
    return { index, time: local >= 0 && (length === null || local < length) ? local : null, volume: Math.max(0, Math.min(1, a.gain)) };
  });
}

/** One running show. `now` is clock seconds (performance.now() / 1000 in the app). */
export class ShowRunner {
  readonly program: IpadProgram | null;
  t = 0;
  playing = false;
  /** A preset recalled by hand or by a cue: it shows until the program crosses into another preset. */
  override: string | null = null;
  /** Index of the cue that last ran (−1: none yet). */
  cue = -1;
  blackout = false;
  /** surface id → fade toward a value (a cue's surfaceOpacity). */
  private fades: Record<string, { from: number; to: number; start: number; fade: number }> = {};
  private sections: SectionPlayerState = createSectionPlayerState();
  private last: number | null = null;
  private presetAtOverride: string | null = null;
  /** A cue with an auto follow: its target fires by itself at `at` (clock seconds). */
  private pendingFollow: { at: number; target: number } | null = null;

  constructor(readonly show: IpadShow, programIndex = 0) {
    this.program = show.programs[programIndex] ?? null;
  }

  get cues(): IpadCue[] { return this.show.cues ?? []; }
  /** True while an auto follow is waiting to fire (the app keeps ticking). */
  get following() { return !!this.pendingFollow; }
  /**
   * The cue standing by: what the last cue's follow points at (the desktop's cue list: 'next' the cue
   * below, 'jump' a named cue, 'loop' the first cue, 'end' none). Before any cue, the first.
   */
  standby(): number {
    const cues = this.cues;
    if (this.cue < 0) return cues.length ? 0 : -1;
    const f = cues[this.cue]?.follow;
    if (!f || f.target === 'next') return this.cue + 1 < cues.length ? this.cue + 1 : -1;
    if (f.target === 'end') return -1;
    if (f.target === 'loop') return cues.length ? 0 : -1;
    return cues.findIndex((c) => c.id === f.jumpTo);
  }
  get duration() { return this.program?.duration ?? 0; }
  /** The preset the program is in at `t` (for "now / next"). */
  presetAt(t = this.t): string | null { return this.program?.presetsAt.find((p) => t >= p.start && t < p.end)?.preset ?? null; }
  nextPreset(t = this.t): { preset: string; at: number } | null {
    const p = this.program?.presetsAt.find((x) => x.start > t + 1e-6);
    return p ? { preset: p.preset, at: p.start } : null;
  }
  section(t = this.t) { return this.program ? sectionAt(this.program.sections, t) : null; }
  get holding() { return !!this.sections.hold; }
  /** The Live section the playhead is in, while it has the pieces. */
  liveSection() { return this.sections.live ? this.program?.sections.find((s) => s.id === this.sections.live) ?? null : null; }
  /** The next section end that waits for GO. */
  nextStop(t = this.t) { return this.program ? nextStop(this.program.sections, t) : null; }
  /** What GO does next, in words. */
  goLabel(): string {
    if (this.sections.hold) {
      const held = this.program?.sections.find((x) => x.id === this.sections.hold!.sectionId);
      return held?.action === 'live' ? `Leave ${held.name}` : 'Resume';
    }
    if (!this.playing && this.program) return 'Play';
    const s = this.section();
    if (s && (s.action === 'vamp' || s.action === 'hold' || s.action === 'live')) return `Leave ${s.name}`;
    const i = this.standby();
    const next = this.cues[i];
    return next ? `Cue ${next.number || i + 1} ${next.name}` : 'GO';
  }

  /** Start the program; cues on a marker at the start time fire. */
  play(now: number): RunnerEvent[] {
    if (!this.program || this.playing) return [];
    if (this.t >= this.duration && this.duration > 0) this.seek(0);
    this.playing = true;
    this.last = now;
    const events: RunnerEvent[] = [];
    for (const m of this.program.markers) {
      const i = this.cues.findIndex((c) => c.id === m.cue);
      if (Math.abs(m.time - this.t) < 1e-6 && i > this.cue) events.push(...this.fireCue(i, now));
    }
    return events;
  }
  pause() { this.playing = false; this.last = null; }
  stop() { this.pause(); this.seek(0); this.cue = -1; this.override = null; this.fades = {}; this.pendingFollow = null; }
  seek(t: number) {
    this.t = Math.max(0, Math.min(this.duration || 0, t));
    if (this.program) resetSections(this.sections, this.program.sections);
    this.override = null;
    this.cue = this.lastCueBefore(this.t);
    this.pendingFollow = null;
  }

  /**
   * The soundtrack is the clock (I7): ease the show clock toward the audio's position, at most 2 ms a
   * frame, so pictures never jump. Sections and cues are not reset (it is not a seek).
   */
  followClock(audioTime: number) {
    if (!this.playing || this.holding) return;
    const d = audioTime - this.t;
    if (Math.abs(d) > 0.5) return; // a jump is the audio catching up, not the clock
    this.t = Math.max(0, Math.min(this.duration || 0, this.t + Math.max(-0.002, Math.min(0.002, d * 0.1))));
  }

  /** GO: sections first (resume a hold, leave a vamp), then the next cue, then play. */
  go(now: number): RunnerEvent[] {
    const events: RunnerEvent[] = [];
    // Stopped, a show with a program starts it (as the desktop's GO does).
    if (this.program && !this.playing && !this.sections.hold) return this.play(now);
    if (this.program) {
      const r = goSections(this.sections, this.program.sections, this.program.tempo, this.t, this.playing, now);
      if (r.kind === 'resume') { events.push({ type: 'section', kind: 'resume', name: r.section.name }); this.playing = true; this.last = now; return events; }
      if (r.kind === 'armed' || r.kind === 'vampExit') return events;
    }
    const i = this.standby();
    return i >= 0 ? [...events, ...this.fireCue(i, now)] : events;
  }
  /** Back: the cue before the one that ran. */
  back(now: number): RunnerEvent[] { return this.cue > 0 ? this.fireCue(this.cue - 1, now) : []; }

  fireCue(index: number, now: number): RunnerEvent[] {
    const cue = this.cues[index];
    if (!cue) return [];
    this.cue = index;
    this.pendingFollow = null;
    const events: RunnerEvent[] = [{ type: 'cue', cue }];
    for (const a of cue.actions) {
      if (a.kind === 'preset') this.recall(a.preset);
      else if (a.kind === 'blackout') { this.blackout = a.on; events.push({ type: 'blackout', on: a.on }); }
      else if (a.kind === 'timeline') {
        if (a.op === 'play') { this.playing = true; this.last = now; }
        else if (a.op === 'pause') this.pause();
        else if (a.op === 'stop') { this.pause(); this.t = 0; }
        else { const keep = this.cue; this.seek(a.seconds); this.cue = keep; }
      } else if (a.kind === 'surfaceOpacity') {
        const from = this.fades[a.surface] ? this.fadeValue(a.surface, now) : 1;
        this.fades[a.surface] = { from, to: a.value, start: now, fade: a.fade };
      }
    }
    // An auto follow fires its target after the wait; beats count at the tempo when the cue fires.
    // A zero wait still waits for the next tick, so a loop of zero-wait cues cannot recurse.
    if (cue.follow.mode === 'auto' && this.cue === index) {
      const target = this.standby();
      if (target >= 0) {
        const bpm = bpmAt(this.program?.tempo ?? null, this.t) || 120;
        const wait = cue.follow.unit === 'beats' ? (cue.follow.wait * 60) / bpm : cue.follow.wait;
        this.pendingFollow = { at: now + Math.max(0.01, wait), target };
      }
    }
    return events;
  }
  /**
   * Show a preset until the program moves into another one. The preset the program is already in
   * (a cue on its marker, or a tap on it) leaves the timeline's own segments playing.
   */
  recall(preset: string) {
    if (this.program?.tracks.length && preset === this.presetAt()) { this.override = null; return; }
    this.override = preset;
    this.presetAtOverride = this.presetAt();
  }

  private fadeValue(surface: string, now: number) {
    const f = this.fades[surface];
    if (!f) return 1;
    const k = f.fade > 0 ? Math.min(1, (now - f.start) / f.fade) : 1;
    return f.from + (f.to - f.from) * k;
  }
  private lastCueBefore(t: number) {
    if (!this.program) return this.cue;
    let index = -1;
    for (const m of this.program.markers) if (m.time <= t + 1e-6) index = Math.max(index, this.cues.findIndex((c) => c.id === m.cue));
    return index;
  }

  /** Advance the clock to `now`; markers crossed fire their cues. */
  tick(now: number): RunnerEvent[] {
    const events: RunnerEvent[] = [];
    // Follows run on the clock whether or not the timeline plays (a cue list can run on its own).
    const f = this.pendingFollow;
    if (f && now >= f.at) events.push(...this.fireCue(f.target, now));
    if (!this.playing || !this.program || this.last === null) { this.last = this.playing ? now : null; return events; }
    const dt = Math.max(0, Math.min(1, now - this.last));
    this.last = now;
    const prev = this.t;
    const step = stepSections(this.sections, this.program.sections, this.program.tempo, prev, prev + dt, now);
    for (const e of step.events) events.push({ type: 'section', kind: e.type, name: 'section' in e ? e.section.name : e.to.name });
    let next = step.time;
    // Markers between prev and where the playhead played up to fire their cues.
    const playedTo = step.kind === 'wrap' ? step.cut : next;
    for (const m of this.program.markers) {
      if (m.time > prev + 1e-9 && m.time <= playedTo + 1e-9) {
        const i = this.cues.findIndex((c) => c.id === m.cue);
        if (i >= 0) events.push(...this.fireCue(i, now));
      }
    }
    if (this.duration > 0 && next >= this.duration) {
      if (this.program.loop) { next = next % this.duration; resetSections(this.sections, this.program.sections); }
      else {
        next = this.program.endAction === 'rewind' ? 0 : this.duration;
        this.playing = false;
        if (this.program.endAction === 'blackout') this.blackout = true;
        events.push({ type: 'end', action: this.program.endAction });
      }
    }
    this.t = next;
    // A recalled preset gives way when the program moves into another preset.
    if (this.override && this.presetAt() !== this.presetAtOverride) this.override = null;
    return events;
  }

  /** What every surface shows now. */
  frame(now: number, duration?: (media: string) => number | null): ShowFrame {
    let frame: ShowFrame;
    if (this.override) frame = presetFrame(this.show, this.override);
    else if (this.program && this.program.tracks.length) frame = evaluateProgram(this.program, this.t, { freeRun: (s, e) => freeRunOffset(this.sections, s, e, now), duration });
    else frame = presetFrame(this.show, this.show.presets[0]?.id ?? '');
    for (const id of Object.keys(this.fades)) { const f = frame.get(id); if (f) f.opacity *= this.fadeValue(id, now); }
    // A Live section hands its pieces (every surface, or the ones it names) to the deck until GO.
    const live = this.liveSection();
    if (live) {
      const pieces = live.livePieces && live.livePieces !== 'all' ? live.livePieces : this.show.surfaces.map((s) => s.id);
      for (const surface of pieces) frame.set(surface, { state: { surface, visible: true, z: 0, content: null, opacity: 1, blend: 'normal', fit: 'fill' }, opacity: 1, mediaTime: null, deck: true });
    }
    return frame;
  }
}
