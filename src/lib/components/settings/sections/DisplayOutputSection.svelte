<script lang="ts">
  /**
   * What reaches the projector: the outputs (run from the top bar's Outputs
   * button and Rig setup, shown here), the canvas size, the framing, and the
   * cursor overlay.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import SettingsSegmented from '../SettingsSegmented.svelte';
  import { isDesktopApp, invoke } from '$lib/bridge';
  import { settings, type OutputSettings } from '../../../stores/settings';
  import { project } from '../../../stores/layers';
  import { liveOutput } from '../../../stores/liveOutput';
  import { outputsPillState, rigSetupOpen, rigSetupStep, identifyDisplays } from '../../../outputs/outputsLive';
  import { connectedDisplays } from '../../../outputs/outputsActions';
  import { outputDisplays } from '../../../outputs/displayMap';
  import { screens } from '../../../stores/screens';

  const pill = $derived($outputsPillState);
  const displayCount = $derived(outputDisplays($connectedDisplays).length);
  const rigScreens = $derived($screens.filter((s) => s.enabled).length);

  /** Rig setup sits under Settings, so Settings steps aside for it. */
  function openRigSetup() {
    window.dispatchEvent(new CustomEvent('close-settings'));
    rigSetupStep.set(1);
    rigSetupOpen.set(true);
  }

  // ── Canvas ────────────────────────────────────────────────────────────
  const canvasPresets = [
    { label: '1920 x 1080 (16:9 landscape)', width: 1920, height: 1080 },
    { label: '1080 x 1920 (9:16 portrait)', width: 1080, height: 1920 },
    { label: '1080 x 1080 (square)', width: 1080, height: 1080 },
    { label: '1024 x 768 (4:3)', width: 1024, height: 768 },
    { label: '3840 x 2160 (4K)', width: 3840, height: 2160 },
    { label: '1280 x 720 (720p)', width: 1280, height: 720 },
    { label: 'Custom', width: 0, height: 0 },
  ];

  let customWidth = $state($project.width);
  let customHeight = $state($project.height);
  let showCustomInputs = $state(false);
  const presetMatch = $derived(canvasPresets.slice(0, -1).find((p) => p.width === $project.width && p.height === $project.height));
  const isCustomSize = $derived(showCustomInputs || !presetMatch);

  function handleCanvasPresetChange(value: string) {
    if (value === 'Custom') {
      showCustomInputs = true;
      customWidth = $project.width;
      customHeight = $project.height;
      return;
    }
    showCustomInputs = false;
    const preset = canvasPresets.find((p) => p.label === value);
    if (preset && preset.width > 0) {
      project.setProjectDimensions(preset.width, preset.height);
      customWidth = preset.width;
      customHeight = preset.height;
    }
  }

  function applyCustomCanvasSize() {
    const w = Math.max(128, Math.min(7680, Math.round(customWidth || 0)));
    const h = Math.max(128, Math.min(7680, Math.round(customHeight || 0)));
    customWidth = w;
    customHeight = h;
    project.setProjectDimensions(w, h);
  }

  // Match the canvas to the native pixels of the display the output is on
  // (or would land on), so source pixels are projector pixels.
  let matchResLabel = $state('');
  let matchResBusy = $state(false);
  async function handleMatchResolution() {
    if (matchResBusy) return;
    matchResBusy = true;
    matchResLabel = '';
    try {
      if (!isDesktopApp) { matchResLabel = 'Desktop only'; return; }
      const info = await invoke<{ label?: string; nativeWidth?: number; nativeHeight?: number } | null>('get_output_display_info');
      if (info?.nativeWidth && info?.nativeHeight) {
        project.setProjectDimensions(info.nativeWidth, info.nativeHeight);
        showCustomInputs = false;
        matchResLabel = info.label
          ? `Matched ${info.label}: ${info.nativeWidth}×${info.nativeHeight}`
          : `Matched the output display: ${info.nativeWidth}×${info.nativeHeight}`;
      } else {
        matchResLabel = 'No display info returned';
      }
    } catch (e) {
      matchResLabel = 'Failed: ' + (e instanceof Error ? e.message : String(e));
    } finally {
      matchResBusy = false;
      setTimeout(() => { matchResLabel = ''; }, 4000);
    }
  }

  // ── Framing ───────────────────────────────────────────────────────────
  const rotations = [
    { value: 0, label: '0°' },
    { value: 90, label: '90°' },
    { value: 180, label: '180°' },
    { value: 270, label: '270°' },
  ] as const;
  const crop = $derived({
    x: $settings.output.outputCropX ?? 0,
    y: $settings.output.outputCropY ?? 0,
    width: $settings.output.outputCropWidth ?? 1,
    height: $settings.output.outputCropHeight ?? 1,
  });
  const cropped = $derived(crop.x !== 0 || crop.y !== 0 || crop.width !== 1 || crop.height !== 1);

  function setOutput(patch: Partial<OutputSettings>) {
    settings.update((s) => ({ ...s, output: { ...s.output, ...patch } }));
  }
  function setCrop(part: 'x' | 'y' | 'width' | 'height', v: number) {
    const key = { x: 'outputCropX', y: 'outputCropY', width: 'outputCropWidth', height: 'outputCropHeight' }[part] as keyof OutputSettings;
    setOutput({ [key]: v } as Partial<OutputSettings>);
  }
  function resetCrop() {
    setOutput({ outputCropX: 0, outputCropY: 0, outputCropWidth: 1, outputCropHeight: 1 });
  }

  const showCursor = $derived($settings.output.outputShowCursor ?? false);
</script>

<SettingsCard title="Outputs" anchor="outputs">
  <SettingsRow title="Output state" anchor="output-state">
    {#snippet hint()}
      {#if pill.kind === 'live'}
        {pill.count === 1 ? 'Live on one output' : `Live on ${pill.count} outputs`}{pill.fps ? ` · ${Math.round(pill.fps)} fps` : ''}.
      {:else if pill.kind === 'missing'}
        {pill.missing === 1 ? 'One output is waiting for its display.' : `${pill.missing} outputs are waiting for their displays.`}
      {:else if $liveOutput.mode === 'window'}
        In a floating output window.
      {:else}
        Not live.
      {/if}
      Go live and stop from the <strong>Outputs</strong> button in the top bar.
    {/snippet}
    {#snippet badge()}
      <span class="gs-pill" class:ok={pill.kind === 'live'} class:warn={pill.kind === 'missing'}>
        {pill.kind === 'live' ? 'Live' : pill.kind === 'missing' ? 'Waiting' : 'Off'}
      </span>
    {/snippet}
  </SettingsRow>
  <SettingsRow title="Rig setup" anchor="rig-setup">
    {#snippet hint()}
      {rigScreens === 0 ? 'No Screens' : rigScreens === 1 ? 'One Screen' : `${rigScreens} Screens`} in this project,
      {displayCount === 0 ? 'no output display' : displayCount === 1 ? 'one output display' : `${displayCount} output displays`} connected.
      Rig setup puts each Screen on its display.
    {/snippet}
    <div class="button-group">
      {#if isDesktopApp && displayCount > 0}
        <button class="text-btn" onclick={() => void identifyDisplays()}>Identify displays</button>
      {/if}
      <button class="secondary-btn" onclick={openRigSetup}>Open Rig setup…</button>
    </div>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Canvas" anchor="canvas" hintText="The project's canvas size is saved with the project.">
  <SettingsRow title="Resolution" forId="canvas-resolution" anchor="canvas-resolution">
    {#snippet hint()}
      Now {$project.width} × {$project.height}.
      {#if matchResLabel}<em class="accent-text">{matchResLabel}</em>{/if}
    {/snippet}
    <div class="button-group">
      <select id="canvas-resolution" value={isCustomSize ? 'Custom' : presetMatch?.label ?? 'Custom'}
        onchange={(e) => handleCanvasPresetChange(e.currentTarget.value)}>
        {#each canvasPresets as preset}
          <option value={preset.label}>{preset.label}</option>
        {/each}
      </select>
      <button class="secondary-btn" onclick={handleMatchResolution} disabled={matchResBusy}
        title="Set the canvas to the native resolution of the output display">
        {matchResBusy ? 'Detecting…' : 'Match output display'}
      </button>
    </div>
  </SettingsRow>
  {#if isCustomSize}
    <SettingsRow title="Custom size" sub hintText="128 to 7680 pixels per side.">
      <div class="custom-size-inputs">
        <input type="number" class="text-input size-input" bind:value={customWidth} min="128" max="7680" aria-label="Width" />
        <span class="size-separator">×</span>
        <input type="number" class="text-input size-input" bind:value={customHeight} min="128" max="7680" aria-label="Height" />
        <button class="secondary-btn" onclick={applyCustomCanvasSize}>Apply</button>
      </div>
    </SettingsRow>
  {/if}
</SettingsCard>

<SettingsCard title="Framing" anchor="framing">
  <SettingsRow title="Output rotation" anchor="rotation" hintText="Rotate the output for portrait projectors.">
    <SettingsSegmented ariaLabel="Output rotation" options={rotations}
      value={($settings.output.outputRotation ?? 0) as 0 | 90 | 180 | 270}
      onchange={(v) => setOutput({ outputRotation: v })} />
  </SettingsRow>
  <SettingsRow title="Input crop" anchor="crop" stacked hintText="Send only part of the canvas to the output.">
    <div class="crop-grid">
      {#each [['x', 'X', 0, 0.9], ['y', 'Y', 0, 0.9], ['width', 'W', 0.1, 1], ['height', 'H', 0.1, 1]] as const as [part, letter, min, max]}
        <div class="crop-item">
          <span class="crop-label">{letter}</span>
          <input type="range" {min} {max} step="0.01" value={crop[part]} aria-label="Crop {letter}"
            oninput={(e) => setCrop(part, parseFloat(e.currentTarget.value))} />
          <span class="crop-value">{Math.round(crop[part] * 100)}%</span>
        </div>
      {/each}
      <button class="text-btn" onclick={resetCrop} disabled={!cropped}>Reset crop</button>
    </div>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Output cursor" anchor="cursor">
  <SettingsRow title="Show cursor on output" anchor="show-cursor" hintText="Draw the mouse position on the output, to point things out on the wall.">
    <SettingsToggle ariaLabel="Show cursor on output" checked={showCursor} onchange={(v) => setOutput({ outputShowCursor: v })} />
  </SettingsRow>
  {#if showCursor}
    <SettingsRow title="Style" sub forId="cursor-style">
      <select id="cursor-style" value={$settings.output.outputCursorStyle ?? 'crosshair'}
        onchange={(e) => setOutput({ outputCursorStyle: e.currentTarget.value as OutputSettings['outputCursorStyle'] })}>
        <option value="crosshair">Crosshair</option>
        <option value="circle">Circle</option>
        <option value="dot">Dot</option>
        <option value="reticle">Reticle</option>
        <option value="fullscreen">Fullscreen lines</option>
      </select>
    </SettingsRow>
    <SettingsRow title="Size" sub hintText="{$settings.output.outputCursorSize ?? 28}px">
      <input type="range" min="4" max="128" step="1" aria-label="Cursor size" value={$settings.output.outputCursorSize ?? 28}
        oninput={(e) => setOutput({ outputCursorSize: +e.currentTarget.value })} />
    </SettingsRow>
    <SettingsRow title="Thickness" sub hintText="{$settings.output.outputCursorThickness ?? 2}px. 1 is a hairline, for close work.">
      <input type="range" min="1" max="12" step="1" aria-label="Cursor thickness" value={$settings.output.outputCursorThickness ?? 2}
        oninput={(e) => setOutput({ outputCursorThickness: +e.currentTarget.value })} />
    </SettingsRow>
    <SettingsRow title="Colour" sub>
      <input type="color" aria-label="Cursor colour" value={$settings.output.outputCursorColor ?? '#ffffff'}
        oninput={(e) => setOutput({ outputCursorColor: e.currentTarget.value })} />
    </SettingsRow>
    <SettingsRow title="Opacity" sub hintText="{Math.round(($settings.output.outputCursorOpacity ?? 0.85) * 100)}%">
      <input type="range" min="0.1" max="1" step="0.05" aria-label="Cursor opacity" value={$settings.output.outputCursorOpacity ?? 0.85}
        oninput={(e) => setOutput({ outputCursorOpacity: +e.currentTarget.value })} />
    </SettingsRow>
  {/if}
</SettingsCard>
