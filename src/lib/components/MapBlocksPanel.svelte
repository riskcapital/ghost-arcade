<script lang="ts">
  /**
   * Map Blocks Studio inspector: theatrical cues, curated Looks, architectural
   * tessellations, luxury Apparition materials, motion physics, 3D chamber and optics.
   */
  import { onDestroy } from 'svelte';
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
  const facadeProblem = $derived(layer && content.facadeLayerId && !candidates.some(l => l.id === content.facadeLayerId));
  const roomProblem = $derived(layer && content.room === 'layer' ? mapBlocksRevealProblem(layer.id, content.revealLayerId, layers) : null);
  const grid = $derived(mapBlocksPaintGrid(content));
  const param = (key: MapBlocksNumberKey) => MAP_BLOCKS_PARAMS.find((p) => p.key === key)!;

  type Tab = 'perform' | 'wall' | 'motion' | 'chamber';
  let activeTab = $state<Tab>('perform');
  let withLayout = $state(true);
  let brush = $state<MapBlocksRole | 'erase'>('mover');
  let painting = $state(false);
  let cueRaf: number | null = null;

  function stopCue() {
    if (cueRaf !== null) {
      cancelAnimationFrame(cueRaf);
      cueRaf = null;
    }
  }
  onDestroy(stopCue);

  function set(patch: Partial<MapBlocksContent>) {
    if (!layer) return;
    project.updateLayer(layer.id, { mapBlocksContent: normalizeMapBlocksContent({ ...content, ...patch }) });
  }

  function setNumber(key: MapBlocksNumberKey, value: string) {
    if (key === 'open') stopCue();
    set({ [key]: Number(value) } as Partial<MapBlocksContent>);
  }

  /** Smoothly ease `open` (and optional restMode) to a theatrical cue target. */
  function runCue(targetOpen: number, durationMs = 1100, extra: Partial<MapBlocksContent> = {}) {
    if (!layer) return;
    stopCue();
    const layerId = layer.id;
    const startOpen = content.open;
    const startAt = performance.now();
    if (Object.keys(extra).length > 0) set(extra);
    const tick = (now: number) => {
      const t = Math.min(1, (now - startAt) / Math.max(1, durationMs));
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const current = startOpen + (targetOpen - startOpen) * eased;
      const latest = $project.layers.find((l) => l.id === layerId);
      if (!latest || latest.type !== 'map-blocks') {
        cueRaf = null;
        return;
      }
      const next = normalizeMapBlocksContent({ ...latest.mapBlocksContent, open: current });
      project.updateLayer(layerId, { mapBlocksContent: next });
      if (t < 1) {
        cueRaf = requestAnimationFrame(tick);
      } else {
        cueRaf = null;
      }
    };
    cueRaf = requestAnimationFrame(tick);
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

  const motionKeys = $derived.by((): MapBlocksNumberKey[] => {
    switch (content.behavior) {
      case 'louvers': return ['turn'];
      case 'pistons': return ['extrusion', 'speed'];
      case 'origami': return ['turn', 'extrusion'];
      case 'ripple': return ['extrusion', 'speed'];
      case 'gills': return ['turn', 'extrusion', 'speed'];
      case 'splitFlap': return ['extrusion'];
      case 'vortex': return ['tumble'];
      case 'tiles': return [];
      default: return ['gravity', 'tumble'];
    }
  });
</script>

<svelte:window onpointerup={() => (painting = false)} />

{#if layer}
  <div class="map-blocks-panel">
    <div class="panel-header">
      <h3>Map Blocks Pro</h3>
      <span class="badge">Apparition 3D</span>
    </div>

    <div class="hero-perform">
      <div class="property-row open-row">
        <label for="mb-open">Open</label>
        <input id="mb-open" type="range" min="0" max="1" step="0.001" value={content.open} oninput={(e) => setNumber('open', e.currentTarget.value)} />
        <span class="value">{content.open.toFixed(2)}</span>
      </div>
      <div class="cue-row">
        <button class="cue-btn" title="Smoothly return every stone to a flat calibrated facade" onclick={() => runCue(0, 900, { restMode: 'exact' })}>Flat rest</button>
        <button class="cue-btn" title="Ignite stress cracks along joints before breakaway" onclick={() => runCue(0.18, 700, { restMode: 'sculpted', seamGlow: Math.max(content.seamGlow, 0.45) })}>Crack</button>
        <button class="cue-btn" title="Open the facade halfway" onclick={() => runCue(0.5, 1000, { restMode: 'sculpted' })}>Half</button>
        <button class="cue-btn accent" title="Full dramatic breach revealing the 3D chamber" onclick={() => runCue(1, 1300, { restMode: 'sculpted' })}>Breach</button>
      </div>
    </div>

    <div class="tab-bar" role="tablist">
      <button type="button" role="tab" aria-selected={activeTab === 'perform'} class="tab-btn" class:active={activeTab === 'perform'} onclick={() => (activeTab = 'perform')}>Looks</button>
      <button type="button" role="tab" aria-selected={activeTab === 'wall'} class="tab-btn" class:active={activeTab === 'wall'} onclick={() => (activeTab = 'wall')}>Wall</button>
      <button type="button" role="tab" aria-selected={activeTab === 'motion'} class="tab-btn" class:active={activeTab === 'motion'} onclick={() => (activeTab = 'motion')}>Motion</button>
      <button type="button" role="tab" aria-selected={activeTab === 'chamber'} class="tab-btn" class:active={activeTab === 'chamber'} onclick={() => (activeTab = 'chamber')}>Chamber</button>
    </div>

    {#if activeTab === 'perform' || activeTab === 'wall'}
      <div class="section">
        <span class="section-label">Live facade</span>
        <div class="property-row">
          <label for="mb-front">Front faces</label>
          <select id="mb-front" value={content.facadeLayerId ?? ''} onchange={(e) => set({ facadeLayerId: e.currentTarget.value || null })}>
            <option value="">Material only</option>
            {#each candidates as source (source.id)}<option value={source.id} translate="no">{source.name}</option>{/each}
            {#if facadeProblem}<option value={content.facadeLayerId}>Unavailable</option>{/if}
          </select>
        </div>
        {#if facadeProblem}
          <p class="warning">Source missing or connected in a loop. Choose another layer.</p>
        {:else if content.facadeLayerId}
          {#each ['facadeMix', 'facadeEmission'] as key}
            {@const p = param(key as MapBlocksNumberKey)}
            <div class="property-row">
              <label for="mb-{key}">{p.label}</label>
              <input id="mb-{key}" type="range" min="0" max="1" step="0.01" value={content[p.key]}
                oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
              <span class="value">{Math.round(content[p.key] * 100)}%</span>
            </div>
          {/each}
          <p class="hint">Raise self illumination to keep the image visible in shadow.</p>
        {/if}
      </div>
    {/if}
    {#if activeTab === 'perform'}
      <div class="section">
        <div class="section-head">
          <span class="section-label">Hero Looks</span>
          <label class="check-row compact"><input type="checkbox" bind:checked={withLayout} /> Include layout</label>
        </div>
        <div class="look-grid">
          {#each MAP_BLOCKS_LOOKS as look (look.id)}
            <button
              class="look-card"
              class:active={content.look === look.id}
              style="--look-accent: {look.accent}"
              title="Apply {look.label}{withLayout ? ' (with layout)' : ''}"
              onclick={() => { stopCue(); set(applyMapBlocksLook(content, look.id, withLayout)); }}
            >
              <span class="look-swatch"></span>
              <span class="look-text">
                <span class="look-title">{look.label}</span>
                <span class="look-tag">{look.tag}</span>
              </span>
            </button>
          {/each}
        </div>
      </div>

      <div class="section">
        <span class="section-label">Hidden chamber</span>
        <div class="property-row">
          <label for="mb-room-quick">Behind wall</label>
          <select id="mb-room-quick" value={content.room} onchange={(e) => set({ room: e.currentTarget.value as MapBlocksContent['room'] })}>
            <option value="layer">A live layer</option>
            <option value="glow">A glowing room</option>
            <option value="alpha">See-through</option>
          </select>
        </div>
        {#if content.room === 'layer'}
          <div class="property-row">
            <label for="mb-source-quick">Room layer</label>
            <select id="mb-source-quick" value={content.revealLayerId ?? ''} onchange={(e) => set({ revealLayerId: e.currentTarget.value || null })}>
              <option value="">— Glowing vault —</option>
              {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
              {#if content.revealLayerId && !candidates.some((l) => l.id === content.revealLayerId)}
                <option value={content.revealLayerId}>Missing layer</option>
              {/if}
            </select>
          </div>
          {#if roomProblem}<p class="warning">{roomProblem}</p>{/if}
        {/if}
        <div class="property-row">
          <label for="mb-mat-quick">Surface</label>
          <select id="mb-mat-quick" value={content.material} onchange={(e) => set({ material: e.currentTarget.value as MapBlocksMaterial })}>
            {#each Object.entries(MAP_BLOCKS_MATERIALS) as [value, m] (value)}<option {value}>{m.label}</option>{/each}
          </select>
        </div>
      </div>
    {:else if activeTab === 'wall'}
      <div class="section">
        <span class="section-label">Architecture</span>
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
        {#each ['cols', 'rows', 'depth', 'bevel', 'relief', 'grout'] as key (key)}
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
            <option value="sculpted">Seams and relief</option>
            <option value="exact">Flat front</option>
          </select>
        </div>
      </div>

      <div class="section">
        <span class="section-label">Roles & frame lock</span>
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
    {:else if activeTab === 'motion'}
      <div class="section">
        <span class="section-label">Behavior</span>
        <div class="button-grid">
          {#each MAP_BLOCKS_BEHAVIORS as b (b.value)}
            <button class="secondary-button" class:active={content.behavior === b.value} title={b.description} onclick={() => set({ behavior: b.value })}>{b.label}</button>
          {/each}
        </div>
        {#if content.behavior === 'splitFlap'}
          <div class="property-row">
            <label for="mb-flip">Flip axis</label>
            <select id="mb-flip" value={content.louverAxis} onchange={(e) => set({ louverAxis: e.currentTarget.value as MapBlocksContent['louverAxis'] })}>
              <option value="horizontal">Horizontal</option>
              <option value="vertical">Vertical</option>
            </select>
          </div>
          <p class="hint">Use a grid for a seamless reverse image. Set Open to 1 to show the chamber layer.</p>
        {/if}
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
        {#each motionKeys as key (key)}
          {@const p = param(key)}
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
        <span class="section-label">Audio & seed</span>
        {#each ['audio', 'memory', 'seed'] as key (key)}
          {@const p = param(key as MapBlocksNumberKey)}
          <div class="property-row">
            <label for="mb-{p.key}">{p.label}</label>
            <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
            <span class="value">{shown(p.key, content[p.key])}</span>
          </div>
        {/each}
      </div>
    {:else}
      <div class="section">
        <span class="section-label">3D Chamber</span>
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
              <option value="">— Glowing vault —</option>
              {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
              {#if content.revealLayerId && !candidates.some((l) => l.id === content.revealLayerId)}
                <option value={content.revealLayerId}>Missing layer</option>
              {/if}
            </select>
          </div>
          <p class="hint">Shows the layer's live output inside the 3D recessed vault behind the stonework.</p>
          {#if roomProblem}<p class="warning">{roomProblem}</p>{/if}
        {:else if content.room === 'alpha'}
          <p class="hint">The opening is transparent: layers below show through.</p>
        {/if}
        {#if content.room !== 'alpha'}
          <div class="property-row">
            <label for="mb-glow">Chamber tint</label>
            <input id="mb-glow" type="color" value={hex(content.glowColor)} oninput={(e) => set({ glowColor: fromHex(e.currentTarget.value) })} />
          </div>
        {/if}
        {#each (content.room === 'alpha' ? ['cavityDepth'] : ['cavityDepth', 'roomGain', 'roomShadow', 'edgeBounce', 'seamGlow', 'chamberLight', 'lightShafts', 'recessAO']) as key (key)}
          {@const p = param(key as MapBlocksNumberKey)}
          <div class="property-row">
            <label for="mb-{p.key}">{p.label}</label>
            <input id="mb-{p.key}" type="range" min={p.min} max={p.max} step={p.step} value={content[p.key]} oninput={(e) => setNumber(p.key, e.currentTarget.value)} />
            <span class="value">{shown(p.key, content[p.key])}</span>
          </div>
        {/each}
      </div>

      <div class="section">
        <span class="section-label">Lighting & optics</span>
        {#each ['lightAngle', 'lightElevation', 'lightPower', 'rimPower', 'shadowSoftness', 'fill', 'bloom', 'ssr', 'studioStrips', 'motionBlur', 'perspective', 'exposure'] as key (key)}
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
    {/if}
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
    gap: 8px;
  }

  .panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  h3 {
    margin: 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
  }

  .badge {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ga-ink-1);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: 999px;
    padding: 2px 7px;
  }

  .hero-perform {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
  }

  .cue-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }

  .cue-btn {
    height: 24px;
    padding: 0 4px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-panel, #17191f);
    color: var(--ga-ink-1);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cue-btn:hover {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .cue-btn.accent {
    border-color: rgba(255, 138, 56, 0.55);
    color: #ffb072;
  }

  .tab-bar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 3px;
    background: var(--ga-sub);
    padding: 3px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-1);
  }

  .tab-btn {
    height: 24px;
    border: none;
    border-radius: calc(var(--ga-r-hard) - 2px);
    background: transparent;
    color: var(--ga-ink-2);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .tab-btn.active {
    background: var(--ga-panel, #1e2128);
    color: var(--ga-ink-0);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  }

  .section {
    border-top: 1px solid var(--ga-line-1);
    padding: 10px 0 4px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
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

  .look-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }

  .look-card {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 7px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    cursor: pointer;
    text-align: left;
    min-width: 0;
  }

  .look-card:hover {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .look-card.active {
    border-color: var(--look-accent, var(--ga-selection-line));
    background: rgba(255, 255, 255, 0.04);
    color: var(--ga-ink-0);
  }

  .look-swatch {
    width: 10px;
    height: 24px;
    border-radius: 3px;
    flex-shrink: 0;
    background: linear-gradient(180deg, var(--look-accent), rgba(20, 22, 28, 0.9));
    box-shadow: 0 0 8px color-mix(in srgb, var(--look-accent) 45%, transparent);
  }

  .look-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .look-title {
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .look-tag {
    font-size: 9.5px;
    color: var(--ga-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .property-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--ga-control-h);
  }

  .property-row > label:first-child {
    width: 100px;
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
    width: 38px;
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
    gap: 5px;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-control);
  }

  .check-row.compact {
    font-size: 10.5px;
    color: var(--ga-ink-2);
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
