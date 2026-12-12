/**
 * The cue list (spec 4.2 item 8): `cueList.serialize()` → `IpadCue[]`. Preset, blackout,
 * timeline and layer opacity actions are carried; every other kind is counted into one report
 * line each. Markers become program markers on the document they sit on.
 */
import type { IpadCue, IpadCueAction, IpadProgram, IpadReportItem } from '../ipadShowSchema';
import type { Cue, CueAction, CueListSnapshot, CueMarker } from '../../show/cueList';
import { safeId } from './ids';

const LEFT_OUT_NAMES: Partial<Record<CueAction['kind'], string>> = {
  snapshot: 'Cue actions that recall snapshots',
  vjClip: 'Cue actions that launch VJ clips',
  vjColumn: 'Cue actions that launch VJ columns',
  vjStopAll: 'Cue actions that stop the VJ decks',
  macro: 'Cue actions that move macros',
  param: 'Cue actions that set parameters',
  projector: 'Projector commands',
  takeover: 'VJ takeovers',
  takeoverRelease: 'VJ takeover releases',
  deck: 'Presentation slide cues',
};

export interface CueBuild {
  cues: IpadCue[];
  /** Presets the cues recall (they must be in the package). */
  presets: Set<string>;
  markers: { show: IpadProgram['markers']; timeline: IpadProgram['markers'] };
}

export function readCueSnapshot(showControl: unknown): CueListSnapshot | null {
  if (!showControl || typeof showControl !== 'object') return null;
  const cues = (showControl as { cues?: unknown }).cues;
  if (!cues || typeof cues !== 'object' || !Array.isArray((cues as CueListSnapshot).cues)) return null;
  return cues as CueListSnapshot;
}

export function buildCues(snapshot: CueListSnapshot | null, presetExists: (id: string) => boolean, surfaceOfLayer: (layerId: string) => string | null, report: (item: IpadReportItem) => void): CueBuild {
  const out: CueBuild = { cues: [], presets: new Set(), markers: { show: [], timeline: [] } };
  if (!snapshot) return out;
  const leftOut = new Map<string, number>();
  const note = (subject: string) => leftOut.set(subject, (leftOut.get(subject) ?? 0) + 1);
  for (const cue of snapshot.cues as Cue[]) {
    if (!cue || typeof cue.id !== 'string') continue;
    const actions: IpadCueAction[] = [];
    for (const a of cue.actions ?? []) {
      switch (a.kind) {
        case 'preset':
          if (a.compositionId && presetExists(a.compositionId)) {
            actions.push({ kind: 'preset', preset: safeId(a.compositionId) });
            out.presets.add(safeId(a.compositionId));
          } else note('Cue actions that recall a deleted preset');
          break;
        case 'blackout':
          actions.push({ kind: 'blackout', on: a.on !== false });
          break;
        case 'timeline':
          actions.push({ kind: 'timeline', op: a.op, seconds: Math.max(0, Number(a.seconds) || 0) });
          break;
        case 'layerOpacity': {
          const surface = surfaceOfLayer(a.layerId);
          if (surface) actions.push({ kind: 'surfaceOpacity', surface, value: Math.max(0, Math.min(1, a.value)), fade: Math.max(0, a.fade) });
          else note('Cue actions on a layer that is not in the show');
          break;
        }
        default:
          note(LEFT_OUT_NAMES[a.kind] ?? 'Other cue actions');
      }
    }
    const f = cue.follow;
    out.cues.push({
      id: safeId(cue.id), number: cue.number ?? '', name: cue.name ?? '', actions,
      follow: { mode: f?.mode === 'auto' ? 'auto' : 'go', wait: Math.max(0, Number(f?.wait) || 0), unit: f?.unit === 'beats' ? 'beats' : 'seconds', target: f?.target ?? 'next', jumpTo: f?.jumpTo ? safeId(f.jumpTo) : null },
    });
  }
  const ids = new Set(out.cues.map((c) => c.id));
  for (const m of (snapshot.markers ?? []) as CueMarker[]) {
    if (!m || !m.cueId || !ids.has(safeId(m.cueId))) continue;
    (m.doc === 'timeline' ? out.markers.timeline : out.markers.show).push({ time: m.time, cue: safeId(m.cueId) });
  }
  out.markers.show.sort((a, b) => a.time - b.time);
  out.markers.timeline.sort((a, b) => a.time - b.time);
  for (const [subject, count] of [...leftOut.entries()].sort()) report({ code: 'show.left-out', category: 'not-on-ipad', subject, values: { count } });
  return out;
}
