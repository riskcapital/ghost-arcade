/**
 * Drive: the keyboard (and a game controller) steer a three.js / p5.js page
 * that asks for it with <meta name="ghost-arcade-input" content="keyboard">.
 *
 * The page runs in an offscreen host window (electron/js-source-host.js), so
 * it never has focus. While the user drives it, this module takes the keys
 * ahead of the app's own shortcuts (a capture listener on the window) and
 * sends them to the page as keydown / keyup. Escape stops driving and hands
 * the keys back. Typing into a text field still types; Cmd / Ctrl
 * combinations still reach the app. Leaving the window, or stopping, lifts
 * every held key so nothing sticks down.
 *
 * A game controller drives too: the left stick and the d-pad become the
 * arrow keys, the A button Space, the right trigger Shift, and the shoulder
 * buttons Q and E.
 */
import { writable, get } from 'svelte/store';
import { invoke } from '../bridge';

/** The page wants the keyboard. */
export function pageWantsKeyboard(html: string | null | undefined): boolean {
  return /<meta\b[^>]*\bname\s*=\s*["']ghost-arcade-input["'][^>]*\bcontent\s*=\s*["'][^"']*\bkeyboard\b/i.test(String(html ?? ''));
}

/** The source id (the host's id) being driven, or null. */
export const drivingSourceId = writable<string | null>(null);

type KeyEvent = { type: 'keydown' | 'keyup'; key: string; code: string; shiftKey: boolean; repeat: boolean };
type Send = (id: string, events: KeyEvent[]) => void;

const defaultSend: Send = (id, events) => {
  void invoke('js_source_keys', { id, events }).catch(() => {});
};

function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'color'].includes(type);
}

/** Gamepad buttons and axes as keys: [key, code, pressed]. */
export function gamepadKeys(pad: { axes: readonly number[]; buttons: readonly { pressed: boolean; value?: number }[] }): Array<[string, string, boolean]> {
  const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
  const b = (i: number) => !!pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.5;
  return [
    ['ArrowUp', 'ArrowUp', ay < -0.4 || b(12)],
    ['ArrowDown', 'ArrowDown', ay > 0.4 || b(13)],
    ['ArrowLeft', 'ArrowLeft', ax < -0.4 || b(14)],
    ['ArrowRight', 'ArrowRight', ax > 0.4 || b(15)],
    [' ', 'Space', b(0)],
    ['Shift', 'ShiftLeft', b(7) || b(1)],
    ['q', 'KeyQ', b(4)],
    ['e', 'KeyE', b(5)],
  ];
}

export class KeyboardDrive {
  private id: string | null = null;
  /** Held keys by code, with the key name the page saw. */
  private held = new Map<string, string>();
  private padHeld = new Set<string>();
  private raf = 0;
  private detach: (() => void) | null = null;

  constructor(
    private readonly send: Send = defaultSend,
    private readonly target: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = typeof window !== 'undefined' ? window : null,
    private readonly pads: () => ReadonlyArray<Gamepad | null> = () => (typeof navigator !== 'undefined' && navigator.getGamepads ? Array.from(navigator.getGamepads()) : []),
  ) {}

  get driving(): string | null {
    return this.id;
  }

  start(id: string): void {
    if (this.id === id) return;
    this.stop();
    this.id = id;
    drivingSourceId.set(id);
    const target = this.target;
    if (!target) return;
    const down = (e: Event) => this.onKey(e as KeyboardEvent, 'keydown');
    const up = (e: Event) => this.onKey(e as KeyboardEvent, 'keyup');
    const blur = () => this.release();
    target.addEventListener('keydown', down, true);
    target.addEventListener('keyup', up, true);
    target.addEventListener('blur', blur);
    this.detach = () => {
      target.removeEventListener('keydown', down, true);
      target.removeEventListener('keyup', up, true);
      target.removeEventListener('blur', blur);
    };
    if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(this.pollPads);
  }

  stop(): void {
    if (!this.id) return;
    this.release();
    this.detach?.();
    this.detach = null;
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.id = null;
    drivingSourceId.set(null);
  }

  toggle(id: string): void {
    if (this.id === id) this.stop();
    else this.start(id);
  }

  /** Lift every held key (focus left, or driving stopped). */
  private release(): void {
    if (!this.id) return;
    const events: KeyEvent[] = [];
    for (const [code, key] of this.held) events.push({ type: 'keyup', key, code, shiftKey: false, repeat: false });
    this.held.clear();
    this.padHeld.clear();
    if (events.length) this.send(this.id, events);
  }

  private onKey(e: KeyboardEvent, type: 'keydown' | 'keyup'): void {
    if (!this.id) return;
    if (type === 'keydown' && e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.stop();
      return;
    }
    // Text fields type as usual; app shortcuts with Cmd / Ctrl / Alt still work.
    if (editable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (type === 'keydown') this.held.set(e.code || e.key, e.key);
    else if (!this.held.delete(e.code || e.key)) return;
    this.send(this.id, [{ type, key: e.key, code: e.code, shiftKey: e.shiftKey, repeat: e.repeat }]);
  }

  private pollPads = (): void => {
    this.raf = 0;
    if (!this.id) return;
    const pad = this.pads().find((p) => !!p && p.connected);
    if (pad) {
      const events: KeyEvent[] = [];
      for (const [key, code, pressed] of gamepadKeys(pad)) {
        const was = this.padHeld.has(code);
        if (pressed === was) continue;
        if (pressed) { this.padHeld.add(code); this.held.set(code, key); } else { this.padHeld.delete(code); this.held.delete(code); }
        events.push({ type: pressed ? 'keydown' : 'keyup', key, code, shiftKey: false, repeat: false });
      }
      if (events.length) this.send(this.id, events);
    }
    if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(this.pollPads);
  };
}

export const keyboardDrive = new KeyboardDrive();

/** Stop driving if the driven source is gone (its layer or clip removed or replaced). */
export function stopDrivingUnless(present: (id: string) => boolean): void {
  const id = get(drivingSourceId);
  if (id && !present(id)) keyboardDrive.stop();
}
