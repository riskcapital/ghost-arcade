<script lang="ts">
  /**
   * One group of rows on a Settings page. A card is the only box: rows sit
   * directly inside it, and panels that draw their own boxes go beside cards,
   * not inside them.
   */
  import type { Snippet } from 'svelte';

  let {
    title = '',
    hintText = '',
    anchor = undefined,
    tour = undefined,
    danger = false,
    hint,
    actions,
    children,
  }: {
    title?: string;
    hintText?: string;
    /** `data-setting` for search jumps and deep links. */
    anchor?: string;
    /** `data-tour` for the guided tour. */
    tour?: string;
    danger?: boolean;
    hint?: Snippet;
    actions?: Snippet;
    children?: Snippet;
  } = $props();
</script>

<section class="gs-card" class:danger data-setting={anchor} data-tour={tour}>
  {#if title || actions}
    <header class="gs-card-head">
      <div class="gs-card-heading">
        {#if title}<h4 class="gs-card-title">{title}</h4>{/if}
        {#if hint}<p class="gs-card-hint">{@render hint()}</p>{:else if hintText}<p class="gs-card-hint">{hintText}</p>{/if}
      </div>
      {#if actions}<div class="gs-card-actions">{@render actions()}</div>{/if}
    </header>
  {/if}
  {@render children?.()}
</section>
