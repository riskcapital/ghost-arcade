<script lang="ts">
  /**
   * The app itself: updates, the render engine's health, the error log, and
   * resetting preferences. The log was a drawer in the dialog's footer and
   * the reset a one-click button beside Done; both live here now.
   */
  import { onMount } from 'svelte';
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsConfirmBtn from '../SettingsConfirmBtn.svelte';
  import { openExternalUrl, isElectron, isDesktopApp } from '$lib/bridge';
  import { settings, NATIVE_ENGINE_ONLY } from '../../../stores/settings';
  import { updateInfo } from '../../../stores/updateChecker';
  import { updateModalOpen } from '../../../stores/uiState';
  import { checkForUpdate, getCachedVersionResult, type VersionCheckResult } from '../../../utils/versionCheck';
  import { codeUpdate, refreshCodeUpdate, revertCodeUpdate } from '../../../stores/codeUpdate';
  import { nativeRendererMainDriverGateChecks, nativeRendererModeLabel, nativeRendererRuntime } from '../../../stores/nativeRenderer';
  import { getErrorLog, clearErrorLog, type ErrorEntry } from '../../../utils/errorReporter';
  import { openLogFolder, DEBUG_LOG_NAME } from '../../../utils/logFolder';

  const appVersion: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '?';

  // ── Updates ───────────────────────────────────────────────────────────
  // The cached result shows the last-known state at once; a non-forced
  // check fills in when there is none. Check for updates forces one.
  let versionInfo = $state<VersionCheckResult | null>(getCachedVersionResult());
  let checking = $state(false);
  let codeReverted = $state(false);

  onMount(() => {
    if (!versionInfo) checkForUpdate({ force: false }).then((r) => { versionInfo = r; }).catch(() => {});
    if (isElectron) void refreshCodeUpdate();
    errorLog = getErrorLog();
  });

  async function checkNow() {
    checking = true;
    try {
      versionInfo = await checkForUpdate({ force: true });
    } finally {
      checking = false;
    }
  }

  async function revertToBuiltinCode() {
    await revertCodeUpdate();
    codeReverted = true;
  }

  // ── Engine ────────────────────────────────────────────────────────────
  const runtime = $derived($nativeRendererRuntime);
  const gates = $derived(nativeRendererMainDriverGateChecks(runtime));

  // ── Logs ──────────────────────────────────────────────────────────────
  let errorLog = $state<ErrorEntry[]>([]);
  let copied = $state(false);
  function copyLog() {
    void navigator.clipboard?.writeText(JSON.stringify(errorLog, null, 2));
    copied = true;
    setTimeout(() => { copied = false; }, 1500);
  }

  // ── Reset ─────────────────────────────────────────────────────────────
  let resetDone = $state('');
  function resetPreferences(clearAiKeys: boolean) {
    settings.resetPreferences({ clearAiKeys });
    resetDone = clearAiKeys ? 'Preferences and AI keys reset.' : 'Preferences reset. AI keys kept.';
  }
</script>

<SettingsCard title="Updates" anchor="updates">
  {#if $updateInfo.available}
    <SettingsRow title="Ghost Arcade Pro {$updateInfo.latestVersion} is available" anchor="update-available"
      hintText="You have v{$updateInfo.currentVersion}.">
      {#snippet badge()}<span class="gs-pill info">New</span>{/snippet}
      <button class="primary-btn" onclick={() => updateModalOpen.set(true)}>See what's new</button>
    </SettingsRow>
  {/if}
  <SettingsRow title="Version" anchor="version">
    {#snippet hint()}
      Running v{appVersion}.
      {#if versionInfo?.error}
        Last check failed: {versionInfo.error}.
      {:else if versionInfo?.hasUpdate && versionInfo.latest}
        <strong class="accent-text">{versionInfo.latest}</strong> is available; open the download page to install it.
      {:else if versionInfo?.latest && !versionInfo.hasUpdate}
        You're on the latest release.
      {/if}
    {/snippet}
    <div class="button-group">
      {#if versionInfo?.hasUpdate && versionInfo.releaseUrl}
        <button class="text-btn" onclick={() => openExternalUrl(versionInfo?.releaseUrl || '')}>Download page ↗</button>
      {/if}
      <button class="secondary-btn" onclick={checkNow} disabled={checking}>{checking ? 'Checking…' : 'Check for updates'}</button>
    </div>
  </SettingsRow>
  {#if $codeUpdate?.enabled}
    <SettingsRow title="App code" anchor="app-code">
      {#snippet hint()}
        {#if $codeUpdate.source === 'update'}
          Running code update v{$codeUpdate.codeVersion} on app v{$codeUpdate.builtinVersion}.
        {:else}
          Running the built-in code (v{$codeUpdate.builtinVersion}).
        {/if}
        {#if codeReverted}
          The built-in code loads the next time the app opens.
        {:else if $codeUpdate.pending}
          Update v{$codeUpdate.pending} is installed and starts the next time the app opens.
        {/if}
        {#if $codeUpdate.rolledBack}
          Update v{$codeUpdate.rolledBack.from} did not start, so the app went back to its earlier code.
        {/if}
        {#if $codeUpdate.lastError}
          {$codeUpdate.lastError}
        {/if}
      {/snippet}
      {#if ($codeUpdate.source === 'update' || $codeUpdate.pending) && !codeReverted}
        <SettingsConfirmBtn buttonText="Revert to built-in" questionText="Use the built-in code from the next launch?"
          confirmText="Revert" onconfirm={revertToBuiltinCode} />
      {/if}
    </SettingsRow>
  {/if}
</SettingsCard>

<SettingsCard title="Engine health" anchor="engine-health">
  <SettingsRow title="Render engine" anchor="engine-runtime">
    {#snippet badge()}
      <span class="gs-pill" class:ok={runtime.fullV2Ready} class:warn={!runtime.fullV2Ready}>
        {runtime.fullV2Ready ? 'Ready' : nativeRendererModeLabel(runtime.driverMode)}
      </span>
    {/snippet}
    {#snippet hint()}
      {nativeRendererModeLabel(runtime.driverMode)} · {runtime.backend ?? 'offline'}{#if runtime.adapterName} · <span translate="no">{runtime.adapterName}</span>{/if}
      {#if NATIVE_ENGINE_ONLY && isDesktopApp}
        <br />The native engine drives the preview, the outputs and recording.
      {/if}
    {/snippet}
  </SettingsRow>
  <details class="gs-details">
    <summary>Details</summary>
    <div class="setting-row stacked native-runtime-row">
      <div class="setting-label">
        <span class="label-hint native-runtime-detail">
          Graphs {runtime.nativeGraphSourceFrameLayers} layer{runtime.nativeGraphSourceFrameLayers === 1 ? '' : 's'}
          / {runtime.computeGraphRuns} run{runtime.computeGraphRuns === 1 ? '' : 's'}
          {#if runtime.nativeGraphRouteFailures > 0}
            <br />
            <span class="native-runtime-warning">
              Native graph misses: {runtime.nativeGraphRouteFailures}
              {#if runtime.nativeGraphRouteSuppressedFailures > 0}({runtime.nativeGraphRouteSuppressedFailures} suppressed){/if}
              {#if runtime.nativeGraphRouteLastFailure}· {runtime.nativeGraphRouteLastFailure}{/if}
            </span>
          {:else if runtime.nativeGraphSourceFrames}
            <br />Native graph routing clean.
          {/if}
          <br />
          Native effect passes {runtime.nativeEffectCoverageNative}/{runtime.nativeEffectCoverageTotal}
          {#if runtime.nativeEffectCoverageMissing > 0}· {runtime.nativeEffectCoverageMissing} pass-eligible not native yet{/if}
          {#if runtime.nativeBlockedLayerCount > 0}
            <br />
            <span class="native-runtime-warning">
              Native inventory blocked: {runtime.nativeBlockedLayerCount} layer{runtime.nativeBlockedLayerCount === 1 ? '' : 's'}
              ({runtime.nativeBlockedEffectLayerCount} effect, {runtime.nativeBlockedSourceLayerCount} source)
              {#if runtime.nativeBlockedLayerLastReason}· {runtime.nativeBlockedLayerLastReason}{/if}
            </span>
          {/if}
        </span>
      </div>
    </div>
    <div class="native-runtime-gates" aria-label="Native renderer main-driver readiness gates">
      {#each gates as gate (gate.id)}
        <div class:ok={gate.ok} class:warn={!gate.ok} class="native-runtime-gate" title={gate.detail}>
          <span class="native-runtime-gate-state">{gate.ok ? 'OK' : 'Wait'}</span>
          <span class="native-runtime-gate-label">{gate.label}</span>
        </div>
      {/each}
    </div>
    {#if !runtime.fullV2Ready && runtime.blockers.length > 0}
      <div class="native-runtime-blockers">
        Waiting on {runtime.blockers.slice(0, 3).join(' · ')}
        {#if runtime.blockers.length > 3}· +{runtime.blockers.length - 3} more{/if}
      </div>
    {/if}
  </details>
</SettingsCard>

<SettingsCard title="Diagnostics and logs" anchor="logs">
  {#snippet actions()}
    {#if isDesktopApp}
      <button class="text-btn" onclick={() => void openLogFolder()} title="Shows {DEBUG_LOG_NAME}. The last three launches are kept.">Open log folder</button>
    {/if}
  {/snippet}
  <SettingsRow title="Captured errors" anchor="error-log"
    hintText={errorLog.length === 0 ? 'No errors captured in this session.' : `${errorLog.length} captured error${errorLog.length === 1 ? '' : 's'}. Copy them into a bug report.`}>
    {#if errorLog.length > 0}
      <div class="button-group">
        <button class="text-btn" onclick={() => { clearErrorLog(); errorLog = []; }}>Clear</button>
        <button class="secondary-btn" onclick={copyLog}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    {/if}
  </SettingsRow>
  {#if errorLog.length > 0}
    <div class="error-log">
      {#each errorLog.slice().reverse() as entry}
        <div class="error-entry">
          <span class="error-time">{entry.timestamp.slice(0, 19).replace('T', ' ')}</span>
          <span class="error-msg">{entry.message}</span>
          {#if entry.source}<span class="error-source">{entry.source}</span>{/if}
        </div>
      {/each}
    </div>
  {/if}
</SettingsCard>

<SettingsCard title="Reset" anchor="reset" danger
  hintText="Puts this computer's preferences back to their defaults: output, recording, performance, editor and AI provider choices. The open project, theme, language, MIDI mappings, OSC and keyboard bindings are not touched.">
  <SettingsRow title="Reset preferences" anchor="reset-preferences" hintText="Keeps your AI keys.">
    <SettingsConfirmBtn danger buttonText="Reset preferences…" questionText="Reset preferences?" confirmText="Reset"
      onconfirm={() => resetPreferences(false)} />
  </SettingsRow>
  <SettingsRow title="Reset preferences and AI keys" anchor="factory-reset" hintText="Also clears the Claude, Gemini and Luma keys. They cannot be recovered.">
    <SettingsConfirmBtn danger buttonText="Reset everything…" questionText="Clear the AI keys too?" confirmText="Reset and clear keys"
      onconfirm={() => resetPreferences(true)} />
  </SettingsRow>
  {#if resetDone}
    <SettingsRow>{#snippet hint()}<span role="status">{resetDone}</span>{/snippet}</SettingsRow>
  {/if}
</SettingsCard>
