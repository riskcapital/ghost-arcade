/**
 * Where imported desktop shows live. In Ghost Arcade Pro the native ShowPackage plugin keeps them
 * in the app's Library (ShowPackage.swift): it opens the file, checks and copies it, and serves its
 * media at ghostcapture://show/<folder>/<path>. In a browser (development, the checks) a show is
 * read with the same checks into memory and its media are blob URLs; nothing outlives the page.
 */
import { openShowPackage, parseShowTexts, type OpenedShow } from '../../../../ipadShow/showPackage';
import { isNativePlatform } from '../../nativeShare';

export type StoredShow = { folder: string; name: string; bytes: number; imported: number };
/** `auto`: a debug build was launched to open and start this show by itself (native tests). */
export type WaitingShow = { name: string; file: string; bytes: number; auto?: boolean };
export type LoadedShow = OpenedShow & { folder: string };

type Cap = {
  nativePromise?: (plugin: string, method: string, args?: unknown) => Promise<any>;
  registerPlugin?: (name: string) => { addListener: (event: string, cb: (data: any) => void) => Promise<{ remove: () => void }> | { remove: () => void } };
};
const cap = (): Cap | undefined => (globalThis as { Capacitor?: Cap }).Capacitor;
const native = () => isNativePlatform() && !!cap()?.nativePromise;
const call = <T>(method: string, args: unknown = {}) => cap()!.nativePromise!('ShowPackage', method, args) as Promise<T>;
let plugin: ReturnType<NonNullable<Cap['registerPlugin']>> | null = null;
const listen = async (event: string, cb: (data: any) => void) => {
  plugin ??= cap()?.registerPlugin?.('ShowPackage') ?? null;
  return plugin ? await plugin.addListener(event, cb) : { remove() {} };
};

// ── Browser stand-in ─────────────────────────────────────────────────────
let waitingFile: Blob & { name?: string } | null = null;
const memory = new Map<string, { stored: StoredShow; loaded: LoadedShow; urls: Map<string, string> }>();

/** The URL the web layer loads a package file from. */
export function showMediaUrl(folder: string, path: string): string {
  // A show read in memory (the browser, or the sample in the app) has blob URLs; the app's own shows its scheme.
  const own = memory.get(folder)?.urls.get(path);
  if (own || !native()) return own ?? '';
  return `ghostcapture://show/${encodeURIComponent(folder)}/${path}`;
}

/** Called when a show arrives from outside (AirDrop, Files, a drive). */
export async function onShowArrived(cb: () => void): Promise<() => void> {
  if (!native()) return () => {};
  const handle = await listen('showArrived', cb);
  return () => handle.remove();
}

/** A show waiting to be opened (it arrived while the app was closed, or was just picked). */
export async function waitingShow(): Promise<WaitingShow | null> {
  if (!native() || waitingFile) return waitingFile ? { name: (waitingFile.name ?? 'Show').replace(/\.ghostshow$/i, ''), file: waitingFile.name ?? 'show.ghostshow', bytes: waitingFile.size } : null;
  const r = await call<Partial<WaitingShow>>('incoming').catch(() => ({}) as Partial<WaitingShow>);
  return r.file ? (r as WaitingShow) : null;
}

/** Files (or a USB drive, iCloud…) to choose a show; it waits to be opened. */
export async function pickShow(): Promise<WaitingShow | null> {
  if (native()) {
    const r = await call<Partial<WaitingShow>>('pick');
    return r.file ? (r as WaitingShow) : null;
  }
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.ghostshow';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  return file ? useBlob(file, file.name) : null;
}

/** The browser build's way in for tests and the sample: a show file's bytes. */
export function useBlob(blob: Blob, name: string): WaitingShow {
  waitingFile = Object.assign(blob, { name });
  return { name: name.replace(/\.ghostshow$/i, ''), file: name, bytes: blob.size };
}

/** Checks and copies the waiting show into the app. `progress` gets bytes done and the total. */
export async function importWaiting(progress?: (done: number, total: number) => void): Promise<LoadedShow> {
  if (native() && !waitingFile) {
    const handle = await listen('importProgress', (d: { done: number; total: number }) => progress?.(d.done, d.total));
    try {
      const r = await call<{ folder: string; manifest: string; show: string; report: string }>('importIncoming');
      return { folder: r.folder, ...parseShowTexts(r.manifest, r.show, r.report || null) };
    } finally { handle.remove(); }
  }
  if (!waitingFile) throw new Error('No show is waiting to be opened.');
  const file = waitingFile;
  waitingFile = null;
  const opened = await openShowPackage(file, progress);
  const folder = opened.manifest.id.replace(/[^A-Za-z0-9._-]/g, '-');
  const urls = new Map<string, string>();
  for (const [name, e] of opened.entries) if (/^(media|thumbs)\//.test(name)) urls.set(name, URL.createObjectURL(file.slice(e.offset, e.offset + e.size, name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.png') ? 'image/png' : 'image/jpeg')));
  memory.get(folder)?.urls.forEach((u) => URL.revokeObjectURL(u));
  const loaded: LoadedShow = { folder, manifest: opened.manifest, show: opened.show, report: opened.report };
  memory.set(folder, { stored: { folder, name: opened.manifest.name, bytes: opened.manifest.totalBytes, imported: Date.now() }, loaded, urls });
  return loaded;
}

export async function cancelImport() { if (native()) await call('cancelImport').catch(() => undefined); }

export async function listShows(): Promise<StoredShow[]> {
  const inMemory = [...memory.values()].map((m) => m.stored);
  if (!native()) return inMemory;
  const r = await call<{ shows: StoredShow[] }>('list').catch(() => ({ shows: [] }));
  return [...(r.shows ?? []), ...inMemory.filter((m) => !(r.shows ?? []).some((s) => s.folder === m.folder))];
}

export async function readShow(folder: string): Promise<LoadedShow> {
  if (!native() || memory.has(folder)) {
    const m = memory.get(folder);
    if (!m) throw new Error('This show is no longer on this iPad. Open the show file again.');
    return m.loaded;
  }
  const r = await call<{ folder: string; manifest: string; show: string; report: string }>('read', { folder });
  return { folder: r.folder, ...parseShowTexts(r.manifest, r.show, r.report || null) };
}

export async function removeShow(folder: string) {
  if (!native() || memory.has(folder)) { memory.get(folder)?.urls.forEach((u) => URL.revokeObjectURL(u)); memory.delete(folder); return; }
  await call('remove', { folder });
}

/** Settings → Interface size: the page zoomed with CSS, in the app and in a browser. */
export async function setInterfaceScale(scale: number) {
  // CSS zoom lays the page out again at the new size (WKWebView's pageZoom on iPad scales the page
  // without laying it out again, so the right side runs off the screen).
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('zoom', scale === 1 ? '' : String(scale));
  root.style.setProperty('--zf', String(containerUnitFix()));
}

/**
 * Under CSS zoom, Chrome resolves container units (cqw) in the zoomed element's own pixels; WebKit
 * resolves them before the zoom and so draws them zoom times too large. Measured here, not guessed:
 * the Pro workspace multiplies its cqw / cqh sizes by this (1 where nothing needs fixing).
 */
function containerUnitFix(): number {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:10px;container-type:size;visibility:hidden;pointer-events:none';
  const units = document.createElement('div');
  units.style.cssText = 'width:100cqw;height:1px';
  const percent = document.createElement('div');
  percent.style.cssText = 'width:100%;height:1px';
  box.append(units, percent);
  document.body.append(box);
  const ratio = units.getBoundingClientRect().width / Math.max(1, percent.getBoundingClientRect().width);
  box.remove();
  return Number.isFinite(ratio) && ratio > 0 && Math.abs(ratio - 1) > 0.01 ? Math.round((1 / ratio) * 1000) / 1000 : 1;
}

/** Settings → Screen → Status bar (the app only; a browser has none to hide). */
export async function setStatusBarHidden(hidden: boolean) {
  if (native()) await call('statusBar', { hidden }).catch(() => undefined);
}

/** Apple Pencil double-tap or squeeze (the app only). */
export async function onPencil(cb: (kind: 'tap' | 'squeeze') => void): Promise<() => void> {
  if (!native()) return () => {};
  const handle = await listen('pencil', (d: { kind?: string }) => cb(d?.kind === 'squeeze' ? 'squeeze' : 'tap'));
  return () => handle.remove();
}

/** Settings → Orientation lock (the native window follows; in a browser nothing to do). */
export async function setOrientationLock(lock: 'any' | 'landscape' | 'portrait'): Promise<boolean> {
  if (!native()) return true;
  const r = await call<{ applied?: boolean }>('orientation', { lock }).catch(() => ({ applied: true }));
  return r.applied !== false;
}

/** Debug builds: an action asked for at launch (`-GhostDebug paint-sample`), or ''. */
export async function debugAction(): Promise<string> {
  if (!native()) return '';
  const r = await call<{ action?: string }>('debugAction').catch(() => ({ action: '' }));
  return r.action ?? '';
}
