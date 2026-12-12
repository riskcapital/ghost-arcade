<script lang="ts">
  /**
   * Mapping | VJ: the mode switch, in the same top-right place in both modes.
   * Leaving VJ changes the view only; a live set keeps playing, and VJ carries
   * a green dot while it does in the background; clicking the dot ends the
   * set so the outputs show Mapping again. Sequencer, Keyframes, Show,
   * Timeline and Studio open from the status bar pills.
   */
  import { vjClipLauncher, vjSetInBackground } from '../stores/vjClipLauncher';
  import { setWorkspaceView, workspaceView } from '../stores/workspaceView';
  import { endPerformSet, leavePerform } from '../workspaces/performSet';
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
  >VJ</button>
  {#if !vj && setLive}
    <!-- The live dot is its own button over the VJ half: one click ends the
         set and the outputs go back to the map. Red on hover says so. -->
    <span class="live-stop">
      <button
        type="button"
        aria-label="Stop VJ: outputs show Mapping"
        title="VJ is live on the outputs. Click to stop it and show Mapping"
        onclick={endPerformSet}
      ><span class="live-dot"></span></button>
    </span>
  {/if}
</div>

<style>
  [data-workspace-switch] {
    position: relative;
  }
  .live-stop {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 4px;
    display: flex;
    align-items: center;
  }
  .live-stop button {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
  }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ga-live, var(--ga-green, #46d18a));
    box-shadow: 0 0 6px var(--ga-live, var(--ga-green, #46d18a));
    transition: background 0.12s, box-shadow 0.12s, border-radius 0.12s;
  }
  .live-stop button:hover .live-dot,
  .live-stop button:focus-visible .live-dot {
    width: 8px;
    height: 8px;
    border-radius: 1.5px;
    background: var(--ga-danger, #ff4d5e);
    box-shadow: 0 0 7px var(--ga-danger, #ff4d5e);
  }
  .live-stop button:focus-visible {
    outline: 2px solid var(--ga-focus, #8aa4ff);
  }
</style>
