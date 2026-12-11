<script lang="ts">
  /**
   * Audio Lab's full studio over Mapping. Opened from an Audio Lab layer's
   * panel, it plays to that layer (studioTarget.ts) and shows the mapping
   * output in its frame; VJ never opens and never takes the outputs. In VJ
   * mode the VJ panel hosts the same view (host 'vj').
   */
  import { onMount } from 'svelte';
  import { isDesktopApp } from '$lib/bridge';
  import { getNativeRendererCapabilities } from '$lib/api/native-renderer';
  import { NATIVE_ENGINE_ONLY } from '../stores/settings';
  import { addonAccess } from '../addons/addonAccess';
  import StudioView from '../components/music/StudioView.svelte';

  // Whether the core can show its output in the studio's frame (as the Analog Synth's view asks).
  let nativePreview = $state(false);
  onMount(() => {
    if (!(isDesktopApp && NATIVE_ENGINE_ONLY)) return;
    let cancelled = false;
    void (async () => {
      while (!cancelled) {
        try {
          const caps = (await getNativeRendererCapabilities()) as { output_shared_texture_export?: { platform?: string } } | null;
          const platform = caps?.output_shared_texture_export?.platform;
          if (platform) {
            nativePreview = platform !== 'unsupported';
            return;
          }
        } catch {
          /* the core is still starting */
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => (cancelled = true);
  });
</script>

{#if $addonAccess['addon.audio-lab']}
  <StudioView host="map" {nativePreview} />
{/if}
