/**
 * The Timeline's Automation group: one lane each for Show presets,
 * Keyframes, Sequencer and Lyrics, folded into one header by default.
 *
 * The lanes read the data the existing editors keep (the Show document, the
 * Keyframes tray, the Sequencer tray, the text blocks of lyric rows); nothing
 * here owns data or changes a project. A lane click opens its editor. Pure:
 * the component passes the store values in.
 */

export type AutomationLane = 'show' | 'keyframes' | 'sequencer' | 'lyrics';

export const AUTOMATION_LANES: readonly { id: AutomationLane; label: string }[] = [
  { id: 'show', label: 'Show' },
  { id: 'keyframes', label: 'Keyframes' },
  { id: 'sequencer', label: 'Sequencer' },
  { id: 'lyrics', label: 'Lyrics' },
];

export const AUTOMATION_LANE_HEIGHT = 28;

/** Saved on this computer: '1' when the group is open. Folded by default. */
export const AUTOMATION_OPEN_KEY = 'ga.timeline.automationOpen';
export function parseAutomationOpen(raw: string | null): boolean {
  return raw === '1';
}

/** The group's height in the lanes: header, and the four lanes when open. */
export function automationSectionHeight(open: boolean, headerH: number): number {
  return headerH + (open ? AUTOMATION_LANES.length * AUTOMATION_LANE_HEIGHT : 0);
}

export interface Span { id: string; start: number; duration: number; label: string }

/** Show presets: the Show document's preset blocks. */
export function showPresetSpans(
  clips: readonly { id: string; startTime: number; duration: number; compositionId?: string; label?: string }[],
  names: Readonly<Record<string, string>>,
): Span[] {
  return clips.map((c) => ({
    id: c.id,
    start: c.startTime,
    duration: c.duration,
    label: (c.compositionId && names[c.compositionId]) || c.label || 'Preset',
  }));
}

/** Keyframes: every key time across the Keyframes tray's layers, once each. */
export function keyframeTimes(
  timelines: Readonly<Record<string, { tracks: readonly { keyframes: readonly { time: number }[]; boolKeyframes?: readonly { time: number }[] }[] }>>,
): { times: number[]; tracks: number; layers: number } {
  const seen = new Set<number>();
  let tracks = 0;
  let layers = 0;
  for (const tl of Object.values(timelines)) {
    let used = false;
    for (const t of tl.tracks) {
      const keys = [...t.keyframes, ...(t.boolKeyframes ?? [])];
      if (!keys.length) continue;
      tracks++;
      used = true;
      for (const k of keys) seen.add(Math.round(k.time * 1000) / 1000);
    }
    if (used) layers++;
  }
  return { times: [...seen].sort((a, b) => a - b), tracks, layers };
}

/** Sequencer: the pattern's length and how many steps and layers it uses. */
export function sequencerSummary(pattern: { stepCount: number; steps: readonly { activeLayers: Readonly<Record<string, unknown>> }[] }): { steps: number; used: number; layers: number } {
  const layers = new Set<string>();
  let used = 0;
  for (const step of pattern.steps.slice(0, pattern.stepCount)) {
    const on = Object.entries(step.activeLayers).filter(([, v]) => !!v).map(([id]) => id);
    if (on.length) used++;
    for (const id of on) layers.add(id);
  }
  return { steps: pattern.stepCount, used, layers: layers.size };
}

/** Lyrics: the text blocks on the Timeline's rows, in time order. */
export function lyricSpans(
  tracks: readonly { clips: readonly { id: string; startTime: number; duration: number; media: { kind: string; text?: string; name?: string } }[] }[],
): Span[] {
  const out: Span[] = [];
  for (const t of tracks) {
    for (const c of t.clips) {
      if (c.media.kind !== 'text') continue;
      out.push({ id: c.id, start: c.startTime, duration: c.duration, label: c.media.text || c.media.name || '' });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The folded header's one-line summary. */
export function automationSummary(n: { show: number; keys: number; seqUsed: number; lyrics: number }): string {
  const parts: string[] = [];
  if (n.show) parts.push(`${n.show} show preset${n.show === 1 ? '' : 's'}`);
  if (n.keys) parts.push(`${n.keys} key${n.keys === 1 ? '' : 's'}`);
  if (n.seqUsed) parts.push(`${n.seqUsed} sequencer step${n.seqUsed === 1 ? '' : 's'}`);
  if (n.lyrics) parts.push(`${n.lyrics} lyric line${n.lyrics === 1 ? '' : 's'}`);
  return parts.join(', ');
}
