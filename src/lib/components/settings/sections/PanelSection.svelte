<script lang="ts">
  /**
   * A section that is one existing panel with a line of introduction:
   * Camera & Body, Kinect, DMX input, Projectors, Add-ons.
   */
  import type { Snippet } from 'svelte';

  let { introText = '', anchor = undefined, children }: { introText?: string; anchor?: string; children: Snippet } = $props();
</script>

{#if introText}
  <div class="gs-hub-intro" data-setting={anchor}>
    <p class="settings-hint">{introText}</p>
  </div>
{/if}
<div class="show-settings">{@render children()}</div>
