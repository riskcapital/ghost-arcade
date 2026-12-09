/**
 * Auto show's LEDs and Lines layers: what they do section by section.
 *
 * LEDs: a block per section on every LED row, in the show's colors.
 *   intro      a slow gradient, fading in
 *   verse      the strip follows the stage (the picture under it)
 *   build      a chase that doubles its speed every phrase, over a dim
 *              fallback color so the strip never goes dark
 *   drop       a beat pattern by style (strobe, sweep, bass hits…) in the
 *              loud colors over a dim fallback
 *   breakdown  a slow breath, half bright
 *   bridge …   soft orbiting lights over a dim fallback
 *   outro      the gradient again, fading out
 *
 * Lines layers: lines on their Light Up, border and bloom (layer keys
 * `lines:*`, keyframes/layerParamKeys.ts), held a section at a time:
 *   intro      lines light left to right, slowly
 *   verse …    a wave back and forth, faster with the energy
 *   build      left to right, twice as fast every phrase, bloom rising
 *   drop       every line lit, the border pattern on the beat, full bloom
 *   breakdown  a few lines at random, slow and dim
 *   outro      right to left, slowly
 * After the song each key goes back to the layer's own value.
 *
 * Pure and deterministic.
 */
import type { ShowTempoMap } from '../../types';
import type { ControlLine, LinePoint } from '../lines/lineModel';
import type { TimelineLedClip } from '../leds/ledClips';
import type { SectionKind } from '../sections/sectionModel';
import type { ScoreIds } from '../score/scoreDraft';
import { beatAtSeconds, secondsAtBeat } from '../../show/tempoMap';
import { lookPalette } from '../../looks/edgeLooks';
import { LINES_FIELDS, type LinesField } from '../../keyframes/layerParamKeys';
import type { AutoShowPalette, AutoShowTier } from './catalog';
import type { ShowStyle } from './songStyle';

export interface LightsSection {
  start: number;
  end: number;
  kind: SectionKind;
  tier: AutoShowTier;
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

function barsAfter(tempo: ShowTempoMap, t: number, bars: number): number {
  return secondsAtBeat(tempo, beatAtSeconds(tempo, t) + bars * 4);
}

function hex(c: readonly number[]): string {
  return `#${[0, 1, 2].map((i) => Math.round(Math.max(0, Math.min(1, c[i] ?? 0)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

function dim(c: readonly number[], k: number): number[] {
  return [0, 1, 2].map((i) => (c[i] ?? 0) * k);
}

/** The show's LED colors: calm and loud pairs, and their dim fallbacks. */
export function lightsColors(palette: Pick<AutoShowPalette, 'looks'>) {
  const calm = lookPalette(palette.looks.calm).colors;
  const loud = lookPalette(palette.looks.loud).colors;
  return {
    calm: [hex(calm[0]), hex(calm[1])] as const,
    loud: [hex(loud[0]), hex(loud[1])] as const,
    calmFallback: hex(dim(calm[2], 0.22)),
    loudFallback: hex(dim(loud[2], 0.3)),
  };
}

/** The drop's LED pattern for a style. */
const DROP_PATTERN: Record<ShowStyle, 'strobe' | 'bar-sweep' | 'bass-hits' | 'sine-wave'> = {
  chill: 'sine-wave', groove: 'bass-hits', driving: 'bar-sweep', hard: 'strobe', cinematic: 'sine-wave',
};

/** LED blocks section by section on each row in `rows`. */
export function draftLedLights(
  sections: readonly LightsSection[],
  rows: readonly string[],
  tempo: ShowTempoMap,
  style: ShowStyle,
  palette: Pick<AutoShowPalette, 'looks'>,
  ids: ScoreIds,
): TimelineLedClip[] {
  const col = lightsColors(palette);
  const bar = (t: number) => barsAfter(tempo, t, 1) - t;
  const out: TimelineLedClip[] = [];
  for (const rowId of rows) {
    const add = (start: number, end: number, fields: Partial<TimelineLedClip> & Pick<TimelineLedClip, 'kind'>) => {
      if (end - start < 0.05) return;
      out.push({
        id: ids.next('led'), rowId, startTime: round(start), duration: round(end - start), fadeIn: 0, fadeOut: 0,
        color: col.calm[0], color2: col.calm[1], brightness: 1, speed: 0, width: 0.15, amount: 1,
        ...fields,
      });
    };
    for (const s of sections) {
      const len = s.end - s.start;
      switch (s.kind) {
        case 'intro':
          add(s.start, s.end, { kind: 'gradient', speed: 0.05, brightness: 0.7, fadeIn: round(Math.min(bar(s.start), len / 2)), label: 'Intro glow' });
          break;
        case 'outro':
          add(s.start, s.end, { kind: 'gradient', speed: 0.05, brightness: 0.7, fadeOut: round(Math.min(2 * bar(s.start), len / 2)), label: 'Outro glow' });
          break;
        case 'verse':
          add(s.start, s.end, { kind: 'follow', label: 'Follow the stage' });
          break;
        case 'build': {
          // A pass a phrase, twice as fast each time (4 bars, 2 in a short build).
          const phrase = len >= 8 * bar(s.start) ? 4 : 2;
          let speed = 0.25;
          for (let t = s.start, i = 0; t < s.end - 1e-6 && i < 32; i++) {
            const next = Math.min(s.end, barsAfter(tempo, t, phrase));
            add(t, next, { kind: 'effect', pattern: 'chase', color: col.loud[0], color2: col.loud[1], fallback: col.loudFallback, speed: round(speed), label: 'Build chase' });
            speed = Math.min(4, speed * 2);
            t = next;
          }
          break;
        }
        case 'drop':
          add(s.start, s.end, { kind: 'effect', pattern: DROP_PATTERN[style], color: col.loud[0], color2: col.loud[1], fallback: col.loudFallback, speed: 0.5, label: 'Drop' });
          break;
        case 'breakdown':
          add(s.start, s.end, { kind: 'effect', pattern: 'breathing', color: col.calm[0], color2: col.calm[1], speed: 0.16, brightness: 0.5, fadeIn: round(Math.min(bar(s.start), len / 4)), label: 'Breakdown breath' });
          break;
        default:
          add(s.start, s.end, { kind: 'effect', pattern: 'orbit', color: col.calm[0], color2: col.calm[1], fallback: col.calmFallback, speed: s.tier === 'calm' ? 0.2 : 0.4, label: 'Orbit' });
      }
    }
  }
  return out;
}

type LinesValues = Partial<Record<LinesField, number>>;

const TIER_SPEED: Record<AutoShowTier, number> = { calm: 0.12, groove: 0.25, drive: 0.45, peak: 0.7 };
const DROP_BORDER: Record<ShowStyle, number> = { chill: 0, cinematic: 0, groove: 2, driving: 2, hard: 3 };

/** The Lines keys a section sets (reveal: 0 off, 1 →, 2 ←, 3 ↔, 4 random; border: 0 off, 1 blink, 2 half, 3 quarter). */
function linesSectionValues(s: LightsSection, style: ShowStyle): LinesValues {
  switch (s.kind) {
    case 'intro': return { reveal: 1, revealSpeed: 0.1, revealWidth: 0.4, revealFloor: 0, border: 0, bloom: 0.6 };
    case 'outro': return { reveal: 2, revealSpeed: 0.1, revealWidth: 0.4, revealFloor: 0, border: 0, bloom: 0.5 };
    case 'breakdown': return { reveal: 4, revealSpeed: 0.08, revealWidth: 0.25, revealFloor: 0.08, border: 0, bloom: 0.5 };
    case 'drop': return { reveal: 0, revealFloor: 0, border: DROP_BORDER[style], bloom: 1.8 };
    case 'build': return { reveal: 1, revealSpeed: 0.25, revealWidth: 0.3, revealFloor: 0.05, border: 0, bloom: 0.8 };
    default: return { reveal: 3, revealSpeed: TIER_SPEED[s.tier], revealWidth: 0.5, revealFloor: 0.15, border: 0, bloom: 0.8 };
  }
}

/** Control lines on each Lines layer's keys, held a section at a time
 *  (builds step faster each phrase). `own` reads the layer's own value
 *  of a key, which it goes back to after the song. Keys that already have
 *  a line on the layer are left alone. */
export function draftLinesLayerLines(
  sections: readonly LightsSection[],
  layers: ReadonlyArray<{ id: string; name: string }>,
  tempo: ShowTempoMap,
  style: ShowStyle,
  existing: readonly Pick<ControlLine, 'target' | 'key'>[],
  own: (layerId: string, key: string) => number | undefined,
  ids: ScoreIds,
): ControlLine[] {
  if (!sections.length) return [];
  const songEnd = sections[sections.length - 1].end;
  const bar = (t: number) => barsAfter(tempo, t, 1) - t;
  // The values at each change: a section start, and each phrase of a build.
  const steps: Array<{ t: number; v: LinesValues }> = [];
  for (const s of sections) {
    const v = linesSectionValues(s, style);
    if (s.kind !== 'build') { steps.push({ t: s.start, v }); continue; }
    const phrase = s.end - s.start >= 8 * bar(s.start) ? 4 : 2;
    let speed = v.revealSpeed ?? 0.25;
    let bloom = v.bloom ?? 0.8;
    for (let t = s.start, i = 0; t < s.end - 1e-6 && i < 32; i++) {
      steps.push({ t, v: { ...v, revealSpeed: round(speed), bloom: round(bloom) } });
      speed = Math.min(LINES_FIELDS.revealSpeed.max, speed * 2);
      bloom = Math.min(1.6, bloom + 0.3);
      t = Math.min(s.end, barsAfter(tempo, t, phrase));
    }
  }
  const out: ControlLine[] = [];
  for (const layer of layers) {
    for (const field of Object.keys(LINES_FIELDS) as LinesField[]) {
      if (!steps.some((s) => s.v[field] !== undefined)) continue;
      const key = `lines:${field}`;
      if (existing.some((l) => l.target.scope === 'layer' && (l.target as { id?: string }).id === layer.id && l.key === key)) continue;
      const spec = LINES_FIELDS[field];
      const rest = own(layer.id, key) ?? spec.min;
      const points: LinePoint[] = [];
      let held = rest;
      for (const s of steps) {
        const v = s.v[field] ?? held;
        held = v;
        points.push({ t: round(s.t), v: round(v), c: 'hold' });
      }
      points.push({ t: round(songEnd), v: round(rest), c: 'hold' });
      out.push({
        id: ids.next('line'), target: { scope: 'layer', id: layer.id }, key, kind: spec.kind,
        min: spec.min, max: spec.max, step: spec.step, default: rest, points,
        label: `${layer.name} · ${spec.label}`,
      });
    }
  }
  return out;
}
