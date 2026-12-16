<script lang="ts">
  // Render: 2D / Apparition 3D for a Lines, Light Painting, Text or SVG
  // layer (forge/creative3d.ts). 2D is the default and costs nothing extra.
  import { project } from '../stores/layers';
  import type { Layer } from '../types';
  import { CREATIVE3D_MATERIALS, creative3dKindOf, creative3dSettings, type Creative3dSettings } from '$lib/forge/creative3d';

  let { layer }: { layer: Layer } = $props();

  const kind = $derived(creative3dKindOf(layer));
  const s = $derived(creative3dSettings(layer));
  const slab = $derived(kind === 'text' || kind === 'svg');

  const NAMES: Record<string, string> = {
    'fluted-chrome': 'Fluted chrome',
    brass: 'Burnished brass',
    'frosted-neon': 'Frosted glass neon',
    laser: 'Laser shaft',
    'liquid-chrome': 'Liquid chrome foil',
    'glass-beads': 'Glass bead trail',
    'neon-filament': 'Neon filament',
    'gold-leaf': 'Gold leaf',
    chrome: 'Mirror chrome',
    'frosted-glass': 'Frosted glass',
    neon: 'Backlit neon',
    glass: 'Glass',
    emissive: 'Emissive',
  };
  const FACES = ['chrome', 'brass', 'frosted-glass', 'neon', 'glass', 'emissive'];

  function set(updates: Partial<Creative3dSettings>) {
    if (!s || !kind) return;
    const next = { ...s, ...updates };
    const key = kind === 'lines' ? 'linesContent' : kind === 'paint' ? 'lightPaintingContent' : kind === 'text' ? 'textContent' : 'svgContent';
    const content = layer[key];
    if (!content) return;
    project.updateLayer(layer.id, { [key]: { ...content, apparition3d: next } } as Partial<Layer>);
  }
  const num = (e: Event) => parseFloat((e.target as HTMLInputElement).value);
</script>

{#if s && kind}
  <div class="section creative3d">
    <span class="section-label">Render</span>
    <div class="property-row">
      <div class="button-group" role="radiogroup" aria-label="Render">
        <button type="button" role="radio" aria-checked={s.render === '2d'} class:active={s.render === '2d'} onclick={() => set({ render: '2d' })}>2D</button>
        <button type="button" role="radio" aria-checked={s.render === 'apparition3d'} class:active={s.render === 'apparition3d'} onclick={() => set({ render: 'apparition3d' })}>Apparition 3D</button>
      </div>
    </div>
    {#if s.render === 'apparition3d'}
      <p class="hint">Lit 3D geometry on this layer's surface, with real shadows, reflections, haze and depth of field. 2D costs less on big edge mappings.</p>
      <div class="property-row">
        <label for="c3d-material-{layer.id}">{slab ? 'Front' : 'Material'}</label>
        <select id="c3d-material-{layer.id}" value={s.material} onchange={(e) => set({ material: (e.target as HTMLSelectElement).value })}>
          {#each CREATIVE3D_MATERIALS[kind] as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
        </select>
      </div>
      {#if slab}
        <div class="property-row">
          <label for="c3d-bevel-mat-{layer.id}">Bevel</label>
          <select id="c3d-bevel-mat-{layer.id}" value={s.bevelMaterial} onchange={(e) => set({ bevelMaterial: (e.target as HTMLSelectElement).value })}>
            {#each FACES as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
          </select>
        </div>
        <div class="property-row">
          <label for="c3d-side-mat-{layer.id}">Sides</label>
          <select id="c3d-side-mat-{layer.id}" value={s.sideMaterial} onchange={(e) => set({ sideMaterial: (e.target as HTMLSelectElement).value })}>
            {#each FACES as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
          </select>
        </div>
        <div class="property-row">
          <label for="c3d-depth-{layer.id}">Depth</label>
          <input id="c3d-depth-{layer.id}" type="range" min="0.01" max="0.3" step="0.005" value={s.depth} oninput={(e) => set({ depth: num(e) })} />
          <span class="value">{Math.round(s.depth * 100)}%</span>
        </div>
        <div class="property-row">
          <label for="c3d-bevel-{layer.id}">Bevel size</label>
          <input id="c3d-bevel-{layer.id}" type="range" min="0" max="0.6" step="0.01" value={s.bevel} oninput={(e) => set({ bevel: num(e) })} />
          <span class="value">{Math.round(s.bevel * 100)}%</span>
        </div>
      {:else}
        <div class="property-row">
          <label for="c3d-thickness-{layer.id}">Thickness</label>
          <input id="c3d-thickness-{layer.id}" type="range" min="0.2" max="4" step="0.05" value={s.thickness} oninput={(e) => set({ thickness: num(e) })} />
          <span class="value">{s.thickness.toFixed(2)}x</span>
        </div>
      {/if}
      <div class="property-row">
        <label for="c3d-glow-{layer.id}">Glow</label>
        <input id="c3d-glow-{layer.id}" type="range" min="0" max="4" step="0.05" value={s.glow} oninput={(e) => set({ glow: num(e) })} />
        <span class="value">{s.glow.toFixed(2)}</span>
      </div>
      <div class="property-row">
        <label for="c3d-haze-{layer.id}">Haze</label>
        <input id="c3d-haze-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.haze} oninput={(e) => set({ haze: num(e) })} />
        <span class="value">{Math.round(s.haze * 100)}%</span>
      </div>
      <div class="property-row">
        <label for="c3d-focus-{layer.id}">Depth of field</label>
        <input id="c3d-focus-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.focus} oninput={(e) => set({ focus: num(e) })} />
        <span class="value">{Math.round(s.focus * 100)}%</span>
      </div>
      <div class="property-row">
        <label for="c3d-wall-{layer.id}">Wall</label>
        <input id="c3d-wall-{layer.id}" type="range" min="0" max="0.5" step="0.005" value={s.wall} oninput={(e) => set({ wall: num(e) })} />
        <span class="value">{Math.round(s.wall * 200)}%</span>
      </div>
      <div class="property-row">
        <label for="c3d-music-{layer.id}">Music motion</label>
        <input id="c3d-music-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.music} oninput={(e) => set({ music: num(e) })} />
        <span class="value">{Math.round(s.music * 100)}%</span>
      </div>
      <div class="property-row">
        <label><input type="checkbox" checked={s.backlight} onchange={(e) => set({ backlight: (e.target as HTMLInputElement).checked })} /> Backlight through the haze</label>
      </div>
    {/if}
  </div>
{/if}

<style>
  .section { padding: 12px 0; border-top: 1px solid var(--ga-line-1); }
  .section-label {
    display: block; font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2);
    text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking); margin-bottom: 8px;
  }
  .hint { margin: 4px 0 8px; font-size: var(--ga-text-meta); line-height: 1.4; color: var(--ga-ink-2); }
  .property-row { display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h); margin-bottom: 2px; }
  .property-row > label { width: 84px; font-size: var(--ga-text-control); color: var(--ga-ink-1); flex-shrink: 0; display: flex; align-items: center; gap: 6px; }
  .property-row > label:has(input) { width: auto; color: var(--ga-ink-0); cursor: pointer; }
  .property-row input[type='range'] { flex: 1; min-width: 0; height: 4px; accent-color: var(--ga-slider-fill, var(--ga-blue)); }
  .property-row select {
    flex: 1; min-width: 0; height: var(--ga-control-h); background: var(--ga-slot); border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0); padding: 0 8px; font-size: var(--ga-text-control); border-radius: var(--ga-r-hard);
  }
  .value {
    min-width: 40px; text-align: right; font-size: var(--ga-text-meta); color: var(--ga-ink-1);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); font-variant-numeric: tabular-nums;
  }
  .button-group { display: flex; flex: 1; gap: 2px; padding: 2px; background: var(--ga-slot); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); }
  .button-group button {
    flex: 1; height: calc(var(--ga-control-h) - 6px); background: transparent; border: 1px solid transparent; color: var(--ga-ink-1);
    padding: 0 8px; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer; border-radius: calc(var(--ga-r-hard) - 1px);
  }
  .button-group button:hover:not(.active) { color: var(--ga-ink-0); background: rgba(255, 255, 255, 0.05); }
  .button-group button.active { background: var(--ga-selection-bg); color: var(--ga-selection-ink); border-color: var(--ga-selection-line); }
</style>
