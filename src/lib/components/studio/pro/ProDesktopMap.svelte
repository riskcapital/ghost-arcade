<script lang="ts">
  /**
   * Editing the desktop's mapping from the iPad (Desktop Link): its layers drawn in its output frame.
   * Points: the Pencil (or a finger) drags a corner pin or mesh point, moving with the Pencil from
   * where it was (no jump). Warp: push the mesh like clay; pressure is strength, the slider its size.
   * Every move reaches the desktop as it happens; Undo puts the layer back there too. The hovering
   * Pencil shows a crosshair on the desktop's projection. Behind the outlines, the desktop's own
   * output picture (a few frames a second, sent only while this is open and Picture is on).
   */
  import { onDestroy, untrack } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';
  import { handles, hitHandle, inside, meshFromCorners, outline, pointOf, warpBrush, withPoint, type DesktopWarpLayer, type Handle, type P } from '../../../mobile/studio/pro/desktopWarp';
  let { onclose }: { onclose: () => void } = $props();

  let tool = $state<'points' | 'warp'>('points');
  let brush = $state(0.12); // warp radius, 0..1 of the output's width
  let box = $state({ x: 0, y: 0, w: 1, h: 1 });
  let area = $state<HTMLDivElement>();
  let ring = $state<P | null>(null);
  const PICTURE_KEY = 'ga-pro-desktop-picture';
  let picture = $state((() => { try { return localStorage.getItem(PICTURE_KEY) !== '0'; } catch { return true; } })());
  function togglePicture() { picture = !picture; try { localStorage.setItem(PICTURE_KEY, picture ? '1' : '0'); } catch { /* */ } }
  // Frames about as wide as they are shown (sharper on the Retina screen, capped for Wi-Fi).
  const previewWidth = $derived(Math.round(Math.min(960, Math.max(320, box.w * Math.min(2, globalThis.devicePixelRatio || 1))) / 64) * 64);
  $effect(() => {
    if (!picture || link.state !== 'linked') return;
    return link.watchPreview(untrack(() => previewWidth));
  });
  $effect(() => link.setPreviewWidth(previewWidth));
  const undo: DesktopWarpLayer[] = [];
  let undoCount = $state(0);

  const aspect = $derived(link.size.width / Math.max(1, link.size.height));
  const layer = $derived(link.warp.find((l) => l.id === link.selected) ?? null);
  const sx = (p: P) => box.x + p.x * box.w, sy = (p: P) => box.y + p.y * box.h;
  const pts = (ps: P[]) => ps.map((p) => `${sx(p)},${sy(p)}`).join(' ');

  function fitBox() {
    if (!area) return;
    const r = area.getBoundingClientRect(), pad = 16;
    const w = Math.min(r.width - pad * 2, (r.height - pad * 2) * aspect), h = w / aspect;
    box = { x: (r.width - w) / 2, y: (r.height - h) / 2, w, h };
  }
  $effect(() => {
    if (!area) return;
    void aspect;
    fitBox();
    const ro = new ResizeObserver(fitBox);
    ro.observe(area);
    return () => ro.disconnect();
  });

  const norm = (e: PointerEvent): P => { const r = area!.getBoundingClientRect(); return { x: (e.clientX - r.left - box.x) / box.w, y: (e.clientY - r.top - box.y) / box.h }; };
  let drag: { id: number; start: P; last: P; handle: Handle | null; from: P | null; before: DesktopWarpLayer } | null = null;
  let penDown = false;

  function down(e: PointerEvent) {
    if (!area || (penDown && e.pointerType !== 'pen')) return; // the resting hand
    if ((e.target as Element | null)?.closest?.('button')) return; // its own buttons take their taps
    if (e.pointerType === 'pen') penDown = true;
    try { area.setPointerCapture(e.pointerId); } catch { /* */ }
    const p = norm(e);
    const l = layer;
    if (tool === 'points') {
      const h = l ? hitHandle(l, p, 26 / box.w, aspect) : null;
      if (!h || !l) {
        // A tap inside another layer picks it (topmost first).
        const hit = [...link.warp].reverse().find((x) => x.visible && inside(outline(x), p));
        if (hit && hit.id !== link.selected) link.selectLayer(hit.id);
        drag = null;
        return;
      }
      drag = { id: e.pointerId, start: p, last: p, handle: h, from: pointOf(l, h), before: l };
    } else if (l?.mode === 'mesh') {
      drag = { id: e.pointerId, start: p, last: p, handle: null, from: null, before: l };
      ring = p;
    }
  }
  function move(e: PointerEvent) {
    const p = norm(e);
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      if (tool === 'warp') ring = p;
      if (!drag) link.send({ type: 'lightpainting_hover', x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) });
    }
    if (!drag || e.pointerId !== drag.id) return;
    const l = link.warp.find((x) => x.id === drag!.before.id);
    if (!l) return;
    if (drag.handle && drag.from) {
      link.editLayer(withPoint(l, drag.handle, { x: drag.from.x + p.x - drag.start.x, y: drag.from.y + p.y - drag.start.y }));
    } else {
      const strength = e.pointerType === 'pen' ? Math.max(0.15, e.pressure || 0.5) : 0.6;
      const { layer: next, moved } = warpBrush(l, drag.last, { x: p.x - drag.last.x, y: p.y - drag.last.y }, brush, strength, aspect);
      if (moved.length) link.editLayer(next);
    }
    drag.last = p;
  }
  function up(e: PointerEvent) {
    if (e.pointerType === 'pen') penDown = false;
    if (!drag || e.pointerId !== drag.id) return;
    const now = link.warp.find((x) => x.id === drag!.before.id);
    if (now && now !== drag.before) { undo.push(drag.before); if (undo.length > 60) undo.shift(); undoCount = undo.length; }
    drag = null;
  }
  function leave(e: PointerEvent) { if (e.pointerType === 'pen' && !drag) ring = null; }
  function undoLast() {
    const before = undo.pop();
    undoCount = undo.length;
    if (!before) return;
    const now = link.warp.find((x) => x.id === before.id);
    if (now && now.mode === before.mode) link.editLayer(before);
  }
  function makeMesh() { if (layer) { undo.length = 0; undoCount = 0; link.meshLayer(meshFromCorners(layer, 5, 5)); } }
  onDestroy(() => link.send({ type: 'lightpainting_hover', x: -1, y: -1 }));
</script>

<div class="pro-desk" role="application" aria-label="The desktop's mapping">
  <div class="bar" role="toolbar" aria-label="Desktop mapping tools">
    <span class="who"><i aria-hidden="true"></i>{link.host}</span>
    <div class="seg" role="group" aria-label="Desktop tool">
      <button class:active={tool === 'points'} aria-pressed={tool === 'points'} onclick={() => (tool = 'points')}>Points</button>
      <button class:active={tool === 'warp'} aria-pressed={tool === 'warp'} onclick={() => (tool = 'warp')}>Warp</button>
    </div>
    {#if tool === 'warp'}<label class="size"><span>Size</span><input type="range" min="0.03" max="0.4" step="0.005" bind:value={brush} aria-label="Warp brush size" /></label>{/if}
    <span class="grow"></span>
    <button class:active={picture} aria-pressed={picture} aria-label="Show the desktop's picture behind the outlines" onclick={togglePicture}><Icon name="output" size={17} /><span class="lbl">Picture</span></button>
    <button aria-label="Undo on the desktop" disabled={!undoCount} onclick={undoLast}><Icon name="undo" size={17} /></button>
    <button aria-label="Back to this iPad's map" onclick={onclose}><Icon name="close" size={17} /></button>
  </div>
  <div class="layers" role="group" aria-label="Desktop layers">
    {#each link.warp as l (l.id)}<button class:active={l.id === link.selected} aria-pressed={l.id === link.selected} class:off={!l.visible} onclick={() => link.selectLayer(l.id)}>{l.name}<small>{l.mode === 'mesh' && l.mesh ? `Mesh ${l.mesh.cols} × ${l.mesh.rows}` : 'Corners'}</small></button>
    {:else}<span class="none">Waiting for the desktop's layers…</span>{/each}
  </div>
  <div class="area" bind:this={area} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave} role="presentation">
    {#if picture && link.preview}<img class="picture" src={link.preview} alt="" style:left="{box.x}px" style:top="{box.y}px" style:width="{box.w}px" style:height="{box.h}px" />{/if}
    <svg aria-hidden="true" class:over={picture && !!link.preview}>
      <rect class="frame" x={box.x} y={box.y} width={box.w} height={box.h} />
      {#each link.warp as l (l.id)}
        {#if l.visible && l.id !== link.selected}<polygon class="other" points={pts(outline(l))} />{/if}
      {/each}
      {#if layer}
        {#if layer.mode === 'mesh' && layer.mesh}
          {#each layer.mesh.points as row, r (r)}<polyline class="grid" points={pts(row)} />{/each}
          {#each layer.mesh.points[0] as _, c (c)}<polyline class="grid" points={pts(layer.mesh.points.map((row) => row[c]))} />{/each}
        {/if}
        <polygon class="sel" points={pts(outline(layer))} />
        {#each handles(layer) as { p }, i (i)}<circle class="pt" cx={sx(p)} cy={sy(p)} r={layer.mode === 'mesh' ? 6 : 9} />{/each}
      {/if}
      {#if ring && tool === 'warp'}<circle class="ring" cx={sx(ring)} cy={sy(ring)} r={brush * box.w} />{/if}
    </svg>
    {#if tool === 'warp' && layer && layer.mode !== 'mesh'}
      <div class="ask"><p>Warp pushes a mesh. {layer.name} is pinned by its corners.</p><button class="primary" onclick={makeMesh}>Make it a 5 × 5 mesh</button></div>
    {:else if !layer && link.warp.length}
      <p class="hint">Tap a layer to edit it.</p>
    {/if}
  </div>
</div>

<style>
  .pro-desk button { min-height: 44px; min-width: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-raise, #26221c); color: var(--ga-ink-0, #f2ede4); font: inherit; font-size: 13px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  .pro-desk button:disabled { opacity: 0.4; }
  .pro-desk button.active, .pro-desk button.primary { border-color: var(--ga-coral-400, #ff7759); color: #ffc1af; background: #3a1912; }
  .pro-desk .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 12px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-slot, #060504); }
  .pro-desk .seg button { border-color: transparent; background: none; min-width: 72px; }
  .pro-desk .seg button.active { border-color: var(--ga-coral-400, #ff7759); background: #3a1912; }
  .pro-desk { position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; gap: 6px; padding: var(--pro-gap, 8px); background: var(--ga-bg, #0d0c0a); }
  .bar, .layers { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .layers { overflow-x: auto; scrollbar-width: none; }
  .layers button { flex: none; flex-direction: column; align-items: flex-start; gap: 0; }
  .layers button small { font-size: 12px; color: var(--ga-ink-2); }
  .layers button.off { opacity: 0.55; }
  .none, .hint { font-size: 12px; color: var(--ga-ink-2); }
  .who { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ga-ink-1); padding: 0 6px; }
  .who i { width: 8px; height: 8px; border-radius: 50%; background: #46d18a; box-shadow: 0 0 6px rgba(70, 209, 138, 0.8); }
  .size { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ga-ink-2); }
  .size input { width: 140px; height: 44px; accent-color: var(--ga-coral-400, #ff7759); }
  .area { position: relative; flex: 1; min-height: 0; border-radius: 12px; background: #050504; touch-action: none; overflow: hidden; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .picture { position: absolute; object-fit: fill; pointer-events: none; user-select: none; }
  .over .frame { fill: none; }
  .over .other { fill: none; stroke: rgba(200, 220, 255, 0.85); }
  .over .sel { fill: rgba(255, 119, 89, 0.06); }
  .over .grid, .over .other, .over .sel { filter: drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9)); }
  .frame { fill: #000; stroke: rgba(245, 236, 222, 0.18); stroke-width: 1; }
  .other { fill: rgba(120, 150, 200, 0.08); stroke: rgba(160, 190, 240, 0.45); stroke-width: 1.5; }
  .sel { fill: rgba(255, 119, 89, 0.1); stroke: var(--ga-coral-400, #ff7759); stroke-width: 2; }
  .grid { fill: none; stroke: rgba(255, 119, 89, 0.5); stroke-width: 1; }
  .pt { fill: #16140f; stroke: var(--ga-coral-400, #ff7759); stroke-width: 2; }
  .ring { fill: rgba(255, 119, 89, 0.06); stroke: rgba(255, 193, 175, 0.8); stroke-width: 1.5; stroke-dasharray: 5 4; }
  .ask { position: absolute; left: 50%; top: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: 12px; background: rgba(22, 20, 15, 0.95); border: 1px solid var(--ga-line-3); }
  .ask p { margin: 0; font-size: 13px; }
  .ask button { min-height: 44px; padding: 0 14px; }
  .hint { position: absolute; left: 0; right: 0; top: 16px; text-align: center; margin: 0; }
</style>
