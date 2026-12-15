<script lang="ts">
  /**
   * AudioMeterPanel — header-friendly meter strip showing live FFT bands,
   * tap tempo, current BPM, beat indicator, and an expandable "input tweaks"
   * popover with sensitivity / smoothing controls.
   *
   * Click anywhere on the meter (FFT bars) to open the popover. Used in the
   * VJ top bar so the user has one consolidated audio-monitoring + tuning
   * surface alongside the AudioInputPicker.
   *
   * Self-hides when no audio is active. The picker stays visible (it's a
   * separate component) so users can turn audio on without this widget
   * cluttering the header beforehand.
   */
  import { tick } from 'svelte';
  import { audioStore } from '../stores/audio';
  import { MOD_FEELS, modFeelDefault, setModFeelDefault } from '../audio/modSmoothing';
  import BpmTapWidget from './BpmTapWidget.svelte';
  import AudioWaveformIndicator from './AudioWaveformIndicator.svelte';
  import { portal } from '../utils/portal';

  let showEq = false;
  let popoverEl: HTMLDivElement | null = null;
  let anchorEl: HTMLDivElement | null = null;

  // Fixed-position coordinates for the popover. position:absolute
  // inside the header got clipped behind sibling panels (ancestor
  // overflow/stacking contexts); position:fixed from the anchor's
  // viewport rect escapes all of that.
  let popTop = 0;
  let popLeft = 0;
  const POP_WIDTH = 280;

  /** Open the popover above the meter instead of below. Set by hosts that
   *  sit at the bottom of the window (the VJ deck dock), where there is no
   *  room underneath. */
  export let openUp: boolean = false;
  export let alwaysShow = false;
  /** Show the meter: waveform, band strip, beat lights and the tweaks
   *  popover. The mapping bar shows this part on its own. */
  export let meter = true;
  /** Show Tap and the BPM. The mapping bar keeps this part in its BPM menu. */
  export let tempo = true;

  function positionPopover() {
    if (!anchorEl || !popoverEl) return;
    const r = anchorEl.getBoundingClientRect();
    // Measure first — the popover's height varies with the band count.
    const popH = popoverEl.getBoundingClientRect().height || 320;
    const above = r.top - 6 - popH;
    const below = r.bottom + 6;
    const viewH = window.innerHeight || document.documentElement.clientHeight || 0;
    // Honour the caller's preference, but fall back to whichever side
    // actually has room so the panel is never half off-screen.
    const wantUp = openUp
      ? above >= 8
      : viewH > 0 && below + popH > viewH - 8 && above >= 8;
    popTop = wantUp ? above : below;
    popLeft = Math.max(8, Math.min(
      r.left + r.width / 2 - POP_WIDTH / 2,
      window.innerWidth - POP_WIDTH - 8,
    ));
  }

  function toggleEq() {
    showEq = !showEq;
    // Render first, then measure + place: the flip decision needs the
    // popover's real height.
    if (showEq) tick().then(positionPopover);
  }

  function handleWindowClick(e: MouseEvent) {
    if (!showEq) return;
    const target = e.target as Node;
    if (popoverEl && popoverEl.contains(target)) return;
    if (anchorEl && anchorEl.contains(target)) return;
    showEq = false;
  }

  // Format a 0..1 value as a 2-decimal multiplier label
  function fmt(v: number): string { return v.toFixed(2) + '×'; }
</script>

<svelte:window onclick={handleWindowClick} onresize={() => showEq && positionPopover()} />

{#if alwaysShow || $audioStore.isActive}
  <div data-help-page="midi-audio" class="amp-strip" bind:this={anchorEl}>
    {#if meter}
    <!-- FFT bars — clickable to open the EQ popover -->
    <button class="amp-fft-btn" onclick={toggleEq}
      class:open={showEq}
      disabled={!$audioStore.isActive}
      title={$audioStore.isActive ? "Audio input tweaks — EQ / sensitivity / smoothing" : "Connect an audio source to activate monitoring"}>
      <!-- One audio visualization for the whole header: the oscilloscope
           doubles as the tweaks trigger, with the 8 band levels drawn as a
           thin bar strip beneath it. Previously the scope lived in the input
           picker and a separate 8-bar meter lived here, which cost ~90px of
           header width for two views of the same signal. -->
      <span class="amp-scope">
        <AudioWaveformIndicator width={78} height={22} />
        <span class="amp-bandstrip" aria-hidden="true">
          <i style="height: {Math.min(100, $audioStore.bands.sub * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.bass * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.lowMid * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.mid * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.highMid * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.treble * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.air * 100)}%"></i>
          <i style="height: {Math.min(100, $audioStore.bands.presence * 100)}%"></i>
        </span>
      </span>
      <span class="amp-eq-glyph" class:active={showEq}>
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </span>
    </button>

    <!-- Beat indicator — generic energy-based beat -->
    <div class="amp-beat" class:flash={$audioStore.isActive && $audioStore.beat.isBeat} title="Beat detector"></div>

    <!-- Kick + snare onset dots — pulse on band-specific hits.
         Color-coded so users can see them firing independently of the
         generic beat dot. Useful when tuning kick/snare modulation routes. -->
    {#if $audioStore.kickSnare}
      <div class="amp-ks">
        <div class="amp-ks-dot amp-kick" class:flash={$audioStore.isActive && $audioStore.kickSnare.isKick} title="Kick onset (sub+bass)"></div>
        <div class="amp-ks-dot amp-snare" class:flash={$audioStore.isActive && $audioStore.kickSnare.isSnare} title="Snare onset (lowMid+highMid)"></div>
      </div>
    {/if}
    {/if}

    {#if tempo}
      <!-- BPM + TAP -->
      <BpmTapWidget alwaysShow={true} />
    {/if}

    {#if meter && $audioStore.error}
      <span class="amp-error" title={$audioStore.error}>⚠</span>
    {/if}

    <!-- Expandable EQ / input-tweaks popover -->
    {#if meter && showEq && $audioStore.isActive}
      <!-- The popover moves to <body> (see utils/portal.ts); this wrapper
           stays here as the block's own node. -->
      <div class="amp-popover-home">
      <div class="amp-popover" use:portal bind:this={popoverEl} style="top:{popTop}px; left:{popLeft}px">
        <div class="amp-popover-title">Audio input tweaks</div>

        <div class="amp-row">
          <label class="amp-row-label">Sensitivity</label>
          <input type="range" min="0.2" max="3" step="0.05"
            value={$audioStore.sensitivity}
            oninput={(e) => audioStore.setSensitivity(parseFloat((e.target as HTMLInputElement).value))}
            class="amp-slider" />
          <span class="amp-row-value">{fmt($audioStore.sensitivity)}</span>
        </div>

        <div class="amp-row">
          <label class="amp-row-label">Smoothing</label>
          <input type="range" min="0" max="0.95" step="0.01"
            value={$audioStore.smoothing}
            oninput={(e) => audioStore.setSmoothing(parseFloat((e.target as HTMLInputElement).value))}
            class="amp-slider" />
          <span class="amp-row-value">{fmt($audioStore.smoothing)}</span>
        </div>

        <div class="amp-row">
          <label class="amp-row-label" for="amp-mod-feel">Mod feel</label>
          <select id="amp-mod-feel" class="amp-select" value={$modFeelDefault}
            title="How every audio modulation moves unless it picks its own feel"
            onchange={(e) => setModFeelDefault((e.target as HTMLSelectElement).value as typeof $modFeelDefault)}>
            {#each MOD_FEELS as f (f)}
              <option value={f}>{f === 'silky' ? 'Silky' : f === 'liquid' ? 'Liquid' : f === 'snappy' ? 'Snappy' : 'Raw'}</option>
            {/each}
          </select>
          <span></span>
        </div>

        <div class="amp-popover-hint">
          Sensitivity scales every band's response. Smoothing damps frame-to-frame
          jitter — higher values feel calmer, lower values feel snappier. Mod feel
          is how audio-modulated params move: Silky and Liquid glide, Raw jumps.
        </div>

        <!-- Per-band gain — 8 sliders, one per real frequency band. Each
             row shows the live level (left) + gain slider (right) so the
             user can boost the kick or cut harsh treble while watching
             the band react. -->
        <div class="amp-popover-subhead">
          <span>Per-band gain</span>
          <button class="amp-reset-btn" onclick={() => audioStore.resetBandGain()}
            title="Reset all band gains to 1×">Reset</button>
        </div>
        <div class="amp-bands-readout">
          {#each [
            { key: 'sub',      name: 'SUB',     cls: 'amp-band-sub'   },
            { key: 'bass',     name: 'BASS',    cls: 'amp-band-bass'  },
            { key: 'lowMid',   name: 'LO MID',  cls: 'amp-band-lomid' },
            { key: 'mid',      name: 'MID',     cls: 'amp-band-mid'   },
            { key: 'highMid',  name: 'HI MID',  cls: 'amp-band-himid' },
            { key: 'treble',   name: 'TREBLE',  cls: 'amp-band-treble' },
            { key: 'air',      name: 'AIR',     cls: 'amp-band-air'    },
            { key: 'presence', name: 'PRESENCE',cls: 'amp-band-presence' },
          ] as b (b.key)}
            <div class="amp-band">
              <span class="amp-band-name">{b.name}</span>
              <div class="amp-band-track">
                <div class="amp-band-fill {b.cls}" style="width:{($audioStore.bands as any)[b.key] * 100}%"></div>
              </div>
              <input type="range" min="0" max="3" step="0.05"
                class="amp-band-gain"
                value={($audioStore.bandGain as any)[b.key]}
                oninput={(e) => audioStore.setBandGain(b.key as any, parseFloat((e.target as HTMLInputElement).value))}
                title="Gain {(($audioStore.bandGain as any)[b.key] as number).toFixed(2)}×"
              />
            </div>
          {/each}
        </div>
      </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .amp-fft-btn:disabled { opacity: .45; cursor: default; }
  .amp-strip {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 0 4px;
  }

  /* FFT bars button */
  .amp-fft-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    padding: 4px 8px;
    height: var(--ga-bar-control-h, 30px);
    box-sizing: border-box;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }
  .amp-fft-btn:hover {
    border-color: var(--ga-line-3);
  }
  .amp-fft-btn.open {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
  }

  /* Scope + band strip stacked in the width one of them used to take. */
  .amp-scope {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
  }
  .amp-bandstrip {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 5px;
    width: 100%;
  }
  /* Bands divide the scope's width rather than carrying fixed pixel sizes,
     so the strip stays exactly as wide as the waveform above it at every
     responsive tier. */
  .amp-bandstrip i {
    flex: 1 1 0;
    min-width: 1px;
    min-height: 1px;
    border-radius: 1px;
    transition: height 0.05s ease-out;
  }
  /* 8-band rainbow — matches the per-band readout in the popover */
  .amp-bandstrip i:nth-child(1) { background: #f43f5e; } /* sub */
  .amp-bandstrip i:nth-child(2) { background: #f97316; } /* bass */
  .amp-bandstrip i:nth-child(3) { background: #eab308; } /* lowMid */
  .amp-bandstrip i:nth-child(4) { background: #22c55e; } /* mid */
  .amp-bandstrip i:nth-child(5) { background: #14b8a6; } /* highMid */
  .amp-bandstrip i:nth-child(6) { background: var(--ga-blue-400); } /* treble */
  .amp-bandstrip i:nth-child(7) { background: #8b5cf6; } /* air */
  .amp-bandstrip i:nth-child(8) { background: #ec4899; } /* presence */

  .amp-eq-glyph {
    color: var(--ga-ink-2);
    line-height: 0;
    transition: transform 0.18s, color 0.18s;
  }
  .amp-eq-glyph svg {
    width: 10px;
    height: 10px;
  }
  .amp-eq-glyph.active {
    color: var(--ga-selection-ink);
    transform: rotate(180deg);
  }

  .amp-beat {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: var(--ga-line-3);
    transition: background 0.06s, box-shadow 0.06s;
  }
  .amp-beat.flash {
    background: #f43f5e;
    box-shadow: 0 0 10px #f43f5e88;
  }

  .amp-error {
    color: #f44;
    font-size: 14px;
    padding: 0 4px;
  }

  .amp-popover-home {
    display: contents;
  }

  /* Popover — fixed at <body>, so no host's overflow, filter or zoom moves
     or clips it. */
  .amp-popover {
    position: fixed;
    font-family: var(--ga-font-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
    font-size: var(--ga-text-body, 13px);
    color: var(--ga-ink-0);
    -webkit-app-region: no-drag;
    width: 280px;
    max-width: calc(100vw - 24px);
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-soft, 8px);
    padding: 12px 12px 10px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
    z-index: 4000;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .amp-popover-title {
    font-size: var(--ga-text-title, 14px);
    font-weight: 650;
    color: var(--ga-ink-0);
  }
  .amp-row {
    display: grid;
    grid-template-columns: 80px 1fr 48px;
    align-items: center;
    gap: 8px;
  }
  .amp-row-label {
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1);
  }
  .amp-slider {
    width: 100%;
    accent-color: var(--ga-selection-line);
  }
  .amp-row-value {
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-0);
    text-align: right;
  }
  .amp-select {
    min-width: 0;
    height: var(--ga-control-h-sm, 22px);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 3px);
    background: var(--ga-slot, #050607);
    color: var(--ga-ink-0);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
  }
  .amp-popover-hint {
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2);
    line-height: 1.4;
    padding-top: 4px;
    border-top: 1px solid var(--ga-line-1);
  }

  /* Per-band readout (horizontal bars showing live levels) */
  .amp-bands-readout {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--ga-line-1);
  }
  .amp-popover-subhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2);
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line-1);
  }
  .amp-reset-btn {
    height: var(--ga-control-h-sm, 22px);
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1);
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
    padding: 0 8px;
    border-radius: var(--ga-r-hard, 5px);
    cursor: pointer;
  }
  .amp-reset-btn:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  .amp-band {
    display: grid;
    grid-template-columns: 60px 1fr 70px;
    align-items: center;
    gap: 6px;
  }
  .amp-band-name {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    color: var(--ga-ink-2);
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
  }
  .amp-band-track {
    height: 4px;
    background: rgba(255, 255, 255, 0.05);
    border-radius: 2px;
    overflow: hidden;
  }
  .amp-band-fill {
    height: 100%;
    transition: width 0.05s ease-out;
  }
  /* Color-coded fills (8 bands now). Hue progression from low→high so the
     spectrum reads visually as a rainbow. */
  .amp-band-sub      { background: #f43f5e; }
  .amp-band-bass     { background: #f97316; }
  .amp-band-lomid    { background: #eab308; }
  .amp-band-mid      { background: #22c55e; }
  .amp-band-himid    { background: #14b8a6; }
  .amp-band-treble   { background: var(--ga-blue-400); }
  .amp-band-air      { background: #8b5cf6; }
  .amp-band-presence { background: #ec4899; }

  .amp-band-gain {
    width: 70px;
    accent-color: var(--ga-selection-line);
    height: 4px;
  }

  /* Kick + snare onset dots — same layout as the generic beat dot but
     color-coded to their band groups for at-a-glance distinction. */
  .amp-ks {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .amp-ks-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #333;
    transition: background 0.04s, box-shadow 0.04s;
  }
  .amp-ks-dot.amp-kick.flash {
    background: #f97316;
    box-shadow: 0 0 8px #f97316aa;
  }
  .amp-ks-dot.amp-snare.flash {
    background: var(--ga-blue-400);
    box-shadow: 0 0 8px var(--ga-blue-a70);
  }
</style>
