<script lang="ts">
  // Render: 2D / Apparition 3D for a Lines, Light Painting, Text or SVG
  // layer (forge/creative3d.ts). 2D is the default and costs nothing extra.
  // In 3D the settings sit in cards (Look, Light, Camera, Motion) on one
  // grid: labels in one column, controls in the next, values in the last.
  import { project } from '../stores/layers';
  import type { Layer } from '../types';
  import { CREATIVE3D_MATERIALS, CREATIVE3D_PARTICLES, creative3dKindOf, creative3dLooksInUse, creative3dSettings, svgLook3d, type Creative3dSettings } from '$lib/forge/creative3d';

  /** `inset`: the host panel's own side padding, so the cards line up with its content. */
  /** `toggle`: show the Render switch (a layer whose look picker chooses the engine passes false). */
  let { layer, inset = 0, toggle = true }: { layer: Layer; inset?: number; toggle?: boolean } = $props();

  const kind = $derived(creative3dKindOf(layer));
  const s = $derived(creative3dSettings(layer));
  const slab = $derived(kind === 'text' || kind === 'svg');
  /** Lines and Light Painting: lit by their own 2D frame. */
  const lit = $derived(kind === 'lines' || kind === 'paint');
  /** Lines and Light Painting: their 3D options show while a 3D look is in use. */
  const shown = $derived(s?.render === 'apparition3d' || (lit && creative3dLooksInUse(layer)) || (kind === 'svg' && svgLook3d(layer.svgContent) !== null));

  const NAMES: Record<string, string> = {
    'neon-glass': 'Neon glass',
    'plasma': 'Plasma tube',
    'fibre-optic': 'Fibre optic',
    'led-tape': 'LED pixel tape',
    'molten-core': 'Molten core',
    'electric-arc': 'Electric arc',
    hologram: 'Hologram bridge',
    volumetric: 'Volumetric light',
    'fluted-chrome': 'Fluted chrome',
    brass: 'Burnished brass',
    'frosted-neon': 'Frosted glass neon',
    laser: 'Laser through haze',
    'liquid-chrome': 'Liquid chrome',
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
  const PARTICLE_NAMES: Record<string, string> = {
    auto: "Look's own",
    none: 'None',
    embers: 'Embers',
    sparks: 'Sparks',
    pollen: 'Pollen',
    streamers: 'Streamers',
    glitter: 'Glitter',
    dissolve: 'Dissolve',
    fireflies: 'Fireflies',
    orbit: 'Orbit',
    motes: 'Motes',
    smoke: 'Smoke',
  };

  function set(updates: Partial<Creative3dSettings>) {
    if (!s || !kind) return;
    const next = { ...s, ...updates };
    const key = kind === 'lines' ? 'linesContent' : kind === 'paint' ? 'lightPaintingContent' : kind === 'text' ? 'textContent' : 'svgContent';
    const content = layer[key];
    if (!content) return;
    project.updateLayer(layer.id, { [key]: { ...content, apparition3d: next } } as Partial<Layer>);
  }
  const num = (e: Event) => parseFloat((e.target as HTMLInputElement).value);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
</script>

{#if s && kind}
  <div class="c3d" style:--c3d-inset="{inset}px">
    {#if toggle}
    <div class="c3d-head">
      <span class="ga-eyebrow">Render</span>
      <div class="ga-segmented c3d-switch" role="radiogroup" aria-label="Render">
        <button type="button" role="radio" aria-checked={s.render === '2d'} class:active={s.render === '2d'} onclick={() => set({ render: '2d' })}>2D</button>
        <button type="button" role="radio" aria-checked={s.render === 'apparition3d'} class:active={s.render === 'apparition3d'} onclick={() => set({ render: 'apparition3d' })}>Apparition 3D</button>
      </div>
    </div>
    {/if}

    {#if shown}
      {#if toggle}
      <p class="c3d-hint">
        {#if kind === 'lines'}
          Lit 3D fixtures on this layer's surface. Every animation, sequence, pattern, keyframe and modulation drives them as it drives the 2D lines.
        {:else if kind === 'paint'}
          Each stroke's brush becomes its light in 3D, on this layer's surface. Every animation, sequence, pattern, keyframe and modulation drives it as it drives the 2D strokes.
        {:else}
          Lit 3D geometry on this layer's surface, with real shadows, reflections, haze and depth of field. 2D costs less on big edge mappings.
        {/if}
      </p>
      {/if}

      <section class="c3d-card" aria-label="Look">
        <h4 class="ga-eyebrow">{kind === 'text' && !toggle ? 'Faces' : 'Look'}</h4>
        {#if !lit && !(kind === 'svg' && !toggle)}
          <label class="c3d-row" for="c3d-material-{layer.id}">
            <span class="c3d-label">{slab ? 'Front' : 'Look'}</span>
            <select id="c3d-material-{layer.id}" value={s.material} onchange={(e) => set({ material: (e.target as HTMLSelectElement).value })}>
              {#each CREATIVE3D_MATERIALS[kind] as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
            </select>
          </label>
        {/if}
        {#if slab}
          <label class="c3d-row" for="c3d-bevel-mat-{layer.id}">
            <span class="c3d-label">Bevel</span>
            <select id="c3d-bevel-mat-{layer.id}" value={s.bevelMaterial} onchange={(e) => set({ bevelMaterial: (e.target as HTMLSelectElement).value })}>
              {#each FACES as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
            </select>
          </label>
          <label class="c3d-row" for="c3d-side-mat-{layer.id}">
            <span class="c3d-label">Sides</span>
            <select id="c3d-side-mat-{layer.id}" value={s.sideMaterial} onchange={(e) => set({ sideMaterial: (e.target as HTMLSelectElement).value })}>
              {#each FACES as m (m)}<option value={m}>{NAMES[m]}</option>{/each}
            </select>
          </label>
          <label class="c3d-row" for="c3d-depth-{layer.id}">
            <span class="c3d-label">Depth</span>
            <input id="c3d-depth-{layer.id}" type="range" min="0.01" max="0.3" step="0.005" value={s.depth} oninput={(e) => set({ depth: num(e) })} />
            <span class="c3d-value">{pct(s.depth)}</span>
          </label>
          <label class="c3d-row" for="c3d-bevel-{layer.id}">
            <span class="c3d-label">Bevel size</span>
            <input id="c3d-bevel-{layer.id}" type="range" min="0" max="0.6" step="0.01" value={s.bevel} oninput={(e) => set({ bevel: num(e) })} />
            <span class="c3d-value">{pct(s.bevel)}</span>
          </label>
        {:else}
          <label class="c3d-row" for="c3d-thickness-{layer.id}">
            <span class="c3d-label">Thickness</span>
            <input id="c3d-thickness-{layer.id}" type="range" min="0.2" max="4" step="0.05" value={s.thickness} oninput={(e) => set({ thickness: num(e) })} />
            <span class="c3d-value">{s.thickness.toFixed(2)}x</span>
          </label>
          {#if kind === 'lines'}
            <label class="c3d-row c3d-check" for="c3d-fixtures-{layer.id}">
              <span class="c3d-label">Fixtures</span>
              <span class="c3d-toggle">
                <input id="c3d-fixtures-{layer.id}" type="checkbox" checked={s.fixtures} onchange={(e) => set({ fixtures: (e.target as HTMLInputElement).checked })} />
                Show housings when dark
              </span>
            </label>
          {/if}
          <label class="c3d-row" for="c3d-particles-{layer.id}">
            <span class="c3d-label">Particles</span>
            <select id="c3d-particles-{layer.id}" value={s.particles} onchange={(e) => set({ particles: (e.target as HTMLSelectElement).value })}>
              {#each CREATIVE3D_PARTICLES as m (m)}<option value={m}>{m === 'auto' && kind === 'paint' ? "Brush's own" : PARTICLE_NAMES[m]}</option>{/each}
            </select>
          </label>
          {#if s.particles !== 'none'}
            <label class="c3d-row" for="c3d-particle-amount-{layer.id}">
              <span class="c3d-label">Amount</span>
              <input id="c3d-particle-amount-{layer.id}" type="range" min="0" max="2" step="0.05" value={s.particleAmount} oninput={(e) => set({ particleAmount: num(e) })} />
              <span class="c3d-value">{pct(s.particleAmount / 2)}</span>
            </label>
          {/if}
        {/if}
      </section>

      <section class="c3d-card" aria-label="Light">
        <h4 class="ga-eyebrow">Light</h4>
        <label class="c3d-row" for="c3d-glow-{layer.id}">
          <span class="c3d-label">Glow</span>
          <input id="c3d-glow-{layer.id}" type="range" min="0" max="4" step="0.05" value={s.glow} oninput={(e) => set({ glow: num(e) })} />
          <span class="c3d-value">{s.glow.toFixed(2)}</span>
        </label>
        {#if lit}
          <label class="c3d-row" for="c3d-spill-{layer.id}">
            <span class="c3d-label">Spill</span>
            <input id="c3d-spill-{layer.id}" type="range" min="0" max="2" step="0.05" value={s.spill} oninput={(e) => set({ spill: num(e) })} />
            <span class="c3d-value">{pct(s.spill / 2)}</span>
          </label>
        {/if}
        <label class="c3d-row" for="c3d-wall-{layer.id}">
          <span class="c3d-label">Wall</span>
          <input id="c3d-wall-{layer.id}" type="range" min="0" max="0.5" step="0.005" value={s.wall} oninput={(e) => set({ wall: num(e) })} />
          <span class="c3d-value">{pct(s.wall * 2)}</span>
        </label>
        {#if slab}
          <label class="c3d-row c3d-check" for="c3d-backlight-{layer.id}">
            <span class="c3d-label">Backlight</span>
            <span class="c3d-toggle">
              <input id="c3d-backlight-{layer.id}" type="checkbox" checked={s.backlight} onchange={(e) => set({ backlight: (e.target as HTMLInputElement).checked })} />
              Through the haze
            </span>
          </label>
        {/if}
      </section>

      <section class="c3d-card" aria-label="Camera">
        <h4 class="ga-eyebrow">Camera</h4>
        <label class="c3d-row" for="c3d-haze-{layer.id}">
          <span class="c3d-label">Haze</span>
          <input id="c3d-haze-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.haze} oninput={(e) => set({ haze: num(e) })} />
          <span class="c3d-value">{pct(s.haze)}</span>
        </label>
        <label class="c3d-row" for="c3d-focus-{layer.id}">
          <span class="c3d-label">Depth of field</span>
          <input id="c3d-focus-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.focus} oninput={(e) => set({ focus: num(e) })} />
          <span class="c3d-value">{pct(s.focus)}</span>
        </label>
      </section>

      <section class="c3d-card" aria-label="Motion">
        <h4 class="ga-eyebrow">Motion</h4>
        <label class="c3d-row" for="c3d-music-{layer.id}">
          <span class="c3d-label">Music motion</span>
          <input id="c3d-music-{layer.id}" type="range" min="0" max="1" step="0.01" value={s.music} oninput={(e) => set({ music: num(e) })} />
          <span class="c3d-value">{pct(s.music)}</span>
        </label>
      </section>
    {/if}
  </div>
{/if}

<style>
  .c3d {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px var(--c3d-inset, 0px);
    border-top: 1px solid var(--ga-line-1);
  }
  .c3d-head {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    align-items: center;
    column-gap: 8px;
  }
  .c3d-switch { width: 100%; }
  .c3d-switch > button { flex: 1; justify-content: center; }
  .c3d-hint {
    margin: 0;
    font-size: var(--ga-text-meta);
    line-height: 1.45;
    color: var(--ga-ink-2);
  }
  /* Flat sections like the rest of the inspector (no boxes inside the
     panel): a hairline, the eyebrow, then the rows. */
  .c3d-card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 0 0;
    border-top: 1px solid var(--ga-line-1);
  }
  .c3d-card > h4 { margin: 0 0 4px; }
  /* One grid for every row, and the same label column as the Render
     switch above: label, control, value. */
  .c3d-row {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr) 44px;
    align-items: center;
    column-gap: 8px;
    min-height: var(--ga-control-h);
    cursor: default;
  }
  .c3d-label {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .c3d-row select { grid-column: 2 / 4; }
  .c3d-check .c3d-toggle { grid-column: 2 / 4; }
  .c3d-row input[type='range'] {
    width: 100%;
    min-width: 0;
    height: 4px;
    margin: 0;
    accent-color: var(--ga-slider-fill, var(--ga-blue));
  }
  .c3d-row select {
    min-width: 0;
    height: var(--ga-control-h);
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-0);
    padding: 0 8px;
    font-size: var(--ga-text-control);
    border-radius: var(--ga-r-hard);
  }
  .c3d-row select:focus-visible { outline: 2px solid var(--ga-focus); outline-offset: 1px; }
  .c3d-value {
    text-align: right;
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
  }
  .c3d-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-0);
    cursor: pointer;
  }
  .c3d-toggle input { margin: 0; accent-color: var(--ga-blue); }
</style>
