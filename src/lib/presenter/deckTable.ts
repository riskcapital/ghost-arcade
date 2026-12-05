/**
 * Tables on slides, typed or pasted as text: one row per line, cells split
 * by tabs (a paste from a spreadsheet) or by "|" (typed, or a Markdown
 * table). Numbers line up on the right.
 */

export const TABLE_LIMITS = { rows: 30, cols: 12, cell: 300 } as const;

/** Rows of cells from text. A Markdown table's divider line is skipped. */
export function parseTableText(text: string): string[][] {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  const tab = lines.some((l) => l.includes('\t'));
  const rows: string[][] = [];
  for (const line of lines) {
    let cells: string[];
    if (tab) cells = line.split('\t');
    else {
      let l = line.trim();
      if (l.startsWith('|')) l = l.slice(1);
      if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
      cells = l.split('|');
      // | --- | :---: | is how Markdown marks the header; it is not a row.
      if (cells.every((c) => /^\s*:?-{2,}:?\s*$/.test(c))) continue;
    }
    rows.push(cells.map((c) => c.trim()));
    if (rows.length >= TABLE_LIMITS.rows) break;
  }
  return tidyRows(rows);
}

/** Every row as wide as the widest, within the limits. */
export function tidyRows(raw: unknown): string[][] {
  const rows = (Array.isArray(raw) ? raw : [])
    .slice(0, TABLE_LIMITS.rows)
    .map((r) => (Array.isArray(r) ? r : [r]).slice(0, TABLE_LIMITS.cols).map((c) => (c == null ? '' : String(c)).slice(0, TABLE_LIMITS.cell)));
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r)).filter((r) => r.length);
}

/** The rows as text to edit: cells split by " | ". */
export function tableText(rows: string[][]): string {
  return rows.map((r) => r.join(' | ')).join('\n');
}

/** A cell that is a number (12, 4.5%, $1,200, −3, 2.4M, 3×): it lines up on the right. */
export function isNumberCell(text: string): boolean {
  return /^[\s(]*[+\-−]?[$€£¥]?\s*\d[\d,.\s]*\s*(%|[kKmMbB]n?|x|×|pts?)?[\s)]*$/.test(text) && /\d/.test(text);
}

/**
 * Columns that line up on the right as a whole, header and all: those whose
 * cells (below the header) are mostly numbers. Self-contained, as the slide
 * page gets its source; `isNumber` is isNumberCell.
 */
export function numericColumns(rows: string[][], header: boolean, isNumber: (text: string) => boolean): boolean[] {
  const body = header ? rows.slice(1) : rows;
  const width = rows[0] ? rows[0].length : 0;
  const out: boolean[] = [];
  for (let c = 0; c < width; c++) {
    let filled = 0, numbers = 0;
    for (const r of body) {
      const t = String(r[c] ?? '').trim();
      if (!t) continue;
      filled++;
      if (isNumber(t)) numbers++;
    }
    out.push(filled > 0 && numbers * 2 >= filled);
  }
  return out;
}
