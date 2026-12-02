<script lang="ts">
  /** The keyboard shortcuts, shown while Command is held (or with ?), from the same table the keys use. */
  import Icon from '../StudioIcon.svelte';
  import { PRO_SHORTCUTS } from '../../../mobile/studio/pro/proKeyboard';
  let { onclose }: { onclose: () => void } = $props();
</script>

<div class="pro-sheet-scrim" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="pro-shortcuts" role="dialog" aria-label="Keyboard shortcuts" tabindex="-1">
    <header><span class="ga-chip small" data-tone="neutral" aria-hidden="true"><Icon name="controls" size={15} /></span><strong>Keyboard shortcuts</strong><button class="pro-icon" aria-label="Close keyboard shortcuts" onclick={onclose}><Icon name="close" size={18} /></button></header>
    <div class="columns">
      {#each PRO_SHORTCUTS as group}
        <section>
          <h4>{group.group}</h4>
          {#each group.lines as line}<p><kbd>{line.keys}</kbd><span>{line.action}</span></p>{/each}
        </section>
      {/each}
    </div>
  </div>
</div>
