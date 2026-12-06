<script lang="ts">
  // The A/B decks either side of the crossfader, or deck A alone when the crossfader is off.
  // Moved out of VJModePanel.svelte; the panel passes in what it uses.
  import type { ModSource, ParamModulation } from '../../audio/modulation';
  import { vjClipLauncher, vjCrossfader, type VJDeck } from '../../stores/vjClipLauncher';
  import type { AutoConfig } from '../../types';
  import ModTray from '../ModTray.svelte';
  import { modSourceLabel } from '../ModTray.svelte';
  import type { Snippet } from 'svelte';

  let {
    crossfaderAuto,
    crossfaderCurrentSource,
    crossfaderMod,
    crossfaderModActive,
    crossfaderModTrayAnchor = $bindable(),
    crossfaderStripEl = $bindable(),
    deckUI,
    glideCrossfaderTo,
    patchCrossfaderAuto,
    patchCrossfaderMod,
    setCrossfaderManualValue,
    setCrossfaderSource,
    toggleCrossfaderModTray,
  }: {
    crossfaderAuto: AutoConfig | undefined;
    crossfaderCurrentSource: ModSource;
    crossfaderMod: ParamModulation | undefined;
    crossfaderModActive: boolean;
    crossfaderModTrayAnchor: HTMLElement | null;
    crossfaderStripEl: HTMLDivElement | null;
    deckUI: Snippet<[VJDeck]>;
    glideCrossfaderTo: (target: number) => void;
    patchCrossfaderAuto: (patch: Partial<AutoConfig>) => void;
    patchCrossfaderMod: (patch: Partial<ParamModulation>) => void;
    setCrossfaderManualValue: (value: number) => void;
    setCrossfaderSource: (source: ModSource) => void;
    toggleCrossfaderModTray: (anchor: HTMLElement) => void;
  } = $props();
</script>

{#if $vjClipLauncher.crossfaderEnabled}
  <div class="dual-decks">
    <div class="deck-wrapper deck-a" class:focused={$vjClipLauncher.selectedDeck === 'A'}>
      {@render deckUI('A')}
    </div>

    <!-- Vertical crossfader strip between the two decks -->
    <div class="crossfader-strip" bind:this={crossfaderStripEl}>
      <div class="xfade-mod-row">
        <span class="xfade-mod-label">XFADE</span>
        <button
          class="mod-source-chip xfade-mod-chip"
          class:active={crossfaderModActive}
          class:open={crossfaderModTrayAnchor !== null}
          class:auto={!!crossfaderAuto}
          title="Crossfader modulation - audio bands, LFO with BPM sync, auto playhead"
          onclick={(e) => toggleCrossfaderModTray(e.currentTarget as HTMLElement)}
        >{modSourceLabel(crossfaderCurrentSource, !!crossfaderAuto)}</button>
      </div>
      <button
        class="cut-btn cut-a"
        class:active={$vjCrossfader === 0}
        onclick={() => glideCrossfaderTo(0)}
        title="Cut to Deck A"
        data-midi-path="vj:crossfader:cut-a"
        data-midi-label="Cut to Deck A"
        data-midi-mode="toggle"
      >◀</button>
      <div class="xfade-vertical-track">
        <input
          type="range"
          min="0"
          max="1"
          step="0.001"
          value={1 - $vjCrossfader}
          oninput={(e) => setCrossfaderManualValue(1 - parseFloat((e.target as HTMLInputElement).value))}
          class="xfade-vertical-input"
          data-midi-path="vj:crossfader:value"
          data-midi-label="Crossfader"
          data-midi-min="0"
          data-midi-max="1"
          data-midi-step="0.001"
        />
        <div class="xfade-vertical-rail" aria-hidden="true"></div>
        <div
          class="xfade-vertical-knob"
          style={`top: clamp(9px, ${$vjCrossfader * 100}%, calc(100% - 9px));`}
          aria-hidden="true"
        ></div>
      </div>
      <button
        class="cut-btn cut-b"
        class:active={$vjCrossfader === 1}
        onclick={() => glideCrossfaderTo(1)}
        title="Cut to Deck B"
        data-midi-path="vj:crossfader:cut-b"
        data-midi-label="Cut to Deck B"
        data-midi-mode="toggle"
      >▶</button>

      <div class="xfade-readout">{Math.round($vjCrossfader * 100)}%</div>

      <label class="xfade-time-control" title="Fade time for Cut A/B buttons">
        <span>TIME</span>
        <select
          class="xfade-select xfade-time"
          value={$vjClipLauncher.crossfaderFadeDuration ?? 0}
          onchange={(e) => vjClipLauncher.setCrossfaderFadeDuration(parseFloat((e.target as HTMLSelectElement).value))}
          data-midi-path="vj:crossfader:fadeDuration"
          data-midi-label="Crossfader Fade Time"
          data-midi-discrete="true"
        >
          <option value={0}>0s</option>
          <option value={0.25}>0.25s</option>
          <option value={0.5}>0.5s</option>
          <option value={1}>1s</option>
          <option value={2}>2s</option>
          <option value={4}>4s</option>
          <option value={8}>8s</option>
        </select>
      </label>

      <select
        class="xfade-select"
        value={$vjClipLauncher.crossfaderTransition}
        onchange={(e) => vjClipLauncher.setCrossfaderTransition((e.target as HTMLSelectElement).value as any)}
        title="Transition style"
        data-midi-path="vj:crossfader:transition"
        data-midi-label="Crossfader Transition"
        data-midi-discrete="true"
      >
        <option value="dissolve">Dissolve</option>
        <option value="wipe">Wipe</option>
        <option value="rgb-split">RGB Split</option>
        <option value="cube">Cube</option>
        <option value="shatter">Shatter</option>
        <option value="halftone">Halftone</option>
        <option value="glitch">Glitch</option>
        <option value="liquid">Liquid</option>
        <option value="strobe">Strobe</option>
        <option value="slide">Slide</option>
      </select>

      <!-- Output blend mode for the dual-deck composite. The
           transition shader (dissolve/wipe/etc.) above shapes the
           *journey* A↔B; this dropdown picks the *math* used to
           combine A and B at the mix point. 'normal' = transition
           output verbatim. multiply/screen/add/etc. replace it
           with a triangular sweep A → blend(A,B) → B.
           Replaces the old curve dropdown — operators rarely
           touched the curve and the blend mode is a creative knob. -->
      <select
        class="xfade-select xfade-curve"
        value={$vjClipLauncher.crossfaderBlendMode || 'normal'}
        onchange={(e) => vjClipLauncher.setCrossfaderBlendMode((e.target as HTMLSelectElement).value as any)}
        title="Output blend mode — A↔B combination math at the mix point"
        data-midi-path="vj:crossfader:blendMode"
        data-midi-label="Crossfader Blend Mode"
        data-midi-discrete="true"
      >
        <option value="normal">Normal</option>
        <option value="multiply">Multiply</option>
        <option value="screen">Screen</option>
        <option value="add">Add</option>
        <option value="difference">Difference</option>
        <option value="darken">Darken</option>
        <option value="lighten">Lighten</option>
        <option value="overlay">Overlay</option>
        <option value="exclusion">Exclusion</option>
      </select>

      {#if crossfaderModTrayAnchor}
        <ModTray
          label="A/B Crossfader"
          anchor={crossfaderModTrayAnchor}
          source={crossfaderMod?.source ?? 'manual'}
          mod={crossfaderMod}
          auto={crossfaderAuto}
          autoHint="Auto sweeps the A/B fader between Deck A and Deck B."
          onClose={() => crossfaderModTrayAnchor = null}
          onSetSource={setCrossfaderSource}
          onPatchMod={patchCrossfaderMod}
          onPatchAuto={patchCrossfaderAuto}
        />
      {/if}
    </div>

    <div class="deck-wrapper deck-b" class:focused={$vjClipLauncher.selectedDeck === 'B'}>
      {@render deckUI('B')}
    </div>
  </div>
{:else}
  <div class="deck-scroll">
    {@render deckUI('A')}
  </div>
{/if}

<style>
  /* When the crossfader is enabled the grid splits into two complete decks
     with a vertical fader strip between. Each deck is a full clip launcher
     UI bound to its own bank state. */
  .dual-decks {
    display: flex;
    align-items: stretch;
    gap: 8px;
    flex: 1;
    min-height: 0;
  }
  .deck-wrapper {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
    background: var(--ga-void, #0a0908);
    padding: 8px;
    transition: border-color 0.18s, box-shadow 0.18s;
  }
  .deck-wrapper.deck-a { border-top: 2px solid color-mix(in srgb, var(--ga-blue-200) 55%, transparent); }
  .deck-wrapper.deck-b { border-top: 2px solid rgba(255, 133, 119, 0.55); }
  .deck-wrapper.focused {
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  /* Vertical crossfader strip between the two decks */
  .crossfader-strip {
    flex: 0 0 88px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 12px 8px;
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 8px);
  }
  .xfade-mod-row {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    margin-bottom: 1px;
  }
  /* Faceplate legends on the fader strip. */
  .xfade-mod-label {
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #89857e);
    line-height: 1;
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip {
    width: 58px;
    max-width: 58px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 6px;
    font-size: 10px;
    line-height: 1;
    text-align: center;
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip.active {
    border-color: color-mix(in srgb, var(--ga-blue-200) 85%, transparent);
    color: var(--ga-blue-100);
    background: color-mix(in srgb, var(--ga-blue-200) 10%, transparent);
  }
  .crossfader-strip .mod-source-chip.xfade-mod-chip.auto {
    border-color: color-mix(in srgb, var(--ga-blue-300) 90%, transparent);
    color: #9af7ff;
    background: var(--ga-blue-a08);
  }
  .cut-btn {
    width: 44px;
    height: var(--ga-control-h-sm, 22px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-card, #16140f);
    color: var(--ga-ink-1, #ada9a2);
    border-radius: var(--ga-r-hard, 5px);
    font-size: var(--ga-text-control, 12px);
    line-height: 1;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .cut-btn:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .cut-btn.cut-a.active { background: var(--ga-blue-200); color: #000; border-color: var(--ga-blue-200); }
  .cut-btn.cut-b.active { background: #FF8577; color: #000; border-color: #FF8577; }

  .xfade-vertical-track {
    flex: 1;
    min-height: 140px;
    display: flex;
    align-items: stretch;
    justify-content: center;
    width: 44px;
    position: relative;
  }
  /* Vertical range input. Two things were breaking it:
       1. The global skin (App.svelte + studio-skin.css) restyles every
          range input into a HORIZONTAL custom slider unless the element is
          on the crossfader exemption list — this class is now exempt there.
       2. The old `appearance: slider-vertical` keyword is removed in current
          Chromium (Electron 33 / Chromium 130) and collapses the control to
          an unusable horizontal sliver. We use the standards-track
          `writing-mode: vertical-lr` + `direction: rtl` and a custom
          `::-webkit-slider-thumb` (same recipe as SynthVision's .sv-xf-range).
     value=0 (full Deck A) sits at the TOP, value=1 (full Deck B) at the
     BOTTOM — matching the Cut A / Cut B buttons above and below the fader. */
  .xfade-vertical-input {
    position: absolute;
    inset: 0;
    z-index: 2;
    writing-mode: vertical-lr;
    direction: rtl;
    -webkit-appearance: none;
    appearance: none;
    width: 44px;
    height: 100%;
    min-height: 140px;
    margin: 0;
    padding: 0;
    background: transparent;
    opacity: 0;
    accent-color: var(--ga-selection-line, #5278ff);
    cursor: pointer;
  }
  .xfade-vertical-rail {
    position: absolute;
    top: 9px;
    bottom: 9px;
    left: 50%;
    width: 6px;
    transform: translateX(-50%);
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 999px;
    box-shadow:
      inset 0 0 0 1px rgba(255, 255, 255, 0.08),
      0 0 12px color-mix(in srgb, var(--ga-blue-200) 18%, transparent),
      0 0 18px rgba(255, 133, 119, 0.12);
    pointer-events: none;
  }
  .xfade-vertical-knob {
    position: absolute;
    left: 50%;
    z-index: 1;
    width: 34px;
    height: 18px;
    transform: translate(-50%, -50%);
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    pointer-events: none;
  }
  .xfade-vertical-input:active ~ .xfade-vertical-knob {
    box-shadow:
      0 5px 12px rgba(0, 0, 0, 0.65),
      0 0 16px rgba(255, 255, 255, 0.32),
      inset 0 1px 0 rgba(255, 255, 255, 0.9),
      inset 0 -1px 1px rgba(0, 0, 0, 0.32);
  }
  .xfade-vertical-input:focus-visible ~ .xfade-vertical-knob {
    outline: 2px solid color-mix(in srgb, var(--ga-blue-200) 80%, transparent);
    outline-offset: 3px;
  }
  .xfade-vertical-input::-webkit-slider-runnable-track {
    width: 6px;
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 3px;
    box-shadow:
      inset 0 0 0 1px rgba(255, 255, 255, 0.08),
      0 0 10px color-mix(in srgb, var(--ga-blue-200) 18%, transparent);
  }
  .xfade-vertical-input::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 34px;
    height: 18px;
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    margin-left: -14px;
    cursor: grab;
  }
  .xfade-vertical-input::-webkit-slider-thumb:active { cursor: grabbing; }
  .xfade-vertical-input::-moz-range-track {
    width: 6px;
    background: linear-gradient(to bottom, var(--ga-blue-200), #9f75ad 50%, #FF8577);
    border-radius: 3px;
    border: 0;
  }
  .xfade-vertical-input::-moz-range-thumb {
    width: 34px;
    height: 18px;
    background:
      linear-gradient(90deg, rgba(255, 255, 255, 0.2), transparent 24%, transparent 76%, rgba(0, 0, 0, 0.22)),
      linear-gradient(180deg, #f7f8fb 0%, #d8dde8 48%, #8f98ab 52%, #f4f6fb 100%);
    border-radius: 5px;
    border: 1px solid rgba(4, 6, 12, 0.9);
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.55),
      0 0 12px rgba(255, 255, 255, 0.22),
      inset 0 1px 0 rgba(255, 255, 255, 0.85),
      inset 0 -1px 1px rgba(0, 0, 0, 0.28);
    cursor: grab;
  }

  .xfade-readout {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
    color: var(--ga-ink-1, #ada9a2);
    padding: 2px 6px;
    background: var(--ga-slot, #060504);
    border-radius: var(--ga-r-hard, 5px);
  }

  .xfade-time-control {
    width: 76px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    align-items: center;
    color: var(--ga-ink-2, #89857e);
    font-size: var(--ga-text-micro, 9px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    line-height: 1;
  }

  .xfade-select {
    width: 76px;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 6px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
    cursor: pointer;
    text-align: center;
  }
  .xfade-select:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }

  /* When dual decks are active, individual deck-wrappers handle their own
     horizontal + vertical scroll so the vertical fader between them stays
     put. Column headers and layer rows scroll together because they're
     siblings inside the same scrollable container — they stay aligned
     at every scroll offset. */
  .deck-wrapper {
    overflow: auto;
    position: relative;       /* anchor for the .scroll-hint arrow below */
    --vj-deck-bg: var(--ga-void, #0a0908);
  }

  /* Color-coded horizontal scrollbars per deck — cyan for A, coral for B.
     Replaces the old pulsing ▶ arrow indicator: when the scrollbar is
     visible at all the user knows there's more content, and the accent
     color makes it obvious which deck they're scrolling. WebKit (Chromium /
     Electron) supports custom scrollbar styling via -webkit-scrollbar
     pseudo-elements. */
  .deck-wrapper::-webkit-scrollbar {
    width: 8px;
    height: 10px;
  }
  .deck-wrapper::-webkit-scrollbar-track {
    background: var(--ga-line-1, rgba(245, 236, 222, 0.07));
    border-radius: 5px;
  }
  .deck-wrapper.deck-a::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--ga-blue-200) 55%, transparent);
    border-radius: 5px;
    border: 2px solid var(--vj-deck-bg);
  }
  .deck-wrapper.deck-a::-webkit-scrollbar-thumb:hover {
    background: color-mix(in srgb, var(--ga-blue-200) 85%, transparent);
  }
  .deck-wrapper.deck-b::-webkit-scrollbar-thumb {
    background: rgba(255, 133, 119, 0.55);
    border-radius: 5px;
    border: 2px solid var(--vj-deck-bg);
  }
  .deck-wrapper.deck-b::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 133, 119, 0.85);
  }

  .deck-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  /* Scrollbar */
  .deck-scroll::-webkit-scrollbar {
    width: 6px;
  }

  .deck-scroll::-webkit-scrollbar-track {
    background: var(--ga-bar, #100f0d);
  }

  .deck-scroll::-webkit-scrollbar-thumb {
    background: var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 3px;
  }

  .deck-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  /* Same chip as the mapping media tray's shader params. */
  .mod-source-chip {
    font-family: inherit;
    font-size: var(--ga-text-meta, 11px);
    padding: 2px 8px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-2, #89857e);
    cursor: pointer;
    max-width: 85px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: border-color 0.12s, color 0.12s, background 0.12s;
  }

  .mod-source-chip:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
    color: var(--ga-ink-1, #ada9a2);
  }

  .mod-source-chip.active {
    border-color: var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    color: var(--ga-violet, #9b87f5);
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.10));
  }

  .mod-source-chip.open {
    border-color: var(--ga-violet, #9b87f5);
    box-shadow: 0 0 0 1px var(--ga-violet-line, rgba(155, 135, 245, 0.36));
  }
</style>
