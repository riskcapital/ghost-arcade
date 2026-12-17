<script lang="ts">
  /**
   * An Interactive layer in the Properties panel: its Apparition stage,
   * live (presets, the stage's shapes, materials, light, orbs, input and
   * music), with the Studio a click away for drawing shapes, zones and
   * depth setup. A 2D scene and an older Interactive 3D ghost-scene say what
   * they are and offer the step onto the stage; nothing changes until asked.
   */
  import { project } from '../stores/layers';
  import { interactiveStageBlockers, stageUpgrade } from '../forge/interactiveStage';
  import { apparitionAvailable } from '../features';
  import { defaultApparitionStage, type ReliefWorld } from '../scene3d/worldModel';
  import { isWorldEffect } from '../mobile/studio/interactiveEffects';
  import {
    APPARITION_INTERACTIVE_PRESETS,
    apparitionPresetOf,
    apparitionPresetScene,
    type ApparitionPresetId,
  } from '../mobile/studio/interactiveLibrary';
  import type { InteractiveScene } from '../mobile/studio/interactive';
  import type { Layer } from '../types';
  import InteractiveStageLook from './studio/InteractiveStageLook.svelte';
  import { PLAY_TOOLS, playOnCanvas, playTool, type PlayTool } from '../interactive/playOnCanvas';
  const TOOL_LABELS: Record<PlayTool, string> = { throw: 'Throw', push: 'Push', attract: 'Attract', repel: 'Repel', vortex: 'Vortex' };

  interface Props {
    layer: Layer;
  }
  let { layer }: Props = $props();

  const source = $derived(layer.source?.effectSource);
  const scene = $derived(source?.interactiveScene as InteractiveScene | undefined);
  const world = $derived(scene?.world as ReliefWorld | undefined);
  const stage = $derived(world?.apparition ?? defaultApparitionStage());
  const blockers = $derived(interactiveStageBlockers(scene));
  const available = apparitionAvailable();
  const onStage = $derived(available && !!world?.enabled && stage.engine === 'apparition' && blockers.length === 0);
  const upgrade = $derived(scene ? stageUpgrade(scene) : null);
  const chosen = $derived(apparitionPresetOf(scene));
  let note = $state('');

  /** A slider drag is one undo step: its gesture key. */
  let gesture = '';
  const start = () => {
    gesture = `${Date.now()}`;
  };
  function edit(next: InteractiveScene, step: boolean) {
    project.setInteractiveScene(layer.id, next, step ? undefined : gesture || 'live');
  }
  const openStudio = () => window.dispatchEvent(new CustomEvent('open-interactive-studio', { detail: { layerId: layer.id } }));
  function choosePreset(id: ApparitionPresetId) {
    edit(apparitionPresetScene(id), true);
    note = '';
  }
  /** Keep only what the stage draws: the first Bouncing Balls; flat styles and other world effects go (undo brings them back). */
  function keepStageOnly() {
    if (!scene) return;
    let kept = false;
    const effects = (scene.effects ?? []).filter((e) => {
      if (!e.enabled) return true;
      if (e.kind === 'balls3d' && !kept) return (kept = true);
      return false;
    });
    edit({ ...scene, effects }, true);
  }
  function sync() {
    const n = project.syncInteractiveStageShapes(layer.id);
    note = n ? `${n === 1 ? '1 shape' : `${n} shapes`} from the mapped layers.` : 'No corner-mapped layers to take shapes from yet.';
  }
  function realObjectMode(on: boolean) {
    if (!scene || !world) return;
    const apparition = { ...stage, surface: on ? ('real-object' as const) : ('obsidian' as const) };
    edit({ ...scene, world: { ...world, wall: { ...world.wall, catcher: on }, apparition } }, true);
  }
  const hasWorldOnlyClassic = $derived((scene?.effects ?? []).some((e) => e.enabled && isWorldEffect(e.kind) && e.kind !== 'balls3d'));
</script>

<div class="interactive-panel">
  {#if source?.scene3d && !scene}
    <p class="note">An Interactive 3D world from an earlier version. It plays as it was; convert it to edit it on the Apparition stage.</p>
    <div class="row"><span></span><button class="btn-small" onclick={() => project.convertScene3DLayer(layer.id)}>Convert to Interactive</button></div>
  {:else if scene}
    <div class="row">
      <span>Stage</span>
      <button class="btn-small primary" onclick={openStudio}>Edit stage and shapes…</button>
    </div>
    <label class="row">
      <span>Play on canvas</span>
      <input type="checkbox" checked={$playOnCanvas === layer.id} onchange={(e) => playOnCanvas.set(e.currentTarget.checked ? layer.id : null)} />
    </label>
    {#if $playOnCanvas === layer.id}
      <label class="row">
        <span>Touch does</span>
        <select value={$playTool} onchange={(e) => playTool.set(e.currentTarget.value as PlayTool)}>
          {#each PLAY_TOOLS.filter((t) => onStage || t !== 'throw') as t}<option value={t}>{TOOL_LABELS[t]}</option>{/each}
        </select>
      </label>
      <p class="note">Drag on the picture to play the layer. The mapping stays put; Esc stops.</p>
    {/if}
    {#if world?.enabled}
      {#if !available}
        <p class="note">This build draws the stage without Apparition: its 3D looks are not available here.</p>
      {:else if upgrade}
        <p class="note">Saved from an earlier version, drawn the older way.</p>
        <div class="row"><span></span><button class="btn-small" onclick={() => upgrade && edit(upgrade, true)}>Draw it on the Apparition stage</button></div>
      {:else if blockers.length}
        <p class="note warn">The older 3D renderer draws this layer: the Apparition stage does not draw {blockers.join(', ')} yet.</p>
        <div class="row"><span></span><button class="btn-small" onclick={keepStageOnly}>{hasWorldOnlyClassic ? 'Keep only the orbs' : 'Keep only what the stage draws'}</button></div>
      {/if}
    {:else}
      <p class="note">A flat scene: its effects and objects are edited in the Studio.</p>
      {#if available}
        <div class="row"><span></span><button class="btn-small" onclick={() => project.startInteractiveStage(layer.id)}>Build a 3D stage</button></div>
      {/if}
    {/if}

    {#if onStage}
      <div class="section">Presets</div>
      <div class="presets" role="group" aria-label="Apparition presets">
        {#each APPARITION_INTERACTIVE_PRESETS as p}
          <button class="preset" class:active={chosen === p.id} aria-pressed={chosen === p.id} title={p.description} onclick={() => choosePreset(p.id)}>
            <i style:--swatch={p.color}></i>{p.name}
          </button>
        {/each}
      </div>

      <div class="section">Shapes</div>
      <div class="row">
        <span>Source</span>
        <span class="value">{world?.source === 'room' ? 'Real objects (depth)' : 'Flat wall'}</span>
      </div>
      <div class="row"><span></span><button class="btn-small" onclick={sync}>Sync from mapped layers</button></div>
      {#if note}<p class="note">{note}</p>{/if}
      <label class="row">
        <span>Follow mapping</span>
        <input type="checkbox" checked={!!stage.follow} title="Keep the blocks on the mapped layers' outlines as you move them" onchange={(e) => { if (!scene || !world) return; const on = e.currentTarget.checked; edit({ ...scene, world: { ...world, apparition: { ...stage, follow: on } } }, true); if (on) sync(); }} />
      </label>
      <label class="row">
        <span>Real objects</span>
        <input type="checkbox" checked={stage.surface === 'real-object'} onchange={(e) => realObjectMode(e.currentTarget.checked)} />
      </label>
      {#if world && world.source !== 'room'}
        <label class="row">
          <span>Depth</span>
          <input type="range" min="0.1" max="4" step="0.05" value={world.depthScale} onpointerdown={start} oninput={(e) => world && scene && edit({ ...scene, world: { ...world, depthScale: +e.currentTarget.value } }, false)} />
          <output>{world.depthScale.toFixed(1)}×</output>
        </label>
        <label class="row">
          <span>Floor ledge</span>
          <input type="checkbox" checked={world.floor} onchange={(e) => world && scene && edit({ ...scene, world: { ...world, floor: e.currentTarget.checked } }, true)} />
        </label>
      {/if}

      <InteractiveStageLook {scene} onscene={edit} onstart={start} />
    {/if}
  {/if}
</div>

<style>
  .interactive-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px 2px 8px;
  }
  .section {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.06));
    color: var(--ga-ink-2, #7d8592);
    font-size: var(--ga-text-meta, 11px);
    font-weight: 600;
  }
  .row {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 52px;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    margin: 0;
    font-size: var(--ga-text-body, 12px);
  }
  .row > span:first-child {
    color: var(--ga-ink-1, #aab1bd);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row > button,
  .row > .value {
    grid-column: 2 / 4;
    justify-self: start;
  }
  .row input[type='range'] {
    width: 100%;
    min-width: 0;
    margin: 0;
  }
  .row select {
    grid-column: 2 / 4;
    min-width: 0;
  }
  .row input[type='checkbox'] {
    justify-self: start;
    margin: 0;
  }
  .row output {
    color: var(--ga-ink-1, #aab1bd);
    font-size: var(--ga-text-meta, 11px);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .value {
    color: var(--ga-ink-0, #e6e9ee);
    font-family: var(--ga-font-ui, system-ui, sans-serif);
  }
  .note {
    margin: 0;
    color: var(--ga-ink-2, #7d8592);
    font-size: var(--ga-text-meta, 11px);
    line-height: 1.4;
  }
  .note.warn {
    color: var(--ga-warn, #e0b25a);
  }
  .presets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }
  .preset {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 4px 6px;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard, 3px);
    background: none;
    color: var(--ga-ink-1, #aab1bd);
    font-size: var(--ga-text-meta, 11px);
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .preset:hover {
    color: var(--ga-ink-0, #e6e9ee);
    background: var(--ga-slot, rgba(255, 255, 255, 0.04));
  }
  .preset.active {
    color: var(--ga-ink-0, #e6e9ee);
    border-color: var(--ga-accent, #4c8dff);
  }
  .preset i {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #fff 0, var(--swatch) 45%, #000 100%);
  }
</style>
