<script lang="ts">
  /** Scenes tab: starter scenes and the scenes saved on this device. */
  import Icon from './StudioIcon.svelte';
  import { REAL_OBJECT_PRESETS } from '../../interactive/realObjectPresets';
  import {
    INTERACTIVE_STARTERS,
    type InteractiveStarter,
    type SavedInteractiveScene,
  } from '../../mobile/studio/interactiveLibrary';

  export let savedScenes: SavedInteractiveScene[] = [];
  /** The scene removed last, offered back with one button. */
  export let removedScene: SavedInteractiveScene | undefined = undefined;
  /** The phone keeps the working scene as a draft; on desktop it lives in the project. */
  export let persistDraft = false;

  export let onstarter: (id: InteractiveStarter) => void;
  /** Desktop: the real-object scenes (realObjectPresets.ts), put on this scene's own objects. */
  export let apparition = false;
  export let onpreset: (id: string) => void = () => {};
  export let onsave: () => void;
  export let onrecall: (id: string) => void;
  export let onremove: (id: string) => void;
  export let onundoremove: () => void;
</script>

<div class="panel-heading"><strong>Start with a scene</strong><span>Ready to play</span></div>
<p class="hint">
  Pick a scene: its effects go onto your objects by their role. Undo brings your previous scene back.
</p>
{#if apparition}
  <div class="scene-grid">
    {#each REAL_OBJECT_PRESETS as preset}
      <button class="scene-tile" title={preset.description} onclick={() => onpreset(preset.id)}>
        <img src={`interactive-presets/${preset.thumb}.jpg`} alt="" loading="lazy" />
        <strong>{preset.name}</strong>
      </button>
    {/each}
  </div>
{:else}
<div class="starter-grid">
  {#each INTERACTIVE_STARTERS as starter}
    <button class="starter" onclick={() => onstarter(starter.id)}>
      <Icon name={starter.icon} size={18} />
      <strong>{starter.name}</strong>
      <span>{starter.description}</span>
    </button>
  {/each}
</div>
{/if}
<div class="panel-heading saved-heading">
  <strong>Your scenes</strong>
  <button onclick={onsave}><Icon name="save" size={16} />Save current</button>
</div>
{#if !savedScenes.length}
  <p class="hint">
    {persistDraft
      ? 'Save a scene to keep a version. Your current draft saves automatically on this device.'
      : 'Save a scene to keep a version on this computer. The current scene is part of your project.'}
  </p>
{/if}
<div class="saved-scenes">
  {#each savedScenes as saved}
    <div class="saved-row">
      <button onclick={() => onrecall(saved.id)}>
        <strong>{saved.scene.name}</strong>
        <small>{saved.scene.effects?.length ?? 1} effects · {saved.scene.surfaces.length} objects</small>
      </button>
      <button
        class="delete-saved"
        aria-label={`Remove saved scene ${saved.scene.name}`}
        onclick={() => onremove(saved.id)}
      >
        <Icon name="trash" size={16} />
      </button>
    </div>
  {/each}
</div>
{#if removedScene}
  <button class="wide" onclick={onundoremove}>Undo removing {removedScene.scene.name}</button>
{/if}

<style>
  .scene-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 8px 0 14px;
  }
  .scene-tile {
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--ga-line-2, #34383f);
    border-radius: 6px;
    background: var(--ga-card, #15171b);
    text-align: left;
    cursor: pointer;
  }
  .scene-tile img {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
  }
  .scene-tile strong {
    padding: 5px 8px 6px;
    font-size: 12px;
    font-weight: 500;
  }
  .scene-tile:hover {
    border-color: var(--accent-primary, #ff725f);
  }

  /* The swatch stands where a starter's icon does; name and description sit beside it. */
  .desc {
    grid-column: 2;
  }
  .swatch {
    display: block;
    grid-row: span 2;
    margin-top: 1px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #fff 0, var(--swatch) 45%, #000 100%);
  }
</style>
