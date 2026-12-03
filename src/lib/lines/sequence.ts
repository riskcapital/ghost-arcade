/**
 * Lines sequencing: the order lines go in, and the step sequencer.
 *
 * Order ranks the lines for the stagger modes (one after another, cascade,
 * wave, random): as drawn, left to right, outward from a point, or shuffled.
 *
 * Steps: a grid of rows (a line, or a group of lines) by steps on the beat.
 * Each cell can draw the line on, flash it, or draw it off. A line keeps the
 * state of its row's latest cell, looking back round the loop, so a pattern
 * plays the same every time round. Lines in no row play as usual.
 */
import type { LineElement, Point2D } from './types';

export type LinesOrder = 'drawn' | 'leftRight' | 'fromPoint' | 'random' | 'steps';
export const LINES_ORDER_LIST: readonly LinesOrder[] = ['drawn', 'leftRight', 'fromPoint', 'random', 'steps'];

/** 0 nothing, 1 draw on, 2 flash, 3 draw off. */
export type LineStepAction = 0 | 1 | 2 | 3;
export const LINE_STEP_ACTIONS = 4;

export type LinesStepDivision = '1/1' | '1/2' | '1/4' | '1/8' | '1/16' | '1/8T' | '1/16T';
export const LINES_STEP_DIVISIONS: readonly LinesStepDivision[] = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/8T', '1/16T'];
const BEATS_PER_STEP: Record<LinesStepDivision, number> = {
  '1/1': 4, '1/2': 2, '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/8T': 1 / 3, '1/16T': 1 / 6,
};

/** Beats in one step of `division`. */
export function beatsPerDivision(division: LinesStepDivision | string | undefined): number {
  return BEATS_PER_STEP[division as LinesStepDivision] ?? 1;
}

export interface LinesSequenceRow {
  id: string;
  /** A line (by id) or a group (by name). */
  target: { kind: 'line' | 'group'; id: string };
  cells: LineStepAction[];
}

export interface LinesSequence {
  steps: number;                 // 4-64
  division: LinesStepDivision;
  /** Follow the app's tempo (and Link); otherwise run at `bpm`. */
  followTempo: boolean;
  bpm: number;
  /** Delays every second step by this share of a step (0-0.5). */
  swing: number;
  /** How many steps a draw on / off takes (0.25-16). */
  drawSteps: number;
  /** How many steps a flash takes to fade (0.25-16). */
  flashSteps: number;
  rows: LinesSequenceRow[];
}

export function createDefaultLinesSequence(): LinesSequence {
  return { steps: 16, division: '1/8', followTempo: true, bpm: 120, swing: 0, drawSteps: 1, flashSteps: 1, rows: [] };
}

export function normalizeLinesSequence(raw: Partial<LinesSequence> | null | undefined): LinesSequence {
  const d = createDefaultLinesSequence();
  const num = (v: unknown, lo: number, hi: number, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
  };
  const steps = Math.round(num(raw?.steps, 4, 64, d.steps));
  const rows = Array.isArray(raw?.rows) ? raw!.rows : [];
  return {
    steps,
    division: LINES_STEP_DIVISIONS.includes(raw?.division as LinesStepDivision) ? raw!.division! : d.division,
    followTempo: raw?.followTempo !== false,
    bpm: num(raw?.bpm, 20, 300, d.bpm),
    swing: num(raw?.swing, 0, 0.5, d.swing),
    drawSteps: num(raw?.drawSteps, 0.25, 16, d.drawSteps),
    flashSteps: num(raw?.flashSteps, 0.25, 16, d.flashSteps),
    rows: rows
      .filter((r) => r && r.target && (r.target.kind === 'line' || r.target.kind === 'group') && typeof r.target.id === 'string')
      .map((r) => ({
        id: String(r.id || `${r.target.kind}:${r.target.id}`),
        target: { kind: r.target.kind, id: r.target.id },
        cells: Array.from({ length: steps }, (_, i) => {
          const c = Number(r.cells?.[i]);
          return (c >= 0 && c < LINE_STEP_ACTIONS ? Math.floor(c) : 0) as LineStepAction;
        }),
      })),
  };
}

/** Beat at which step `k` starts inside the loop (swing delays odd steps). */
function stepStart(k: number, stepBeats: number, swing: number): number {
  return k * stepBeats + (k % 2 === 1 ? swing * stepBeats : 0);
}

/** The step playing at `beat` (for the grid's playhead). */
export function currentStep(seq: LinesSequence, beat: number): number {
  const stepBeats = BEATS_PER_STEP[seq.division];
  const loop = seq.steps * stepBeats;
  const at = ((beat % loop) + loop) % loop;
  let k = Math.floor(at / stepBeats);
  if (k % 2 === 1 && at < stepStart(k, stepBeats, seq.swing)) k -= 1;
  return Math.max(0, Math.min(seq.steps - 1, k));
}

export function sequenceBeat(seq: LinesSequence, appBeat: number, seconds: number): number {
  return seq.followTempo ? appBeat : (seconds * seq.bpm) / 60;
}

/** What a sequenced line shows: how much of it is drawn, and how bright. */
export interface LineStepState { progress: number; opacity: number }

/**
 * Each sequenced line's state at `beat`. Lines in no row (or in rows with
 * no cells set) are left out of the map.
 */
export function lineStepStates(seq: LinesSequence, elements: readonly Pick<LineElement, 'id' | 'group'>[], beat: number): Map<string, LineStepState> {
  const out = new Map<string, LineStepState>();
  const steps = seq.steps;
  const stepBeats = BEATS_PER_STEP[seq.division];
  const loop = steps * stepBeats;
  const at = ((beat % loop) + loop) % loop;
  const now = currentStep(seq, beat);
  const drawBeats = seq.drawSteps * stepBeats;
  const flashBeats = seq.flashSteps * stepBeats;
  // Most recent action per line, across all its rows.
  const latest = new Map<string, { action: LineStepAction; elapsed: number }>();
  for (const row of seq.rows) {
    let found: { action: LineStepAction; elapsed: number } | null = null;
    for (let back = 0; back < steps; back++) {
      const k = (now - back + steps) % steps;
      const action = row.cells[k] ?? 0;
      if (!action) continue;
      let elapsed = at - stepStart(k, stepBeats, seq.swing);
      if (elapsed < 0) elapsed += loop;
      found = { action, elapsed };
      break;
    }
    if (!found) continue;
    const targets = row.target.kind === 'line'
      ? elements.filter((e) => e.id === row.target.id)
      : elements.filter((e) => (e.group ?? '') === row.target.id);
    for (const element of targets) {
      const prev = latest.get(element.id);
      if (!prev || found.elapsed < prev.elapsed) latest.set(element.id, found);
    }
  }
  for (const [id, { action, elapsed }] of latest) {
    if (action === 1) out.set(id, { progress: Math.min(1, elapsed / Math.max(1e-6, drawBeats)), opacity: 1 });
    else if (action === 3) out.set(id, { progress: Math.max(0, 1 - elapsed / Math.max(1e-6, drawBeats)), opacity: 1 });
    else out.set(id, { progress: 1, opacity: Math.max(0, 1 - elapsed / Math.max(1e-6, flashBeats)) ** 2 });
  }
  return out;
}

/**
 * Rank of each line for the stagger modes (0 goes first). `centres` are the
 * lines' centres in canvas units (0-1, y down); `origin` is From point's point.
 */
export function lineOrderRanks(order: LinesOrder, ids: readonly string[], centres: readonly Point2D[], origin: Point2D = { x: 0.5, y: 0.5 }, seed = 1): number[] {
  const n = ids.length;
  const idx = ids.map((_, i) => i);
  let key: (i: number) => number;
  if (order === 'leftRight') key = (i) => centres[i].x;
  else if (order === 'fromPoint') key = (i) => Math.hypot(centres[i].x - origin.x, centres[i].y - origin.y);
  else if (order === 'random') key = (i) => {
    let h = seed * 2654435761;
    for (const ch of ids[i]) h = Math.imul(h ^ ch.charCodeAt(0), 2246822519) >>> 0;
    return (h >>> 0) / 4294967296;
  };
  else key = (i) => i;
  idx.sort((a, b) => key(a) - key(b) || a - b);
  const ranks = new Array<number>(n);
  idx.forEach((i, r) => { ranks[i] = r; });
  return ranks;
}
