<script lang="ts">
  /** What a surface shows, small: its own clip, or the deck it follows. */
  import Icon from '../StudioIcon.svelte';
  import ClipThumbnail from '../ClipThumbnail.svelte';
  import type { Clip, Surface } from '../../../mobile/studio/model';
  let { surface, clips, dualDeck = false }: { surface: Surface; clips: Clip[]; dualDeck?: boolean } = $props();
  const clip = $derived(surface.clipId ? clips.find((c) => c.id === surface.clipId) : undefined);
  const deck = $derived(surface.source === 'mix' ? 'DECK' : `L${(dualDeck ? surface.source % 4 : surface.source) + 1}`);
</script>

<span class="pro-thumb" aria-hidden="true">
  {#if clip}{#key clip.id}<ClipThumbnail {clip} />{/key}
  {:else}<span class="deck"><Icon name="mixer" size={13} />{deck}</span>{/if}
</span>
