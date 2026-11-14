<script lang="ts">
  /**
   * The left panel in Map: every surface in drawing order, grouped surfaces folded under their
   * group, and this map's saving. Tap a row to select it; the eye shows or hides it. Right-click,
   * two-finger click or touch and hold opens the surface menu.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import MapIcon from '../mapping/MapIcon.svelte';
  import AddSurfaceSheet from '../mapping/AddSurfaceSheet.svelte';
  import ProSurfaceThumb from './ProSurfaceThumb.svelte';
  import { surfaceDetail, surfaceList, MAX_SURFACES } from '../../../mobile/studio/pro/proSurfaces';
  import type { ProActions, ProState } from './proTypes';

  let {
    s,
    a,
    renaming = $bindable(-1),
    adding = $bindable(false),
    onmenu,
  }: { s: ProState; a: ProActions; renaming?: number; adding?: boolean; onmenu: (index: number, x: number, y: number) => void } = $props();

  const surfaces = $derived(s.show.surfaces);
  const entries = $derived(surfaceList(surfaces));
  let folded = $state<Record<string, boolean>>({});

  function pick(index: number) {
    a.selectSurface(index, 0, []);
  }
  function toggle(index: number) {
    a.checkpoint();
    a.mapChange(surfaces.map((x, i) => (i === index ? { ...x, enabled: !x.enabled } : x)));
    a.persist();
  }
  function rename(index: number, name: string) {
    renaming = -1;
    const clean = name.trim().slice(0, 80);
    if (!clean || clean === surfaces[index]?.name) return;
    a.mapApply(surfaces.map((x, i) => (i === index ? { ...x, name: clean } : x)));
  }
  function focusField(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  /** Touch and hold opens the menu; the tap that ends the hold does not also select. */
  let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  let held = false;
  function holdStart(e: PointerEvent, index: number) {
    if (e.pointerType !== 'touch') return;
    held = false;
    const x = e.clientX,
      y = e.clientY;
    hold = { x, y, timer: setTimeout(() => { held = true; hold = null; onmenu(index, x, y); }, 550) };
  }
  function holdMove(e: PointerEvent) {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) holdEnd();
  }
  function holdEnd() {
    if (hold) clearTimeout(hold.timer);
    hold = null;
  }
  function rowClick(index: number) {
    if (held) { held = false; return; }
    pick(index);
  }
</script>

{#snippet row(index: number, inGroup: boolean)}
  {@const surface = surfaces[index]}
  <div class="pro-row" class:selected={index === s.selectedSurface} class:picked={s.mapSelection.length > 1 && s.mapSelection.includes(index)} class:off={!surface.enabled} class:in-group={inGroup} data-surface-row={index}>
    {#if renaming === index}
      <input class="rename" aria-label="Surface name" value={surface.name} use:focusField onkeydown={(e) => { if (e.key === 'Enter') rename(index, e.currentTarget.value); if (e.key === 'Escape') renaming = -1; }} onblur={(e) => rename(index, e.currentTarget.value)} />
    {:else}
      <button class="pick" aria-pressed={index === s.selectedSurface} aria-label={`${index + 1}, ${surface.name}, ${surfaceDetail(surfaces, index)}${surface.locked ? ', locked' : ''}`}
        onclick={() => rowClick(index)} ondblclick={() => (renaming = index)}
        oncontextmenu={(e) => { e.preventDefault(); pick(index); onmenu(index, e.clientX, e.clientY); }}
        onpointerdown={(e) => holdStart(e, index)} onpointermove={holdMove} onpointerup={holdEnd} onpointercancel={holdEnd}>
        <ProSurfaceThumb {surface} clips={s.show.clips} dualDeck={s.show.dualDeck} />
        <span class="text"><strong><em>{index + 1}</em>{surface.name}</strong><small>{surfaceDetail(surfaces, index)}</small></span>
        {#if surface.look?.enabled}<span class="mark" title="Edge look"><Icon name="look" size={14} /></span>{/if}
        {#if surface.locked}<span class="mark" title="Locked"><Icon name="lock" size={14} /></span>{/if}
      </button>
    {/if}
    <button class="pro-icon eye" class:dim={!surface.enabled} aria-pressed={surface.enabled} aria-label={`${surface.enabled ? 'Hide' : 'Show'} ${surface.name}`} onclick={() => toggle(index)}><Icon name="eye" size={17} /></button>
  </div>
{/snippet}

{#snippet addButton()}<button class="pro-icon add" class:active={adding} aria-expanded={adding} aria-label="Add surface" disabled={surfaces.length >= MAX_SURFACES} onclick={() => (adding = !adding)}><Icon name="plus" size={18} /></button>{/snippet}

<Section title="Surfaces" icon="surface" tone="map" class="pro-box pro-surfaces" subtitle={String(surfaces.length)} actions={addButton}
  info="Tap a surface to choose it, then drag its points on the picture. The first in the list is drawn first; Bring forward puts one over the others. Right-click, or touch and hold, for more. Double-click a name to rename it.">
  {#if adding}<div class="pro-add"><AddSurfaceSheet full={surfaces.length >= MAX_SURFACES} onadd={(kind) => { adding = false; a.addSurface(kind); }} ondraw={() => { adding = false; a.setDraw(true); }} onclose={() => (adding = false)} /></div>{/if}
  {#if s.mapDraw}<p class="ga-note" role="status">Trace the outline on the picture. <button class="link" onclick={() => a.setDraw(false)}>Cancel</button></p>{/if}
  {#if !surfaces.length}
    <div class="pro-empty"><MapIcon name="quad" size={26} /><p>No surfaces yet.</p><button class="ga-act" onclick={() => a.addSurface('quad')}><Icon name="plus" size={16} />Add a surface</button></div>
  {/if}
  <div class="pro-list" role="list">
    {#each entries as entry (entry.kind === 'group' ? entry.id : surfaces[entry.index].id)}
      {#if entry.kind === 'group'}
        <div class="pro-group" role="listitem">
          <button class="group-head" aria-expanded={!folded[entry.id]} onclick={() => (folded = { ...folded, [entry.id]: !folded[entry.id] })}>
            <svg class="chev" class:shut={folded[entry.id]} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            <MapIcon name="group" size={15} /><span>{entry.name}</span><em>{entry.indices.length}</em>
          </button>
          {#if !folded[entry.id]}{#each entry.indices as index (surfaces[index].id)}{@render row(index, true)}{/each}{/if}
        </div>
      {:else}
        <div role="listitem">{@render row(entry.index, false)}</div>
      {/if}
    {/each}
  </div>
</Section>

<Section title="This map" icon="save" tone="neutral" class="pro-box pro-this-map" info="The map is saved on this iPad as you work. Save a copy keeps this version beside it; Sets and files opens, exports and shares sets. With mapping off, the projector shows the whole picture unchanged.">
  <p class="saved"><i></i>Saved on this iPad</p>
  <div class="pro-buttons">
    <button onclick={a.saveCopy}><Icon name="copy" size={16} />Save a copy</button>
    <button onclick={a.openSettings}><Icon name="save" size={16} />Sets and files</button>
  </div>
  <hr />
  <label class="pro-switch"><span><Icon name="power" size={16} />Mapping</span><input type="checkbox" role="switch" checked={s.show.mapping} onchange={(e) => a.setMapping(e.currentTarget.checked)} /></label>
</Section>
