<script lang="ts">
  /**
   * Play: the 1.2 deck and mixer arranged like the desktop's VJ view. Tempo, audio and the mixer on
   * the left, the clip grid under the program in the middle, the selected layer's clip and effects
   * on the right. Drawn in parts because each sits in its own column of the workspace.
   * (Written with `export let` because StudioDecks takes its block tabs through a named slot.)
   */
  import type { Snippet } from 'svelte';
  import Section from '../ui/Section.svelte';
  import StudioDecks from '../StudioDecks.svelte';
  import BlockTabs from '../BlockTabs.svelte';
  import PerformanceMixer from '../PerformanceMixer.svelte';
  import ProTempo from './ProTempo.svelte';
  import { MAX_BLOCKS, blockTabs } from '../../../mobile/studio/blocks';
  import type { ProActions, ProState } from './proTypes';

  export let s: ProState;
  export let a: ProActions;
  export let part: 'left' | 'centre' | 'right';
  export let clipControls: Snippet<[boolean]>;
  export let onlayermenu: (row: number, x: number, y: number) => void;

  $: layer = s.show.layers[s.selectedLayer];
  $: clip = s.show.clips.find((c) => c.id === layer?.clipId);
  $: rowName = s.show.dualDeck ? `${s.selectedLayer < 4 ? 'A' : 'B'}${(s.selectedLayer % 4) + 1}` : `Layer ${s.selectedLayer + 1}`;
  $: tabs = blockTabs(s.show);

  /** Right-click or touch and hold on a layer's row header or mixer strip. */
  let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  function rowAt(target: EventTarget | null): number | null {
    const el = target as HTMLElement | null;
    const slot = el?.closest('.clip-row')?.querySelector('[data-row]');
    if (slot) return Number(slot.getAttribute('data-row'));
    const strip = el?.closest('.strip:not(.master)');
    if (!strip) return null;
    const strips = [...(strip.parentElement?.querySelectorAll('.strip:not(.master)') ?? [])];
    const offset = s.show.dualDeck && el?.closest('.mixer-tray')?.querySelector('.deck-select button.active:last-child') ? 4 : 0;
    return strips.indexOf(strip) + offset;
  }
  function context(e: MouseEvent) {
    const el = e.target as HTMLElement;
    if (el.closest('.pad')) return; // a clip pad has its own menu
    const row = rowAt(el);
    if (row === null) return;
    e.preventDefault();
    a.changeLayer(row);
    onlayermenu(row, e.clientX, e.clientY);
  }
  function holdStart(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    const el = e.target as HTMLElement;
    if (!el.closest('.row-control, .strip .name')) return;
    const row = rowAt(el);
    if (row === null) return;
    const x = e.clientX, y = e.clientY;
    hold = { x, y, timer: setTimeout(() => { hold = null; onlayermenu(row, x, y); }, 550) };
  }
  function holdEnd(e?: PointerEvent) {
    if (e && hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 10 && e.type === 'pointermove') return;
    if (hold) clearTimeout(hold.timer);
    hold = null;
  }
</script>

{#if part === 'left'}
  <Section title="Tempo and audio" icon="tempo" tone="audio" class="pro-box" info="Tap tempo in time with the music, or nudge it. Quantize starts clips on the next beat. The audio source drives every visual that moves with the music.">
    <ProTempo {s} {a} compact />
  </Section>
  <div class="pro-mixer" role="group" aria-label="Mixer" oncontextmenu={context} onpointerdown={holdStart} onpointermove={holdEnd} onpointerup={() => holdEnd()} onpointercancel={() => holdEnd()}>
    <PerformanceMixer embedded show={s.show} selectedLayer={s.selectedLayer} onstart={a.checkpoint} onselect={a.changeLayer} oncontrols={a.changeLayer} onclose={() => {}} onblendopen={a.prepareBlends}
      onchange={a.patchLayerAt} onmaster={a.setMaster} oncrossfade={a.setCrossfade} oncrossfadesettings={a.setCrossfadeSettings} />
  </div>
{:else if part === 'centre'}
  <div class="pro-decks" role="group" aria-label="Clips" oncontextmenu={context} onpointerdown={holdStart} onpointermove={holdEnd} onpointerup={() => holdEnd()} onpointercancel={() => holdEnd()}>
    <StudioDecks show={s.show} selectedLayer={s.selectedLayer} pending={s.pending} loading={s.loading}
      onSelect={a.changeLayer} onControls={a.changeLayer} onMixer={a.changeLayer}
      onLaunch={a.launchClip} onTap={a.tapClip} onRemove={a.removeSlot} onStop={a.stopRow}
      onEdit={(row, column) => a.openPicker({ row, column })} onDual={a.setDual} onMix={a.setCrossfade}
      onArrange={a.arrange} onMove={a.moveSlot}>
      <BlockTabs slot="blocks" {tabs} canAdd={tabs.length < MAX_BLOCKS} onselect={a.selectBlock} onadd={a.newBlock} onrename={a.renameBlock} onduplicate={a.copyBlock} ondelete={a.deleteBlock} onmove={a.moveBlock} onlift={a.lift} />
    </StudioDecks>
  </div>
{:else}
  <Section title={clip?.name ?? 'No clip playing'} subtitle={rowName} icon="sliders" tone="fx" class="pro-box pro-clip"
    info="The selected layer's clip: its look under Source, and its effects under FX (for the whole output, this layer, or this clip). Select a layer from its row in the clip grid or its strip in the mixer.">
    {@render clipControls(true)}
  </Section>
{/if}
