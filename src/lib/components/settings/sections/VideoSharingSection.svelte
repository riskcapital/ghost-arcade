<script lang="ts">
  /**
   * Sending the output to other software: Syphon (macOS) or Spout (Windows)
   * on this computer, and NDI over the network. Texture sharing used to sit
   * under Render quality; NDI had a page of its own with no settings on it.
   */
  import { onMount } from 'svelte';
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { getTextureShareLabel, isDesktopApp, invoke, getNdiBridge } from '$lib/bridge';
  import { settings, type OutputSettings } from '../../../stores/settings';
  import { leftSidebarTab } from '../../../stores/uiState';

  const tsLabel = getTextureShareLabel();

  const spoutResolutions: { value: OutputSettings['spoutResolution']; label: string }[] = [
    { value: 'match', label: 'Match canvas' },
    { value: 'output', label: 'Match output display' },
    { value: '720p', label: '1280×720 (720p)' },
    { value: '1080p', label: '1920×1080 (1080p)' },
    { value: 'WXGA', label: '1280×800 (WXGA)' },
    { value: 'WUXGA', label: '1920×1200 (WUXGA)' },
    { value: '4K', label: '3840×2160 (4K)' },
    { value: 'custom', label: 'Custom…' },
  ];

  // The output display's size, for the "Match output display" choice.
  let detectedOutputRes = $state<{ width: number; height: number } | null>(null);
  onMount(() => {
    if (!isDesktopApp) return;
    void invoke<Array<{ isPrimary?: boolean; width: number; height: number }>>('get_displays')
      .then((displays) => {
        const target = displays?.find((d) => !d.isPrimary) ?? displays?.find((d) => d.isPrimary);
        if (target) detectedOutputRes = { width: target.width, height: target.height };
      })
      .catch(() => {});
  });

  function setCustom(part: 'customWidth' | 'customHeight', value: string, fallback: number) {
    settings.update((s) => ({ ...s, output: { ...s.output, [part]: parseInt(value) || fallback } }));
  }

  // ── NDI ───────────────────────────────────────────────────────────────
  type NdiStatus = { available?: boolean; active?: boolean; name?: string; fps?: number; reason?: string; lastError?: string };
  let ndi = $state<NdiStatus>({});
  let ndiChecking = $state(true);
  let alive = true;
  async function refreshNdi() {
    ndiChecking = true;
    try {
      const bridge = getNdiBridge();
      const result = bridge?.outputStatus
        ? await bridge.outputStatus()
        : { available: false, reason: 'NDI output needs the desktop app with the optional NDI runtime.' };
      if (alive) ndi = result ?? { available: false, reason: 'NDI output status is unavailable.' };
    } catch (error) {
      if (alive) ndi = { available: false, reason: error instanceof Error ? error.message : String(error) };
    } finally {
      if (alive) ndiChecking = false;
    }
  }
  onMount(() => { void refreshNdi(); return () => { alive = false; }; });

  function openScreens() {
    leftSidebarTab.set('screens');
    window.dispatchEvent(new CustomEvent('close-settings'));
  }
</script>

<SettingsCard title="{tsLabel} texture sharing" anchor="texture-share"
  hintText="Share the output as a GPU texture with other apps on this computer, such as OBS, Resolume or MadMapper.">
  <SettingsRow title="{tsLabel} output" anchor="spout">
    {#snippet hint()}
      {#if $settings.output.spoutEnabled}
        Shared as <strong translate="no">{$settings.output.spoutName}</strong>.
      {:else}
        Off.
      {/if}
    {/snippet}
    <SettingsToggle ariaLabel="{tsLabel} output" checked={$settings.output.spoutEnabled} onchange={(v) => settings.setSpoutEnabled(v)} />
  </SettingsRow>
  {#if $settings.output.spoutEnabled}
    <SettingsRow title="Sender name" sub forId="spout-name" hintText="What {tsLabel} receivers list this app as.">
      <input id="spout-name" type="text" class="text-input" value={$settings.output.spoutName}
        onchange={(e) => settings.setSpoutName(e.currentTarget.value)} placeholder="ghostArcade" />
    </SettingsRow>
    <SettingsRow title="Resolution" sub forId="spout-resolution">
      {#snippet hint()}
        {#if $settings.output.spoutResolution === 'output' && detectedOutputRes}
          Detected {detectedOutputRes.width}×{detectedOutputRes.height}.
        {:else}
          Size of the shared texture.
        {/if}
      {/snippet}
      <select id="spout-resolution" value={$settings.output.spoutResolution}
        onchange={(e) => settings.setSpoutResolution(e.currentTarget.value as OutputSettings['spoutResolution'])}>
        {#each spoutResolutions as opt}
          <option value={opt.value}>{opt.value === 'output' && detectedOutputRes
            ? `Match output (${detectedOutputRes.width}×${detectedOutputRes.height})`
            : opt.label}</option>
        {/each}
      </select>
    </SettingsRow>
    {#if $settings.output.spoutResolution === 'custom'}
      <SettingsRow title="Custom size" sub>
        <div class="custom-res-inputs">
          <input type="number" class="text-input small-input" min="128" max="7680" aria-label="Width" value={$settings.output.customWidth}
            onchange={(e) => setCustom('customWidth', e.currentTarget.value, 1920)} />
          <span>×</span>
          <input type="number" class="text-input small-input" min="128" max="7680" aria-label="Height" value={$settings.output.customHeight}
            onchange={(e) => setCustom('customHeight', e.currentTarget.value, 1080)} />
        </div>
      </SettingsRow>
    {/if}
  {/if}
</SettingsCard>

<SettingsCard title="NDI" anchor="ndi" hintText="Send the output to other computers on the network. Each NDI sender is a Screen.">
  {#snippet actions()}
    <button class="text-btn" onclick={refreshNdi} disabled={ndiChecking}>Check again</button>
  {/snippet}
  <SettingsRow title="NDI output" anchor="ndi-status">
    {#snippet badge()}
      <span class="gs-pill" class:ok={ndi.active} class:warn={!ndiChecking && !ndi.available}>
        {ndiChecking ? 'Checking' : ndi.active ? 'Sending' : ndi.available ? 'Ready' : 'Unavailable'}
      </span>
    {/snippet}
    {#snippet hint()}
      {#if ndi.active}
        Sender <strong translate="no">{ndi.name}</strong>{ndi.fps ? ` · up to ${ndi.fps} fps` : ''}.
      {:else if !ndiChecking && ndi.reason}
        {ndi.reason}
      {:else if ndi.available}
        Ready. Add a sender in the Screens tab.
      {/if}
      {#if ndi.lastError}<br /><span class="gs-text-warn">{ndi.lastError}</span>{/if}
    {/snippet}
  </SettingsRow>
  <SettingsRow title="Add an NDI sender" anchor="ndi-sender"
    hintText="In Mapping, open Screens, add or pick a Screen, set Send to Sender and Transport to NDI, and name it. The receiving app lists that name. NDI sends the full composition; a Screen's crop and warp are not applied.">
    <button class="secondary-btn" onclick={openScreens}>Open Screens</button>
  </SettingsRow>
</SettingsCard>
