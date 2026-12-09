<script lang="ts">
  /** One tile of the library: picture, name, cost on this iPad and whether it follows the music. */
  import Icon from '../StudioIcon.svelte';
  import ClipThumbnail from '../ClipThumbnail.svelte';
  import { shaderThumbnail } from '../../../mobile/studio/model';
  import { COST_NAMES, type LibraryItem } from '../../../mobile/studio/pro/proLibrary';
  let { item, current = false, selected = false }: { item: LibraryItem; current?: boolean; selected?: boolean } = $props();
</script>

<span class="pro-tile" class:current class:selected>
  <span class="art">
    {#if item.kind === 'deck'}<span class="deck"><Icon name="mixer" size={20} />DECK</span>
    {:else if item.clip}{#key item.clip.id}<ClipThumbnail clip={item.clip} />{/key}
    {:else if item.shaderId}<img src={shaderThumbnail(item.shaderId)} alt="" loading="lazy" draggable="false" />{/if}
    {#if item.cost}<span class="cost" data-cost={item.cost} title={`${COST_NAMES[item.cost]} on this iPad`}>{item.cost}</span>{/if}
    {#if item.audio}<span class="audio" title="Moves with the music"><Icon name="wave" size={13} /></span>{/if}
    {#if current}<span class="on" title="On the selected surface"><Icon name="check" size={13} /></span>{/if}
  </span>
  <span class="name">{item.name}</span>
</span>
