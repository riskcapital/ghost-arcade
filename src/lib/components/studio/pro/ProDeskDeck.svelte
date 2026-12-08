<script lang="ts">
  /**
   * The linked desktop's live deck in Play: its A/B crossfader, its macros and its snapshots, played
   * from here as from the desktop, and whether Play's Flux pad plays the desktop's output too.
   */
  import Icon from '../StudioIcon.svelte';
  import MobileCrossfaderStrip from '../../mobile/MobileCrossfaderStrip.svelte';
  import MobileMacroBank from '../../mobile/MobileMacroBank.svelte';
  import MobileSnapshotBank from '../../mobile/MobileSnapshotBank.svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';

  let { onclose }: { onclose: () => void } = $props();
  const vj = $derived(link.vj);

  function macro(id: string, value: number) {
    if (!vj) return;
    link.deck({ type: 'set_vj_macro_value', macroId: id, value }, { macros: vj.macros.map((m) => (m.id === id ? { ...m, value } : m)) });
  }
  function toggleFlux() {
    link.fluxToDesk = !link.fluxToDesk;
    if (!link.fluxToDesk) link.flux.stop();
  }
</script>

<div class="deck" role="region" aria-label="The desktop's deck">
  <div class="head">
    <strong><Icon name="link" size={14} />{link.host}</strong>
    <span class="grow"></span>
    <button class:active={link.fluxToDesk} aria-pressed={link.fluxToDesk} onclick={toggleFlux} title="Play's Flux pad plays the desktop's output too"><Icon name="flux" size={15} />Flux on the desktop</button>
    <button aria-label="Close the desktop's deck" onclick={onclose}><Icon name="close" size={16} /></button>
  </div>
  {#if !vj}
    <p class="note">Waiting for the desktop's deck…</p>
  {:else}
    {#if vj.snapshots.length}
      <MobileSnapshotBank snapshots={vj.snapshots} activeId={vj.activeSnapshotId} topRow={true}
        onRecall={(index) => link.deck({ type: 'recall_vj_snapshot', index })}
        onSave={(index) => link.deck({ type: 'save_vj_snapshot', index })} />
    {/if}
    <div class="row">
      <div class="fader">
        <MobileCrossfaderStrip orientation="horizontal" compact={true}
          enabled={vj.crossfaderEnabled} value={vj.crossfaderValue} transition={vj.crossfaderTransition} curve={vj.crossfaderCurve}
          blendMode={vj.crossfaderBlendMode} selectedDeck={vj.selectedDeck}
          onChange={(value) => link.deck({ type: 'set_vj_crossfader_value', value }, { crossfaderValue: value })}
          onToggleEnabled={(enabled) => link.deck({ type: 'set_vj_crossfader_enabled', enabled }, { crossfaderEnabled: enabled })}
          onCutA={() => link.deck({ type: 'vj_cut_to_a' }, { crossfaderValue: 0, selectedDeck: 'A' })}
          onCutB={() => link.deck({ type: 'vj_cut_to_b' }, { crossfaderValue: 1, selectedDeck: 'B' })}
          onTransitionChange={(transition) => link.deck({ type: 'set_vj_crossfader_transition', transition }, { crossfaderTransition: transition })}
          onCurveChange={(curve) => link.deck({ type: 'set_vj_crossfader_curve', curve }, { crossfaderCurve: curve })}
          onBlendModeChange={(blendMode) => link.deck({ type: 'set_vj_crossfader_blend_mode', blendMode }, { crossfaderBlendMode: blendMode })} />
      </div>
      {#if vj.macros.length}<div class="macros"><MobileMacroBank macros={vj.macros} compact={true} onValueChange={macro} /></div>{/if}
    </div>
  {/if}
</div>

<style>
  .deck { position: absolute; left: 12px; right: 12px; bottom: 12px; z-index: 6; display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: 14px; background: rgba(22, 20, 15, 0.96); border: 1px solid var(--ga-line-3, rgba(245, 236, 222, 0.2)); max-height: 60%; overflow: auto; }
  .head { display: flex; align-items: center; gap: 6px; }
  .head strong { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--ga-ink-1, #d8d0c4); }
  .grow { flex: 1; }
  .head button { min-height: 40px; min-width: 40px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); background: var(--ga-raise, #26221c); color: var(--ga-ink-0, #f2ede4); font: inherit; font-size: 12.5px; display: inline-flex; align-items: center; gap: 6px; }
  .head button.active { border-color: var(--ga-coral-400, #ff7759); color: #ffc1af; background: #3a1912; }
  .row { display: flex; gap: 8px; align-items: stretch; min-width: 0; }
  .fader { flex: 1 1 50%; min-width: 0; }
  .macros { flex: 1 1 50%; min-width: 0; }
  .note { margin: 0; font-size: 12px; color: var(--ga-ink-2); }
</style>
