<script lang="ts">
  /**
   * The Studio workspace: a tab strip under the app's header.
   *
   *   Audio Lab       the paid add-on. Its Studio view is VJ mode's own
   *                   full-screen instrument (the clip grid, the deck and
   *                   tray switches), so the tab takes you there; locked,
   *                   it shows the add-on's lock as a layer of it does.
   *   Analog Synth    the real synth rack, docked for a synth layer (the
   *                   selected one, else the first; a picker for several).
   *   Light Painting  the Light Painting layers: pick one to draw it in Map.
   *
   * The output keeps running underneath: switching here never touches it.
   */
  import { onMount } from 'svelte';
  import AnalogSynthStudio from '../components/AnalogSynthStudio.svelte';
  import AddonLock from '../components/addons/AddonLock.svelte';
  import { addonAccess } from '../addons/addonAccess';
  import { project } from '../stores/layers';
  import { musicStudio } from '../music/musicStudioStore';
  import { setWorkspaceView } from '../stores/workspaceView';
  import type { IntegratedEffectSource, Layer } from '../types';

  type Tab = 'audiolab' | 'synth' | 'lightpainting';
  const TABS: { id: Tab; label: string; tag: string; d: string }[] = [
    { id: 'audiolab', label: 'Audio Lab', tag: 'Add-on', d: 'M3 12h3l2-6 4 12 2-6h7' },
    { id: 'synth', label: 'Analog Synth', tag: '', d: 'M4 17c3 0 3-10 6-10s3 10 6 10 2-5 4-5' },
    { id: 'lightpainting', label: 'Light Painting', tag: '', d: 'M4 20c4-1 6-6 9-9l4-4 2 2-4 4c-3 3-8 5-9 9z' },
  ];
  const TAB_KEY = 'ga.studio.tab';
  function loadTab(): Tab {
    try {
      const t = localStorage.getItem(TAB_KEY);
      return TABS.some((x) => x.id === t) ? (t as Tab) : 'synth';
    } catch { return 'synth'; }
  }
  let tab = $state<Tab>(loadTab());
  function pick(t: Tab) {
    tab = t;
    try { localStorage.setItem(TAB_KEY, t); } catch { /* private window */ }
  }

  // Under the app's header: the strip, then the tab's page.
  let headerBottom = $state(48);
  onMount(() => {
    const header = document.querySelector('header.toolbar');
    if (!header) return;
    const measure = () => { headerBottom = Math.round(header.getBoundingClientRect().bottom); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    return () => ro.disconnect();
  });

  // The docked synth rack is portaled to <body>: the page's top goes on the root.
  $effect(() => {
    document.documentElement.style.setProperty('--ga-studio-top', `${headerBottom + 38}px`);
  });
  onMount(() => () => document.documentElement.style.removeProperty('--ga-studio-top'));

  // ── Analog Synth ──
  const isSynth = (l: Layer) => (l.source as { effectSource?: { effectType?: string } } | undefined)?.effectSource?.effectType === 'videosynth';
  const synthLayers = $derived($project.layers.filter(isSynth));
  let chosenId = $state<string | null>(null);
  const synthLayer = $derived(
    synthLayers.find((l) => l.id === chosenId)
      ?? synthLayers.find((l) => l.id === $project.selectedLayerId)
      ?? synthLayers[0]
      ?? null,
  );
  const synthSource = $derived((synthLayer?.source as { effectSource?: Record<string, unknown> } | undefined)?.effectSource ?? null);
  function patchSynth(patch: Record<string, unknown>, gesture?: string) {
    const layer = synthLayer;
    const src = layer?.source;
    if (!layer || !src?.effectSource) return;
    project.setLayerSource(layer.id, { ...src, effectSource: { ...src.effectSource, ...patch } as IntegratedEffectSource }, { gesture });
  }

  // ── Audio Lab ──
  function openAudioLab() {
    musicStudio.setStudioView(true);
    setWorkspaceView('perform');
  }

  // ── Light Painting ──
  const lpLayers = $derived($project.layers.filter((l) => l.type === 'lightpainting'));
  function drawLayer(id: string) {
    project.selectLayer(id);
    setWorkspaceView('map');
  }
</script>

<div class="studio-ws" data-studio-workspace>
  <div class="strip" style:top="{headerBottom}px" role="tablist" aria-label="Studio">
    {#each TABS as t (t.id)}
      <button role="tab" class:on={tab === t.id} aria-selected={tab === t.id} onclick={() => pick(t.id)} data-studio-tab={t.id}>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d={t.d} /></svg>
        <span>{t.label}</span>
        {#if t.tag}<span class="tag">{t.tag}</span>{/if}
      </button>
    {/each}
    <span class="grow"></span>
    {#if tab === 'synth' && synthLayer}
      <span class="hint"><span class="dot" aria-hidden="true"></span>Output keeps running while you patch · synth feeds layer</span>
      {#if synthLayers.length > 1}
        <select class="layer-pick" value={synthLayer.id} onchange={(e) => (chosenId = e.currentTarget.value)} aria-label="Synth layer" data-studio-synth-layer>
          {#each synthLayers as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      {:else}
        <b class="layer-name">{synthLayer.name}</b>
      {/if}
    {/if}
  </div>

  {#if tab === 'synth'}
    {#if !$addonAccess['addon.analog-synth']}
      <div class="page"><div class="card"><h3>Analog Synth</h3><AddonLock product="addon.analog-synth" /></div></div>
    {:else if synthLayer && synthSource}
      {#key synthLayer.id}
        <AnalogSynthStudio docked effectSource={synthSource}
          layers={$project.layers.filter((l) => l.id !== synthLayer.id).map((l) => ({ id: l.id, name: l.name }))}
          onpatch={patchSynth} onclose={() => {}} />
      {/key}
    {:else}
      <div class="page"><div class="card" data-studio-empty="synth">
        <h3>No Analog Synth layer yet</h3>
        <p>Add one in Map from the Media Library: Plugins › Analog Synth. Its rack opens here, with the cables and the live output.</p>
        <button class="btn" onclick={() => setWorkspaceView('map')}>Go to Map</button>
      </div></div>
    {/if}
  {:else if tab === 'audiolab'}
    <div class="page"><div class="card" data-studio-audiolab>
      <h3>Audio Lab</h3>
      {#if $addonAccess['addon.audio-lab']}
        <p>Audio Lab plays next to the VJ decks: its instruments launch clips and the decks mix them. It opens in Perform, and the music keeps playing when you come back.</p>
        <button class="btn primary" onclick={openAudioLab} data-studio-open-audiolab>Open Audio Lab</button>
      {:else}
        <AddonLock product="addon.audio-lab" />
      {/if}
    </div></div>
  {:else}
    <div class="page"><div class="card" data-studio-lightpainting>
      <h3>Light Painting</h3>
      {#if lpLayers.length}
        <p>Pick a layer to draw on it in Map.</p>
        <ul class="lp-list">
          {#each lpLayers as l (l.id)}
            <li><button class="btn" onclick={() => drawLayer(l.id)} data-studio-lp={l.id}>{l.name}</button></li>
          {/each}
        </ul>
      {:else}
        <p>No Light Painting layer yet. Add one in Map with + Add layer › Light painting, then draw on the canvas.</p>
        <button class="btn" onclick={() => setWorkspaceView('map')}>Go to Map</button>
      {/if}
    </div></div>
  {/if}
</div>

<style>
  .strip {
    position: fixed;
    left: 0;
    right: 0;
    height: 38px;
    z-index: 901;
    display: flex;
    align-items: stretch;
    gap: 2px;
    padding: 0 10px;
    box-sizing: border-box;
    background: var(--ga-surface-2, #121318);
    border-bottom: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07));
    font-size: var(--ga-text-control, 12px);
  }
  .strip > button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    border: 0;
    background: transparent;
    color: var(--ga-ink-2, #89857e);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .strip > button:hover { color: var(--ga-ink-1, #ada9a2); }
  .strip > button.on {
    color: var(--ga-ink-0, #f2ede4);
    font-weight: 600;
    background: var(--ga-blue-a16, rgba(82, 120, 255, 0.16));
    box-shadow: inset 0 -2px 0 var(--ga-blue-500, #5278ff);
  }
  .strip svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .tag { font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ga-ink-3, #6b675f); margin-left: 2px; }
  .grow { flex: 1; }
  .hint { display: flex; align-items: center; gap: 8px; color: var(--ga-ink-2, #89857e); font-size: 11px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ga-live, #3fd07f); box-shadow: 0 0 6px var(--ga-live, #3fd07f); }
  .layer-name { align-self: center; margin-left: 6px; color: var(--ga-ink-1, #ada9a2); font-weight: 600; font-size: 11px; }
  .layer-pick { align-self: center; margin-left: 6px; height: 24px; background: var(--ga-card, #16140f); color: var(--ga-ink-0, #f2ede4); border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 4px); font: inherit; font-size: 11px; }
  .page {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    top: var(--ga-studio-top);
    z-index: 900;
    display: grid;
    place-items: start center;
    padding-top: 64px;
    background: var(--ga-ground, #0b0a09);
    overflow: auto;
  }
  .card {
    width: min(520px, 92vw);
    padding: 20px 22px;
    background: var(--ga-card, #16140f);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-soft, 6px);
    color: var(--ga-ink-1, #ada9a2);
    font-size: var(--ga-text-body, 12px);
    line-height: 1.5;
  }
  .card h3 { margin: 0 0 8px; color: var(--ga-ink-0, #f2ede4); font-size: 15px; font-weight: 600; }
  .card p { margin: 0 0 14px; }
  .btn {
    height: var(--ga-bar-control-h, 30px);
    padding: 0 14px;
    background: var(--ga-raise, #26221c);
    color: var(--ga-ink-0, #f2ede4);
    border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13));
    border-radius: var(--ga-r-hard, 5px);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .btn:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); }
  .btn.primary { background: var(--ga-blue-500, #5278ff); border-color: transparent; color: #fff; }
  .lp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
</style>
