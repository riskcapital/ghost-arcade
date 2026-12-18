<script lang="ts">
  /**
   * Drive switch for a three.js / p5.js page that asks for the keyboard
   * (<meta name="ghost-arcade-input" content="keyboard">). While on, the keys
   * and a game controller steer the page instead of the app; Esc stops.
   */
  import { onDestroy } from 'svelte';
  import { drivingSourceId, keyboardDrive } from '../renderer/jsKeyboardDrive';
  import { uiLanguage } from '../i18n';

  let { sourceId }: { sourceId: string } = $props();

  const driving = $derived($drivingSourceId === sourceId);
  // "Drive" here is steering, not the audio drive the language packs
  // translate (ドライブ): Japanese gets its own word for driving.
  const label = $derived($uiLanguage === 'ja' ? '運転' : 'Drive');

  // A panel that goes away (another layer selected, the clip removed) takes
  // the keys back with it.
  onDestroy(() => {
    if ($drivingSourceId === sourceId) keyboardDrive.stop();
  });
</script>

<span class="drive">
  {#if driving}<span class="drive-hint">Esc to stop</span>{/if}
  <button
    type="button"
    class="drive-btn"
    class:on={driving}
    aria-pressed={driving}
    title="Drive this scene with the keyboard or a game controller. Esc hands the keys back to the app."
    onclick={(e) => { keyboardDrive.toggle(sourceId); (e.currentTarget as HTMLButtonElement).blur(); }}
  ><span translate="no">{label}</span></button>
</span>

<style>
  .drive {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    margin-right: 8px;
  }
  .drive-hint {
    font-size: 11px;
    color: var(--ga-text-dim, rgba(255, 255, 255, 0.55));
    white-space: nowrap;
  }
  .drive-btn {
    background: none;
    border: 1px solid var(--ga-violet-line, rgba(155, 135, 245, 0.36));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-violet, #9b87f5);
    font-size: 11.5px;
    padding: 2px 8px;
    cursor: pointer;
  }
  .drive-btn:hover {
    background: var(--ga-violet-soft, rgba(155, 135, 245, 0.12));
  }
  .drive-btn.on {
    background: var(--ga-violet, #9b87f5);
    border-color: var(--ga-violet, #9b87f5);
    color: var(--ga-bg, #0b0d11);
  }
</style>
