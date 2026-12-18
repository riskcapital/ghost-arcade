<script lang="ts" module>
  import type { DecodeCapabilityRow as Row } from '../../../video/decodeCapabilities';
  /** The decode check is slow; one per session is enough. */
  let cachedDecodeRows: Row[] | null = null;
</script>

<script lang="ts">
  /**
   * The render core's own knobs (shader scale, the instrument budget, video
   * memory, frame rate) and the clips in this project that may not play
   * smoothly. The browser renderer's knobs (fluid scale, editor and VJ
   * preview caps, the output stream encoder) had nothing to act on in the
   * desktop app and are gone; their stored values are kept.
   */
  import { onMount } from 'svelte';
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import { isDesktopApp, openExternalUrl } from '$lib/bridge';
  import { settings, type ShaderQualityMode, type GpuInstrumentQualityMode, type AppSettings } from '../../../stores/settings';
  import { getNativeRendererStatus } from '../../../api/native-renderer';
  import { nativeRendererRuntime } from '../../../stores/nativeRenderer';
  import { checkDecodeCapabilities, type DecodeCapabilityRow } from '../../../video/decodeCapabilities';
  import { decodeBadge, videoDecodeHealth } from '../../../video/videoDecodeHealth';
  import { convertForSmoothPlayback } from '../../../video/playbackConversionFlow';

  /*
   * The labels state the scale the native core renders at. Its tiers are
   * 1.0 / 0.90 / 0.72 / 0.56, so the percentages are those, not round numbers.
   */
  const shaderQualityModes: { value: ShaderQualityMode; label: string }[] = [
    { value: 'full', label: 'Native (100%)' },
    { value: 'high', label: 'Ultra (90%)' },
    { value: 'medium', label: 'Balanced (72%)' },
    { value: 'low', label: 'Performance (56%)' },
  ];
  const gpuInstrumentQualityModes: { value: GpuInstrumentQualityMode; label: string }[] = [
    { value: 'auto', label: 'Auto' },
    { value: 'low', label: 'Performance' },
    { value: 'balanced', label: 'Balanced' },
    { value: 'high', label: 'High' },
    { value: 'ultra', label: 'Ultra' },
  ];

  // Automatic video memory is a quarter of the GPU's memory (512 MB to
  // 8 GB); the core reports the GPU's memory so the menu can say what that
  // comes to here.
  const videoMemoryChoices = [1024, 2048, 4096, 8192, 16384];
  let gpuMemoryMb = $state(0);
  const autoVideoMemoryMb = $derived(gpuMemoryMb > 0 ? Math.min(8192, Math.max(512, Math.round(gpuMemoryMb / 4))) : 0);
  const formatMemory = (mb: number) => mb >= 1024 ? `${+(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${mb} MB`;

  // Video decoding as the render core sees it: one short clip per format.
  let decodeRows = $state<DecodeCapabilityRow[] | null>(cachedDecodeRows);
  let decodeChecking = $state(false);
  let decodeError = $state('');
  async function runDecodeCheck() {
    if (decodeChecking) return;
    decodeChecking = true;
    decodeError = '';
    try {
      decodeRows = await checkDecodeCapabilities();
      cachedDecodeRows = decodeRows;
    } catch (error) {
      decodeError = error instanceof Error ? error.message : String(error);
    } finally {
      decodeChecking = false;
    }
  }

  onMount(() => {
    if (!isDesktopApp) return;
    void getNativeRendererStatus()
      .then((status) => { gpuMemoryMb = Number(status?.gpu_memory_mb) || 0; })
      .catch(() => {});
    if (!decodeRows) void runDecodeCheck();
  });

  const slowProjectVideos = $derived(Object.entries($videoDecodeHealth)
    .map(([path, health]) => ({ path, health, badge: decodeBadge(health) }))
    .filter((entry) => !!entry.badge));

  // While Auto is on, the scale the last 3D layer actually rendered at.
  const liveScale = $derived.by(() => {
    const t = $nativeRendererRuntime.frameProfile?.telemetry;
    return t && t.output_width > 0 ? Math.round((t.render_width / t.output_width) * 100) : null;
  });

  function setPerformance(patch: Partial<AppSettings['performance']>) {
    settings.update((s) => ({ ...s, performance: { ...s.performance, ...patch } }));
  }
</script>

<SettingsCard title="Render quality" anchor="render-quality">
  {#snippet actions()}
    <button class="text-btn" onclick={() => openExternalUrl('https://ghostarcade.live/docs/performance')}>Performance guide ↗</button>
  {/snippet}
  <SettingsRow title="Shader quality" forId="shader-quality" anchor="shader-quality"
    hintText="Render resolution for shader layers. Native renders at output size; lower tiers render smaller and scale up.">
    <select id="shader-quality" value={$settings.ui.shaderQuality}
      onchange={(e) => settings.setShaderQuality(e.currentTarget.value as ShaderQualityMode)}>
      {#each shaderQualityModes as mode}
        <option value={mode.value}>{mode.label}</option>
      {/each}
    </select>
  </SettingsRow>
  <SettingsRow title="GPU instrument budget" forId="gpu-instrument" anchor="gpu-budget"
    hintText="Caps the expensive parts of shaders: particles, volume grids, emitters and ray steps. Auto adapts live; the fixed modes stay steady.">
    <select id="gpu-instrument" value={$settings.performance.gpuInstrumentQuality ?? 'auto'}
      onchange={(e) => settings.setGpuInstrumentQuality(e.currentTarget.value as GpuInstrumentQualityMode)}>
      {#each gpuInstrumentQualityModes as mode}
        <option value={mode.value}>{mode.label}</option>
      {/each}
    </select>
  </SettingsRow>
  <SettingsRow title="Render resolution" forId="forge-resolution" anchor="render-resolution">
    {#snippet hint()}
      How large 3D layers render live. Auto renders smaller above 1080p and steps down while the GPU is over budget, then sharpens back to the output; Full always renders at native size. Exports always render at native size.
      {#if ($settings.performance.forgeRenderResolution ?? 'auto') === 'auto' && liveScale !== null}<b>Rendering at {liveScale}% now.</b>{/if}
    {/snippet}
    <select id="forge-resolution" value={$settings.performance.forgeRenderResolution ?? 'auto'}
      onchange={(e) => settings.setForgeRenderResolution(e.currentTarget.value as 'auto' | 'full')}>
      <option value="auto">Auto (recommended)</option>
      <option value="full">Full resolution</option>
    </select>
  </SettingsRow>
  <SettingsRow title="Output frame rate" forId="output-fps" anchor="frame-rate"
    hintText="How often the engine draws the show: the outputs, Screens, sharing and the editor preview. 30 is the projector standard and half the GPU work of 60.">
    <select id="output-fps" value={String($settings.performance.outputFrameRate)}
      onchange={(e) => setPerformance({ outputFrameRate: parseInt(e.currentTarget.value) as 60 | 30 | 24 })}>
      <option value="60">60 fps</option>
      <option value="30">30 fps</option>
      <option value="24">24 fps</option>
    </select>
  </SettingsRow>
  {#if isDesktopApp}
    <SettingsRow title="Video memory" forId="video-memory" anchor="video-memory"
      hintText="Memory the playing videos' frames may use. Automatic takes a quarter of this GPU's memory{gpuMemoryMb ? ` (${formatMemory(gpuMemoryMb)}), ${formatMemory(autoVideoMemoryMb)} here` : ''}. Raise it if many videos playing at once stutter; lower it if other apps need the memory.">
      <select id="video-memory" value={String($settings.performance.videoMemoryMb ?? 0)}
        onchange={(e) => settings.setVideoMemoryMb(Number(e.currentTarget.value))}>
        <option value="0">Automatic{autoVideoMemoryMb ? ` (${formatMemory(autoVideoMemoryMb)})` : ''}</option>
        {#each videoMemoryChoices as mb}
          <option value={String(mb)}>{formatMemory(mb)}</option>
        {/each}
      </select>
    </SettingsRow>
  {/if}
</SettingsCard>

<SettingsCard title="Media health" anchor="media-health"
  hintText="Hardware formats play smoothly, in reverse too. Software formats use the CPU and may lag with several layers.">
  {#snippet actions()}
    {#if isDesktopApp && (decodeRows || decodeError)}
      <button class="text-btn" onclick={() => { decodeRows = null; void runDecodeCheck(); }} disabled={decodeChecking}>Check again</button>
    {/if}
  {/snippet}
  <SettingsRow title="Clips that may lag" anchor="lagging-clips">
    {#snippet hint()}
      {#if slowProjectVideos.length === 0}
        None in this project.
      {:else}
        Convert them with File › Video converter › <strong>Playback</strong>, or here.
      {/if}
    {/snippet}
    {#snippet badge()}
      {#if slowProjectVideos.length}<span class="gs-pill warn">{slowProjectVideos.length}</span>{/if}
    {/snippet}
  </SettingsRow>
  {#each slowProjectVideos as entry (entry.path)}
    <div class="setting-row sub-row gs-file-row">
      <div class="setting-label">
        <span class="label-text file-name" translate="no" title={entry.path}>{entry.path.split(/[\\/]/).pop()}</span>
        <span class="label-hint">{entry.badge?.title}</span>
      </div>
      {#if entry.badge?.canConvert}
        <button class="secondary-btn" onclick={() => void convertForSmoothPlayback(entry.path)}>Convert for smooth playback</button>
      {/if}
    </div>
  {/each}
  <SettingsRow title="Hardware decoding" anchor="decode-table" stacked>
    {#snippet hint()}
      {#if !isDesktopApp}
        Checked in the desktop app.
      {:else if decodeChecking && !decodeRows}
        Checking which formats this computer decodes in hardware…
      {:else if decodeError}
        Could not check video decoding: {decodeError}
      {:else if !decodeRows}
        Not checked yet.
      {/if}
    {/snippet}
    {#if decodeRows}
      <table class="decode-table">
        <tbody>
          {#each decodeRows as row (row.id)}
            <tr>
              <th scope="row">{row.label}</th>
              <td class="decode-state {row.state}">{row.verdict}</td>
              <td class="decode-reason">{row.reason}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </SettingsRow>
</SettingsCard>
