<!-- The clip inspector for a Map Blocks clip: its look, motion, depth,
     finish and music motion. Every change is saved on the clip itself
     (its own copy of the wall), never on a layer, a preset or another clip. -->
<script lang="ts">
  import {
    MAP_BLOCKS_BEHAVIORS,
    MAP_BLOCKS_LOOKS,
    MAP_BLOCKS_MATERIALS,
    MAP_BLOCKS_PARAMS,
    MAP_BLOCKS_SYMMETRIES,
    applyMapBlocksLook,
    densityToGrid,
    normalizeMapBlocksContent,
    type MapBlocksContent,
    type MapBlocksNumberKey,
  } from '../forge/mapBlocks';
  import { mapBlocksPresets } from '../stores/mapBlocksPresets';
  import { apparitionAvailable } from '../features';

  interface Props {
    content: MapBlocksContent;
    onUpdate: (updates: Partial<MapBlocksContent>) => void;
  }
  let { content, onUpdate }: Props = $props();

  const engineReady = apparitionAvailable();
  const looks = MAP_BLOCKS_LOOKS.filter((l) => l.featured);
  const c = $derived(normalizeMapBlocksContent(content));
  const lookValue = $derived(c.look && (looks.some((l) => l.id === c.look) || c.look.startsWith('user:')) ? c.look : '');
  const density = $derived(c.layout === 'louvers' ? Math.max(2, Math.round(c.cols / 2)) : Math.max(2, Math.min(32, c.rows)));

  const PLAY_MODES = [['pingpong', 'Ping-pong'], ['loop', 'Loop'], ['once', 'Once'], ['manual', 'Manual']] as const;
  const ROOMS = [['alpha', 'Transparent'], ['black', 'Black'], ['glow', 'Glow']] as const;
  const MATERIAL_LABELS: Record<string, string> = {
    plaster: 'Plaster', limestone: 'Limestone', concrete: 'Concrete', alabaster: 'Alabaster', brick: 'Brick', obsidian: 'Obsidian',
    chrome: 'Chrome', brass: 'Brass', copper: 'Copper', dichroic: 'Dichroic', mercury: 'Mercury', 'frosted-glass': 'Frosted glass',
  };

  const param = (key: MapBlocksNumberKey) => MAP_BLOCKS_PARAMS.find((p) => p.key === key)!;
  const shown = (key: MapBlocksNumberKey, v: number) => {
    const p = param(key);
    return p.integer || p.step >= 1 ? v.toFixed(0) : v.toFixed(2);
  };
  const hex = (rgb: [number, number, number]) => '#' + rgb.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
  const fromHex = (value: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) || 0) as [number, number, number];

  /** A new look: its whole wall, keeping this clip's room and transport. */
  function pickLook(id: string) {
    if (!id) return;
    if (id.startsWith('user:')) {
      const preset = $mapBlocksPresets.find((p) => `user:${p.id}` === id);
      if (preset) onUpdate({ ...preset.content, look: id, playing: c.playing, playMode: c.playMode });
      return;
    }
    onUpdate({ ...applyMapBlocksLook(c, id, true), playing: c.playing, playMode: c.playMode });
  }

  function setPlayMode(mode: MapBlocksContent['playMode']) {
    onUpdate({ playMode: mode, playing: mode !== 'manual', ...(mode === 'once' ? { playOrigin: (c.playOrigin + 1) % 1e6 } : {}) });
  }
</script>

{#snippet slider(key: MapBlocksNumberKey, label: string)}
  {@const p = param(key)}
  <label class="range-row"><span>{label}</span>
    <input type="range" min={p.min} max={p.max} step={p.step} value={c[key]}
      oninput={(e) => onUpdate({ [key]: Number(e.currentTarget.value) } as Partial<MapBlocksContent>)} />
    <output>{shown(key, c[key])}</output>
  </label>
{/snippet}

<div data-help-page="clip-launcher" class="mb-clip-panel">
  {#if !engineReady}
    <p class="hint">Map Blocks needs the Apparition engine, which this build does not include. The clip is kept.</p>
  {/if}

  <section>
    <div class="section-label">Look</div>
    <label class="select-row"><span>Look</span>
      <select value={lookValue} onchange={(e) => pickLook(e.currentTarget.value)}>
        {#if !lookValue}<option value="">Custom</option>{/if}
        {#if $mapBlocksPresets.length > 0}
          <optgroup label="My presets">
            {#each $mapBlocksPresets as preset (preset.id)}<option value={`user:${preset.id}`}>{preset.name}</option>{/each}
          </optgroup>
        {/if}
        <optgroup label="Built-in looks">
          {#each looks as look (look.id)}<option value={look.id}>{look.label}</option>{/each}
        </optgroup>
      </select>
    </label>
    <label class="select-row"><span>Openings</span>
      <select value={c.room === 'layer' ? 'glow' : c.room} onchange={(e) => onUpdate({ room: e.currentTarget.value as MapBlocksContent['room'] })}>
        {#each ROOMS as [value, label] (value)}<option {value}>{label}</option>{/each}
      </select>
    </label>
  </section>

  <section>
    <div class="section-label">Motion</div>
    <label class="select-row"><span>Behavior</span>
      <select value={c.behavior} onchange={(e) => onUpdate({ behavior: e.currentTarget.value as MapBlocksContent['behavior'] })}>
        {#each MAP_BLOCKS_BEHAVIORS as b (b.value)}<option value={b.value}>{b.label}</option>{/each}
      </select>
    </label>
    <div class="select-row"><span>Playback</span>
      <div class="seg" role="radiogroup" aria-label="Playback">
        {#each PLAY_MODES as [mode, label] (mode)}
          <button type="button" role="radio" aria-checked={c.playMode === mode} class:active={c.playMode === mode} onclick={() => setPlayMode(mode)}>{label}</button>
        {/each}
      </div>
    </div>
    {@render slider('speed', 'Speed')}
    {#if c.playMode === 'manual'}{@render slider('open', 'Progress')}{/if}
    <label class="select-row"><span>Symmetry</span>
      <select value={c.symmetry} onchange={(e) => onUpdate({ symmetry: e.currentTarget.value as MapBlocksContent['symmetry'] })}>
        {#each MAP_BLOCKS_SYMMETRIES as sy (sy.value)}<option value={sy.value}>{sy.label}</option>{/each}
      </select>
    </label>
  </section>

  <section>
    <div class="section-label">Depth</div>
    <label class="range-row"><span>Density</span>
      <input type="range" min="2" max="32" step="1" value={density}
        oninput={(e) => onUpdate(densityToGrid(Number(e.currentTarget.value), c.layout))} />
      <output>{density}</output>
    </label>
    {@render slider('depth', 'Depth')}
    {@render slider('extrusion', 'Extrude')}
    {@render slider('bevel', 'Bevel')}
  </section>

  <section>
    <div class="section-label">Finish</div>
    <label class="select-row"><span>Material</span>
      <span class="pair">
        <select value={c.material} onchange={(e) => onUpdate({ material: e.currentTarget.value as MapBlocksContent['material'] })}>
          {#each Object.keys(MAP_BLOCKS_MATERIALS) as m (m)}<option value={m}>{MATERIAL_LABELS[m] ?? m}</option>{/each}
        </select>
        <input type="color" class="swatch" title="Surface tint" aria-label="Surface tint" value={hex(c.surfaceTint)}
          oninput={(e) => onUpdate({ surfaceTint: fromHex(e.currentTarget.value) })} />
      </span>
    </label>
    {@render slider('lightPower', 'Key light')}
    {@render slider('exposure', 'Exposure')}
    {@render slider('bloom', 'Bloom')}
  </section>

  <section>
    <div class="section-label">Music motion</div>
    <label class="select-row"><span>Follow the music</span>
      <input type="checkbox" checked={!!c.musicMotion?.on}
        onchange={(e) => onUpdate({ musicMotion: { on: e.currentTarget.checked, amount: c.musicMotion?.amount ?? 0.7 } })} />
    </label>
    {#if c.musicMotion?.on}
      <label class="range-row"><span>Amount</span>
        <input type="range" min="0" max="1" step="0.01" value={c.musicMotion.amount}
          oninput={(e) => onUpdate({ musicMotion: { on: true, amount: Number(e.currentTarget.value) } })} />
        <output>{c.musicMotion.amount.toFixed(2)}</output>
      </label>
    {/if}
  </section>
</div>

<style>
  .mb-clip-panel { display: flex; flex-direction: column; padding: 0 10px 14px; color: var(--ga-ink-1, #ada9a2); font-size: var(--ga-text-control, 12px); }
  /* Flat sections: an eyebrow and a hairline, as in the other clip panels. */
  section { padding: 10px 0; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); display: flex; flex-direction: column; gap: 4px; }
  section:first-of-type { border-top: 0; }
  .hint { margin: 8px 0 0; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta, 11px); line-height: 1.4; }
  .section-label { margin-bottom: 4px; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); line-height: 1.2; text-transform: uppercase; }
  .range-row { display: grid; grid-template-columns: 80px minmax(80px, 1fr) 44px; align-items: center; gap: 8px; min-height: var(--ga-control-h, 26px); }
  .range-row input { width: 100%; accent-color: var(--ga-slider-fill, var(--ga-selection-line, #5278ff)); }
  output { color: var(--ga-ink-1, #ada9a2); font: var(--ga-text-meta, 11px) var(--ga-font-mono, monospace); font-variant-numeric: tabular-nums; text-align: right; }
  .select-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--ga-control-h, 26px); }
  select { height: var(--ga-control-h, 26px); box-sizing: border-box; min-width: 150px; max-width: 70%; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); background: var(--ga-slot, #060504); color: var(--ga-ink-0, #f2ede4); padding: 0 8px; font-size: var(--ga-text-control, 12px); }
  .pair { display: inline-flex; align-items: center; gap: 6px; }
  .pair select { min-width: 120px; }
  .swatch { width: 26px; height: 22px; padding: 0; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); background: none; cursor: pointer; }
  .seg { display: inline-flex; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); overflow: hidden; }
  .seg button { height: var(--ga-control-h-sm, 22px); padding: 0 8px; border: 0; border-left: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-slot, #060504); color: var(--ga-ink-1, #ada9a2); font-size: var(--ga-text-meta, 11px); font-weight: var(--ga-weight-control, 600); cursor: pointer; }
  .seg button:first-child { border-left: 0; }
  .seg button.active { background: var(--ga-selection-fill, rgba(82, 120, 255, 0.22)); color: var(--ga-ink-0, #f2ede4); }
  input[type='checkbox'] { accent-color: var(--ga-selection-line, #5278ff); }
</style>
