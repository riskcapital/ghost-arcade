<script lang="ts">
  /**
   * File → Export for iPad…: the open show as one .ghostshow file the iPad app opens.
   * Options, the "Before you export" list and the size and time it will take, then the save
   * dialog, progress (it can be cancelled; a cancelled export leaves no file) and how to get
   * the file onto the iPad. The work is in $lib/ipadShow/dialog (run.ts).
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import { invoke, isMac } from '$lib/bridge';
  import { gatherExportSource, projectFacts, type IpadExportSource, type ProjectFacts } from '$lib/ipadShow/dialog/inputs';
  import { cancelPackage, planExport, runExport, type DialogOptions, type ExportResult, type ExportStep, type PlannedExport } from '$lib/ipadShow/dialog/run';
  import { formatBytes, formatPrepareTime } from '$lib/ipadShow/dialog/estimate';
  import { createPaintMaskCollector } from '$lib/ipadShow/dialog/paintMask';
  import { prerenderer } from '$lib/ipadShow/dialog/prerender';
  import '$lib/ipadShow/dialog/prerenderApp';
  import { appPreflightHelpers } from '$lib/ipadShow/dialog/effectInfo';
  import type { PreflightLine } from '$lib/ipadShow/export/preflight';

  let { projectPath = null, onClose }: { projectPath?: string | null; onClose: () => void } = $props();

  let source: IpadExportSource | null = null;
  let facts = $state<ProjectFacts | null>(null);
  const canPrerender = !!prerenderer();
  let options = $state<DialogOptions>({
    tier: 'all', sliceId: undefined, include: { show: true, timeline: true, presets: true, cues: true },
    prerender: canPrerender ? 'video' : 'leave', fps: 30,
  });
  let planned = $state.raw<PlannedExport | null>(null);
  let phase = $state<'options' | 'working' | 'done' | 'error'>('options');
  let step = $state<ExportStep | null>(null);
  let result = $state.raw<ExportResult | null>(null);
  let error = $state('');
  let planError = $state('');
  let cancelling = $state(false);
  let controller: AbortController | null = null;
  let screenSelect = $state<HTMLSelectElement | null>(null);
  let replanTimer: ReturnType<typeof setTimeout> | null = null;
  const masks = createPaintMaskCollector();

  function replan() {
    if (!source || !facts) return;
    try {
      planned = planExport(source, $state.snapshot(options) as DialogOptions, facts.screenCount, masks, appPreflightHelpers);
      planError = '';
    } catch (e: any) {
      planned = null;
      planError = e?.message || String(e);
    }
  }

  $effect(() => {
    // Re-plan whenever an option changes (read them all so each one is tracked).
    JSON.stringify(options);
    if (!facts) return;
    if (replanTimer) clearTimeout(replanTimer);
    replanTimer = setTimeout(replan, 30);
  });

  onMount(() => {
    try {
      source = gatherExportSource();
      facts = projectFacts(source.input);
      options.sliceId = facts.screens.length ? facts.defaultScreen : undefined;
    } catch (e: any) {
      error = e?.message || String(e);
      phase = 'error';
    }
    window.addEventListener('keydown', onKey, true);
  });
  onDestroy(() => {
    window.removeEventListener('keydown', onKey, true);
    if (replanTimer) clearTimeout(replanTimer);
    controller?.abort();
  });

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || phase === 'working') return;
    e.stopPropagation();
    onClose();
  }

  const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
  const screenValue = $derived(options.sliceId === null ? '__canvas' : options.sliceId ?? '');
  const runsLine = $derived(planned?.preflight.runsAsDesktop ?? null);
  const groups = $derived(planned?.preflight.groups ?? []);
  const footerSize = $derived(planned ? `About ${formatBytes(planned.estimate.bytes)}` : '');
  const footerTime = $derived(planned ? formatPrepareTime(planned.estimate.seconds) : '');

  const percent = $derived(step && 'total' in step && step.total > 0 ? Math.min(100, Math.floor((step.done / step.total) * 100)) : 0);
  const stepText = $derived.by(() => {
    if (!step) return 'Getting ready…';
    if (step.phase === 'prerendering') return `Pre-rendering ${step.item} · ${Math.floor(step.done)} of ${Math.round(step.total)} s`;
    if (step.phase === 'music') return `Mixing the music · ${step.item}`;
    if (step.phase === 'converting') {
      const n = Math.min(step.total, Math.floor(step.done) + 1);
      return step.item ? `Converting ${n} of ${step.total} · ${step.item}` : `Converting ${n} of ${step.total}`;
    }
    return `Packing · ${percent}%`;
  });

  function setScreen(value: string) {
    options.sliceId = value === '__canvas' ? null : value;
  }

  async function act(line: PreflightLine) {
    if (line.action === 'pre-render') options.prerender = 'video';
    else if (line.action === 'choose-screen') { await tick(); screenSelect?.focus(); }
  }

  async function startExport() {
    if (!planned || !source || !facts) return;
    controller = new AbortController();
    phase = 'working';
    step = null;
    cancelling = false;
    try {
      const done = await runExport(planned, source, { projectPath, name: facts.name }, { signal: controller.signal, onStep: (s) => { step = s; } });
      if (!done) { phase = 'options'; step = null; return; }
      result = done;
      phase = 'done';
    } catch (e: any) {
      error = e?.message || String(e);
      phase = 'error';
    } finally {
      controller = null;
    }
  }

  async function cancel() {
    cancelling = true;
    controller?.abort();
    await cancelPackage();
  }

  function reveal() {
    if (result) invoke('ipad_export_reveal', { path: result.outputPath }).catch(() => {});
  }
</script>

<div class="backdrop modal-backdrop">
  <div role="dialog" aria-modal="true" aria-labelledby="ipad-export-title" class="modal modal-panel" data-ipad-export>
    <header class="modal-header"><h2 id="ipad-export-title">Export for iPad</h2></header>

    {#if phase === 'options' && facts}
      <div class="body">
        <section class="field">
          <span class="field-label">iPad</span>
          <div class="choice-grid" role="radiogroup" aria-label="iPad">
            <button type="button" role="radio" aria-checked={options.tier === 'all'} class="choice" class:active={options.tier === 'all'} onclick={() => (options.tier = 'all')} data-ipad-tier="all">
              <span class="choice-title">Every iPad</span><span class="choice-meta">2018 iPad Pro and later</span>
            </button>
            <button type="button" role="radio" aria-checked={options.tier === 'high'} class="choice" class:active={options.tier === 'high'} onclick={() => (options.tier = 'high')} data-ipad-tier="high">
              <span class="choice-title">M-series iPad Pro</span><span class="choice-meta">Sharper, larger file</span>
            </button>
          </div>
        </section>

        {#if facts.screens.length}
          <section class="field">
            <label class="field-label" for="ipad-export-screen">Which projector does the iPad replace?</label>
            <select id="ipad-export-screen" bind:this={screenSelect} value={screenValue} onchange={(e) => setScreen((e.currentTarget as HTMLSelectElement).value)} data-ipad-screen>
              {#each facts.screens as s (s.sliceId ?? '__canvas')}
                <option value={s.sliceId ?? '__canvas'} class="screen-name">{s.name}</option>
              {/each}
            </select>
          </section>
        {/if}

        {#if facts.hasShow || facts.hasTimeline || facts.hasPresets || facts.hasCues}
          <section class="field">
            <span class="field-label">Include</span>
            <div class="checks">
              {#if facts.hasShow}<label class="check"><input type="checkbox" bind:checked={options.include.show} data-ipad-include="show" /><span>Show (presets with the music)</span></label>{/if}
              {#if facts.hasTimeline}<label class="check"><input type="checkbox" bind:checked={options.include.timeline} data-ipad-include="timeline" /><span>Timeline</span></label>{/if}
              {#if facts.hasPresets}<label class="check"><input type="checkbox" bind:checked={options.include.presets} data-ipad-include="presets" /><span>Presets for recall</span></label>{/if}
              {#if facts.hasCues}<label class="check"><input type="checkbox" bind:checked={options.include.cues} data-ipad-include="cues" /><span>Cue list</span></label>{/if}
            </div>
          </section>
        {/if}

        <div class="row">
          {#if canPrerender}
            <section class="field grow">
              <span class="field-label">Content the iPad can't run</span>
              <div class="choice-grid" role="radiogroup" aria-label="Content the iPad can't run">
                <button type="button" role="radio" aria-checked={options.prerender === 'video'} class="choice compact" class:active={options.prerender === 'video'} onclick={() => (options.prerender = 'video')} data-ipad-prerender="video">Pre-render as video loops</button>
                <button type="button" role="radio" aria-checked={options.prerender === 'leave'} class="choice compact" class:active={options.prerender === 'leave'} onclick={() => (options.prerender = 'leave')} data-ipad-prerender="leave">Leave it out</button>
              </div>
            </section>
          {/if}
          <section class="field">
            <span class="field-label">Output frame rate</span>
            <div class="choice-grid fps" role="radiogroup" aria-label="Output frame rate">
              <button type="button" role="radio" aria-checked={options.fps === 30} class="choice compact" class:active={options.fps === 30} onclick={() => (options.fps = 30)} data-ipad-fps="30">30</button>
              <button type="button" role="radio" aria-checked={options.fps === 60} class="choice compact" class:active={options.fps === 60} onclick={() => (options.fps = 60)} data-ipad-fps="60">60</button>
            </div>
          </section>
        </div>

        <section class="report" aria-labelledby="ipad-export-report" data-ipad-report>
          <h3 id="ipad-export-report">Before you export</h3>
          {#if planError}
            <p class="error" role="alert">{planError}</p>
          {:else if !planned}
            <p class="hint">Checking the show…</p>
          {:else}
            {#if runsLine}<p class="runs">{runsLine}</p>{/if}
            {#if !groups.length}
              <p class="hint">Everything in this show runs on the iPad.</p>
            {/if}
            {#each groups as group (group.category)}
              <div class="group">
                <h4>{group.title}</h4>
                <ul>
                  {#each group.lines as line (line.id)}
                    <li>
                      <span class="line-text">{line.text}</span>
                      {#if line.actionLabel && !(line.action === 'pre-render' && (!canPrerender || options.prerender === 'video'))}
                        <button type="button" class="secondary secondary-btn small" onclick={() => act(line)}>{line.actionLabel}</button>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </div>
            {/each}
          {/if}
        </section>
      </div>
      <footer>
        <span class="estimate" data-ipad-estimate>{#if planned}<span>{footerSize}</span> · <span>{footerTime}</span>{/if}</span>
        <button class="secondary secondary-btn" onclick={onClose}>Cancel</button>
        <button class="primary primary-btn" disabled={!planned} onclick={startExport} data-ipad-export-go>Export…</button>
      </footer>
    {:else if phase === 'working'}
      <div class="body">
        <p data-ipad-step>{stepText}</p>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}><span style="width:{percent}%"></span></div>
      </div>
      <footer><button class="secondary secondary-btn" disabled={cancelling} onclick={cancel} data-ipad-cancel>{cancelling ? 'Canceling…' : 'Cancel'}</button></footer>
    {:else if phase === 'done' && result}
      <div class="body" data-ipad-done>
        <p class="ready">Ready: <span class="file-name" translate="no">{fileName(result.outputPath)}</span> ({formatBytes(result.bytes)})</p>
        <p class="result" translate="no">{result.outputPath}</p>
        <ul class="send">
          <li>USB drive or SD card: copy it, then open it from Files on the iPad.</li>
          <li>Cable: Apple Devices app → your iPad → Files → Ghost Arcade.</li>
          <li>iCloud Drive, OneDrive, Dropbox: put it there, open it from Files.</li>
          {#if isMac}<li>AirDrop: send it to the iPad.</li>{/if}
        </ul>
      </div>
      <footer>
        <button class="secondary secondary-btn" onclick={reveal}>Show in folder</button>
        <button class="primary primary-btn" onclick={onClose}>Done</button>
      </footer>
    {:else}
      <div class="body"><p class="error" role="alert">{error || 'The show could not be read.'}</p></div>
      <footer><button class="secondary secondary-btn" onclick={onClose}>Close</button></footer>
    {/if}
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .backdrop {
    background: color-mix(in srgb, var(--ga-void, #0a0908) 76%, transparent);
    backdrop-filter: blur(8px);
  }
  .modal {
    width: min(620px, 92vw);
    max-height: 88vh;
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
  header {
    display: flex;
    align-items: center;
    padding: 12px 16px;
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  h2 {
    margin: 0;
    font-size: var(--ga-text-heading);
    font-weight: var(--ga-weight-title);
    line-height: 1.3;
    color: var(--ga-ink-0, #f2ede4);
  }
  .body { padding: 12px 16px; overflow-y: auto; min-height: 0; }
  p { line-height: 1.5; margin: 6px 0; }
  .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; min-width: 0; }
  .field.grow { flex: 1; }
  .field-label { font-size: var(--ga-text-meta); font-weight: var(--ga-weight-control); color: var(--ga-ink-2, #89857e); }
  .row { display: flex; gap: 12px; flex-wrap: wrap; }
  select {
    box-sizing: border-box;
    height: var(--ga-control-h);
    background-color: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-0, #f2ede4);
    border-radius: var(--ga-r-hard, 5px);
    padding: 0 26px 0 8px;
    font-size: var(--ga-text-control);
    font-family: inherit;
  }
  select:focus { border-color: var(--ga-selection-line, #5278ff); outline: none; }
  .choice-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .choice-grid.fps { grid-template-columns: repeat(2, minmax(48px, auto)); }
  .choice {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    padding: 6px 10px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    color: var(--ga-ink-1, #ada9a2);
    font: inherit;
    font-size: var(--ga-text-control);
    text-align: left;
    cursor: pointer;
  }
  .choice.compact { min-height: var(--ga-control-h); padding: 4px 10px; align-items: center; text-align: center; }
  .choice:hover:not(.active) { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .choice.active {
    background: var(--ga-selection-bg, #1f3170);
    border-color: var(--ga-selection-line, #5278ff);
    color: var(--ga-selection-ink, #e0e8ff);
  }
  .choice-title { font-weight: var(--ga-weight-control); }
  .choice-meta { font-size: var(--ga-text-meta); color: var(--ga-ink-2, #89857e); }
  .choice.active .choice-meta { color: inherit; opacity: 0.8; }
  .checks { display: flex; flex-wrap: wrap; gap: 6px 16px; }
  .check { display: inline-flex; align-items: center; gap: 6px; color: var(--ga-ink-1, #ada9a2); cursor: pointer; }
  .check input { margin: 0; accent-color: var(--ga-selection-line, #5278ff); }
  .report {
    margin-top: 4px;
    padding: 10px 12px;
    background: var(--ga-slot, #060504);
    border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    border-radius: var(--ga-r-hard, 5px);
  }
  h3, h4 { margin: 0; color: var(--ga-ink-0, #f2ede4); font-weight: var(--ga-weight-title); }
  h3 { font-size: var(--ga-text-body); margin-bottom: 4px; }
  h4 { font-size: var(--ga-text-meta); color: var(--ga-ink-2, #89857e); margin-top: 10px; text-transform: none; }
  .group ul, .send { list-style: none; margin: 4px 0 0; padding: 0; }
  .group li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 4px 0;
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .group li:first-child { border-top: none; }
  .line-text { min-width: 0; line-height: 1.45; overflow-wrap: anywhere; }
  .runs, .hint { color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta); }
  .send li { padding: 3px 0; line-height: 1.45; }
  .ready { color: var(--ga-ink-0, #f2ede4); }
  .result { overflow-wrap: anywhere; color: var(--ga-ink-2, #89857e); font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace); font-size: var(--ga-text-meta); }
  .error { color: #ffad9c; }
  .bar { height: 6px; border-radius: 3px; background: var(--ga-slot, #060504); border: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); overflow: hidden; margin-top: 12px; }
  .bar span { display: block; height: 100%; background: var(--ga-selection-line, #5278ff); transition: width .15s linear; }
  footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
  }
  .estimate { margin-right: auto; min-width: 0; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-meta); }
  .secondary,
  .primary {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    height: var(--ga-bar-control-h);
    padding: 0 14px;
    border-radius: var(--ga-r-hard, 5px);
    font: inherit;
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-control);
    white-space: nowrap;
    cursor: pointer;
    transition: color 0.12s, border-color 0.12s, filter 0.12s;
  }
  .secondary.small { height: var(--ga-control-h); padding: 0 10px; font-size: var(--ga-text-meta); }
  .secondary {
    background: var(--ga-raise, #26221c);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    color: var(--ga-ink-1, #ada9a2);
  }
  .secondary:hover:not(:disabled) { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .primary {
    background: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-ink-0, #f2ede4);
    color: var(--ga-void, #0a0908);
  }
  .primary:hover:not(:disabled) { filter: brightness(1.06); }
  .secondary:disabled,
  .primary:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
