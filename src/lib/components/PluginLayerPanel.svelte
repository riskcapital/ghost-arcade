<script lang="ts">
  import { onMount } from 'svelte';
  import { mediaPipeSource } from '../mediapipe/mediaPipeSource';
  import { HAND_FX_FACE_MODES } from '../renderer/nativeHandFxField';
  import { HAND_FX_BODY_MODES as FIELD_BODY_MODES } from '../renderer/nativeHandFxField';
  import { apparitionAvailable } from '../features';
  import { importBvhFile } from '../dancer/importMotion';
  import { DANCER_LIBRARY, DANCER_SOURCE_CREDIT } from '../dancer/catalog';
  // Body modes, the Apparition body looks included.
  const HAND_FX_BODY_MODES = [...FIELD_BODY_MODES, 'phantombody', 'bodywaves', 'bodyribbons', 'bodyecho', 'bodydust'];
  let motionInput: HTMLInputElement | null = null;
  let motionMessage = '';
  async function importMotion(file: File | undefined) {
    if (!file) return;
    motionMessage = 'Reading the motion…';
    try {
      const { seconds, ...motion } = await importBvhFile(file);
      const base = onUpdateEffectSource ? effectSource : ($selectedLayer?.source?.effectSource ?? effectSource);
      if (base) commitEffectSource({ ...base, handfxDancer: 'imported', handfxDancerMotion: motion } as IntegratedEffectSource);
      motionMessage = `${motion.name}: a ${seconds.toFixed(1)} s loop`;
    } catch (error) {
      motionMessage = `This file could not be used. ${error instanceof Error ? error.message : ''}`.trim();
    }
    if (motionInput) motionInput.value = '';
  }
  function dancerCredit(id: string): string {
    const entry = DANCER_LIBRARY.find((d) => d.id === id);
    return entry ? DANCER_SOURCE_CREDIT[entry.source] : '';
  }
  function dancerName(): string {
    const id = getVal('handfxDancer', DANCER_LIBRARY[0].id);
    if (id === 'imported') return (getVal('handfxDancerMotion', null) as { name?: string } | null)?.name ?? 'Imported motion';
    return DANCER_LIBRARY.find((d) => d.id === id)?.name ?? '';
  }
  let handStatus = '';
  onMount(() => {
    const refresh = () => {
      if (effectSource?.effectType !== 'handfx') return;
      const mode = getVal('handfxMode', 'bridge');
      const wantsBody = HAND_FX_BODY_MODES.includes(mode), wantsFace = HAND_FX_FACE_MODES.includes(mode);
      if (getVal('handfxInput', 'live') === 'dancer') { handStatus = `Dancer loop · ${dancerName()}`; return; }
      if (getVal('handfxInput', 'live') === 'demo') { handStatus = wantsBody ? 'Rehearsal · virtual dancer' : wantsFace ? 'Rehearsal · virtual face' : 'Rehearsal · virtual hands'; return; }
      const error = mediaPipeSource.getError();
      if (error) { handStatus = `Camera error: ${error}`; return; }
      if (mediaPipeSource.isStarting()) { handStatus = wantsBody ? 'Starting camera and loading body tracker…' : wantsFace ? 'Starting camera and loading face tracker…' : 'Starting camera and loading hand tracker…'; return; }
      if (wantsBody || wantsFace) {
        const frame = mediaPipeSource.getLastFrame();
        const seen = wantsBody ? !!frame.pose?.length : !!frame.face?.length;
        handStatus = !mediaPipeSource.isRunning() ? 'Waiting for camera'
          : seen ? (wantsBody ? 'Body tracked' : 'Face tracked')
          : wantsBody ? 'Camera ready · step back until your whole body is in view' : 'Camera ready · bring your face into view';
        return;
      }
      const count = mediaPipeSource.getLastFrame().hands.length;
      handStatus = mediaPipeSource.isRunning()
        ? count ? `${count} hand${count === 1 ? '' : 's'} tracked${getVal('handfxMode', 'bridge') === 'bridge' && count < 2 ? ' · Energy Bridge needs two hands' : ''}` : 'Camera ready · bring your hands into view'
        : 'Waiting for camera';
    };
    refresh();
    const timer = setInterval(refresh, 300);
    return () => clearInterval(timer);
  });
  import { project, selectedLayerId, selectedLayer } from '../stores/layers';
  import { getPluginByEffectType } from '../plugins/registry';
  import type { MediaSource, IntegratedEffectSource } from '../types';
  import HydraPanel from './HydraPanel.svelte';
  import MusicStudioPanel from './MusicStudioPanel.svelte';
  import { addonFor } from '../plugins/addons';
  import { addonAccess } from '../addons/addonAccess';
  import AddonLock from './addons/AddonLock.svelte';
  import AudioLabIcon from './AudioLabIcon.svelte';
  import { STUDIO_PLUGIN_ID } from '../music/studioPlugin';

  export let source: MediaSource | null = null;
  export let onUpdateEffectSource: ((next: IntegratedEffectSource) => void) | null = null;
  export let controlLayerId: string | null = null;
  export let midiPrefix = 'map:plugin';
  /** Layers the plugin can take a picture from (the VJ deck passes its rows); the project's layers when not given. */
  export let inputLayers: { id: string; name: string }[] | null = null;

  // Resolve the plugin manifest from the source
  $: effectSource = source?.effectSource ?? null;
  $: pluginManifest = effectSource
    ? getPluginByEffectType(effectSource.effectType)
    : null;
  $: panelLayerId = controlLayerId ?? $selectedLayerId ?? '';
  // The guide follows the look and the motion source as they change.
  $: handMode = String((effectSource as Record<string, unknown> | null)?.handfxMode ?? 'bridge');
  $: handInput = String((effectSource as Record<string, unknown> | null)?.handfxInput ?? 'live');
  // Analog Synth's panel (its presets and controls) loads once the add-on is
  // unlocked and a synth layer is shown.
  let AnalogSynthPanel: typeof import('./AnalogSynthPanel.svelte').default | null = null;
  let synthPanelLoading = false;
  $: if (!AnalogSynthPanel && !synthPanelLoading && $addonAccess['addon.analog-synth'] && effectSource?.effectType === 'videosynth') {
    synthPanelLoading = true;
    void import('./AnalogSynthPanel.svelte').then((m) => { AnalogSynthPanel = m.default; });
  }
  // A layer from an add-on that is locked here: say so, offer Try / Buy, change nothing.
  $: absentAddon = (() => {
    const addon = effectSource ? addonFor(effectSource.effectType) : null;
    return addon && !$addonAccess[addon.id] ? addon : null;
  })();

  // Get current value of a param from the effectSource
  function getVal(paramKey: string, defaultVal: any): any {
    if (!effectSource) return defaultVal;
    return (effectSource as any)[paramKey] ?? defaultVal;
  }

  /** `gesture` names a continuous edit (a slider drag): it is one undo step. */
  function commitEffectSource(updated: IntegratedEffectSource, gesture?: string) {
    if (onUpdateEffectSource) {
      onUpdateEffectSource(updated);
      return;
    }

    if (!$selectedLayerId) return;
    const layerId = $selectedLayerId;
    const layer = $selectedLayer;
    if (!layer?.source?.effectSource) return;
    project.setLayerSource(layerId, {
      ...layer.source,
      effectSource: updated,
    }, { gesture });
  }

  // Update a single param on the current effectSource. Mapping mode writes
  // through project.setLayerSource; VJ mode supplies onUpdateEffectSource.
  function setParam(paramKey: string, value: any, gesture?: string) {
    if (!effectSource) return;

    const base = onUpdateEffectSource
      ? effectSource
      : ($selectedLayer?.source?.effectSource ?? effectSource);
    const updated: IntegratedEffectSource = {
      ...base,
      [paramKey]: value,
    };

    commitEffectSource(updated, gesture);
  }

  function changeMovement(direction: -1 | 1 | 'random') {
    const key = effectSource?.effectType === 'ghostfx' ? 'ghostfxScenePreset' : 'handfxMode';
    const def = pluginManifest?.paramDefs.find(def => def.param === key);
    const options = def?.options ?? [];
    if (options.length < 2) return;
    const current = Math.max(0, options.findIndex(option => option.value === getVal(key, def?.default)));
    const step = direction === 'random' ? 1 + Math.floor(Math.random() * (options.length - 1)) : direction;
    setParam(key, options[(current + step + options.length) % options.length].value);
  }

  const gestureGuides: Record<string, string> = {
    bridge: 'Two hands stretch the bridge. Move them together to compress its energy.',
    orbit: 'Each palm carries an orbital field. Pinch to contract it; open your hand to expand.',
    lasers: 'Spread your fingers to fan the beams. Rotate your hands to aim them.',
    portal: 'Carry a star tunnel in each palm. Pinch to narrow it; open to expand the gates.',
    web: 'Spread your fingers to stretch an electric web. Curl and rotate your hands to reshape it.',
    silk: 'Open your hands to unfurl flowing silk. Aim with your wrist; pinch to gather the strands.',
    bursts: 'Pinch thumb and index to spray. Release to let the particles drift away.',
    bodyswarm: 'Your body is made of sparks. Stand still to hold your shape; move fast to throw it off.',
    bodyflow: 'The frame is a fluid and your body stirs it. Sweep an arm to send a wave across the screen.',
    bodyaura: 'A burning outline follows you. Wrists and ankles draw ribbons of light as they move.',
    facemask: 'Your face is a mask of light. Change expression fast to shatter it; hold still and it reforms.',
    facestream: 'Open your mouth to breathe out light. Turn your head to aim it; raise your brows to lift it.',
    bodywaves: 'Every beat sheds a wave of light off the body. Trails sets how far the waves travel.',
    bodyribbons: 'Hands, feet and head draw ribbons of light. Linger sets how long they stay.',
    bodyecho: 'Fading copies of the last moves follow the body. Trails sets the gap between them.',
    bodydust: 'The body is made of sand. Fast moves blow the grains off; they drift down and gather again.',
  };

  function colorToHex(value: any, fallback: any): string {
    const color = Array.isArray(value) ? value : fallback;
    if (typeof color === 'string') return color.startsWith('#') ? color : `#${color}`;
    const parts = [0, 1, 2].map((i) => {
      const n = Math.max(0, Math.min(1, Number(color?.[i] ?? 0)));
      return Math.round(n * 255).toString(16).padStart(2, '0');
    });
    return `#${parts.join('')}`;
  }

  function hexToRgbArray(hex: string): [number, number, number] {
    return [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
    ];
  }

  function handleHydraPresetSelect(preset: { name: string; code: string }) {
    if (!effectSource || !onUpdateEffectSource) return;
    commitEffectSource({
      ...effectSource,
      hydraSketchName: preset.name,
      hydraSketchCode: preset.code,
    } as IntegratedEffectSource);
  }

  // Format a number for display based on step size
  function fmt(val: any, step?: number): string {
    if (typeof val !== 'number') return String(val);
    if (step && step < 0.001) return val.toFixed(5);
    if (step && step < 0.01) return val.toFixed(3);
    if (step && step < 0.1) return val.toFixed(2);
    return val.toFixed(1);
  }
</script>

{#if absentAddon}
  <div data-help-page="custom-effects" class="panel-empty addon-missing" role="note">
    <p>Made with {absentAddon.name}, an add-on that isn't unlocked on this computer. The layer's settings are kept.</p>
    <AddonLock product={absentAddon.id} />
  </div>
{:else if !pluginManifest || !effectSource}
  <div data-help-page="custom-effects" class="panel-empty">
    <p>No plugin controls</p>
  </div>
{:else}
  <div data-help-page="custom-effects" class="plugin-panel">
    <!-- Header -->
    <div class="panel-header">
      <span class="header-icon">{#if pluginManifest.id === STUDIO_PLUGIN_ID}<AudioLabIcon size={18} />{:else}{pluginManifest.icon}{/if}</span>
      <div class="header-text">
        <span class="header-title">{pluginManifest.name}</span>
        <span class="header-version">v{pluginManifest.version} · {pluginManifest.author}</span>
      </div>
    </div>

    <!-- Powered-by credit for plugins wrapping third-party engines.
         Originals (FluidGen, Particles3D) omit poweredBy and skip this. -->
    {#if pluginManifest.poweredBy}
      <div class="powered-by">
        <span class="pb-label">powered by</span>
        {#if pluginManifest.poweredBy.url}
          <a
            href={pluginManifest.poweredBy.url}
            target="_blank"
            rel="noopener noreferrer"
            class="pb-engine"
            title={pluginManifest.poweredBy.url}
          >{pluginManifest.poweredBy.engine}</a>
        {:else}
          <span class="pb-engine">{pluginManifest.poweredBy.engine}</span>
        {/if}
        {#if pluginManifest.poweredBy.authors}
          <span class="pb-authors">— {pluginManifest.poweredBy.authors}</span>
        {/if}
        {#if pluginManifest.poweredBy.license}
          <span class="pb-license">{pluginManifest.poweredBy.license}</span>
        {/if}
      </div>
    {/if}

    <!-- Plugin-specific custom panel (rendered above the generic controls) -->
    {#if effectSource.effectType === 'hydra' && panelLayerId}
      <HydraPanel
        layerId={panelLayerId}
        onPresetSelect={onUpdateEffectSource ? handleHydraPresetSelect : null}
      />
    {/if}
    {#if effectSource.effectType === 'music-studio'}
      <MusicStudioPanel source={effectSource} onchange={(next, gesture) => commitEffectSource(next as IntegratedEffectSource, gesture)} />
    {/if}

    {#if effectSource.effectType === 'ghostfx' || effectSource.effectType === 'handfx'}
      <div class="movement-nav" aria-label="Visual movements">
        <button title="Previous movement" onclick={() => changeMovement(-1)}>← Previous</button>
        <button title="Choose a different random movement" onclick={() => changeMovement('random')}>Shuffle</button>
        <button title="Next movement" onclick={() => changeMovement(1)}>Next →</button>
      </div>
    {/if}
    {#if effectSource.effectType === 'ghostfx'}
      <div class="handfx-guide">
        <span class="handfx-eyebrow">Audio / motion / light</span>
        <p>Choose a movement, then shape its motion and light. Audio follows the app’s connected input; visuals keep moving in silence.</p>
      </div>
    {/if}
    {#if effectSource.effectType === 'handfx'}
      <div class="handfx-guide">
        <span class="handfx-eyebrow">{HAND_FX_BODY_MODES.includes(handMode) ? 'Body performance' : HAND_FX_FACE_MODES.includes(handMode) ? 'Face performance' : 'Hand performance'}</span>
        <p role="status">{handStatus}</p>
        <p>{handInput === 'dancer' ? 'A recorded dancer moves the look. Lock to the beat fits the loop to whole bars of the song.' : handInput === 'demo' ? 'Rehearsal plays a virtual performer. Switch to Live camera to perform.' : HAND_FX_BODY_MODES.includes(handMode) ? 'Step back so the camera sees your whole body. Show camera and Camera opacity control the camera background; tracking stays on.' : HAND_FX_FACE_MODES.includes(handMode) ? 'Face the camera. Show camera and Camera opacity control the camera background; tracking stays on.' : 'Bring your hands into view. Show camera and Camera opacity control the selfie background; tracking stays on.'}</p>
        <p class="handfx-gesture">{gestureGuides[handMode] ?? 'Move your hands to shape the visual. Layer it over video using Add or Screen blend.'}</p>
      </div>
    {/if}

    {#if effectSource.effectType === 'videosynth'}
      {#if AnalogSynthPanel}
      <svelte:component
        this={AnalogSynthPanel}
        effectSource={effectSource as unknown as Record<string, unknown>}
        layers={inputLayers ?? $project.layers.filter((l) => l.id !== panelLayerId).map((l) => ({ id: l.id, name: l.name }))}
        {midiPrefix}
        onpatch={(patch: Record<string, unknown>, gesture?: string) => {
          const base = onUpdateEffectSource ? effectSource : ($selectedLayer?.source?.effectSource ?? effectSource);
          if (base) commitEffectSource({ ...base, ...patch } as IntegratedEffectSource, gesture);
        }}
      />
      {/if}
    {:else}
    <!-- All controls, flat -->
    <div class="controls">
      {#each pluginManifest.paramDefs as def (def.param)}
        {#if (!def.showWhen || (def.showWhen.values || []).includes(getVal(def.showWhen.param, undefined))) && !(effectSource.effectType === 'handfx' && ['handfxTrailColorMode', 'handfxInkColorMode', 'handfxSprayColorMode'].includes(def.param) && getVal('handfxPalette', 'legacy') !== 'legacy')}
        {#if def.type === 'select'}
          {@const optValues = (def.options ?? []).map(o => String(o.value))}
          <div
            class="control-row"
            data-midi-path={`${midiPrefix}:${def.param}`}
            data-midi-label={def.name}
            data-midi-min={0}
            data-midi-max={Math.max(0, optValues.length - 1)}
            data-midi-step={1}
            data-midi-discrete={optValues.join(',')}
          >
            <span class="label">{def.name}</span>
            {#if effectSource.effectType === 'handfx' || effectSource.effectType === 'ghostfx'}
              <select aria-label={def.name} value={getVal(def.param, def.default)} onchange={(e) => setParam(def.param, def.options?.find(opt => String(opt.value) === e.currentTarget.value)?.value ?? e.currentTarget.value)}>
                {#each (def.options || []) as opt}{@const off = opt.engine === 'apparition' && !apparitionAvailable()}<option value={opt.value} disabled={opt.disabled || off} title={off ? 'Needs the Apparition engine' : undefined}>{opt.label}</option>{/each}
              </select>
            {:else}
            <div class="select-row">
              {#each (def.options || []) as opt}
                <button
                  class="sel-btn"
                  class:active={getVal(def.param, def.default) === opt.value}
                  onclick={() => setParam(def.param, opt.value)}
                >{opt.label}</button>
              {/each}
            </div>
            {/if}
          </div>
          {#if def.param === 'handfxDancer'}
            <div class="control-row motion-row">
              <span class="label">Motion</span>
              <button class="motion-import" onclick={() => motionInput?.click()}>Import motion (BVH)…</button>
              <input bind:this={motionInput} type="file" accept=".bvh" hidden onchange={(e) => importMotion(e.currentTarget.files?.[0])} />
            </div>
            {#if motionMessage}<p class="motion-message" role="status">{motionMessage}</p>{/if}
            {#if dancerCredit(getVal('handfxDancer', def.default))}<p class="motion-message">{dancerCredit(getVal('handfxDancer', def.default))}</p>{/if}
          {/if}

        {:else if def.type === 'toggle'}
          <div class="control-row toggle-row">
            <span class="label">{def.name}</span>
            <button
              class="toggle-btn"
              class:active={!!getVal(def.param, def.default)}
              onclick={() => setParam(def.param, !getVal(def.param, def.default))}
              data-midi-path={`${midiPrefix}:${def.param}`}
              data-midi-label={def.name}
              data-midi-min={0}
              data-midi-max={1}
              data-midi-step={1}
              data-midi-mode="toggle"
            >
              {getVal(def.param, def.default) ? 'On' : 'Off'}
            </button>
          </div>

        {:else if def.type === 'slider'}
          <div class="control-row slider-row">
            <span class="label">{def.name}</span>
            <input
              type="range"
              min={def.min}
              max={def.max}
              step={def.step}
              value={getVal(def.param, def.default)}
              oninput={(e) => setParam(def.param, parseFloat((e.target as HTMLInputElement).value), def.param)}
              data-midi-path={`${midiPrefix}:${def.param}`}
              data-midi-label={def.name}
              data-midi-min={def.min ?? 0}
              data-midi-max={def.max ?? 1}
              data-midi-step={def.step ?? 0.01}
            />
            <span class="val">{fmt(getVal(def.param, def.default), def.step)}</span>
          </div>
        {:else if def.type === 'color'}
          <div class="control-row color-row">
            <span class="label">{def.name}</span>
            <input
              type="color"
              value={colorToHex(getVal(def.param, def.default), def.default)}
              oninput={(e) => setParam(def.param, hexToRgbArray((e.target as HTMLInputElement).value), def.param)}
              data-midi-path={`${midiPrefix}:${def.param}`}
              data-midi-label={def.name}
            />
          </div>
        {/if}
        {/if}
      {/each}
    </div>
    {/if}
  </div>
{/if}

<style>
  .movement-nav { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px; margin: 12px 12px 0; }
  .movement-nav button { height: var(--ga-control-h); min-width: 0; padding: 0 6px; border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); background: var(--ga-sub); color: var(--ga-ink-1); font: inherit; font-size: var(--ga-text-control); font-weight: var(--ga-weight-control); cursor: pointer; white-space: nowrap; }
  .movement-nav button:hover { color: var(--ga-ink-0); border-color: var(--ga-line-3); }
  .movement-nav button:focus-visible { outline: 2px solid var(--ga-focus); outline-offset: 2px; }
  .handfx-guide { padding: 10px 12px; margin: 12px 12px 4px; border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-soft); background: var(--ga-card); }
  /* Eyebrow section label, same as every layer editor. */
  .handfx-eyebrow { color: var(--ga-ink-2); font-size: var(--ga-text-eyebrow); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking); text-transform: uppercase; }
  .handfx-guide p { color: var(--ga-ink-1); font-size: var(--ga-text-control); line-height: 1.5; margin: 6px 0 0; }
  .handfx-guide .handfx-gesture { color: var(--ga-ink-0); }
  .motion-import { box-sizing: border-box; width: 100%; min-width: 0; height: var(--ga-control-h); padding: 0 8px; border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); background: var(--ga-sub); color: var(--ga-ink-1); font: inherit; font-size: var(--ga-text-control); cursor: pointer; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .motion-import:hover { color: var(--ga-ink-0); border-color: var(--ga-line-3); }
  .motion-import:focus-visible { outline: 2px solid var(--ga-focus); outline-offset: 2px; }
  .motion-message { margin: -2px 0 0; color: var(--ga-ink-2); font-size: var(--ga-text-control); line-height: 1.4; }
  .control-row select { box-sizing: border-box; min-width: 0; max-width: 100%; text-overflow: ellipsis; width: 100%; height: var(--ga-control-h); padding: 0 8px; color: var(--ga-ink-0); background: var(--ga-slot); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); font: inherit; font-size: var(--ga-text-control); }

  .panel-empty {
    padding: 20px;
    text-align: center;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-control);
  }
  .panel-empty.addon-missing { text-align: left; line-height: 1.45; display: flex; flex-direction: column; gap: 8px; }
  .panel-empty.addon-missing p { margin: 0; }

  .plugin-panel {
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    overflow-wrap: anywhere;
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  /* ── Header ── */
  .panel-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: var(--ga-panel);
    border-bottom: 1px solid var(--ga-line-1);
  }

  .header-icon {
    font-size: 20px;
    color: var(--ga-icon);
  }

  .header-text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .header-title {
    font-weight: var(--ga-weight-title);
    font-size: var(--ga-text-title);
    color: var(--ga-ink-0);
  }

  .header-version {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2);
  }

  /* ── Powered-by credit badge ── */
  .powered-by {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--ga-line-1);
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-2);
    line-height: 1.3;
    flex-wrap: wrap;
  }
  .pb-label {
    color: var(--ga-ink-2);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
    font-size: var(--ga-text-micro);
    font-weight: 700;
  }
  .pb-engine {
    color: var(--ga-ink-0);
    font-weight: var(--ga-weight-control);
    text-decoration: none;
  }
  a.pb-engine:hover {
    color: var(--ga-ink-0);
    text-decoration: underline;
  }
  .pb-authors {
    color: var(--ga-ink-2);
  }
  .pb-license {
    margin-left: auto;
    padding: 1px 5px;
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1);
    border-radius: var(--ga-r-hard);
    font-size: var(--ga-text-micro);
  }

  /* ── Controls ── */
  .controls {
    display: flex;
    flex-direction: column;
    padding: 8px 12px 12px;
    gap: 8px;
  }

  .control-row {
    min-width: 0;
    box-sizing: border-box;
  }

  .label {
    display: block;
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    margin-bottom: 4px;
  }

  /* ── Select buttons ── */
  .select-row {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .sel-btn {
    flex: 1;
    min-width: 0;
    min-height: var(--ga-control-h-sm);
    overflow-wrap: anywhere;
    white-space: normal;
    padding: 2px 6px;
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    color: var(--ga-ink-1);
    font-size: var(--ga-text-meta);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: all 0.12s;
  }

  .sel-btn:hover:not(.active) {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .sel-btn.active {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
  }

  /* ── Toggle button ── */
  .toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .toggle-row .label {
    margin-bottom: 0;
  }

  .toggle-btn {
    min-width: 44px;
    height: var(--ga-control-h-sm);
    padding: 0 10px;
    background: var(--ga-sub);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    font-weight: var(--ga-weight-control);
    cursor: pointer;
    transition: all 0.12s;
  }

  .toggle-btn:hover:not(.active) {
    border-color: var(--ga-line-3);
    color: var(--ga-ink-0);
  }

  .toggle-btn.active {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
  }

  /* ── Slider ── */
  .slider-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .slider-row .label {
    width: 100%;
    margin-bottom: 0;
  }

  .slider-row input[type="range"] {
    flex: 1;
    min-width: 0;
    width: 0;
    height: 18px;
    -webkit-appearance: none;
    background: var(--ga-slot);
    border-radius: 2px;
    cursor: pointer;
  }

  .slider-row input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 10px;
    height: 10px;
    background: var(--ga-selection-line);
    border-radius: 50%;
    cursor: pointer;
  }

  .val {
    font-size: var(--ga-text-meta);
    color: var(--ga-ink-1);
    min-width: 36px;
    text-align: right;
    font-family: var(--ga-font-mono, 'Geist Mono', ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
  }

  .color-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .color-row .label { margin-bottom: 0; }
  .color-row input[type="color"] {
    width: 36px;
    height: var(--ga-control-h-sm);
    padding: 0;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    background: transparent;
    cursor: pointer;
  }
</style>
