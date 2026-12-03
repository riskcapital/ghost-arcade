/**
 * Fonts that ship with the app (public/fonts, declared in theming/fonts.css
 * and studio-skin.css). They work on every computer, so the font menus offer
 * them first, grouped by feel.
 *
 * Text is rasterized with Canvas 2D, which draws a fallback for a web font
 * that has not loaded yet and does not redraw when it arrives. So a bundled
 * family is loaded before first use, and `fontLoadEpoch()` moves on when one
 * arrives: the text atlases and caches include it, so they redraw.
 */

export interface FontGroup { label: string; fonts: readonly string[] }

export const BUNDLED_FONT_GROUPS: readonly FontGroup[] = [
  { label: 'Clean sans', fonts: ['Geist', 'Satoshi', 'Switzer', 'General Sans', 'Manrope', 'Outfit', 'Sora'] },
  { label: 'Display', fonts: ['Cabinet Grotesk', 'Space Grotesk', 'Saira'] },
  { label: 'Futuristic', fonts: ['Chakra Petch', 'Genos'] },
  { label: 'Mono', fonts: ['Geist Mono'] },
];

export const BUNDLED_FONTS: readonly string[] = BUNDLED_FONT_GROUPS.flatMap((g) => g.fonts);

const bundled = new Set(BUNDLED_FONTS);
export function isBundledFont(family: string | null | undefined): boolean {
  return !!family && bundled.has(family.trim());
}

let epoch = 0;
const pending = new Set<string>();
const listeners = new Set<() => void>();

/** Moves on each time a bundled font finishes loading. */
export function fontLoadEpoch(): number {
  return epoch;
}

/** Call when text needs redrawing because a font arrived. Returns an unsubscribe. */
export function onFontLoaded(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * Make sure a bundled family is loaded (all weights in its file). Returns
 * true when it is ready now; otherwise starts the load and returns false.
 */
export function ensureFontLoaded(family: string | null | undefined, weight: string | number = 400, style = 'normal'): boolean {
  if (!isBundledFont(family) || typeof document === 'undefined' || !document.fonts) return true;
  const name = family!.trim();
  const spec = `${style} ${weight} 40px "${name}"`;
  try {
    if (document.fonts.check(spec)) return true;
  } catch {
    return true;
  }
  if (pending.has(spec)) return false;
  pending.add(spec);
  void document.fonts.load(spec).then(() => {
    pending.delete(spec);
    epoch++;
    for (const cb of listeners) {
      try { cb(); } catch { /* a listener's own problem */ }
    }
  }, () => { pending.delete(spec); });
  return false;
}

// ── Font files brought in by the user ─────────────────────────────────────
const registered = new Map<string, string>(); // family -> src it was loaded from

/**
 * Load a font file under its family name so text can use it. Safe to call
 * every frame: a family already loaded from the same file is left alone.
 * Returns true when it is ready.
 */
export function ensureFontFile(file: { family: string; src: string } | null | undefined): boolean {
  if (!file?.family || !file.src || typeof document === 'undefined' || typeof FontFace === 'undefined') return true;
  const done = registered.get(file.family);
  if (done === file.src) return true;
  if (done === `loading:${file.src}`) return false;
  registered.set(file.family, `loading:${file.src}`);
  const face = new FontFace(file.family, `url("${file.src.replace(/"/g, '%22')}")`);
  void face.load().then((loaded) => {
    document.fonts.add(loaded);
    registered.set(file.family, file.src);
    epoch++;
    for (const cb of listeners) {
      try { cb(); } catch { /* a listener's own problem */ }
    }
  }, (err) => {
    registered.delete(file.family);
    console.warn(`[Text] font file for "${file.family}" did not load:`, err);
  });
  return false;
}

/** A family name from a font file's name: "Acme-Bold.otf" -> "Acme-Bold". */
export function fontFamilyFromFileName(name: string): string {
  return name.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').replace(/[_]+/g, ' ').trim() || 'Custom font';
}
