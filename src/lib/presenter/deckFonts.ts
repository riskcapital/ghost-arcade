/**
 * Typefaces a deck can use: the ones bundled with the app (public/fonts).
 *
 * The page a deck plays in runs in its own origin (and the editor preview in
 * a sandboxed frame), so it cannot load the app's font files. The deck page
 * carries the two faces it uses as data, which also means a deck looks the
 * same on another computer and in Render to video. Until the files have been
 * read, the page falls back to similar system faces.
 */
import type { DeckFont } from './deckTypes';

export interface DeckFontInfo {
  id: DeckFont;
  name: string;
  family: string;
  /** File in public/fonts, a variable font covering every weight. */
  file?: string;
  fallback: string;
}

const SANS = '"Segoe UI", "Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';

export const DECK_FONTS: readonly DeckFontInfo[] = [
  { id: 'sans', name: 'Geist', family: 'Deck Geist', file: 'geist.woff2', fallback: SANS },
  { id: 'satoshi', name: 'Satoshi', family: 'Deck Satoshi', file: 'satoshi.woff2', fallback: SANS },
  { id: 'cabinet', name: 'Cabinet Grotesk', family: 'Deck Cabinet', file: 'cabinet-grotesk.woff2', fallback: SANS },
  { id: 'general', name: 'General Sans', family: 'Deck General', file: 'general-sans.woff2', fallback: SANS },
  { id: 'switzer', name: 'Switzer', family: 'Deck Switzer', file: 'switzer.woff2', fallback: SANS },
  { id: 'sora', name: 'Sora', family: 'Deck Sora', file: 'sora.woff2', fallback: SANS },
  { id: 'grotesk', name: 'Space Grotesk', family: 'Deck Space Grotesk', file: 'space-grotesk.woff2', fallback: SANS },
  { id: 'outfit', name: 'Outfit', family: 'Deck Outfit', file: 'outfit.woff2', fallback: SANS },
  { id: 'manrope', name: 'Manrope', family: 'Deck Manrope', file: 'manrope.woff2', fallback: SANS },
  { id: 'condensed', name: 'Saira', family: 'Deck Saira', file: 'saira.woff2', fallback: '"Bahnschrift Condensed", "Arial Narrow", sans-serif' },
  { id: 'mono', name: 'Geist Mono', family: 'Deck Geist Mono', file: 'geist-mono.woff2', fallback: '"SF Mono", Menlo, Consolas, monospace' },
  { id: 'serif', name: 'Serif', family: 'Deck Serif', fallback: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
];

export const DECK_FONT_IDS: readonly DeckFont[] = DECK_FONTS.map((f) => f.id);

export function deckFont(id: string | undefined): DeckFontInfo {
  return DECK_FONTS.find((f) => f.id === id) ?? DECK_FONTS[0];
}

/** The CSS font-family value for a face. */
export function deckFontStack(id: string | undefined): string {
  const f = deckFont(id);
  return f.file ? `"${f.family}", ${f.fallback}` : f.fallback;
}

const fontData = new Map<string, string>();
let loading: Promise<void> | null = null;

/** Read the bundled font files once. Safe to call any number of times. */
export function loadDeckFonts(): Promise<void> {
  if (loading) return loading;
  if (typeof fetch === 'undefined' || typeof window === 'undefined') return Promise.resolve();
  loading = Promise.all(DECK_FONTS.filter((f) => f.file).map(async (f) => {
    try {
      // Relative to the page: the packaged app loads from file://, where
      // '/fonts/...' would mean the root of the disk.
      const res = await fetch(new URL(`./fonts/${f.file}`, document.baseURI).toString());
      if (!res.ok) return;
      const bytes = new Uint8Array(await res.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      fontData.set(f.id, `data:font/woff2;base64,${btoa(binary)}`);
    } catch {
      // The page falls back to system faces.
    }
  })).then(() => undefined);
  return loading;
}

export function deckFontsLoaded(): boolean {
  return fontData.size > 0;
}

/** @font-face rules for the faces a deck uses (only those already read). */
export function deckFontFaces(ids: Iterable<string>): string {
  const rules: string[] = [];
  for (const id of new Set(ids)) {
    const f = deckFont(id);
    const data = fontData.get(f.id);
    if (f.file && data) rules.push(`@font-face{font-family:"${f.family}";font-weight:100 900;font-style:normal;font-display:block;src:url(${data}) format("woff2")}`);
  }
  return rules.join('\n');
}
