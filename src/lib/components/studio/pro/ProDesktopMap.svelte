<script lang="ts">
  /**
   * Editing the desktop's mapping from the iPad (Desktop Link): its layers drawn in its output frame.
   * Points: the Pencil (or a finger) drags a corner pin or mesh point, moving with the Pencil from
   * where it was (no jump). Warp: push the mesh like clay (Push), even out dents and kinks (Smooth),
   * or tap points to Pin them so neither brush moves them; pressure is strength, the slider its size.
   * Curves: tap a mesh point and pull its handles to bend the edges through it (a Bezier mesh).
   * Mask: draw a loop round an area and it becomes a smooth mask shape, or tap point by point (drag
   * as you tap to curve); drag anchors and handles to refine it.
   * Every change reaches the desktop as it happens; Undo puts the layer back there too. The hovering
   * Pencil shows a crosshair on the desktop's projection. Behind the outlines, the desktop's own
   * output picture (a few frames a second, sent only while this is open and Picture is on).
   */
  import { onDestroy, untrack } from 'svelte';
  import Icon from '../StudioIcon.svelte';
  import ProTouchStage from './ProTouchStage.svelte';
  import { desktopLink as link, type DeskTool } from '../../../mobile/studio/pro/desktopLink.svelte';
  import {
    breakTangents, handles, hitHandle, pinKey, smoothBrush, inside, meshFromCorners, meshLines, outline, pointOf, setBezier, setTangent, straighten,
    tangentHandles, tangentsBroken, warpBrush, withPoint, type DesktopWarpLayer, type Handle, type P, type TanSide,
  } from '../../../mobile/studio/pro/desktopWarp';
  import {
    addPenPoint, addShape, closeOpenShape, deletePoint, deleteShape, emptyMask, fitFreehand, hitMask, moveAnchor, moveHandle, openShape, shapePath,
    toggleSmooth, type DesktopMask,
  } from '../../../mobile/studio/pro/desktopMask';
  /** `chips`: the layer buttons above the picture (off where the side panel lists the layers). */
  let { onclose, chips = true }: { onclose: () => void; chips?: boolean } = $props();

  const TOOLS: { id: DeskTool; label: string }[] = [{ id: 'points', label: 'Points' }, { id: 'warp', label: 'Warp' }, { id: 'curves', label: 'Curves' }, { id: 'mask', label: 'Mask' }];
  const tool = $derived(link.tool);
  let brush = $state(0.12); // warp radius, 0..1 of the output's width
  type WarpMode = 'push' | 'smooth' | 'pin';
  const WARP_MODES: { id: WarpMode; label: string }[] = [{ id: 'push', label: 'Push' }, { id: 'smooth', label: 'Smooth' }, { id: 'pin', label: 'Pin' }];
  let warpMode = $state<WarpMode>('push');
  let box = $state({ x: 0, y: 0, w: 1, h: 1 });
  let area = $state<HTMLDivElement>();
  let ring = $state<P | null>(null);
  /** Curves: the mesh point whose handles show. Mask: the anchor whose handles show. */
  let selPt = $state<{ row: number; col: number } | null>(null);
  let selAnchor = $state<{ shape: number; point: number } | null>(null);
  let lasso = $state<P[] | null>(null);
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

  const aspect = $derived(link.size.width / Math.max(1, link.size.height));
  const layer = $derived(link.warp.find((l) => l.id === link.selected) ?? null);
  const mesh = $derived(layer?.mode === 'mesh' ? layer.mesh : null);
  const mask = $derived(layer?.mask ?? null);
  const open = $derived(openShape(mask));
  const pins = $derived(layer?.mesh ? link.pinsFor(layer) : new Set<string>());
  const sx = (p: P) => box.x + p.x * box.w, sy = (p: P) => box.y + p.y * box.h;
  const scr = (p: P): P => ({ x: sx(p), y: sy(p) });
  const pts = (ps: P[]) => ps.map((p) => `${sx(p)},${sy(p)}`).join(' ');
  // A new layer or tool starts with nothing picked.
  $effect(() => { void link.selected; void tool; selPt = null; selAnchor = null; lasso = null; });
  // Picks that no longer exist (the desktop changed the layer) are dropped.
  $effect(() => {
    if (selPt && (!mesh || selPt.row >= mesh.rows || selPt.col >= mesh.cols)) selPt = null;
    if (selAnchor && !mask?.shapes[selAnchor.shape]?.points[selAnchor.point]) selAnchor = null;
  });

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
  type Drag = { id: number; before: DesktopWarpLayer; start: P; last: P } & (
    | { kind: 'point'; handle: Handle; from: P }
    | { kind: 'warp' }
    | { kind: 'tangent'; row: number; col: number; side: TanSide }
    | { kind: 'anchor'; shape: number; point: number; from: P }
    | { kind: 'handle'; shape: number; point: number; which: 'cpIn' | 'cpOut' }
    | { kind: 'pull'; shape: number; point: number }
    | { kind: 'lasso'; deselect: boolean }
  );
  let drag: Drag | null = null;
  let penDown = false;
  const px = (n: number) => n / box.w; // screen px to 0..1 of the output's width

  /** A tap that hits no handle: inside another layer picks it (topmost first). */
  function pickLayerAt(p: P) {
    const hit = [...link.warp].reverse().find((x) => x.visible && inside(outline(x), p));
    if (hit && hit.id !== link.selected) link.selectLayer(hit.id);
  }
  const current = () => (drag ? link.warp.find((x) => x.id === drag!.before.id) : undefined);
  /** One undo step for an edit made by a button. */
  const commit = (next: DesktopWarpLayer) => link.commit(next);
  const samePoint = (a: Handle | null, b: Handle) => !!a && (a.kind === 'corner' ? b.kind === 'corner' && a.corner === b.corner : b.kind === 'mesh' && a.row === b.row && a.col === b.col);
  const withMask = (l: DesktopWarpLayer, m: DesktopMask): DesktopWarpLayer => ({ ...l, mask: m });

  function down(e: PointerEvent) {
    if (!area || (penDown && e.pointerType !== 'pen')) return; // the resting hand
    if ((e.target as Element | null)?.closest?.('button, input, label, .tray, .ask')) return; // its own controls take their taps
    if (e.pointerType === 'pen') penDown = true;
    try { area.setPointerCapture(e.pointerId); } catch { /* */ }
    const p = norm(e);
    const l = layer;
    const base = { id: e.pointerId, start: p, last: p };
    drag = null;
    if (!l) { pickLayerAt(p); return; }
    if (tool === 'points') {
      const h = hitHandle(l, p, px(26), aspect);
      if (!h) { pickLayerAt(p); return; }
      link.point = h;
      drag = { ...base, before: l, kind: 'point', handle: h, from: pointOf(l, h) };
    } else if (tool === 'warp') {
      if (l.mode !== 'mesh') return;
      if (warpMode === 'pin') {
        const h = hitHandle(l, p, px(26), aspect);
        if (h?.kind === 'mesh') link.togglePin(l, pinKey(h.row, h.col)); else pickLayerAt(p);
        return;
      }
      drag = { ...base, before: l, kind: 'warp' };
      ring = p;
    } else if (tool === 'curves') {
      if (!l.mesh || l.mode !== 'mesh') return;
      if (selPt) {
        const th = tangentHandles(l.mesh, selPt.row, selPt.col).find((t) => Math.hypot(t.p.x - p.x, (t.p.y - p.y) / aspect) <= px(22));
        if (th) { drag = { ...base, before: l, kind: 'tangent', row: selPt.row, col: selPt.col, side: th.side }; return; }
      }
      const h = hitHandle(l, p, px(26), aspect);
      if (h?.kind === 'mesh') {
        selPt = { row: h.row, col: h.col };
        link.point = h;
        drag = { ...base, before: l, kind: 'point', handle: h, from: pointOf(l, h) };
        return;
      }
      selPt = null;
      pickLayerAt(p);
    } else {
      const m = l.mask;
      const hit = m ? hitMask(m, p, px(22), aspect, selAnchor) : null;
      if (hit && hit.part === 'anchor') {
        // Tapping the first point of the shape being drawn closes it.
        if (hit.shape === open && hit.point === 0 && m!.shapes[open].points.length >= 3) { commit(withMask(l, closeOpenShape(m!))); selAnchor = null; return; }
        selAnchor = { shape: hit.shape, point: hit.point };
        const a = m!.shapes[hit.shape].points[hit.point];
        drag = { ...base, before: l, kind: 'anchor', shape: hit.shape, point: hit.point, from: { x: a.x, y: a.y } };
      } else if (hit) {
        drag = { ...base, before: l, kind: 'handle', shape: hit.shape, point: hit.point, which: hit.part as 'cpIn' | 'cpOut' };
      } else if (open >= 0) {
        // The pen: a new point on the shape being drawn; dragging pulls its curve out.
        const r = addPenPoint(m, p);
        if (r.shape < 0) return;
        link.editLayer(withMask(l, r.mask));
        selAnchor = { shape: r.shape, point: r.point };
        drag = { ...base, before: l, kind: 'pull', shape: r.shape, point: r.point };
      } else {
        drag = { ...base, before: l, kind: 'lasso', deselect: !!selAnchor };
        selAnchor = null;
        lasso = [p];
      }
    }
  }
  function move(e: PointerEvent) {
    const p = norm(e);
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      if (tool === 'warp' && warpMode !== 'pin') ring = p;
      if (!drag) link.send({ type: 'lightpainting_hover', x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) });
    }
    if (!drag || e.pointerId !== drag.id) return;
    const l = current();
    if (!l) return;
    const d = drag;
    if (d.kind === 'point') link.editLayer(withPoint(l, d.handle, { x: d.from.x + p.x - d.start.x, y: d.from.y + p.y - d.start.y }));
    else if (d.kind === 'warp') {
      const strength = e.pointerType === 'pen' ? Math.max(0.15, e.pressure || 0.5) : 0.6;
      const { layer: next, moved } = warpMode === 'smooth'
        ? smoothBrush(l, p, brush, strength * 0.35, aspect, pins)
        : warpBrush(l, d.last, { x: p.x - d.last.x, y: p.y - d.last.y }, brush, strength, aspect, pins);
      if (moved.length) link.editLayer(next);
    } else if (d.kind === 'tangent') link.editLayer(setTangent(l, d.row, d.col, d.side, p));
    else if (l.mask && d.kind === 'anchor') link.editLayer(withMask(l, moveAnchor(l.mask, d.shape, d.point, { x: d.from.x + p.x - d.start.x, y: d.from.y + p.y - d.start.y })));
    else if (l.mask && d.kind === 'handle') link.editLayer(withMask(l, moveHandle(l.mask, d.shape, d.point, d.which, p)));
    else if (l.mask && d.kind === 'pull') {
      if (Math.hypot(p.x - d.start.x, (p.y - d.start.y) / aspect) > px(8)) link.editLayer(withMask(l, moveHandle(l.mask, d.shape, d.point, 'cpOut', p, true)));
    } else if (d.kind === 'lasso' && lasso) {
      const q = lasso[lasso.length - 1];
      if (Math.hypot(p.x - q.x, (p.y - q.y) / aspect) > px(3)) lasso = [...lasso, p];
    }
    d.last = p;
  }
  function up(e: PointerEvent) {
    if (e.pointerType === 'pen') penDown = false;
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (d.kind === 'lasso') {
      const path = lasso ?? [];
      lasso = null;
      const shape = fitFreehand(path, aspect);
      if (shape) {
        link.editLayer(withMask(d.before, addShape(d.before.mask, shape)));
        selAnchor = null;
      } else if (path.length < 6 && !d.deselect) {
        // A tap: the first point of a new shape, drawn point by point.
        const r = addPenPoint(d.before.mask, d.start);
        if (r.shape >= 0) { link.editLayer(withMask(d.before, r.mask)); selAnchor = { shape: r.shape, point: r.point }; }
      }
    }
    const now = link.warp.find((x) => x.id === d.before.id);
    if (now && now !== d.before) link.pushUndo(d.before);
  }
  function leave(e: PointerEvent) { if (e.pointerType === 'pen' && !drag) ring = null; }
  function makeMesh() { if (layer) { link.pushUndo(layer); link.meshLayer(meshFromCorners(layer, 5, 5)); } }

  // Curves and Mask buttons.
  const broken = $derived(!!(mesh && selPt && tangentsBroken(mesh, selPt.row, selPt.col)));
  const anchor = $derived(selAnchor && mask ? mask.shapes[selAnchor.shape]?.points[selAnchor.point] ?? null : null);
  const editMask = (f: (m: DesktopMask) => DesktopMask) => { if (layer) commit(withMask(layer, f(layer.mask ?? emptyMask()))); };
  function deleteAnchor() { if (selAnchor) { const a = selAnchor; selAnchor = null; editMask((m) => deletePoint(m, a.shape, a.point)); } }
  /** Delete on a keyboard: the picked mask point. */
  export function deleteSelected() { deleteAnchor(); }
  function deleteSelShape() { if (selAnchor) { const a = selAnchor; selAnchor = null; editMask((m) => deleteShape(m, a.shape)); } }
  let featherBefore: DesktopWarpLayer | null = null;
  function feather(v: number) {
    if (!layer) return;
    featherBefore ??= layer;
    link.editLayer(withMask(layer, { ...(layer.mask ?? emptyMask()), feather: v }));
  }
  function featherDone() { if (featherBefore) { link.pushUndo(featherBefore); featherBefore = null; } }
  onDestroy(() => link.send({ type: 'lightpainting_hover', x: -1, y: -1 }));
</script>

<div class="pro-desk" role="application" aria-label="The desktop's mapping">
  <div class="bar" role="toolbar" aria-label="Desktop mapping tools">
    <span class="who"><i aria-hidden="true"></i>{link.host}</span>
    <div class="seg" role="group" aria-label="Map or play the desktop">
      <button class:active={!link.stage} aria-pressed={!link.stage} onclick={() => (link.stage = false)}>Map</button>
      <button class:active={link.stage} aria-pressed={link.stage} onclick={() => (link.stage = true)}>Touch Stage</button>
    </div>
    {#if !link.stage}<div class="seg" role="group" aria-label="Desktop tool">
      {#each TOOLS as t (t.id)}<button class:active={tool === t.id} aria-pressed={tool === t.id} onclick={() => (link.tool = t.id)}>{t.label}</button>{/each}
    </div>{/if}
    <span class="grow"></span>
    <button class:active={picture} aria-pressed={picture} aria-label="Show the desktop's picture behind the outlines" onclick={togglePicture}><Icon name="output" size={17} /><span class="lbl">Picture</span></button>
    {#if !link.stage}<button aria-label="Undo on the desktop" disabled={!link.undoCount} onclick={() => link.undo()}><Icon name="undo" size={17} /></button>{/if}
    <button aria-label="Back to this iPad's map" onclick={onclose}><Icon name="close" size={17} /></button>
  </div>
  {#if chips}<div class="layers" role="group" aria-label="Desktop layers">
    {#each link.warp as l (l.id)}<button class:active={l.id === link.selected} aria-pressed={l.id === link.selected} class:off={!l.visible} onclick={() => link.selectLayer(l.id)}>{l.name}<small>{l.mode === 'mesh' && l.mesh ? `Mesh ${l.mesh.cols} × ${l.mesh.rows}${l.mesh.bezier ? ' · curved' : ''}` : 'Corners'}{l.mask?.enabled && l.mask.shapes.length ? ' · mask' : ''}</small></button>
    {:else}<span class="none">Waiting for the desktop's layers…</span>{/each}
  </div>{/if}
  <div class="area" bind:this={area} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave} role="presentation">
    {#if picture && link.preview}<img class="picture" src={link.preview} alt="" style:left="{box.x}px" style:top="{box.y}px" style:width="{box.w}px" style:height="{box.h}px" />{/if}
    {#if link.stage}<ProTouchStage {box} />{:else}
    <svg aria-hidden="true" class:over={picture && !!link.preview}>
      <rect class="frame" x={box.x} y={box.y} width={box.w} height={box.h} />
      {#each link.warp as l (l.id)}
        {#if l.visible && l.id !== link.selected}<polygon class="other" points={pts(outline(l))} />{/if}
      {/each}
      {#if layer}
        {#if mesh}{#each meshLines(mesh) as line, i (i)}<polyline class="grid" points={pts(line)} />{/each}{/if}
        <polygon class="sel" points={pts(outline(layer))} />
        {#if mask}
          {#each mask.shapes as s, i (i)}<path class="mask" class:live={tool === 'mask'} class:inv={mask.inverted} class:openshape={!s.closed} class:off={!mask.enabled} d={shapePath(s, scr)} />{/each}
        {/if}
        {#if tool === 'mask' && mask}
          {#each mask.shapes as s, si (si)}
            {#each s.points as q, qi (qi)}<rect class="anchor" class:on={selAnchor?.shape === si && selAnchor?.point === qi} class:first={si === open && qi === 0} x={sx(q) - 6} y={sy(q) - 6} width="12" height="12" />{/each}
          {/each}
          {#if anchor}
            {#each [anchor.cpIn, anchor.cpOut] as h, hi (hi)}{#if h}<line class="arm" x1={sx(anchor)} y1={sy(anchor)} x2={sx(h)} y2={sy(h)} /><circle class="knob" cx={sx(h)} cy={sy(h)} r="7" />{/if}{/each}
          {/if}
        {:else if tool === 'curves' && mesh}
          {#each handles(layer) as { p }, i (i)}<circle class="pt" cx={sx(p)} cy={sy(p)} r="6" />{/each}
          {#if selPt}
            {@const at = mesh.points[selPt.row][selPt.col]}
            {#each tangentHandles(mesh, selPt.row, selPt.col) as t (t.side)}<line class="arm" x1={sx(at)} y1={sy(at)} x2={sx(t.p)} y2={sy(t.p)} /><circle class="knob" cx={sx(t.p)} cy={sy(t.p)} r="7" />{/each}
            <circle class="pt on" cx={sx(at)} cy={sy(at)} r="8" />
          {/if}
        {:else if tool !== 'mask'}
          {#each handles(layer) as { h, p }, i (i)}<circle class="pt" class:on={tool === 'points' && samePoint(link.point, h)} class:pinned={h.kind === 'mesh' && pins.has(pinKey(h.row, h.col))} cx={sx(p)} cy={sy(p)} r={layer.mode === 'mesh' ? 6 : 9} />{/each}
        {/if}
      {/if}
      {#if lasso}<polyline class="lasso" points={pts(lasso)} />{/if}
      {#if ring && tool === 'warp' && warpMode !== 'pin'}<circle class="ring" cx={sx(ring)} cy={sy(ring)} r={brush * box.w} />{/if}
    </svg>
    {/if}
    {#if link.stage}<!-- the Touch Stage draws its own hints and strip -->
    {:else if (tool === 'warp' || tool === 'curves') && layer && layer.mode !== 'mesh'}
      <div class="ask"><p>{tool === 'warp' ? 'Warp pushes' : 'Curves bend'} a mesh. {layer.name} is pinned by its corners.</p><button class="primary" onclick={makeMesh}>Make it a 5 × 5 mesh</button></div>
    {:else if !layer && link.warp.length}
      <p class="hint">Tap a layer to edit it.</p>
    {:else if layer && tool === 'curves' && !selPt}
      <p class="hint">Tap a mesh point, then pull its handles to bend the edges through it.</p>
    {:else if layer && tool === 'mask' && !mask?.shapes.length}
      <p class="hint">Draw round an area to mask it, or tap point by point (drag as you tap to curve).</p>
    {:else if layer && tool === 'mask' && open >= 0}
      <p class="hint">Tap to add points. Tap the first point, or Close, to finish the shape.</p>
    {/if}
    {#if link.stage}<!-- -->
    {:else if layer && tool === 'warp' && mesh}
      <div class="tray" role="toolbar" aria-label="Warp">
        <div class="seg" role="group" aria-label="Warp brush">
          {#each WARP_MODES as m (m.id)}<button class:active={warpMode === m.id} aria-pressed={warpMode === m.id} onclick={() => { warpMode = m.id; ring = null; }}>{m.label}</button>{/each}
        </div>
        {#if warpMode === 'pin'}
          <span class="note">{pins.size ? `${pins.size} pinned` : 'Tap points to pin them'}</span>
        {:else}
          <label class="size"><span>Size</span><input type="range" min="0.03" max="0.4" step="0.005" bind:value={brush} aria-label="Warp brush size" /></label>
        {/if}
        {#if pins.size}<button onclick={() => link.clearPins(layer)}>Clear pins</button>{/if}
      </div>
    {:else if layer && tool === 'curves' && mesh}
      <div class="tray" role="toolbar" aria-label="Curves">
        <button class:active={mesh.bezier} aria-pressed={mesh.bezier} onclick={() => commit(setBezier(layer, !mesh.bezier))}>Curved edges</button>
        {#if selPt}
          <button class:active={broken} aria-pressed={broken} onclick={() => commit(breakTangents(layer, selPt!.row, selPt!.col, !broken))}>Free handles</button>
          <button onclick={() => commit(straighten(layer, selPt!.row, selPt!.col))}>Straighten</button>
        {/if}
      </div>
    {:else if layer && tool === 'mask' && (mask || open >= 0)}
      <div class="tray" role="toolbar" aria-label="Mask">
        {#if mask}
          <button class:active={mask.enabled} aria-pressed={mask.enabled} onclick={() => editMask((m) => ({ ...m, enabled: !m.enabled }))}>Mask on</button>
          <button class:active={mask.inverted} aria-pressed={mask.inverted} onclick={() => editMask((m) => ({ ...m, inverted: !m.inverted }))}>Invert</button>
          <label class="size"><span>Soft</span><input type="range" min="0" max="1" step="0.01" value={mask.feather} oninput={(e) => feather(+e.currentTarget.value)} onchange={featherDone} aria-label="Mask edge softness" /></label>
        {/if}
        {#if open >= 0}<button class="primary" onclick={() => editMask(closeOpenShape)}>Close</button>{/if}
        {#if anchor && selAnchor}
          <button onclick={() => { const a = selAnchor!; editMask((m) => toggleSmooth(m, a.shape, a.point)); }}>{anchor.cpIn || anchor.cpOut ? 'Corner' : 'Curve'}</button>
          <button aria-label="Delete this point" onclick={deleteAnchor}>Delete point</button>
          <button aria-label="Delete this shape" onclick={deleteSelShape}><Icon name="trash" size={16} /></button>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .pro-desk button { min-height: 44px; min-width: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-raise, #26221c); color: var(--ga-ink-0, #f2ede4); font: inherit; font-size: 13px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  .pro-desk button:disabled { opacity: 0.4; }
  .pro-desk button.active, .pro-desk button.primary { border-color: var(--ga-coral-400, #ff7759); color: #ffc1af; background: #3a1912; }
  .pro-desk .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 12px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-slot, #060504); }
  .pro-desk .seg button { border-color: transparent; background: none; min-width: 60px; padding: 0 10px; }
  .pro-desk .seg button.active { border-color: var(--ga-coral-400, #ff7759); background: #3a1912; }
  .pro-desk { position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; gap: 6px; padding: var(--pro-gap, 8px); background: var(--ga-bg, #0d0c0a); }
  .bar, .layers { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .grow { flex: 1; }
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
  .over .grid, .over .other, .over .sel, .over .mask { filter: drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9)); }
  .frame { fill: #000; stroke: rgba(245, 236, 222, 0.18); stroke-width: 1; }
  .other { fill: rgba(120, 150, 200, 0.08); stroke: rgba(160, 190, 240, 0.45); stroke-width: 1.5; }
  .sel { fill: rgba(255, 119, 89, 0.1); stroke: var(--ga-coral-400, #ff7759); stroke-width: 2; }
  .grid { fill: none; stroke: rgba(255, 119, 89, 0.5); stroke-width: 1; }
  .pt { fill: #16140f; stroke: var(--ga-coral-400, #ff7759); stroke-width: 2; }
  .pt.on { fill: var(--ga-coral-400, #ff7759); }
  .pt.pinned { fill: #f2ede4; stroke: #16140f; stroke-width: 2.5; r: 7px; }
  .note { font-size: 12px; color: var(--ga-ink-1, #d8d0c4); padding: 0 6px; }
  .mask { fill: none; stroke: rgba(110, 225, 210, 0.55); stroke-width: 1.5; stroke-dasharray: 6 5; }
  .mask.live { fill: rgba(110, 225, 210, 0.14); stroke: #6ee1d2; stroke-dasharray: none; stroke-width: 2; }
  .mask.live.inv { fill: none; stroke-dasharray: 10 4; }
  .mask.openshape { fill: none; }
  .mask.off { opacity: 0.45; }
  .anchor { fill: #0d1714; stroke: #6ee1d2; stroke-width: 2; }
  .anchor.on { fill: #6ee1d2; }
  .anchor.first { stroke: #fff; }
  .arm { stroke: rgba(245, 236, 222, 0.7); stroke-width: 1.2; }
  .knob { fill: #f2ede4; stroke: #16140f; stroke-width: 1.5; }
  .lasso { fill: none; stroke: #6ee1d2; stroke-width: 2; stroke-dasharray: 4 4; }
  .ring { fill: rgba(255, 119, 89, 0.06); stroke: rgba(255, 193, 175, 0.8); stroke-width: 1.5; stroke-dasharray: 5 4; }
  .ask { position: absolute; left: 0; right: 0; top: 16px; margin: 0 auto; width: fit-content; max-width: calc(100% - 32px); display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: 12px; background: rgba(22, 20, 15, 0.95); border: 1px solid var(--ga-line-3); }
  .ask p { margin: 0; font-size: 13px; }
  .ask button { min-height: 44px; padding: 0 14px; }
  .hint { position: absolute; left: 0; right: 0; top: 12px; margin: 0 auto; width: fit-content; max-width: calc(100% - 32px); text-align: center; padding: 6px 12px; border-radius: 10px; background: rgba(13, 12, 10, 0.82); color: var(--ga-ink-1, #d8d0c4); pointer-events: none; }
  .tray { position: absolute; left: 0; right: 0; bottom: 12px; margin: 0 auto; width: fit-content; display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 14px; background: rgba(22, 20, 15, 0.95); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.2)); max-width: calc(100% - 24px); flex-wrap: wrap; justify-content: center; }
  .tray .size input { width: 110px; }
</style>
