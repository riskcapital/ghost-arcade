/**
 * A brand from a logo: its main colors, and a deck theme built on them that
 * stays readable (dark or light), so nobody has to pick hex codes.
 */
import type { DeckTheme } from './deckTypes';

type RGB = [number, number, number];

export function hexToRgb255(hex: string): RGB {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6) || '000000', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

export function mixHex(a: string, b: string, k: number): string {
  const x = hexToRgb255(a);
  const y = hexToRgb255(b);
  return rgbToHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * k) as RGB);
}

function hsl([r, g, b]: RGB): { h: number; s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h /= 6;
  return { h, s, l };
}

function fromHsl(h: number, s: number, l: number): RGB {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

/** WCAG relative luminance, 0..1. */
export function luminance(hex: string): number {
  const c = hexToRgb255(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** WCAG contrast ratio between two colors, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * The main colors in an image's pixels (RGBA), most brand-like first:
 * common and saturated. Near-white, near-black, grey and see-through pixels
 * are left out (logos sit on them); a logo that is only grey gives its greys.
 */
export function paletteFromPixels(data: ArrayLike<number>, max = 5): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  const greys = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const { s, l } = hsl([r, g, b]);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const into = s < 0.18 || l < 0.08 || l > 0.93 ? greys : buckets;
    if (into === greys && (l < 0.04 || l > 0.97)) continue;
    const e = into.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b;
    into.set(key, e);
  }
  const rank = (m: typeof buckets, colored: boolean) => [...m.values()]
    .map((e) => {
      const c: RGB = [e.r / e.n, e.g / e.n, e.b / e.n];
      return { hex: rgbToHex(c), score: e.n * (colored ? 0.25 + hsl(c).s : 1) };
    })
    .sort((a, b) => b.score - a.score);
  const ranked = buckets.size ? rank(buckets, true) : rank(greys, false);
  const out: string[] = [];
  for (const c of ranked) {
    const rgb = hexToRgb255(c.hex);
    if (out.some((o) => { const p = hexToRgb255(o); return Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) < 60; })) continue;
    out.push(c.hex);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The colors written in an SVG (fill, stroke, gradient stops), most used
 * first: a vector logo's exact brand colors. Greys, white and black are left
 * out unless there is nothing else.
 */
export function paletteFromSvg(svg: string, max = 5): string[] {
  const counts = new Map<string, number>();
  const add = (hex: string) => counts.set(hex, (counts.get(hex) ?? 0) + 1);
  const text = String(svg ?? '');
  for (const m of text.matchAll(/(?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]+\))/gi)) {
    const v = m[1];
    if (v.startsWith('#')) {
      let h = v.slice(1);
      if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
      add(`#${h.slice(0, 6).toLowerCase()}`);
    } else {
      const n = v.match(/[\d.]+/g)?.map(Number) ?? [];
      if (n.length >= 3) add(rgbToHex([n[0], n[1], n[2]]));
    }
  }
  const all = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  const colored = all.filter((hex) => { const { s, l } = hsl(hexToRgb255(hex)); return s >= 0.18 && l > 0.08 && l < 0.93; });
  return (colored.length ? colored : all).slice(0, max);
}

/** The pixels of a picture (a data URL), small: enough for its colors. */
export async function imagePixels(src: string, size = 72): Promise<Uint8ClampedArray | null> {
  if (typeof document === 'undefined') return null;
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { return null; }
  const scale = Math.min(1, size / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return g.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** A second brand color when the logo has only one: the first, turned round the color wheel. */
function partner(hex: string): string {
  const { h, s, l } = hsl(hexToRgb255(hex));
  return rgbToHex(fromHsl((h + 0.11) % 1, Math.max(0.45, s), Math.min(0.68, Math.max(0.45, l))));
}

/** A color moved lighter or darker until it reads on a background. */
function readableOn(color: string, background: string, min: number): string {
  let c = color;
  const dark = luminance(background) < 0.4;
  for (let i = 0; i < 12 && contrastRatio(c, background) < min; i++) c = mixHex(c, dark ? '#ffffff' : '#000000', 0.15);
  return c;
}

export type BrandMode = 'dark' | 'light';

/**
 * A theme in the brand's colors on a base theme (its typefaces and
 * background): a deep or a pale fill tinted toward the brand, text that
 * reads on it, and the brand colors made readable on that fill.
 */
export function brandTheme(base: DeckTheme, colors: string[], mode: BrandMode): DeckTheme {
  const first = colors[0] ?? base.accent;
  const second = colors[1] && contrastRatio(colors[1], first) > 1.4 ? colors[1] : partner(first);
  const background = mode === 'dark' ? mixHex('#05060a', first, 0.07) : mixHex('#fbfaf7', first, 0.035);
  const ink = mode === 'dark' ? '#f5f3ef' : '#121318';
  return {
    ...base,
    id: 'brand',
    name: 'Your brand',
    background,
    ink,
    inkMuted: mixHex(ink, background, 0.42),
    accent: readableOn(first, background, 3),
    accent2: readableOn(second, background, 2),
    ...(base.backdrop ? { backdrop: { ...base.backdrop, intensity: mode === 'light' ? Math.min(base.backdrop.intensity, 0.4) : base.backdrop.intensity } } : {}),
  };
}
