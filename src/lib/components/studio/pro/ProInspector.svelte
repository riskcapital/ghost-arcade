<script lang="ts">
  /**
   * The right panel in Map: everything about the selected surface, always open and scrolling in
   * its column, as the desktop's inspector does: shape and point, what it plays and that visual's
   * parameters, its effects, mix, the picture on it, Looks and edge effects, masks and arrange.
   * The chips at the top jump to a group. The groups are the 1.2 panels the iPhone uses where they
   * exist, so a change here is the same change there.
   */
  import { tick } from 'svelte';
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import SurfaceShapePanel from '../mapping/SurfaceShapePanel.svelte';
  import MaskPanel from '../mapping/MaskPanel.svelte';
  import NudgePad from '../mapping/NudgePad.svelte';
  import SurfaceActions from '../mapping/SurfaceActions.svelte';
  import SurfacePlacement from '../SurfacePlacement.svelte';
  import BlendPicker from '../BlendPicker.svelte';
  import ProContent from './ProContent.svelte';
  import ProEffects from './ProEffects.svelte';
  import ProEdgeLooks from './ProEdgeLooks.svelte';
  import { copy, type Surface } from '../../../mobile/studio/model';
  import { nudge, pointAt, selectablePoints } from '../../../mobile/studio/mapping/edit';
  import { inPixels } from '../../../mobile/studio/mapping/viewport';
  import { resetGeometry } from '../../../mobile/studio/mapping/surfaceKinds';
  import { withControl, sameSourceSurfaces, spanPlacements, sameOnSurfaces } from '../../../mobile/studio/placement';
  import { blendLabel } from '../../../mobile/studio/blendModes';
  import { placePoint, removeAt } from '../../../mobile/studio/pro/proSurfaces';
  import type { ChainTarget, InspectorGroup, ProActions, ProState } from './proTypes';
  let {
    s,
    a,
    focus = $bindable<InspectorGroup | null>(null),
    withContent = false,
    onmenu,
    onlibrary,
    onfinishpolygon,
    oneffect,
  }: {
    s: ProState;
    a: ProActions;
    /** A group to bring into view (the canvas's Mask tool sets it). */
    focus?: InspectorGroup | null;
    /** Also show what the surface plays and its visual's parameters (portrait: no left column). */
    withContent?: boolean;
    onmenu: (index: number, x: number, y: number) => void;
    onlibrary: () => void;
    onfinishpolygon: () => void;
    /** Open the effect browser for a chain. */
    oneffect: (target: ChainTarget, scope: string) => void;
  } = $props();

  const index = $derived(s.selectedSurface);
  const surfaces = $derived(s.show.surfaces);
  const surface = $derived(surfaces[index] as Surface | undefined);
  const points = $derived(selectablePoints(surface));
  const at = $derived(pointAt(surface, s.selectedPoint));
  const px = $derived(at ? inPixels(at, s.mapBasis) : null);
  const clip = $derived(surface?.clipId ? s.show.clips.find((c) => c.id === surface!.clipId) : undefined);
  const capped = $derived(s.surfacePlan.capped.includes(index));
  const deckName = $derived(!surface ? '' : surface.source === 'mix' ? 'Deck mix' : `Deck layer ${(s.show.dualDeck ? surface.source % 4 : surface.source) + 1}`);
  const contentName = $derived(!surface ? '' : clip && !capped ? clip.name : deckName);
  const GROUPS = $derived<{ id: InspectorGroup; label: string; icon: string; map?: boolean }[]>([
    { id: 'shape', label: 'Shape', icon: 'surface' },
    ...(withContent ? [{ id: 'content' as InspectorGroup, label: 'Content', icon: 'play' }, { id: 'visual' as InspectorGroup, label: 'Visual', icon: 'sliders' }] : []),
    { id: 'effects', label: 'Effects', icon: 'fx' },
    { id: 'looks', label: 'Looks', icon: 'look' },
    { id: 'mask', label: 'Mask', icon: 'mask', map: true },
    { id: 'arrange', label: 'Arrange', icon: 'group', map: true },
  ]);
  let body: HTMLDivElement | undefined = $state();
  async function jump(id: InspectorGroup) {
    await tick();
    const el = body?.querySelector<HTMLElement>(`[data-group="${id}"]`);
    // Portrait: each column scrolls by itself. Landscape: the whole inspector, under the sticky chips.
    const scroller = withContent ? el?.closest('.insp-col') : body?.closest('.pro-inspector');
    const bar = withContent ? null : body?.parentElement?.querySelector<HTMLElement>('.insp-jump');
    if (!el || !scroller) return;
    const top = scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (bar?.offsetHeight ?? 0) - 8;
    scroller.scrollTo({ top, behavior: 'smooth' });
  }
  $effect(() => {
    if (focus) {
      const id = focus;
      focus = null;
      void jump(id);
    }
  });

  function patch(p: Partial<Surface>, undoable = true) {
    if (undoable) a.checkpoint();
    a.patchSurface(p);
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

{#snippet groupHead(id: string, title: string, icon: string, label = '', map = false)}
  <div class="mp-head" data-group={id}><strong>{#if map}<MapIcon name={icon} size={16} />{:else}<Icon name={icon} size={16} />{/if}{title}</strong>{#if label}<span class="mp-label">{label}</span>{/if}</div>
{/snippet}

{#if surface}
  <Section title={surface.name} subtitle={`${index + 1} of ${surfaces.length} · ${contentName}`} icon="surface" tone="map" class="pro-box pro-inspector-box" actions={headActions}>
    <nav class="insp-jump" aria-label="Go to">
      {#each GROUPS as g (g.id)}<button onclick={() => jump(g.id)}>{#if g.map}<MapIcon name={g.icon} size={14} />{:else}<Icon name={g.icon} size={14} />{/if}{g.label}</button>{/each}
    </nav>
    <!-- Two columns side by side in portrait; one column, in this order, in landscape. -->
    <div class="insp-body" class:cols={withContent} bind:this={body}>
      <div class="insp-col">
      <div data-group="shape"><SurfaceShapePanel {surfaces} {index} point={s.selectedPoint} onapply={a.mapApply} onnotice={a.flash} /></div>
      <section class="mp" aria-label="Point">
        {@render groupHead('point', 'Point', 'point', points.length ? `${Math.max(0, points.indexOf(s.selectedPoint)) + 1} of ${points.length}` : '', true)}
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

      <section class="mp" aria-label="Mix">
        {@render groupHead('mix', 'Mix', 'sliders', `${blendLabel(surface.blend ?? 'normal')} · ${Math.round((surface.opacity ?? 1) * 100)}%`)}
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

      <div data-group="mask">
        <MaskPanel {surfaces} {index} mask={s.mapMask} point={s.mapMaskPoint} tool={s.mapMaskTool} tapped={s.mapTapped} onapply={(next) => a.mapApply(next)} onlive={a.mapChange} onstart={a.mapBegin} oncommit={a.persist} onmask={a.mapMaskSet} onfinish={onfinishpolygon} onnotice={a.flash} />
      </div>
      <div data-group="arrange">
        <SurfaceActions {surfaces} {index} selection={s.mapSelection} multi={s.mapMulti} solo={s.mapSolo} pattern={s.mapPatterns[surface.id] ?? null}
          onapply={(next, select) => { a.mapApply(next); if (select) a.selectSurface(select.index, 0, select.selection); }}
          onmulti={a.setMulti} onsolo={a.setSolo} onpattern={(p) => a.setPattern(surface!.id, p)} onnotice={a.flash} />
      </div>
      </div>
      <div class="insp-col">
      {#if withContent}<ProContent {s} {a} {onlibrary} inline />{/if}
      <section class="mp" aria-label="Effects">
        {@render groupHead('effects', 'Effects', 'fx', clip ? `on ${clip.name}` : '')}
        {#if clip}
          <ProEffects {a} target={{ kind: 'clip', clipId: clip.id }} chain={clip.effects ?? []} onadd={() => oneffect({ kind: 'clip', clipId: clip!.id }, clip!.name)} />
        {:else}
          <p class="pp-empty">This surface shows the deck: its effects are the deck layers' and the output's, in Play.</p>
        {/if}
      </section>

      <div data-group="looks">
        <ProEdgeLooks look={surface.look} name={surface.name} onstart={a.checkpoint} onchange={(look) => a.patchSurface({ look })}
          onapplyall={() => { a.checkpoint(); a.mapChange(surfaces.map((x) => ({ ...x, look: copy(surface!.look) }))); a.persist(); a.flash('Every surface has this Look.'); }} />
      </div>

      </div>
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
