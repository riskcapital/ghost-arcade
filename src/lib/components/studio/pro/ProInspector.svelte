<script lang="ts">
  /**
   * The right panel in Map: everything about the selected surface, in one box with tabs. The
   * 11-inch has Shape · Content · Mask · Look; the 13-inch puts Shape and Content together. Each
   * group is the 1.2 mapping panel the iPhone uses, so a change here is the same change there.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import SurfaceShapePanel from '../mapping/SurfaceShapePanel.svelte';
  import MaskPanel from '../mapping/MaskPanel.svelte';
  import NudgePad from '../mapping/NudgePad.svelte';
  import SurfaceActions from '../mapping/SurfaceActions.svelte';
  import SurfacePlacement from '../SurfacePlacement.svelte';
  import BlendPicker from '../BlendPicker.svelte';
  import LookControls from '../LookControls.svelte';
  import ProSurfaceThumb from './ProSurfaceThumb.svelte';
  import { copy, forgetSurfaceClip, type Surface } from '../../../mobile/studio/model';
  import { nudge, pointAt, selectablePoints } from '../../../mobile/studio/mapping/edit';
  import { inPixels } from '../../../mobile/studio/mapping/viewport';
  import { resetGeometry } from '../../../mobile/studio/mapping/surfaceKinds';
  import { withControl, sameSourceSurfaces, spanPlacements, sameOnSurfaces } from '../../../mobile/studio/placement';
  import { blendLabel } from '../../../mobile/studio/blendModes';
  import { placePoint, removeAt } from '../../../mobile/studio/pro/proSurfaces';
  import type { ProActions, ProState } from './proTypes';

  type Tab = 'shape' | 'content' | 'mask' | 'look';
  let {
    s,
    a,
    tabs = 'four',
    tab = $bindable<Tab>('shape'),
    onmenu,
    onlibrary,
    onfinishpolygon,
  }: { s: ProState; a: ProActions; tabs?: 'four' | 'three'; tab?: Tab; onmenu: (index: number, x: number, y: number) => void; onlibrary: () => void; onfinishpolygon: () => void } = $props();

  const index = $derived(s.selectedSurface);
  const surfaces = $derived(s.show.surfaces);
  const surface = $derived(surfaces[index] as Surface | undefined);
  const points = $derived(selectablePoints(surface));
  const at = $derived(pointAt(surface, s.selectedPoint));
  const px = $derived(at ? inPixels(at, s.mapBasis) : null);
  const clip = $derived(surface?.clipId ? s.show.clips.find((c) => c.id === surface!.clipId) : undefined);
  const capped = $derived(s.surfacePlan.capped.includes(index));
  const contentName = $derived(!surface ? '' : clip && !capped ? clip.name : surface.source === 'mix' ? 'Deck mix' : `Deck layer ${(s.show.dualDeck ? surface.source % 4 : surface.source) + 1}`);
  const TABS = $derived(
    tabs === 'three'
      ? [{ id: 'shape' as Tab, label: 'Shape and content', icon: 'surface' }, { id: 'mask' as Tab, label: 'Mask', icon: 'crop' }, { id: 'look' as Tab, label: 'Look', icon: 'look' }]
      : [{ id: 'shape' as Tab, label: 'Shape', icon: 'surface' }, { id: 'content' as Tab, label: 'Content', icon: 'play' }, { id: 'mask' as Tab, label: 'Mask', icon: 'crop' }, { id: 'look' as Tab, label: 'Look', icon: 'look' }],
  );
  $effect(() => {
    if (tabs === 'three' && tab === 'content') tab = 'shape';
  });
  const showShape = $derived(tab === 'shape');
  const showContent = $derived(tab === 'content' || (tabs === 'three' && tab === 'shape'));

  function patch(p: Partial<Surface>, undoable = true) {
    if (undoable) a.checkpoint();
    a.patchSurface(p);
  }
  function setSource(value: string) {
    if (!surface || value === 'clip') return;
    a.checkpoint();
    const source = value === 'mix' ? 'mix' : Number(value);
    const next = surfaces.map((x, i) => (i === index ? { ...forgetSurfaceClip([x], x.clipId ?? '')[0], source } : x));
    a.mapChange(next as Surface[]);
    a.persist();
  }
  function place(axis: 'x' | 'y', value: number) {
    if (!surface) return;
    const next = placePoint(surfaces, index, s.selectedPoint, { [axis]: value }, s.mapBasis);
    if (next !== surfaces) a.mapApply(next);
  }
  function remove() {
    if (!surface) return;
    const out = removeAt(surfaces, index);
    a.mapApply(out.surfaces, 0);
    a.selectSurface(out.index, 0, []);
  }
</script>

{#snippet headActions()}
  {#if surface}
    <button class="pro-icon" aria-label={surface.locked ? 'Unlock surface' : 'Lock surface'} aria-pressed={surface.locked} onclick={() => patch({ locked: !surface!.locked })}><Icon name={surface.locked ? 'lock' : 'unlock'} size={17} /></button>
    <button class="pro-icon" aria-label={`More for ${surface.name}`} onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onmenu(index, r.left, r.bottom + 4); }}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg></button>
  {/if}
{/snippet}

{#if surface}
  <Section title={surface.name} subtitle={`${index + 1} of ${surfaces.length} · ${contentName}`} icon="surface" tone="map" class="pro-box pro-inspector-box" actions={headActions}>
    <div class="insp-tabs" class:three={tabs === 'three'} role="tablist" aria-label="Surface settings">
      {#each TABS as t (t.id)}<button role="tab" aria-selected={tab === t.id} class:active={tab === t.id} onclick={() => (tab = t.id)}><Icon name={t.icon} size={15} />{t.label}</button>{/each}
    </div>
    <div class="insp-body" role="tabpanel">
      {#if showShape}
        <SurfaceShapePanel {surfaces} {index} point={s.selectedPoint} onapply={a.mapApply} onnotice={a.flash} />
        <section class="mp" aria-label="Point">
          <div class="mp-head"><strong><MapIcon name="point" size={16} />Point</strong><span class="mp-label">{points.length ? `${Math.max(0, points.indexOf(s.selectedPoint)) + 1} of ${points.length}` : ''}</span></div>
          {#if px}
            <div class="xy">
              <label><span>X</span><input type="number" inputmode="decimal" step="0.1" value={px.x} disabled={surface.locked} onchange={(e) => place('x', Number(e.currentTarget.value))} /><small>px</small></label>
              <label><span>Y</span><input type="number" inputmode="decimal" step="0.1" value={px.y} disabled={surface.locked} onchange={(e) => place('y', Number(e.currentTarget.value))} /><small>px</small></label>
            </div>
          {/if}
        </section>
        <NudgePad {at} label="Point" points={points.length} index={Math.max(0, points.indexOf(s.selectedPoint))} disabled={surface.locked} basis={s.mapBasis}
          onstart={a.mapBegin} onnudge={(dx, dy) => { a.mapChange(nudge(surfaces, index, s.selectedPoint, dx, dy, s.mapSelection)); a.persist(); }}
          onpoint={(step) => { const at = points.indexOf(s.selectedPoint); a.selectSurface(index, points[(Math.max(0, at) + step + points.length) % points.length] ?? 0, s.mapSelection); }} />
        <SurfaceActions {surfaces} {index} selection={s.mapSelection} multi={s.mapMulti} solo={s.mapSolo} pattern={s.mapPatterns[surface.id] ?? null}
          onapply={(next, select) => { a.mapApply(next); if (select) a.selectSurface(select.index, 0, select.selection); }}
          onmulti={a.setMulti} onsolo={a.setSolo} onpattern={(p) => a.setPattern(surface!.id, p)} onnotice={a.flash} />
      {/if}
      {#if showContent}
        <section class="mp" aria-label="Content">
          <div class="mp-head"><strong><Icon name="play" size={16} />Content</strong>{#if capped}<span class="mp-label warn">Over this iPad's limit</span>{/if}</div>
          <div class="content-now">
            <ProSurfaceThumb {surface} clips={s.show.clips} dualDeck={s.show.dualDeck} />
            <span><strong>{contentName}</strong><small>{clip ? (clip.kind === 'shader' ? 'Visual' : clip.kind === 'video' ? 'Video' : 'Photo') : 'Follows what plays in Play'}</small></span>
            <button onclick={onlibrary}>Change</button>
          </div>
          <label class="mp-field"><span>Shows</span>
            <select aria-label="What the surface shows" value={surface.clipId ? 'clip' : surface.source === 'mix' ? 'mix' : String(s.show.dualDeck ? surface.source % 4 : surface.source)} onchange={(e) => setSource(e.currentTarget.value)}>
              {#if surface.clipId}<option value="clip">Its own clip · {clip?.name ?? 'Clip'}</option>{/if}
              <option value="mix">Deck mix</option>
              {#each [0, 1, 2, 3] as i}<option value={String(i)}>Deck layer {i + 1}{s.show.dualDeck ? ' · follows A/B' : ''}</option>{/each}
            </select>
          </label>
          <div class="mp-seg" role="group" aria-label="Fit">
            {#each ['stretch', 'contain', 'fill'] as fit}<button class:active={surface.fit === fit} aria-pressed={surface.fit === fit} onclick={() => patch({ fit: fit as Surface['fit'] })}>{fit[0].toUpperCase() + fit.slice(1)}</button>{/each}
          </div>
        </section>
        <section class="mp" aria-label="Mix">
          <div class="mp-head"><strong><Icon name="sliders" size={16} />Mix</strong><span class="mp-label">{blendLabel(surface.blend ?? 'normal')} · {Math.round((surface.opacity ?? 1) * 100)}%</span></div>
          <label class="mp-range"><span>Opacity</span><input type="range" min="0" max="1" step=".01" data-default="1" aria-label="Surface opacity" value={surface.opacity ?? 1} onpointerdown={a.checkpoint} oninput={(e) => a.patchSurface({ opacity: Number(e.currentTarget.value) })} /><output>{Math.round((surface.opacity ?? 1) * 100)}%</output></label>
          <div class="mp-range"><span>Blend</span><BlendPicker value={surface.blend} scope={surface.name} onstart={a.checkpoint} onopen={a.prepareBlends} onchange={(blend) => a.patchSurface({ blend })} /></div>
          <label class="mp-range"><span>Edge fade</span><input type="range" min="0" max=".4" step=".005" data-default="0" aria-label="Edge fade" value={surface.feather} onpointerdown={a.checkpoint} oninput={(e) => a.patchSurface({ feather: Number(e.currentTarget.value) })} /><output>{Math.round(surface.feather * 100)}%</output></label>
        </section>
        <div class="mp">
          <SurfacePlacement placement={surface.placement} disabled={surface.locked} sharing={sameSourceSurfaces(surfaces, index).length} surfaces={surfaces.filter((x) => x.enabled).length}
            onstart={a.checkpoint} onchange={(control, value) => a.patchSurface({ placement: withControl(surface!.placement, control, value) })}
            onreset={() => { a.checkpoint(); a.patchSurface({ placement: undefined }); }}
            onsameall={() => { a.checkpoint(); a.mapChange(sameOnSurfaces(s.show, index, surfaces.flatMap((x, i) => (x.enabled ? [i] : [])))); a.persist(); a.flash('Every surface shows the same picture. Span spreads it across them.'); }}
            onspan={() => { a.checkpoint(); a.mapChange(spanPlacements(surfaces, sameSourceSurfaces(surfaces, index))); a.persist(); a.flash('One picture across the surfaces. Move a corner and span again to refit.'); }} />
        </div>
      {/if}
      {#if tab === 'mask'}
        <MaskPanel {surfaces} {index} mask={s.mapMask} point={s.mapMaskPoint} tool={s.mapMaskTool} tapped={s.mapTapped} onapply={(next) => a.mapApply(next)} onlive={a.mapChange} onstart={a.mapBegin} oncommit={a.persist} onmask={a.mapMaskSet} onfinish={onfinishpolygon} onnotice={a.flash} />
      {/if}
      {#if tab === 'look'}
        <div class="mp">
          <LookControls value={surface.look} onchange={(look) => { a.checkpoint(); a.patchSurface({ look }); }} onapplyall={() => { a.checkpoint(); a.mapChange(surfaces.map((x) => ({ ...x, look: copy(surface!.look) }))); a.persist(); }} />
        </div>
      {/if}
    </div>
    <footer class="insp-foot">
      <button onclick={() => patch({ enabled: !surface!.enabled })}><Icon name="eye" size={16} />{surface.enabled ? 'Hide' : 'Show'}</button>
      <button disabled={surface.locked} onclick={() => patch(resetGeometry(surface!))}><MapIcon name="fit" size={16} />Reset shape</button>
      <button class="danger" onclick={remove}><Icon name="trash" size={16} />Delete</button>
    </footer>
  </Section>
{:else}
  <Section title="Inspector" icon="surface" tone="map" class="pro-box pro-inspector-box">
    <div class="pro-empty"><MapIcon name="quad" size={26} /><p>Add a surface, then shape it here.</p><button class="ga-act" onclick={() => a.addSurface('quad')}><Icon name="plus" size={16} />Add a surface</button></div>
  </Section>
{/if}
