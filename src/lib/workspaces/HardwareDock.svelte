<script lang="ts">
  /**
   * Hardware & Sensors dock: WLED, Pixel map, DMX in, Kinect, Camera & body
   * and Phone LiDAR, each with a status dot and one line of what it is doing,
   * and the outputs readout at the right end. A chip opens a popover with
   * the few live switches a show needs and the way to its setup in Settings
   * (setup itself never moves out of Settings).
   *
   * Perform shows the full strip; Map shows the status dots only (`compact`).
   */
  import { onDestroy } from 'svelte';
  import { project } from '../stores/layers';
  import { wledTelemetry } from '../wled/sender';
  import { pixelMapBlackout, pixelMapStats } from '../pixelmap/sender';
  import { dmxActivity, dmxStore } from '../dmx/dmxStore';
  import { kinectLive } from '../kinect/kinectBus';
  import { mediaPipeStore } from '../stores/mediaPipe';
  import { phoneVision } from '../stores/phoneVision';
  import { phoneLinked } from '../stores/phoneLink';
  import { outputsPillState } from '../outputs/outputsLive';
  import {
    cameraStatus, dmxInStatus, kinectStatus, lidarStatus, outputsReadout, pixelMapStatus, wledStatus,
    type ChipId, type ChipStatus,
  } from './hardwareStatus';

  let { compact = false }: { compact?: boolean } = $props();

  // Recency needs a clock; a slow one is enough for "still sending".
  let now = $state(Date.now());
  const clock = setInterval(() => (now = Date.now()), 1000);
  onDestroy(() => clearInterval(clock));

  let lastDmxAt = $state(0);
  const stopDmx = dmxActivity.subscribe(() => (lastDmxAt = Date.now()));
  onDestroy(stopDmx);

  const controllers = $derived($project.wledControllers ?? []);
  const chips = $derived<ChipStatus[]>([
    wledStatus(controllers, $wledTelemetry, controllers.map((c) => c.id), now),
    pixelMapStatus($project.pixelMap ?? null, $pixelMapStats, $pixelMapBlackout),
    dmxInStatus($dmxStore, lastDmxAt, now),
    kinectStatus($kinectLive),
    cameraStatus($mediaPipeStore),
    lidarStatus($phoneLinked, $phoneVision),
  ]);
  const outputs = $derived(outputsReadout($outputsPillState));

  let open = $state<ChipId | null>(null);
  let anchor = $state({ left: 0, bottom: 0 });
  const openChip = $derived(chips.find((c) => c.id === open) ?? null);

  function toggle(id: ChipId, e: MouseEvent) {
    if (open === id) { open = null; return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    anchor = { left: Math.min(r.left, window.innerWidth - 340), bottom: window.innerHeight - r.top + 6 };
    open = id;
  }

  function openSettings(chip: ChipStatus) {
    open = null;
    window.dispatchEvent(new CustomEvent('open-settings'));
    setTimeout(() => window.dispatchEvent(new CustomEvent('ga-settings-section', { detail: chip.settings })), 0);
  }

  /** The popover and its backdrop live on <body>, clear of the bar's styles. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy() { node.remove(); } };
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && open) { open = null; e.stopPropagation(); }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="hw-dock" class:compact role="toolbar" aria-label="Hardware and sensors" data-hardware-dock={compact ? 'compact' : 'full'}>
  {#if !compact}<span class="hw-eyebrow">Hardware &amp; sensors</span>{/if}
  {#each chips as chip (chip.id)}
    <button
      class="hw-chip"
      class:on={open === chip.id}
      onclick={(e) => toggle(chip.id, e)}
      title={`${chip.label}: ${chip.meta}`}
      aria-expanded={open === chip.id}
      data-hw-chip={chip.id}
      data-hw-state={chip.state}
    >
      <span class="dot {chip.state}"></span>
      {#if !compact}<span class="name">{chip.label}</span><span class="meta">{chip.meta}</span>{/if}
    </button>
  {/each}
  {#if !compact}
    <span class="hw-grow"></span>
    <span class="hw-outputs" data-hw-outputs><span class="dot {outputs.state}"></span>{outputs.text}</span>
  {/if}
</div>

{#if openChip}
  <button class="hw-backdrop" use:portal aria-label="Close" onclick={() => (open = null)}></button>
  <div class="hw-pop" use:portal role="dialog" aria-label={openChip.label} style:left="{anchor.left}px" style:bottom="{anchor.bottom}px" data-hw-pop={openChip.id}>
    <header><span class="dot {openChip.state}"></span><b>{openChip.label}</b><span class="meta">{openChip.meta}</span></header>

    {#if openChip.id === 'wled'}
      {#each controllers as c (c.id)}
        <div class="row">
          <span class="dot {c.enabled && now - ($wledTelemetry[c.id]?.updatedAt ?? 0) < 2000 ? 'live' : c.enabled ? 'warn' : 'off'}"></span>
          <span class="rname">{c.name}</span>
          <span class="rmeta">{c.ledCount} LEDs</span>
          <button class="sw" class:on={c.enabled} role="switch" aria-checked={c.enabled} aria-label="Send to {c.name}"
            onclick={() => project.updateWLEDController(c.id, { enabled: !c.enabled })}><span></span></button>
        </div>
        <label class="row slider">
          <span>Brightness</span>
          <input type="range" min="0" max="1" step="0.01" value={c.brightness ?? 1}
            oninput={(e) => project.updateWLEDController(c.id, { brightness: +(e.currentTarget as HTMLInputElement).value })} />
          <span class="rmeta">{Math.round((c.brightness ?? 1) * 100)}%</span>
        </label>
      {:else}
        <p class="hint">No controllers yet.</p>
      {/each}
    {:else if openChip.id === 'pixelmap'}
      {#if $project.pixelMap?.fixtures.length}
        <div class="row">
          <span class="rname">Send</span>
          <button class="sw" class:on={$project.pixelMap.enabled} role="switch" aria-checked={$project.pixelMap.enabled} aria-label="Send the pixel map"
            onclick={() => project.updatePixelMap({ enabled: !$project.pixelMap?.enabled })}><span></span></button>
        </div>
        <div class="row">
          <span class="rname">Blackout</span>
          <button class="sw warn" class:on={$pixelMapBlackout} role="switch" aria-checked={$pixelMapBlackout} aria-label="Lighting blackout"
            onclick={() => pixelMapBlackout.update((b) => !b)}><span></span></button>
        </div>
      {:else}
        <p class="hint">No fixtures yet.</p>
      {/if}
    {:else if openChip.id === 'dmx'}
      <div class="row">
        <span class="rname">Listen</span>
        <button class="sw" class:on={$dmxStore.enabled} role="switch" aria-checked={$dmxStore.enabled} aria-label="Listen for DMX"
          onclick={() => dmxStore.setEnabled(!$dmxStore.enabled)}><span></span></button>
      </div>
      <p class="hint">{$dmxStore.bindings.length} bindings.</p>
    {:else if openChip.id === 'camera'}
      <div class="row">
        <span class="rname">Camera</span>
        <button class="sw" class:on={$mediaPipeStore.running} role="switch" aria-checked={$mediaPipeStore.running} aria-label="Run the camera"
          disabled={$mediaPipeStore.starting}
          onclick={() => ($mediaPipeStore.running ? mediaPipeStore.stop() : mediaPipeStore.start())}><span></span></button>
      </div>
      <p class="hint">{$mediaPipeStore.bindings.length} bindings.</p>
    {:else if openChip.id === 'kinect'}
      <p class="hint">Kinect runs while a binding, an air zone or a signal route reads it.</p>
    {:else}
      <p class="hint">Link the phone app to stream LiDAR depth and run Auto Map.</p>
    {/if}

    <button class="settings" onclick={() => openChip && openSettings(openChip)} data-hw-settings>Set up in Settings →</button>
  </div>
{/if}

<style>
  .hw-dock {
    flex: 0 0 34px;
    height: 34px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 10px;
    border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: var(--ga-panel, #0b0d11);
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-1, #c9ced8);
    min-width: 0;
    overflow: hidden;
  }
  .hw-dock.compact { flex: 0 0 auto; height: auto; gap: 2px; padding: 0 4px; border: 0; background: transparent; }
  .hw-eyebrow {
    margin-right: 6px;
    font-size: var(--ga-text-eyebrow, 10px);
    letter-spacing: var(--ga-type-label-tracking, .08em);
    text-transform: uppercase;
    color: var(--ga-ink-3, #6b7180);
    white-space: nowrap;
  }
  .hw-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 4px);
    background: transparent;
    color: inherit;
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
    min-width: 0;
  }
  .compact .hw-chip { height: 20px; padding: 0 4px; }
  .hw-chip:hover, .hw-chip.on { background: var(--ga-surface-2, rgba(255, 255, 255, 0.05)); border-color: var(--ga-line-2, rgba(255, 255, 255, 0.12)); }
  .name { color: var(--ga-ink-0, #eef0f4); font-weight: 600; }
  .meta { color: var(--ga-ink-2, #8a8f99); overflow: hidden; text-overflow: ellipsis; }
  .hw-grow { flex: 1; }
  .hw-outputs { display: inline-flex; align-items: center; gap: 6px; color: var(--ga-ink-1, #c9ced8); white-space: nowrap; }
  .dot { flex: 0 0 7px; width: 7px; height: 7px; border-radius: 50%; background: var(--ga-ink-3, #444); }
  .dot.idle { background: var(--ga-ink-2, #8a8f99); }
  .dot.live { background: var(--ga-live, #46d18a); box-shadow: 0 0 6px var(--ga-live, #46d18a); }
  .dot.warn { background: var(--ga-amber, #f0b43c); }
  .dot.error { background: var(--ga-red, #ff5d5d); }
  .hw-backdrop { position: fixed; inset: 0; z-index: 200099; border: 0; background: transparent; cursor: default; }
  .hw-pop {
    position: fixed;
    z-index: 200100;
    width: 320px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    background: var(--ga-surface-3, #15171c);
    border: 1px solid var(--ga-line-3, rgba(255, 255, 255, 0.18));
    border-radius: var(--ga-r-soft, 8px);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #c9ced8);
  }
  .hw-pop header { display: flex; align-items: center; gap: 8px; }
  .hw-pop header b { color: var(--ga-ink-0, #eef0f4); }
  .hw-pop header .meta { margin-left: auto; font-size: var(--ga-text-meta, 11px); }
  .row { display: flex; align-items: center; gap: 8px; min-height: 24px; }
  .rname { color: var(--ga-ink-0, #eef0f4); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rmeta { color: var(--ga-ink-2, #8a8f99); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: var(--ga-text-meta, 11px); }
  .slider input { flex: 1; }
  .hint { margin: 0; color: var(--ga-ink-2, #8a8f99); font-size: var(--ga-text-meta, 11px); line-height: 1.45; }
  .sw {
    position: relative; flex: 0 0 30px; width: 30px; height: 16px; padding: 0; border: 0; border-radius: 8px;
    background: var(--ga-line-3, rgba(255, 255, 255, 0.18)); cursor: pointer;
  }
  .sw span { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--ga-ink-0, #eef0f4); transition: transform .12s; }
  .sw.on { background: var(--ga-blue-500, #5278ff); }
  .sw.warn.on { background: var(--ga-amber, #f0b43c); }
  .sw.on span { transform: translateX(14px); }
  .settings {
    align-self: flex-start; padding: 0; border: 0; background: none; cursor: pointer; font: inherit;
    color: var(--ga-blue-300, #8aa4ff);
  }
  .settings:hover { text-decoration: underline; }
</style>
