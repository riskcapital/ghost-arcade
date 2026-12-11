<script lang="ts">
  /**
   * Mapping | VJ: the mode switch, in the same top-right place in both modes.
   * Leaving VJ changes the view only; a live set keeps playing, and VJ carries
   * a green dot while it does in the background. Sequencer, Keyframes, Show,
   * Timeline and Studio open from the status bar pills.
   */
  import { vjClipLauncher, vjSetInBackground } from '../stores/vjClipLauncher';
  import { setWorkspaceView, workspaceView } from '../stores/workspaceView';
  import { leavePerform } from '../workspaces/performSet';
  import { musicStudio } from '../music/musicStudioStore';

  const setLive = $derived(vjSetInBackground($vjClipLauncher));
  const vj = $derived($workspaceView === 'perform');
</script>

<div class="ga-mode-switch" role="group" aria-label="Mode" data-workspace-switch>
  <button
    class:active={!vj}
    aria-pressed={!vj}
    data-workspace="map"
    title={vj ? 'Switch to mapping (the set keeps playing on the outputs)' : 'Mapping'}
    onclick={() => {
      if (vj) leavePerform();
      // Audio Lab open over Mapping: back to the map, the music keeps playing.
      else if ($musicStudio.studioView) musicStudio.setStudioView(false);
    }}
  >Mapping</button>
  <button
    class="mode-vj"
    class:active={vj}
    aria-pressed={vj}
    data-workspace="perform"
    title={!vj && setLive ? 'VJ: the set is live on the outputs' : 'Switch to VJ'}
    data-midi-path="vj:mode"
    data-midi-label="VJ Mode"
    data-midi-mode="toggle"
    onclick={() => { if (!vj) setWorkspaceView('perform'); }}
  >VJ{#if !vj && setLive}<span class="live-dot" aria-label="live"></span>{/if}</button>
</div>

<style>
  .live-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    vertical-align: 1px;
    border-radius: 50%;
    background: var(--ga-live, var(--ga-green, #46d18a));
    box-shadow: 0 0 6px var(--ga-live, var(--ga-green, #46d18a));
  }
</style>
