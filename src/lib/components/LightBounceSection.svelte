<!-- Light Bounce (radiance cascades) — approval mock-up. Local state only:
     not wired to the store or the renderer yet. Shown behind
     localStorage `ga-light-bounce-mock` = 1. -->
<script lang="ts">
  import { layers, selectedLayer } from '../stores/layers';
  import { screens } from '../stores/screens';

  let enabled = $state(true);
  let receiver = $state('screen');
  let relief = $state('lidar');
  let intensity = $state(1.1);
  let lightHeight = $state(40);
  let falloff = $state(260);
  let depth = $state(24);
  let softness = $state(0.2);
  let quality = $state('balanced');
  const EMISSIVE = new Set(['lines', 'lightpainting', 'advlightpainting', 'text', 'svg', 'shader', 'isf', 'gpu-shader']);
  let lit = $state<Record<string, boolean>>({});
  const lights = $derived(($layers ?? []).filter((layer: any) => EMISSIVE.has(layer.type) || layer.musicVoices?.length));
  const screenName = $derived(($screens as any)?.[0]?.name ?? 'Screen 1');
</script>

{#if $selectedLayer}
  <div data-help-page="layers" class="light-bounce-panel">
    <div class="section-header-row">
      <span class="section-title">Light Bounce</span>
      <span class="gpu-meta">GPU 2.3 ms</span>
      <label class="toggle-label">
        <input type="checkbox" bind:checked={enabled} />
        <span>Active</span>
      </label>
    </div>

    {#if enabled}
      <p class="hint">Light layers cast real light and soft shadows onto the surface's relief.</p>
      <div class="control-row">
        <span class="control-label">Light falls on</span>
        <select aria-label="Light falls on" bind:value={receiver}>
          <option value="screen">{screenName} · mapped surface</option>
          <option value="all">All screens</option>
          <option value="photo">Facade photo (preview / Map Sim)</option>
        </select>
      </div>
      <div class="control-row">
        <span class="control-label">Relief from</span>
        <select aria-label="Relief from" bind:value={relief}>
          <option value="lidar">iPhone LiDAR scan (Auto Map)</option>
          <option value="image">Height image…</option>
          <option value="layer">Depth layer…</option>
          <option value="flat">None (flat wall)</option>
        </select>
      </div>

      <span class="subsection-label">Lights</span>
      {#each lights as layer (layer.id)}
        <label class="control-row toggle-row">
          <input type="checkbox" checked={lit[layer.id] ?? layer.id === $selectedLayer.id}
            onchange={(e) => lit = { ...lit, [layer.id]: (e.target as HTMLInputElement).checked }} />
          <span>{layer.name}</span>
        </label>
      {:else}
        <p class="hint">Lines, Light Painting, Text and Audio Lab layers can light the surface.</p>
      {/each}

      <span class="subsection-label">Look</span>
      {#snippet slider(label: string, min: number, max: number, step: number, value: number, set: (v: number) => void, unit: string, digits: number)}
        <label class="control-row">
          <span class="control-label">{label}</span>
          <input type="range" class="bounce-slider" {min} {max} {step} {value} aria-label={label}
            oninput={(e) => set(parseFloat((e.target as HTMLInputElement).value))} />
          <span class="control-value">{value.toFixed(digits)}{unit}</span>
        </label>
      {/snippet}
      {@render slider('Intensity', 0, 4, 0.05, intensity, (v) => intensity = v, '', 2)}
      {@render slider('Light height', 4, 200, 1, lightHeight, (v) => lightHeight = v, ' px', 0)}
      {@render slider('Falloff', 0, 1000, 10, falloff, (v) => falloff = v, ' px', 0)}
      {@render slider('Relief depth', 0, 100, 1, depth, (v) => depth = v, ' px', 0)}
      {@render slider('Softness', 0.02, 1, 0.01, softness, (v) => softness = v, '', 2)}
      <div class="control-row">
        <span class="control-label">Quality</span>
        <select aria-label="Quality" bind:value={quality}>
          <option value="fast">Fast</option>
          <option value="balanced">Balanced</option>
          <option value="fine">Fine</option>
        </select>
      </div>
    {/if}
  </div>
{/if}

<style>
  .light-bounce-panel { padding: 8px 0; border-top: 1px solid var(--ga-line-1); }
  .section-header-row { display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h-sm); padding: 4px 0; }
  .section-title {
    font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2);
    text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking); flex: 1;
  }
  .gpu-meta { font-size: var(--ga-text-meta); color: var(--ga-ink-2); font-variant-numeric: tabular-nums; }
  .toggle-label { display: flex; align-items: center; gap: 6px; font-size: var(--ga-text-control); color: var(--ga-ink-1); cursor: pointer; }
  .toggle-label input { width: 14px; height: 14px; }
  .hint { margin: 2px 0 8px; font-size: var(--ga-text-meta); line-height: 1.45; color: var(--ga-ink-2); }
  .subsection-label {
    font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2); text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking); display: block; margin: 10px 0 6px;
  }
  .control-row { display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h-sm); margin-bottom: 4px; }
  .toggle-row { cursor: pointer; font-size: var(--ga-text-control); color: var(--ga-ink-1); }
  .toggle-row input { width: 14px; height: 14px; }
  .control-label { width: 72px; font-size: var(--ga-text-control); color: var(--ga-ink-1); flex-shrink: 0; }
  .bounce-slider { flex: 1; accent-color: var(--ga-slider-fill, var(--ga-blue)); height: 14px; }
  .control-value { width: 44px; text-align: right; font-size: var(--ga-text-meta); color: var(--ga-ink-1); font-variant-numeric: tabular-nums; }
  .control-row select {
    flex: 1; min-width: 0; height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0);
    border: 1px solid var(--ga-line-2); padding: 0 6px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control);
  }
</style>
