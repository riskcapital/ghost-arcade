<script lang="ts">
  /**
   * One hub for everything that drives LEDs from the composite: WLED
   * controllers, Art-Net and sACN fixtures, and the LED groups both join.
   * The groups panel used to be mounted twice, under WLED and under Pixel
   * mapping.
   */
  import SettingsSegmented from '../SettingsSegmented.svelte';
  import WLEDMappingPanel from '../../WLEDMappingPanel.svelte';
  import WLEDGroupsPanel from '../../WLEDGroupsPanel.svelte';
  import PixelMapPanel from '../../PixelMapPanel.svelte';
  import { openExternalUrl } from '$lib/bridge';
  import { project } from '../../../stores/layers';
  import type { LedsTab } from '../sections';

  let { tab = $bindable('wled') }: { tab?: LedsTab } = $props();

  const tabs: { value: LedsTab; label: string }[] = [
    { value: 'wled', label: 'WLED' },
    { value: 'pixelmap', label: 'Art-Net / sACN' },
    { value: 'groups', label: 'Fixture groups' },
  ];

  const controllers = $derived($project.wledControllers ?? []);

  function addController() {
    project.addWLEDController({
      id: 'wled-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      name: 'WLED ' + (controllers.length + 1),
      ipAddr: '',
      port: 21324,
      ledCount: 32,
      enabled: false,
      brightness: 1,
      gamma: 1,
      samplingMode: 'dominant',
      ranges: [],
      mapping: {
        mode: 'auto-grid',
        axis: 'horizontal',
        columns: 8,
        serpentine: false,
        reverse: false,
        flipX: false,
        flipY: false,
        sourceRegion: { x: 0, y: 0, width: 1, height: 1 },
        sampleRadius: 0.015,
      },
      calibration: {
        redGain: 1,
        greenGain: 1,
        blueGain: 1,
        saturation: 1,
        blackThreshold: 0,
        smoothing: 0,
        colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      },
      testPattern: 'off',
      testColor: '#ffffff',
    });
  }
</script>

<div class="gs-hub-tabs">
  <SettingsSegmented tabs ariaLabel="LED output" options={tabs} value={tab} onchange={(v) => (tab = v)} />
</div>

{#if tab === 'wled'}
  <div class="gs-hub-intro" data-setting="wled">
    <p class="settings-hint">
      Send the composite to WLED LEDs on your network. Colours are sampled across the image and sent over UDP at about
      20 updates per second. WLED listens on port 21324; the DRGB protocol carries up to 490 LEDs per controller.
    </p>
    <button class="text-btn" onclick={() => openExternalUrl('https://ghostarcade.live/docs/wled')}>WLED setup guide ↗</button>
  </div>
  {#if controllers.length === 0}
    <div class="osc-empty">
      No WLED controllers yet. <strong>Add controller</strong> to send shader pixels to a WLED device on your network.
    </div>
  {:else}
    {#each controllers as c (c.id)}
      <WLEDMappingPanel controller={c} onRemove={() => project.removeWLEDController(c.id)} />
    {/each}
  {/if}
  <div class="osc-add-row">
    <button class="osc-add-btn" onclick={addController}>+ Add controller</button>
  </div>
{:else if tab === 'pixelmap'}
  <div class="gs-hub-intro" data-setting="pixelmap">
    <p class="settings-hint">
      Drive LED fixtures on Art-Net or sACN (E1.31) nodes from the composite. Each fixture samples a region of the image and is
      patched across universes for you: 170 RGB or 128 RGBW pixels per universe, never splitting a pixel. Turning output off,
      blackout or disabling a fixture sends one black frame and stops. LED FX from VJ mode run on fixtures too.
    </p>
  </div>
  <PixelMapPanel />
{:else}
  <div class="gs-hub-intro" data-setting="led-groups">
    <p class="settings-hint">
      Groups of WLED controllers and Art-Net or sACN fixtures that VJ mode's LED FX (chase, strobe and the rest) run across together.
    </p>
  </div>
  <WLEDGroupsPanel />
{/if}
