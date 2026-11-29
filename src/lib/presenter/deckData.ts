/**
 * Spreadsheet data for decks: reading CSV, a table pasted from Excel or
 * Google Sheets (tab separated), and .xlsx files; picking cells by range;
 * and turning a table into the chart that suits it, with a one-line insight.
 */
import { unzipSync, strFromU8 } from 'fflate';
import type { DeckChartElement, DeckChartType, DeckDataSource } from './deckTypes';
import { newDeckId } from './deckTypes';

export type Cell = string | number | null;
export type Table = Cell[][];

const MAX_ROWS = 500;
const MAX_COLS = 60;

/** A number in a cell like "$1,204.50", "12%", "(300)" or "1.2k"; null when it is not one. */
export function cellNumber(cell: Cell): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (cell === null) return null;
  let s = String(cell).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[$€£¥%\s,]/g, '');
  let scale = 1;
  const suffix = /([kmb])$/i.exec(s);
  if (suffix) { scale = { k: 1e3, m: 1e6, b: 1e9 }[suffix[1].toLowerCase() as 'k' | 'm' | 'b']; s = s.slice(0, -1); }
  if (!/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s) * scale;
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

function typed(value: string, euro = false): Cell {
  let t = value.trim();
  if (!t) return null;
  // In a ;-separated file a comma is the decimal point: "1.234,5" is 1234.5.
  if (euro && /^[-+($€]?\s*\d{1,3}(\.\d{3})*(,\d+)?\s*[%€)]?$|^[-+($€]?\s*\d+,\d+\s*[%€)]?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  const n = cellNumber(t);
  // Keep labels such as "2024" or "Q1" readable, but numbers as numbers.
  return n !== null && /^[-+($]?[\d.,]+[%)kKmMbB]?$/.test(t.replace(/\s/g, '')) ? n : t;
}

/** CSV (or TSV when the text has tabs), with quoted fields. */
export function parseDelimited(text: string): Table {
  const src = String(text ?? '').replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') ? '\t' : (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',');
  const euro = sep === ';';
  const rows: Table = [];
  let row: Cell[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === sep) { row.push(typed(field, euro)); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(typed(field, euro)); field = '';
      if (row.some((x) => x !== null)) rows.push(row.slice(0, MAX_COLS));
      row = [];
      if (rows.length >= MAX_ROWS) break;
    } else field += c;
  }
  if (field || row.length) { row.push(typed(field, euro)); if (row.some((x) => x !== null)) rows.push(row.slice(0, MAX_COLS)); }
  return rows;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function colLetters(index: number): string {
  let s = '';
  let n = index + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function xmlText(value: string): string {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name.replace(':', '\\:')}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
}

/**
 * Every sheet of an .xlsx file, as tables of values (formulas give their last
 * saved result). Read with a small scanner rather than an XML parser so it
 * works anywhere, without a DOM.
 */
export function parseXlsx(bytes: Uint8Array): Record<string, Table> {
  const files = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') && (f.name.endsWith('.xml') || f.name.endsWith('.rels')) });
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  const shared: string[] = [];
  for (const si of read('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) ?? []) {
    shared.push((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) ?? []).map(xmlText).join(''));
  }
  const formats = cellFormats(read('xl/styles.xml'));
  const target = new Map<string, string>();
  for (const r of read('xl/_rels/workbook.xml.rels').match(/<Relationship\b[^>]*>/g) ?? []) {
    const t = attr(r, 'Target') ?? '';
    target.set(attr(r, 'Id') ?? '', t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`);
  }
  const out: Record<string, Table> = {};
  for (const sheet of read('xl/workbook.xml').match(/<sheet\b[^>]*>/g) ?? []) {
    const name = xmlText(attr(sheet, 'name') ?? `Sheet${Object.keys(out).length + 1}`);
    const doc = read(target.get(attr(sheet, 'r:id') ?? '') ?? '');
    const table: Table = [];
    for (const c of doc.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const open = /^<c\b[^>]*>/.exec(c)?.[0] ?? c;
      const ref = /^([A-Z]+)(\d+)$/.exec(attr(open, 'r') ?? '');
      if (!ref) continue;
      const col = colIndex(ref[1]);
      const row = Number(ref[2]) - 1;
      if (row >= MAX_ROWS || col >= MAX_COLS) continue;
      const t = attr(open, 't');
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(c);
      const v = vMatch ? xmlText(vMatch[1]) : '';
      let value: Cell = null;
      if (t === 's') value = shared[Number(v)] ?? null;
      else if (t === 'inlineStr') value = (c.match(/<t[^>]*>[\s\S]*?<\/t>/g) ?? []).map(xmlText).join('');
      else if (t === 'str' || t === 'e') value = v;
      else if (t === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== '') value = formatted(Number(v), formats[Number(attr(open, 's') ?? 0)]);
      while (table.length <= row) table.push([]);
      const r = table[row];
      while (r.length < col) r.push(null);
      r[col] = value;
    }
    // Blank rows stay (so a range such as B5:E12 still means those rows); only trailing ones go.
    while (table.length && !table[table.length - 1].some((x) => x !== null && x !== '')) table.pop();
    out[name] = table;
  }
  return out;
}

type CellFormat = 'date' | 'datetime' | 'percent' | null;

/** The kind of number format each cell style uses (by its index in cellXfs). */
function cellFormats(styles: string): CellFormat[] {
  const custom = new Map<number, string>();
  for (const f of styles.match(/<numFmt\b[^>]*>/g) ?? []) custom.set(Number(attr(f, 'numFmtId')), xmlText(attr(f, 'formatCode') ?? ''));
  const xfs = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '';
  return (xfs.match(/<xf\b[^>]*>/g) ?? []).map((xf) => {
    const id = Number(attr(xf, 'numFmtId') ?? 0);
    if (id === 9 || id === 10) return 'percent';
    if ((id >= 14 && id <= 17) || id === 22) return id === 22 ? 'datetime' : 'date';
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if (code.includes('%')) return 'percent';
    if (/[dy]/i.test(code) || /mmm/i.test(code)) return /[hs]/i.test(code) ? 'datetime' : 'date';
    return null;
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A stored number as the sheet shows it: a date, a percent, or the number. */
function formatted(n: number, format: CellFormat | undefined): Cell {
  if (!Number.isFinite(n)) return null;
  if (format === 'percent') return `${Math.round(n * 100 * 1e4) / 1e4}%`;
  if (format === 'date' || format === 'datetime') {
    // Excel counts days from 1899-12-30.
    const d = new Date(Math.round((n - 25569) * 86400000));
    if (Number.isNaN(d.getTime())) return n;
    const y = d.getUTCFullYear(), m = MONTHS[d.getUTCMonth()], day = d.getUTCDate();
    return day === 1 ? `${m} ${y}` : `${day} ${m} ${y}`;
  }
  return n;
}

export function newDataSource(name: string, kind: DeckDataSource['kind'], sheets: Record<string, Table>): DeckDataSource {
  return { id: newDeckId('data'), name, kind, sheets, importedAt: new Date().toISOString() };
}

/** Cells in a range such as "B2:E9" (or the whole table for ''). */
export function tableRange(table: Table, range: string): Table {
  const m = /^\s*([A-Za-z]+)(\d+)\s*:\s*([A-Za-z]+)(\d+)\s*$/.exec(range ?? '');
  if (!m) return table.map((r) => r.slice());
  const c0 = colIndex(m[1]), r0 = Number(m[2]) - 1, c1 = colIndex(m[3]), r1 = Number(m[4]) - 1;
  const out: Table = [];
  for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
    const row: Cell[] = [];
    for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) row.push(table[r]?.[c] ?? null);
    out.push(row);
  }
  return out;
}

/** The A1-style range covering a whole table. */
export function fullRange(table: Table): string {
  const cols = Math.max(1, ...table.map((r) => r.length));
  return `A1:${colLetters(cols - 1)}${Math.max(1, table.length)}`;
}

export interface ChartData {
  labels: string[];
  series: { name: string; values: number[] }[];
  /** Units found in the cells, to show on values. */
  prefix: string;
  suffix: string;
  decimals: number;
}

const TIME_LIKE = /^(q[1-4]|h[12]|fy\s?\d{2,4}|(19|20)\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|week|wk|month|day|\d{1,2}[/-]\d{1,2})/i;

/**
 * A table as chart data: the first column that is mostly text is the labels,
 * the numeric columns are series named by their header. A table with labels
 * across the top instead of down the side is turned round.
 */
export function tableToChartData(table: Table): ChartData | null {
  const rows = table.filter((r) => r.some((c) => c !== null && c !== ''));
  if (rows.length < 2) return null;
  const width = Math.max(...rows.map((r) => r.length));
  const grid = rows.map((r) => Array.from({ length: width }, (_x, i) => r[i] ?? null));
  const numericCols = (g: Table) => Array.from({ length: g[0]?.length ?? 0 }, (_x, c) => c).filter((c) => {
    const vals = g.slice(1).map((r) => r[c]).filter((v) => v !== null && v !== '');
    return vals.length > 0 && vals.filter((v) => cellNumber(v) !== null).length / vals.length >= 0.8;
  });
  let g = grid;
  let nums = numericCols(g);
  // Labels across the top (a row of names, only numbers under them): turn it round.
  if (nums.length > 1 && nums.length === g[0].length && g.length <= 3 && g[0].every((v) => typeof v === 'string' && v !== '')) {
    // Turned round there is no header row any more: give it one.
    g = [['', ...g.slice(1).map((_r, i) => (g.length > 2 ? `Series ${i + 1}` : 'Value'))], ...g[0].map((_x, c) => g.map((r) => r[c]))];
    nums = numericCols(g);
  }
  // A column of years (or one headed Year, FY, Date…) names the rows; it is not data.
  const yearCols = nums.filter((c) => isYearColumn(g, c));
  let labelCol = Array.from({ length: g[0].length }, (_x, c) => c).find((c) => !nums.includes(c)) ?? -1;
  if (labelCol < 0 && yearCols.length) labelCol = yearCols[0];
  nums = nums.filter((c) => !yearCols.includes(c));
  if (!nums.length) return null;
  const header = g[0];
  const headerIsText = header.some((v) => typeof v === 'string' && cellNumber(v) === null);
  const body = headerIsText ? g.slice(1) : g;
  const labels = body.map((r, i) => (labelCol >= 0 && r[labelCol] !== null ? String(r[labelCol]) : String(i + 1)));
  const series = nums.filter((c) => c !== labelCol).slice(0, 6).map((c, k) => ({
    name: headerIsText && header[c] !== null ? String(header[c]) : `Series ${k + 1}`,
    values: body.map((r) => cellNumber(r[c]) ?? 0),
  }));
  const sample = body.flatMap((r) => nums.map((c) => r[c])).filter((v) => typeof v === 'string').map(String);
  const prefix = sample.some((s) => s.includes('$')) ? '$' : sample.some((s) => s.includes('€')) ? '€' : sample.some((s) => s.includes('£')) ? '£' : '';
  const suffix = sample.some((s) => s.includes('%')) ? '%' : '';
  const all = series.flatMap((s) => s.values);
  const decimals = all.some((v) => Math.abs(v) < 100 && !Number.isInteger(v)) ? 1 : 0;
  return { labels: labels.slice(0, 60), series, prefix, suffix, decimals };
}

function isYearColumn(g: Table, c: number): boolean {
  const head = g[0]?.[c];
  if (typeof head === 'string' && /^(year|yr|fy|fiscal year|period|date|month|quarter)s?$/i.test(head.trim())) return true;
  const vals = g.slice(1).map((r) => cellNumber(r[c])).filter((v): v is number => v !== null);
  return vals.length >= 2 && vals.every((v) => Number.isInteger(v) && v >= 1900 && v <= 2100)
    && vals.every((v, i) => i === 0 || v !== vals[i - 1]);
}

/** The chart that tells this data best. */
export function suggestChartType(data: ChartData): DeckChartType {
  const n = data.labels.length;
  const m = data.series.length;
  const timeLike = data.labels.filter((l) => TIME_LIKE.test(l.trim())).length >= Math.ceil(n * 0.6);
  const values = data.series[0]?.values ?? [];
  const allPositive = values.every((v) => v >= 0);
  const sum = values.reduce((a, b) => a + b, 0);
  const named = /share|split|mix|breakdown|portion|percent/i.test(data.series[0]?.name ?? '');
  const partsOfWhole = m === 1 && allPositive && n >= 2 && n <= 6 && !timeLike && ((data.suffix === '%' && Math.abs(sum - 100) < 2) || named);
  if (partsOfWhole) return 'donut';
  if (timeLike) return n > 8 || m > 1 ? (m === 1 ? 'area' : 'line') : 'column';
  if (m === 1 && data.suffix === '%' && n <= 6) return 'progress';
  if (n > 7 || data.labels.some((l) => l.length > 14)) return 'bar';
  return 'column';
}

/** One sentence about the data for a slide: the leader, or the change over time. */
export function chartInsight(data: ChartData, type: DeckChartType): string {
  const s = data.series[0];
  if (!s || !s.values.length) return '';
  const fmt = (v: number) => `${data.prefix}${v.toLocaleString('en-US', { maximumFractionDigits: data.decimals })}${data.suffix}`;
  const first = s.values[0], last = s.values[s.values.length - 1];
  if ((type === 'line' || type === 'area' || type === 'column') && data.labels.every((l) => TIME_LIKE.test(l.trim())) && first !== 0) {
    const change = ((last - first) / Math.abs(first)) * 100;
    const dir = change >= 0 ? 'up' : 'down';
    return `${s.name} is ${dir} ${Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}% from ${data.labels[0]} to ${data.labels[data.labels.length - 1]}, ending at ${fmt(last)}.`;
  }
  const top = s.values.indexOf(Math.max(...s.values));
  if (type === 'donut') {
    const total = s.values.reduce((a, b) => a + b, 0) || 1;
    return `${data.labels[top]} is the largest share at ${Math.round((s.values[top] / total) * 100)}%.`;
  }
  return `${data.labels[top]} leads with ${fmt(s.values[top])}.`;
}

/** The index to highlight: the largest value. */
export function chartHighlight(data: ChartData): number {
  const v = data.series[0]?.values ?? [];
  return v.length ? v.indexOf(Math.max(...v)) : -1;
}

/** A chart element for a table, with everything chosen for it. */
export function autoChart(table: Table, rect: DeckChartElement['rect'], binding?: DeckChartElement['binding']): { chart: DeckChartElement; insight: string } | null {
  const data = tableToChartData(table);
  if (!data) return null;
  const chartType = suggestChartType(data);
  return {
    chart: {
      id: newDeckId('el'),
      kind: 'chart',
      chartType,
      labels: data.labels,
      series: chartType === 'donut' || chartType === 'progress' ? data.series.slice(0, 1) : data.series,
      ...(binding ? { binding } : {}),
      highlight: chartType === 'line' || chartType === 'area' ? -1 : chartHighlight(data),
      showValues: true,
      prefix: data.prefix,
      suffix: data.suffix,
      decimals: data.decimals,
      stacked: false,
      buildSeries: false,
      rect,
      build: 0,
      entrance: 'fade',
    },
    insight: chartInsight(data, chartType),
  };
}

/** Fill a chart's numbers again from its data source. */
export function refreshChart(chart: DeckChartElement, sources: DeckDataSource[] | undefined): DeckChartElement {
  const b = chart.binding;
  if (!b) return chart;
  const source = sources?.find((s) => s.id === b.sourceId);
  const table = source?.sheets[b.sheet];
  if (!table) return chart;
  const data = tableToChartData(tableRange(table, b.range));
  if (!data) return chart;
  const series = chart.chartType === 'donut' || chart.chartType === 'progress' ? data.series.slice(0, 1) : data.series;
  // Fewer rows than before: the highlight stays on a bar that exists.
  const highlight = chart.highlight >= data.labels.length ? chartHighlight(data) : chart.highlight;
  return { ...chart, labels: data.labels, series, highlight, prefix: data.prefix || chart.prefix, suffix: data.suffix || chart.suffix, decimals: data.decimals };
}
