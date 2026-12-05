/**
 * Decks out: three files people ask for.
 *
 *   - a web page: the deck's own page, one self-contained .html file with its
 *     typefaces, charts and moving backgrounds, stepped with the keyboard or a
 *     click (O for the overview, F for full screen). Plays in any browser;
 *   - a PDF: one page per slide, every build shown, over a still of its
 *     background, optionally with the speaker notes under each slide (a
 *     handout). The print layout is built here; the app prints it;
 *   - PowerPoint: editable text, pictures, native charts, the speaker notes,
 *     and each background as a still behind the slide.
 *
 * Live windows have nothing to show outside Ghost Arcade and are left out.
 */
import { buildDeckPage } from './deckPage';
import { richRuns } from './deckRich';
import { isNumberCell, numericColumns } from './deckTable';
import { iconPictureSvg } from './deckIcons';
import { deckStage, isMultiScreen, mainScreen } from './deckStage';
import { FOOTER_SKIPS } from './deckTypes';
import { deckSteps } from './deckSteps';
import { DECK_TEXT_SIZES, type DeckElement, type DeckFont, type PresentationDeck } from './deckTypes';

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The deck as one .html file that plays anywhere. */
/**
 * The deck as one web page. `videos` (by element id, as data: URLs) go
 * inside the page, so they play wherever it is opened.
 */
export function deckWebPage(deck: PresentationDeck, videos?: Map<string, string>): string {
  const steps = deckSteps(deck).map((s) => [s.slide, s.build]);
  const nav = `<script>(function () {
  var S = ${scriptJson(steps)}, i = 0, overview = false;
  function go(n) { i = Math.max(0, Math.min(S.length - 1, n)); window.postMessage({ ghostDeck: { slide: S[i][0], build: S[i][1] } }, '*'); }
  addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' || k === 'PageDown' || k === 'Enter') { go(i + 1); e.preventDefault(); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') { go(i - 1); e.preventDefault(); }
    else if (k === 'Home') go(0);
    else if (k === 'End') go(S.length - 1);
    else if (k === 'o' || k === 'O') { overview = !overview; window.postMessage({ ghostDeck: { overview: overview } }, '*'); }
    else if (k === 'f' || k === 'F') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }
  });
  addEventListener('click', function () { go(i + 1); });
  document.documentElement.style.background = '#000';
})();</script>`;
  const withVideos = videos?.size
    ? { ...deck, slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => (e.kind === 'video' && videos.has(e.id) ? { ...e, src: videos.get(e.id)! } : e)) })) }
    : deck;
  const page = buildDeckPage(withVideos);
  const titled = page.includes('<title>') ? page : page.replace('<head>', `<head><title>${escapeHtml(deck.name)}</title>`);
  return titled.includes('</body>') ? titled.replace('</body>', `${nav}</body>`) : titled + nav;
}

/** Page size of a PDF page in CSS pixels (a slide 1280 wide; notes add half again). */
export function printPageSize(deck: PresentationDeck, notes: boolean): { width: number; height: number; slideHeight: number } {
  const width = 1280;
  const slideHeight = Math.round(width * deck.aspect.height / deck.aspect.width);
  return { width, height: notes ? Math.round(slideHeight * 1.5) : slideHeight, slideHeight };
}

/**
 * The print layout: one page per slide, fully built, over its background
 * still. Its title becomes "ready" once every slide has drawn.
 */
export function deckPrintPage(deck: PresentationDeck, stills: (string | null)[], options: { notes?: boolean } = {}): string {
  const notes = !!options.notes;
  const { width, height, slideHeight } = printPageSize(deck, notes);
  const pages = deck.slides.map((slide, i) => {
    const page = buildDeckPage(deck, { thumbnail: { slide: i, image: stills[i] ?? null } });
    const fill = slide.background ?? deck.theme.background;
    const below = notes
      ? `<div class="n"><b>${i + 1}</b>${slide.notes.trim() ? escapeHtml(slide.notes.trim()).replace(/\n/g, '<br>') : '<i>No notes</i>'}</div>`
      : '';
    return `<section class="p"><iframe style="background:${escapeHtml(fill === 'transparent' ? '#000' : fill)}" srcdoc="${escapeHtml(page)}"></iframe>${below}</section>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>printing</title><style>
@page { size: ${width}px ${height}px; margin: 0 }
html, body { margin: 0; padding: 0; background: #fff }
.p { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; page-break-after: always; break-after: page }
.p:last-child { page-break-after: auto; break-after: auto }
.p iframe { display: block; width: ${width}px; height: ${slideHeight}px; border: 0 }
.n { box-sizing: border-box; height: ${height - slideHeight}px; padding: 28px 56px; font: 18px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif; color: #1a1a1a; white-space: normal; overflow: hidden }
.n b { display: inline-block; min-width: 40px; color: #888; font-weight: 600 }
.n i { color: #999 }
</style></head><body>
${pages}
<script>(function () {
  var frames = Array.prototype.slice.call(document.querySelectorAll('iframe')), left = frames.length;
  function done() { setTimeout(function () { document.title = 'ready'; }, 500); }
  if (!left) done();
  frames.forEach(function (f) { f.addEventListener('load', function () { if (--left === 0) done(); }); });
})();</script>
</body></html>`;
}

// ── PowerPoint ───────────────────────────────────────────────────────────

/** Typefaces PowerPoint will have: the deck's own are not installed on the viewer's computer. */
const PPT_FONTS: Record<DeckFont, string> = {
  sans: 'Aptos', satoshi: 'Aptos', cabinet: 'Aptos Display', general: 'Aptos', switzer: 'Aptos', sora: 'Aptos',
  grotesk: 'Arial', outfit: 'Century Gothic', manrope: 'Aptos', condensed: 'Arial Narrow', mono: 'Consolas', serif: 'Georgia',
};

function hex(color: string, fallback = '000000'): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color || '').trim());
  if (m) return m[1].toUpperCase();
  const short = /^#?([0-9a-f]{3})$/i.exec(String(color || '').trim());
  return short ? short[1].split('').map((c) => c + c).join('').toUpperCase() : fallback;
}

function formatNumber(v: number, decimals: number): string {
  return Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export interface PowerPointOptions {
  /** Each slide's background as a picture (data URL), or null for a plain fill. */
  stills?: (string | null)[];
  /** Pictures PowerPoint can read (PNG or JPEG), by element id; others are left out. */
  pictures?: Map<string, string>;
  /** Videos to put in the file, by element id: { data: 'video/mp4;base64,…', extn: 'mp4' }. Others show their name. */
  videos?: Map<string, { data: string; extn: string }>;
}

/** The deck as an editable PowerPoint file. */
export async function deckPowerPoint(deck: PresentationDeck, options: PowerPointOptions = {}): Promise<Uint8Array> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  const W = 13.333;
  const H = Math.round((W * deck.aspect.height / deck.aspect.width) * 1000) / 1000;
  pptx.defineLayout({ name: 'DECK', width: W, height: H });
  pptx.layout = 'DECK';
  pptx.title = deck.name;
  const t = deck.theme;
  const ink = hex(t.ink, 'FFFFFF');
  const muted = hex(t.inkMuted, ink);
  const accent = hex(t.accent, '5278FF');
  const accent2 = hex(t.accent2, accent);
  const display = PPT_FONTS[t.displayFont] ?? 'Aptos';
  const body = PPT_FONTS[t.bodyFont] ?? 'Aptos';
  // Percent of slide height to points.
  const pt = (percent: number) => Math.max(6, Math.round((percent / 100) * H * 72 * 10) / 10);
  // Styled words become runs of their own.
  const runsOf = (text: string, base: Record<string, unknown>) => richRuns(text).map((r) => ({
    text: r.text,
    options: { ...base, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.highlight ? { color: accent } : {}) } as Record<string, unknown>,
  }));

  deck.slides.forEach((slide, i) => {
    const s = pptx.addSlide();
    const fill = slide.background ?? t.background;
    const still = options.stills?.[i] ?? null;
    if (still) s.background = { data: still };
    else s.background = { color: fill === 'transparent' ? '000000' : hex(fill) };
    for (const el of slide.elements) addElement(s, el, fill);
    // The footer, along the bottom of the main screen.
    const f = deck.footer;
    if (f && !(f.skipTitles && FOOTER_SKIPS.includes(slide.layout))) {
      const fr = isMultiScreen(deck) ? mainScreen(deckStage(deck)).rect : { x: 0, y: 0, w: 1, h: 1 };
      const fb = { x: (fr.x + fr.w * 0.04) * W, y: (fr.y + fr.h * 0.93) * H, w: fr.w * 0.92 * W, h: fr.h * 0.05 * H };
      const common = { ...fb, fontFace: body, fontSize: pt(1.5), color: muted, valign: 'middle', margin: 0 } as const;
      if (f.text) s.addText(f.text, { ...common, align: 'left' });
      if (f.numbers) s.addText(String(i + 1), { ...common, align: 'right' });
    }
    if (slide.notes.trim()) s.addNotes(slide.notes.trim());
  });

  function box(el: DeckElement) {
    return { x: el.rect.x * W, y: el.rect.y * H, w: el.rect.w * W, h: el.rect.h * H };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function addElement(s: any, el: DeckElement, fill: string): void {
    if (el.kind === 'text') {
      const size = pt(el.size ?? DECK_TEXT_SIZES[el.role]);
      const display_ = el.role === 'title' || el.role === 'quote';
      const color = el.role === 'caption' ? accent : el.role === 'subtitle' ? muted : ink;
      const common = { ...box(el), fontFace: display_ ? display : body, fontSize: size, color, align: el.align, valign: el.role === 'title' && (el.rect.h > 0.3) ? 'middle' : 'top', margin: 0, fit: 'none' } as const;
      if (el.role === 'bullets') {
        const lines = el.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        s.addText(lines.flatMap((line) => {
          const runs = runsOf(line, {});
          runs[0].options = { ...runs[0].options, bullet: { indent: size * 0.9 }, paraSpaceAfter: size * 0.5 };
          runs[runs.length - 1].options = { ...runs[runs.length - 1].options, breakLine: true };
          return runs;
        }), common);
      } else {
        s.addText(runsOf(el.text, el.role === 'title' ? { bold: true } : {}), { ...common, bold: el.role === 'title', charSpacing: el.role === 'caption' ? 3 : 0 });
      }
    } else if (el.kind === 'kpi') {
      const size = pt(el.size ?? 18);
      const parts = [{ text: `${el.prefix}${formatNumber(el.value, el.decimals)}${el.suffix}`, options: { fontSize: size, bold: true, color: accent, fontFace: display, breakLine: true } }];
      if (el.label) parts.push({ text: el.label, options: { fontSize: pt(3.2), bold: false, color: muted, fontFace: body, breakLine: true } });
      if (el.delta) parts.push({ text: el.delta, options: { fontSize: pt(2.8), bold: true, color: accent, fontFace: body, breakLine: true } });
      s.addText(parts, { ...box(el), align: el.align, valign: 'middle', margin: 0 });
    } else if (el.kind === 'icon') {
      const paint = (name: string) => name === 'none' ? null : name === 'accent' ? accent : name === 'accent2' ? accent2 : name === 'ink' ? ink : name === 'muted' ? muted : hex(name, accent);
      const b = box(el);
      // Square, in the middle of its box, as on the slide.
      const side = Math.min(b.w, b.h);
      const sq = { x: b.x + (b.w - side) / 2, y: b.y + (b.h - side) / 2, w: side, h: side };
      let icon = sq;
      // What the icon sits on: light inside a filled icon is cut out in it.
      let surface = fill === 'transparent' ? '000000' : hex(fill);
      if (el.badge !== 'none') {
        const badgeFill = paint(el.badgeColor);
        const soft = el.badge === 'soft';
        s.addShape(el.badge === 'circle' ? pptx.ShapeType.ellipse : pptx.ShapeType.roundRect, {
          ...sq, fill: badgeFill ? { color: badgeFill, ...(soft ? { transparency: 84 } : {}) } : { type: 'none' }, line: { type: 'none' }, ...(el.badge !== 'circle' ? { rectRadius: 0.22 } : {}),
        });
        if (badgeFill && !soft) surface = badgeFill;
        const inner = side * 0.58;
        icon = { x: sq.x + (side - inner) / 2, y: sq.y + (side - inner) / 2, w: inner, h: inner };
      }
      const svg = iconPictureSvg(el, { accent: `#${accent}`, accent2: `#${accent2}`, ink: `#${ink}`, muted: `#${muted}`, surface: `#${surface}` });
      s.addImage({ data: `data:image/svg+xml;base64,${btoa(svg)}`, ...icon, altText: el.alt || el.name.replace(/-/g, ' ') });
    } else if (el.kind === 'table') {
      const size = pt(el.size ?? 2.6);
      const lineColor = muted;
      const numCols = numericColumns(el.rows, el.header, isNumberCell);
      const rows = el.rows.map((cells, ri) => cells.map((text, ci) => {
        const head = el.header && ri === 0;
        const bold = head || (el.firstColumn && ci === 0) || el.highlightRow === ri;
        const shade = el.highlightRow === ri ? accent : el.striped && !head && ri % 2 === (el.header ? 0 : 1) ? muted : null;
        return {
          text: runsOf(text, bold ? { bold: true } : {}),
          options: {
            align: numCols[ci] ? 'right' : 'left',
            ...(shade ? { fill: { color: shade, transparency: el.highlightRow === ri ? 70 : 88 } } : {}),
            border: head
              ? [{ type: 'none' }, { type: 'none' }, { type: 'solid', pt: 2, color: accent }, { type: 'none' }]
              : el.lines === 'grid' ? { type: 'solid', pt: 0.75, color: lineColor }
              : el.lines === 'rows' ? [{ type: 'none' }, { type: 'none' }, { type: 'solid', pt: 0.5, color: lineColor }, { type: 'none' }]
              : { type: 'none' },
          },
        };
      }));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      s.addTable(rows as any, { ...box(el), fontFace: body, fontSize: size, color: ink, valign: 'middle', margin: 4, autoPage: false });
    } else if (el.kind === 'video') {
      const b = box(el);
      const media = options.videos?.get(el.id);
      if (media) s.addMedia({ type: 'video', data: media.data, extn: media.extn, ...b });
      else s.addText(`Video: ${el.name || 'file'}`, { ...b, fill: { color: '0B0B0E' }, color: 'AAAAAA', fontFace: body, fontSize: pt(2.2), align: 'center', valign: 'middle' });
    } else if (el.kind === 'image') {
      const data = options.pictures ? options.pictures.get(el.id) : (/^data:image\/(png|jpeg)/.test(el.src) ? el.src : undefined);
      if (!data) return;
      const b = box(el);
      s.addImage({ data, ...b, sizing: { type: el.fit === 'contain' ? 'contain' : 'cover', w: b.w, h: b.h }, ...(el.radius > 0 ? { rounding: false } : {}), ...(el.alt ? { altText: el.alt } : {}) });
    } else if (el.kind === 'chart') {
      if (!el.labels.length || !el.series.length) return;
      const type = el.chartType === 'line' ? pptx.ChartType.line
        : el.chartType === 'area' ? pptx.ChartType.area
        : el.chartType === 'donut' ? pptx.ChartType.doughnut
        : pptx.ChartType.bar;
      const data = (el.chartType === 'donut' || el.chartType === 'progress' ? el.series.slice(0, 1) : el.series)
        .map((ser) => ({ name: ser.name, labels: el.labels, values: ser.values }));
      s.addChart(type, data, {
        ...(el.alt ? { altText: el.alt } : {}),
        ...box(el),
        barDir: el.chartType === 'bar' ? 'bar' : 'col',
        barGrouping: el.stacked ? 'stacked' : 'clustered',
        chartColors: [accent, accent2, muted, ink],
        showLegend: data.length > 1,
        legendColor: muted,
        legendFontFace: body,
        showValue: el.showValues,
        dataLabelColor: ink,
        dataLabelFormatCode: `${el.prefix ? `"${el.prefix}"` : ''}#,##0${el.decimals ? `.${'0'.repeat(el.decimals)}` : ''}${el.suffix ? `"${el.suffix}"` : ''}`,
        catAxisLabelColor: muted,
        valAxisLabelColor: muted,
        catAxisLabelFontFace: body,
        valAxisHidden: true,
        valGridLine: { style: 'none' },
        holeSize: 62,
      });
    } else if (el.kind === 'shape') {
      const paint = (name: string) => name === 'none' ? null : name === 'accent' ? accent : name === 'accent2' ? accent2 : name === 'ink' ? ink : name === 'muted' ? muted : hex(name, accent);
      const fill = paint(el.fill);
      const stroke = paint(el.stroke);
      const transparency = Math.round((1 - el.opacity) * 100);
      const ptW = (el.strokeWidth * H * 72) / 100; // percent of slide height, in points
      const line = el.shape === 'line' || el.shape === 'arrow';
      if (line) {
        const b = box(el);
        const dir = el.direction ?? 'across';
        const geo = dir === 'down' ? { x: b.x + b.w / 2, y: b.y, w: 0, h: b.h } : dir === 'across' ? { x: b.x, y: b.y + b.h / 2, w: b.w, h: 0 } : b;
        s.addShape(pptx.ShapeType.line, {
          ...geo,
          ...(dir === 'diagonal-up' ? { flipV: true } : {}),
          line: { color: stroke ?? ink, width: Math.max(0.5, ptW), transparency, ...(el.shape === 'arrow' ? (el.reverse ? { beginArrowType: 'triangle' } : { endArrowType: 'triangle' }) : {}) },
        });
      } else {
        const type = { rect: pptx.ShapeType.rect, rounded: pptx.ShapeType.roundRect, ellipse: pptx.ShapeType.ellipse, triangle: pptx.ShapeType.triangle, star: pptx.ShapeType.star5 }[el.shape as 'rect'];
        const b = box(el);
        const opts = {
          ...b,
          fill: fill ? { color: fill, transparency } : { type: 'none' },
          line: stroke && el.strokeWidth > 0 ? { color: stroke, width: Math.max(0.25, ptW), transparency } : { type: 'none' },
          ...(el.shape === 'rounded' ? { rectRadius: Math.min(0.5, (el.radius * H) / 100 / Math.max(0.01, Math.min(b.w, b.h))) } : {}),
        };
        if (el.text) {
          const light = fill ? parseInt(fill.slice(0, 2), 16) * 0.2126 + parseInt(fill.slice(2, 4), 16) * 0.7152 + parseInt(fill.slice(4, 6), 16) * 0.0722 > 158 : false;
          s.addText(runsOf(el.text, {}), { ...opts, shape: type, fontFace: body, fontSize: pt(el.size ?? 3), color: fill ? (light ? '111111' : 'FFFFFF') : ink, align: 'center', valign: 'middle', margin: 4 });
        } else {
          s.addShape(type, opts);
        }
      }
    }
    // Live windows: nothing to show outside Ghost Arcade.
  }

  const out = await pptx.write({ outputType: 'uint8array' });
  return out as Uint8Array;
}
