import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { autoChart, cellNumber, chartInsight, parseDelimited, parseXlsx, suggestChartType, tableRange, tableToChartData, refreshChart } from './deckData';
import { DECK_SHADERS, lintBackdropShader, backdropFragmentSource } from './deckShaders';
import { DECK_TEMPLATES, deckFromTemplate } from './deckTemplates';
import { normalizeDeck, normalizeBackdrop } from './deckNormalize';
import { buildDeckPage, backdropKey } from './deckPage';
import { deckSteps } from './deckSteps';
import { sampleChart, DECK_LAYOUTS, layoutElements } from './deckLayouts';
import { DECK_THEMES } from './deckTypes';
import { shaderFromReply } from './deckAi';

describe('spreadsheet data', () => {
  it('reads numbers the way people type them', () => {
    expect(cellNumber('$1,204.50')).toBe(1204.5);
    expect(cellNumber('12%')).toBe(12);
    expect(cellNumber('(300)')).toBe(-300);
    expect(cellNumber('1.2k')).toBe(1200);
    expect(cellNumber('Q1')).toBeNull();
    expect(cellNumber('')).toBeNull();
  });

  it('reads CSV with quotes, and a range pasted from a spreadsheet', () => {
    expect(parseDelimited('Region,Revenue\n"North, East","$1,200"\nSouth,800\n')).toEqual([['Region', 'Revenue'], ['North, East', 1200], ['South', 800]]);
    expect(parseDelimited('Quarter\tSales\tCost\nQ1\t10\t4\nQ2\t12\t5')).toEqual([['Quarter', 'Sales', 'Cost'], ['Q1', 10, 4], ['Q2', 12, 5]]);
  });

  it('reads an Excel file, shared strings and all', () => {
    const files = {
      'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Month</t></si><si><t>Revenue</t></si><si><t>Jan</t></si><si><t>Feb</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>10.5</v></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>12</v></c></row></sheetData></worksheet>'),
    };
    const sheets = parseXlsx(zipSync(files));
    expect(sheets).toEqual({ Sales: [['Month', 'Revenue'], ['Jan', 10.5], ['Feb', 12]] });
  });

  it('picks cells by range', () => {
    const t = [['a', 'b', 'c'], [1, 2, 3], [4, 5, 6]];
    expect(tableRange(t, 'B2:C3')).toEqual([[2, 3], [5, 6]]);
    expect(tableRange(t, '')).toEqual(t);
  });

  it('turns a table into labels and series, and turns round one laid out sideways', () => {
    expect(tableToChartData([['', 'Sales', 'Cost'], ['Q1', 10, 4], ['Q2', 12, 5]])).toMatchObject({ labels: ['Q1', 'Q2'], series: [{ name: 'Sales', values: [10, 12] }, { name: 'Cost', values: [4, 5] }] });
    expect(tableToChartData([['Q1', 'Q2', 'Q3'], [10, 12, 15]])).toMatchObject({ labels: ['Q1', 'Q2', 'Q3'] });
    expect(tableToChartData([['just text'], ['more']])).toBeNull();
  });

  it('chooses the chart that tells the data best', () => {
    const time = tableToChartData([['Month', 'Users'], ...['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'].map((m, i) => [m, 100 + i * 10])])!;
    expect(suggestChartType(time)).toBe('area');
    const share = tableToChartData([['Channel', 'Share'], ['Web', '50%'], ['Store', '30%'], ['Partners', '20%']])!;
    expect(suggestChartType(share)).toBe('donut');
    const regions = tableToChartData([['Region', 'Revenue'], ['North America', 6], ['Europe and Middle East', 4], ['Asia', 3]])!;
    expect(suggestChartType(regions)).toBe('bar');
    const quarters = tableToChartData([['Quarter', 'Rev'], ['Q1', 8], ['Q2', 9], ['Q3', 11], ['Q4', 14]])!;
    expect(suggestChartType(quarters)).toBe('column');
  });

  it('writes a one-line insight', () => {
    const q = tableToChartData([['Quarter', 'Revenue'], ['Q1', '$8'], ['Q2', '$9'], ['Q4', '$14']])!;
    expect(chartInsight(q, 'column')).toMatch(/Revenue is up 75% from Q1 to Q4, ending at \$14/);
    const r = tableToChartData([['Team', 'Score'], ['Red', 3], ['Blue', 9]])!;
    expect(chartInsight(r, 'column')).toBe('Blue leads with 9.');
  });

  it('makes a chart that refreshes from its source', () => {
    const made = autoChart([['Q', 'Rev'], ['Q1', 1], ['Q2', 2]], { x: 0, y: 0, w: 1, h: 1 }, { sourceId: 's', sheet: 'S', range: 'A1:B3' })!;
    expect(made.chart.highlight).toBe(1);
    const refreshed = refreshChart(made.chart, [{ id: 's', name: 'x', kind: 'csv', importedAt: '', sheets: { S: [['Q', 'Rev'], ['Q1', 5], ['Q2', 7]] } }]);
    expect(refreshed.series[0].values).toEqual([5, 7]);
  });
});

describe('backgrounds', () => {
  it('every built-in background follows the rules a custom one must', () => {
    for (const s of DECK_SHADERS) expect(lintBackdropShader(s.code), s.id).toBeNull();
    expect(new Set(DECK_SHADERS.map((s) => s.id)).size).toBe(DECK_SHADERS.length);
  });

  it('turns away shaders that would not fit the page', () => {
    expect(lintBackdropShader('void main() {}')).toMatch(/background/);
    expect(lintBackdropShader('vec3 background(vec2 uv, float t) { return texture(x, uv).rgb; }')).toMatch(/textures/);
    expect(lintBackdropShader('#version 300 es\nvec3 background(vec2 uv, float t) { return uBg; }')).toMatch(/#version/);
    expect(lintBackdropShader('vec3 background(vec2 uv, float t) { return uBg; }')).toBeNull();
  });

  it('builds a whole fragment shader around a body', () => {
    const src = backdropFragmentSource('vec3 background(vec2 uv, float t) { return uBg; }');
    expect(src.startsWith('#version 300 es')).toBe(true);
    expect(src).toMatch(/void main\(\)/);
  });

  it('keeps a bad custom shader off the slide and says why', () => {
    const problems: string[] = [];
    expect(normalizeBackdrop({ kind: 'shader', shader: 'custom', code: 'nope' }, problems, 'theme')).toMatchObject({ kind: 'solid' });
    expect(problems[0]).toMatch(/custom shader rejected/);
    expect(normalizeBackdrop({ kind: 'shader', shader: 'nonsense' }, problems, 'slide 2')).toMatchObject({ kind: 'solid' });
  });

  it('only the shaders a deck uses go into its page', () => {
    const deck = deckFromTemplate(DECK_TEMPLATES[0]);
    deck.slides[1].backdrop = { kind: 'shader', shader: 'custom', code: 'vec3 background(vec2 uv, float t) { return uAccent; }', speed: 1, intensity: 1, vignette: 0, grain: 0 };
    const html = buildDeckPage(deck);
    expect(html).toMatch(/return uAccent/);
    expect(html).toContain(backdropKey(deck.theme.backdrop!)!);
    expect(html).not.toMatch(/Halftone|halftone/);
  });

  it('finds the GLSL in a reply', () => {
    expect(shaderFromReply('```glsl\nvec3 background(vec2 uv, float t) { return uBg; }\n```')).toBe('vec3 background(vec2 uv, float t) { return uBg; }');
  });
});

describe('templates and layouts', () => {
  it('every template is a deck that needs no fixing', () => {
    for (const t of DECK_TEMPLATES) {
      const deck = deckFromTemplate(t);
      const { problems } = normalizeDeck(JSON.parse(JSON.stringify(deck)));
      expect(problems, t.id).toEqual([]);
      expect(deck.slides.length).toBeGreaterThan(3);
      expect(DECK_THEMES.some((th) => th.id === t.themeId), t.id).toBe(true);
    }
  });

  it('every layout keeps its elements on the slide', () => {
    for (const { id } of DECK_LAYOUTS) {
      for (const el of layoutElements(id)) {
        expect(el.rect.x + el.rect.w, id).toBeLessThanOrEqual(1.0001);
        expect(el.rect.y + el.rect.h, id).toBeLessThanOrEqual(1.0001);
      }
    }
  });

  it('a chart that builds by series takes a click per series', () => {
    const deck = deckFromTemplate(DECK_TEMPLATES[0]);
    deck.slides = [{ id: 's', layout: 'chart', notes: '', elements: [sampleChart({ x: 0, y: 0, w: 1, h: 1 }, { series: [{ name: 'a', values: [1, 2, 3, 4] }, { name: 'b', values: [1, 2, 3, 4] }], buildSeries: true })] }];
    expect(deckSteps(deck)).toHaveLength(2);
  });

  it('every theme has both brand colors and a backdrop', () => {
    for (const t of DECK_THEMES) {
      expect(t.accent2, t.id).toMatch(/^#/);
      expect(t.backdrop, t.id).toBeTruthy();
    }
  });
});
