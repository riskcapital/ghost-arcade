<script lang="ts">
  /**
   * Map Blocks Studio — simple, alive, transparent-first 3D geometric art &
   * architectural mapping generator with built-in transport & scene sequencer.
   */
  import { onDestroy } from 'svelte';
  import { project, selectedLayer } from '../stores/layers';
  import {
    DEFAULT_GALLERY_SEQUENCE,
    MAP_BLOCKS_BEHAVIORS,
    MAP_BLOCKS_LAYOUTS,
    MAP_BLOCKS_LOOKS,
    MAP_BLOCKS_MATERIALS,
    MAP_BLOCKS_PARAMS,
    MAP_BLOCKS_ROLES,
    MAP_BLOCKS_SYMMETRIES,
    MAP_BLOCKS_WAVE_SHAPES,
    applyMapBlocksLook,
    densityToGrid,
    mapBlocksCellRole,
    mapBlocksPaintGrid,
    mapBlocksRevealCandidates,
    mapBlocksRevealProblem,
    normalizeMapBlocksContent,
    paintMapBlocksCell,
    type MapBlocksContent,
    type MapBlocksEase,
    type MapBlocksMaterial,
    type MapBlocksNumberKey,
    type MapBlocksPlayMode,
    type MapBlocksRole,
    type MapBlocksRoom,
    type MapBlocksSymmetry,
    type MapBlocksWaveShape,
  } from '../forge/mapBlocks';

  const layer = $derived($selectedLayer?.type === 'map-blocks' ? $selectedLayer : null);
  const content = $derived(normalizeMapBlocksContent(layer?.mapBlocksContent));
  const layers = $derived($project.layers);
  const candidates = $derived(layer ? mapBlocksRevealCandidates(layer.id, layers) : []);
  const facadeProblem = $derived(layer && content.facadeLayerId ? mapBlocksRevealProblem(layer.id, content.facadeLayerId, layers) : null);
  const roomProblem = $derived(layer && content.room === 'layer' ? mapBlocksRevealProblem(layer.id, content.revealLayerId, layers) : null);
  const grid = $derived(mapBlocksPaintGrid(content));
  const param = (key: MapBlocksNumberKey) => MAP_BLOCKS_PARAMS.find((p) => p.key === key)!;
  const featuredLooks = MAP_BLOCKS_LOOKS.filter((l) => l.featured);
  const lookById = new Map(MAP_BLOCKS_LOOKS.map((l) => [l.id, l]));

  let showAdvanced = $state(false);
  let brush = $state<MapBlocksRole | 'erase'>('mover');
  let painting = $state(false);
  let seqIndex = $state(0);
  let seqDir = $state(1);
  let seqTimer: ReturnType<typeof setInterval> | null = null;

  function set(patch: Partial<MapBlocksContent>) {
    if (!layer) return;
    project.updateLayer(layer.id, { mapBlocksContent: normalizeMapBlocksContent({ ...content, ...patch }) });
  }

  function setNumber(key: MapBlocksNumberKey, value: string) {
    set({ [key]: Number(value) } as Partial<MapBlocksContent>);
  }

  function setDensity(value: string) {
    const d = Number(value);
    const { cols, rows } = densityToGrid(d, content.layout);
    set({ cols, rows });
  }

  const currentDensity = $derived(
    content.layout === 'louvers'
      ? Math.max(2, Math.round(content.cols / 2))
      : Math.max(2, Math.min(32, content.rows)),
  );

  function applyPreset(id: string, keepBackground = true) {
    const next = applyMapBlocksLook(content, id, true);
    // Preserve user's Transparent/Black/Room choice when switching visual presets unless Look requires Room.
    if (keepBackground && content.room !== 'layer') {
      set({ ...next, room: content.room, playing: content.playing, playMode: content.playMode });
    } else {
      set({ ...next, playing: content.playing, playMode: content.playMode });
    }
  }

  function triggerOnce() {
    set({ playMode: 'once', playing: true, playOrigin: performance.now() / 1000 });
  }

  // Built-in Auto-Sequencer: steps cleanly through `content.sequenceIds`.
  function clearSeqTimer() {
    if (seqTimer !== null) {
      clearInterval(seqTimer);
      seqTimer = null;
    }
  }

  $effect(() => {
    clearSeqTimer();
    if (!layer || !content.sequenceEnabled || content.sequenceIds.length < 2) return;
    const layerId = layer.id;
    const ms = Math.max(1500, Math.round(content.sequenceSeconds * 1000));
    seqTimer = setInterval(() => {
      const latest = $project.layers.find((l) => l.id === layerId);
      if (!latest || latest.type !== 'map-blocks') {
        clearSeqTimer();
        return;
      }
      const cur = normalizeMapBlocksContent(latest.mapBlocksContent);
      if (!cur.sequenceEnabled || cur.sequenceIds.length < 2) return;
      const len = cur.sequenceIds.length;
      if (cur.sequenceMode === 'pingpong') {
        let nextIdx = seqIndex + seqDir;
        if (nextIdx >= len) {
          seqDir = -1;
          nextIdx = Math.max(0, len - 2);
        } else if (nextIdx < 0) {
          seqDir = 1;
          nextIdx = Math.min(len - 1, 1);
        }
        seqIndex = nextIdx;
      } else {
        seqIndex = (seqIndex + 1) % len;
      }
      const nextLookId = cur.sequenceIds[seqIndex];
      const applied = applyMapBlocksLook(cur, nextLookId, true);
      project.updateLayer(layerId, {
        mapBlocksContent: normalizeMapBlocksContent({
          ...applied,
          room: cur.room,
          playing: true,
          playMode: cur.playMode === 'manual' ? 'pingpong' : cur.playMode,
          sequenceEnabled: true,
          sequenceIds: cur.sequenceIds,
          sequenceSeconds: cur.sequenceSeconds,
          sequenceMode: cur.sequenceMode,
        }),
      });
    }, ms);
    return clearSeqTimer;
  });

  onDestroy(clearSeqTimer);

  function toggleGalleryShow() {
    if (content.sequenceEnabled) {
      set({ sequenceEnabled: false });
      return;
    }
    const ids = content.sequenceIds.length >= 2 ? content.sequenceIds : [...DEFAULT_GALLERY_SEQUENCE];
    seqIndex = 0;
    seqDir = 1;
    const first = applyMapBlocksLook(content, ids[0], true);
    set({
      ...first,
      room: content.room,
      playing: true,
      playMode: content.playMode === 'manual' ? 'pingpong' : content.playMode,
      sequenceEnabled: true,
      sequenceIds: ids,
    });
  }

  function addCurrentToSequence() {
    const id = content.look && lookById.has(content.look) ? content.look : 'cube-relief';
    set({ sequenceIds: [...content.sequenceIds, id].slice(0, 16) });
  }

  function removeSeqStep(index: number) {
    const next = content.sequenceIds.filter((_, i) => i !== index);
    set({ sequenceIds: next.length ? next : ['cube-relief'], sequenceEnabled: next.length >= 2 ? content.sequenceEnabled : false });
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
  <div class="mb-studio">
    <div class="mb-head">
      <h3>Map Blocks</h3>
      <span class="mb-pill">{content.room === 'alpha' ? 'Transparent void' : content.room === 'black' ? 'Black void' : '3D Chamber'}</span>
    </div>

    <!-- 1. TRANSPORT (Always Visible) -->
    <div class="mb-card">
      <div class="transport-top">
        <button
          class="play-btn"
          class:active={content.playing && content.playMode !== 'manual'}
          onclick={() => set({ playing: !content.playing, playMode: content.playMode === 'manual' ? 'pingpong' : content.playMode })}
          title="Play or pause automatic animation"
        >
          {content.playing && content.playMode !== 'manual' ? '⏸ Pause' : '▶ Play'}
        </button>
        <div class="seg-group">
          {#each ([['pingpong', 'Ping-Pong'], ['loop', 'Loop'], ['once', 'Once'], ['manual', 'Manual']] as const) as [mode, label] (mode)}
            <button
              class="seg-btn"
              class:active={content.playMode === mode}
              onclick={() => mode === 'once' ? triggerOnce() : set({ playMode: mode as MapBlocksPlayMode, playing: mode !== 'manual' })}
            >{label}</button>
          {/each}
        </div>
      </div>

      <div class="row">
        <label for="mb-speed">Speed</label>
        <input id="mb-speed" type="range" min="0" max="2.5" step="0.01" value={content.speed} oninput={(e) => setNumber('speed', e.currentTarget.value)} />
        <span class="val">{content.speed.toFixed(2)}</span>
      </div>

      {#if content.playMode === 'manual' || !content.playing}
        <div class="row">
          <label for="mb-open">Progress</label>
          <input id="mb-open" type="range" min="0" max="1" step="0.001" value={content.open} oninput={(e) => setNumber('open', e.currentTarget.value)} />
          <span class="val">{Math.round(content.open * 100)}%</span>
        </div>
      {:else}
        <div class="row">
          <label for="mb-ease">Feel</label>
          <div class="seg-group flex1">
            {#each ([['smooth', 'Smooth'], ['bounce', 'Elastic'], ['sharp', 'Snappy'], ['linear', 'Linear']] as const) as [ez, label] (ez)}
              <button class="seg-btn" class:active={content.ease === ez} onclick={() => set({ ease: ez as MapBlocksEase })}>{label}</button>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <!-- 2. PRESETS -->
    <div class="mb-section">
      <div class="sec-head">
        <span class="sec-label">Presets</span>
        <button class="mini-btn" class:accent={content.sequenceEnabled} onclick={toggleGalleryShow} title="Auto-cycle through a sequence of geometric scenes">
          {content.sequenceEnabled ? '■ Stop Sequence' : '▶ Play Sequence'}
        </button>
      </div>
      <div class="preset-grid">
        {#each featuredLooks as look (look.id)}
          <button
            class="preset-card"
            class:active={content.look === look.id}
            style="--accent: {look.accent}"
            onclick={() => applyPreset(look.id)}
          >
            <span class="swatch"></span>
            <span class="ptext">
              <span class="ptitle">{look.label}</span>
              <span class="ptag">{look.tag}</span>
            </span>
          </button>
        {/each}
      </div>
    </div>

    <!-- 3. BUILT-IN SEQUENCER -->
    <div class="mb-section">
      <div class="sec-head">
        <span class="sec-label">Scene Sequence</span>
        <button class="mini-btn" onclick={addCurrentToSequence} title="Append current preset to sequence">+ Add current</button>
      </div>
      <div class="seq-chips">
        {#each content.sequenceIds as id, i (i)}
          {@const item = lookById.get(id)}
          <span class="seq-chip" class:active={content.sequenceEnabled && seqIndex === i}>
            <button class="chip-jump" onclick={() => { seqIndex = i; applyPreset(id); }}>{i + 1}. {item?.label ?? id}</button>
            <button class="chip-x" aria-label="Remove step" onclick={() => removeSeqStep(i)}>×</button>
          </span>
        {/each}
      </div>
      <div class="row">
        <label for="mb-seq-sec">Step (s)</label>
        <input id="mb-seq-sec" type="range" min="1.5" max="30" step="0.5" value={content.sequenceSeconds} oninput={(e) => setNumber('sequenceSeconds', e.currentTarget.value)} />
        <span class="val">{content.sequenceSeconds.toFixed(1)}s</span>
      </div>
    </div>

    <!-- 4. CORE SCULPT (Simple, High-Impact Controls) -->
    <div class="mb-section">
      <span class="sec-label">Shape & Motion</span>
      <div class="pill-wrap">
        {#each MAP_BLOCKS_LAYOUTS as l (l.value)}
          <button class="pill-btn" class:active={content.layout === l.value} onclick={() => set({ layout: l.value })}>{l.label}</button>
        {/each}
      </div>
      <div class="row">
        <label for="mb-density">Density</label>
        <input id="mb-density" type="range" min="3" max="28" step="1" value={currentDensity} oninput={(e) => setDensity(e.currentTarget.value)} />
        <span class="val">{content.cols}×{content.rows}</span>
      </div>
      <div class="row">
        <label for="mb-behavior">Motion</label>
        <select id="mb-behavior" value={content.behavior} onchange={(e) => set({ behavior: e.currentTarget.value as MapBlocksContent['behavior'] })}>
          {#each MAP_BLOCKS_BEHAVIORS as b (b.value)}<option value={b.value}>{b.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label for="mb-sym">Symmetry</label>
        <select id="mb-sym" value={content.symmetry} onchange={(e) => set({ symmetry: e.currentTarget.value as MapBlocksSymmetry })}>
          {#each MAP_BLOCKS_SYMMETRIES as s (s.value)}<option value={s.value}>{s.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label for="mb-wave">Pattern</label>
        <select id="mb-wave" value={content.waveShape} onchange={(e) => set({ waveShape: e.currentTarget.value as MapBlocksWaveShape })}>
          {#each MAP_BLOCKS_WAVE_SHAPES as w (w.value)}<option value={w.value}>{w.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label for="mb-depth">Depth</label>
        <input id="mb-depth" type="range" min="0.05" max="2.5" step="0.01" value={content.depth} oninput={(e) => setNumber('depth', e.currentTarget.value)} />
        <span class="val">{content.depth.toFixed(2)}</span>
      </div>
      <div class="row">
        <label for="mb-extrude">Extrude</label>
        <input id="mb-extrude" type="range" min="-2" max="2.5" step="0.01" value={content.extrusion} oninput={(e) => setNumber('extrusion', e.currentTarget.value)} />
        <span class="val">{content.extrusion.toFixed(2)}</span>
      </div>
    </div>

    <!-- 5. LOOK & BACKGROUND -->
    <div class="mb-section">
      <span class="sec-label">Background & Surface</span>
      <div class="row">
        <label>Openings</label>
        <div class="seg-group flex1">
          {#each ([['alpha', 'Transparent'], ['black', 'Black'], ['layer', 'Layer'], ['glow', 'Glow']] as const) as [rm, label] (rm)}
            <button class="seg-btn" class:active={content.room === rm} onclick={() => set({ room: rm as MapBlocksRoom })}>{label}</button>
          {/each}
        </div>
      </div>
      {#if content.room === 'layer'}
        <div class="row">
          <label for="mb-room-src">Inside layer</label>
          <select id="mb-room-src" value={content.revealLayerId ?? ''} onchange={(e) => set({ revealLayerId: e.currentTarget.value || null })}>
            <option value="">— Pick layer —</option>
            {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
          </select>
        </div>
        {#if roomProblem}<p class="warn">{roomProblem}</p>{/if}
      {/if}
      <div class="row">
        <label for="mb-mat">Surface</label>
        <select id="mb-mat" value={content.material} onchange={(e) => set({ material: e.currentTarget.value as MapBlocksMaterial })}>
          {#each Object.entries(MAP_BLOCKS_MATERIALS) as [value, m] (value)}<option {value}>{m.label}</option>{/each}
        </select>
        <input type="color" class="color-dot" title="Tint surface" value={hex(content.surfaceTint)} oninput={(e) => set({ surfaceTint: fromHex(e.currentTarget.value) })} />
      </div>
      <div class="row">
        <label for="mb-light-ang">Light angle</label>
        <input id="mb-light-ang" type="range" min="-89" max="89" step="1" value={content.lightAngle} oninput={(e) => setNumber('lightAngle', e.currentTarget.value)} />
        <span class="val">{Math.round(content.lightAngle)}°</span>
      </div>
      <div class="row">
        <label for="mb-fill">Fill light</label>
        <input id="mb-fill" type="range" min="0" max="1" step="0.01" value={content.fill} oninput={(e) => setNumber('fill', e.currentTarget.value)} />
        <span class="val">{content.fill.toFixed(2)}</span>
      </div>
    </div>

    <!-- 6. COLLAPSIBLE ADVANCED / BUILDING MAPPING -->
    <div class="mb-section">
      <button class="adv-toggle" onclick={() => (showAdvanced = !showAdvanced)}>
        <span>Advanced · Building Mapping & Optics</span>
        <span>{showAdvanced ? '▾' : '▸'}</span>
      </button>

      {#if showAdvanced}
        <div class="adv-body">
          <span class="sub-label">Front Face Media</span>
          <div class="row">
            <label for="mb-facade">Front layer</label>
            <select id="mb-facade" value={content.facadeLayerId ?? ''} onchange={(e) => set({ facadeLayerId: e.currentTarget.value || null })}>
              <option value="">— Material only —</option>
              {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
            </select>
          </div>
          {#if facadeProblem}<p class="warn">{facadeProblem}</p>{/if}
          {#if content.facadeLayerId}
            {#each (['facadeMix', 'facadeEmission'] as const) as key (key)}
              {@const p = param(key)}
              <div class="row">
                <label for="mb-{key}">{p.label}</label>
                <input id="mb-{key}" type="range" min={p.min} max={p.max} step={p.step} value={content[key]} oninput={(e) => setNumber(key, e.currentTarget.value)} />
                <span class="val">{shown(key, content[key])}</span>
              </div>
            {/each}
          {/if}

          <span class="sub-label">Fine Grid, Wave & Audio</span>
          {#each (['cols', 'rows', 'bevel', 'grout', 'relief', 'waveSpread', 'waveAngle', 'turn', 'audio', 'memory', 'seed'] as const) as key (key)}
            {@const p = param(key)}
            <div class="row">
              <label for="mb-{key}">{p.label}</label>
              <input id="mb-{key}" type="range" min={p.min} max={p.max} step={p.step} value={content[key]} oninput={(e) => setNumber(key, e.currentTarget.value)} />
              <span class="val">{shown(key, content[key])}</span>
            </div>
          {/each}

          <span class="sub-label">Lighting, Optics & Frame Lock</span>
          {#each (['perspective', 'lightElevation', 'lightPower', 'rimPower', 'shadowSoftness', 'bloom', 'ssr', 'motionBlur', 'seamGlow', 'edgeBounce', 'lightShafts', 'perimeterLock', 'perimeterWidth'] as const) as key (key)}
            {@const p = param(key)}
            <div class="row">
              <label for="mb-{key}">{p.label}</label>
              <input id="mb-{key}" type="range" min={p.min} max={p.max} step={p.step} value={content[key]} oninput={(e) => setNumber(key, e.currentTarget.value)} />
              <span class="val">{shown(key, content[key])}</span>
            </div>
          {/each}

          <span class="sub-label">Architectural Roles (Lock / Move / Cutout)</span>
          <div class="seg-group">
            {#each MAP_BLOCKS_ROLES as r (r.value)}
              <button class="seg-btn" class:active={brush === r.value} title={r.description} onclick={() => (brush = r.value)}>{r.label}</button>
            {/each}
            <button class="seg-btn" class:active={brush === 'erase'} onclick={() => (brush = 'erase')}>Clear</button>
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
                onpointerdown={(e) => { e.preventDefault(); painting = true; paint(col, row); }}
                onpointerenter={() => { if (painting) paint(col, row); }}
              ></div>
            {/each}
          </div>
          <button class="mini-btn wide" onclick={() => set({ regions: [] })} disabled={content.regions.length === 0}>Clear painted roles</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .mb-studio {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: var(--ga-text-body);
    color: var(--ga-ink-0);
    overflow-y: auto;
    max-height: 100%;
  }

  .mb-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h3 {
    margin: 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
  }

  .mb-pill {
    font-size: 10px;
    font-weight: 600;
    color: var(--ga-ink-1);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: 999px;
    padding: 2px 8px;
  }

  .mb-card {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 8px;
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
  }

  .transport-top {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .play-btn {
    height: 26px;
    padding: 0 10px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-panel, #17191f);
    color: var(--ga-ink-0);
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    flex-shrink: 0;
  }

  .play-btn.active {
    border-color: rgba(110, 210, 160, 0.7);
    color: #8df0be;
  }

  .seg-group {
    display: flex;
    gap: 2px;
    background: var(--ga-panel, #13151a);
    padding: 2px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-1);
    flex: 1;
    min-width: 0;
  }

  .seg-btn {
    flex: 1;
    min-width: 0;
    height: 22px;
    border: none;
    border-radius: calc(var(--ga-r-hard) - 2px);
    background: transparent;
    color: var(--ga-ink-2);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .seg-btn.active {
    background: var(--ga-sub, #252933);
    color: var(--ga-ink-0);
  }

  .mb-section {
    border-top: 1px solid var(--ga-line-1);
    padding-top: 9px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sec-label,
  .sub-label {
    font-size: var(--ga-text-eyebrow);
    font-weight: 700;
    color: var(--ga-ink-2);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
  }

  .sub-label {
    margin-top: 6px;
  }

  .preset-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }

  .preset-card {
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

  .preset-card:hover {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .preset-card.active {
    border-color: var(--accent, var(--ga-selection-line));
    background: rgba(255, 255, 255, 0.06);
    color: var(--ga-ink-0);
  }

  .swatch {
    width: 8px;
    height: 22px;
    border-radius: 3px;
    flex-shrink: 0;
    background: linear-gradient(180deg, var(--accent), rgba(20, 22, 28, 0.85));
  }

  .ptext {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .ptitle {
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ptag {
    font-size: 9.5px;
    color: var(--ga-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .seq-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .seq-chip {
    display: inline-flex;
    align-items: center;
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: 999px;
    padding: 1px 4px 1px 7px;
    gap: 3px;
  }

  .seq-chip.active {
    border-color: #8df0be;
    background: rgba(110, 210, 160, 0.14);
  }

  .chip-jump,
  .chip-x {
    background: transparent;
    border: none;
    color: var(--ga-ink-1);
    font-size: 10.5px;
    cursor: pointer;
    padding: 0 2px;
  }

  .chip-x:hover {
    color: #ff8a8a;
  }

  .pill-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pill-btn {
    height: 23px;
    padding: 0 8px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .pill-btn.active {
    border-color: var(--ga-selection-line, #eef0f4);
    color: var(--ga-ink-0);
    background: rgba(255, 255, 255, 0.08);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
  }

  .row > label:first-child {
    width: 78px;
    flex-shrink: 0;
    color: var(--ga-ink-1);
    font-size: 11.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row input[type='range'],
  .row select,
  .flex1 {
    flex: 1;
    min-width: 0;
  }

  .row select {
    height: 25px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    font-size: 11.5px;
  }

  .color-dot {
    width: 26px;
    height: 24px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: transparent;
    padding: 0;
    cursor: pointer;
  }

  .val {
    width: 38px;
    text-align: right;
    color: var(--ga-ink-2);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .mini-btn {
    height: 22px;
    padding: 0 8px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .mini-btn.accent {
    border-color: rgba(110, 210, 160, 0.7);
    color: #8df0be;
  }

  .mini-btn.wide {
    width: 100%;
    height: 25px;
  }

  .adv-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 6px 8px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .adv-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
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

  .warn {
    margin: 0;
    font-size: 11px;
    color: #ffb072;
  }
</style>
