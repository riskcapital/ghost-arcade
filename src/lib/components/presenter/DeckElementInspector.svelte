<script lang="ts">
  /** Stage Presenter: the selected element's settings. */
  import { DECK_TEXT_SIZES, type DeckElement, type PresentationDeck } from '../../presenter/deckTypes';
  import { parseDelimited, refreshChart, suggestChartType, tableToChartData } from '../../presenter/deckData';
  import { choosePictureFile, chooseVideoFile, pictureFileToDataUrl } from '../../presenter/deckImages';
  import { get } from 'svelte/store';
  import { project } from '../../stores/layers';
  import { deckEditorLayerId, liftAboveDeck, liveLayerChoices } from '../../presenter/deckLayer';
  import { markField, markForKey } from '../../presenter/deckRich';
  import { parseTableText, tableText as rowsAsText } from '../../presenter/deckTable';
  import type { DeckShapeType } from '../../presenter/deckTypes';
  import DeckIconPicker from './DeckIconPicker.svelte';
  import { iconForLook, loadIconIndex, withDrawings, type DeckIconEntry } from '../../presenter/deckIcons';
  import type { DeckIconLook } from '../../presenter/deckIconArt';

  interface Props {
    deck: PresentationDeck;
    element: DeckElement;
    onchange: () => void;
    onremove: () => void;
    ondeselect: () => void;
    /** 'format': how it looks and where; 'animation': how and when it arrives. */
    part?: 'all' | 'format' | 'animation';
  }
  let { deck, element = $bindable(), onchange, onremove, ondeselect, part = 'all' }: Props = $props();

  const ROLES = [['title', 'Title'], ['subtitle', 'Subtitle'], ['body', 'Body'], ['bullets', 'Bullets'], ['quote', 'Quote'], ['caption', 'Caption']];
  const ENTRANCES = [
    ['fade', 'Fade'], ['rise', 'Rise'], ['drop', 'Drop'], ['slide-left', 'Slide in from right'], ['slide-right', 'Slide in from left'],
    ['zoom', 'Zoom'], ['blur', 'Blur in'], ['wipe', 'Wipe'], ['mask', 'Mask up'], ['words', 'Word by word'], ['letters', 'Letter cascade'],
    ['typewriter', 'Typewriter'], ['draw', 'Draw in (icons)'], ['none', 'None'],
  ];
  const ALIGNS = [['left', 'Left'], ['center', 'Center'], ['right', 'Right']];
  const CHARTS = [['column', 'Columns'], ['bar', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['donut', 'Donut'], ['progress', 'Progress']];
  const MOTIONS = [['none', 'Still'], ['drift', 'Drift'], ['push-in', 'Push in'], ['pull-out', 'Pull out']];

  const title = $derived(element.kind === 'kpi' ? 'Number' : element.kind === 'image' ? 'Picture' : element.kind === 'chart' ? 'Chart' : element.kind === 'live' ? 'Live' : element.kind === 'poll' ? 'Poll' : element.kind === 'shape' ? 'Shape' : element.kind === 'video' ? 'Video' : element.kind === 'table' ? 'Table' : element.kind === 'icon' ? 'Icon' : 'Text');
  // The layers a live window can show, kept current as layers come and go.
  const liveChoices = $derived.by(() => { void $project.layers; return liveLayerChoices(); });
  const liveMissing = $derived(element.kind === 'live' && !!element.layerId && !liveChoices.some((c) => c.id === (element as { layerId: string }).layerId));
  function chooseLive(id: string) {
    if (element.kind !== 'live') return;
    const found = liveChoices.find((c) => c.id === id);
    element.layerId = found ? found.id : null;
    element.label = found ? found.name : '';
    const deckId = get(deckEditorLayerId);
    if (found && deckId) liftAboveDeck(deckId, found.id);
    onchange();
  }
  const textOnly = $derived(element.kind === 'text' && element.role !== 'bullets');

  // ── Shapes ──
  const SHAPES: [DeckShapeType, string][] = [['rect', 'Box'], ['rounded', 'Rounded box'], ['ellipse', 'Circle'], ['triangle', 'Triangle'], ['star', 'Star'], ['line', 'Line'], ['arrow', 'Arrow']];
  const DIRECTIONS = [['across', 'Across'], ['down', 'Down'], ['diagonal', 'Diagonally down'], ['diagonal-up', 'Diagonally up']];
  const PAINTS = [['accent', 'Accent'], ['accent2', 'Second accent'], ['ink', 'Text color'], ['muted', 'Soft text color'], ['none', 'None']];
  function paintColor(id: string): string {
    const t = deck.theme;
    return id === 'accent' ? t.accent : id === 'accent2' ? t.accent2 : id === 'ink' ? t.ink : id === 'muted' ? t.inkMuted : id;
  }
  function swatch(id: string): string {
    return id === 'none' ? 'background: repeating-linear-gradient(135deg, transparent 0 4px, rgba(255,255,255,.35) 4px 5px)' : `background:${paintColor(id)}`;
  }
  function setPaint(which: 'fill' | 'stroke', id: string) {
    if (element.kind !== 'shape') return;
    element[which] = id;
    // An outline chosen with no thickness: give it one.
    if (which === 'stroke' && id !== 'none' && element.strokeWidth === 0) element.strokeWidth = 0.3;
    onchange();
  }
  function setShape(shape: DeckShapeType) {
    if (element.kind !== 'shape') return;
    const wasLine = element.shape === 'line' || element.shape === 'arrow';
    const isLine = shape === 'line' || shape === 'arrow';
    element.shape = shape;
    if (isLine && !wasLine) { element.direction = 'across'; if (element.stroke === 'none') element.stroke = element.fill === 'none' ? 'ink' : element.fill; if (!element.strokeWidth) element.strokeWidth = 0.5; }
    if (!isLine && wasLine) { delete element.direction; delete element.reverse; if (element.fill === 'none') element.fill = 'accent'; }
    if (shape === 'rounded' && !element.radius) element.radius = 2;
    onchange();
  }

  function num(v: string, fallback: number): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  function setRect(key: 'x' | 'y' | 'w' | 'h', percent: string) {
    element.rect[key] = Math.max(0, Math.min(1, num(percent, element.rect[key] * 100) / 100));
    onchange();
  }

  let pictureError = $state('');
  async function replaceVideo() {
    if (element.kind !== 'video') return;
    pictureError = '';
    try {
      const picked = await chooseVideoFile();
      if (!picked || element.kind !== 'video') return;
      element.src = picked.path;
      element.name = picked.name;
      delete element.start;
      delete element.end;
      onchange();
    } catch (e) { pictureError = e instanceof Error ? e.message : String(e); }
  }
  // ── Icons ──
  let changingIcon = $state(false);
  function swapIcon(icon: DeckIconEntry, look: DeckIconLook, stroke: number) {
    changingIcon = false;
    if (element.kind !== 'icon') return;
    element.name = icon.name;
    element.set = icon.set;
    element.nodes = icon.nodes ?? [];
    if (look === 'line') delete element.look;
    else element.look = look;
    // A set drawn in thinner lines keeps its own thickness.
    if ((element.set ?? 'lucide') !== icon.set) element.strokeWidth = stroke;
    onchange();
  }
  const ICON_LOOK_NAMES: [DeckIconLook, string][] = [['line', 'Line'], ['filled', 'Filled'], ['duotone', 'Duotone'], ['3d', '3D']];
  function setIconLook(look: DeckIconLook) {
    if (element.kind !== 'icon') return;
    if (look === 'line') delete element.look;
    else element.look = look;
    onchange();
    // A set with its own filled drawings swaps to them for Filled, and back.
    const el = element;
    const from = { set: el.set ?? 'lucide', name: el.name, words: '' };
    void loadIconIndex().then(async (index) => {
      const twin = iconForLook(index, from, look);
      if (twin.set === from.set && twin.name === from.name) return;
      const [drawn] = await withDrawings([{ ...twin }]);
      if (element !== el || el.kind !== 'icon' || (el.look ?? 'line') !== look || !drawn.nodes?.length) return;
      el.set = drawn.set;
      el.name = drawn.name;
      el.nodes = drawn.nodes;
      onchange();
    }).catch(() => { /* the catalog didn't load: the look applies to the drawing it has */ });
  }
  function setIconPaint(which: 'color' | 'badgeColor' | 'color2', id: string) {
    if (element.kind !== 'icon') return;
    element[which] = id;
    onchange();
  }

  // ── Tables ──
  // Edited as text: what is typed is kept as typed until it is left, so the
  // spaces around "|" don't jump about while typing.
  let tableDraft = $state<string | null>(null);
  const tableValue = $derived(element.kind === 'table' ? (tableDraft ?? rowsAsText(element.rows)) : '');
  function typeTable(value: string) {
    if (element.kind !== 'table') return;
    tableDraft = value;
    const rows = parseTableText(value);
    if (!rows.length) return;
    element.rows = rows;
    if (element.highlightRow !== undefined && element.highlightRow >= rows.length) delete element.highlightRow;
    onchange();
  }
  function tableSize(): { rows: number; cols: number } {
    return element.kind === 'table' ? { rows: element.rows.length, cols: element.rows[0]?.length ?? 0 } : { rows: 0, cols: 0 };
  }
  function addRow() {
    if (element.kind !== 'table') return;
    element.rows = [...element.rows, Array(tableSize().cols).fill('')];
    tableDraft = null;
    onchange();
  }
  function addColumn() {
    if (element.kind !== 'table') return;
    element.rows = element.rows.map((r, i) => [...r, i === 0 && element.kind === 'table' && element.header ? 'New' : '']);
    tableDraft = null;
    onchange();
  }

  function setTrim(which: 'start' | 'end', value: string) {
    if (element.kind !== 'video') return;
    const n = Number(value);
    if (!value.trim() || !Number.isFinite(n) || n <= 0) delete element[which];
    else element[which] = Math.min(86400, n);
    onchange();
  }
  async function replacePicture() {
    if (element.kind !== 'image') return;
    pictureError = '';
    const file = await choosePictureFile();
    if (!file) return;
    try {
      element.src = await pictureFileToDataUrl(file);
      onchange();
    } catch (err) {
      pictureError = err instanceof Error ? err.message : String(err);
    }
  }

  // Chart numbers as a small table, tab separated, so a range can be pasted in.
  function chartTable(): string {
    if (element.kind !== 'chart') return '';
    const head = ['', ...element.series.map((s) => s.name)].join('\t');
    const rows = element.labels.map((l, i) => [l, ...element.series.map((s) => s.values[i] ?? '')].join('\t'));
    return [head, ...rows].join('\n');
  }
  let tableText = $state('');
  let tableError = $state('');
  let lastId = '';
  $effect(() => { if (element.id !== lastId) { lastId = element.id; tableText = chartTable(); tableError = ''; } });
  function applyTable(pickType = false) {
    if (element.kind !== 'chart') return;
    const data = tableToChartData(parseDelimited(tableText));
    if (!data) { tableError = 'Put labels in the first column and numbers in the others, with names in the first row.'; return; }
    tableError = '';
    element.labels = data.labels;
    element.series = element.chartType === 'donut' || element.chartType === 'progress' ? data.series.slice(0, 1) : data.series;
    if (pickType) element.chartType = suggestChartType(data);
    if (element.highlight >= element.labels.length) element.highlight = -1;
    delete element.binding;
    onchange();
  }
  function refreshFromSource() {
    if (element.kind !== 'chart') return;
    const next = refreshChart(element, deck.dataSources);
    element.labels = next.labels;
    element.series = next.series;
    tableText = chartTable();
    onchange();
  }
</script>

{#if part !== 'animation'}
<div class="dk-section">
  <div class="dk-section-head">
    <h3>{title}</h3>
    <button class="dk-link" onclick={ondeselect}>Slide</button>
  </div>

  {#if element.kind === 'text'}
    <label class="dk-stack"><span>Text</span>
      <textarea rows={element.role === 'bullets' ? 6 : 3} bind:value={element.text} oninput={onchange}
        onkeydown={(e) => { const kind = markForKey(e); if (kind && element.kind === 'text') { e.preventDefault(); element.text = markField(e.currentTarget, kind); onchange(); } }}></textarea>
      <p class="dk-muted">Choose words, then press Ctrl+B for bold, Ctrl+I for italic or Ctrl+Shift+H to highlight (⌘ on a Mac). Or type **bold**, *italic* or ==highlight==.</p>
    </label>
    {#if element.role === 'bullets'}<p class="dk-muted">One point per line.</p>{/if}
    <label class="dk-field"><span>Style</span>
      <select bind:value={element.role} onchange={onchange}>{#each ROLES as [id, name]}<option value={id}>{name}</option>{/each}</select>
    </label>
    <label class="dk-field"><span>Size</span>
      <input type="number" min="1" max="40" step="0.2" value={element.size ?? DECK_TEXT_SIZES[element.role]}
        oninput={(e) => { if (element.kind === 'text') { element.size = num((e.target as HTMLInputElement).value, DECK_TEXT_SIZES[element.role]); onchange(); } }} />
    </label>
    {#if textOnly}
      <label class="dk-check"><input type="checkbox" checked={!!element.gradient} onchange={(e) => { if (element.kind === 'text') { element.gradient = (e.target as HTMLInputElement).checked || undefined; onchange(); } }} /> Brand gradient fill</label>
    {/if}
    {#if element.role === 'bullets'}
      <label class="dk-check"><input type="checkbox" checked={!!element.revealLines} onchange={(e) => { if (element.kind === 'text') { element.revealLines = (e.target as HTMLInputElement).checked || undefined; onchange(); } }} /> One line per click</label>
    {/if}
  {:else if element.kind === 'kpi'}
    <label class="dk-field"><span>Number</span>
      <input type="number" value={element.value} oninput={(e) => { if (element.kind === 'kpi') { element.value = num((e.target as HTMLInputElement).value, element.value); onchange(); } }} />
    </label>
    <label class="dk-field"><span>Decimals</span>
      <input type="number" min="0" max="6" value={element.decimals} oninput={(e) => { if (element.kind === 'kpi') { element.decimals = Math.max(0, Math.min(6, Math.round(num((e.target as HTMLInputElement).value, 0)))); onchange(); } }} />
    </label>
    <label class="dk-field"><span>Before</span><input bind:value={element.prefix} oninput={onchange} placeholder="$" /></label>
    <label class="dk-field"><span>After</span><input bind:value={element.suffix} oninput={onchange} placeholder="M" /></label>
    <label class="dk-field"><span>Size</span>
      <input type="number" min="4" max="60" value={element.size ?? 18} oninput={(e) => { if (element.kind === 'kpi') { element.size = num((e.target as HTMLInputElement).value, 18); onchange(); } }} />
    </label>
    <label class="dk-stack"><span>Label</span><input bind:value={element.label} oninput={onchange} /></label>
    <label class="dk-stack"><span>Change</span><input bind:value={element.delta} oninput={onchange} placeholder="+28% on last year" /></label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.countUp} onchange={onchange} /> Count up when it appears</label>
  {:else if element.kind === 'icon'}
    <div class="dk-row icon-row">
      <span class="vid-name" translate="no">{element.name.replace(/-/g, ' ')}</span>
      <span class="tb-anchor">
        <button class="dk-btn" onclick={() => (changingIcon = !changingIcon)}>Change icon…</button>
        {#if changingIcon}<DeckIconPicker theme={deck.theme} look={element.look ?? 'line'} onpick={swapIcon} onclose={() => (changingIcon = false)} />{/if}
      </span>
    </div>
    <div class="dk-field"><span>Color</span>
      <span class="paints">
        {#each PAINTS.filter(([id]) => id !== 'none') as [id, name]}<button class="paint" class:on={element.color === id} title={name} aria-label={name} style={swatch(id)} onclick={() => setIconPaint('color', id)}></button>{/each}
        <input type="color" title="Another color" aria-label="Another icon color" value={element.color.startsWith('#') ? element.color : '#ffffff'} oninput={(e) => setIconPaint('color', (e.target as HTMLInputElement).value)} />
      </span>
    </div>
    <label class="dk-field"><span>Drawn as</span>
      <select value={element.look ?? 'line'} onchange={(e) => setIconLook((e.target as HTMLSelectElement).value as DeckIconLook)}>
        {#each ICON_LOOK_NAMES as [id, name]}<option value={id}>{name}</option>{/each}
      </select>
    </label>
    {#if element.look === 'duotone'}
      <div class="dk-field"><span>Second tone</span>
        <span class="paints">
          {#each PAINTS.filter(([id]) => id !== 'none') as [id, name]}<button class="paint" class:on={(element.color2 ?? 'accent2') === id} title={name} aria-label={name} style={swatch(id)} onclick={() => setIconPaint('color2', id)}></button>{/each}
          <input type="color" title="Another color" aria-label="Another second tone" value={element.color2?.startsWith('#') ? element.color2 : '#ffffff'} oninput={(e) => setIconPaint('color2', (e.target as HTMLInputElement).value)} />
        </span>
      </div>
    {/if}
    <label class="dk-field"><span>Thickness</span><input type="range" min="0.5" max="3.5" step="0.25" bind:value={element.strokeWidth} oninput={onchange} /></label>
    <label class="dk-field"><span>Behind it</span>
      <select bind:value={element.badge} onchange={onchange}><option value="none">Nothing</option><option value="circle">A circle</option><option value="square">A rounded square</option><option value="soft">A soft tile</option></select>
    </label>
    {#if element.badge !== 'none'}
      <div class="dk-field"><span>Its color</span>
        <span class="paints">
          {#each PAINTS.filter(([id]) => id !== 'none') as [id, name]}<button class="paint" class:on={element.badgeColor === id} title={name} aria-label={name} style={swatch(id)} onclick={() => setIconPaint('badgeColor', id)}></button>{/each}
          <input type="color" title="Another color" aria-label="Another color behind the icon" value={element.badgeColor.startsWith('#') ? element.badgeColor : '#5278ff'} oninput={(e) => setIconPaint('badgeColor', (e.target as HTMLInputElement).value)} />
        </span>
      </div>
    {/if}
  {:else if element.kind === 'table'}
    <label class="dk-stack"><span>Rows: one per line, cells split by |</span>
      <textarea class="table" rows={Math.min(12, Math.max(4, element.rows.length + 1))} spellcheck="false" value={tableValue}
        oninput={(e) => typeTable((e.target as HTMLTextAreaElement).value)} onblur={() => (tableDraft = null)}
        onkeydown={(e) => { const kind = markForKey(e); if (kind) { e.preventDefault(); typeTable(markField(e.currentTarget, kind)); } }}></textarea>
    </label>
    <p class="dk-muted">Paste straight from a spreadsheet. {tableSize().rows} rows, {tableSize().cols} columns.</p>
    <div class="dk-row"><button class="dk-btn" onclick={addRow}>Add a row</button><button class="dk-btn" onclick={addColumn}>Add a column</button></div>
    <label class="dk-check"><input type="checkbox" bind:checked={element.header} onchange={onchange} /> First row is the header</label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.firstColumn} onchange={onchange} /> Bold first column</label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.striped} onchange={onchange} /> Shade every other row</label>
    <label class="dk-field"><span>Lines</span>
      <select bind:value={element.lines} onchange={onchange}><option value="rows">Between rows</option><option value="grid">Grid</option><option value="none">None</option></select>
    </label>
    <label class="dk-field"><span>Pick out</span>
      <select value={element.highlightRow ?? -1} onchange={(e) => { if (element.kind === 'table') { const v = Number((e.target as HTMLSelectElement).value); if (v >= 0) element.highlightRow = v; else delete element.highlightRow; onchange(); } }}>
        <option value={-1}>No row</option>
        {#each element.rows as row, i (i)}<option value={i}>Row {i + 1}{row[0] ? `: ${row[0].slice(0, 24)}` : ''}</option>{/each}
      </select>
    </label>
    <label class="dk-field"><span>Text size</span><input type="number" min="1" max="12" step="0.1" value={element.size ?? 2.6}
      oninput={(e) => { if (element.kind === 'table') { element.size = Math.max(1, Math.min(12, num((e.target as HTMLInputElement).value, 2.6))); onchange(); } }} /></label>
    <label class="dk-check"><input type="checkbox" checked={!!element.buildRows} onchange={(e) => { if (element.kind === 'table') { element.buildRows = (e.target as HTMLInputElement).checked || undefined; onchange(); } }} /> One row per click</label>
  {:else if element.kind === 'video'}
    <p class="vid-name" translate="no" title={element.src}>{element.name || element.src}</p>
    <div class="dk-row"><button class="dk-btn" onclick={() => void replaceVideo()}>Choose video…</button></div>
    {#if pictureError}<p class="dk-error">{pictureError}</p>{/if}
    <label class="dk-field"><span>Fit</span>
      <select bind:value={element.fit} onchange={onchange}><option value="cover">Fill the box</option><option value="contain">Show all of it</option></select>
    </label>
    <label class="dk-field"><span>Corners</span><input type="range" min="0" max="8" step="0.2" bind:value={element.radius} oninput={onchange} /></label>
    <label class="dk-check"><input type="checkbox" checked={!element.muted} onchange={(e) => { if (element.kind === 'video') { element.muted = !(e.target as HTMLInputElement).checked; onchange(); } }} /> Play its sound</label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.loop} onchange={onchange} /> Loop</label>
    <div class="dk-grid2">
      <label class="dk-stack"><span>Start at</span><input type="number" min="0" step="0.1" placeholder="0" value={element.start ?? ''} onchange={(e) => setTrim('start', (e.target as HTMLInputElement).value)} /></label>
      <label class="dk-stack"><span>Stop at</span><input type="number" min="0" step="0.1" placeholder="End" value={element.end ?? ''} onchange={(e) => setTrim('end', (e.target as HTMLInputElement).value)} /></label>
    </div>
    <p class="dk-muted">Seconds. It plays when it appears in the show and stops when the slide changes; in the editor it shows its first frame. The video stays where it is on this computer: keep it there, or choose it again on another one.</p>
  {:else if element.kind === 'image'}
    <div class="pic" style="background-image:url({element.src})"></div>
    <div class="dk-row"><button class="dk-btn" onclick={replacePicture}>Choose picture…</button></div>
    {#if pictureError}<p class="dk-error">{pictureError}</p>{/if}
    <label class="dk-field"><span>Fit</span>
      <select bind:value={element.fit} onchange={onchange}><option value="cover">Fill</option><option value="contain">Whole picture</option></select>
    </label>
    <label class="dk-field"><span>Movement</span>
      <select bind:value={element.motion} onchange={onchange}>{#each MOTIONS as [id, name]}<option value={id}>{name}</option>{/each}</select>
    </label>
    <label class="dk-field"><span>Shade for text</span><input type="range" min="0" max="1" step="0.05" bind:value={element.shade} oninput={onchange} /></label>
    <label class="dk-field"><span>Corners</span><input type="range" min="0" max="8" step="0.2" bind:value={element.radius} oninput={onchange} /></label>
  {:else if element.kind === 'shape'}
    <label class="dk-field"><span>Shape</span>
      <select value={element.shape} onchange={(e) => setShape((e.target as HTMLSelectElement).value as DeckShapeType)}>
        {#each SHAPES as [id, name]}<option value={id}>{name}</option>{/each}
      </select>
    </label>
    {#if element.shape === 'line' || element.shape === 'arrow'}
      <label class="dk-field"><span>Runs</span>
        <select bind:value={element.direction} onchange={onchange}>{#each DIRECTIONS as [id, name]}<option value={id}>{name}</option>{/each}</select>
      </label>
      {#if element.shape === 'arrow'}<label class="dk-check"><input type="checkbox" checked={!!element.reverse} onchange={(e) => { if (element.kind === 'shape') { element.reverse = (e.target as HTMLInputElement).checked || undefined; onchange(); } }} /> Point the other way</label>{/if}
    {:else}
      <div class="dk-field"><span>Fill</span>
        <span class="paints">
          {#each PAINTS as [id, name]}<button class="paint" class:on={element.fill === id} title={name} aria-label={name} style={swatch(id)} onclick={() => setPaint('fill', id)}></button>{/each}
          <input type="color" title="Another color" aria-label="Another fill color" value={element.fill.startsWith('#') ? element.fill : '#5278ff'} oninput={(e) => setPaint('fill', (e.target as HTMLInputElement).value)} />
        </span>
      </div>
    {/if}
    <div class="dk-field"><span>{element.shape === 'line' || element.shape === 'arrow' ? 'Color' : 'Outline'}</span>
      <span class="paints">
        {#each PAINTS.filter(([id]) => !(id === 'none' && (element.kind === 'shape' && (element.shape === 'line' || element.shape === 'arrow')))) as [id, name]}<button class="paint" class:on={element.stroke === id} title={name} aria-label={name} style={swatch(id)} onclick={() => setPaint('stroke', id)}></button>{/each}
        <input type="color" title="Another color" aria-label="Another outline color" value={element.stroke.startsWith('#') ? element.stroke : '#ffffff'} oninput={(e) => setPaint('stroke', (e.target as HTMLInputElement).value)} />
      </span>
    </div>
    <label class="dk-field"><span>Thickness</span><input type="range" min="0" max="3" step="0.05" bind:value={element.strokeWidth} oninput={onchange} /></label>
    {#if element.shape === 'rounded' || element.shape === 'rect'}
      <label class="dk-field"><span>Corners</span><input type="range" min="0" max="20" step="0.25" bind:value={element.radius} oninput={onchange} /></label>
    {/if}
    <label class="dk-field"><span>Opacity</span><input type="range" min="0.05" max="1" step="0.05" bind:value={element.opacity} oninput={onchange} /></label>
    {#if element.shape !== 'line' && element.shape !== 'arrow'}
      <label class="dk-stack"><span>Words inside</span>
        <textarea rows="2" value={element.text ?? ''} placeholder="Optional"
          oninput={(e) => { if (element.kind === 'shape') { const v = (e.target as HTMLTextAreaElement).value; if (v.trim()) element.text = v; else delete element.text; onchange(); } }}
          onkeydown={(e) => { const kind = markForKey(e); if (kind && element.kind === 'shape') { e.preventDefault(); element.text = markField(e.currentTarget, kind); onchange(); } }}></textarea>
      </label>
      {#if element.text}
        <label class="dk-field"><span>Text size</span><input type="number" min="1" max="20" step="0.2" value={element.size ?? 3}
          oninput={(e) => { if (element.kind === 'shape') { element.size = Math.max(1, Math.min(20, num((e.target as HTMLInputElement).value, 3))); onchange(); } }} /></label>
      {/if}
    {/if}
  {:else if element.kind === 'poll'}
    <label class="dk-stack"><span>Question</span><input bind:value={element.question} oninput={onchange} maxlength="200" placeholder="Which should we build next?" /></label>
    <label class="dk-stack"><span>Answers, one per line (2 to 6)</span>
      <textarea rows="5" value={element.options.join('\n')} oninput={(e) => { if (element.kind === 'poll') { const lines = (e.target as HTMLTextAreaElement).value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6); if (lines.length >= 2) { element.options = lines; onchange(); } } }}></textarea>
    </label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.qr} onchange={onchange} /> Show the QR code and link</label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.pulse} onchange={onchange} /> The background swells with each vote</label>
    <p class="dk-muted">In the show the poll opens online; phones scan the code and vote, no app or account needed, and the answers fill up on the slide. Voting closes when the show ends.</p>
  {:else if element.kind === 'live'}
    <label class="dk-field"><span>Shows</span>
      <select value={element.layerId ?? ''} onchange={(e) => chooseLive((e.target as HTMLSelectElement).value)}>
        <option value="">Choose a layer…</option>
        {#each liveChoices as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
    </label>
    {#if liveMissing}<p class="dk-error">The layer “{element.label}” is no longer in the project. Choose another.</p>{/if}
    <p class="dk-muted">The layer itself, a camera, NDI, a video or a shader, sits here over the slide while it is up, and is hidden for the rest of the show. Add a camera or feed in the Layers panel, then choose it here.</p>
    <label class="dk-check"><input type="checkbox" bind:checked={element.frame} onchange={onchange} /> Frame in the brand color</label>
  {:else if element.kind === 'chart'}
    <label class="dk-field"><span>Type</span>
      <select bind:value={element.chartType} onchange={onchange}>{#each CHARTS as [id, name]}<option value={id}>{name}</option>{/each}</select>
    </label>
    <label class="dk-stack"><span>Numbers</span>
      <textarea class="table" rows="7" spellcheck="false" bind:value={tableText} onchange={() => applyTable(false)}></textarea>
    </label>
    <p class="dk-muted">Paste a range from Excel or Google Sheets: labels down the side, a column per series, names in the first row.</p>
    <div class="dk-row">
      <button class="dk-btn" onclick={() => applyTable(false)}>Apply</button>
      <button class="dk-btn" onclick={() => applyTable(true)}>Apply and pick chart</button>
    </div>
    {#if tableError}<p class="dk-error">{tableError}</p>{/if}
    {#if element.binding}
      <p class="dk-muted">From {deck.dataSources?.find((s) => s.id === element.binding?.sourceId)?.name ?? 'a data source'}, {element.binding.sheet} {element.binding.range}.</p>
      <div class="dk-row"><button class="dk-btn" onclick={refreshFromSource}>Refresh from data</button></div>
    {/if}
    <label class="dk-field" style="margin-top:10px"><span>Light up</span>
      <select value={element.highlight} onchange={(e) => { if (element.kind === 'chart') { element.highlight = Number((e.target as HTMLSelectElement).value); onchange(); } }}>
        <option value={-1}>Nothing</option>
        {#each element.labels as l, i}<option value={i}>{l}</option>{/each}
      </select>
    </label>
    <label class="dk-field"><span>Before</span><input bind:value={element.prefix} oninput={onchange} placeholder="$" /></label>
    <label class="dk-field"><span>After</span><input bind:value={element.suffix} oninput={onchange} placeholder="%" /></label>
    <label class="dk-field"><span>Decimals</span>
      <input type="number" min="0" max="6" value={element.decimals} oninput={(e) => { if (element.kind === 'chart') { element.decimals = Math.max(0, Math.min(6, Math.round(num((e.target as HTMLInputElement).value, 0)))); onchange(); } }} />
    </label>
    <label class="dk-check"><input type="checkbox" bind:checked={element.showValues} onchange={onchange} /> Show values</label>
    {#if element.series.length > 1 && (element.chartType === 'column' || element.chartType === 'bar')}
      <label class="dk-check"><input type="checkbox" bind:checked={element.stacked} onchange={onchange} /> Stack series</label>
    {/if}
    {#if element.series.length > 1}
      <label class="dk-check"><input type="checkbox" bind:checked={element.buildSeries} onchange={onchange} /> One series per click</label>
    {/if}
  {/if}

  {#if element.kind === 'text' || element.kind === 'kpi'}
    <label class="dk-field"><span>Align</span>
      <select bind:value={element.align} onchange={onchange}>{#each ALIGNS as [id, name]}<option value={id}>{name}</option>{/each}</select>
    </label>
  {/if}
</div>

{/if}

{#if part !== 'format'}
<div class="dk-section">
  <h3>{part === 'animation' ? `${title}: timing` : 'Animation'}</h3>
  <label class="dk-field"><span>Entrance</span>
    <select bind:value={element.entrance} onchange={onchange}>{#each ENTRANCES as [id, name]}<option value={id}>{name}</option>{/each}</select>
  </label>
  <label class="dk-field"><span>On click</span>
    <input type="number" min="0" max="40" value={element.build}
      oninput={(e) => { element.build = Math.max(0, Math.min(40, Math.round(num((e.target as HTMLInputElement).value, 0)))); onchange(); }} />
  </label>
  <p class="dk-muted">0 shows it when the slide opens.</p>
  <label class="dk-field"><span>Length</span>
    <input type="number" min="0.1" max="6" step="0.1" value={element.duration ?? 0.7}
      oninput={(e) => { element.duration = Math.max(0.1, Math.min(6, num((e.target as HTMLInputElement).value, 0.7))); onchange(); }} />
  </label>
  <label class="dk-field"><span>Delay</span>
    <input type="number" min="0" max="10" step="0.1" value={element.delay ?? 0}
      oninput={(e) => { element.delay = Math.max(0, Math.min(10, num((e.target as HTMLInputElement).value, 0))); onchange(); }} />
  </label>
  <p class="dk-muted">Seconds.</p>
</div>
{/if}

{#if part !== 'animation'}

{#if element.kind === 'image' || element.kind === 'video' || element.kind === 'chart' || element.kind === 'icon' || element.kind === 'shape'}
<div class="dk-section">
  <h3>Description</h3>
  <label class="dk-stack"><span>What it shows, for people who can't see it</span>
    <input value={element.alt ?? ''} maxlength="300" placeholder={element.kind === 'chart' ? 'Revenue grew each quarter, to $2.1M' : 'Our team at the launch'}
      oninput={(e) => { const v = (e.target as HTMLInputElement).value; if (v.trim()) element.alt = v; else delete element.alt; onchange(); }} />
  </label>
</div>
{/if}

<div class="dk-section">
  <h3>Position</h3>
  <div class="dk-grid2">
    {#each [['x', 'Left'], ['y', 'Top'], ['w', 'Width'], ['h', 'Height']] as [key, label]}
      <label class="dk-stack"><span>{label}</span>
        <input type="number" min="0" max="100" step="1" value={Math.round(element.rect[key as 'x'] * 1000) / 10} disabled={element.locked}
          oninput={(e) => setRect(key as 'x', (e.target as HTMLInputElement).value)} />
      </label>
    {/each}
  </div>
  <p class="dk-muted">Percent of the slide.</p>
  <label class="dk-check"><input type="checkbox" checked={!!element.locked}
    onchange={(e) => { if ((e.target as HTMLInputElement).checked) element.locked = true; else delete element.locked; onchange(); }} /> Locked</label>
  <p class="dk-muted">A locked element stays where it is, and clicks go through it to what's beneath. Right-click the slide to bring things to the front or send them back.</p>
</div>

<button class="dk-btn danger" onclick={onremove} disabled={element.locked}>Delete</button>
{/if}

<style>
  .pic { aspect-ratio: 16 / 9; margin: 0 0 8px; background: #111 center / cover no-repeat; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); }
  .table { font-family: var(--ga-font-mono, 'Geist Mono', monospace); font-size: 11.5px; white-space: pre; overflow-x: auto; }
  .icon-row { align-items: center; justify-content: space-between; }
  .tb-anchor { position: relative; }
  .tb-anchor :global(.ip) { left: auto; right: 0; }
  .vid-name { margin: 0 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ga-ink-0, #f2ede4); }
  .paints { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .paint { width: 18px; height: 18px; padding: 0; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 50%; cursor: pointer; }
  .paint.on { outline: 2px solid var(--ga-icon, #5278ff); outline-offset: 1px; }
  .paints input[type='color'] { width: 22px; height: 20px; padding: 0; border: none; background: none; cursor: pointer; }
  .danger:hover { color: #ff8a7a !important; border-color: #ff8a7a !important; }
</style>
