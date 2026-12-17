/**
 * The Show Pad on a paired iPad Pro: the messages only (the iPad side is not
 * built yet). They ride the Desktop Link connection the iPad already uses,
 * as JSON text frames with `t` starting "showpad.".
 *
 * Desktop → iPad
 *   showpad.layout  the whole layout when it opens or changes (the iPad draws
 *                   it with its own controls; bindings stay on the desktop)
 *   showpad.state   at most 30 a second, only what changed: fader, knob and XY
 *                   positions, meter levels, lit buttons and sections
 *   showpad.close   the pad was closed on the desktop
 * iPad → desktop
 *   showpad.press   a button or pad down (1) or up (0)
 *   showpad.value   a fader or knob moved, 0-1
 *   showpad.xy      an XY pad moved, x and y 0-1 (y up)
 *   showpad.section a section or scene picked, by index
 *   showpad.hello   the iPad is ready; the desktop answers with showpad.layout
 *
 * The iPad names items by id only; the desktop resolves the binding, so an
 * iPad can only press what is on the pad. Every frame carries `v` (this
 * format's version) and a sequence number `n` that only goes up per sender:
 * a stale or repeated frame is dropped.
 */
import { normalizeShowPad, type ShowPadLayout } from './showPad';

export const SHOW_PAD_MIRROR_VERSION = 1;

export interface MirrorState {
  /** Fader and knob positions, by item id. */
  values?: Record<string, number>;
  xy?: Record<string, [number, number]>;
  meters?: Record<string, number>;
  /** Buttons and pads lit (held or on), by id. */
  lit?: string[];
  /** The section or scene playing in each section bar, by item id (-1: none). */
  sections?: Record<string, number>;
}

export type MirrorToIpad =
  | { t: 'showpad.layout'; v: number; n: number; layout: ShowPadLayout }
  | { t: 'showpad.state'; v: number; n: number; state: MirrorState }
  | { t: 'showpad.close'; v: number; n: number };

export type MirrorFromIpad =
  | { t: 'showpad.hello'; v: number; n: number }
  | { t: 'showpad.press'; v: number; n: number; id: string; down: boolean }
  | { t: 'showpad.value'; v: number; n: number; id: string; value: number }
  | { t: 'showpad.xy'; v: number; n: number; id: string; x: number; y: number }
  | { t: 'showpad.section'; v: number; n: number; id: string; index: number };

const unit = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : null);
const itemId = (x: unknown) => (typeof x === 'string' && /^[\w-]{1,64}$/.test(x) ? x : null);

/** A frame from the iPad, checked; null when it is not one, is malformed, or names an item not on `layout`. */
export function parseFromIpad(raw: unknown, layout: Pick<ShowPadLayout, 'items'> | null): MirrorFromIpad | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const n = Number(r.n);
  if (r.v !== SHOW_PAD_MIRROR_VERSION || !Number.isInteger(n) || n < 0) return null;
  if (r.t === 'showpad.hello') return { t: 'showpad.hello', v: SHOW_PAD_MIRROR_VERSION, n };
  const id = itemId(r.id);
  const item = id && layout ? layout.items.find((it) => it.id === id) : null;
  if (!item) return null;
  switch (r.t) {
    case 'showpad.press':
      return item.kind === 'button' || item.kind === 'pad' ? { t: r.t, v: SHOW_PAD_MIRROR_VERSION, n, id: item.id, down: r.down === true } : null;
    case 'showpad.value': {
      const value = unit(r.value);
      return value !== null && (item.kind === 'fader' || item.kind === 'knob') ? { t: r.t, v: SHOW_PAD_MIRROR_VERSION, n, id: item.id, value } : null;
    }
    case 'showpad.xy': {
      const x = unit(r.x);
      const y = unit(r.y);
      return x !== null && y !== null && item.kind === 'xy' ? { t: r.t, v: SHOW_PAD_MIRROR_VERSION, n, id: item.id, x, y } : null;
    }
    case 'showpad.section': {
      const index = Number(r.index);
      return Number.isInteger(index) && index >= 0 && index < 256 && item.kind === 'section-bar' ? { t: r.t, v: SHOW_PAD_MIRROR_VERSION, n, id: item.id, index } : null;
    }
  }
  return null;
}

/** Drops frames that are not newer than the last from the same sender. */
export function createSequenceGuard() {
  let last = -1;
  return {
    accept(n: number): boolean {
      if (!(n > last)) return false;
      last = n;
      return true;
    },
    reset() { last = -1; },
  };
}

let seq = 0;
export function layoutFrame(layout: ShowPadLayout): MirrorToIpad {
  return { t: 'showpad.layout', v: SHOW_PAD_MIRROR_VERSION, n: ++seq, layout: normalizeShowPad(layout).layout };
}

/** Only what changed since `before`, or null when nothing did (no frame is sent). */
export function stateFrame(now: MirrorState, before: MirrorState | null): MirrorToIpad | null {
  const diff: MirrorState = {};
  const changedMap = <T>(a: Record<string, T> | undefined, b: Record<string, T> | undefined, same: (x: T, y: T) => boolean) => {
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(a ?? {})) if (!b || !(k in b) || !same(v, b[k])) out[k] = v;
    return Object.keys(out).length ? out : undefined;
  };
  const near = (x: number, y: number) => Math.abs(x - y) < 0.004;
  diff.values = changedMap(now.values, before?.values, near);
  diff.xy = changedMap(now.xy, before?.xy, (p, q) => near(p[0], q[0]) && near(p[1], q[1]));
  diff.meters = changedMap(now.meters, before?.meters, near);
  diff.sections = changedMap(now.sections, before?.sections, (x, y) => x === y);
  const lit = [...(now.lit ?? [])].sort();
  if (!before || lit.join() !== [...(before.lit ?? [])].sort().join()) diff.lit = lit;
  for (const k of Object.keys(diff) as (keyof MirrorState)[]) if (diff[k] === undefined) delete diff[k];
  return Object.keys(diff).length ? { t: 'showpad.state', v: SHOW_PAD_MIRROR_VERSION, n: ++seq, state: diff } : null;
}
