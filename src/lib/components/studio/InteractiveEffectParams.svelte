<script lang="ts">
  /** Effects tab, bottom half: everything about the selected effect. */
  import InteractiveParam from './InteractiveParam.svelte';
  import type { AutoConfig } from '../../types';
  import type { ParamModulation } from '../../audio/modulationControls';
  import type { InteractiveSurface } from '../../mobile/studio/interactive';
  import { effectParams, reactsTo, type EffectParam, type InteractiveEffect } from '../../mobile/studio/interactiveEffects';
  import { isEmitter } from '../../mobile/studio/editorActions';
  import { liveParamsTick } from '../../audio/liveParams';

  export let effect: InteractiveEffect | undefined = undefined;
  export let surfaces: InteractiveSurface[] = [];
  export let canMoveUp = false;
  export let canMoveDown = false;
  export let placingEmitter = false;
  /** Bound: whether the Advanced controls are open. */
  export let advanced = false;
  export let supportsCrossfader = false;
  /** Offer the keyframe button on each parameter. */
  export let keyframes = false;
  /** The Apparition stage draws the scene: only the params it plays are shown (its orbs' look and physics sit in Orbs above), without per-param modulation, which the stage does not read. */
  export let onStage = false;

  export let onmove: (delta: number) => void;
  export let onremove: () => void;
  /** A one-step change to the effect (emit target, emission). */
  export let onpatch: (patch: Partial<InteractiveEffect>) => void;
  /** Fire a manual burst now. */
  export let onburst: () => void;
  export let onplacing: () => void;
  /** A slider or Mod control is about to change: remember the scene for undo. */
  export let onstart: () => void;
  export let onvalue: (def: EffectParam, value: number) => void;
  export let onmod: (key: string, mod: ParamModulation | undefined) => void;
  export let onauto: (key: string, auto: AutoConfig | undefined) => void;
  export let onkeyframe: (def: EffectParam) => void = () => {};
  /** The value an engine plays on a param now (Auto): shown in place of the stored one. */
  export let liveValue: ((effectId: string, key: string) => number | undefined) | undefined = undefined;

  /** Effects that run along their objects' edges: they react to any number of objects. */
  const SPREADS = ['drips', 'flames'];
  function toggleReact(id: string) {
    if (!effect) return;
    const now = reactsTo(effect);
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    onpatch({ target: next[0] ?? 'point', also: next.slice(1) });
  }
  /** What a slider shows: the playing value, at most 15 times a second (liveParamsTick), or the stored one. */
  function shown(_tick: number, e: InteractiveEffect, def: EffectParam): number {
    return liveValue?.(e.id, def.key) ?? e.params[def.key] ?? def.value;
  }

  /** Shown first; everything else sits under Advanced controls. */
  const essentialKeys = [
    'opacity',
    'hue',
    'energy',
    'trails',
    'flow',
    'lifetime',
    'heat',
    'size',
    'viscosity',
    'lightPower',
    'spread',
    'haze',
  ];

  /** The Bouncing Balls params the stage plays here: where the orbs fall from. */
  const STAGE_KEYS = ['x', 'y', 'radius'];
  /** The orbs on the stage: only what the stage plays of them. Flat effects keep all their controls (they play as before, thrown as light). */
  $: stageOrbs = onStage && effect?.kind === 'balls3d';
  $: definitions = effect ? effectParams(effect.kind).filter((d) => !stageOrbs || STAGE_KEYS.includes(d.key)) : [];
  $: basicDefinitions = stageOrbs ? definitions : definitions.filter((d) => essentialKeys.includes(d.key)).slice(0, 7);
  $: advancedDefinitions = definitions.filter((d) => !basicDefinitions.includes(d));
  $: positionable = definitions.some((d) => d.key === 'x' || d.key === 'lightX') && !(effect && SPREADS.includes(effect.kind) && reactsTo(effect).length);

  /** Pulse interval only applies to repeating bursts, burst duration to any burst. */
  const applies = (def: EffectParam, emission: InteractiveEffect['emission']) =>
    (def.key !== 'period' || emission === 'pulse') && (def.key !== 'duration' || emission !== 'continuous');
</script>

{#if effect}
  {@const current = effect}
  <div class="effect-detail">
    <div class="panel-heading">
      <strong>{current.name}</strong>
      <div class="mini-tools">
        <button onclick={() => onmove(-1)} disabled={!canMoveUp} aria-label="Move effect up">↑</button>
        <button onclick={() => onmove(1)} disabled={!canMoveDown} aria-label="Move effect down">↓</button>
        <button class="danger" onclick={onremove} aria-label="Remove effect">×</button>
      </div>
    </div>
    {#if SPREADS.includes(current.kind)}
      {@const on = reactsTo(current)}
      <div class="reacts">
        <span>Reacts to</span>
        <div class="chips" role="group" aria-label="Reacts to">
          {#each surfaces.filter((s) => s.behavior === 'solid') as s}
            <button class="chip" class:on={on.includes(s.id)} aria-pressed={on.includes(s.id)} onclick={() => toggleReact(s.id)}>{s.name}</button>
          {/each}
        </div>
      </div>
      {#if !on.length}<p class="hint">No object picked: it starts at the emitter position on the canvas.</p>{/if}
    {/if}
    {#if isEmitter(current.kind) && !stageOrbs}
      {#if !SPREADS.includes(current.kind)}
      <label>
        Emit from
        <select value={current.target} onchange={(e) => onpatch({ target: e.currentTarget.value })}>
          <option value="point">Position on canvas</option>
          {#each surfaces as s}<option value={s.id}>{s.name} · outline</option>{/each}
        </select>
      </label>
      {/if}
      <label>
        Emission
        <select
          value={current.emission}
          onchange={(e) => onpatch({ emission: e.currentTarget.value as InteractiveEffect['emission'] })}
        >
          <option value="continuous">Continuous flow</option>
          <option value="pulse">Repeating bursts</option>
          <option value="burst">Manual burst</option>
        </select>
      </label>
      {#if current.emission === 'burst'}
        <button class="wide live" onclick={onburst}>◉ Trigger burst</button>
      {/if}
    {/if}
    {#if positionable}
      <button class="wide" class:active={placingEmitter} onclick={onplacing}>
        {placingEmitter
          ? '✓ Done positioning'
          : current.kind === 'light'
            ? '◎ Position light on canvas'
            : '◎ Position emitter on canvas'}
      </button>
    {/if}
    {#each [{ defs: basicDefinitions, extra: false }, { defs: advancedDefinitions, extra: true }].filter((x) => x.defs.length) as section}
      {#if section.extra}
        <button class="wide disclosure" aria-expanded={advanced} onclick={() => (advanced = !advanced)}>
          {advanced ? '−' : '＋'} Advanced controls <span>{section.defs.length}</span>
        </button>
      {:else}
        <div class="group-label">{stageOrbs ? 'Where they fall from' : 'Look & motion'}</div>
      {/if}
      {#if !section.extra || advanced}
        {#each section.defs.filter((d) => applies(d, current.emission)) as def}
          <InteractiveParam
            {def}
            {onstart}
            value={shown($liveParamsTick, current, def)}
            mod={current.mods[def.key]}
            onchange={(v) => onvalue(def, v)}
            onmod={(v) => onmod(def.key, v)}
            auto={current.paramAuto?.[def.key]}
            onauto={(v) => onauto(def.key, v)}
            {supportsCrossfader}
            modulate={!stageOrbs}
            onkeyframe={keyframes ? () => onkeyframe(def) : undefined}
          />
        {/each}
      {/if}
    {/each}
  </div>
{:else}
  <p class="empty">Add an effect to start building your scene.</p>
{/if}

<style>
  .reacts {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: start;
    gap: 10px;
    margin: 4px 0 8px;
  }
  .reacts > span {
    padding-top: 4px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 3px 10px;
    border: 1px solid var(--ga-line-2, #34383f);
    border-radius: 12px;
    background: none;
    color: var(--ga-ink-1, #a0a0a0);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .chip.on {
    border-color: var(--accent-primary, #ff725f);
    background: rgba(255, 114, 95, 0.09);
    color: var(--ga-ink-0, #e8e8e8);
  }
</style>
