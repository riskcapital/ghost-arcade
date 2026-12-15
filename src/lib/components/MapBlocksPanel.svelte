<script lang="ts">
  /**
   * Map Blocks inspector: the wall, who moves, the room behind it and the
   * light. Everything here is the layer's saved content (forge/mapBlocks.ts).
   */
  import { project, selectedLayer } from '../stores/layers';
  import {
    MAP_BLOCKS_BEHAVIORS,
    MAP_BLOCKS_LAYOUTS,
    MAP_BLOCKS_LOOKS,
    MAP_BLOCKS_MATERIALS,
    MAP_BLOCKS_PARAMS,
    MAP_BLOCKS_ROLES,
    applyMapBlocksLook,
    mapBlocksCellRole,
    mapBlocksPaintGrid,
    mapBlocksRevealCandidates,
    mapBlocksRevealProblem,
    normalizeMapBlocksContent,
    paintMapBlocksCell,
    type MapBlocksContent,
    type MapBlocksMaterial,
    type MapBlocksNumberKey,
    type MapBlocksRole,
  } from '../forge/mapBlocks';

  const layer = $derived($selectedLayer?.type === 'map-blocks' ? $selectedLayer : null);
  const content = $derived(normalizeMapBlocksContent(layer?.mapBlocksContent));
  const layers = $derived($project.layers);
  const candidates = $derived(layer ? mapBlocksRevealCandidates(layer.id, layers) : []);
  const roomProblem = $derived(layer && content.room === 'layer' ? mapBlocksRevealProblem(layer.id, content.revealLayerId, layers) : null);
  const grid = $derived(mapBlocksPaintGrid(content));
  const param = (key: MapBlocksNumberKey) => MAP_BLOCKS_PARAMS.find((p) => p.key === key)!;

  let withLayout = $state(false);
  let brush = $state<MapBlocksRole | 'erase'>('mover');
  let painting = $state(false);

  function set(patch: Partial<MapBlocksContent>) {
    if (!layer) return;
    project.updateLayer(layer.id, { mapBlocksContent: normalizeMapBlocksContent({ ...content, ...patch }) });
  }

  function setNumber(key: MapBlocksNumberKey, value: string) {
    set({ [key]: Number(value) } as Partial<MapBlocksContent>);
  }

  function paint(col: number, row: number) {
    set({ regions: paintMapBlocksCell(content, col, row, brush === 'erase' ? null : brush) });
  }

  const hex = (c: [number, number, number]) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
  const fromHex = (value: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) || 0) as [number, number, number];

  const shown = (key: MapBlocksNumberKey, v: number) => {
    const p = param(key);
    return p.integer ? String(v) : p.step >= 1 ? v.toFixed(0) : v.toFixed(2);
  };
</script>

<svelte:window onpointerup={() => (painting = false)} />

{#if layer}
  <div class="map-blocks-panel">
    <h3>Map Blocks</h3>

    <div class="section">
      <span class="section-label">Perform</span>
      <div class="property-row open-row">
        <label for="mb-open">Open</label>
        <input id="mb-open" type="range" min="0" max="1" step="0.001" value={content.open} oninput={(e) => setNumber('open', e.currentTarget.value)} />
        <span class="value">{content.open.toFixed(2)}</span>
      </div>
      <button class="secondary-button wide" title="Close the wall: every stone back at rest" onclick={() => set({ open: 0 })}>Return to facade</button>
    </div>

    <div class="section">
      <span class="section-label">Looks</span>
      <div class="button-grid">
        {#each MAP_BLOCKS_LOOKS as look (look.id)}
          <button
            class="secondary-button"
            class:active={content.look === look.id}
            title="Motion, material and light{withLayout ? ', and its layout' : ''}"
            onclick={() => set(applyMapBlocksLook(content, look.id, withLayout))}
          >{look.label}</button>
        {/each}
      </div>
      <label class="check-row"><input type="checkbox" bind:checked={withLayout} /> Use its layout too</label>
    </div>

    <div class="section">
      <span class="section-label">Motion</span>
      <div class="button-grid">
        {#each MAP_BLOCKS_BEHAVIORS as b (b.value)}
          <button class="secondary-button" class:active={content.behavior === b.value} title={b.description} onclick={() => set({ behavior: b.value })}>{b.label}</button>
        {/each}
      </div>
      {#if content.behavior === 'tiles'}
        <div class="property-row">
          <label for="mb-hinge">Hinge</label>
          <select id="mb-hinge" value={content.hinge} onchange={(e) => set({ hinge: e.currentTarget.value as MapBlocksContent['hinge'] })}>
            <option value="top">Top edge</option>
            <option value="bottom">Bottom edge</option>
            <option value="left">Left edge</option>
            <option value="right">Right edge</option>
          </select>
        </div>
      {/if}
      {#each (content.behavior === 'louvers' ? ['turn'] : content.behavior === 'pistons' ? ['extrusion', 'speed'] : content.behavior === 'tiles' ? [] : ['gravity', 'tumble']) as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
      <div class="property-row">
        <label for="mb-wave">Wave</label>
        <select id="mb-wave" value={content.waveShape} onchange={(e) => set({ waveShape: e.currentTarget.value as MapBlocksContent['waveShape'] })}>
          <option value="linear">Sweep</option>
          <option value="radial">From a point</option>
        </select>
      </div>
      {#if content.waveShape === 'radial'}
        <div class="property-row">
          <label for="mb-ox">Origin X</label>
          <input id="mb-ox" type="range" min="0" max="1" step="0.01" value={content.waveOrigin[0]} oninput={(e) => set({ waveOrigin: [Number(e.currentTarget.value), content.waveOrigin[1]] })} />
          <span class="value">{content.waveOrigin[0].toFixed(2)}</span>
        </div>
        <div class="property-row">
          <label for="mb-oy">Origin Y</label>
          <input id="mb-oy" type="range" min="0" max="1" step="0.01" value={content.waveOrigin[1]} oninput={(e) => set({ waveOrigin: [content.waveOrigin[0], Number(e.currentTarget.value)] })} />
          <span class="value">{content.waveOrigin[1].toFixed(2)}</span>
        </div>
      {/if}
      {#each (content.waveShape === 'linear' ? ['waveAngle', 'waveSpread'] : ['waveSpread']) as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
    </div>

    <div class="section">
      <span class="section-label">Wall</span>
      <div class="property-row">
        <label for="mb-layout">Layout</label>
        <select id="mb-layout" value={content.layout} onchange={(e) => set({ layout: e.currentTarget.value as MapBlocksContent['layout'] })}>
          {#each MAP_BLOCKS_LAYOUTS as l (l.value)}<option value={l.value}>{l.label}</option>{/each}
        </select>
      </div>
      {#if content.layout === 'louvers'}
        <div class="property-row">
          <label for="mb-axis">Blades</label>
          <select id="mb-axis" value={content.louverAxis} onchange={(e) => set({ louverAxis: e.currentTarget.value as MapBlocksContent['louverAxis'] })}>
            <option value="vertical">Vertical</option>
            <option value="horizontal">Horizontal</option>
          </select>
        </div>
      {/if}
      {#each ['cols', 'rows', 'depth', 'bevel', 'grout'] as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
      <div class="property-row">
        <label for="mb-material">Surface</label>
        <select id="mb-material" value={content.material} onchange={(e) => set({ material: e.currentTarget.value as MapBlocksMaterial })}>
          {#each Object.entries(MAP_BLOCKS_MATERIALS) as [value, m] (value)}<option {value}>{m.label}</option>{/each}
        </select>
      </div>
      <div class="property-row">
        <label for="mb-rest">At rest</label>
        <select id="mb-rest" value={content.restMode} onchange={(e) => set({ restMode: e.currentTarget.value as MapBlocksContent['restMode'] })}>
          <option value="exact">Flat front</option>
          <option value="sculpted">Seams and relief</option>
        </select>
      </div>
    </div>

    <div class="section">
      <span class="section-label">Roles</span>
      <div class="button-grid four">
        {#each MAP_BLOCKS_ROLES as r (r.value)}
          <button class="secondary-button" class:active={brush === r.value} title={r.description} onclick={() => (brush = r.value)}>{r.label}</button>
        {/each}
        <button class="secondary-button" class:active={brush === 'erase'} title="Back to the wall's own motion" onclick={() => (brush = 'erase')}>Clear</button>
      </div>
      <div class="cell-map" style="grid-template-columns: repeat({grid.cols}, 1fr); grid-template-rows: repeat({grid.rows}, 1fr);" role="grid" aria-label="Paint stone roles">
        {#each Array.from({ length: grid.rows * grid.cols }) as _, i (i)}
          {@const col = i % grid.cols}
          {@const row = Math.floor(i / grid.cols)}
          {@const role = mapBlocksCellRole(content, col, row)}
          <div
            class="cell {role ?? ''}"
            role="gridcell"
            tabindex="-1"
            aria-label="Column {col + 1}, row {row + 1}"
            onpointerdown={(e) => { e.preventDefault(); painting = true; paint(col, row); }}
            onpointerenter={() => { if (painting) paint(col, row); }}
          ></div>
        {/each}
      </div>
      <button class="secondary-button wide" onclick={() => set({ regions: [] })} disabled={content.regions.length === 0}>Clear all roles</button>
      {#each ['perimeterLock', 'perimeterWidth', 'perimeterJagged'] as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
    </div>

    <div class="section">
      <span class="section-label">Room</span>
      <div class="property-row">
        <label for="mb-room">Behind the wall</label>
        <select id="mb-room" value={content.room} onchange={(e) => set({ room: e.currentTarget.value as MapBlocksContent['room'] })}>
          <option value="layer">A live layer</option>
          <option value="glow">A glowing room</option>
          <option value="alpha">See-through</option>
        </select>
      </div>
      {#if content.room === 'layer'}
        <div class="property-row">
          <label for="mb-source">Room layer</label>
          <select id="mb-source" value={content.revealLayerId ?? ''} onchange={(e) => set({ revealLayerId: e.currentTarget.value || null })}>
            <option value="">— none —</option>
            {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
            {#if content.revealLayerId && !candidates.some((l) => l.id === content.revealLayerId)}
              <option value={content.revealLayerId}>Missing layer</option>
            {/if}
          </select>
        </div>
        <p class="hint">The room shows the layer's own picture, before its placement and warp.</p>
        {#if roomProblem}<p class="warning">{roomProblem}</p>{/if}
      {:else if content.room === 'glow'}
        <div class="property-row">
          <label for="mb-glow">Room color</label>
          <input id="mb-glow" type="color" value={hex(content.glowColor)} oninput={(e) => set({ glowColor: fromHex(e.currentTarget.value) })} />
        </div>
      {:else}
        <p class="hint">The opening is transparent: layers below show through.</p>
      {/if}
      {#each (content.room === 'alpha' ? ['cavityDepth'] : ['cavityDepth', 'roomGain', 'roomShadow', 'edgeBounce', 'seamGlow', 'recessAO']) as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
    </div>

    <div class="section">
      <span class="section-label">Light and lens</span>
      {#each ['lightAngle', 'lightElevation', 'lightPower', 'shadowSoftness', 'fill', 'perspective', 'exposure'] as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
      <div class="property-row">
        <label for="mb-light">Key color</label>
        <input id="mb-light" type="color" value={hex(content.lightColor)} oninput={(e) => set({ lightColor: fromHex(e.currentTarget.value) })} />
      </div>
    </div>

    <div class="section">
      <span class="section-label">Audio</span>
      {#each ['audio', 'memory', 'seed'] as key (key)}
        {@const p = param(key as MapBlocksNumberKey)}
        <div class="property-row">
          <label for="mb-{p.key}">{p.label}</label>
          <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
          <span class="value">{shown(p.key, content[p.key])}</span>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .map-blocks-panel {
    padding: 12px;
    display: flex;
    flex-direction: column;
    font-size: var(--ga-text-body);
    color: var(--ga-ink-0);
    overflow-y: auto;
    max-height: 100%;
  }

  h3 {
    margin: 0 0 8px 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
  }

  .section {
    border-top: 1px solid var(--ga-line-1);
    padding: 12px 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-label {
    display: block;
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2);
    margin-bottom: 2px;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
  }

  .property-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--ga-control-h);
  }

  .property-row > label:first-child {
    width: 104px;
    flex-shrink: 0;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-control);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .property-row input[type='range'],
  .property-row select {
    flex: 1;
    min-width: 0;
  }

  .property-row select {
    height: var(--ga-control-h);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    font-size: var(--ga-text-control);
  }

  .open-row input[type='range'] {
    height: 10px;
  }

  .value {
    width: 40px;
    text-align: right;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    font-variant-numeric: tabular-nums;
  }

  .button-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .button-grid.four {
    grid-template-columns: repeat(4, 1fr);
  }

  .secondary-button {
    min-width: 0;
    height: var(--ga-control-h);
    padding: 0 8px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .secondary-button:hover:not(:disabled) {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .secondary-button.active {
    border-color: var(--ga-selection-line, var(--ga-line-3));
    color: var(--ga-ink-0);
  }

  .secondary-button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .wide {
    width: 100%;
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-control);
  }

  .cell-map {
    display: grid;
    gap: 1px;
    aspect-ratio: 16 / 9;
    background: var(--ga-line-1);
    border: 1px solid var(--ga-line-2);
    touch-action: none;
    user-select: none;
  }

  .cell {
    background: var(--ga-sub);
    cursor: crosshair;
  }

  .cell.structure {
    background: var(--ga-ink-2);
  }

  .cell.mover {
    background: var(--ga-icon, #5278ff);
  }

  .cell.opening {
    background: repeating-linear-gradient(45deg, var(--ga-sub) 0 3px, var(--ga-line-3) 3px 4px);
  }

  .hint {
    margin: 0;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
  }

  .warning {
    margin: 0;
    color: var(--ga-ink-0);
    font-size: var(--ga-text-meta);
  }
</style>
