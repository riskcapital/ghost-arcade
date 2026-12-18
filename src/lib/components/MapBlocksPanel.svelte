<script lang="ts">
  /**
   * Map Blocks Studio — sculptural 3D geometric art & architectural mapping
   * designer. Build custom patterns, save reusable presets, and drag any
   * preset straight onto the Show Timeline.
   */
  import { project, selectedLayer } from '../stores/layers';
  import {
    MAP_BLOCKS_BEHAVIORS,
    MAP_BLOCKS_CATEGORIES,
    MAP_BLOCKS_LAYOUTS,
    MAP_BLOCKS_LOOKS,
    MAP_BLOCKS_MATERIALS,
    MAP_BLOCKS_PARAMS,
    MAP_BLOCKS_ROLES,
    MAP_BLOCKS_SYMMETRIES,
    MAP_BLOCKS_WAVE_SHAPES,
    applyMapBlocksLook,
    defaultClipTimingForBehavior,
    densityToGrid,
    mapBlocksCellRole,
    mapBlocksLookContent,
    mapBlocksPaintGrid,
    mapBlocksRevealCandidates,
    mapBlocksRevealProblem,
    normalizeMapBlocksContent,
    paintMapBlocksCell,
    type MapBlocksCategory,
    type MapBlocksClipTiming,
    type MapBlocksContent,
    type MapBlocksEase,
    type MapBlocksLook,
    type MapBlocksMaterial,
    type MapBlocksNumberKey,
    type MapBlocksPlayMode,
    type MapBlocksRole,
    type MapBlocksRoom,
    type MapBlocksSymmetry,
    type MapBlocksWaveShape,
  } from '../forge/mapBlocks';
  import { apparitionAvailable } from '../features';

  // The wall is drawn by the Apparition engine: a build without it keeps the settings and draws nothing.
  const engineReady = apparitionAvailable();
  import {
    duplicateMapBlocksPreset,
    mapBlocksPresets,
    removeMapBlocksPreset,
    saveMapBlocksPreset,
    updateMapBlocksPreset,
    type MapBlocksUserPreset,
  } from '../stores/mapBlocksPresets';
  import { activeBlock, setBlockMapBlocksContent, setBlockMapBlocksTiming } from '../show/tracks/showBlockEdit';
  import { MEDIA_SOURCE_DRAG_TYPE } from './show/timeline/clipMedia';
  import { clipFromMappingLayer } from '../vj/clipFromLayer';
  import { sendClipToDeck } from '../vj/sendToDeck';
  import { showToast } from '../stores/errorToast';

  const blockTarget = $derived($activeBlock?.clip.media.kind === 'map-blocks' ? $activeBlock : null);
  const layer = $derived(blockTarget ? blockTarget.layer : $selectedLayer?.type === 'map-blocks' ? $selectedLayer : null);
  const isClipEdit = $derived(!!blockTarget);
  const clipTiming = $derived<MapBlocksClipTiming>(
    blockTarget?.clip.media.mapBlocksTiming ?? defaultClipTimingForBehavior(normalizeMapBlocksContent(layer?.mapBlocksContent).behavior),
  );
  const content = $derived(normalizeMapBlocksContent(layer?.mapBlocksContent));
  const layers = $derived($project.layers);
  const candidates = $derived(layer ? mapBlocksRevealCandidates(layer.id, layers) : []);
  const facadeProblem = $derived(layer && content.facadeLayerId ? mapBlocksRevealProblem(layer.id, content.facadeLayerId, layers) : null);
  const roomProblem = $derived(layer && content.room === 'layer' ? mapBlocksRevealProblem(layer.id, content.revealLayerId, layers) : null);
  const grid = $derived(mapBlocksPaintGrid(content));
  const param = (key: MapBlocksNumberKey) => MAP_BLOCKS_PARAMS.find((p) => p.key === key)!;
  const featuredLooks = MAP_BLOCKS_LOOKS.filter((l) => l.featured);

  let category = $state<'all' | 'mine' | MapBlocksCategory>('all');
  let searchQuery = $state('');
  let showSaveBox = $state(false);
  let newPresetName = $state('');
  let showAdvanced = $state(false);
  let brush = $state<MapBlocksRole | 'erase'>('mover');
  let painting = $state(false);

  const filteredLooks = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return featuredLooks.filter((l) => {
      if (category === 'mine') return false;
      if (category !== 'all' && l.category !== category) return false;
      if (!q) return true;
      return l.label.toLowerCase().includes(q) || l.tag.toLowerCase().includes(q);
    });
  });

  const filteredUserPresets = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (category !== 'all' && category !== 'mine') return [];
    return $mapBlocksPresets.filter((p) => !q || p.name.toLowerCase().includes(q) || p.tag.toLowerCase().includes(q));
  });

  function set(patch: Partial<MapBlocksContent>, continuous = true) {
    if (!layer) return;
    const next = normalizeMapBlocksContent({ ...content, ...patch });
    if (blockTarget) {
      setBlockMapBlocksContent(next, continuous);
    } else {
      project.updateLayer(layer.id, { mapBlocksContent: next });
    }
  }

  function setNumber(key: MapBlocksNumberKey, value: string) {
    set({ [key]: Number(value) } as Partial<MapBlocksContent>, true);
  }

  function setDensity(value: string) {
    const d = Number(value);
    const { cols, rows } = densityToGrid(d, content.layout);
    set({ cols, rows }, true);
  }

  const currentDensity = $derived(
    content.layout === 'louvers'
      ? Math.max(2, Math.round(content.cols / 2))
      : Math.max(2, Math.min(32, content.rows)),
  );

  function applyPreset(id: string) {
    const next = applyMapBlocksLook(content, id, true);
    if (content.room !== 'layer') {
      set({ ...next, room: content.room, playing: content.playing, playMode: content.playMode }, false);
    } else {
      set({ ...next, playing: content.playing, playMode: content.playMode }, false);
    }
  }

  function applyUserPreset(preset: MapBlocksUserPreset) {
    set({
      ...preset.content,
      look: `user:${preset.id}`,
      facadeLayerId: content.facadeLayerId,
      revealLayerId: content.revealLayerId,
    }, false);
  }

  function handleSavePreset() {
    const fallback = `${content.layout.charAt(0).toUpperCase() + content.layout.slice(1)} ${content.behavior}`;
    const saved = saveMapBlocksPreset(newPresetName.trim() || fallback, content, { accent: hex(content.surfaceTint) });
    set({ look: `user:${saved.id}` }, false);
    newPresetName = '';
    showSaveBox = false;
  }

  function dragPresetPayload(name: string, presetContent: MapBlocksContent, lookId: string | undefined, e: DragEvent) {
    if (!e.dataTransfer) return;
    const payload = {
      id: lookId ? `map-blocks:${lookId}` : `map-blocks:custom`,
      type: 'map-blocks',
      name,
      src: `map-blocks://${lookId ?? 'custom'}`,
      mapBlocksContent: normalizeMapBlocksContent(presetContent),
      mapBlocksLookId: lookId,
      mapBlocksTiming: defaultClipTimingForBehavior(presetContent.behavior),
    };
    (window as any).__ghostVJMediaTrayDragPayload = payload;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData(MEDIA_SOURCE_DRAG_TYPE, JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', name);
  }

  function dragLookStart(look: MapBlocksLook, e: DragEvent) {
    dragPresetPayload(look.label, mapBlocksLookContent(look.id), look.id, e);
  }

  function dragUserStart(preset: MapBlocksUserPreset, e: DragEvent) {
    dragPresetPayload(preset.name, preset.content, `user:${preset.id}`, e);
  }

  function dragEnd() {
    setTimeout(() => { delete (window as any).__ghostVJMediaTrayDragPayload; }, 0);
  }

  /** A snapshot of this wall as a VJ clip, in the next empty deck cell. */
  function sendToDeck() {
    if (!layer) return;
    const clip = clipFromMappingLayer(layer);
    const place = clip ? sendClipToDeck(clip) : null;
    if (!place) showToast('The VJ deck has no room for another clip.', 'warning');
    else if (place.deck === 'B') showToast(`Sent to VJ deck B, layer ${place.layer + 1}, column ${place.column + 1}.`, 'info');
    else showToast(`Sent to VJ deck A, layer ${place.layer + 1}, column ${place.column + 1}.`, 'info');
  }

  function triggerOnce() {
    set({ playMode: 'once', playing: true, playOrigin: performance.now() / 1000 }, false);
  }

  function paint(col: number, row: number) {
    set({ regions: paintMapBlocksCell(content, col, row, brush === 'erase' ? null : brush) }, true);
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
      <h3>{isClipEdit ? `Clip · ${blockTarget?.clip.media.name ?? 'Map Blocks'}` : 'Map Blocks'}</h3>
      <span class="mb-head-side">
        <span class="mb-pill">{content.room === 'alpha' ? 'Transparent void' : content.room === 'black' ? 'Black void' : '3D Chamber'}</span>
        {#if !isClipEdit}
          <button class="mini-btn" onclick={sendToDeck} title="Add this wall to the VJ deck as a clip with its own copy of the geometry and look">Send to VJ deck</button>
        {/if}
      </span>
    </div>
    {#if !engineReady}
      <p class="hint">Needs the Apparition engine, which this build does not include. The settings are kept.</p>
    {/if}

    <!-- 1. TRANSPORT / TIMELINE CLIP TIMING -->
    {#if isClipEdit}
      <div class="mb-card">
        <div class="row">
          <label>Clip Motion</label>
          <div class="seg-group flex1">
            {#each ([['fit-open', 'Open'], ['fit-close', 'Build'], ['pingpong', 'In & Out'], ['wave', 'Wave']] as const) as [tm, label] (tm)}
              <button class="seg-btn" class:active={clipTiming === tm} onclick={() => setBlockMapBlocksTiming(tm)}>{label}</button>
            {/each}
          </div>
        </div>
        <div class="row">
          <label for="mb-ease">Feel</label>
          <div class="seg-group flex1">
            {#each ([['smooth', 'Smooth'], ['bounce', 'Elastic'], ['sharp', 'Snappy'], ['linear', 'Linear']] as const) as [ez, label] (ez)}
              <button class="seg-btn" class:active={content.ease === ez} onclick={() => set({ ease: ez as MapBlocksEase }, false)}>{label}</button>
            {/each}
          </div>
        </div>
        {#if clipTiming === 'wave'}
          <div class="row">
            <label for="mb-speed">Wave Speed</label>
            <input id="mb-speed" type="range" min="0" max="2.5" step="0.01" value={content.speed} oninput={(e) => setNumber('speed', e.currentTarget.value)} />
            <span class="val">{content.speed.toFixed(2)}</span>
          </div>
        {/if}
        <p class="hint">Stretch this clip in the Timeline to set its exact build/open length.</p>
      </div>
    {:else}
      <div class="mb-card">
        <div class="transport-top">
          <button
            class="play-btn"
            class:active={content.playing && content.playMode !== 'manual'}
            onclick={() => set({ playing: !content.playing, playMode: content.playMode === 'manual' ? 'pingpong' : content.playMode }, false)}
            title="Play or pause automatic animation"
          >
            {content.playing && content.playMode !== 'manual' ? '⏸ Pause' : '▶ Play'}
          </button>
          <div class="seg-group">
            {#each ([['pingpong', 'Ping-Pong'], ['loop', 'Loop'], ['once', 'Once'], ['manual', 'Manual']] as const) as [mode, label] (mode)}
              <button
                class="seg-btn"
                class:active={content.playMode === mode}
                onclick={() => mode === 'once' ? triggerOnce() : set({ playMode: mode as MapBlocksPlayMode, playing: mode !== 'manual' }, false)}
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
                <button class="seg-btn" class:active={content.ease === ez} onclick={() => set({ ease: ez as MapBlocksEase }, false)}>{label}</button>
              {/each}
            </div>
          </div>
        {/if}

        <div class="row">
          <label>Music motion</label>
          <button
            class="seg-btn mm-btn"
            class:active={!!content.musicMotion?.on}
            onclick={() => set({ musicMotion: { on: !content.musicMotion?.on, amount: content.musicMotion?.amount ?? 0.7 } }, false)}
            title="Smooth spring-eased musical glide and breathing (no strobing)"
          >{content.musicMotion?.on ? 'On · Smooth' : 'Off'}</button>
          {#if content.musicMotion?.on}
            <input
              aria-label="Music motion amount"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={content.musicMotion.amount}
              oninput={(e) => set({ musicMotion: { on: true, amount: Number(e.currentTarget.value) } }, true)}
            />
            <span class="val">{Math.round(content.musicMotion.amount * 100)}%</span>
          {/if}
        </div>
      </div>
    {/if}

    <!-- 2. PRESETS + CUSTOM PRESETS CREATOR -->
    <div class="mb-section">
      <div class="sec-head">
        <span class="sec-label">Presets ({featuredLooks.length + $mapBlocksPresets.length})</span>
        <button class="mini-btn accent" onclick={() => (showSaveBox = !showSaveBox)} title="Save your current pattern & settings as a reusable preset">
          {showSaveBox ? 'Cancel' : '+ Save Preset'}
        </button>
      </div>

      {#if showSaveBox}
        <div class="save-box">
          <input
            type="text"
            class="save-input"
            placeholder="Name your preset (e.g. Cathedral Shatter)"
            bind:value={newPresetName}
            onkeydown={(e) => { if (e.key === 'Enter') handleSavePreset(); }}
          />
          <button class="mini-btn accent" onclick={handleSavePreset}>Save</button>
        </div>
      {/if}

      <div class="cat-bar">
        <button class="cat-pill" class:active={category === 'all'} onclick={() => (category = 'all')}>All</button>
        {#if $mapBlocksPresets.length > 0}
          <button class="cat-pill" class:active={category === 'mine'} onclick={() => (category = 'mine')}>Mine ({$mapBlocksPresets.length})</button>
        {/if}
        {#each MAP_BLOCKS_CATEGORIES as c (c.id)}
          <button class="cat-pill" class:active={category === c.id} onclick={() => (category = c.id)}>{c.label}</button>
        {/each}
      </div>

      <input class="search-input" type="search" placeholder="Filter presets… (drag any card to Timeline)" bind:value={searchQuery} />

      {#if filteredUserPresets.length > 0}
        <span class="sub-label">My Presets</span>
        <div class="preset-grid">
          {#each filteredUserPresets as preset (preset.id)}
            <div class="preset-wrap">
              <button
                class="preset-card"
                class:active={content.look === `user:${preset.id}`}
                style="--accent: {preset.accent}"
                draggable="true"
                ondragstart={(e) => dragUserStart(preset, e)}
                ondragend={dragEnd}
                onclick={() => applyUserPreset(preset)}
                title="Click to apply · Drag onto any Timeline row"
              >
                <span class="swatch"></span>
                <span class="ptext">
                  <span class="ptitle">{preset.name}</span>
                  <span class="ptag">{preset.tag}</span>
                </span>
              </button>
              <div class="preset-acts">
                <button class="act-btn" title="Overwrite with current settings" onclick={() => updateMapBlocksPreset(preset.id, content)}>↻</button>
                <button class="act-btn" title="Duplicate preset" onclick={() => duplicateMapBlocksPreset(preset.id)}>⧉</button>
                <button class="act-btn del" title="Delete preset" onclick={() => removeMapBlocksPreset(preset.id)}>×</button>
              </div>
            </div>
          {/each}
        </div>
      {/if}

      {#if filteredLooks.length > 0}
        {#if filteredUserPresets.length > 0}<span class="sub-label">Built-in Presets</span>{/if}
        <div class="preset-grid scroll-presets">
          {#each filteredLooks as look (look.id)}
            <button
              class="preset-card"
              class:active={content.look === look.id}
              style="--accent: {look.accent}"
              draggable="true"
              ondragstart={(e) => dragLookStart(look, e)}
              ondragend={dragEnd}
              onclick={() => applyPreset(look.id)}
              title="Click to apply · Drag onto any Timeline row"
            >
              <span class="swatch"></span>
              <span class="ptext">
                <span class="ptitle">{look.label}</span>
                <span class="ptag">{look.tag}</span>
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- 3. SHAPE & MOTION -->
    <div class="mb-section">
      <span class="sec-label">Shape & Motion</span>
      <div class="pill-wrap">
        {#each MAP_BLOCKS_LAYOUTS as l (l.value)}
          <button class="pill-btn" class:active={content.layout === l.value} onclick={() => set({ layout: l.value }, false)}>{l.label}</button>
        {/each}
      </div>
      {#if content.layout === 'louvers'}
        <div class="row">
          <label>Axis</label>
          <div class="seg-group flex1">
            <button class="seg-btn" class:active={content.louverAxis === 'vertical'} onclick={() => set({ louverAxis: 'vertical' }, false)}>Vertical</button>
            <button class="seg-btn" class:active={content.louverAxis === 'horizontal'} onclick={() => set({ louverAxis: 'horizontal' }, false)}>Horizontal</button>
          </div>
        </div>
      {/if}
      <div class="row">
        <label for="mb-density">Density</label>
        <input id="mb-density" type="range" min="3" max="28" step="1" value={currentDensity} oninput={(e) => setDensity(e.currentTarget.value)} />
        <span class="val">{content.cols}×{content.rows}</span>
      </div>
      <div class="row">
        <label for="mb-behavior">Motion</label>
        <select id="mb-behavior" value={content.behavior} onchange={(e) => set({ behavior: e.currentTarget.value as MapBlocksContent['behavior'] }, false)}>
          {#each MAP_BLOCKS_BEHAVIORS as b (b.value)}<option value={b.value}>{b.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label for="mb-sym">Symmetry</label>
        <select id="mb-sym" value={content.symmetry} onchange={(e) => set({ symmetry: e.currentTarget.value as MapBlocksSymmetry }, false)}>
          {#each MAP_BLOCKS_SYMMETRIES as s (s.value)}<option value={s.value}>{s.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label for="mb-wave">Pattern</label>
        <select id="mb-wave" value={content.waveShape} onchange={(e) => set({ waveShape: e.currentTarget.value as MapBlocksWaveShape }, false)}>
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

    <!-- 4. BACKGROUND & SURFACE -->
    <div class="mb-section">
      <span class="sec-label">Background & Surface</span>
      <div class="row">
        <label>Openings</label>
        <div class="seg-group flex1">
          {#each ([['alpha', 'Transparent'], ['black', 'Black'], ['layer', 'Layer'], ['glow', 'Glow']] as const) as [rm, label] (rm)}
            <button class="seg-btn" class:active={content.room === rm} onclick={() => set({ room: rm as MapBlocksRoom }, false)}>{label}</button>
          {/each}
        </div>
      </div>
      {#if content.room === 'layer'}
        <div class="row">
          <label for="mb-room-src">Inside layer</label>
          <select id="mb-room-src" value={content.revealLayerId ?? ''} onchange={(e) => set({ revealLayerId: e.currentTarget.value || null }, false)}>
            <option value="">— Pick layer —</option>
            {#each candidates as l (l.id)}<option value={l.id} translate="no">{l.name}</option>{/each}
          </select>
        </div>
        {#if roomProblem}<p class="warn">{roomProblem}</p>{/if}
      {/if}
      <div class="row">
        <label for="mb-mat">Surface</label>
        <select id="mb-mat" value={content.material} onchange={(e) => set({ material: e.currentTarget.value as MapBlocksMaterial }, false)}>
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

    <!-- 5. COLLAPSIBLE ADVANCED / BUILDING MAPPING -->
    <div class="mb-section">
      <button class="adv-toggle" onclick={() => (showAdvanced = !showAdvanced)}>
        <span>Advanced · Combos, Optics & Mapping</span>
        <span>{showAdvanced ? '▾' : '▸'}</span>
      </button>

      {#if showAdvanced}
        <div class="adv-body">
          <span class="sub-label">Front Face Media</span>
          <div class="row">
            <label for="mb-facade">Front layer</label>
            <select id="mb-facade" value={content.facadeLayerId ?? ''} onchange={(e) => set({ facadeLayerId: e.currentTarget.value || null }, false)}>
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

          <span class="sub-label">Fine Grid, Wave & Physics</span>
          {#each (['cols', 'rows', 'bevel', 'grout', 'relief', 'waveSpread', 'waveAngle', 'turn', 'gravity', 'tumble', 'audio', 'memory', 'seed'] as const) as key (key)}
            {@const p = param(key)}
            <div class="row">
              <label for="mb-{key}">{p.label}</label>
              <input id="mb-{key}" type="range" min={p.min} max={p.max} step={p.step} value={content[key]} oninput={(e) => setNumber(key, e.currentTarget.value)} />
              <span class="val">{shown(key, content[key])}</span>
            </div>
          {/each}

          <span class="sub-label">Lighting, Optics & Frame Lock</span>
          {#each (['perspective', 'lightElevation', 'lightPower', 'rimPower', 'shadowSoftness', 'bloom', 'ssr', 'motionBlur', 'seamGlow', 'edgeBounce', 'lightShafts', 'perimeterLock', 'perimeterWidth', 'perimeterJagged'] as const) as key (key)}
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
          <button class="mini-btn wide" onclick={() => set({ regions: [] }, false)} disabled={content.regions.length === 0}>Clear painted roles</button>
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
    gap: 6px;
  }

  h3 {
    margin: 0;
    font-size: var(--ga-text-title);
    font-weight: var(--ga-weight-title);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mb-head-side {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .mb-pill {
    font-size: 10px;
    font-weight: 600;
    color: var(--ga-ink-1);
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: 999px;
    padding: 2px 8px;
    flex-shrink: 0;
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

  .hint {
    margin: 0;
    font-size: 10px;
    color: var(--ga-ink-2);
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
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    padding: 2px;
    flex: 1;
    min-width: 0;
  }

  .seg-group.flex1 { flex: 1; }

  .seg-btn {
    flex: 1;
    height: 22px;
    padding: 0 5px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: var(--ga-ink-2);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Music motion's switch stands alone: give it a frame and a fixed width
     so it reads as a button, with the amount slider beside it. */
  .seg-btn.mm-btn {
    flex: 0 0 76px;
    height: 24px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-panel, #13151a);
  }

  .seg-btn.active {
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    box-shadow: inset 0 0 0 1px var(--ga-line-2);
  }

  .mb-section {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line-1);
  }

  .sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sec-label {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ga-ink-2);
  }

  .sub-label {
    font-size: 10px;
    font-weight: 600;
    color: var(--ga-ink-1);
    margin-top: 4px;
  }

  .mini-btn {
    height: 24px;
    padding: 0 9px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .mini-btn.accent {
    border-color: rgba(130, 175, 255, 0.7);
    background: rgba(82, 120, 255, 0.16);
    color: #d8e6ff;
  }

  .mini-btn.wide { width: 100%; }
  .mini-btn:disabled { opacity: 0.45; cursor: default; }

  .save-box {
    display: flex;
    gap: 5px;
  }

  .save-input, .search-input {
    flex: 1;
    height: 24px;
    padding: 0 8px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-panel, #13151a);
    color: var(--ga-ink-0);
    font-size: 11px;
    min-width: 0;
  }

  .cat-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
  }

  .cat-pill {
    height: 21px;
    padding: 0 7px;
    border-radius: 999px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-2);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
  }

  .cat-pill.active {
    border-color: rgba(130, 175, 255, 0.7);
    background: rgba(82, 120, 255, 0.16);
    color: var(--ga-ink-0);
  }

  .preset-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }

  .scroll-presets {
    max-height: 240px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .preset-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .preset-card {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 7px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    text-align: left;
    cursor: grab;
    min-width: 0;
  }

  .preset-card:hover { border-color: var(--ga-ink-2); }
  .preset-card.active {
    border-color: rgba(235, 240, 255, 0.85);
    background: rgba(255, 255, 255, 0.08);
  }

  .preset-acts {
    position: absolute;
    top: 3px;
    right: 3px;
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.12s;
  }

  .preset-wrap:hover .preset-acts { opacity: 1; }

  .act-btn {
    width: 17px;
    height: 17px;
    padding: 0;
    border-radius: 3px;
    border: 1px solid var(--ga-line-2);
    background: rgba(16, 15, 13, 0.9);
    color: var(--ga-ink-1);
    font-size: 10px;
    line-height: 1;
    cursor: pointer;
  }

  .act-btn:hover { color: var(--ga-ink-0); border-color: var(--ga-ink-2); }
  .act-btn.del:hover { color: #ff8e80; border-color: #ff8e80; }

  .swatch {
    width: 7px;
    height: 24px;
    border-radius: 3px;
    background: var(--accent, #e8e8e8);
    flex-shrink: 0;
  }

  .ptext {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .ptitle {
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ptag {
    font-size: 9px;
    color: var(--ga-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Equal columns, so the shapes form a grid instead of a ragged wrap. */
  .pill-wrap {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(68px, 1fr));
    gap: 4px;
  }

  .pill-btn {
    min-width: 0;
    height: 24px;
    padding: 0 9px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    border-radius: 999px;
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .pill-btn.active {
    border-color: rgba(235, 240, 255, 0.8);
    background: rgba(255, 255, 255, 0.1);
    color: var(--ga-ink-0);
  }

  /* Every row the same height, whether it holds a slider or a menu. */
  .row {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 26px;
  }

  .row label {
    width: 72px;
    flex-shrink: 0;
    font-size: 11px;
    color: var(--ga-ink-1);
  }

  .row input[type='range'] { flex: 1; min-width: 0; }

  .row select {
    flex: 1;
    height: 26px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-0);
    padding: 0 6px;
    font-size: 11px;
  }

  .val {
    width: 44px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    color: var(--ga-ink-2);
    flex-shrink: 0;
  }

  .color-dot {
    width: 26px;
    height: 26px;
    padding: 1px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    cursor: pointer;
  }

  .adv-toggle {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
    padding: 6px 8px;
    border-radius: var(--ga-r-hard);
    border: 1px solid var(--ga-line-2);
    background: var(--ga-sub);
    color: var(--ga-ink-1);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .adv-toggle:hover { color: var(--ga-ink-0); }

  .adv-body {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 4px;
  }

  .cell-map {
    display: grid;
    gap: 2px;
    aspect-ratio: 16 / 9;
    padding: 4px;
    border-radius: var(--ga-r-hard);
    background: rgba(0, 0, 0, 0.35);
    border: 1px solid var(--ga-line-2);
    user-select: none;
  }

  .cell {
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.14);
    cursor: crosshair;
  }

  .cell.structure { background: rgba(140, 150, 165, 0.7); }
  .cell.mover { background: rgba(110, 210, 160, 0.85); }
  .cell.opening { background: rgba(15, 20, 28, 0.9); outline: 1px solid rgba(255, 110, 90, 0.7); }

  .warn {
    margin: 0;
    font-size: 11px;
    color: #ff9c8a;
  }
</style>
