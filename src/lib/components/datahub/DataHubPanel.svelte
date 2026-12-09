<script lang="ts">
  /**
   * Data: live feeds (weather, sun and moon, quakes, space weather, REST,
   * WebSocket, SSE, MQTT, a watched file) turned into 0..1 signals named
   * `data:<feed>.<field>`, and into the dataTex0 / dataTex1 textures shaders
   * read. The feeds run in a worker process in main (electron/datahub); this
   * panel edits their list and shows what they deliver.
   *
   * Opens over the app like Settings: from Settings → Controls & Sync → Data
   * Feeds, or with the `open-datahub` window event (openDataHubPanel()).
   */
  import { onMount } from 'svelte';
  import { getRawElectronApi, isElectron } from '../../bridge';
  import {
    OPEN_DATAHUB_EVENT,
    dataHubEvents,
    dataHubLayout,
    dataHubPanelOpen,
    dataHubStatus,
    getDataHistory,
    getDataHubState,
    listDataConnectors,
    onDataHubFrame,
    listDataSecrets,
    pickDataFile,
    setDataFeeds,
    setDataSecret,
    startDataHubStore,
    starterFeeds,
    testDataFeed,
  } from '../../datahub/store';
  import type {
    DataConnectorInfo,
    DataCurve,
    DataFeedSpec,
    DataFeedStatus,
    DataFieldOptions,
    DataHubState,
    DataSignalInfo,
    DataSmoothing,
    DataTrigger,
  } from '../../datahub/types';
  import {
    DECLARED,
    LOCATED,
    SOURCE_NAMES,
    STREAMED,
    feedCadence,
    feedLocation,
    fieldDomain,
    fieldsToLines,
    formatAgo,
    formatClock,
    formatDuration,
    formatNumber,
    formatRaw,
    linesToFields,
    newFeed,
    pollChoices,
    polyline,
    rangeText,
    responseSeconds,
    shaderRead,
    smoothingOf,
    smoothingText,
    stateText,
    stateTone,
    stepResponse,
    withLocation,
  } from '../../datahub/panel';

  const DEFAULT_LOCATION = { lat: 51.5074, lon: -0.1278 };
  const STALE_CHOICES = [0, 300000, 900000, 1800000, 3600000, 10800000];
  const COOLDOWN_CHOICES = [0, 5000, 30000, 60000, 300000, 1800000];
  const CURVES: Array<[DataCurve, string]> = [['linear', 'Linear'], ['sqrt', 'Sqrt'], ['square', 'Square'], ['log', 'Log'], ['smooth', 'Smooth']];

  let open = $derived($dataHubPanelOpen);

  let connectors = $state<DataConnectorInfo[]>([]);
  let feeds = $state<DataFeedSpec[]>([]);
  let feedsOn = $state(true);
  let hub = $state<DataHubState | null>(null);
  let loaded = $state(false);
  let loadError = $state<string | null>(null);
  let saveError = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  let selectedField = $state<string | null>(null);
  let now = $state(Date.now());
  let uploadsPerSec = $state(0);
  let addOpen = $state(false);
  let locationOpen = $state(false);
  let locationDraft = $state({ lat: '', lon: '' });
  let fieldsDraft = $state('');
  let fieldsErrors = $state<string[]>([]);
  let testing = $state(false);
  let testResult = $state<{ ok: boolean; text: string } | null>(null);
  let history = $state.raw<Record<string, number[]>>({});

  /** Latest conditioned values, raw readings and trigger times, by signal index. */
  let live = $state.raw<{ values: number[]; raw: number[]; trigAt: number[] }>({ values: [], raw: [], trigAt: [] });

  const statusById = $derived(new Map<string, DataFeedStatus>($dataHubStatus.map((s) => [s.id, s])));
  const connectorByType = $derived(new Map(connectors.map((c) => [c.type, c])));
  const selectedFeed = $derived(feeds.find((f) => f.id === selectedId) ?? null);
  const selectedStatus = $derived(selectedFeed ? statusById.get(selectedFeed.id) : undefined);
  const selectedConnector = $derived(selectedFeed ? connectorByType.get(selectedFeed.type) : undefined);
  const feedSignals = $derived(selectedFeed ? $dataHubLayout.signals.filter((s) => s.feed === selectedFeed.id) : []);
  const tableRows = $derived(new Set($dataHubLayout.signals.filter((s) => s.row >= 0).map((s) => s.row)).size);
  const signalCount = $derived($dataHubLayout.signals.length);
  const selectedSignal = $derived<DataSignalInfo | null>(feedSignals.find((s) => s.field === selectedField) ?? feedSignals[0] ?? null);
  const fieldOptions = $derived<DataFieldOptions | undefined>(selectedFeed && selectedSignal ? selectedFeed.fields?.[selectedSignal.field] : undefined);
  const fieldDefault = $derived(selectedConnector?.fields.find((f) => f.key === selectedSignal?.field)?.domain ?? null);
  const domain = $derived(fieldDomain(fieldOptions, fieldDefault));
  const smoothing = $derived(smoothingOf(fieldOptions));
  const trigger = $derived<DataTrigger | null>(fieldOptions?.trigger ?? null);
  const response = $derived(stepResponse(smoothing, responseSeconds(smoothing), 150));
  const location = $derived(feedLocation(feeds));
  const cachedTotal = $derived($dataHubStatus.reduce((sum, s) => sum + (s.cached || 0), 0));
  const feedRow = $derived(new Map($dataHubLayout.signals.map((s) => [s.feed, s.row])));

  function rowOf(feedId: string): number {
    return feedRow.get(feedId) ?? -1;
  }

  // ── Loading and saving ──────────────────────────────────────────────

  async function load() {
    loadError = null;
    try {
      const [list, state] = await Promise.all([listDataConnectors(), getDataHubState()]);
      connectors = list ?? [];
      hub = state;
      feeds = state?.config ?? [];
      feedsOn = state?.enabled !== false;
      if (!selectedId || !feeds.some((f) => f.id === selectedId)) selectedId = feeds[0]?.id ?? null;
      loaded = true;
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    }
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  function save(next: DataFeedSpec[], delay = 350) {
    feeds = next;
    saveError = null;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      setDataFeeds($state.snapshot(feeds) as DataFeedSpec[], feedsOn).catch((err) => {
        saveError = err instanceof Error ? err.message : String(err);
      });
    }, delay);
  }

  function updateFeed(id: string, patch: Partial<DataFeedSpec>) {
    save(feeds.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }

  function updateConfig(id: string, patch: Record<string, unknown>) {
    const feed = feeds.find((f) => f.id === id);
    if (feed) updateFeed(id, { config: { ...feed.config, ...patch } });
  }

  function updateField(patch: Partial<DataFieldOptions>) {
    if (!selectedFeed || !selectedSignal) return;
    const fields = { ...(selectedFeed.fields ?? {}) };
    fields[selectedSignal.field] = { ...(fields[selectedSignal.field] ?? {}), ...patch };
    updateFeed(selectedFeed.id, { fields });
  }

  function setSmoothing(patch: Partial<DataSmoothing>) {
    updateField({ smoothing: { ...smoothing, ...patch } });
  }

  function setTrigger(patch: Partial<DataTrigger> | null) {
    if (patch === null) { updateField({ trigger: null }); return; }
    const base: DataTrigger = trigger ?? { mode: 'rise', threshold: 0.7, amount: 0.2, hysteresis: 0.05, cooldownMs: 30000 };
    updateField({ trigger: { ...base, ...patch } });
  }

  function toggleFeedsOn() {
    feedsOn = !feedsOn;
    save(feeds, 0);
  }

  function addFeed(info: DataConnectorInfo) {
    addOpen = false;
    const feed = newFeed(info, feeds, location ?? DEFAULT_LOCATION);
    save([...feeds, feed], 0);
    selectFeed(feed.id);
  }

  function addStarters() {
    const at = location ?? DEFAULT_LOCATION;
    const taken = new Set(feeds.map((f) => f.id));
    const next = [...feeds, ...starterFeeds(at.lat, at.lon).filter((f) => !taken.has(f.id))];
    save(next, 0);
    selectFeed(next[0]?.id ?? null);
  }

  function removeFeed(id: string) {
    const next = feeds.filter((f) => f.id !== id);
    save(next, 0);
    selectFeed(next[0]?.id ?? null);
  }

  function selectFeed(id: string | null) {
    selectedId = id;
    selectedField = null;
    testResult = null;
  }

  function openLocation() {
    const at = location ?? DEFAULT_LOCATION;
    locationDraft = { lat: String(at.lat), lon: String(at.lon) };
    locationOpen = !locationOpen;
  }

  function applyLocation() {
    const lat = Number(locationDraft.lat);
    const lon = Number(locationDraft.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      saveError = 'Latitude runs from −90 to 90 and longitude from −180 to 180.';
      return;
    }
    locationOpen = false;
    save(withLocation(feeds, lat, lon), 0);
  }

  // The field list of a generic feed, edited as `name = selector` lines.
  $effect(() => {
    const feed = selectedFeed;
    fieldsDraft = feed && DECLARED.has(feed.type) ? fieldsToLines(feed.type, feed.config.fields) : '';
    fieldsErrors = [];
  });

  function commitFields() {
    if (!selectedFeed) return;
    const { fields, errors } = linesToFields(selectedFeed.type, fieldsDraft);
    fieldsErrors = errors;
    if (!errors.length) updateConfig(selectedFeed.id, { fields });
  }

  async function chooseFile() {
    if (!selectedFeed) return;
    try {
      const path = await pickDataFile();
      if (path) updateConfig(selectedFeed.id, { path });
    } catch (err) {
      saveError = err instanceof Error ? err.message : String(err);
    }
  }

  async function testNow() {
    if (!selectedFeed) return;
    testing = true;
    testResult = null;
    try {
      const result = await testDataFeed($state.snapshot(selectedFeed) as DataFeedSpec);
      const units = new Map(feedSignals.map((s) => [s.field, s.unit]));
      const parts = Object.entries(result?.values ?? {}).map(([k, v]) => `${k} ${formatRaw(v, units.get(k) ?? '')}`);
      testResult = { ok: true, text: parts.length ? parts.join(' · ') : 'Answered, with no numbers in it' };
    } catch (err) {
      testResult = { ok: false, text: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) };
    } finally {
      testing = false;
    }
  }

  // ── Live values, stats and history while open ───────────────────────

  let pendingTable: { values: Float32Array; raw: Float32Array; trig: Uint8Array } | null = null;
  const trigAt: number[] = [];
  let frameRaf = 0;

  function onFrame(table: { values: Float32Array; raw: Float32Array; trig: Uint8Array }) {
    const t = performance.now();
    for (let i = 0; i < table.trig.length; i++) if (table.trig[i]) trigAt[i] = t;
    pendingTable = table;
    if (!frameRaf) frameRaf = requestAnimationFrame(flushFrame);
  }

  let lastFlush = 0;
  function flushFrame(t: number) {
    frameRaf = 0;
    // Twenty updates a second is plenty for meters and numbers.
    if (t - lastFlush < 50) { frameRaf = requestAnimationFrame(flushFrame); return; }
    lastFlush = t;
    if (!pendingTable) return;
    live = { values: Array.from(pendingTable.values), raw: Array.from(pendingTable.raw), trigAt: trigAt.slice() };
  }

  let lastUploads: { at: number; count: number } | null = null;
  async function pollState() {
    try {
      const state = await getDataHubState();
      hub = state;
      const count = state?.stats?.textureUploads ?? 0;
      const at = Date.now();
      if (lastUploads && at > lastUploads.at) uploadsPerSec = Math.max(0, ((count - lastUploads.count) * 1000) / (at - lastUploads.at));
      lastUploads = { at, count };
    } catch { /* the next poll tries again */ }
    now = Date.now();
  }

  async function loadHistory(feedId: string, fields: string[]) {
    const next: Record<string, number[]> = {};
    await Promise.all(fields.map(async (field) => {
      try {
        const points = await getDataHistory(feedId, field, 24);
        next[field] = (points ?? []).map(([, v]) => v).filter(Number.isFinite);
      } catch { next[field] = []; }
    }));
    if (selectedId === feedId) history = next;
  }

  $effect(() => {
    if (!open || !selectedFeed) return;
    const id = selectedFeed.id;
    const fields = feedSignals.map((s) => s.field);
    void loadHistory(id, fields);
    const timer = setInterval(() => void loadHistory(id, fields), 60000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (!open) return;
    void load();
    lastUploads = null;
    const stopFrames = onDataHubFrame(onFrame);
    const timer = setInterval(pollState, 1000);
    return () => {
      stopFrames();
      clearInterval(timer);
      if (frameRaf) cancelAnimationFrame(frameRaf);
      frameRaf = 0;
    };
  });

  onMount(() => {
    const stopStore = startDataHubStore();
    const openIt = () => dataHubPanelOpen.set(true);
    window.addEventListener(OPEN_DATAHUB_EVENT, openIt);
    return () => {
      window.removeEventListener(OPEN_DATAHUB_EVENT, openIt);
      stopStore();
      if (saveTimer) clearTimeout(saveTimer);
    };
  });

  function close() {
    addOpen = false;
    locationOpen = false;
    dataHubPanelOpen.set(false);
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open || e.key !== 'Escape') return;
    if (addOpen || locationOpen) { addOpen = false; locationOpen = false; }
    else close();
    e.preventDefault();
    e.stopPropagation();
  }

  // ── Small view helpers ──────────────────────────────────────────────

  const valueAt = (s: DataSignalInfo) => live.values[s.index] ?? 0;
  const rawAt = (s: DataSignalInfo) => live.raw[s.index] ?? NaN;
  const firing = (s: DataSignalInfo) => {
    const at = live.trigAt[s.index];
    return at !== undefined && performance.now() - at < 600;
  };
  const fieldRange = (feed: DataFeedSpec, s: DataSignalInfo) =>
    rangeText(fieldDomain(feed.fields?.[s.field], connectorByType.get(feed.type)?.fields.find((f) => f.key === s.field)?.domain ?? null));
  const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
  const tauToSlider = (ms: number) => Math.round((Math.log(Math.max(50, ms) / 50) / Math.log(2400)) * 1000);
  const sliderToTau = (p: number) => Math.round(50 * Math.pow(2400, p / 1000));
  const sourceLine = (feed: DataFeedSpec, status: DataFeedStatus | undefined) => {
    const parts = [SOURCE_NAMES[feed.type] ?? feed.type];
    if (connectorByType.get(feed.type)?.stub) return `${parts[0]} · not available yet`;
    if (feed.type === 'astro:sun-moon') parts.push('offline');
    parts.push(feedCadence(feed));
    if (status?.lastOkMs && feed.enabled !== false) parts.push(formatAgo(status.lastOkMs, now));
    return parts.join(' · ');
  };

  // Secrets: names only come back; values go straight to the keychain.
  let secretNames = $state<string[]>([]);
  let newSecretName = $state('');
  let newSecretValue = $state('');
  let secretError = $state('');
  async function refreshSecrets() {
    try { secretNames = await listDataSecrets(); } catch { secretNames = []; }
  }
  async function addSecret() {
    secretError = '';
    try {
      const result = await setDataSecret(newSecretName.trim(), newSecretValue);
      if (!result.ok) secretError = result.error || 'Could not save the secret';
      else if (!result.persisted) secretError = 'Saved for this session only (no keychain on this computer)';
      newSecretValue = '';
      newSecretName = '';
      await refreshSecrets();
    } catch (err) {
      secretError = err instanceof Error ? err.message : String(err);
    }
  }
  async function removeSecret(name: string) {
    await setDataSecret(name, '').catch(() => null);
    await refreshSecrets();
  }
  onMount(() => { void refreshSecrets(); });

  // The window's macOS buttons would sit on the panel's header: hide them
  // while it is open (Back closes it).
  $effect(() => {
    if (!open || !isElectron) return;
    const api = getRawElectronApi();
    void api?.invoke?.('set_window_buttons_visible', { visible: false })?.catch?.(() => {});
    return () => { void api?.invoke?.('set_window_buttons_visible', { visible: true })?.catch?.(() => {}); };
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="dh-overlay" role="dialog" aria-modal="true" aria-label="Data feeds" data-help-page="datahub">
    <header class="dh-top">
      <button class="dh-back" onclick={close} title="Back (Esc)" aria-label="Back">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        Back
      </button>
      <span class="dh-title">Data feeds</span>
      <span class="dh-meta">Live data for your layers and effects</span>
      <span class="dh-sep"></span>
      <div class="dh-anchor">
        <button class="dh-btn primary" onclick={() => { addOpen = !addOpen; locationOpen = false; }} aria-expanded={addOpen} disabled={!isElectron}>+ Add feed</button>
        {#if addOpen}
          <div class="dh-menu" role="menu">
            {#each connectors as c (c.type)}
              <button class="dh-menu-item" role="menuitem" disabled={c.stub} onclick={() => addFeed(c)}>
                <span>{c.label}</span>
                <span class="dh-menu-note">{c.stub ? 'not available yet' : c.offline ? 'offline' : c.dynamicFields ? 'your fields' : 'no key'}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <div class="dh-anchor">
        <button class="dh-btn ghost" onclick={() => { openLocation(); addOpen = false; }} aria-expanded={locationOpen} disabled={!isElectron}>
          Location <span class="dh-mono dh-dim">{location ? `${location.lat.toFixed(3)}, ${location.lon.toFixed(3)}` : 'not set'}</span>
        </button>
        {#if locationOpen}
          <div class="dh-menu dh-location">
            <div class="dh-eyebrow">Sun, moon and weather feeds</div>
            <div class="dh-pair">
              <input class="dh-field dh-mono" aria-label="Latitude" placeholder="Latitude" bind:value={locationDraft.lat} />
              <input class="dh-field dh-mono" aria-label="Longitude" placeholder="Longitude" bind:value={locationDraft.lon} />
            </div>
            <div class="dh-menu-actions">
              <button class="dh-btn ghost" onclick={() => (locationOpen = false)}>Cancel</button>
              <button class="dh-btn primary" onclick={applyLocation}>Apply</button>
            </div>
          </div>
        {/if}
      </div>
      <span class="dh-spacer"></span>
      {#if saveError}<span class="dh-meta dh-warn" title={saveError}>{saveError}</span>{/if}
      <span class="dh-meta">
        {feeds.length} feeds · {signalCount} signals · {hub?.running ? 'worker running' : 'worker stopped'}{#if hub?.running}{' · '}core {Math.round(uploadsPerSec)} uploads/s{/if}{#if (hub?.stats?.restarts ?? 0) > 0}{' · '}{hub?.stats.restarts} restarts{/if}
      </span>
      <span class="dh-sep"></span>
      <span class="dh-meta dh-strong">Feeds on</span>
      <button class="dh-toggle" class:on={feedsOn} role="switch" aria-checked={feedsOn} aria-label="Feeds on" onclick={toggleFeedsOn} disabled={!isElectron}></button>
      <button class="dh-close" onclick={close} aria-label="Close data feeds" title="Close (Esc)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </header>

    {#if !isElectron}
      <div class="dh-empty"><p>Data feeds run in the desktop app.</p></div>
    {:else if loadError}
      <div class="dh-empty"><p>The data feeds could not load: {loadError}</p><button class="dh-btn" onclick={load}>Try again</button></div>
    {:else}
    <div class="dh-main">
      <!-- Feeds -->
      <aside class="dh-col">
        <div class="dh-sechead"><span class="dh-eyebrow">Feeds</span></div>
        {#each feeds as feed (feed.id)}
          {@const status = statusById.get(feed.id)}
          {@const on = feedsOn && feed.enabled !== false}
          {@const tone = stateTone(status?.state, on)}
          {@const row = rowOf(feed.id)}
          <button class="dh-feed" class:sel={feed.id === selectedId} onclick={() => selectFeed(feed.id)}>
            <span class="dh-dot {tone}"></span>
            <span class="dh-feed-text">
              <span class="dh-name">{feed.label || feed.id}</span>
              <span class="dh-sub">{sourceLine(feed, status)}</span>
            </span>
            {#if !on}
              <span class="dh-tag dim">OFF</span>
            {:else if status?.state === 'replay'}
              <span class="dh-tag amber">REPLAY</span>
            {:else if status?.state === 'stale'}
              <span class="dh-tag amber">OFFLINE</span>
            {:else}
              <span class="dh-tag dim dh-mono">{row >= 0 ? row : '–'}</span>
            {/if}
            {#if on && status?.warning}
              <span class="dh-feed-warn">{status.warning}</span>
            {:else if on && status?.state === 'error' && status.error}
              <span class="dh-feed-warn">{status.error}</span>
            {/if}
          </button>
        {/each}
        {#if loaded && !feeds.length}
          <div class="dh-col-empty">
            <p>No feeds yet. The starter set is the sky (works offline), weather, earthquakes and space weather, none of which need a key.</p>
            <button class="dh-btn primary" onclick={addStarters}>Add the starter feeds</button>
          </div>
        {/if}

        <div class="dh-sechead dh-gap"><span class="dh-eyebrow">Secrets</span><span class="dh-meta">keychain</span></div>
        <div class="dh-secrets">
          {#each secretNames as name (name)}
            <div class="dh-secret">
              <span class="dh-mono">{'${secret:' + name + '}'}</span>
              <button class="dh-btn tiny" onclick={() => removeSecret(name)} title="Delete this secret">Delete</button>
            </div>
          {:else}
            <div class="dh-dim">API keys and logins live here, encrypted on this computer. Use one in a feed as {'${secret:name}'}.</div>
          {/each}
          <div class="dh-secret-add">
            <input class="dh-input" placeholder="name" bind:value={newSecretName} maxlength="64" />
            <input class="dh-input" type="password" placeholder="value" bind:value={newSecretValue} autocomplete="off" />
            <button class="dh-btn tiny" onclick={addSecret} disabled={!newSecretName || !newSecretValue}>Save</button>
          </div>
          {#if secretError}<div class="dh-feed-warn">{secretError}</div>{/if}
        </div>

        <div class="dh-sechead dh-gap"><span class="dh-eyebrow">Recent triggers</span></div>
        <div class="dh-events">
          {#each $dataHubEvents.slice(0, 8) as ev (ev.t + ev.signal + ev.kind)}
            <div class="dh-event">
              <span class="dh-mono dh-dim">{formatClock(ev.t)}</span>
              <span class="dh-sig dh-mono">{ev.signal}</span>
              <span>{ev.label || (ev.kind === 'trigger' ? formatNumber(ev.value) : `${ev.kind} ${formatNumber(ev.value)}`)}</span>
            </div>
          {:else}
            <div class="dh-dim">None yet.</div>
          {/each}
        </div>
      </aside>

      <!-- Signals of the selected feed -->
      <section class="dh-center">
        {#if selectedFeed}
          {@const on = feedsOn && selectedFeed.enabled !== false}
          <div class="dh-fhead">
            <span class="dh-dot {stateTone(selectedStatus?.state, on)}"></span>
            <h2>{selectedFeed.label || selectedFeed.id}</h2>
            <span class="dh-tag">{selectedFeed.type}</span>
            <span class="dh-meta">
              {stateText(selectedStatus?.state, on)}{#if selectedStatus?.lastOkMs}{' · '}last update {formatClock(selectedStatus.lastOkMs)}{/if}{' · '}24 h cached ({selectedStatus?.cached ?? 0} readings)
            </span>
            <span class="dh-spacer"></span>
            <button class="dh-btn" onclick={testNow} disabled={testing || !!selectedConnector?.stub}>{testing ? 'Testing…' : 'Test now'}</button>
          </div>
          {#if testResult}
            <div class="dh-test" class:bad={!testResult.ok}><span class="dh-eyebrow">Test</span> <span class="dh-mono">{testResult.text}</span></div>
          {/if}
          <div class="dh-table-wrap">
            <table class="dh-table">
              <thead>
                <tr><th class="dh-c-col">Col</th><th>Signal</th><th>Raw</th><th>0..1</th><th>Last 24 h</th><th>Range</th><th>Smoothing</th><th>Trig</th></tr>
              </thead>
              <tbody>
                {#each feedSignals as s (s.name)}
                  {@const v = valueAt(s)}
                  <tr class:sel={selectedSignal?.name === s.name} onclick={() => (selectedField = s.field)}>
                    <td class="dh-mono">{s.column >= 0 ? s.column : '–'}</td>
                    <td class="dh-sig dh-mono">{s.name}</td>
                    <td class="dh-mono">{formatRaw(rawAt(s), s.unit)}</td>
                    <td><div class="dh-meter"><i style:width={pct(v)}></i></div></td>
                    <td>
                      <svg class="dh-spark" viewBox="0 0 120 22" preserveAspectRatio="none" aria-hidden="true">
                        {#if (history[s.field]?.length ?? 0) > 1}
                          <polyline points={polyline(history[s.field].slice(-240), 120, 22)} />
                        {/if}
                      </svg>
                    </td>
                    <td class="dh-mono">{fieldRange(selectedFeed, s)}</td>
                    <td>{smoothingText(smoothingOf(selectedFeed.fields?.[s.field]))}</td>
                    <td><span class="dh-trig" class:on={firing(s)}></span></td>
                  </tr>
                {:else}
                  <tr><td colspan="8" class="dh-dim dh-none">
                    {#if !on}This feed is off.
                    {:else if DECLARED.has(selectedFeed.type)}Add fields on the right to make signals.
                    {:else}Signals appear with the first reading.{/if}
                  </td></tr>
                {/each}
              </tbody>
            </table>

            {#if selectedSignal}
              <div class="dh-shader">
                <div class="dh-eyebrow">In a shader</div>
                {#if selectedSignal.row >= 0 && selectedSignal.column >= 0}
                  <div class="dh-mono dh-code">
                    {shaderRead(selectedSignal.column, selectedSignal.row, tableRows)}<br />
                    <span class="dh-dim">// {selectedSignal.field}: .r 0..1 · .g raw · .b trigger · .a live</span><br />
                    dataTex1 row <span class="dh-hl">{selectedSignal.index}</span>: last 256 samples, newest on the right
                  </div>
                {:else}
                  <div class="dh-dim">Past the table's 16 columns: read it as a signal, or from dataTex1 row {selectedSignal.index}.</div>
                {/if}
              </div>
            {/if}
          </div>
        {:else}
          <div class="dh-empty"><p>{loaded ? 'Add a feed to start.' : 'Loading…'}</p></div>
        {/if}
        <div class="dh-foot">
          <div><div class="dh-eyebrow">Worker</div><div class="dh-v">{hub?.running ? `Running · pid ${hub.pid ?? '–'} · 60 Hz` : 'Stopped'}</div></div>
          <div><div class="dh-eyebrow">Core</div><div class="dh-v">dataTex0 16×{tableRows} · dataTex1 256×{signalCount}</div></div>
          <div><div class="dh-eyebrow">Cache</div><div class="dh-v">24 h ring · {cachedTotal} readings</div></div>
          <div><div class="dh-eyebrow">Failover</div><div class="dh-v">Crossfade 20 s · same time yesterday</div></div>
        </div>
      </section>

      <!-- Inspector -->
      <aside class="dh-col dh-insp">
        {#if selectedFeed}
          {@const feed = selectedFeed}
          <div class="dh-isec">
            <div class="dh-eyebrow">Feed · {feed.label || feed.id}</div>
            <div class="dh-row"><span class="dh-label">Name</span>
              <input class="dh-field" value={feed.label ?? ''} onchange={(e) => updateFeed(feed.id, { label: e.currentTarget.value.slice(0, 64) })} />
            </div>
            <div class="dh-row"><span class="dh-label">Source</span><div class="dh-field dh-static">{selectedConnector?.label ?? feed.type}</div></div>
            <div class="dh-row"><span class="dh-label">On</span>
              <button class="dh-toggle" class:on={feed.enabled !== false} role="switch" aria-checked={feed.enabled !== false} aria-label="Feed on" onclick={() => updateFeed(feed.id, { enabled: feed.enabled === false })}></button>
            </div>
            {#if LOCATED.has(feed.type)}
              <div class="dh-row"><span class="dh-label">Location</span>
                <div class="dh-pair">
                  <input class="dh-field dh-mono" aria-label="Latitude" value={String(feed.config.lat ?? '')} onchange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && Math.abs(v) <= 90) updateConfig(feed.id, { lat: v }); }} />
                  <input class="dh-field dh-mono" aria-label="Longitude" value={String(feed.config.lon ?? '')} onchange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && Math.abs(v) <= 180) updateConfig(feed.id, { lon: v }); }} />
                </div>
              </div>
            {/if}
            {#if feed.type === 'seismic:usgs'}
              <div class="dh-row"><span class="dh-label">Window</span>
                <div class="dh-seg">
                  {#each [['hour', 'Hour'], ['day', 'Day'], ['significant', 'Significant']] as [id, text] (id)}
                    <button class:on={(feed.config.window ?? 'hour') === id} onclick={() => updateConfig(feed.id, { window: id })}>{text}</button>
                  {/each}
                </div>
              </div>
              <div class="dh-row"><span class="dh-label">Smallest</span>
                <input class="dh-field dh-mono" type="number" step="0.1" min="0" max="9" value={Number(feed.config.minMagnitude ?? 2.5)} onchange={(e) => updateConfig(feed.id, { minMagnitude: Number(e.currentTarget.value) || 0 })} />
              </div>
            {/if}
            {#if feed.type === 'http:json' || feed.type === 'ws:stream' || feed.type === 'sse:stream' || feed.type === 'mqtt:client'}
              <div class="dh-row"><span class="dh-label">{feed.type === 'mqtt:client' ? 'Broker' : 'URL'}</span>
                <input class="dh-field dh-mono" placeholder={feed.type === 'mqtt:client' ? 'mqtt://host:1883' : feed.type === 'ws:stream' ? 'wss://…' : 'https://…'} value={String(feed.config.url ?? '')} onchange={(e) => updateConfig(feed.id, { url: e.currentTarget.value.trim() })} />
              </div>
            {/if}
            {#if feed.type === 'http:json'}
              <div class="dh-row"><span class="dh-label">Method</span>
                <div class="dh-seg">
                  {#each ['GET', 'POST'] as m (m)}
                    <button class:on={(feed.config.method ?? 'GET') === m} onclick={() => updateConfig(feed.id, { method: m })}>{m}</button>
                  {/each}
                </div>
              </div>
            {/if}
            {#if feed.type === 'ws:stream'}
              <div class="dh-row"><span class="dh-label">On connect</span>
                <input class="dh-field dh-mono" placeholder="Message to send (optional)" value={String(feed.config.subscribe ?? '')} onchange={(e) => updateConfig(feed.id, { subscribe: e.currentTarget.value })} />
              </div>
            {/if}
            {#if feed.type === 'mqtt:client'}
              <div class="dh-row"><span class="dh-label">User</span>
                <div class="dh-pair">
                  <input class="dh-field" placeholder="Username" value={String(feed.config.username ?? '')} onchange={(e) => updateConfig(feed.id, { username: e.currentTarget.value })} />
                  <input class="dh-field" type="password" placeholder="Password" value={String(feed.config.password ?? '')} onchange={(e) => updateConfig(feed.id, { password: e.currentTarget.value })} />
                </div>
              </div>
            {/if}
            {#if feed.type === 'ocean:noaa-buoy'}
              <div class="dh-row"><span class="dh-label">Buoy</span>
                <input class="dh-field dh-mono" placeholder="NDBC station, like 46026" value={String(feed.config.station ?? '')} onchange={(e) => updateConfig(feed.id, { station: e.currentTarget.value.trim() })} />
              </div>
              <div class="dh-row"><span class="dh-label">Tide station</span>
                <input class="dh-field dh-mono" placeholder="NOAA tide station (optional), like 9414290" value={String(feed.config.tideStation ?? '')} onchange={(e) => updateConfig(feed.id, { tideStation: e.currentTarget.value.trim() })} />
              </div>
            {/if}
            {#if feed.type === 'air:flights'}
              <div class="dh-row"><span class="dh-label">Radius (km)</span>
                <input class="dh-field dh-mono" type="number" min="5" max="200" step="5" value={Number(feed.config.radiusKm ?? 50)} onchange={(e) => updateConfig(feed.id, { radiusKm: Number(e.currentTarget.value) || 50 })} />
              </div>
            {/if}
            {#if feed.type === 'script:js'}
              <div class="dh-row"><span class="dh-label">Data URL</span>
                <input class="dh-field dh-mono" placeholder="https://… (optional: its JSON reaches your script as input.json)" value={String(feed.config.url ?? '')} onchange={(e) => updateConfig(feed.id, { url: e.currentTarget.value.trim() })} />
              </div>
              <div class="dh-row dh-top-align"><span class="dh-label">Script</span>
                <textarea class="dh-field dh-area dh-mono dh-code" rows="10" spellcheck="false" value={String(feed.config.code ?? '')} onchange={(e) => updateConfig(feed.id, { code: e.currentTarget.value })}></textarea>
              </div>
              <div class="dh-hint">Runs sandboxed: no network or files of its own. Return one number per field below.</div>
            {/if}
            {#if feed.type === 'file:watch'}
              <div class="dh-row"><span class="dh-label">File</span>
                <button class="dh-field dh-static dh-pick" onclick={chooseFile} title={String(feed.config.path || '')}>{feed.config.path ? String(feed.config.path).split(/[\\/]/).pop() : 'Choose a file…'}</button>
              </div>
            {/if}
            {#if DECLARED.has(feed.type)}
              <div class="dh-row dh-top-align"><span class="dh-label">Fields</span>
                <textarea class="dh-field dh-area dh-mono" rows="4" spellcheck="false"
                  placeholder={feed.type === 'script:js' ? 'wave = 0, 1\ncrowd = 0, 500' : feed.type === 'mqtt:client' ? 'co2 = museum/room1/co2\ntemp = museum/+/env, $.t' : feed.type === 'file:watch' ? 'visitors = visitors\nlevel = $.level' : 'wind = $.current.wind_speed\npeak = $.items[*].value|max'}
                  bind:value={fieldsDraft} onblur={commitFields}></textarea>
              </div>
              {#each fieldsErrors as err (err)}<div class="dh-hint dh-warn">{err}</div>{/each}
            {/if}
            {#if !STREAMED.has(feed.type) && feed.type !== 'file:watch' && !selectedConnector?.stub}
              <div class="dh-row"><span class="dh-label">Poll every</span>
                <select class="dh-field" value={Number(feed.config.intervalMs) || pollChoices(feed.type)[0]} onchange={(e) => updateConfig(feed.id, { intervalMs: Number(e.currentTarget.value) })}>
                  {#each pollChoices(feed.type) as ms (ms)}<option value={ms}>{formatDuration(ms)}</option>{/each}
                </select>
              </div>
            {/if}
            <div class="dh-row"><span class="dh-label">Offline after</span>
              <select class="dh-field" value={feed.staleAfterMs ?? 0} onchange={(e) => updateFeed(feed.id, { staleAfterMs: Number(e.currentTarget.value) || undefined })}>
                {#each STALE_CHOICES as ms (ms)}<option value={ms}>{ms ? formatDuration(ms) : 'Automatic'}</option>{/each}
              </select>
            </div>
            <div class="dh-row"><span class="dh-label"></span>
              <button class="dh-btn ghost dh-remove" onclick={() => removeFeed(feed.id)}>Remove feed</button>
            </div>
          </div>

          {#if selectedSignal}
            <div class="dh-isec">
              <div class="dh-eyebrow">Signal · {selectedSignal.field}</div>
              <div class="dh-row"><span class="dh-label">Range</span>
                <div class="dh-seg">
                  <button class:on={!!domain} onclick={() => updateField({ domain: domain ?? fieldDefault ?? [0, 1] })}>Fixed</button>
                  <button class:on={!domain} onclick={() => updateField({ domain: null })}>Adaptive</button>
                </div>
              </div>
              {#if domain}
                <div class="dh-row"><span class="dh-label">Min / max</span>
                  <div class="dh-pair">
                    <input class="dh-field dh-mono" type="number" value={domain[0]} onchange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && v !== domain[1]) updateField({ domain: [v, domain[1]] }); }} />
                    <input class="dh-field dh-mono" type="number" value={domain[1]} onchange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && v !== domain[0]) updateField({ domain: [domain[0], v] }); }} />
                  </div>
                </div>
              {:else}
                <div class="dh-hint">Follows the lowest and highest readings of the last 6 hours.</div>
              {/if}
              <div class="dh-row"><span class="dh-label">Curve</span>
                <div class="dh-seg">
                  {#each CURVES as [id, text] (id)}
                    <button class:on={(fieldOptions?.curve ?? 'linear') === id} onclick={() => updateField({ curve: id })}>{text}</button>
                  {/each}
                </div>
              </div>
              <div class="dh-row"><span class="dh-label">Invert</span>
                <button class="dh-toggle" class:on={!!fieldOptions?.invert} role="switch" aria-checked={!!fieldOptions?.invert} aria-label="Invert" onclick={() => updateField({ invert: !fieldOptions?.invert })}></button>
              </div>
              <div class="dh-row"><span class="dh-label">Smoothing</span>
                <div class="dh-seg">
                  {#each [['spring', 'Spring'], ['slew', 'Slew'], ['none', 'None']] as [id, text] (id)}
                    <button class:on={smoothing.mode === id} onclick={() => setSmoothing({ mode: id as DataSmoothing['mode'] })}>{text}</button>
                  {/each}
                </div>
              </div>
              {#if smoothing.mode === 'spring'}
                <div class="dh-row"><span class="dh-label">Stiffness</span>
                  <div class="dh-slider">
                    <input type="range" min="1" max="120" step="1" value={smoothing.stiffness} aria-label="Stiffness" oninput={(e) => setSmoothing({ stiffness: Number(e.currentTarget.value) })} />
                    <span class="dh-val dh-mono">{formatNumber(smoothing.stiffness ?? 18)}</span>
                  </div>
                </div>
                <div class="dh-row"><span class="dh-label">Damping</span>
                  <div class="dh-slider">
                    <input type="range" min="0.2" max="3" step="0.05" value={smoothing.damping} aria-label="Damping" oninput={(e) => setSmoothing({ damping: Number(e.currentTarget.value) })} />
                    <span class="dh-val dh-mono">{(smoothing.damping ?? 1).toFixed(2)}</span>
                  </div>
                </div>
              {:else if smoothing.mode === 'slew'}
                <div class="dh-row"><span class="dh-label">Time</span>
                  <div class="dh-slider">
                    <input type="range" min="0" max="1000" step="1" value={tauToSlider(smoothing.tauMs ?? 800)} aria-label="Slew time" oninput={(e) => setSmoothing({ tauMs: sliderToTau(Number(e.currentTarget.value)) })} />
                    <span class="dh-val dh-mono">{formatDuration(smoothing.tauMs ?? 800)}</span>
                  </div>
                </div>
              {/if}
              <svg class="dh-curve" viewBox="0 0 302 70" preserveAspectRatio="none" aria-label="Step response">
                <line x1="0" y1="56" x2="302" y2="56" class="dh-axis" />
                <polyline class="dh-step" points="0,56 60,56 60,14 302,14" />
                <polyline class="dh-resp" points={'0,56 60,56 ' + polyline(response, 242, 70, 0, 1, 14).split(' ').map((p) => { const [x, y] = p.split(','); return `${(+x + 60).toFixed(1)},${y}`; }).join(' ')} />
                <text x="296" y="66" text-anchor="end">step response · {formatDuration(responseSeconds(smoothing) * 1000)}</text>
              </svg>
            </div>

            <div class="dh-isec">
              <div class="dh-eyebrow">Trigger</div>
              <div class="dh-row"><span class="dh-label">Fire on</span>
                <div class="dh-seg">
                  <button class:on={!trigger} onclick={() => setTrigger(null)}>Off</button>
                  {#each [['delta', 'Jump'], ['rise', 'Rise'], ['fall', 'Fall'], ['cross', 'Cross']] as [id, text] (id)}
                    <button class:on={trigger?.mode === id} onclick={() => setTrigger({ mode: id as DataTrigger['mode'] })}>{text}</button>
                  {/each}
                </div>
              </div>
              {#if trigger}
                {#if trigger.mode === 'delta'}
                  <div class="dh-row"><span class="dh-label">Jump of</span>
                    <div class="dh-slider">
                      <input type="range" min="0.01" max="1" step="0.01" value={trigger.amount ?? 0.2} aria-label="Jump size" oninput={(e) => setTrigger({ amount: Number(e.currentTarget.value) })} />
                      <span class="dh-val dh-mono">{(trigger.amount ?? 0.2).toFixed(2)}</span>
                    </div>
                  </div>
                {:else}
                  <div class="dh-row"><span class="dh-label">{trigger.mode === 'fall' ? 'Below' : trigger.mode === 'cross' ? 'Crossing' : 'Above'}</span>
                    <div class="dh-slider">
                      <input type="range" min="0" max="1" step="0.01" value={trigger.threshold ?? 0.7} aria-label="Threshold" oninput={(e) => setTrigger({ threshold: Number(e.currentTarget.value) })} />
                      <span class="dh-val dh-mono">{(trigger.threshold ?? 0.7).toFixed(2)}</span>
                    </div>
                  </div>
                {/if}
                <div class="dh-row"><span class="dh-label">Cooldown</span>
                  <select class="dh-field" value={trigger.cooldownMs ?? 0} onchange={(e) => setTrigger({ cooldownMs: Number(e.currentTarget.value) })}>
                    {#each COOLDOWN_CHOICES as ms (ms)}<option value={ms}>{ms ? formatDuration(ms) : 'None'}</option>{/each}
                  </select>
                </div>
              {/if}
            </div>

            <div class="dh-isec dh-last">
              <div class="dh-eyebrow">Use</div>
              <p class="dh-use">Read <span class="dh-sig dh-mono">{selectedSignal.name}</span> in shaders from <span class="dh-mono dh-strong">dataTex0</span>, or its last 256 samples from <span class="dh-mono dh-strong">dataTex1</span>.</p>
            </div>
          {/if}
        {:else}
          <div class="dh-isec dh-last"><div class="dh-dim">Pick a feed to edit it.</div></div>
        {/if}
      </aside>
    </div>
    {/if}
  </div>
{/if}

<style>
  .dh-overlay {
    position: fixed;
    inset: 0;
    z-index: 200001;
    display: flex;
    flex-direction: column;
    background: var(--ga-void, #070809);
    color: var(--ga-ink0, #eef0f4);
    font-size: var(--ga-text-body, 13px);
    font-weight: var(--ga-weight-body, 500);
    line-height: 1.35;
  }
  .dh-mono { font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); }
  .dh-dim { color: var(--ga-ink2, #5e6571); }
  .dh-strong { color: var(--ga-ink0, #eef0f4); }
  .dh-warn { color: var(--ga-amber, #f2b84b); }
  .dh-eyebrow {
    font-size: var(--ga-text-eyebrow, 10px);
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink2, #5e6571);
    font-weight: var(--ga-weight-control, 600);
  }
  .dh-meta { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink1, #9aa0ac); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dh-spacer { flex: 1; }
  .dh-sep { width: 1px; height: 22px; background: var(--ga-line2, rgba(255,255,255,.12)); flex: none; }

  /* Top bar */
  .dh-top {
    height: var(--ga-bar-h, 48px);
    flex: none;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 14px;
    background: var(--ga-bar, #0e1014);
    border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07));
  }
  .dh-title { font-size: var(--ga-text-title, 14px); font-weight: var(--ga-weight-title, 650); }
  .dh-top .dh-warn { max-width: 360px; }
  .dh-anchor { position: relative; }

  .dh-btn {
    height: var(--ga-control-h, 26px);
    padding: 0 10px;
    border: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    border-radius: var(--ga-r-hard, 5px);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    color: var(--ga-ink0, #eef0f4);
    background: var(--ga-sub, #171a22);
    cursor: pointer;
    white-space: nowrap;
  }
  .dh-btn:hover:not(:disabled) { border-color: var(--ga-line3, rgba(255,255,255,.2)); }
  .dh-btn:disabled { opacity: 0.45; cursor: default; }
  .dh-btn.ghost { background: transparent; }
  .dh-btn.primary {
    background: var(--ga-selection-line, #5278ff);
    border-color: var(--ga-selection-line, #5278ff);
    color: #fff;
  }
  .dh-btn.primary:hover:not(:disabled) { filter: brightness(1.08); border-color: var(--ga-selection-line, #5278ff); }
  .dh-close {
    width: 28px; height: 28px;
    display: grid; place-items: center;
    border: none; border-radius: var(--ga-r-hard, 5px);
    background: transparent; color: var(--ga-ink1, #9aa0ac);
    cursor: pointer;
  }
  .dh-back { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 10px 0 6px; border-radius: var(--ga-r-hard, 5px); border: 1px solid var(--ga-line2, rgba(255,255,255,.12)); background: transparent; color: var(--ga-ink0, #eef0f4); font: inherit; font-size: var(--ga-text-control, 12px); cursor: pointer; }
  .dh-back:hover { background: var(--ga-sub, #171a22); }
  .dh-close:hover { color: var(--ga-ink0, #eef0f4); background: var(--ga-sub, #171a22); }

  .dh-overlay :focus-visible {
    outline: 2px solid var(--ga-focus, #a8bbff);
    outline-offset: 1px;
  }

  .dh-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 2;
    min-width: 280px;
    padding: 4px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    border-radius: var(--ga-r-soft, 8px);
    box-shadow: 0 12px 32px rgba(0,0,0,.5);
  }
  .dh-menu-item {
    width: 100%;
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 7px 8px;
    border: none; border-radius: var(--ga-r-hard, 5px);
    background: transparent; color: var(--ga-ink0, #eef0f4);
    font: inherit; font-size: var(--ga-text-control, 12px); text-align: left;
    cursor: pointer;
  }
  .dh-menu-item:hover:not(:disabled) { background: var(--ga-sub, #171a22); }
  .dh-menu-item:disabled { color: var(--ga-ink2, #5e6571); cursor: default; }
  .dh-menu-note { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink2, #5e6571); }
  .dh-location { padding: 10px; display: grid; gap: 8px; }
  .dh-menu-actions { display: flex; justify-content: flex-end; gap: 6px; }

  /* Switch */
  .dh-toggle {
    width: 30px; height: 16px; flex: none;
    border: none; border-radius: 999px;
    background: var(--ga-raise, #1d212a);
    position: relative; cursor: pointer; padding: 0;
  }
  .dh-toggle::after {
    content: ''; position: absolute; left: 2px; top: 2px;
    width: 12px; height: 12px; border-radius: 50%;
    background: var(--ga-ink2, #5e6571);
    transition: left 0.12s ease;
  }
  .dh-toggle.on { background: var(--ga-selection-line, #5278ff); }
  .dh-toggle.on::after { left: 16px; background: #fff; }
  .dh-toggle:disabled { opacity: 0.45; cursor: default; }

  /* Three columns */
  .dh-main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 280px minmax(0, 1fr) 330px;
  }
  .dh-col {
    background: var(--ga-panel, #0b0d11);
    border-right: 1px solid var(--ga-line, rgba(255,255,255,.07));
    overflow-y: auto;
    min-height: 0;
  }
  .dh-sechead { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px 8px; }
  .dh-gap { margin-top: 10px; }

  .dh-feed {
    width: 100%;
    display: grid;
    grid-template-columns: 8px minmax(0, 1fr) auto;
    gap: 4px 10px;
    align-items: center;
    padding: 8px 14px 8px 12px;
    border: none;
    border-left: 2px solid transparent;
    border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07));
    background: transparent;
    color: inherit; font: inherit; text-align: left;
    cursor: pointer;
  }
  .dh-feed:hover { background: color-mix(in srgb, var(--ga-sub, #171a22) 60%, transparent); }
  .dh-feed.sel {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 12%, transparent);
    border-left-color: var(--ga-selection-line, #5278ff);
  }
  .dh-feed-text { display: grid; min-width: 0; }
  .dh-name { font-size: var(--ga-text-body, 13px); font-weight: var(--ga-weight-control, 600); }
  .dh-sub, .dh-feed-text > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dh-sub { font-size: var(--ga-text-meta, 11px); color: var(--ga-ink2, #5e6571); }
  .dh-feed-warn { grid-column: 2 / 4; font-size: var(--ga-text-meta, 11px); color: var(--ga-amber, #f2b84b); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dh-col-empty { padding: 12px 14px; display: grid; gap: 10px; justify-items: start; font-size: var(--ga-text-control, 12px); color: var(--ga-ink1, #9aa0ac); }

  .dh-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .dh-dot.live { background: var(--ga-green, #46d18a); }
  .dh-dot.replay { background: var(--ga-amber, #f2b84b); }
  .dh-dot.error { background: var(--ga-rec, #ff4438); }
  .dh-dot.off { background: var(--ga-ink3, #3a404a); }

  .dh-tag {
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: var(--ga-weight-control, 600);
    letter-spacing: 0.04em;
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--ga-blue, #6cb6c9);
    background: var(--ga-blue-soft, rgba(108,182,201,.11));
    white-space: nowrap;
  }
  .dh-tag.amber { color: var(--ga-amber, #f2b84b); background: color-mix(in srgb, var(--ga-amber, #f2b84b) 12%, transparent); }
  .dh-tag.dim { color: var(--ga-ink2, #5e6571); background: var(--ga-sub, #171a22); }

  .dh-events { padding: 0 14px 14px; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink1, #9aa0ac); line-height: 1.9; }
  .dh-event { display: flex; gap: 8px; white-space: nowrap; overflow: hidden; }
  .dh-event > span:nth-child(2) { overflow: hidden; text-overflow: ellipsis; }
  .dh-sig { color: var(--ga-blue, #6cb6c9); }

  /* Center */
  .dh-center { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--ga-void, #070809); }
  .dh-fhead {
    display: flex; align-items: center; gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07));
    background: var(--ga-panel, #0b0d11);
    min-width: 0;
  }
  .dh-fhead h2 { margin: 0; font-size: var(--ga-text-heading, 16px); font-weight: var(--ga-weight-title, 650); white-space: nowrap; }
  .dh-test {
    padding: 8px 18px; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink1, #9aa0ac);
    border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07)); background: var(--ga-panel, #0b0d11);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .dh-test.bad .dh-mono { color: var(--ga-amber, #f2b84b); }
  .dh-table-wrap { flex: 1; min-height: 0; overflow: auto; }
  .dh-table { width: 100%; border-collapse: collapse; }
  .dh-table th {
    position: sticky; top: 0;
    font-size: var(--ga-text-eyebrow, 10px);
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink2, #5e6571);
    font-weight: var(--ga-weight-control, 600);
    text-align: left;
    padding: 8px 10px;
    border-bottom: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    background: var(--ga-panel, #0b0d11);
  }
  .dh-c-col { width: 28px; }
  .dh-table td {
    padding: 7px 10px;
    border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07));
    font-size: var(--ga-text-control, 12px);
    white-space: nowrap;
  }
  .dh-table tbody tr { cursor: pointer; }
  .dh-table tbody tr:hover td { background: color-mix(in srgb, var(--ga-sub, #171a22) 50%, transparent); }
  .dh-table tr.sel td { background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 12%, transparent); }
  .dh-table tr.sel td:first-child { box-shadow: inset 2px 0 0 var(--ga-selection-line, #5278ff); }
  .dh-none { padding: 16px 10px !important; }
  .dh-meter { width: 80px; height: 6px; border-radius: 3px; background: var(--ga-sub, #171a22); position: relative; overflow: hidden; }
  .dh-meter i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; background: var(--ga-blue, #6cb6c9); }
  .dh-spark { width: 120px; height: 22px; display: block; }
  .dh-spark polyline { fill: none; stroke: var(--ga-blue, #6cb6c9); stroke-width: 1.4; vector-effect: non-scaling-stroke; }
  .dh-trig { display: inline-block; width: 8px; height: 8px; border-radius: 2px; background: var(--ga-ink3, #3a404a); }
  .dh-trig.on { background: var(--ga-rec, #ff4438); box-shadow: 0 0 6px color-mix(in srgb, var(--ga-rec, #ff4438) 60%, transparent); }

  .dh-shader { padding: 16px 18px; }
  .dh-shader .dh-eyebrow { margin-bottom: 8px; }
  .dh-code { font-size: var(--ga-text-control, 12px); color: var(--ga-ink1, #9aa0ac); line-height: 1.7; user-select: text; }
  .dh-hl { color: var(--ga-selection-line, #5278ff); }

  .dh-foot {
    flex: none;
    display: flex; gap: 22px;
    padding: 10px 18px;
    border-top: 1px solid var(--ga-line, rgba(255,255,255,.07));
    background: var(--ga-panel, #0b0d11);
  }
  .dh-v { font-size: var(--ga-text-control, 12px); margin-top: 2px; white-space: nowrap; }

  .dh-empty { flex: 1; display: grid; place-content: center; justify-items: center; gap: 10px; color: var(--ga-ink1, #9aa0ac); }

  /* Inspector */
  .dh-insp { border-right: none; }
  .dh-isec { padding: 12px 14px; border-bottom: 1px solid var(--ga-line, rgba(255,255,255,.07)); }
  .dh-isec.dh-last { border-bottom: none; }
  .dh-row {
    display: grid; grid-template-columns: 96px minmax(0, 1fr);
    align-items: center; gap: 8px; margin-top: 9px;
    font-size: var(--ga-text-control, 12px);
  }
  .dh-row.dh-top-align { align-items: start; }
  .dh-label { color: var(--ga-ink1, #9aa0ac); }
  .dh-field {
    height: var(--ga-control-h, 26px);
    min-width: 0; width: 100%;
    border: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-slot, #050607);
    color: var(--ga-ink0, #eef0f4);
    padding: 0 8px;
    font: inherit;
    font-size: var(--ga-text-control, 12px);
  }
  .dh-field.dh-mono { font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); }
  .dh-field:focus { outline: none; border-color: var(--ga-focus, #a8bbff); }
  .dh-static { display: flex; align-items: center; color: var(--ga-ink1, #9aa0ac); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .dh-pick { cursor: pointer; text-align: left; }
  .dh-pick:hover { border-color: var(--ga-line3, rgba(255,255,255,.2)); color: var(--ga-ink0, #eef0f4); }
  .dh-area { height: auto; padding: 6px 8px; resize: vertical; line-height: 1.5; }
  select.dh-field { cursor: pointer; }
  .dh-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .dh-hint { margin-top: 6px; padding-left: 104px; font-size: var(--ga-text-meta, 11px); color: var(--ga-ink2, #5e6571); }
  .dh-remove { color: var(--ga-ink1, #9aa0ac); justify-self: start; }

  .dh-seg {
    display: flex; height: var(--ga-control-h, 26px);
    border: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    border-radius: var(--ga-r-hard, 5px);
    overflow: hidden; min-width: 0;
  }
  .dh-seg button {
    flex: 1; min-width: 0;
    display: flex; align-items: center; justify-content: center;
    padding: 0 2px;
    border: none; border-right: 1px solid var(--ga-line2, rgba(255,255,255,.12));
    background: transparent; color: var(--ga-ink1, #9aa0ac);
    font: inherit; font-size: var(--ga-text-meta, 11px); font-weight: var(--ga-weight-control, 600);
    cursor: pointer; white-space: nowrap;
  }
  .dh-seg button:last-child { border-right: none; }
  .dh-seg button:hover:not(.on) { color: var(--ga-ink0, #eef0f4); }
  .dh-seg button.on {
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 16%, transparent);
    color: var(--ga-selection-ink, #e0e8ff);
    box-shadow: inset 0 -2px 0 var(--ga-selection-line, #5278ff);
  }

  .dh-slider { display: grid; grid-template-columns: minmax(0, 1fr) 44px; gap: 8px; align-items: center; }
  .dh-val { text-align: right; font-size: var(--ga-text-control, 12px); }
  /* The arcade theme draws every range input as a fader (studio-skin.css);
     other themes get this flat track. The fill follows --ga-range-progress,
     which rangeProgress.ts keeps in step with the value. */
  :global(html:not([data-theme='arcade'])) .dh-slider input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%; height: 14px; margin: 0;
    background: transparent; cursor: pointer;
  }
  :global(html:not([data-theme='arcade'])) .dh-slider input[type='range']::-webkit-slider-runnable-track {
    height: 4px; border-radius: 2px;
    background: linear-gradient(to right, var(--ga-selection-line, #5278ff) var(--ga-range-progress, 0%), var(--ga-raise, #1d212a) var(--ga-range-progress, 0%));
  }
  :global(html:not([data-theme='arcade'])) .dh-slider input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 14px; height: 14px; margin-top: -5px;
    border-radius: 50%; background: #fff; border: none;
  }
  .dh-slider input[type='range'] { width: 100%; margin: 0; }

  .dh-curve {
    width: 100%; height: 70px; margin-top: 10px; display: block;
    border: 1px solid var(--ga-line, rgba(255,255,255,.07));
    border-radius: var(--ga-r-hard, 5px);
    background: var(--ga-slot, #050607);
  }
  .dh-axis { stroke: var(--ga-line, rgba(255,255,255,.07)); }
  .dh-step { fill: none; stroke: var(--ga-ink2, #5e6571); stroke-width: 1.2; stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
  .dh-resp { fill: none; stroke: var(--ga-selection-line, #5278ff); stroke-width: 1.6; vector-effect: non-scaling-stroke; }
  .dh-curve text { fill: var(--ga-ink2, #5e6571); font-size: 9px; font-family: var(--ga-font-mono, 'Geist Mono', monospace); }

  .dh-use { margin: 8px 0 0; font-size: var(--ga-text-control, 12px); color: var(--ga-ink1, #9aa0ac); line-height: 1.6; }
  .dh-input { min-width: 0; font: inherit; font-size: 11px; padding: 3px 6px; border-radius: 5px; border: 1px solid var(--ga-border, rgba(255,255,255,0.12)); background: var(--ga-surface-2, rgba(0,0,0,0.25)); color: inherit; }
  .dh-btn.tiny { font-size: 10.5px; padding: 2px 8px; }
  .dh-code { min-height: 160px; font-size: 11px; line-height: 1.45; tab-size: 2; }
  .dh-secrets { display: flex; flex-direction: column; gap: 6px; font-size: 11px; padding: 0 14px 12px; color: var(--ga-ink1, #9aa0ac); line-height: 1.5; }
  .dh-secret { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .dh-secret-add { display: grid; grid-template-columns: 1fr 1fr auto; gap: 4px; margin-top: 4px; }
</style>
