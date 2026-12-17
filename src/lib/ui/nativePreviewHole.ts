/**
 * The editor window is transparent so the native preview (a native view
 * placed under it) shows through the canvas. Panels paint their own
 * backgrounds, but any gap between them (padding, card spacing, rounded
 * corners) would otherwise show the apps behind the window. A solid backdrop
 * behind the whole UI (`.native-backdrop` in App.svelte) covers every such
 * gap and leaves a hole only where the native preview is actually attached.
 */
export interface NativePreviewHole {
  x: number;
  y: number;
  width: number;
  height: number;
}

let last = '';

/** The rect (window CSS pixels) the native preview occupies, or null when none is attached. */
export function setNativePreviewHole(hole: NativePreviewHole | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const sig = hole ? `${hole.x},${hole.y},${hole.width},${hole.height}` : '';
  if (sig === last) return;
  last = sig;
  if (!hole || hole.width <= 0 || hole.height <= 0) {
    root.classList.remove('native-preview-hole');
    return;
  }
  root.style.setProperty('--native-hole-x', `${hole.x}px`);
  root.style.setProperty('--native-hole-y', `${hole.y}px`);
  root.style.setProperty('--native-hole-w', `${hole.width}px`);
  root.style.setProperty('--native-hole-h', `${hole.height}px`);
  root.classList.add('native-preview-hole');
}
