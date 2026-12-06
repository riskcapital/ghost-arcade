<script lang="ts">
  /**
   * Timeline workspace: the time-based editors App shows (Layer Sequencer,
   * Keyframes, Show Timeline) and the new-show-from-audio dialog. Each is
   * its own slide-up panel; this only groups where App mounts them.
   */
  import LayerSequencer from '../components/LayerSequencer.svelte';
  import KeyframeTimeline from '../components/KeyframeTimeline.svelte';
  import ShowTimeline from '../components/ShowTimeline.svelte';
  import ShowFromAudioModal from '../components/ShowFromAudioModal.svelte';

  interface Props {
    /** Interactive Studio is open: it shows its own keyframe timeline. */
    interactiveStudioOpen: boolean;
  }

  let { interactiveStudioOpen }: Props = $props();
</script>

<!-- Layer Sequencer (slide-up panel, next to Presets) -->
<LayerSequencer />

<!-- Keyframe Timeline (slide-up panel) -->
{#if !interactiveStudioOpen}<KeyframeTimeline />{/if}

<!-- Show Timeline (slide-up panel) — audio tracks + preset arrangement -->
<ShowTimeline />
<!-- New show from audio (File menu, welcome screen, a song dropped on the workspace) -->
<ShowFromAudioModal />
