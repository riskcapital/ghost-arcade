<script lang="ts">
  /**
   * The Touch Stage (Desktop Link): the desktop's picture under your fingers and the Pencil, played
   * live. The strip below follows the desktop layer picked: smoke and ink pour from every finger,
   * a 3D world takes Pour, Fire and Balls where you tap, and anything else gets the signal pad. Every
   * pad sends the Pencil, the fingers and (with Tilt on) the iPad's tilt to the desktop's signal bus,
   * so any of its sliders can follow them.
   */
  import { onDestroy } from 'svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';
  import { imuFrom, type LiveTool } from '../../../mobile/studio/pro/liveInputSender';
  import { INSTRUMENTS, STAGE_COLOURS, type StageTool } from '../../../mobile/studio/pro/touchStage';
  import { desktopBrush } from '../../../mobile/studio/pro/desktopLink';
  import { DESK_BOUNCE_DEFAULT } from '../../../mobile/studio/pro/desktopBounce';

  /** Where the desktop's frame sits in the area, in its pixels. */
  let { box }: { box: { x: number; y: number; w: number; h: number } } = $props();

  const live = link.live;
  const supported = $derived(link.capabilities.includes('live-input'));
  const layerId = $derived(link.selected);
  const kind = $derived(layerId ? link.kinds[layerId] ?? 'bus' : 'bus');
  const inst = $derived(INSTRUMENTS[kind]);
  let toolFor = $state<Record<string, StageTool['id']>>({});
  const tool = $derived(toolFor[kind] ?? inst.tools[0]!.id);
  let colour = $state(0);
  let paused = $state(false);
  let tilt = $state(false);
  let tiltNote = $state('');
  let zero = { roll: 0, pitch: 0 };
  let last: { roll: number; pitch: number } = { roll: 0, pitch: 0 };
  let accel: { x?: number | null; y?: number | null; z?: number | null } | null = null;

  $effect(() => {
    live.targetLayerId = layerId;
    live.color = STAGE_COLOURS[colour] ?? null;
    live.tool = (['pour-fluid', 'ignite', 'balls', 'neon', 'glow'].includes(tool) ? 'bus' : tool) as LiveTool;
  });

  // Neon: one stroke at a time (the Pencil, or the first finger) onto the desktop's light painting.
  let neonSize = $state(12);
  let drawing: { id: number; layer: string; t0: number } | null = null;
  const bounceOk = $derived(link.capabilities.includes('light-bounce'));
  const bounce = $derived(layerId ? link.bounces[layerId] ?? DESK_BOUNCE_DEFAULT : DESK_BOUNCE_DEFAULT);
  let bounceOpen = $state(false);
  function neon(e: PointerEvent, phase: 'down' | 'move' | 'up', rect: { left: number; top: number; width: number; height: number }) {
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.6;
    if (phase === 'down' && !drawing && layerId) {
      if (e.pointerType === 'pen' && e.buttons === 0) return;
      drawing = { id: e.pointerId, layer: layerId, t0: e.timeStamp };
      const c = STAGE_COLOURS[colour] ?? [1, 1, 1];
      link.neonStart(layerId, desktopBrush({ brush: tool === 'neon' || tool === 'glow' || tool === 'fire' ? tool : 'neon', color: c, size: neonSize, opacity: 1 }, 1920));
      link.neonPoint(layerId, x, y, pressure, 0);
    } else if (drawing?.id === e.pointerId && phase === 'move') {
      link.neonPoint(drawing.layer, x, y, pressure, e.timeStamp - drawing.t0);
    } else if (drawing?.id === e.pointerId && phase === 'up') {
      link.neonPoint(drawing.layer, x, y, pressure, e.timeStamp - drawing.t0);
      link.neonEnd(drawing.layer);
      drawing = null;
    }
  }
  function bounceSet(patch: Record<string, number | boolean>, continuous = false) { if (layerId) link.setBounce(layerId, patch, continuous); }
  function toggleDepth() {
    if (!layerId) return;
    if (link.depthOn) { link.stopDepth(); link.setBounce(layerId, { relief: 'none' }); }
    else void link.startDepth(layerId);
  }

  function frame(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    return { left: r.left + box.x, top: r.top + box.y, width: box.w, height: box.h };
  }
  function pointer(e: PointerEvent, phase: 'down' | 'move' | 'up' | 'hover') {
    e.stopPropagation();
    if (paused || !supported) return;
    const el = e.currentTarget as HTMLElement;
    const rect = frame(el);
    if (phase === 'down') {
      el.setPointerCapture?.(e.pointerId);
      if (kind === 'world' && layerId) {
        const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) link.send({ type: 'studio_world_action', layerId, what: tool === 'pour-fluid' ? 'pour' : tool, point: { x, y } });
      }
    }
    if (kind === 'neon' && phase !== 'hover') neon(e, phase, rect);
    live.pointer(e, rect, phase === 'move' && e.pointerType === 'pen' && !e.buttons ? 'hover' : phase);
  }

  function orientation(e: DeviceOrientationEvent) {
    const imu = imuFrom(e, accel, zero);
    last = { roll: imu.roll + zero.roll, pitch: imu.pitch + zero.pitch };
    if (!paused) live.motion(imu);
  }
  function motion(e: DeviceMotionEvent) { accel = e.acceleration; }
  async function toggleTilt() {
    tiltNote = '';
    if (!tilt) {
      const ask = (globalThis.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })?.requestPermission;
      if (ask) {
        try { if ((await ask()) !== 'granted') { tiltNote = 'Motion access is off for Ghost Arcade in Settings.'; return; } } catch { tiltNote = 'Motion access is off for Ghost Arcade in Settings.'; return; }
      }
    }
    tilt = !tilt;
  }
  $effect(() => {
    if (!tilt) return;
    addEventListener('deviceorientation', orientation);
    addEventListener('devicemotion', motion);
    return () => { removeEventListener('deviceorientation', orientation); removeEventListener('devicemotion', motion); };
  });
  /** The way the iPad is held now counts as level. */
  function recenter() { zero = { ...last }; }
  function togglePause() { paused = !paused; if (paused) live.stop(); }
  onDestroy(() => live.stop());
</script>

<div class="stage" role="application" aria-label="Touch Stage"
  onpointerdown={(e) => pointer(e, 'down')} onpointermove={(e) => pointer(e, 'move')}
  onpointerup={(e) => pointer(e, 'up')} onpointercancel={(e) => { e.stopPropagation(); if (drawing?.id === e.pointerId) { link.neonEnd(drawing.layer); drawing = null; } live.release(); }} onpointerleave={(e) => { if (e.pointerType === 'pen') e.stopPropagation(); }}>
  {#if !supported}
    <p class="hint">Update Ghost Arcade on the desktop to play it from here.</p>
  {:else if !layerId}
    <p class="hint">Pick a desktop layer to play.</p>
  {:else if paused}
    <p class="hint">Paused. Nothing reaches the desktop.</p>
  {:else}
    <p class="hint quiet">{inst.hint}</p>
  {/if}
  {#if kind === 'neon' && layerId && bounceOk && bounce.enabled && bounceOpen}
    <div class="tray upper" role="group" aria-label="Light Bounce" onpointerdown={(e) => e.stopPropagation()}>
      <label class="size"><span>Height</span><input type="range" min="0" max="200" step="1" value={bounce.lightHeight} oninput={(e) => bounceSet({ lightHeight: +e.currentTarget.value }, true)} /></label>
      <label class="size"><span>Light</span><input type="range" min="0" max="4" step="0.05" value={bounce.intensity} oninput={(e) => bounceSet({ intensity: +e.currentTarget.value }, true)} /></label>
      <label class="size"><span>Reach</span><input type="range" min="0" max="1200" step="10" value={bounce.falloff} oninput={(e) => bounceSet({ falloff: +e.currentTarget.value }, true)} /></label>
      <label class="size"><span>Soft</span><input type="range" min="0.02" max="1" step="0.01" value={bounce.softness} oninput={(e) => bounceSet({ softness: +e.currentTarget.value }, true)} /></label>
      <button class:active={link.depthOn || bounce.depthRelief} aria-pressed={link.depthOn || bounce.depthRelief} title="Shadows round real people and objects: this iPad's LiDAR depth becomes the wall's relief" onclick={toggleDepth}>LiDAR relief</button>
      {#if link.depthStatus}<span class="note">{link.depthStatus}</span>{/if}
    </div>
  {/if}
  <div class="tray" role="toolbar" aria-label="Touch Stage" onpointerdown={(e) => e.stopPropagation()}>
    <span class="name">{inst.label}</span>
    {#if inst.tools.length > 1}
      <div class="seg" role="group" aria-label="What a tap does">
        {#each inst.tools as t (t.id)}<button class:active={tool === t.id} aria-pressed={tool === t.id} onclick={() => (toolFor = { ...toolFor, [kind]: t.id })}>{t.label}</button>{/each}
      </div>
    {/if}
    {#if kind === 'smoke' || kind === 'ink' || kind === 'neon'}
      <div class="swatches" role="radiogroup" aria-label="Colour">
        {#each STAGE_COLOURS as c, i (i)}
          <button role="radio" aria-checked={colour === i} aria-label={c ? `Colour ${i}` : 'The layer\'s own colours'} class="sw" class:on={colour === i} class:own={!c}
            style:background={c ? `rgb(${c.map((v) => Math.round(v * 255)).join(',')})` : undefined} onclick={() => (colour = i)}></button>
        {/each}
      </div>
    {/if}
    {#if kind === 'neon' && layerId}
      <label class="size"><span>Size</span><input type="range" min="2" max="60" step="1" bind:value={neonSize} aria-label="Line size" /></label>
      <button onclick={() => link.send({ type: 'lightpainting_undo', layerId })} aria-label="Undo the last line on the desktop">Undo</button>
      <button onclick={() => link.send({ type: 'lightpainting_clear', layerId })}>Clear</button>
      {#if bounceOk}<button class:active={bounce.enabled} aria-pressed={bounce.enabled} title="Real light and soft shadows from these lines on the wall" onclick={() => { const on = !bounce.enabled; bounceSet({ enabled: on }); bounceOpen = on; }}>Bounce</button>
        {#if bounce.enabled}<button class:active={bounceOpen} aria-pressed={bounceOpen} aria-label="Light Bounce settings" onclick={() => (bounceOpen = !bounceOpen)}>…</button>{/if}{/if}
    {/if}
    <button class:active={tilt} aria-pressed={tilt} onclick={toggleTilt} title={kind === 'smoke' || kind === 'ink' ? 'Tilt the iPad to steer the wind' : kind === 'liquid' ? 'Tilt the iPad to slosh the liquid' : 'Send the iPad\'s tilt to the desktop'}>Tilt</button>
    {#if tilt}<button onclick={recenter} title="The way you hold the iPad now counts as level">Level</button>{/if}
    <button class:active={paused} aria-pressed={paused} onclick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
    {#if tiltNote}<span class="note">{tiltNote}</span>{/if}
  </div>
</div>

<style>
  .stage { position: absolute; inset: 0; touch-action: none; }
  .hint { position: absolute; left: 0; right: 0; top: 12px; margin: 0 auto; width: fit-content; max-width: calc(100% - 32px); text-align: center; padding: 6px 12px; border-radius: 10px; background: rgba(13, 12, 10, 0.82); color: var(--ga-ink-1, #d8d0c4); font-size: 12px; pointer-events: none; }
  .hint.quiet { opacity: 0.75; }
  .tray { position: absolute; left: 0; right: 0; bottom: 12px; margin: 0 auto; width: fit-content; display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 14px; background: rgba(22, 20, 15, 0.95); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.2)); max-width: calc(100% - 24px); flex-wrap: wrap; justify-content: center; }
  .tray.upper { bottom: 74px; }
  .size { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ga-ink-2); }
  .size input { width: 96px; height: 44px; accent-color: var(--ga-coral-400, #ff7759); }
  .name { font-size: 12px; color: var(--ga-ink-1, #d8d0c4); padding: 0 6px; }
  .note { font-size: 12px; color: var(--ga-ink-2); padding: 0 6px; }
  button { min-height: 44px; min-width: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-raise, #26221c); color: var(--ga-ink-0, #f2ede4); font: inherit; font-size: 13px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  button.active { border-color: var(--ga-coral-400, #ff7759); color: #ffc1af; background: #3a1912; }
  .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 12px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-slot, #060504); }
  .seg button { border-color: transparent; background: none; min-width: 60px; padding: 0 10px; }
  .seg button.active { border-color: var(--ga-coral-400, #ff7759); background: #3a1912; }
  .swatches { display: inline-flex; gap: 4px; padding: 0 4px; }
  .sw { min-width: 30px; width: 30px; min-height: 30px; height: 30px; padding: 0; border-radius: 50%; border: 2px solid transparent; }
  .sw.own { background: conic-gradient(#ff2e66, #ffd23a, #4dff73, #1ad9ff, #b34dff, #ff2e66); }
  .sw.on { border-color: var(--ga-ink-0, #f2ede4); }
</style>
