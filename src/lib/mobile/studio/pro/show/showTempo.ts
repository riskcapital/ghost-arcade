/**
 * Bars, beats and sections of an imported show's program, as the desktop counts them
 * (src/lib/show/tempoMap.ts and src/lib/timeline/sections/sectionModel.ts there): BPM counts
 * quarter notes, a map is an offset (show time of bar 1 beat 1) and tempo segments starting on bars.
 */
import type { IpadSection, IpadTempo } from '../../../../ipadShow/ipadShowSchema';

export type ShowTempoMap = IpadTempo;
export type TimelineSection = IpadSection;

type Resolved = { bar: number; startQuarter: number; startSeconds: number; quartersPerBar: number; secondsPerQuarter: number };

function resolve(map: ShowTempoMap): Resolved[] {
  const out: Resolved[] = [];
  map.segments.forEach((seg, i) => {
    const quartersPerBar = seg.beatsPerBar * (4 / seg.beatUnit);
    const secondsPerQuarter = 60 / seg.bpm;
    let startQuarter = 0, startSeconds = map.offset;
    if (i > 0) {
      const prev = out[i - 1];
      const bars = seg.bar - prev.bar;
      startQuarter = prev.startQuarter + bars * prev.quartersPerBar;
      startSeconds = prev.startSeconds + bars * prev.quartersPerBar * prev.secondsPerQuarter;
    }
    out.push({ bar: seg.bar, startQuarter, startSeconds, quartersPerBar, secondsPerQuarter });
  });
  return out;
}

/** Quarter notes since bar 1 beat 1 at show time `t`. */
export function beatAtSeconds(map: ShowTempoMap, t: number): number {
  const segs = resolve(map);
  let s = segs[0];
  for (const x of segs) if (x.startSeconds <= t + 1e-9) s = x;
  return s.startQuarter + (t - s.startSeconds) / s.secondsPerQuarter;
}

export function secondsAtBeat(map: ShowTempoMap, quarters: number): number {
  const segs = resolve(map);
  let s = segs[0];
  for (const x of segs) if (x.startQuarter <= quarters + 1e-9) s = x;
  return s.startSeconds + (quarters - s.startQuarter) * s.secondsPerQuarter;
}

/** "bar.beat.sixteenth" at `t`, 1-based, as the desktop's transport shows it. */
export function barBeatLabel(map: ShowTempoMap | null, t: number): string {
  if (!map) return '';
  const segs = resolve(map);
  const q = beatAtSeconds(map, t);
  let s = segs[0];
  for (const x of segs) if (x.startQuarter <= q + 1e-9) s = x;
  const inSeg = q - s.startQuarter;
  const bar = s.bar + Math.floor(inSeg / s.quartersPerBar + 1e-9);
  const inBar = inSeg - (bar - s.bar) * s.quartersPerBar;
  const beatLen = s.quartersPerBar / (map.segments.find((x) => x.bar === s.bar)?.beatsPerBar ?? 4);
  const beat = Math.floor(inBar / beatLen + 1e-9) + 1;
  const six = Math.floor(((inBar % beatLen) / beatLen) * 4 + 1e-9) + 1;
  return `${bar}.${beat}.${six}`;
}

export function bpmAt(map: ShowTempoMap | null, t: number): number {
  if (!map) return 0;
  const segs = resolve(map);
  let i = 0;
  segs.forEach((x, n) => { if (x.startSeconds <= t + 1e-9) i = n; });
  return map.segments[i].bpm;
}

// The desktop's sectionModel functions the section player uses.
export function sectionAt(sections: readonly TimelineSection[], t: number): TimelineSection | null {
  for (const s of sections) if (t >= s.start - 1e-9 && t < s.end - 1e-9) return s;
  return null;
}

export function nextBarAfter(tempo: ShowTempoMap | null, t: number): number {
  if (!tempo) return t + 2;
  const seg = tempo.segments[0];
  const perBar = (seg?.beatsPerBar ?? 4) * (4 / (seg?.beatUnit ?? 4));
  const q = beatAtSeconds(tempo, t);
  const next = (Math.floor(q / perBar + 1e-6) + 1) * perBar;
  return secondsAtBeat(tempo, next);
}
