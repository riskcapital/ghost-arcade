/**
 * Ghost Arcade Pro's native bits for input (ShowPackage plugin, ProKeyCommands.swift): the Apple
 * Pencil's double-tap and squeeze with what the person chose for them in Settings, and the ⌘ commands
 * iPadOS lists while ⌘ is held. In a browser these do nothing.
 */
import { isNativePlatform, nativeMethodAvailable } from '../nativeShare';
import { nativeKeyEvent, type NativeKey } from './proNativeKeys';

/** Settings → Apple Pencil's choice for the gesture (`other`: one iPadOS adds later). */
export type PencilAction = 'switchEraser' | 'switchPrevious' | 'showColorPalette' | 'showInkAttributes' | 'showContextualPalette' | 'other';
/** `x`, `y`: where the Pencil hovers, in CSS pixels of the page (only when it hovers). */
export type PencilGesture = { kind: 'tap' | 'squeeze'; action: PencilAction; x?: number; y?: number };

type Listener = { remove: () => void };
type Cap = {
  nativePromise?: (plugin: string, method: string, args?: unknown) => Promise<unknown>;
  registerPlugin?: (name: string) => { addListener: (event: string, cb: (data: any) => void) => Promise<Listener> | Listener };
};
const cap = (): Cap | undefined => (globalThis as { Capacitor?: Cap }).Capacitor;
let plugin: ReturnType<NonNullable<Cap['registerPlugin']>> | null = null;
async function listen(event: string, cb: (data: any) => void): Promise<() => void> {
  if (!isNativePlatform()) return () => {};
  plugin ??= cap()?.registerPlugin?.('ShowPackage') ?? null;
  const h = plugin ? await plugin.addListener(event, cb) : null;
  return () => h?.remove();
}
const call = (method: string, args: unknown) => cap()?.nativePromise?.('ShowPackage', method, args).catch(() => undefined);

const ACTIONS: PencilAction[] = ['switchEraser', 'switchPrevious', 'showColorPalette', 'showInkAttributes', 'showContextualPalette'];
/** The plugin's event, checked. Older builds send only `kind`: that reads as "switch to the previous tool". */
export function pencilGesture(d: { kind?: unknown; action?: unknown; x?: unknown; y?: unknown } | null | undefined): PencilGesture {
  const kind = d?.kind === 'squeeze' ? 'squeeze' : 'tap';
  const action = ACTIONS.includes(d?.action as PencilAction) ? (d!.action as PencilAction) : d?.action === undefined ? 'switchPrevious' : 'other';
  const out: PencilGesture = { kind, action };
  if (typeof d?.x === 'number' && typeof d?.y === 'number' && Number.isFinite(d.x) && Number.isFinite(d.y)) { out.x = d.x; out.y = d.y; }
  return out;
}

const pencilListeners = new Set<(g: PencilGesture) => void>();
let pencilStop: Promise<() => void> | null = null;
/**
 * Every Pencil gesture; the newest listener alone gets it (Paint, open over the workspace, takes it
 * from Map while it is open).
 */
export function onPencilGesture(cb: (g: PencilGesture) => void): () => void {
  pencilListeners.add(cb);
  pencilStop ??= listen('pencil', dispatchPencil);
  return () => { pencilListeners.delete(cb); };
}
/** A gesture as the plugin sends it (also how the checks stand in for a Pencil in a browser). */
export function dispatchPencil(d: Parameters<typeof pencilGesture>[0]) {
  const all = [...pencilListeners];
  all[all.length - 1]?.(pencilGesture(d));
}

/** Whether this build lists ⌘ shortcuts natively (the web sheet then waits for ? or ⌘/ instead of a held ⌘). */
// Capacitor may not list a plugin registered as an instance (unknown, null): then the call is tried.
export const nativeKeys = (): boolean => isNativePlatform() && nativeMethodAvailable('ShowPackage', 'keyCommands') !== false;

let lastKeys = '';
/** The ⌘ shortcuts that apply now. */
export function setNativeKeys(keys: NativeKey[]) {
  const json = JSON.stringify(keys);
  if (json === lastKeys || !nativeKeys()) return;
  lastKeys = json;
  void call('keyCommands', { commands: keys });
}

const TEXT = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=number], input[type=url], input[type=email], input[type=password], [contenteditable]:not([contenteditable=false])';
/**
 * Starts the ⌘ commands: a press from iPadOS becomes the same keydown where focus is, and the
 * commands stand aside while a text field has focus. Returns the clean-up.
 */
export function startNativeKeys(): () => void {
  if (!nativeKeys()) return () => {};
  let typing = false;
  const focus = () => {
    const el = document.activeElement;
    const now = !!(el instanceof HTMLElement && el.matches(TEXT));
    if (now !== typing) { typing = now; void call('textFocus', { on: now }); }
  };
  const later = () => setTimeout(focus, 0);
  document.addEventListener('focusin', focus);
  document.addEventListener('focusout', later);
  const stop = listen('key', (d) => {
    const init = nativeKeyEvent(d ?? {});
    if (!init) return;
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init));
  });
  return () => {
    document.removeEventListener('focusin', focus);
    document.removeEventListener('focusout', later);
    void stop.then((f) => f());
    lastKeys = '';
    void call('keyCommands', { commands: [] });
  };
}
