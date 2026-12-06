<script lang="ts">
  // Deck controls under the grid: rows/cols, groups, audio in/out, tempo, launch quantize, Ableton.
  // Moved out of VJModePanel.svelte; the panel passes in what it uses.
  import { abletonConnected } from '../../ableton/abletonBridge';
  import { vjClipLauncher } from '../../stores/vjClipLauncher';
  import AudioInputPicker from '../AudioInputPicker.svelte';
  import AudioMeterPanel from '../AudioMeterPanel.svelte';
  import ShowSoundtrackBar from '../ShowSoundtrackBar.svelte';
  import VJAudioOutput from '../VJAudioOutput.svelte';
  import VJGroups from '../VJGroups.svelte';
  import VJTempoControls from '../VJTempoControls.svelte';
  import { isDesktopApp } from '$lib/bridge';

  let {
    abletonBridgeOpen = $bindable(),
  }: {
    abletonBridgeOpen: boolean;
  } = $props();
</script>

<div class="vj-dock" role="toolbar" aria-label="Deck controls">
  <div class="grid-dimension-controls">
    <div class="dim-group">
      <span class="dim-label">Rows</span>
      <button class="dim-btn" onclick={() => vjClipLauncher.removeLayer()} title="Remove row" aria-label="Remove row">−</button>
      <span class="dim-value">{$vjClipLauncher.numLayers}</span>
      <button class="dim-btn" onclick={() => vjClipLauncher.addLayer()} title="Add row" aria-label="Add row">+</button>
    </div>
    <div class="dim-group">
      <span class="dim-label">Cols</span>
      <button class="dim-btn" onclick={() => vjClipLauncher.removeColumn()} title="Remove column" aria-label="Remove column">−</button>
      <span class="dim-value">{$vjClipLauncher.numColumns}</span>
      <button class="dim-btn" onclick={() => vjClipLauncher.addColumn()} title="Add column" aria-label="Add column">+</button>
    </div>
  </div>
  <VJGroups />
  <div class="vj-dock-group">
    <AudioMeterPanel openUp={false} alwaysShow={true} />
    <VJTempoControls />

    <!-- Same picker component mapping and Performer use; state flows
         through audioStore, so toggling here flips every mode. -->
    <AudioInputPicker showWaveform={false} openUp={false} />
    {#if isDesktopApp}<VJAudioOutput />{/if}
    <!-- The Show timeline's soundtrack, when the show has one: its
         transport keeps running in VJ mode. -->
    <ShowSoundtrackBar />

    <!-- Launch quantization. OFF = instant trigger (default); 1/4..4bar
         align launches to detected beats (or the virtual clock at the
         current BPM when audio is off). -->
    <div class="dock-quant" title="Launch quantize — clips and columns fire together on the next selected beat boundary">
      <span class="dock-quant-label">Quantize</span>
      <select
        class="dock-quant-select"
        aria-label="Launch quantization"
        value={$vjClipLauncher.quantization}
        onchange={(e) => vjClipLauncher.setQuantization((e.target as HTMLSelectElement).value as any)}
        data-midi-path="vj:quantize"
        data-midi-label="Launch Quantize"
        data-midi-discrete="true"
      >
        <option value="off">Off</option>
        <option value="1/4">1/4</option>
        <option value="1/2">1/2</option>
        <option value="1bar">1 bar</option>
        <option value="2bar">2 bars</option>
        <option value="4bar">4 bars</option>
      </select>
      <!-- Queued launches: a badge on the box's corner, so it never
           widens the bar and pushes the controls onto another line. -->
      {#if $vjClipLauncher.pendingTriggers.length > 0}
        <span class="dock-quant-pending" title="{$vjClipLauncher.pendingTriggers.length} launch{$vjClipLauncher.pendingTriggers.length === 1 ? '' : 'es'} queued">
          {$vjClipLauncher.pendingTriggers.length}
        </span>
      {/if}
    </div>
    <button class="dock-ableton" class:connected={$abletonConnected} onclick={() => (abletonBridgeOpen = true)} title={$abletonConnected ? 'Ableton Live connected — link scenes and clips to visuals' : 'Link Ableton Live scenes and clips to visuals'} aria-label="Open Ableton bridge">
      <span class="dock-ableton-dot" aria-hidden="true"></span>
      Ableton
    </button>
  </div>


</div>

<style>
  /* The deck bars (blocks row and this dock) use the top bar's control
     size, so their own chips match the tempo widgets that sit in them:
     30px, 13px, 600. Compact controls wrap as groups on narrow decks;
     popovers stay unclipped. */
  .vj-dock {
    flex-wrap: wrap;
    white-space: nowrap;
    --vj-header-font: var(--ga-text-body, 13px);
    --vj-control-h: var(--ga-bar-control-h, 30px);
    --vj-meter-gap: 4px;
    --vj-right-gap: 4px;
    margin-bottom: 8px;
    border-radius: var(--ga-r-soft, 8px);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 8px;
    flex: 0 0 auto;
    box-sizing: border-box;
    padding: 6px 8px;
    background: var(--ga-bar, #100f0d);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    /* Popovers open upward out of this bar, so it can't clip them. */
    overflow: visible;
    position: relative;
    z-index: 15;
  }
  .vj-dock-group {
    flex: 1 1 auto;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: var(--vj-meter-gap);
    min-width: 0;
  }
  /* Quantize: label and field in one chip, like Nudge beside it. */
  .dock-quant {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    padding: 0 3px 0 10px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    height: var(--vj-control-h);
  }
  .dock-quant:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .dock-ableton {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    box-sizing: border-box;
    height: var(--vj-control-h);
    padding: 0 12px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0;
    cursor: pointer;
  }
  .dock-ableton:hover { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .dock-ableton:focus-visible { outline: 2px solid var(--ga-focus, #8aa4ff); outline-offset: 1px; }
  .dock-ableton-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ga-ink-3, #39342c); }
  .dock-ableton.connected .dock-ableton-dot { background: var(--ga-live, #46d18a); }
  .dock-quant-label {
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-2, #89857e);
  }
  .dock-quant-select {
    height: calc(var(--vj-control-h) - 8px);
    box-sizing: border-box;
    background: var(--ga-slot, #060504);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    font-family: inherit;
    font-size: var(--vj-header-font);
    font-weight: var(--ga-weight-control, 600);
    padding: 0 6px;
    cursor: pointer;
  }
  .dock-quant-select:focus-visible { outline: 2px solid var(--ga-focus, #8aa4ff); outline-offset: 1px; }
  /* Labelled toolbar buttons: icon + word, sized like the other chips. */
  .dock-quant-pending {
    position: absolute;
    top: -6px;
    right: -6px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: #ffd166;
    color: #1a1406;
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    pointer-events: none;
  }
  .vj-dock :global(.amp-strip),
  .vj-dock :global(.audio-input-picker) {
    gap: var(--vj-meter-gap);
  }
  .vj-dock :global(.amp-bandstrip) {
    gap: var(--vj-amp-bar-gap);
  }

  /* ── Deck bar fills its row ──
     Every control takes a share of the width in proportion to how much it
     holds, never less than its content. The buttons inside stop growing at
     a sensible width and sit centred in their share. On a narrow deck the
     bar wraps control by control, and each line fills the same way. Scoped to this bar: the same components
     sit at their natural size in mapping mode and Performer. */
  .vj-dock {
    gap: 6px 8px;
    justify-content: space-between;
  }
  .vj-dock > .grid-dimension-controls { flex: 1.4 1 auto; }
  .vj-dock .dim-group { flex: 1 1 0; justify-content: space-between; }
  .vj-dock .dim-group .dim-value { flex: 1 1 auto; }
  .vj-dock .dim-group .dim-btn { width: 28px; flex: 0 0 auto; }
  .vj-dock > :global(.groups) { flex: 0.7 1 auto; }
  .vj-dock > :global(.groups) > :global(.groups-trigger) { width: 100%; height: var(--vj-control-h); display: inline-flex; align-items: center; justify-content: center; }
  /* The group's controls wrap one by one with the rest of the bar, so a
     narrow deck fills every line rather than leaving a gap at the end of
     the first. */
  .vj-dock > .vj-dock-group { display: contents; }
  .vj-dock > .vj-dock-group > :global(*) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(button),
  .vj-dock > .vj-dock-group :global(label) { justify-content: center; }

  /* Meter + tap tempo: the widest group. */
  .vj-dock > .vj-dock-group > :global(.amp-strip) { flex-grow: 4; }
  .vj-dock > .vj-dock-group :global(.amp-fft-btn) { flex: 1 1 auto; max-width: 200px; }
  .vj-dock > .vj-dock-group :global(.bpm-tap-widget) { flex: 3 1 auto; }
  .vj-dock > .vj-dock-group :global(.bpm-tap-btn) { flex: 1 1 auto; max-width: 90px; }
  .vj-dock > .vj-dock-group :global(.bpm-readout) { flex: 1.2 1 auto; max-width: 120px; }
  .vj-dock > .vj-dock-group :global(.bpm-auto-btn) { flex: 2 1 auto; max-width: 190px; }

  /* Nudge and resync. */
  .vj-dock > .vj-dock-group > :global(.tempo-controls) { flex-grow: 1.6; }
  .vj-dock > .vj-dock-group :global(.nudge-group) { flex: 2 1 auto; }
  .vj-dock > .vj-dock-group :global(.nudge-group button) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(.tempo-controls > button) { flex: 1 1 auto; }

  /* Audio in and out. */
  .vj-dock > .vj-dock-group > :global(.audio-input-picker) { flex-grow: 0.8; }
  .vj-dock > .vj-dock-group :global(.aip-mic-group) { flex: 2 1 auto; }
  .vj-dock > .vj-dock-group :global(.aip-mic-main) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group :global(.audio-input-picker > .aip-btn) { flex: 1 1 auto; }
  .vj-dock > .vj-dock-group > :global(.audio-output) { flex-grow: 1.2; }
  .vj-dock > .vj-dock-group :global(.audio-output > .output-button) { width: 100%; }

  /* Launch quantize and the Ableton tray. */
  .vj-dock > .vj-dock-group > .dock-quant { flex-grow: 1.1; justify-content: center; gap: 10px; }
  .vj-dock > .vj-dock-group > .dock-quant .dock-quant-select { flex: 1 1 auto; max-width: 90px; text-align: center; }
  .vj-dock > .vj-dock-group > .dock-ableton { flex-grow: 1.1; justify-content: center; }
  /* Rows / Cols steppers: built like the Nudge group in the same bar. */
  .grid-dimension-controls {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 6px;
    padding: 0 8px 0 0;
    border-right: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    margin: 0;
  }

  .dim-group {
    display: flex;
    box-sizing: border-box;
    align-items: center;
    gap: 0;
    height: var(--vj-control-h, 30px);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-card, #16140f);
    overflow: hidden;
  }

  .dim-group:hover {
    border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24));
  }

  .dim-label {
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink-2, #89857e);
    letter-spacing: 0;
    text-transform: none;
    margin-right: 0;
    padding: 0 8px;
  }

  .dim-btn {
    width: 28px;
    height: 100%;
    background: transparent;
    border: 0;
    border-left: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: 0;
    color: var(--ga-ink-0, #f2ede4);
    font-family: inherit;
    font-size: var(--ga-text-title, 14px);
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    padding: 0;
  }

  .dim-btn:hover {
    background: var(--ga-sub, #1e1b16);
  }

  .dim-btn:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
    outline-offset: -2px;
  }

  .dim-value {
    align-self: stretch;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--ga-text-body, 13px);
    color: var(--ga-ink-0, #f2ede4);
    font-weight: 600;
    min-width: 24px;
    font-variant-numeric: tabular-nums;
    text-align: center;
    border-left: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    background: var(--ga-slot, #060504);
  }
</style>
