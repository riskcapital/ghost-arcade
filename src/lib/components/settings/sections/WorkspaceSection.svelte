<script lang="ts">
  /**
   * Editor behaviour in one place: canvas gestures, snapping, warp precision,
   * the VJ layout, safe mode, and what a new layer starts as. These used to
   * be split between Appearance and Output > Display.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { isMac } from '$lib/bridge';
  import { settings, DEFAULT_LAYER_SHADERS, type AppSettings } from '../../../stores/settings';
  import { mappingLoupeEnabled } from '../../../stores/mappingLoupe';
  import { linkSharedCorners } from '../../../stores/mappingTools';

  const mod = isMac ? 'Cmd' : 'Ctrl';

  function setUi(patch: Partial<AppSettings['ui']>) {
    settings.update((s) => ({ ...s, ui: { ...s.ui, ...patch } }));
  }

  function setSnapToLayers(on: boolean) {
    settings.update((s) => ({
      ...s,
      ui: {
        ...s.ui,
        gridSettings: {
          ...(s.ui.gridSettings ?? { enabled: false, columns: 12, rows: 12, snapToGrid: false, snapToLayers: true }),
          snapToLayers: on,
        },
      },
    }));
  }
</script>

<SettingsCard title="Canvas">
  <SettingsRow title="Zoom speed" forId="canvas-zoom-speed" anchor="zoom-speed"
    hintText="How far the mapping canvas zooms per scroll or pinch. Lower it if a trackpad zooms too fast.">
    <select id="canvas-zoom-speed" value={String($settings.ui.canvasZoomSpeed ?? 1)}
      onchange={(e) => setUi({ canvasZoomSpeed: Number(e.currentTarget.value) })}>
      <option value="0.25">Very slow</option>
      <option value="0.5">Slow</option>
      <option value="1">Normal</option>
      <option value="1.75">Fast</option>
      <option value="3">Very fast</option>
    </select>
  </SettingsRow>
  <SettingsRow title="Two-finger scroll" forId="canvas-scroll-gesture" anchor="scroll-gesture"
    hintText="On the mapping canvas. Zoom suits a mouse wheel; Pan suits a trackpad, where a pinch zooms.">
    <select id="canvas-scroll-gesture" value={$settings.ui.canvasScrollGesture ?? 'zoom'}
      onchange={(e) => setUi({ canvasScrollGesture: e.currentTarget.value as 'zoom' | 'pan' })}>
      <option value="zoom">Zoom</option>
      <option value="pan">Pan</option>
    </select>
  </SettingsRow>
  <SettingsRow title="Snap to layers and canvas edges" anchor="snap"
    hintText="Dragged points snap to other layers and to the canvas edges. Hold {mod} while dragging to move freely. Same as Snap in the status bar.">
    <SettingsToggle ariaLabel="Snap to layers and canvas edges" checked={$settings.ui.gridSettings?.snapToLayers !== false} onchange={setSnapToLayers} />
  </SettingsRow>
  <!-- Mapping warp-handle drag granularity. 1px (the default) snaps every
       corner, edge or move drag to a whole project pixel, which helps land
       exactly on a physical surface edge. -->
  <SettingsRow title="Warp drag precision" forId="warp-granularity" anchor="warp-granularity"
    hintText="How precise mouse drags are in mapping mode, in project pixels, whatever the editor zoom. Free turns the snap off.">
    <select id="warp-granularity" value={$settings.ui.warpDragGranularity ?? '1px'}
      onchange={(e) => setUi({ warpDragGranularity: e.currentTarget.value as 'free' | 'sub' | '1px' | '5px' | '10px' })}>
      <option value="1px">1 pixel (default)</option>
      <option value="sub">0.5 pixel (sub)</option>
      <option value="5px">5 pixels</option>
      <option value="10px">10 pixels</option>
      <option value="free">Free (no snap)</option>
    </select>
  </SettingsRow>
  <SettingsRow title="Loupe while dragging" anchor="mapping-loupe"
    hintText="Show a magnified circle of the output beside the pointer while you drag a corner or point. Also the Loupe button by the canvas zoom.">
    <SettingsToggle ariaLabel="Loupe while dragging" checked={$mappingLoupeEnabled} onchange={(v) => mappingLoupeEnabled.set(v)} />
  </SettingsRow>
  <SettingsRow title="Linked corners" anchor="linked-corners"
    hintText="Dragging a corner also moves other surfaces' corners on the same spot, so shared seams stay closed. Also the Linked button by the canvas zoom.">
    <SettingsToggle ariaLabel="Linked corners" checked={$linkSharedCorners} onchange={(v) => linkSharedCorners.set(v)} />
  </SettingsRow>
</SettingsCard>

<SettingsCard title="New layers">
  <SettingsRow title="Default layer shader" forId="default-layer-shader" anchor="default-shader"
    hintText="What a new layer shows until you give it something else.">
    <select id="default-layer-shader" value={$settings.defaultLayerShader || 'grid'}
      onchange={(e) => settings.setDefaultLayerShader(e.currentTarget.value as AppSettings['defaultLayerShader'])}>
      {#each DEFAULT_LAYER_SHADERS as shader}
        <option value={shader.id}>{shader.label}</option>
      {/each}
    </select>
  </SettingsRow>
  <SettingsRow title="New layer placement" forId="new-layer-placement" anchor="layer-placement"
    hintText="Where a new layer lands in the layer list. Top renders over everything.">
    <select id="new-layer-placement" value={$settings.newLayerPlacement || 'top'}
      onchange={(e) => settings.setNewLayerPlacement(e.currentTarget.value as AppSettings['newLayerPlacement'])}>
      <option value="top">Top of list</option>
      <option value="aboveActive">Above active layer</option>
      <option value="belowActive">Below active layer</option>
      <option value="bottom">Bottom of list</option>
    </select>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Editing">
  <SettingsRow title="Safe mode" anchor="safe-mode"
    hintText="Ask before deleting layers, shaders, clips or media library entries, so a misclick in a fast session cannot remove one.">
    <SettingsToggle ariaLabel="Safe mode" checked={$settings.ui.safeMode ?? false} onchange={(v) => setUi({ safeMode: v })} />
  </SettingsRow>
  <!-- Was an icon in the VJ top bar; most people set it once. -->
  <SettingsRow title="Reverse VJ layout" anchor="reverse-vj"
    hintText="Mirror VJ mode: the clip grid on the right, the preview and controls on the left.">
    <SettingsToggle ariaLabel="Reverse VJ layout" checked={$settings.ui.vjLayoutReversed ?? false} onchange={(v) => setUi({ vjLayoutReversed: v })} />
  </SettingsRow>
</SettingsCard>
