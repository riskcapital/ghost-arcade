<script lang="ts">
  /**
   * The one row layout in Settings: title and a quiet hint on the left, the
   * control on the right. `stacked` puts a wide control (a table, a meter)
   * under the text instead.
   */
  import type { Snippet } from 'svelte';

  let {
    title = '',
    hintText = '',
    anchor = undefined,
    tour = undefined,
    forId = undefined,
    sub = false,
    stacked = false,
    hint,
    badge,
    children,
  }: {
    title?: string;
    hintText?: string;
    /** `data-setting` for search jumps and deep links. */
    anchor?: string;
    /** `data-tour` for the guided tour. */
    tour?: string;
    /** Id of the control, so the title is its label. */
    forId?: string;
    /** Indented: a row that only shows under a parent toggle. */
    sub?: boolean;
    stacked?: boolean;
    hint?: Snippet;
    /** Beside the title: a status pill. */
    badge?: Snippet;
    children?: Snippet;
  } = $props();
</script>

<div class="setting-row" class:sub-row={sub} class:stacked data-setting={anchor} data-tour={tour}>
  <div class="setting-label">
    {#if title}
      <span class="gs-row-title">
        {#if forId}<label class="label-text" for={forId}>{title}</label>{:else}<span class="label-text">{title}</span>{/if}
        {#if badge}{@render badge()}{/if}
      </span>
    {/if}
    {#if hint}<span class="label-hint">{@render hint()}</span>{:else if hintText}<span class="label-hint">{hintText}</span>{/if}
  </div>
  {#if children}<div class="setting-control">{@render children()}</div>{/if}
</div>
