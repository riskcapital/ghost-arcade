/**
 * Show Pads in the app: the project's layouts, which one is up, and the
 * actions a pad's controls take. Every authoring action validates through
 * showPad.ts and is one undo step; the same functions serve the editor, the
 * pad itself and agents (MCP), so a layout an agent writes behaves exactly as
 * one built by hand.
 */
import { derived, get, writable } from 'svelte/store';
import { project } from '../stores/layers';
import { midiRouter } from '../midi/midiRouter';
import {
  defaultShowPad, freeSpot, newPadId, normalizePadItem, normalizeShowPad, overlaps,
  type ShowPadItem, type ShowPadLayout,
} from './showPad';

/** The project's Show Pads. */
export const showPads = derived(project, (p) => p.showPads ?? []);
/** The pad on screen (null: closed). */
export const showPadOpen = writable<string | null>(null);
/** Editing the pad on screen: items move and are bound instead of played. */
export const showPadEditing = writable(false);

function pads(): ShowPadLayout[] {
  return get(project).showPads ?? [];
}

function save(next: ShowPadLayout[]): void {
  project.setShowPads(next);
}

/** Make a pad (the gig cockpit when nothing is given); returns its id. */
export function createShowPad(raw?: unknown): string {
  const layout = raw === undefined ? { ...defaultShowPad(), id: newPadId() } : normalizeShowPad(raw).layout;
  if (pads().some((p) => p.id === layout.id)) layout.id = newPadId();
  save([...pads(), layout]);
  return layout.id;
}

/**
 * Write a whole layout (an agent's write_show_pad): replaces the pad with its
 * id, or adds it. Returns the id and what was dropped and why.
 */
export function writeShowPad(raw: unknown): { id: string; problems: string[] } {
  const { layout, problems } = normalizeShowPad(raw);
  const list = pads();
  const at = list.findIndex((p) => p.id === layout.id);
  save(at >= 0 ? list.map((p, i) => (i === at ? layout : p)) : [...list, layout]);
  return { id: layout.id, problems };
}

export function deleteShowPad(id: string): void {
  save(pads().filter((p) => p.id !== id));
  if (get(showPadOpen) === id) showPadOpen.set(null);
}

export function renameShowPad(id: string, name: string): void {
  editPad(id, (p) => ({ ...p, name }));
}

function editPad(id: string, change: (p: ShowPadLayout) => unknown): { problems: string[] } {
  const list = pads();
  const pad = list.find((p) => p.id === id);
  if (!pad) return { problems: ['No such Show Pad'] };
  const { layout, problems } = normalizeShowPad(change(pad));
  save(list.map((p) => (p.id === id ? layout : p)));
  return { problems };
}

/** Add an item; it goes to the first free spot that fits when its own spot is taken. Returns its id, or null with why. */
export function addPadItem(padId: string, raw: Partial<ShowPadItem> & { kind: ShowPadItem['kind'] }): { id: string | null; problems: string[] } {
  const pad = pads().find((p) => p.id === padId);
  if (!pad) return { id: null, problems: ['No such Show Pad'] };
  const w = Math.max(1, Math.round(Number(raw.w) || 1));
  const h = Math.max(1, Math.round(Number(raw.h) || 1));
  const wanted = { x: Math.round(Number(raw.x) || 0), y: Math.round(Number(raw.y) || 0), w, h };
  // The asked-for place only if it is on the pad and free (off the edge it would be pulled in onto another item).
  const fits = wanted.x >= 0 && wanted.y >= 0 && wanted.x + w <= pad.columns && wanted.y + h <= pad.rows;
  const spot = raw.x !== undefined && fits && !pad.items.some((it) => overlaps(it, wanted)) ? wanted : freeSpot(pad, w, h);
  if (!spot) return { id: null, problems: ['The pad is full'] };
  const item = normalizePadItem({ ...raw, ...spot, w, h, id: newPadId('item') }, pad.columns, pad.rows);
  if (!item) return { id: null, problems: ['That item has no valid binding'] };
  const { problems } = editPad(padId, (p) => ({ ...p, items: [...p.items, item] }));
  return { id: item.id, problems };
}

/** Change an item (move, resize, relabel, rebind). A move onto another item is refused. */
export function updatePadItem(padId: string, itemId: string, patch: Partial<ShowPadItem>): { problems: string[] } {
  const pad = pads().find((p) => p.id === padId);
  const item = pad?.items.find((it) => it.id === itemId);
  if (!pad || !item) return { problems: ['No such item'] };
  const next = normalizePadItem({ ...item, ...patch, id: item.id }, pad.columns, pad.rows);
  if (!next) return { problems: ['That change leaves the item without a binding'] };
  if (pad.items.some((it) => it.id !== itemId && overlaps(it, next))) return { problems: ['Another item is there'] };
  return editPad(padId, (p) => ({ ...p, items: p.items.map((it) => (it.id === itemId ? next : it)) }));
}

export function removePadItem(padId: string, itemId: string): void {
  editPad(padId, (p) => ({ ...p, items: p.items.filter((it) => it.id !== itemId) }));
}

/** The pad to show for a song: its own, else the project's (no song). */
export function padForSong(songId: string | null): ShowPadLayout | null {
  const list = pads();
  return (songId ? list.find((p) => p.songId === songId) : null) ?? list.find((p) => !p.songId) ?? list[0] ?? null;
}

// ── Playing it ────────────────────────────────────────────────────────

/** A button or pad pressed (1) or let go (0). A button fires on the press; a pad holds while down. */
/** Pads held down now (a pad sends its release when let go). */
const held = new Map<string, ShowPadItem>();

/** Let go of every held pad: Escape, Edit, closing the pad. */
export function releaseHeldPadItems(): void {
  for (const item of [...held.values()]) pressPadItem(item, false);
}

export function pressPadItem(item: ShowPadItem, down: boolean): void {
  if (item.kind !== 'button' && item.kind !== 'pad') return;
  if (item.kind === 'pad') {
    if (down) held.set(item.id, item);
    else if (!held.delete(item.id)) return;
  }
  if (item.kind === 'button' && !down) {
    midiRouter.dispatchPath(item.path, 0, { inputId: `showpad:${item.id}` });
    return;
  }
  midiRouter.dispatchPath(item.path, down ? 1 : 0, { inputId: `showpad:${item.id}` });
}

/** A fader or knob moved to `value` (0-1). */
export function setPadValue(item: ShowPadItem, value: number): void {
  if (item.kind !== 'fader' && item.kind !== 'knob') return;
  // A touch sets the value where it lands (no pick-up as a hardware knob needs).
  midiRouter.dispatchPath(item.path, Math.max(0, Math.min(1, value)), { inputId: `path:showpad:${item.id}` });
}

/** An XY pad moved to (x, y), each 0-1 (y up). */
export function setPadXY(item: ShowPadItem, x: number, y: number): void {
  if (item.kind !== 'xy') return;
  midiRouter.dispatchPath(item.pathX, Math.max(0, Math.min(1, x)), { inputId: `path:showpad:${item.id}:x` });
  midiRouter.dispatchPath(item.pathY, Math.max(0, Math.min(1, y)), { inputId: `path:showpad:${item.id}:y` });
}

/** Open the Show Pad: the song's own, else the project's; the gig cockpit is made the first time. */
export function openShowPad(songId: string | null = null): string {
  const pad = padForSong(songId);
  const id = pad?.id ?? createShowPad();
  showPadOpen.set(id);
  return id;
}
