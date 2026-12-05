<script lang="ts">
  /**
   * Stage Presenter: spreadsheets in a deck. Bring in a CSV or Excel file or
   * paste a range, then turn any part of it into a chart; the chart type,
   * highlight and an insight line are chosen for the data. Bringing a newer
   * copy of the file in again updates every chart made from it.
   */
  import type { DeckSlide, PresentationDeck } from '../../presenter/deckTypes';
  import { autoChart, fullRange, newDataSource, parseDelimited, parseXlsx, refreshChart, tableRange, type Table } from '../../presenter/deckData';
  import { chooseFile } from '../../presenter/deckImages';
  import { newDeckId } from '../../presenter/deckTypes';

  interface Props {
    deck: PresentationDeck;
    slide: DeckSlide;
    onchange: () => void;
    onselect: (elementId: string) => void;
  }
  let { deck = $bindable(), slide = $bindable(), onchange, onselect }: Props = $props();

  let sourceId = $state('');
  let sheet = $state('');
  let range = $state('');
  let error = $state('');
  let note = $state('');
  let pasting = $state(false);
  let pasteText = $state('');

  const sources = $derived(deck.dataSources ?? []);
  const source = $derived(sources.find((s) => s.id === sourceId) ?? sources[0] ?? null);
  const sheetNames = $derived(source ? Object.keys(source.sheets) : []);
  const table = $derived<Table>(source ? (source.sheets[sheet] ?? source.sheets[sheetNames[0]] ?? []) : []);
  const preview = $derived(table.slice(0, 6).map((r) => r.slice(0, 6)));

  $effect(() => {
    if (source && !sheetNames.includes(sheet)) sheet = sheetNames[0] ?? '';
  });

  async function readFile(file: File): Promise<Record<string, Table>> {
    if (/\.xlsx$/i.test(file.name)) return parseXlsx(new Uint8Array(await file.arrayBuffer()));
    return { [file.name.replace(/\.[^.]+$/, '')]: parseDelimited(await file.text()) };
  }

  async function importFile(replaceId?: string) {
    error = '';
    note = '';
    const file = await chooseFile('.csv,.tsv,.txt,.xlsx,text/csv');
    if (!file) return;
    try {
      const sheets = await readFile(file);
      if (!Object.values(sheets).some((t) => t.length)) { error = 'That file has no rows in it.'; return; }
      if (/\.xls$/i.test(file.name)) { error = 'Save it as .xlsx or .csv first.'; return; }
      const kind = /\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv';
      if (replaceId) {
        const s = deck.dataSources?.find((x) => x.id === replaceId);
        if (s) { s.sheets = sheets; s.importedAt = new Date().toISOString(); s.name = file.name; }
        const updated = refreshAll(replaceId);
        note = `Updated ${updated} chart${updated === 1 ? '' : 's'} from ${file.name}.`;
      } else {
        const s = newDataSource(file.name, kind, sheets);
        deck.dataSources = [...(deck.dataSources ?? []), s];
        sourceId = s.id;
        sheet = Object.keys(sheets)[0] ?? '';
        range = '';
      }
      onchange();
    } catch (err) {
      error = `Could not read the file: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  function addPasted() {
    const t = parseDelimited(pasteText);
    if (!t.length) { error = 'Nothing to read in the pasted text.'; return; }
    const s = newDataSource('Pasted table', 'paste', { Table: t });
    deck.dataSources = [...(deck.dataSources ?? []), s];
    sourceId = s.id;
    sheet = 'Table';
    range = '';
    pasteText = '';
    pasting = false;
    error = '';
    onchange();
  }

  function refreshAll(id: string): number {
    let count = 0;
    for (const sl of deck.slides) {
      sl.elements = sl.elements.map((e) => {
        if (e.kind !== 'chart' || e.binding?.sourceId !== id) return e;
        count++;
        return refreshChart(e, deck.dataSources);
      });
    }
    return count;
  }

  function removeSource(id: string) {
    deck.dataSources = (deck.dataSources ?? []).filter((s) => s.id !== id);
    if (sourceId === id) sourceId = '';
    onchange();
  }

  function insertChart() {
    error = '';
    note = '';
    if (!source) return;
    const r = range.trim() || fullRange(table);
    const existing = slide.elements.findIndex((e) => e.kind === 'chart');
    const rect = existing >= 0 ? slide.elements[existing].rect : { x: 0.08, y: 0.3, w: 0.84, h: 0.6 };
    const made = autoChart(tableRange(table, r), rect, { sourceId: source.id, sheet, range: r });
    if (!made) { error = 'No numbers in that range. Labels go in the first column, numbers in the others.'; return; }
    if (existing >= 0) slide.elements[existing] = { ...made.chart, id: slide.elements[existing].id, build: slide.elements[existing].build };
    else slide.elements.push(made.chart);
    const chartId = existing >= 0 ? slide.elements[existing].id : made.chart.id;
    if (made.insight) {
      const title = slide.elements.find((e) => e.kind === 'text' && e.role === 'title');
      if (!title) slide.elements.push({ id: newDeckId('el'), kind: 'text', role: 'title', text: made.insight, align: 'left', size: 5.2, rect: { x: 0.08, y: 0.08, w: 0.84, h: 0.16 }, build: 0, entrance: 'mask' });
      note = `Made a ${made.chart.chartType} chart. ${made.insight}`;
    }
    onchange();
    onselect(chartId);
  }

  function cell(v: unknown): string {
    return v === null || v === undefined ? '' : String(v);
  }
</script>

<div class="dk-section">
  <h3>Spreadsheets</h3>
  <div class="dk-row">
    <button class="dk-btn" onclick={() => importFile()}>Import CSV or Excel…</button>
    <button class="dk-btn" class:on={pasting} onclick={() => (pasting = !pasting)}>Paste</button>
  </div>
  {#if pasting}
    <textarea class="mono" rows="6" spellcheck="false" bind:value={pasteText} placeholder="Copy a range in Excel or Google Sheets and paste it here."></textarea>
    <div class="dk-row"><button class="dk-btn" disabled={!pasteText.trim()} onclick={addPasted}>Add table</button></div>
  {/if}
  {#if error}<p class="dk-error">{error}</p>{/if}
  {#if note}<p class="dk-muted">{note}</p>{/if}
</div>

{#if sources.length}
  <div class="dk-section">
    <label class="dk-field"><span>Data</span>
      <select value={source?.id} onchange={(e) => { sourceId = (e.target as HTMLSelectElement).value; range = ''; }}>
        {#each sources as s (s.id)}<option value={s.id} translate="no">{s.name}</option>{/each}
      </select>
    </label>
    {#if sheetNames.length > 1}
      <label class="dk-field"><span>Sheet</span>
        <select bind:value={sheet}>{#each sheetNames as n}<option value={n} translate="no">{n}</option>{/each}</select>
      </label>
    {/if}
    <div class="grid" translate="no">
      {#each preview as row}
        <div class="r">{#each row as c}<span>{cell(c)}</span>{/each}</div>
      {/each}
    </div>
    <label class="dk-field"><span>Range</span><input bind:value={range} placeholder={fullRange(table)} /></label>
    <div class="dk-row">
      <button class="dk-btn primary" onclick={insertChart}>Insert chart</button>
    </div>
    <p class="dk-muted">The chart type, the highlight and a one-line insight are picked for the numbers. It goes on this slide, replacing its chart if it has one.</p>
    {#if source}
      <div class="dk-row">
        <button class="dk-btn" onclick={() => importFile(source.id)}>Import newer copy…</button>
        <button class="dk-btn" onclick={() => removeSource(source.id)}>Remove</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .mono { font-family: var(--ga-font-mono, 'Geist Mono', monospace); font-size: 11.5px; margin-top: 8px; }
  .grid { margin: 4px 0 10px; overflow-x: auto; border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); border-radius: var(--ga-r-hard, 5px); }
  .r { display: flex; }
  .r span { flex: 0 0 64px; padding: 3px 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; border-right: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); }
  .r:first-child span { color: var(--ga-ink-0, #f2ede4); }
</style>
