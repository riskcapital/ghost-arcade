<!-- Light Bounce (radiance cascades): light layers cast light and soft
     shadows onto a surface's relief. Saved per layer (Layer.lightBounce). -->
<script lang="ts">
  import { layers, selectedLayer, project } from '../stores/layers';
  import { nativeRendererRuntime } from '../stores/nativeRenderer';
  import type { LightBounceConfig } from '../types';
  import { isLidarReliefLayer, makeLidarReliefLayer, roomScanForRelief } from '../stores/roomScanRelief';
  import { DEFAULT_LIGHT_BOUNCE, GRAPH_EMITTER_TYPES, SCREEN_SURFACE, canEmitLight, isLightBounceSurface } from '../utils/lightBounce';

  const host = $derived($selectedLayer);
  const config = $derived<LightBounceConfig>({ ...DEFAULT_LIGHT_BOUNCE, ...(host?.lightBounce ?? {}) });
  const surfaceId = $derived(config.surfaceLayerId ?? host?.id ?? null);
  const surfaces = $derived(($layers ?? []).filter((layer) => layer.id !== host?.id && isLightBounceSurface(layer)));
  const reliefLayers = $derived(($layers ?? []).filter((layer) => layer.id !== surfaceId && (config.relief === 'layer' || isLightBounceSurface(layer))));
  const lights = $derived(($layers ?? []).filter((layer) => layer.id !== surfaceId && canEmitLight(layer)));
  const hasCarrier = $derived(config.emitters.some((id) => {
    const layer = ($layers ?? []).find((l) => l.id === id);
    return !!layer && GRAPH_EMITTER_TYPES.has(layer.type);
  }));
  const gpuMs = $derived($nativeRendererRuntime.radianceGpuMs);
  const onScreen = $derived(config.surfaceLayerId === SCREEN_SURFACE);
  // A room scan's relief is a height image on a hidden layer: shown here as its own choice.
  const fromScan = $derived(config.relief === 'image' && isLidarReliefLayer(($layers ?? []).find((l) => l.id === config.reliefLayerId)));
  let scanBusy = $state(false);
  let scanError = $state('');

  async function useRoomScan() {
    scanBusy = true;
    scanError = '';
    try {
      const id = await makeLidarReliefLayer(($project.width || 1920) / ($project.height || 1080));
      set({ relief: 'image', reliefLayerId: id });
    } catch (err) {
      scanError = err instanceof Error ? err.message : 'The room scan could not be used.';
    } finally {
      scanBusy = false;
    }
  }

  function pickSurface(value: string) {
    const surfaceLayerId = value || null;
    // The real wall has no picture to read brightness from.
    const relief = surfaceLayerId === SCREEN_SURFACE && config.relief === 'luminance' ? 'none' : config.relief;
    set({ surfaceLayerId, relief });
  }

  function set(patch: Partial<LightBounceConfig>, continuous = false) {
    if (host) project.setLightBounce(host.id, patch, continuous);
  }

  function toggleLight(id: string, on: boolean) {
    const rest = config.emitters.filter((e) => e !== id);
    set({ emitters: on ? [...rest, id] : rest });
  }

  function pickRelief(value: string) {
    if (value === 'lidar') { void useRoomScan(); return; }
    const relief = value as LightBounceConfig['relief'];
    const keep = config.reliefLayerId && ($layers ?? []).some((l) => l.id === config.reliefLayerId);
    set({ relief, reliefLayerId: relief === 'image' || relief === 'layer' ? (keep ? config.reliefLayerId : null) : null });
  }
</script>

{#if host}
  <div data-help-page="layers" class="light-bounce-panel">
    <div class="section-header-row">
      <span class="section-title">Light Bounce</span>
      {#if config.enabled && gpuMs != null}
        <span class="gpu-meta" title="GPU time of the light passes, measured by the render core">GPU {gpuMs.toFixed(2)} ms</span>
      {/if}
      <label class="toggle-label">
        <input type="checkbox" checked={config.enabled} onchange={(e) => set({ enabled: (e.target as HTMLInputElement).checked })} />
        <span>Active</span>
      </label>
    </div>

    {#if config.enabled}
      <p class="hint">Light layers cast real light and soft shadows onto the surface's relief.</p>
      <div class="control-row">
        <span class="control-label">Light falls on</span>
        <select aria-label="Light falls on" value={config.surfaceLayerId ?? ''}
          onchange={(e) => pickSurface((e.target as HTMLSelectElement).value)}>
          <option value={SCREEN_SURFACE}>Screen · mapped surface</option>
          <option value="">This layer</option>
          {#each surfaces as layer (layer.id)}
            <option value={layer.id}>{layer.name}</option>
          {/each}
        </select>
      </div>
      <div class="control-row">
        <span class="control-label">Relief from</span>
        <select aria-label="Relief from" value={fromScan ? 'lidar' : config.relief} disabled={scanBusy}
          onchange={(e) => pickRelief((e.target as HTMLSelectElement).value)}>
          <option value="lidar" disabled={!$roomScanForRelief && !fromScan}>iPad / iPhone LiDAR scan (Auto Map)</option>
          <option value="image">Height image…</option>
          <option value="layer">Depth layer…</option>
          {#if !onScreen}<option value="luminance">Surface brightness</option>{/if}
          <option value="none">None (flat wall)</option>
        </select>
      </div>
      {#if fromScan}
        <div class="control-row">
          <span class="control-label">Room scan</span>
          <button type="button" class="scan-btn" disabled={scanBusy || !$roomScanForRelief}
            title={$roomScanForRelief ? 'Use the latest room scan from the iPad or iPhone' : 'Send a new room scan from the iPad or iPhone first'}
            onclick={() => void useRoomScan()}>{scanBusy ? 'Building…' : 'Use the latest scan'}</button>
        </div>
      {:else if config.relief === 'image' || config.relief === 'layer'}
        <div class="control-row">
          <span class="control-label">{config.relief === 'image' ? 'Height image' : 'Depth layer'}</span>
          <select aria-label="Relief layer" value={config.reliefLayerId ?? ''}
            onchange={(e) => set({ reliefLayerId: (e.target as HTMLSelectElement).value || null })}>
            <option value="">Pick a layer…</option>
            {#each reliefLayers as layer (layer.id)}
              <option value={layer.id}>{layer.name}</option>
            {/each}
          </select>
        </div>
      {/if}
      {#if onScreen}
        <p class="hint">The light lands on the real wall: only the light and its shadows are projected. For shadows from the wall's shape, pick a height image of it.</p>
      {/if}
      {#if scanError}<p class="hint error" role="alert">{scanError}</p>{/if}
      {#if !$roomScanForRelief && !fromScan}
        <p class="hint">For relief from a LiDAR scan: on the iPad or iPhone, Auto Map, then Scan room for Depth mode, then Send to desktop. A linked iPad can also send live LiDAR depth: turn on LiDAR relief in its Touch Stage.</p>
      {/if}

      <span class="subsection-label">Lights</span>
      {#each lights as layer (layer.id)}
        <label class="control-row toggle-row">
          <input type="checkbox" checked={config.emitters.includes(layer.id)}
            onchange={(e) => toggleLight(layer.id, (e.target as HTMLInputElement).checked)} />
          <span>{layer.name}</span>
        </label>
      {:else}
        <p class="hint">Lines, Light Painting, Text and shader layers can light the surface.</p>
      {/each}
      {#if config.emitters.length && !hasCarrier}
        <p class="hint warn">Tick a Lines, Light Painting, Text or SVG layer too: one of those carries the light.</p>
      {/if}

      <span class="subsection-label">Look</span>
      {#snippet slider(label: string, min: number, max: number, step: number, value: number, key: keyof LightBounceConfig, unit: string, digits: number)}
        <label class="control-row">
          <span class="control-label">{label}</span>
          <input type="range" class="bounce-slider" {min} {max} {step} {value} aria-label={label}
            oninput={(e) => set({ [key]: parseFloat((e.target as HTMLInputElement).value) }, true)} />
          <span class="control-value">{value.toFixed(digits)}{unit}</span>
        </label>
      {/snippet}
      {@render slider('Intensity', 0, 4, 0.05, config.intensity, 'intensity', '', 2)}
      {@render slider('Light height', 4, 200, 1, config.lightHeight, 'lightHeight', ' px', 0)}
      {@render slider('Falloff', 0, 1000, 10, config.falloff, 'falloff', ' px', 0)}
      {@render slider('Relief depth', 0, 100, 1, config.depth, 'depth', ' px', 0)}
      {@render slider('Softness', 0.02, 1, 0.01, config.softness, 'softness', '', 2)}
      <div class="control-row">
        <span class="control-label">Quality</span>
        <select aria-label="Quality" value={config.quality}
          onchange={(e) => set({ quality: (e.target as HTMLSelectElement).value as LightBounceConfig['quality'] })}>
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
  .hint.warn { color: var(--ga-amber, var(--ga-ink-1)); }
  .hint.error { color: var(--ga-red, var(--ga-ink-1)); }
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
  .control-row .scan-btn {
    flex: 1; min-width: 0; height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0);
    border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); font-size: var(--ga-text-control); cursor: pointer;
  }
  .control-row .scan-btn:disabled { color: var(--ga-ink-2); cursor: default; }
</style>
