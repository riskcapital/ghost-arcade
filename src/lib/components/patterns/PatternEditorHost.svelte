<script lang="ts">
  /**
   * The pattern editor where there is no bottom drawer slot (the Timeline):
   * floating over the bottom of the window. In Map it sits in the slot.
   */
  import { bottomDrawer } from '../../workspaces/bottomDrawer';
  import { workspaceView } from '../../stores/workspaceView';
  import { PATTERN_DRAWER_ID } from '../../patterns/patternLabels';
  import PatternEditorDrawer from './PatternEditorDrawer.svelte';

  const target = $derived($workspaceView === 'timeline' && $bottomDrawer?.id === PATTERN_DRAWER_ID ? $bottomDrawer.props ?? null : null);
</script>

{#if target}
  <div class="pt-host" style:height="{$bottomDrawer?.height ?? 330}px">
    {#key `${target.layerId}:${target.patternId}:${target.clipId ?? ''}`}
      <PatternEditorDrawer
        layerId={String(target.layerId)}
        patternId={String(target.patternId)}
        clipId={target.clipId ? String(target.clipId) : undefined}
        atBeat={typeof target.atBeat === 'number' ? target.atBeat : undefined}
        floating
      />
    {/key}
  </div>
{/if}

<style>
  .pt-host {
    position: fixed; left: 12px; right: 12px; bottom: 34px; z-index: 900;
    max-height: 50vh;
    border: 1px solid var(--ga-line-3, rgba(255, 255, 255, 0.18)); border-radius: var(--ga-r-hard, 4px);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }
</style>
