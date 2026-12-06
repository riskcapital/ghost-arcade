<script lang="ts">
  /**
   * The signal bus's UI, mounted once: the right-click "Modulate from…"
   * menu on sliders, the marks on patched sliders, and the patch matrix
   * drawer (opened from the menu or the status bar's Patch pill).
   */
  import { onMount } from 'svelte';
  import { installSliderBusMenu } from '../../control/signalBusUi';
  import ModulateMenu from './ModulateMenu.svelte';
  import SignalBusMarkers from './SignalBusMarkers.svelte';
  import PatchMatrixDrawer from './PatchMatrixDrawer.svelte';

  onMount(() => installSliderBusMenu());
</script>

<SignalBusMarkers />
<PatchMatrixDrawer />
<ModulateMenu />
