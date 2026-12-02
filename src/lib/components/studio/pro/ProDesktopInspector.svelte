<script lang="ts">
  /**
   * The right panel while the iPad edits the desktop's mapping: the picked desktop layer. Its shape
   * (corners or a mesh, the mesh's size, curved edges), the picked point in the desktop's own pixels
   * with a nudge pad, how it shows (on, opacity) and its mask. Every change reaches the desktop at once
   * and is one step of the editor's Undo.
   */
  import '../mapping/mappingPanel.css';
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import NudgePad from '../mapping/NudgePad.svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';
  import { cornersOfMesh, handles, meshFromCorners, pointOf, resampleMesh, setBezier, withPoint, type Handle } from '../../../mobile/studio/pro/desktopWarp';
  import { emptyMask } from '../../../mobile/studio/pro/desktopMask';

  /** Portrait: two columns side by side, each scrolling on its own (as the surface inspector). */
  let { portrait = false }: { portrait?: boolean } = $props();
  const layer = $derived(link.warp.find((l) => l.id === link.selected) ?? null);
  const list = $derived(layer ? handles(layer) : []);
  const same = (a: Handle, b: Handle) => (a.kind === 'corner' ? b.kind === 'corner' && a.corner === b.corner : b.kind === 'mesh' && a.row === b.row && a.col === b.col);
  /** The picked point, or the layer's first when none (or a stale one) is picked. */
  const index = $derived(link.point ? Math.max(0, list.findIndex((x) => same(x.h, link.point!))) : 0);
  const handle = $derived(list[index]?.h ?? null);
  const at = $derived(layer && handle ? pointOf(layer, handle) : null);
  const px = $derived(at ? { x: Math.round(at.x * link.size.width * 10) / 10, y: Math.round(at.y * link.size.height * 10) / 10 } : null);
  const cornerNames: Record<string, string> = { topLeft: 'Top left', topRight: 'Top right', bottomRight: 'Bottom right', bottomLeft: 'Bottom left' };
  const pointName = $derived(!handle ? '' : handle.kind === 'corner' ? cornerNames[handle.corner] : `Row ${handle.row + 1}, column ${handle.col + 1}`);

  function place(axis: 'x' | 'y', value: number) {
    if (!layer || !handle || !at || !Number.isFinite(value)) return;
    const v = axis === 'x' ? value / link.size.width : value / link.size.height;
    link.commit(withPoint(layer, handle, { ...at, [axis]: Math.min(3, Math.max(-2, v)) }));
  }
  function step(d: -1 | 1) { if (list.length) link.point = list[(index + d + list.length) % list.length].h; }

  function toMesh() { if (layer && layer.mode !== 'mesh') { link.pushUndo(layer); link.meshLayer(meshFromCorners(layer, 5, 5)); } }
  function toCorners() { if (layer && layer.mode === 'mesh') { link.pushUndo(layer); link.cornersLayer(cornersOfMesh(layer)); link.point = null; } }
  function resize(rows: number, cols: number) {
    if (!layer?.mesh) return;
    rows = Math.min(16, Math.max(2, rows)); cols = Math.min(16, Math.max(2, cols));
    if (rows === layer.mesh.rows && cols === layer.mesh.cols) return;
    link.pushUndo(layer);
    link.point = null;
    link.meshLayer(resampleMesh(layer, rows, cols));
  }

  let opacityBefore = false;
  function opacity(v: number) {
    if (!layer) return;
    if (!opacityBefore) { link.pushUndo(layer); opacityBefore = true; }
    link.setParam(layer.id, 'opacity', v);
  }
  const mask = $derived(layer?.mask ?? null);
  const maskSummary = $derived(!mask || !mask.shapes.length ? 'None' : `${mask.shapes.length} ${mask.shapes.length === 1 ? 'shape' : 'shapes'}${mask.inverted ? ', inverted' : ''}${mask.feather > 0 ? `, soft ${Math.round(mask.feather * 100)}%` : ''}${mask.enabled ? '' : ', off'}`);
</script>

<Section title={layer?.name ?? 'Desktop'} icon="link" tone="map" class="pro-box pro-inspector-box" subtitle={`on ${link.host}`}
  info="The desktop layer you picked. Changes here and on the picture reach the desktop at once; Undo (above the picture) puts them back there too.">
  {#if !layer}
    <p class="ga-note">Pick a desktop layer on the left, or tap it on the picture.</p>
  {:else}
    <div class="insp-body" class:cols={portrait}>
      <div class="insp-col">
      <section class="mp" aria-label="Shape">
        <div class="mp-head"><strong><Icon name="surface" size={16} />Shape</strong><span class="mp-label">{layer.mode === 'mesh' && layer.mesh ? `Mesh ${layer.mesh.cols} × ${layer.mesh.rows}` : 'Four corners'}</span></div>
        <div class="mp-seg" role="group" aria-label="Warp">
          <button class:active={layer.mode !== 'mesh'} aria-pressed={layer.mode !== 'mesh'} onclick={toCorners}>Corners</button>
          <button class:active={layer.mode === 'mesh'} aria-pressed={layer.mode === 'mesh'} onclick={toMesh}>Mesh</button>
        </div>
        {#if layer.mode === 'mesh' && layer.mesh}
          {@const m = layer.mesh}
          <div class="mp-row grid-size">
            <span class="mp-label grow">Columns</span>
            <span class="mp-step"><button aria-label="Fewer columns" disabled={m.cols <= 2} onclick={() => resize(m.rows, m.cols - 1)}>−</button><output>{m.cols}</output><button aria-label="More columns" disabled={m.cols >= 16} onclick={() => resize(m.rows, m.cols + 1)}>+</button></span>
          </div>
          <div class="mp-row grid-size">
            <span class="mp-label grow">Rows</span>
            <span class="mp-step"><button aria-label="Fewer rows" disabled={m.rows <= 2} onclick={() => resize(m.rows - 1, m.cols)}>−</button><output>{m.rows}</output><button aria-label="More rows" disabled={m.rows >= 16} onclick={() => resize(m.rows + 1, m.cols)}>+</button></span>
          </div>
          <div class="mp-row">
            <span class="mp-label grow">Curved edges</span>
            <button class:active={m.bezier} aria-pressed={m.bezier} onclick={() => link.commit(setBezier(layer, !m.bezier))}>{m.bezier ? 'On' : 'Off'}</button>
            <button onclick={() => (link.tool = 'curves')}>Bend…</button>
          </div>
        {/if}
      </section>

      <section class="mp" aria-label="Point">
        <div class="mp-head"><strong><Icon name="point" size={16} />Point</strong><span class="mp-label">{pointName}</span></div>
        {#if px}
          <div class="xy">
            <label><span>X</span><input type="number" inputmode="decimal" step="0.1" value={px.x} onchange={(e) => place('x', Number(e.currentTarget.value))} /><small>px</small></label>
            <label><span>Y</span><input type="number" inputmode="decimal" step="0.1" value={px.y} onchange={(e) => place('y', Number(e.currentTarget.value))} /><small>px</small></label>
          </div>
        {/if}
      </section>
      <NudgePad {at} label="Point" points={list.length} {index} basis={link.size}
        onstart={() => { if (layer) link.pushUndo(layer); }}
        onnudge={(dx, dy) => { const l = link.warp.find((x) => x.id === link.selected); if (l && handle) { const p = pointOf(l, handle); link.editLayer(withPoint(l, handle, { x: p.x + dx, y: p.y + dy })); } }}
        onpoint={step} />
      </div>
      <div class="insp-col">

      <section class="mp" aria-label="Mix">
        <div class="mp-head"><strong><Icon name="mixer" size={16} />Mix</strong><span class="mp-label">{Math.round(layer.opacity * 100)}%</span></div>
        <div class="mp-row">
          <span class="mp-label grow">On the output</span>
          <button class:active={layer.visible} aria-pressed={layer.visible} onclick={() => { link.pushUndo(layer); link.setParam(layer.id, 'visible', !layer.visible); }}><Icon name="eye" size={16} />{layer.visible ? 'Shown' : 'Hidden'}</button>
        </div>
        <label class="mp-row"><span class="mp-label">Opacity</span><input class="grow" type="range" min="0" max="1" step="0.01" value={layer.opacity} oninput={(e) => opacity(+e.currentTarget.value)} onchange={() => (opacityBefore = false)} aria-label="Opacity on the desktop" /></label>
      </section>

      <section class="mp" aria-label="Mask">
        <div class="mp-head"><strong><Icon name="crop" size={16} />Mask</strong><span class="mp-label">{maskSummary}</span></div>
        <div class="mp-row">
          {#if mask && mask.shapes.length}
            <button class:active={mask.enabled} aria-pressed={mask.enabled} onclick={() => link.commit({ ...layer, mask: { ...mask, enabled: !mask.enabled } })}>Mask on</button>
            <button class:active={mask.inverted} aria-pressed={mask.inverted} onclick={() => link.commit({ ...layer, mask: { ...mask, inverted: !mask.inverted } })}>Invert</button>
            <button aria-label="Remove the mask" onclick={() => link.commit({ ...layer, mask: { ...emptyMask(), enabled: false } })}><Icon name="trash" size={16} /></button>
          {/if}
          <span class="grow"></span>
          <button class:active={link.tool === 'mask'} onclick={() => (link.tool = 'mask')}>{mask && mask.shapes.length ? 'Edit…' : 'Draw a mask…'}</button>
        </div>
      </section>
      </div>
    </div>
  {/if}
</Section>

<style>
  .grow { flex: 1; min-width: 0; }
  .grid-size { min-height: 48px; }
</style>
