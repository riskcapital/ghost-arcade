<script lang="ts">
  /**
   * The full library (⌘L or the top bar): sources on the left, every visual as a grid in the
   * middle, the chosen one and where to put it on the right. Drawn in three parts because each sits
   * in its own column of the workspace.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import ProLibraryTile from './ProLibraryTile.svelte';
  import { listPaintings } from '../../../mobile/studio/pro/paint/paintStore';
  import { COST_NAMES, LIBRARY_TABS, isCurrentItem, libraryCounts, libraryItems, type LibraryTab } from '../../../mobile/studio/pro/proLibrary';
  import type { ProActions, ProState } from './proTypes';

  let {
    s,
    a,
    part,
    tab = $bindable<LibraryTab>('visuals'),
    query = $bindable(''),
    pick = $bindable(''),
    columns = 4,
    onmap,
  }: { s: ProState; a: ProActions; part: 'left' | 'centre' | 'right'; tab?: LibraryTab; query?: string; pick?: string; columns?: number; onmap: () => void } = $props();

  const paintings = $derived.by(() => { void s.show.clips; void tab; return listPaintings(); });
  const counts = $derived(libraryCounts(s.libraryShaders, s.show.clips, paintings));
  const items = $derived(libraryItems(tab, s.libraryShaders, s.show.clips, query, paintings));
  let audioOnly = $state(false);
  let lightOnly = $state(false);
  const shown = $derived(items.filter((i) => (!audioOnly || i.audio) && (!lightOnly || !i.cost || i.cost !== 'XL')));
  const surface = $derived(s.show.surfaces[s.selectedSurface]);
  // Nothing picked yet: what the selected surface shows, so the right column starts with something.
  const chosen = $derived(shown.find((i) => i.key === pick) ?? items.find((i) => i.key === pick) ?? (pick ? null : (items.find((i) => isCurrentItem(i, surface, s.show.clips)) ?? null)));
  const layerName = $derived(s.show.dualDeck ? `${s.selectedLayer < 4 ? 'A' : 'B'}${(s.selectedLayer % 4) + 1}` : `Layer ${s.selectedLayer + 1}`);

  function putOnSurface() {
    if (!chosen || !surface) return;
    if (chosen.paintingId) a.addPainting(chosen.paintingId);
    a.assignSurface(s.selectedSurface, chosen.choice);
    a.flash(`${chosen.name} is on ${surface.name}.`);
  }
  function putOnLayer() {
    if (!chosen || chosen.kind === 'deck') return;
    if (chosen.paintingId) a.pickerPainting(chosen.paintingId);
    else if (chosen.clip) a.pickerClip(chosen.clip);
    else if (chosen.shaderId) a.pickerVisual(chosen.shaderId);
  }
</script>

{#if part === 'left'}
  <Section title="Sources" icon="library" tone="deck" class="pro-box" info="Visuals are the shaders that run on this iPad; Audio voices are the Music Studio visuals that each follow one sound of the music; Your media is the photos and videos of this set; Paintings are the animated paintings made in Paint on this iPad.">
    <div class="pro-list sources" role="tablist" aria-label="Sources">
      {#each LIBRARY_TABS as t (t.id)}<button role="tab" class="pro-row-button" aria-selected={tab === t.id} class:active={tab === t.id} onclick={() => (tab = t.id)}><Icon name={t.icon} size={17} /><span>{t.label}</span><em>{counts[t.id]}</em></button>{/each}
    </div>
  </Section>
  <Section title="Add media" icon="upload" tone="neutral" class="pro-box">
    <div class="pro-buttons">
      <button onclick={() => a.pickerImport('photo')}><Icon name="camera" size={16} />Photos</button>
      <button onclick={() => a.pickerImport('video')}><Icon name="play" size={16} />Videos</button>
    </div>
  </Section>
{:else if part === 'centre'}
  {#snippet tools()}
    <label class="lib-search"><Icon name="search" size={15} /><input type="search" placeholder={`Search ${LIBRARY_TABS.find((t) => t.id === tab)?.label.toLowerCase()}`} aria-label="Search the library" bind:value={query} /></label>
  {/snippet}
  <Section title={LIBRARY_TABS.find((t) => t.id === tab)?.label ?? 'Library'} subtitle={`${shown.filter((i) => i.kind !== 'deck').length} shown`} icon={LIBRARY_TABS.find((t) => t.id === tab)?.icon ?? 'library'} tone="deck" class="pro-box pro-library-grid" actions={tools}
    info="Tap a tile to see it on the right, then put it on the selected surface or a deck layer. Light (L), Medium (M) and Heavy (XL) say how hard a visual works this iPad.">
    {#if tab !== 'media'}
      <div class="chips" role="group" aria-label="Filters">
        <button aria-pressed={audioOnly} class:active={audioOnly} onclick={() => (audioOnly = !audioOnly)}><Icon name="wave" size={14} />Moves with the music</button>
        <button aria-pressed={lightOnly} class:active={lightOnly} onclick={() => (lightOnly = !lightOnly)}><Icon name="gauge" size={14} />Fits this iPad</button>
      </div>
    {/if}
    {#if !shown.length}
      <div class="pro-empty"><p>{tab === 'media' ? 'No photos or videos in this set yet.' : 'Nothing matches.'}</p>{#if tab === 'media'}<button onclick={() => a.pickerImport('any')}><Icon name="upload" size={16} />Add photos or videos</button>{/if}</div>
    {:else}
      <div class="grid" style:--cols={columns} role="listbox" aria-label="Library">
        {#each shown as item (item.key)}<button role="option" aria-selected={pick === item.key} class="lib-cell" onclick={() => (pick = item.key)} ondblclick={() => { pick = item.key; putOnSurface(); }}><ProLibraryTile {item} selected={pick === item.key} current={isCurrentItem(item, surface, s.show.clips)} /></button>{/each}
      </div>
    {/if}
  </Section>
{:else}
  <Section title="Put it on" icon="play" tone="deck" class="pro-box pro-put" info="The coral button puts the visual on the selected surface (choose surfaces in Map). The deck layer button adds it to the next free clip slot of the selected layer in Play.">
    {#if chosen}
      <div class="chosen"><ProLibraryTile item={chosen} /><span><strong>{chosen.name}</strong><small>{chosen.kind === 'voice' ? 'Audio voice' : chosen.kind === 'shader' ? 'Visual' : chosen.kind === 'deck' ? 'What plays in Play' : chosen.kind === 'video' ? 'Video' : 'Photo'}{chosen.cost ? ` · ${COST_NAMES[chosen.cost]}` : ''}{chosen.audio ? ' · moves with the music' : ''}</small></span></div>
      <button class="ga-act wide" disabled={!surface} onclick={putOnSurface}><Icon name="surface" size={16} />{surface ? `Put on ${surface.name}` : 'Add a surface in Map first'}</button>
      <button class="wide" disabled={chosen.kind === 'deck'} onclick={putOnLayer}><Icon name="grid" size={16} />Put on {layerName} · next free slot</button>
      <button class="wide" onclick={onmap}><Icon name="map" size={16} />Back to Map</button>
    {:else}
      <p class="pro-quiet">Choose a visual.</p>
    {/if}
  </Section>
{/if}
