/**
 * Show Pad (the gig cockpit): one screen of the controls a performer needs
 * on stage, laid out on a grid and saved with the project, so nothing is
 * hunted for between songs.
 *
 * A layout is declarative JSON (built by hand in the editor, or written by an
 * agent): items on a grid, each bound to something the app already controls.
 * Buttons, pads, faders, knobs and XY pads drive control paths, the same
 * addresses MIDI, OSC and DMX use (`studio:band.throw`, `vj:0:opacity`,
 * `vj:crossfader:value`, `show:go`...), so anything that can be MIDI-mapped
 * can go on the pad. Section bars follow Audio Lab's song sections or Live's
 * scenes; meters read signal bus sources (`onset:kick`, `audio:level`,
 * `cv:...`).
 *
 * Pure: validation and the default layout, tested without the app.
 */

export const SHOW_PAD_VERSION = 1;
export const SHOW_PAD_KINDS = ['section-bar', 'button', 'pad', 'fader', 'knob', 'xy', 'meter'] as const;
export type ShowPadKind = (typeof SHOW_PAD_KINDS)[number];

/** Colours from the app's palette, by name (no arbitrary CSS in saved files). */
export const SHOW_PAD_COLORS = ['coral', 'blue', 'green', 'amber', 'violet', 'ink'] as const;
export type ShowPadColor = (typeof SHOW_PAD_COLORS)[number];

export const MAX_COLUMNS = 16;
export const MAX_ROWS = 12;
export const MAX_ITEMS = 96;
const MAX_LABEL = 32;

interface ItemBase {
  id: string;
  kind: ShowPadKind;
  /** Grid cell of the top-left corner, from 0, and the cells it spans. */
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  color: ShowPadColor;
}

/** A button fires its path once per press; a pad holds it while pressed (1, then 0 on release). */
export interface ShowPadButton extends ItemBase { kind: 'button' | 'pad'; path: string }
/** A fader or knob sets its path's value 0-1. */
export interface ShowPadValue extends ItemBase { kind: 'fader' | 'knob'; path: string }
/** Two paths, across and up. */
export interface ShowPadXY extends ItemBase { kind: 'xy'; pathX: string; pathY: string }
/** Section buttons: Audio Lab's song (its sections) or Live's scenes. */
export interface ShowPadSectionBar extends ItemBase { kind: 'section-bar'; source: 'song' | 'live-scenes' }
/** A level from the signal bus. */
export interface ShowPadMeter extends ItemBase { kind: 'meter'; signal: string }

export type ShowPadItem = ShowPadButton | ShowPadValue | ShowPadXY | ShowPadSectionBar | ShowPadMeter;

export interface ShowPadLayout {
  version: number;
  id: string;
  name: string;
  columns: number;
  rows: number;
  /** Shown while this Audio Lab song plays (null: the project's pad). */
  songId: string | null;
  items: ShowPadItem[];
}

const clampInt = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** A control path: scope, colon, the rest; letters, digits and . _ - : / # only. */
export function validPadPath(v: unknown): string | null {
  return typeof v === 'string' && /^[a-z][a-z-]*:[\w.:/#-]{1,160}$/i.test(v.trim()) ? v.trim() : null;
}
export function validSignal(v: unknown): string | null {
  return typeof v === 'string' && /^(audio|onset|stem|cv|sensor|data|lfo|pencil):[\w.:/#-]{1,120}$/.test(v.trim()) ? v.trim() : null;
}

let idCounter = 0;
export function newPadId(prefix = 'pad'): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

/** One saved item, made safe; null when it cannot be (no binding, unknown kind). */
export function normalizePadItem(raw: unknown, columns: number, rows: number): ShowPadItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = SHOW_PAD_KINDS.includes(r.kind as ShowPadKind) ? (r.kind as ShowPadKind) : null;
  if (!kind) return null;
  const x = clampInt(r.x, 0, columns - 1, 0);
  const y = clampInt(r.y, 0, rows - 1, 0);
  const base = {
    id: typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) ? r.id : newPadId('item'),
    kind,
    x,
    y,
    w: clampInt(r.w, 1, columns - x, 1),
    h: clampInt(r.h, 1, rows - y, 1),
    label: text(r.label, MAX_LABEL),
    color: SHOW_PAD_COLORS.includes(r.color as ShowPadColor) ? (r.color as ShowPadColor) : 'ink',
  };
  switch (kind) {
    case 'button':
    case 'pad':
    case 'fader':
    case 'knob': {
      const path = validPadPath(r.path);
      return path ? ({ ...base, kind, path } as ShowPadButton | ShowPadValue) : null;
    }
    case 'xy': {
      const pathX = validPadPath(r.pathX);
      const pathY = validPadPath(r.pathY);
      return pathX && pathY ? { ...base, kind, pathX, pathY } : null;
    }
    case 'section-bar':
      return { ...base, kind, source: r.source === 'live-scenes' ? 'live-scenes' : 'song' };
    case 'meter': {
      const signal = validSignal(r.signal);
      return signal ? { ...base, kind, signal } : null;
    }
  }
}

/** Two items share a cell. */
export function overlaps(a: Pick<ItemBase, 'x' | 'y' | 'w' | 'h'>, b: Pick<ItemBase, 'x' | 'y' | 'w' | 'h'>): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * A saved or agent-written layout, made safe: sizes clamped, items that
 * cannot work dropped, ids made unique, and an item that lands on one
 * placed before it dropped (the grid stays one control per cell).
 * `problems` says what was dropped and why, for an agent to fix.
 */
export function normalizeShowPad(raw: unknown): { layout: ShowPadLayout; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const columns = clampInt(r.columns, 2, MAX_COLUMNS, 8);
  const rows = clampInt(r.rows, 2, MAX_ROWS, 6);
  const problems: string[] = [];
  const items: ShowPadItem[] = [];
  const ids = new Set<string>();
  const list = Array.isArray(r.items) ? r.items.slice(0, MAX_ITEMS) : [];
  if (Array.isArray(r.items) && r.items.length > MAX_ITEMS) problems.push(`Only the first ${MAX_ITEMS} items are kept`);
  list.forEach((rawItem, i) => {
    const item = normalizePadItem(rawItem, columns, rows);
    if (!item) {
      problems.push(`Item ${i + 1} has no valid kind or binding`);
      return;
    }
    if (ids.has(item.id)) item.id = newPadId('item');
    const clash = items.find((other) => overlaps(other, item));
    if (clash) {
      problems.push(`Item ${i + 1} (${item.label || item.kind}) overlaps ${clash.label || clash.kind}`);
      return;
    }
    ids.add(item.id);
    items.push(item);
  });
  return {
    layout: {
      version: SHOW_PAD_VERSION,
      id: typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) ? r.id : newPadId(),
      name: text(r.name, 48) || 'Show Pad',
      columns,
      rows,
      songId: typeof r.songId === 'string' && r.songId ? r.songId.slice(0, 64) : null,
      items,
    },
    problems,
  };
}

export function normalizeShowPads(raw: unknown): ShowPadLayout[] {
  return Array.isArray(raw) ? raw.slice(0, 32).map((p) => normalizeShowPad(p).layout) : [];
}

/** The first free spot for a w×h item, or null when the grid is full. */
export function freeSpot(layout: Pick<ShowPadLayout, 'columns' | 'rows' | 'items'>, w = 1, h = 1): { x: number; y: number } | null {
  for (let y = 0; y + h <= layout.rows; y++) {
    for (let x = 0; x + w <= layout.columns; x++) {
      if (!layout.items.some((it) => overlaps(it, { x, y, w, h }))) return { x, y };
    }
  }
  return null;
}

/**
 * A ready cockpit for a band set with Audio Lab: song sections across the
 * top, the Loop Station's record/overdub on track 1, four dub throws, the
 * build and drop, the band's echo and the master, the crossfader, and kick,
 * snare and hat meters. Every binding is a control path the app has.
 */
export function defaultShowPad(): ShowPadLayout {
  const items: unknown[] = [
    { id: 'sections', kind: 'section-bar', x: 0, y: 0, w: 8, h: 1, label: 'Sections', source: 'song', color: 'blue' },
    { id: 'go', kind: 'button', x: 0, y: 1, w: 2, h: 1, label: 'Next song', path: 'studio:song.next', color: 'coral' },
    { id: 'loop', kind: 'button', x: 2, y: 1, w: 2, h: 1, label: 'Loop 1', path: 'studio:loop.1.button', color: 'amber' },
    { id: 'build', kind: 'button', x: 4, y: 1, w: 2, h: 1, label: 'Build', path: 'studio:build.toggle', color: 'violet' },
    { id: 'drop', kind: 'button', x: 6, y: 1, w: 2, h: 1, label: 'Drop', path: 'studio:build.drop', color: 'coral' },
    { id: 'throw1', kind: 'pad', x: 0, y: 2, w: 1, h: 2, label: 'Throw', path: 'studio:band.throw', color: 'green' },
    { id: 'freeze', kind: 'pad', x: 1, y: 2, w: 1, h: 2, label: 'Freeze', path: 'studio:band.freeze', color: 'green' },
    { id: 'shot1', kind: 'pad', x: 2, y: 2, w: 1, h: 1, label: 'Shot 1', path: 'studio:dubshot.1', color: 'amber' },
    { id: 'shot2', kind: 'pad', x: 3, y: 2, w: 1, h: 1, label: 'Shot 2', path: 'studio:dubshot.2', color: 'amber' },
    { id: 'shot3', kind: 'pad', x: 2, y: 3, w: 1, h: 1, label: 'Shot 3', path: 'studio:dubshot.3', color: 'amber' },
    { id: 'shot4', kind: 'pad', x: 3, y: 3, w: 1, h: 1, label: 'Shot 4', path: 'studio:dubshot.4', color: 'amber' },
    { id: 'echo', kind: 'knob', x: 4, y: 2, w: 1, h: 1, label: 'Echo', path: 'studio:band.echo-send', color: 'ink' },
    { id: 'master', kind: 'fader', x: 7, y: 2, w: 1, h: 4, label: 'Master', path: 'studio:mix.master', color: 'ink' },
    { id: 'xf', kind: 'fader', x: 4, y: 4, w: 3, h: 1, label: 'Crossfader', path: 'vj:crossfader:value', color: 'blue' },
    { id: 'kick', kind: 'meter', x: 0, y: 5, w: 2, h: 1, label: 'Kick', signal: 'onset:kick', color: 'coral' },
    { id: 'snare', kind: 'meter', x: 2, y: 5, w: 2, h: 1, label: 'Snare', signal: 'onset:snare', color: 'amber' },
    { id: 'hat', kind: 'meter', x: 4, y: 5, w: 2, h: 1, label: 'Hats', signal: 'onset:hat', color: 'green' },
    { id: 'go-cue', kind: 'button', x: 0, y: 4, w: 2, h: 1, label: 'Cue GO', path: 'show:go', color: 'blue' },
    { id: 'xy', kind: 'xy', x: 5, y: 2, w: 2, h: 2, label: 'Echo / reverb', pathX: 'studio:band.echo-send', pathY: 'studio:band.verb-send', color: 'violet' },
  ];
  return normalizeShowPad({ id: 'show-pad-default', name: 'Gig cockpit', columns: 8, rows: 6, items }).layout;
}

/** A fader or knob's value from a pointer position along it (0 at the start, 1 at the end). */
/** Where an item of `w` x `h` cells may sit on a pad: on it, whole. */
export function clampToPad(x: number, y: number, w: number, h: number, columns: number, rows: number): { x: number; y: number } {
  return { x: Math.max(0, Math.min(columns - w, x)), y: Math.max(0, Math.min(rows - h, y)) };
}

export function valueAlong(pos: number, size: number, vertical: boolean): number {
  if (!(size > 0)) return 0;
  const t = Math.max(0, Math.min(1, pos / size));
  return vertical ? 1 - t : t;
}
