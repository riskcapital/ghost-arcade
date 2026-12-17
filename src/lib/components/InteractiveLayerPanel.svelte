<script lang="ts">
  /**
   * An Interactive layer in the Properties panel: its scene presets and the
   * way into the Studio, nothing else. Objects, effects, light and play are
   * all edited in the Studio. A preset puts its effects on the layer's own
   * objects (realObjectPresets.ts). An older Interactive 3D ghost-scene says
   * what it is and offers the conversion.
   */
  import { project } from '../stores/layers';
  import { REAL_OBJECT_PRESETS, applyRealObjectPreset } from '../interactive/realObjectPresets';
  import type { InteractiveScene } from '../mobile/studio/interactive';
  import type { Layer } from '../types';
  import { playOnCanvas } from '../interactive/playOnCanvas';

  interface Props {
    layer: Layer;
  }
  let { layer }: Props = $props();

  const source = $derived(layer.source?.effectSource);
  const scene = $derived(source?.interactiveScene as InteractiveScene | undefined);
  const objects = $derived((scene?.surfaces ?? []).filter((s) => s.behavior === 'solid').length);
  const effects = $derived((scene?.effects ?? []).filter((e) => e.enabled).length);

  const openStudio = () => window.dispatchEvent(new CustomEvent('open-interactive-studio', { detail: { layerId: layer.id } }));
  const choose = (id: string) => project.setInteractiveScene(layer.id, applyRealObjectPreset(scene, id));
</script>

<div class="interactive-panel">
  {#if source?.scene3d && !scene}
    <p class="note">An Interactive 3D world from an earlier version. It plays as it was; convert it to edit it in the Studio.</p>
    <div class="actions"><button class="btn-small" onclick={() => project.convertScene3DLayer(layer.id)}>Convert to Interactive</button></div>
  {:else if scene}
    <div class="section first">Scenes</div>
    <div class="scenes" role="group" aria-label="Interactive scenes">
      {#each REAL_OBJECT_PRESETS as p}
        <button class="scene" class:active={scene.recipe === p.id} aria-pressed={scene.recipe === p.id} title={p.description} onclick={() => choose(p.id)}>
          <img src={`interactive-presets/${p.thumb}.jpg`} alt="" loading="lazy" />
          <span>{p.name}</span>
        </button>
      {/each}
    </div>
    <div class="actions">
      <button class="btn-small primary" onclick={openStudio}>Edit in Studio</button>
      <button class="btn-small" class:on={$playOnCanvas === layer.id} aria-pressed={$playOnCanvas === layer.id} title="Drag on the picture to play the layer. Esc stops." onclick={() => playOnCanvas.set($playOnCanvas === layer.id ? null : layer.id)}>Play on canvas</button>
    </div>
    <p class="note">
      {objects ? `${objects === 1 ? '1 object' : `${objects} objects`} · ${effects === 1 ? '1 effect' : `${effects} effects`}` : 'No objects yet: a scene brings starting outlines to move onto your real objects in the Studio.'}
    </p>
  {/if}
</div>

<style>
  .section.first {
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
  }
  .scenes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .scene {
    display: flex;
    flex-direction: column;
    gap: 0;
    min-width: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--ga-line-1, rgba(255, 255, 255, 0.08));
    border-radius: var(--ga-r-hard, 3px);
    background: var(--ga-card, #15171b);
    color: var(--ga-ink-1, #aab1bd);
    font-size: var(--ga-text-meta, 11px);
    text-align: left;
    cursor: pointer;
  }
  .scene img {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
  }
  .scene span {
    padding: 4px 6px 5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scene:hover {
    border-color: var(--ga-line-2, #34383f);
  }
  .scene.active {
    border-color: var(--accent-primary, #ff725f);
    color: var(--ga-ink-0, #e6e9ee);
  }
  .actions {
    display: flex;
    gap: 6px;
    margin-top: 4px;
  }
  .actions .on {
    border-color: var(--accent-primary, #ff725f);
  }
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
