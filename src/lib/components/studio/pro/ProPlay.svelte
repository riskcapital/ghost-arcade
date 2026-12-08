<script lang="ts">
  /**
   * Play: the 1.2 deck and mixer arranged like the desktop's VJ view. Tempo and the selected layer's
   * visual with all its parameters on the left (as Map's left column), the clip grid under the program
   * in the middle, the compact mixer pinned at the top of the right column with the layer's settings
   * and effects under it. Drawn in parts because each sits in its own column of the workspace.
   * (Written with `export let` because StudioDecks takes its block tabs through a named slot.)
   */
  import Section from '../ui/Section.svelte';
  import StudioDecks from '../StudioDecks.svelte';
  import BlockTabs from '../BlockTabs.svelte';
  import PerformanceMixer from '../PerformanceMixer.svelte';
  import ProTempo from './ProTempo.svelte';
  import ProParams from './ProParams.svelte';
  import ProEffects from './ProEffects.svelte';
  import BlendPicker from '../BlendPicker.svelte';
  import CameraFxPanel from '../CameraFxPanel.svelte';
  import Icon from '../StudioIcon.svelte';
  import { blendLabel } from '../../../mobile/studio/blendModes';
  import { MAX_BLOCKS, blockTabs } from '../../../mobile/studio/blocks';
  import type { ChainTarget, ProActions, ProState } from './proTypes';

  export let s: ProState;
  export let a: ProActions;
  export let part: 'left' | 'centre' | 'right';
  export let onlayermenu: (row: number, x: number, y: number) => void;
  export let oneffect: (target: ChainTarget, scope: string) => void = () => {};
  /** Portrait: the top bar's tempo chip stands in for the Tempo box. */
  export let portrait = false;
  /** Which chain the Effects group shows: the output's, the layer's or the clip's. */
  let fxScope = 'layer';
  $: if (fxScope === 'clip' && !clip) fxScope = 'layer';
  $: fxTarget = (fxScope === 'comp' ? { kind: 'comp' } : fxScope === 'clip' && clip ? { kind: 'clip', clipId: clip.id } : { kind: 'layer', row: s.selectedLayer }) as ChainTarget;
  $: chain = (fxScope === 'comp' ? s.show.effects : fxScope === 'clip' ? clip?.effects : layer?.effects) ?? [];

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
  {#if !portrait}
    <Section title="Tempo and audio" icon="tempo" tone="audio" class="pro-box" info="Tap tempo in time with the music, or nudge it. Quantize starts clips on the next beat. The audio source drives every visual that moves with the music.">
      <ProTempo {s} {a} compact />
    </Section>
  {/if}
  <Section title="Visual" subtitle={clip ? `${clip.name} · ${rowName}` : rowName} icon="sliders" tone="fx" class="pro-box pro-content-box pro-layer-visual"
    info="The selected layer's visual and all of its settings. Changes apply at once and are kept with the clip. Select a layer from its row in the clip grid or its strip in the mixer.">
    <div class="insp-body">
      <section class="mp" aria-label="Visual parameters">
        <div class="mp-head"><strong><Icon name="sliders" size={16} />{clip && clip.kind !== 'shader' ? 'Camera and picture' : 'Parameters'}</strong>{#if clip}<span class="mp-label">{s.layerParams.length}</span>{/if}</div>
        {#if !clip}
          <p class="pp-empty">Launch a clip on {rowName} to see its parameters.</p>
        {:else}
          {#if clip.kind === 'camera' || clip.kind === 'depth'}<CameraFxPanel params={layer.params} onchange={a.setParam} onstart={a.checkpoint} />{/if}
          {#if clip.shaderId === 'ga-ghostfx'}<div class="pp-row"><span>Movement</span><div class="look-actions"><button onclick={() => a.ghostMove(-1)}>Previous</button><button onclick={() => a.ghostMove(0)}>Random</button><button onclick={() => a.ghostMove(1)}>Next</button></div></div>{/if}
          <ProParams inputs={s.layerParams} values={layer.params} onstart={a.checkpoint} onchange={a.setParam} audio={layer.paramAudio ?? {}} onaudio={a.setParamAudio} />
          {#if s.layerParams.length}<div class="look-actions"><button disabled={!clip.params} onclick={a.resetLook}><Icon name="restart" size={15} />Reset look</button><button onclick={a.variation}><Icon name="fx" size={15} />New variation</button></div>{/if}
        {/if}
      </section>
    </div>
  </Section>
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
  <div class="pro-mixer" role="group" aria-label="Mixer" oncontextmenu={context} onpointerdown={holdStart} onpointermove={holdEnd} onpointerup={() => holdEnd()} onpointercancel={() => holdEnd()}>
    <PerformanceMixer embedded show={s.show} selectedLayer={s.selectedLayer} onstart={a.checkpoint} onselect={a.changeLayer} oncontrols={a.changeLayer} onclose={() => {}} onblendopen={a.prepareBlends}
      onchange={a.patchLayerAt} onmaster={a.setMaster} oncrossfade={a.setCrossfade} oncrossfadesettings={a.setCrossfadeSettings} />
  </div>
  {#snippet stop()}{#if clip}<button class="pro-icon" aria-label={`Stop ${clip.name}`} onclick={() => a.stopRow(s.selectedLayer)}><Icon name="close" size={17} /></button>{/if}{/snippet}
  <Section title={clip?.name ?? 'No clip playing'} subtitle={rowName} icon="layers" tone="fx" class="pro-box pro-clip" actions={stop}
    info="The selected layer: how it mixes and its effects. Its visual's parameters are in the Visual box on the left.">
    <div class="insp-body">
      <section class="mp" aria-label="Layer">
        <div class="mp-head"><strong><Icon name="layers" size={16} />Layer</strong><span class="mp-label">{blendLabel(layer.blend)} · {Math.round(layer.opacity * 100)}%</span></div>
        <label class="pp-row slider"><span>Opacity</span><input type="range" min="0" max="1" step=".01" data-default="1" aria-label="Layer opacity" value={layer.opacity} style:--range-fill={layer.opacity} onpointerdown={a.checkpoint} oninput={(e) => a.patchLayerAt(s.selectedLayer, { opacity: Number(e.currentTarget.value) })} /><output>{Math.round(layer.opacity * 100)}%</output></label>
        <div class="pp-row"><span>Blend</span><BlendPicker value={layer.blend} scope={rowName} onstart={a.checkpoint} onopen={a.prepareBlends} onchange={(blend) => a.patchLayerAt(s.selectedLayer, { blend })} /></div>
        <div class="pp-row"><span>Fit</span><div class="pro-seg mini" role="group" aria-label="Fit">{#each ['contain', 'fill', 'stretch'] as fit}<button class:active={layer.fit === fit} aria-pressed={layer.fit === fit} onclick={() => { a.checkpoint(); a.patchLayerAt(s.selectedLayer, { fit: fit as typeof layer.fit }); }}>{fit[0].toUpperCase() + fit.slice(1)}</button>{/each}</div></div>
        <label class="pp-row slider"><span>Speed</span><input type="range" min="0" max="3" step=".01" data-default="1" aria-label="Layer speed" value={layer.speed} style:--range-fill={layer.speed / 3} onpointerdown={a.checkpoint} oninput={(e) => a.patchLayerAt(s.selectedLayer, { speed: Number(e.currentTarget.value) })} /><output>{layer.speed.toFixed(2)}×</output></label>
        <label class="pp-row slider"><span>Audio response</span><input type="range" min="0" max="2" step=".01" data-default="1" aria-label="Audio response" value={layer.intensity} style:--range-fill={layer.intensity / 2} onpointerdown={a.checkpoint} oninput={(e) => a.patchLayerAt(s.selectedLayer, { intensity: Number(e.currentTarget.value) })} /><output>{layer.intensity.toFixed(2)}</output></label>
        {#if s.videoDuration > 0}<label class="pp-row slider"><span>Position</span><input type="range" min="0" max={s.videoDuration} step=".01" aria-label="Video position" value={s.videoPosition} style:--range-fill={s.videoPosition / s.videoDuration} oninput={(e) => a.seek(Number(e.currentTarget.value))} /><output>{s.videoPosition.toFixed(1)}s</output></label>{/if}
      </section>
      <section class="mp" aria-label="Effects">
        <div class="mp-head"><strong><Icon name="fx" size={16} />Effects</strong></div>
        <div class="pro-seg wide" role="tablist" aria-label="Effects on">
          {#each [['comp', 'Output'], ['layer', rowName], ['clip', 'Clip']] as [id, label]}<button role="tab" aria-selected={fxScope === id} class:active={fxScope === id} disabled={id === 'clip' && !clip} onclick={() => (fxScope = id)}>{label}</button>{/each}
        </div>
        <p class="pp-note">{fxScope === 'comp' ? 'On the whole output, after the mix.' : fxScope === 'clip' ? `On ${clip?.name ?? 'this clip'}, wherever it plays.` : `On ${rowName}, whatever clip it plays.`}</p>
        <ProEffects {a} target={fxTarget} {chain} onadd={() => oneffect(fxTarget, fxScope === 'comp' ? 'the whole output' : fxScope === 'clip' ? (clip?.name ?? 'this clip') : rowName)} />
      </section>
    </div>
  </Section>
{/if}
