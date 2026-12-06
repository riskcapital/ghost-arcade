<script lang="ts">
  /**
   * The top bar's Outputs button: one control for every output, the same in
   * Mapping, VJ and Timeline. It replaces Output Window + Fullscreen.
   *
   *   Go Live N             nothing open; opens every rig Screen at once
   *                         (with no rig, the single main output, as the old
   *                         Fullscreen did)
   *   N Screens Live · fps  green; a click closes them all
   *   N Display(s) Missing  amber; a Screen waits for an unplugged display
   *
   * The chevron opens per-Screen switches, Rig setup, Identify, the
   * alignment grid on every Screen, Close all outputs, and End Perform set
   * while a set is running (closing the outputs never ends the set).
   */
  import { onDestroy } from 'svelte';
  import { screens, screenActions } from '../stores/screens';
  import { recordDiscreteAction } from '../stores/historyHooks';
  import { getTextureShareLabel } from '$lib/bridge';
  import { resolveStoredDisplay } from '../output/displayAssignment';
  import { connectedDisplays, openScreenWindowIds } from '../outputs/outputsActions';
  import {
    outputsPillState, rigSetupStep, wantedScreenIds, missingSince, screenStats, rigSetupOpen, alignmentGridAllOn,
    goLive, closeAllOutputs, setScreenLive, stopWaiting, toggleAlignmentGridAll, identifyDisplays, mainOutputOpen,
  } from '../outputs/outputsLive';
  import { screenChip, screenTransport } from '../outputs/outputsStatus';
  import { displayTitle, outputDisplays } from '../outputs/displayMap';
  import { vjClipLauncher } from '../stores/vjClipLauncher';
  import { endPerformSet } from '../workspaces/performSet';

  const tsLabel = getTextureShareLabel();

  /** `compact`: the VJ header's narrower size. `midiPath`: MIDI-learnable as a toggle. */
  let { compact = false, midiPath = undefined, midiLabel = undefined }: { compact?: boolean; midiPath?: string; midiLabel?: string } = $props();

  let menuOpen = $state(false);
  // End Perform set asks first, in the menu, while screens show the set.
  let confirmEnd = $state(false);
  $effect(() => { if (!menuOpen) confirmEnd = false; });
  let busy = $state(false);
  let anchor = $state<HTMLElement | null>(null);
  let menuPos = $state({ left: 0, top: 0 });
  let now = $state(Date.now());
  const clock = setInterval(() => { if (menuOpen) now = Date.now(); }, 1000);
  onDestroy(() => clearInterval(clock));

  const pill = $derived($outputsPillState);
  const outputCount = $derived(outputDisplays($connectedDisplays).length);

  const ctx = $derived({ displays: $connectedDisplays, openIds: $openScreenWindowIds, wantedIds: $wantedScreenIds, stats: $screenStats });
  const waiting = $derived(
    $screens.filter((s) => $wantedScreenIds.includes(s.id) && screenChip(s, ctx).kind === 'missing'),
  );
  const firstWaiting = $derived(waiting[0] ?? null);

  function openMenu() {
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      menuPos = { left: Math.max(8, r.left), top: r.bottom + 4 };
    }
    now = Date.now();
    menuOpen = true;
  }

  async function primary() {
    if (busy) return;
    if (pill.kind === 'missing') { openMenu(); return; }
    busy = true;
    try {
      if (pill.kind === 'live') await closeAllOutputs();
      else await goLive();
    } finally {
      busy = false;
    }
  }

  function elapsed(id: string): string {
    const since = $missingSince[id];
    if (!since) return '0:00';
    const s = Math.max(0, Math.floor((now - since) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** "Display 2 (INSIGNIA, right)" for the unplugged message, from the stored fingerprint. */
  function lostDisplayName(s: (typeof $screens)[number]): string {
    const fp = s.displayFingerprint;
    const make = (fp?.label ?? '').split(/\s+/)[0] ?? '';
    return make ? `The display for ${s.name} (${make})` : `The display for ${s.name}`;
  }

  function screenSubline(s: (typeof $screens)[number]): string {
    const transport = screenTransport(s);
    if (transport === 'ndi') return 'NDI';
    if (transport === 'texshare') return tsLabel;
    const chip = screenChip(s, ctx);
    if (chip.kind === 'missing') return `waiting · ${elapsed(s.id)}`;
    const display = resolveStoredDisplay($connectedDisplays, s.displayId ?? null, s.displayFingerprint ?? null);
    const name = display ? displayTitle($connectedDisplays, display).split(' · ')[0] : 'No display';
    return chip.kind === 'live' && chip.fps !== null ? `${name} · ${chip.fps} fps` : name;
  }

  function isOn(s: (typeof $screens)[number]): boolean {
    const transport = screenTransport(s);
    if (transport !== 'display') return s.enabled;
    return $openScreenWindowIds.includes(s.id) || $wantedScreenIds.includes(s.id);
  }

  async function toggleScreen(s: (typeof $screens)[number]) {
    if (screenTransport(s) !== 'display') {
      screenActions.update(s.id, { enabled: !s.enabled });
      recordDiscreteAction();
      return;
    }
    if (!s.enabled && !isOn(s)) { screenActions.update(s.id, { enabled: true }); recordDiscreteAction(); }
    await setScreenLive(s.id, !isOn(s));
  }

  function sendToNdi(id: string) {
    stopWaiting(id);
    screenActions.update(id, { targetType: 'sender', outputType: 'ndi' });
    recordDiscreteAction();
    menuOpen = false;
  }

  function openRig(step: 1 | 2 = 1) {
    menuOpen = false;
    rigSetupStep.set(step);
    rigSetupOpen.set(true);
  }

  async function identify() {
    await identifyDisplays();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && menuOpen) { menuOpen = false; e.stopPropagation(); }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="outputs" bind:this={anchor} data-help="Outputs: open or close every output at once. The arrow opens Rig setup and per-screen switches.">
  <button
    class="outputs-main"
    class:compact
    data-midi-path={midiPath}
    data-midi-label={midiLabel}
    data-midi-mode={midiPath ? 'toggle' : undefined}
    class:live={pill.kind === 'live'}
    class:missing={pill.kind === 'missing'}
    disabled={busy}
    onclick={primary}
    title={pill.kind === 'live' ? 'Close every output' : pill.kind === 'missing' ? 'A display is unplugged' : 'Open every output'}
  >
    {#if pill.kind === 'idle'}
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor" /></svg>
      <span>Go Live</span>
      {#if pill.count > 0}<span class="count">{pill.count}</span>{/if}
    {:else if pill.kind === 'live'}
      <span class="dot"></span>
      <span>{pill.count === 1 ? '1 Screen Live' : `${pill.count} Screens Live`}</span>
      {#if pill.fps !== null}<span class="sep">·</span><span class="fps">{pill.fps} fps</span>{/if}
    {:else}
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 2 20h20L12 3Z" /><path d="M12 10v4M12 17v.5" stroke-linecap="round" /></svg>
      <span>{pill.missing === 1 ? '1 Display Missing' : `${pill.missing} Displays Missing`}</span>
    {/if}
  </button>
  <button
    class="outputs-chev"
    class:live={pill.kind === 'live'}
    class:missing={pill.kind === 'missing'}
    aria-label="Outputs menu"
    aria-expanded={menuOpen}
    onclick={() => (menuOpen ? (menuOpen = false) : openMenu())}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m7 10 5 5 5-5" /></svg>
  </button>
</div>

{#if menuOpen}
  <div class="menu-backdrop" role="presentation" onclick={() => (menuOpen = false)}></div>
  <div class="menu" role="menu" style:left="{menuPos.left}px" style:top="{menuPos.top}px">
    {#if firstWaiting}
      <div class="lost">
        <strong>{lostDisplayName(firstWaiting)} is unplugged.</strong>
        <p>{firstWaiting.name} is waiting for it. It reopens on its own when the display is back.</p>
        <div class="lost-actions">
          <button class="chip" onclick={() => openRig(2)}>Reassign…</button>
          <button class="chip" onclick={() => sendToNdi(firstWaiting.id)}>Send to NDI</button>
          <button class="chip" onclick={() => { stopWaiting(firstWaiting.id); menuOpen = false; }}>Turn off {firstWaiting.name}</button>
        </div>
      </div>
      <div class="sep-line"></div>
    {/if}

    <div class="eyebrow">Screens</div>
    {#if $screens.length === 0}
      {#if outputCount}
        <p class="empty">No rig set up. Go Live opens the main output on the external display.</p>
      {:else}
        <p class="empty">No rig set up. Go Live opens the main output.</p>
      {/if}
    {:else}
      {#each $screens as s (s.id)}
        {@const chip = screenChip(s, ctx)}
        <div class="screen-row" role="menuitem">
          <span class="led" class:on={chip.kind === 'live' || ((chip.kind === 'ndi' || chip.kind === 'texshare'))} class:bad={chip.kind === 'missing'}></span>
          <span class="name">{s.name}</span>
          <span class="sub" class:bad={chip.kind === 'missing'}>{screenSubline(s)}</span>
          <button
            class="switch"
            class:on={isOn(s)}
            role="switch"
            aria-checked={isOn(s)}
            aria-label="Output {s.name}"
            onclick={() => toggleScreen(s)}
          ><span></span></button>
        </div>
      {/each}
    {/if}

    <div class="sep-line"></div>
    <button class="item accent" role="menuitem" onclick={() => openRig(1)}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="7" height="5" rx="1" /><rect x="14" y="5" width="7" height="5" rx="1" /><rect x="8.5" y="14" width="7" height="5" rx="1" /></svg>
      <span>Rig setup…</span>
    </button>
    <button class="item" role="menuitem" onclick={identify} disabled={!outputCount}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M10 10h2v4" /></svg>
      <span>Identify displays</span>
      <span class="hint">{Array.from({ length: Math.min(outputCount, 4) }, (_, i) => i + 1).join(' · ')}</span>
    </button>
    <button class="item" role="menuitemcheckbox" aria-checked={$alignmentGridAllOn} onclick={toggleAlignmentGridAll} disabled={!$openScreenWindowIds.length}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M9 4v16M15 4v16M3 10h18M3 16h18" /></svg>
      <span>Alignment grid on all</span>
      {#if $alignmentGridAllOn}<span class="hint check">✓</span>{/if}
    </button>
    <div class="sep-line"></div>
    <button class="item" role="menuitem" onclick={() => { menuOpen = false; void closeAllOutputs(); }} disabled={!$openScreenWindowIds.length && !$wantedScreenIds.length && !$mainOutputOpen}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m9 9 6 6M15 9l-6 6" /></svg>
      <span>Close all outputs</span>
    </button>
    {#if $vjClipLauncher.isLive}
      {#if confirmEnd}
        <div class="end-confirm" role="group" aria-label="End Perform set">
          <span>End set: outputs go back to the map</span>
          <div class="lost-actions">
            <button class="chip danger" onclick={() => { menuOpen = false; endPerformSet(); }}>End set</button>
            <button class="chip" onclick={() => (confirmEnd = false)}>Cancel</button>
          </div>
        </div>
      {:else}
        <button
          class="item"
          role="menuitem"
          data-end-perform-set
          onclick={() => {
            if ($openScreenWindowIds.length || $mainOutputOpen) { confirmEnd = true; return; }
            menuOpen = false;
            endPerformSet();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
          <span>End Perform set</span>
        </button>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .outputs {
    display: inline-flex;
    align-items: stretch;
    height: var(--ga-bar-control-h);
    flex: 0 0 auto;
  }
  .outputs-main, .outputs-chev {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 100%;
    background: var(--ga-card, #13161c);
    color: var(--ga-ink-0, #eef0f4);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    font-size: 13px;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    white-space: nowrap;
  }
  /* Fixed width: the bar does not jump when the label changes. */
  .outputs-main {
    width: 192px;
    padding: 0 12px;
    border-radius: var(--ga-r-hard, 2px) 0 0 var(--ga-r-hard, 2px);
  }
  .outputs-main.compact { width: 168px; font-size: 12px; }
  .outputs-chev {
    width: 26px;
    padding: 0;
    border-left: 0;
    border-radius: 0 var(--ga-r-hard, 2px) var(--ga-r-hard, 2px) 0;
  }
  .outputs-chev svg { width: 13px; height: 13px; }
  .outputs-main:hover, .outputs-chev:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.2)); }
  .outputs-main:disabled { opacity: 0.7; cursor: progress; }
  .live { color: var(--ga-ink-0, #eef0f4); background: color-mix(in srgb, var(--ga-green, #46d18a) 9%, var(--ga-card, #13161c)); border-color: color-mix(in srgb, var(--ga-green, #46d18a) 40%, transparent); }
  .missing { color: #f3b66b; background: color-mix(in srgb, #f0a35e 10%, var(--ga-card, #13161c)); border-color: color-mix(in srgb, #f0a35e 55%, transparent); }
  .ic { width: 13px; height: 13px; flex: 0 0 auto; }
  .count {
    min-width: 16px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--ga-ink-2, #8a8f99);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: 11px;
    font-weight: 500;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ga-green, #46d18a); box-shadow: 0 0 6px color-mix(in srgb, var(--ga-green, #46d18a) 70%, transparent); }
  .sep { color: var(--ga-ink-3, #555); }
  .fps { font-family: var(--ga-font-mono, ui-monospace, monospace); font-weight: 500; font-size: 12px; color: var(--ga-green, #46d18a); }

  .menu-backdrop { position: fixed; inset: 0; z-index: 200100; }
  .menu {
    position: fixed;
    z-index: 200101;
    width: 340px;
    padding: 6px;
    background: var(--ga-faceplate-bg, var(--ga-panel, #14161c));
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: 6px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    font-size: var(--ga-text-control, 12px);
    color: var(--ga-ink-1, #d7dbe4);
  }
  .eyebrow {
    padding: 6px 8px 4px;
    font-size: var(--ga-text-eyebrow, 10px);
    font-weight: 700;
    letter-spacing: var(--ga-eyebrow-tracking, 0.08em);
    text-transform: uppercase;
    color: var(--ga-ink-2, #7d8595);
  }
  .empty { margin: 2px 8px 6px; color: var(--ga-ink-2, #7d8595); line-height: 1.45; }
  .screen-row {
    display: grid;
    grid-template-columns: 10px 1fr auto 30px;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
  }
  .led { width: 7px; height: 7px; border-radius: 50%; background: var(--ga-ink-3, #444); }
  .led.on { background: var(--ga-green, #46d18a); }
  .led.bad { background: #ff6b5b; }
  .name { color: var(--ga-ink-0, #eef0f4); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { color: var(--ga-ink-2, #8a8f99); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 11px; }
  .sub.bad { color: #ff8a7a; }
  .switch {
    position: relative;
    width: 28px;
    height: 16px;
    padding: 0;
    border-radius: 9px;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;
  }
  .switch span { position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%; background: var(--ga-ink-2, #888); transition: left 0.12s; }
  .switch.on { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.4)); border-color: var(--ga-selection-line, #5278ff); }
  .switch.on span { left: 14px; background: var(--ga-ink-0, #fff); }
  .sep-line { height: 1px; margin: 5px 4px; background: var(--ga-line-2, rgba(255, 255, 255, 0.08)); }
  .item {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 7px 8px;
    background: none;
    border: 1px solid transparent;
    border-radius: 4px;
    color: var(--ga-ink-0, #d7dbe4);
    font-size: 13px;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }
  .item svg { width: 14px; height: 14px; color: var(--ga-blue-300, #8aa4ff); flex: 0 0 auto; }
  .item:hover:not(:disabled) { background: var(--ga-selection-bg, rgba(82, 120, 255, 0.16)); border-color: var(--ga-selection-line, #5278ff); }
  .item:disabled { opacity: 0.45; cursor: default; }
  .hint { margin-left: auto; color: var(--ga-ink-2, #7d8595); font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 11px; }
  .hint.check { color: var(--ga-green, #46d18a); }
  .lost { padding: 8px 8px 6px; }
  .lost strong { display: block; color: #f3b66b; font-size: 12px; font-weight: 600; }
  .lost p { margin: 3px 0 8px; color: var(--ga-ink-1, #c8ccd4); font-size: 12px; line-height: 1.45; }
  .end-confirm { display: flex; flex-direction: column; gap: 6px; padding: 6px 8px 4px; color: var(--ga-ink-1, #c9ced8); font-size: 12px; }
  .chip.danger { color: var(--ga-red, #ff6b6b); }
  .lost-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 9px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #eef0f4);
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
  }
  .chip:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
</style>
