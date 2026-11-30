/**
 * PowerPoint in. A .pptx is a zip of XML: the theme (colors and typefaces),
 * the slide size, and each slide's shapes (placeholders for the title and
 * text, free text boxes, pictures) with the speaker notes beside them.
 *
 * Two uses:
 *   - its look: the theme's colors and typefaces become a deck theme, so a
 *     company's own template carries over ("Match a PowerPoint");
 *   - the whole deck: every slide, its words where they were, its pictures,
 *     its notes, as a deck that can then be made better here.
 *
 * Charts, tables, SmartArt and animations are not read; their slides keep
 * what text they have.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { brandTheme, contrastRatio, luminance, mixHex } from './deckBrand';
import { createDeck } from './deckLayouts';
import { normalizeDeck } from './deckNormalize';
import { tidyRows } from './deckTable';
import {
  newDeckId,
  type DeckElement,
  type DeckFont,
  type DeckLayoutId,
  type DeckRect,
  type DeckSlide,
  type DeckTextRole,
  type DeckTheme,
  type PresentationDeck,
} from './deckTypes';

const EMU_PER_PT = 12700;

export interface PptxText {
  role: DeckTextRole;
  /** Paragraphs, in order. */
  lines: string[];
  rect: DeckRect | null;
  /** Point size of its first run, when it says. */
  sizePt: number | null;
  align: 'left' | 'center' | 'right' | null;
  /** Its own color, when it sets one. */
  color: string | null;
}

export interface PptxPicture { rect: DeckRect | null; src: string }

export interface PptxSlide {
  texts: PptxText[];
  pictures: PptxPicture[];
  /** Tables: their place and their cells' words. */
  tables: { rect: DeckRect | null; rows: string[][] }[];
  notes: string;
  /** A solid fill the slide sets for itself. */
  background: string | null;
}

export interface PptxTheme {
  colors: Record<string, string>;
  majorFont: string;
  minorFont: string;
}

export interface PptxContent {
  /** Slide size in EMU. */
  width: number;
  height: number;
  theme: PptxTheme;
  slides: PptxSlide[];
}

// ── XML by hand (the files are machine written and regular) ─────────────

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Each element named `tag` (with its contents), outermost only for nesting of the same name. */
function blocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<${tag}[\\s>/]`, 'g');
  const close = `</${tag}>`;
  let m: RegExpExecArray | null;
  while ((m = open.exec(xml))) {
    const start = m.index;
    const tagEnd = xml.indexOf('>', start);
    if (tagEnd < 0) break;
    if (xml[tagEnd - 1] === '/') { out.push(xml.slice(start, tagEnd + 1)); continue; }
    // Find the matching close, counting nested opens of the same tag.
    let depth = 1;
    let i = tagEnd + 1;
    const inner = new RegExp(`<${tag}[\\s>/]|${close.replace('/', '\\/')}`, 'g');
    inner.lastIndex = i;
    let n: RegExpExecArray | null;
    let end = -1;
    while ((n = inner.exec(xml))) {
      if (n[0] === close) { depth -= 1; if (depth === 0) { end = n.index + close.length; break; } }
      else {
        const e = xml.indexOf('>', n.index);
        if (xml[e - 1] !== '/') depth += 1;
      }
    }
    if (end < 0) break;
    out.push(xml.slice(start, end));
    open.lastIndex = end;
    i = end;
  }
  return out;
}

function first(xml: string, tag: string): string {
  return blocks(xml, tag)[0] ?? '';
}

function relsOf(xml: string): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  for (const r of xml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = attr(r, 'Id');
    const target = attr(r, 'Target');
    if (id && target) map.set(id, { target, type: attr(r, 'Type') ?? '' });
  }
  return map;
}

/** A relationship target ("../media/image1.png") as a path in the zip. */
function resolve(fromDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = fromDir.split('/').filter(Boolean);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

function colorOf(xml: string, theme: Record<string, string>): string | null {
  const srgb = /<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(xml);
  if (srgb) return `#${srgb[1].toLowerCase()}`;
  const sys = /<a:sysClr\b[^>]*lastClr="([0-9A-Fa-f]{6})"/.exec(xml);
  if (sys) return `#${sys[1].toLowerCase()}`;
  const scheme = /<a:schemeClr\b[^>]*val="(\w+)"/.exec(xml);
  if (scheme) {
    const key = ({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' } as Record<string, string>)[scheme[1]] ?? scheme[1];
    return theme[key] ?? null;
  }
  return null;
}

function readTheme(xml: string): PptxTheme {
  const colors: Record<string, string> = {};
  const scheme = first(xml, 'a:clrScheme');
  for (const key of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']) {
    const block = first(scheme, `a:${key}`);
    const c = block ? colorOf(block, {}) : null;
    if (c) colors[key] = c;
  }
  const latin = (tag: string) => attr(/<a:latin\b[^>]*>/.exec(first(xml, tag))?.[0] ?? '', 'typeface') ?? '';
  return { colors, majorFont: latin('a:majorFont'), minorFont: latin('a:minorFont') };
}

function rectOf(xml: string, w: number, h: number): DeckRect | null {
  const xfrm = first(xml, 'a:xfrm');
  const off = /<a:off\b[^>]*>/.exec(xfrm)?.[0];
  const ext = /<a:ext\b[^>]*>/.exec(xfrm)?.[0];
  if (!off || !ext) return null;
  const x = Number(attr(off, 'x')), y = Number(attr(off, 'y'));
  const cx = Number(attr(ext, 'cx')), cy = Number(attr(ext, 'cy'));
  if (![x, y, cx, cy].every(Number.isFinite) || cx <= 0 || cy <= 0) return null;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const rx = clamp(x / w), ry = clamp(y / h);
  return { x: rx, y: ry, w: Math.max(0.02, Math.min(1 - rx, cx / w)), h: Math.max(0.02, Math.min(1 - ry, cy / h)) };
}

/**
 * Each paragraph's text. With marks, words bold or italic among plain ones
 * keep it, as **bold** and *italic* (a paragraph all in bold is just bold).
 */
function paragraphs(txBody: string, marks = false): string[] {
  return blocks(txBody, 'a:p')
    .map((p) => {
      const runs: { text: string; b: boolean; i: boolean }[] = [];
      for (const piece of p.match(/<a:r>[\s\S]*?<\/a:r>|<a:r\s[\s\S]*?<\/a:r>|<a:fld\b[\s\S]*?<\/a:fld>|<a:br\b[^>]*\/>/g) ?? []) {
        if (piece.startsWith('<a:br')) { runs.push({ text: ' ', b: false, i: false }); continue; }
        const text = (piece.match(/<a:t>[\s\S]*?<\/a:t>/g) ?? []).map((t) => unescapeXml(t.slice(5, -6))).join('');
        const rPr = /<a:rPr\b[^>]*>/.exec(piece)?.[0] ?? '';
        runs.push({ text, b: /\sb="1"/.test(rPr), i: /\si="1"/.test(rPr) });
      }
      const words = runs.filter((r) => r.text.trim());
      const someB = marks && words.some((r) => r.b) && !words.every((r) => r.b);
      const someI = marks && words.some((r) => r.i) && !words.every((r) => r.i);
      return runs
        .map((r) => {
          let t = r.text.replace(/\s+/g, ' ');
          const core = t.trim();
          if (!core || !(someB && r.b) && !(someI && r.i)) return t;
          const lead = t.slice(0, t.indexOf(core)), tail = t.slice(t.indexOf(core) + core.length);
          let wrapped = core;
          if (someI && r.i) wrapped = `*${wrapped}*`;
          if (someB && r.b) wrapped = `**${wrapped}**`;
          return lead + wrapped + tail;
        })
        .join('').replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean);
}

function roleOf(ph: string | null, lines: string[]): DeckTextRole {
  if (ph === 'title' || ph === 'ctrTitle') return 'title';
  if (ph === 'subTitle') return 'subtitle';
  if (ph === 'body' || ph === 'obj' || ph === null) return lines.length > 1 ? 'bullets' : 'body';
  return 'caption';
}

function bytesToDataUrl(bytes: Uint8Array, name: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const mime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' } as Record<string, string>)[ext];
  if (!mime) return null;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

/** Read a .pptx. Throws when it is not one. */
export function readPptx(bytes: Uint8Array, options: { pictures?: boolean } = {}): PptxContent {
  const files = unzipSync(bytes, {
    filter: (f) => f.name.endsWith('.xml') || f.name.endsWith('.rels') || (options.pictures !== false && f.name.startsWith('ppt/media/')),
  });
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  const presentation = read('ppt/presentation.xml');
  if (!presentation) throw new Error('That file is not a PowerPoint presentation (.pptx).');
  const size = /<p:sldSz\b[^>]*>/.exec(presentation)?.[0] ?? '';
  const width = Number(attr(size, 'cx')) || 12192000;
  const height = Number(attr(size, 'cy')) || 6858000;
  const presRels = relsOf(read('ppt/_rels/presentation.xml.rels'));
  const themeRel = [...presRels.values()].find((r) => r.type.endsWith('/theme'));
  const theme = readTheme(read(themeRel ? resolve('ppt', themeRel.target) : 'ppt/theme/theme1.xml'));

  const slideIds = (first(presentation, 'p:sldIdLst').match(/<p:sldId\b[^>]*>/g) ?? []).map((t) => attr(t, 'r:id')).filter((x): x is string => !!x);
  const slides: PptxSlide[] = [];
  for (const rid of slideIds) {
    const rel = presRels.get(rid);
    if (!rel) continue;
    const path = resolve('ppt', rel.target);
    const xml = read(path);
    if (!xml) continue;
    const dir = path.slice(0, path.lastIndexOf('/'));
    const rels = relsOf(read(`${dir}/_rels/${path.slice(dir.length + 1)}.rels`));
    const tree = first(xml, 'p:spTree');
    const texts: PptxText[] = [];
    for (const sp of blocks(tree, 'p:sp')) {
      const body = first(sp, 'p:txBody');
      const lines = body ? paragraphs(body, true) : [];
      if (!lines.length) continue;
      const phTag = /<p:ph\b[^>]*>/.exec(sp)?.[0] ?? null;
      const ph = phTag ? (attr(phTag, 'type') ?? 'body') : null;
      if (ph === 'sldNum' || ph === 'dt' || ph === 'ftr') continue;
      const sz = /<a:rPr\b[^>]*\ssz="(\d+)"/.exec(body)?.[1];
      const algn = /<a:pPr\b[^>]*\salgn="(\w+)"/.exec(body)?.[1];
      const rPr = first(body, 'a:rPr');
      texts.push({
        role: roleOf(ph, lines),
        lines,
        rect: rectOf(first(sp, 'p:spPr'), width, height),
        sizePt: sz ? Number(sz) / 100 : null,
        align: algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'l' ? 'left' : null,
        color: rPr ? colorOf(first(rPr, 'a:solidFill'), theme.colors) : null,
      });
    }
    const pictures: PptxPicture[] = [];
    for (const pic of blocks(tree, 'p:pic')) {
      const embed = /<a:blip\b[^>]*r:embed="([^"]+)"/.exec(pic)?.[1];
      const target = embed ? rels.get(embed) : null;
      if (!target) continue;
      const media = resolve(dir, target.target);
      const data = files[media];
      const src = data ? bytesToDataUrl(data, media) : null;
      if (src) pictures.push({ rect: rectOf(first(pic, 'p:spPr'), width, height), src });
    }
    const tables: PptxSlide['tables'] = [];
    for (const frame of blocks(tree, 'p:graphicFrame')) {
      const tbl = first(frame, 'a:tbl');
      if (!tbl) continue;
      const rows = blocks(tbl, 'a:tr').map((tr) => blocks(tr, 'a:tc').map((tc) => paragraphs(first(tc, 'a:txBody'), true).join(' ')));
      const tidy = tidyRows(rows);
      if (tidy.length) tables.push({ rect: rectOf(first(frame, 'p:xfrm').replace(/p:xfrm/g, 'a:xfrm'), width, height), rows: tidy });
    }
    const notesRel = [...rels.values()].find((r) => r.type.endsWith('/notesSlide'));
    let notes = '';
    if (notesRel) {
      const nx = read(resolve(dir, notesRel.target));
      notes = blocks(first(nx, 'p:spTree'), 'p:sp')
        .filter((sp) => /<p:ph\b[^>]*type="body"/.test(sp))
        .map((sp) => paragraphs(first(sp, 'p:txBody')).join('\n'))
        .join('\n').trim();
    }
    const bg = first(xml, 'p:bg');
    slides.push({ texts, pictures, tables, notes, background: bg ? colorOf(first(bg, 'a:solidFill'), theme.colors) : null });
  }
  if (!slides.length) throw new Error('No slides were found in that presentation.');
  return { width, height, theme, slides };
}

// ── Into Stage Presenter ─────────────────────────────────────────────────

/** The nearest of the bundled typefaces to a PowerPoint font name. */
export function nearestFont(name: string, fallback: DeckFont): DeckFont {
  const n = name.toLowerCase();
  if (!n) return fallback;
  if (/mono|consol|courier|code/.test(n)) return 'mono';
  if (/condensed|narrow|bahnschrift|oswald|saira|din/.test(n)) return 'condensed';
  if (/times|georgia|garamond|cambria|serif|playfair|merriweather|baskerville|palatino|book|minion|caslon|didot|bodoni/.test(n) && !/sans/.test(n)) return 'serif';
  if (/grotesk|helvetica|arial|neue/.test(n)) return 'grotesk';
  if (/montserrat|poppins|gotham|futura|avenir|century gothic|outfit/.test(n)) return 'outfit';
  if (/inter|segoe|roboto|calibri|aptos|open sans|lato|source sans|noto sans|geist/.test(n)) return 'sans';
  if (/manrope|nunito|raleway/.test(n)) return 'manrope';
  return fallback;
}

/**
 * The PowerPoint's look as a deck theme: its own background and text
 * colors, its first two accents, its typefaces.
 */
export function pptxTheme(base: DeckTheme, content: PptxContent): DeckTheme {
  const c = content.theme.colors;
  // The slides' own fill when most set one, else the theme's light/dark pair.
  const fills = content.slides.map((s) => s.background).filter((x): x is string => !!x);
  const background = fills.length > content.slides.length / 2 ? fills[0] : (c.lt1 ?? '#ffffff');
  const dark = luminance(background) < 0.4;
  let ink = dark ? (c.lt1 && luminance(c.lt1) > 0.6 ? c.lt1 : '#f5f3ef') : (c.dk1 ?? '#121318');
  if (contrastRatio(ink, background) < 4.5) ink = dark ? '#f5f3ef' : '#121318';
  const accents = ['accent1', 'accent2', 'accent3', 'accent4'].map((k) => c[k]).filter((x): x is string => !!x);
  const themed = accents.length ? brandTheme(base, accents.slice(0, 2), dark ? 'dark' : 'light') : base;
  return {
    ...themed,
    id: 'pptx',
    name: 'From PowerPoint',
    background,
    ink,
    inkMuted: mixHex(ink, background, 0.42),
    displayFont: nearestFont(content.theme.majorFont, base.displayFont),
    bodyFont: nearestFont(content.theme.minorFont || content.theme.majorFont, base.bodyFont),
  };
}

const DEFAULT_RECTS: Record<DeckTextRole, DeckRect> = {
  title: { x: 0.08, y: 0.08, w: 0.84, h: 0.16 },
  subtitle: { x: 0.08, y: 0.56, w: 0.84, h: 0.12 },
  body: { x: 0.08, y: 0.3, w: 0.84, h: 0.58 },
  bullets: { x: 0.08, y: 0.3, w: 0.84, h: 0.58 },
  quote: { x: 0.1, y: 0.25, w: 0.8, h: 0.5 },
  caption: { x: 0.08, y: 0.88, w: 0.84, h: 0.06 },
};

function layoutFor(slide: PptxSlide, index: number): DeckLayoutId {
  const roles = slide.texts.map((t) => t.role);
  const hasTitle = roles.includes('title');
  const words = slide.texts.filter((t) => t.role !== 'title').reduce((n, t) => n + t.lines.length, 0);
  if (slide.pictures.length && !slide.texts.length) return 'image-full';
  if (slide.pictures.length) return 'image-left';
  if (index === 0 || (hasTitle && roles.includes('subtitle') && words <= 2)) return 'title';
  if (hasTitle && words === 0) return 'section';
  if (roles.includes('bullets')) return 'bullets';
  return hasTitle ? 'statement' : 'blank';
}

/**
 * The whole presentation as a deck: every slide's words where they were (at
 * their size), its pictures, its notes. The theme is the PowerPoint's own
 * unless another is given.
 */
export function deckFromPptx(content: PptxContent, base: DeckTheme, options: { name?: string; theme?: DeckTheme } = {}): PresentationDeck {
  const aspect = { width: 1920, height: Math.round(1920 * content.height / content.width) };
  const theme = options.theme ?? pptxTheme(base, content);
  const slideHeightPt = content.height / EMU_PER_PT;
  const slides: DeckSlide[] = content.slides.map((s, i) => {
    const elements: DeckElement[] = [];
    for (const p of s.pictures) {
      elements.push({ id: newDeckId('el'), kind: 'image', src: p.src, fit: 'cover', radius: 0, motion: 'none', shade: 0, rect: p.rect ?? { x: 0, y: 0, w: 1, h: 1 }, build: 0, entrance: 'fade' });
    }
    for (const t of s.tables) {
      elements.push({ id: newDeckId('el'), kind: 'table', rows: t.rows, header: true, firstColumn: false, striped: false, lines: 'rows', rect: t.rect ?? { x: 0.08, y: 0.25, w: 0.84, h: 0.6 }, build: 0, entrance: 'rise' });
    }
    for (const t of s.texts) {
      // Point size as percent of the slide's height, as the deck measures text.
      const size = t.sizePt ? Math.max(1, Math.min(40, (t.sizePt / slideHeightPt) * 100)) : undefined;
      elements.push({
        id: newDeckId('el'),
        kind: 'text',
        role: t.role,
        text: t.lines.join('\n'),
        align: t.align ?? (t.role === 'title' && i === 0 ? 'center' : 'left'),
        rect: t.rect ?? DEFAULT_RECTS[t.role],
        ...(size ? { size: Math.round(size * 10) / 10 } : {}),
        build: 0,
        entrance: t.role === 'title' ? 'mask' : t.role === 'bullets' ? 'slide-left' : 'rise',
      });
    }
    return {
      id: newDeckId('slide'),
      layout: layoutFor(s, i),
      notes: s.notes,
      ...(s.background && !options.theme ? { background: s.background } : {}),
      elements,
    };
  });
  const name = options.name?.trim() || content.slides[0]?.texts.find((t) => t.role === 'title')?.lines.join(' ') || 'Presentation';
  // Through the normalizer, like every deck from outside.
  return normalizeDeck({ ...createDeck(name.slice(0, 120), aspect), theme, slides }).deck;
}
