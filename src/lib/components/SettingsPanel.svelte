<script lang="ts">
  /**
   * Settings: the dialog frame, the grouped sidebar, search, and the section
   * on screen. Each section is its own file under settings/sections/; the
   * shared rows, cards and switches are in settings/ and settings.css.
   *
   * Every way to a section (the sidebar, search, the ga-settings-section
   * event, a #hash, the section remembered from last time) goes through
   * resolveSection(), so ids from before the reorganisation still land.
   */
  import { onMount, tick } from 'svelte';
  import { isLinux, isMac } from '$lib/bridge';
  // The Kinect helper ships on macOS and Windows; Linux follows.
  const hasKinect = !isLinux;
  import './settings/settings.css';
  import SettingsIcon from './settings/SettingsIcon.svelte';
  import {
    DEFAULT_SECTION, SCOPE_LABELS, SETTINGS_SECTION_EVENT,
    findSection, groupOf, resolveSection, scopeFor, visibleGroups,
    type AutomationTab, type LedsTab, type SectionId, type SectionTarget,
  } from './settings/sections';
  import { searchSettings, type SearchResult } from './settings/searchIndex';
  import { sectionStatus } from './settings/sectionStatus';
  import { recordError } from '../utils/errorReporter';
  import { midiStore } from '../midi/midiStore';
  import { nativeRendererRuntime, nativeRendererModeLabel } from '../stores/nativeRenderer';

  import AppearanceSection from './settings/sections/AppearanceSection.svelte';
  import WorkspaceSection from './settings/sections/WorkspaceSection.svelte';
  import DisplayOutputSection from './settings/sections/DisplayOutputSection.svelte';
  import VideoSharingSection from './settings/sections/VideoSharingSection.svelte';
  import RecordingSection from './settings/sections/RecordingSection.svelte';
  import PerformanceSection from './settings/sections/PerformanceSection.svelte';
  import SyncTimecodeSection from './settings/sections/SyncTimecodeSection.svelte';
  import MidiSection from './settings/sections/MidiSection.svelte';
  import OscSection from './settings/sections/OscSection.svelte';
  import KeyboardSection from './settings/sections/KeyboardSection.svelte';
  import LedsSection from './settings/sections/LedsSection.svelte';
  import ShowAutomationSection from './settings/sections/ShowAutomationSection.svelte';
  import AiMcpSection from './settings/sections/AiMcpSection.svelte';
  import SystemSection from './settings/sections/SystemSection.svelte';
  import PanelSection from './settings/sections/PanelSection.svelte';
  import MediaPipePanel from './MediaPipePanel.svelte';
  import KinectPanel from './KinectPanel.svelte';
  import DmxInputPanel from './DmxInputPanel.svelte';
  import DataFeedsSection from './settings/sections/DataFeedsSection.svelte';
  import ProjectorSettings from './show/ProjectorSettings.svelte';
  import AddonsSettings from './addons/AddonsSettings.svelte';

  let { isOpen = false, onClose = () => {} }: { isOpen?: boolean; onClose?: () => void } = $props();

  const SIDEBAR = visibleGroups(hasKinect);
  const STORAGE_KEY = 'ghostarcade-settings-section';
  const appVersion: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '?';

  function initialSection(): SectionId {
    try {
      return resolveSection(localStorage.getItem(STORAGE_KEY), hasKinect)?.section ?? DEFAULT_SECTION;
    } catch {
      return DEFAULT_SECTION;
    }
  }

  let selectedSection = $state<SectionId>(initialSection());
  let ledsTab = $state<LedsTab>('wled');
  let automationTab = $state<AutomationTab>('schedule');
  let contentEl = $state<HTMLElement | null>(null);

  const current = $derived(findSection(selectedSection, hasKinect) ?? findSection(DEFAULT_SECTION)!);
  const scope = $derived(SCOPE_LABELS[scopeFor(current, selectedSection === 'automation:schedule' ? automationTab : null)]);

  $effect(() => {
    try { localStorage.setItem(STORAGE_KEY, selectedSection); } catch { /* optional storage */ }
  });

  /** Show a section (and tab), from the top or scrolled to one row. */
  async function go(target: SectionTarget) {
    if (target.section === 'lighting:leds' && target.tab) ledsTab = target.tab as LedsTab;
    if (target.section === 'automation:schedule' && target.tab) automationTab = target.tab as AutomationTab;
    selectedSection = target.section;
    await tick();
    if (contentEl) contentEl.scrollTop = 0;
    if (target.anchor) highlight(target.anchor);
  }

  function goTo(raw: string | null | undefined): boolean {
    const target = resolveSection(raw, hasKinect);
    if (!target) return false;
    void go(target);
    return true;
  }

  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  function highlight(anchor: string) {
    const el = contentEl?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(anchor)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    contentEl?.querySelectorAll('.gs-flash').forEach((n) => n.classList.remove('gs-flash'));
    el.classList.add('gs-flash');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => el.classList.remove('gs-flash'), 1200);
  }

  // Jumps from elsewhere: the guided tour, Add-ons offers, the timeline.
  onMount(() => {
    const jump = (e: Event) => { goTo((e as CustomEvent<{ section?: string }>).detail?.section); };
    const close = () => onClose();
    window.addEventListener(SETTINGS_SECTION_EVENT, jump);
    window.addEventListener('close-settings', close);
    return () => {
      window.removeEventListener(SETTINGS_SECTION_EVENT, jump);
      window.removeEventListener('close-settings', close);
      midiStore.setIdentifyMode(false);
    };
  });

  // An old-style #hash (Settings#performance, #ai) opens its section once.
  $effect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const h = window.location.hash.replace(/^#/, '');
    if (h && goTo(h)) {
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* */ }
    }
  });

  // Find a control pauses MIDI routing; never leave it on behind a closed panel.
  $effect(() => {
    if (!isOpen && $midiStore.identifyMode) midiStore.setIdentifyMode(false);
  });

  // ── Section error boundary ────────────────────────────────────────────
  // A section that throws while rendering used to take the whole panel down,
  // and because the section is remembered, every reopen landed in it again.
  // Each section renders inside a boundary; the error goes to the log under
  // System & Diagnostics and the remembered section is cleared.
  //
  // The fallback renders from this state, beside the boundary, not through
  // its `failed` snippet: Svelte builds that snippet in a microtask per
  // error, and one bad value used in several places throws several times in
  // a flush, so fallbacks stacked and reset only cleared the last one.
  let sectionFailure = $state<{ section: SectionId; error: unknown; reset: () => void } | null>(null);

  function handleSectionError(error: unknown, reset: () => void) {
    // One failure can arrive as several calls in the same flush; record it once.
    if (sectionFailure?.section !== selectedSection) {
      recordError(error, `settings-section:${selectedSection}`);
      console.error('[Settings] section failed to render:', selectedSection, error);
    }
    // Keep the latest reset: each call replaced the boundary's previous state.
    sectionFailure = { section: selectedSection, error, reset };
    try { localStorage.removeItem('ghostarcade-settings-section'); } catch { /* */ }
  }

  function retrySection() {
    const failure = sectionFailure;
    sectionFailure = null;
    failure?.reset();
  }

  function leaveFailedSection() {
    sectionFailure = null;
    selectedSection = DEFAULT_SECTION;
  }

  // ── Search ────────────────────────────────────────────────────────────
  let searchEl = $state<HTMLInputElement | null>(null);
  let query = $state('');
  let activeResult = $state(0);
  const results = $derived<SearchResult[]>(query.trim() ? searchSettings(query, hasKinect) : []);
  const searchOpen = $derived(query.trim().length > 0);

  function pick(result: SearchResult) {
    query = '';
    activeResult = 0;
    void go({ section: result.section, tab: result.tab, anchor: result.anchor });
  }

  function onSearchKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); activeResult = Math.min(results.length - 1, activeResult + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeResult = Math.max(0, activeResult - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = results[activeResult]; if (r) pick(r); }
    else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); query = ''; }
  }

  const typingTarget = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

  // Captured on window so the app's own shortcuts never see these while
  // Settings is open.
  function handleKeydown(e: KeyboardEvent) {
    if (!isOpen) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      e.stopPropagation();
      searchEl?.focus();
      searchEl?.select();
      return;
    }
    if (e.key === '/' && !typingTarget(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      searchEl?.focus();
      return;
    }
  }

  // Escape closes Settings, after any field that uses Escape itself (search,
  // learn forms) has had it: those stop it, so it never bubbles here.
  function handleEscape(e: KeyboardEvent) {
    if (isOpen && e.key === 'Escape' && !e.defaultPrevented) onClose();
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown, true);
    return () => window.removeEventListener('keydown', handleKeydown, true);
  });

  function handleOverlayClick(e: MouseEvent) {
    if (e.target === e.currentTarget) onClose();
  }

  const engineLabel = $derived(
    $nativeRendererRuntime.adapterName
      ? `${nativeRendererModeLabel($nativeRendererRuntime.driverMode)} · ${$nativeRendererRuntime.adapterName}`
      : nativeRendererModeLabel($nativeRendererRuntime.driverMode),
  );
</script>

<svelte:window onkeydown={handleEscape} />

{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events (Escape closes it, from the window listener) -->
  <div data-help-page="settings" class="settings-overlay" onclick={handleOverlayClick} role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
    <div class="settings-panel ga-settings">
      <header class="settings-header">
        <h2>Settings</h2>
        <div class="gs-search" class:open={searchOpen}>
          <span class="gs-search-icon"><SettingsIcon name="search" size={14} /></span>
          <input
            bind:this={searchEl}
            bind:value={query}
            type="search"
            class="gs-search-input"
            placeholder="Search settings"
            aria-label="Search settings"
            aria-controls="gs-search-results"
            aria-expanded={searchOpen}
            role="combobox"
            autocomplete="off"
            spellcheck="false"
            oninput={() => (activeResult = 0)}
            onkeydown={onSearchKeydown}
          />
          {#if !query}<kbd class="gs-kbd" aria-hidden="true">{isMac ? '⌘K' : 'Ctrl K'}</kbd>{/if}
          {#if searchOpen}
            <div class="gs-results" id="gs-search-results" role="listbox">
              {#if results.length === 0}
                <div class="gs-results-empty">Nothing matches "{query.trim()}".</div>
              {:else}
                {#each results as r, i (r.section + (r.anchor ?? '') + r.label)}
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === activeResult}
                    class="gs-result"
                    class:active={i === activeResult}
                    onmouseenter={() => (activeResult = i)}
                    onclick={() => pick(r)}
                  >
                    <span class="gs-result-icon"><SettingsIcon name={findSection(r.section)?.icon ?? 'search'} size={14} /></span>
                    <span class="gs-result-text">
                      <span class="gs-result-label">{r.label}</span>
                      <span class="gs-result-crumb">{r.breadcrumb}</span>
                    </span>
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </div>
        <button class="close-btn" onclick={onClose} aria-label="Close settings">
          <SettingsIcon name="x" size={14} />
        </button>
      </header>

      <div class="settings-body">
        <nav class="settings-sidebar" aria-label="Settings sections">
          {#each SIDEBAR as group (group.id)}
            <div class="gs-nav-group">{group.label}</div>
            {#each group.sections as sec (sec.id)}
              {@const status = $sectionStatus[sec.id]}
              <button
                class="gs-nav-item"
                class:active={selectedSection === sec.id}
                aria-current={selectedSection === sec.id ? 'page' : undefined}
                onclick={() => void go({ section: sec.id })}
              >
                <span class="gs-nav-icon"><SettingsIcon name={sec.icon} /></span>
                <span class="gs-nav-label">{sec.label}</span>
                {#if status}
                  <span class="gs-nav-status" title={status.title}>
                    {#if status.count}<span class="gs-nav-count" class:warn={status.tone === 'warn'}>{status.count}</span>{/if}
                    {#if status.tone && !status.count}<span class="gs-dot {status.tone}" aria-label={status.title}></span>{/if}
                  </span>
                {/if}
              </button>
            {/each}
          {/each}
        </nav>

        <div class="settings-content" bind:this={contentEl}>
          <div class="gs-page-head">
            <div class="gs-page-titles">
              <div class="gs-crumb">{groupOf(current.id)?.label}</div>
              <h3 class="gs-page-title">{current.label}</h3>
              <p class="gs-page-sub">{current.subtitle}</p>
            </div>
            <span class="gs-scope gs-scope-{scopeFor(current, selectedSection === 'automation:schedule' ? automationTab : null)}" title={scope.title}>{scope.label}</span>
          </div>

          <div class="gs-page-body">
            {#key selectedSection}
            <svelte:boundary onerror={handleSectionError}>
            {#if selectedSection === 'general:appearance'}
              <AppearanceSection />
            {:else if selectedSection === 'general:workspace'}
              <WorkspaceSection />
            {:else if selectedSection === 'output:display'}
              <DisplayOutputSection />
            {:else if selectedSection === 'output:sharing'}
              <VideoSharingSection />
            {:else if selectedSection === 'output:recording'}
              <RecordingSection />
            {:else if selectedSection === 'output:performance'}
              <PerformanceSection />
            {:else if selectedSection === 'controls:sync'}
              <SyncTimecodeSection />
            {:else if selectedSection === 'controls:midi'}
              <MidiSection />
            {:else if selectedSection === 'controls:osc'}
              <OscSection />
            {:else if selectedSection === 'controls:keyboard'}
              <KeyboardSection />
            {:else if selectedSection === 'controls:mediapipe'}
              <PanelSection anchor="mediapipe"
                introText="Use a webcam as a control input. Hands, pinch, palm position, face, body and the standard gestures (open palm, fist, victory, thumbs up and down) become signals that bind to any control through the same router MIDI and OSC use. Bindings save with the project.">
                <MediaPipePanel />
              </PanelSection>
            {:else if selectedSection === 'controls:kinect'}
              <PanelSection anchor="kinect"
                introText="A Kinect (Xbox 360) as a control input. Where someone stands, how near and tall they are, how much they move and where their hands are become signals for any control, and air zones you draw on the depth picture turn on when a hand or body enters them. Zones and bindings save with the project.">
                <KinectPanel />
              </PanelSection>
            {:else if selectedSection === 'controls:data'}
              <DataFeedsSection />
            {:else if selectedSection === 'lighting:leds'}
              <LedsSection bind:tab={ledsTab} />
            {:else if selectedSection === 'lighting:dmx'}
              <PanelSection anchor="dmx"
                introText="Ghost Arcade listens for Art-Net (UDP 6454) and sACN (UDP 5568) and binds desk channels to layer opacity, effect parameters, macros, the crossfader, and clip or column triggers. Faders can be 8-bit or 16-bit, buttons fire on a threshold, and every binding has its own range and invert. Bindings save with the project; the on switch and network settings stay on this computer.">
                <DmxInputPanel />
              </PanelSection>
            {:else if selectedSection === 'lighting:projectors'}
              <PanelSection anchor="projectors"
                introText="PJLink class 1 over TCP 4352, with password authentication. Cues and the show schedule can command these projectors. Saved with the project.">
                <ProjectorSettings />
              </PanelSection>
            {:else if selectedSection === 'automation:schedule'}
              <ShowAutomationSection bind:tab={automationTab} />
            {:else if selectedSection === 'automation:ai'}
              <AiMcpSection />
            {:else if selectedSection === 'system:addons'}
              <PanelSection anchor="addons"
                introText="Audio Lab ($25) is a paid add-on with a free 3-day trial. Buy once and keep it; a licence works on 2 computers. It checks in with ghostarcade.live about once a week and keeps working for 30 days offline. The Analog Synth is included free.">
                <AddonsSettings />
              </PanelSection>
            {:else if selectedSection === 'system:diagnostics'}
              <SystemSection />
            {/if}
            </svelte:boundary>

            {#if sectionFailure && sectionFailure.section === selectedSection}
              <section class="gs-card danger settings-section-failed">
                <h4 class="gs-card-title">This section could not load</h4>
                <p class="settings-failed-text">
                  Something in this part of Settings failed. Everything else still works, so you can pick another section on the left.
                </p>
                <code class="settings-failed-message">{sectionFailure.error instanceof Error ? sectionFailure.error.message : String(sectionFailure.error)}</code>
                <div class="settings-failed-actions">
                  <button class="secondary-btn" onclick={retrySection}>Try again</button>
                  <button class="secondary-btn" onclick={leaveFailedSection}>Go to Appearance</button>
                </div>
                <p class="label-hint">The error is in the log under System & Diagnostics, to copy into a bug report.</p>
              </section>
            {/if}
            {/key}
          </div>
        </div>
      </div>

      <footer class="settings-footer">
        <span class="gs-footer-meta">
          Ghost Arcade Pro v{appVersion}
          <span class="gs-footer-engine" class:ok={$nativeRendererRuntime.fullV2Ready} translate="no">{engineLabel}</span>
        </span>
        <button class="primary-btn" onclick={onClose}>Done</button>
      </footer>
    </div>
  </div>
{/if}

<style>
  /* Dialog frame: the same backdrop, panel, header and close button as the
     other dialogs. Sizes follow the screen: a 1280×800 laptop gets the
     narrow sidebar, a 4K monitor a slightly larger dialog. */
  .settings-overlay {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: color-mix(in srgb, var(--ga-void, #0a0908) 76%, transparent);
    backdrop-filter: blur(8px);
    z-index: 200000;
  }

  .settings-panel {
    width: 100%;
    max-width: min(1040px, calc(100vw - 32px)) !important;
    /* A fixed height, so the panel does not jump as sections change. */
    height: min(800px, calc(100vh - 48px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d));
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    box-shadow: inset 0 1px 0 var(--ga-metal-hi, rgba(255, 255, 255, 0.08)), 0 24px 80px rgba(0, 0, 0, 0.58);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body);
  }

  .settings-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 16px;
    height: 48px;
    padding: 0 12px 0 16px;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .settings-header h2 {
    margin: 0;
    flex: 0 0 auto;
    font-size: var(--ga-text-heading);
    font-weight: var(--ga-weight-title);
    line-height: 1.3;
    color: var(--ga-ink-0, #f2ede4);
  }

  .close-btn {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    display: inline-grid;
    place-items: center;
    padding: 0;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-2, #89857e);
    cursor: pointer;
  }
  .close-btn:hover {
    color: var(--ga-ink-0, #f2ede4);
    background: var(--ga-raise, #26221c);
    border-color: var(--ga-line-2, rgba(245, 236, 222, 0.13));
  }

  .settings-body {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .settings-sidebar {
    width: 216px;
    flex-shrink: 0;
    overflow-y: auto;
    padding: 6px 8px 12px;
    background: var(--ga-bar, #100f0d);
    border-right: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }

  .settings-content {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    scroll-padding-top: 96px;
  }

  .settings-footer {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: 44px;
    padding: 0 12px 0 16px;
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    background: var(--ga-bar, #100f0d);
  }
  .settings-footer .primary-btn { min-width: 84px; }

  @media (max-width: 1360px) {
    .settings-sidebar { width: 200px; }
  }
  @media (max-height: 820px) {
    .settings-overlay { padding: 12px; }
    .settings-panel { height: calc(100vh - 24px); }
  }
  @media (min-width: 1800px) and (min-height: 1000px) {
    .settings-panel {
      max-width: 1120px !important;
      height: min(840px, calc(100vh - 64px));
    }
  }
</style>
