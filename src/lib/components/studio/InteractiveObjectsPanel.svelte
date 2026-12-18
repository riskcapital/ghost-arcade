<script lang="ts">
  /** Objects tab: the shapes in the scene and what can be done to the selected one. */
  import InteractiveZonePanel from './InteractiveZonePanel.svelte';
  import {
    defaultSurfaceLook,
    defaultZoneTrigger,
    type ZoneTrigger,
    invisibleSurfaceLook,
    surfaceHidden,
    type Behavior,
    type InteractiveSurface,
    type ObjectRole,
    objectRole,
    type SurfaceFill,
    type SurfaceLook,
  } from '../../mobile/studio/interactive';
  import type { EffectKind } from '../../mobile/studio/interactiveEffects';
  import { MAX_SURFACES, type ShapeKind } from '../../mobile/studio/editorActions';
  import { defaultSurfaceFinish, type StageSurface, type SurfaceFinish, type SurfaceFinishPreset } from '../../scene3d/worldModel';
  import { blockStageSurface } from '../../forge/interactiveStage';

  export let surfaces: InteractiveSurface[] = [];
  export let selected = '';
  /** There are corner-mapped layers whose outlines can be copied in. */
  export let canImportMapping = false;
  /** Every effect slot is in use, so nothing more can be attached. */
  export let effectsFull = false;
  /** The surface each enabled effect is aimed at. */
  export let effectTargets: string[] = [];

  export let onshape: (kind: ShapeKind) => void;
  export let onselect: (id: string) => void;
  export let onrename: (name: string) => void;
  export let onbehavior: (behavior: Behavior) => void;
  /** A solid's role: what it is to the effects. */
  export let onrole: (role: ObjectRole) => void = () => {};
  const ROLES: { value: ObjectRole; label: string; hint: string }[] = [
    { value: 'burns', label: 'Burns', hint: 'Fire can catch on its edges. Like any solid, things bounce off it and run down it.' },
    { value: 'glass', label: 'Glass', hint: 'Rain and paint run down its face.' },
    { value: 'ledge', label: 'Ledge', hint: 'Snow, marbles and paint pile up on its top.' },
    { value: 'solid', label: 'Solid', hint: 'Things bounce off it and run down it.' },
  ];
  /** The depth slider is about to change: remember the scene for undo. */
  export let onheightstart: () => void;
  export let onheight: (height: number) => void;
  /** A look slider is about to change: remember the scene for undo. */
  export let onlookstart: () => void;
  /** `step` is a single change (a menu, a switch) and its own undo step. */
  export let onlook: (look: SurfaceLook | undefined, step: boolean) => void;
  export let onattach: (kind: EffectKind) => void;
  export let ontransform: (scale: number, angle?: number) => void;
  export let onduplicate: () => void;
  export let ondelete: () => void;
  export let onimportmapping: () => void;
  /** A zone's "When touched" settings; `step` is its own undo step. */
  export let ontrigger: (trigger: ZoneTrigger, step: boolean) => void;
  export let ontriggerstart: () => void;
  /** Fire the selected zone's actions now. */
  export let ontesttrigger: () => void;
  /** The 3D world is on: solid objects are blocks with a finish. */
  export let world = false;
  export let onfinish: (finish: SurfaceFinish) => void = () => {};
  /** The Apparition stage draws the scene: blocks take its seven materials; the 2D looks and Classic's effects are not offered. */
  export let onStage = false;
  /** Effects only on black (world look `effects`): nothing is drawn on the objects, so no finish or look to set. */
  export let realObjects = false;
  const STAGE_FINISHES: { value: StageSurface | 'inherit'; label: string }[] = [
    { value: 'inherit', label: 'Same as the stage' },
    { value: 'obsidian', label: 'Obsidian' },
    { value: 'limestone', label: 'Limestone' },
    { value: 'chrome', label: 'Chrome' },
    { value: 'brass', label: 'Brass' },
    { value: 'crystal-glass', label: 'Crystal glass' },
    { value: 'alabaster', label: 'Alabaster' },
    { value: 'real-object', label: 'Real object (light only)' },
  ];
  /** What a block shows on the stage: its own choice, else its legacy finish's, else the stage's. */
  const stageFinishOf = (f: SurfaceFinish) => (blockStageSurface(f) ?? (f.stage === undefined ? 'inherit' : f.stage)) as StageSurface | 'inherit';
  const FINISHES: { value: SurfaceFinishPreset; label: string }[] = [
    { value: 'stone', label: 'Stone' },
    { value: 'matte', label: 'Matte' },
    { value: 'chrome', label: 'Chrome' },
    { value: 'glass', label: 'Glass' },
    { value: 'neon', label: 'Neon' },
    { value: 'ink', label: 'Ink' },
    { value: 'light', label: 'Real object (light only)' },
  ];

  const ROTATE_STEP = Math.PI / 12;
  const sliderKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

  $: chosen = surfaces.find((s) => s.id === selected);
  $: full = surfaces.length >= MAX_SURFACES;
  $: look = chosen?.look;
  $: appearance = !look ? 'effects' : surfaceHidden(look) ? 'invisible' : 'custom';

  const FILLS: { value: SurfaceFill; label: string }[] = [
    { value: 'none', label: 'Empty (outline only)' },
    { value: 'contours', label: 'Contours' },
    { value: 'weave', label: 'Weave' },
    { value: 'ripples', label: 'Ripples' },
    { value: 'bands', label: 'Bands' },
    { value: 'spiral', label: 'Spiral' },
    { value: 'grid', label: 'Grid' },
    { value: 'stripes', label: 'Stripes' },
    { value: 'dots', label: 'Dots' },
    { value: 'checker', label: 'Checker' },
    { value: 'noise', label: 'Noise' },
    { value: 'glow', label: 'Solid glow' },
  ];
  const LOOK_SLIDERS: { key: 'brightness' | 'scale' | 'speed' | 'outline'; label: string; fillOnly: boolean }[] = [
    { key: 'brightness', label: 'Fill brightness', fillOnly: true },
    { key: 'scale', label: 'Pattern detail', fillOnly: true },
    { key: 'speed', label: 'Pattern motion', fillOnly: true },
    { key: 'outline', label: 'Outline', fillOnly: false },
  ];

  function setAppearance(value: string) {
    if (value === 'effects') onlook(undefined, true);
    else if (value === 'invisible') onlook(invisibleSurfaceLook(), true);
    else onlook(defaultSurfaceLook(), true);
  }
  function slide(patch: Partial<SurfaceLook>) {
    if (look) onlook({ ...look, ...patch }, false);
  }
  function startSlide(e: KeyboardEvent) {
    if (sliderKeys.includes(e.key) && !e.repeat) onlookstart();
  }
</script>

<div class="panel-heading"><strong>Objects & blockers</strong><span>{surfaces.length}/{MAX_SURFACES}</span></div>
<div class="tools">
  <button disabled={full} onclick={() => onshape('box')}>▭ Box</button>
  <button disabled={full} onclick={() => onshape('circle')}>○ Circle</button>
  <button disabled={full} onclick={() => onshape('triangle')}>△ Triangle</button>
</div>
<div class="surface-list">
  {#each surfaces as s}
    <button class:active={s.id === selected} onclick={() => onselect(s.id)}>
      <span>{s.name}</span><small>{s.behavior === 'solid' ? ROLES.find((r) => r.value === objectRole(s))?.label : s.behavior}</small>
    </button>
  {/each}
</div>
{#if chosen}
  <label>
    Object name
    <input value={chosen.name} onchange={(e) => onrename(e.currentTarget.value)} maxlength="80" />
  </label>
  <label>
    Interaction
    <select value={chosen.behavior} onchange={(e) => onbehavior(e.currentTarget.value as Behavior)}>
      <option value="solid">Solid blocker</option>
      <option value="emitter">Emitter boundary</option>
      <option value="attractor">Attractor</option>
      <option value="trigger">Trigger region</option>
    </select>
  </label>
  {#if chosen.behavior === 'solid'}
    {@const role = objectRole(chosen)}
    <div class="role-row">
      <span>Role</span>
      <div class="segmented" role="radiogroup" aria-label="Role">
        {#each ROLES as r}
          <button role="radio" aria-checked={role === r.value} class:active={role === r.value} title={r.hint} onclick={() => onrole(r.value)}>{r.label}</button>
        {/each}
      </div>
    </div>
    <p class="hint">{ROLES.find((r) => r.value === role)?.hint}</p>
  {/if}
  {#if chosen.behavior === 'trigger'}
    <InteractiveZonePanel
      trigger={chosen.trigger ?? defaultZoneTrigger()}
      burstTargets={effectTargets.filter((t) => t === chosen.id).length}
      onchange={ontrigger}
      onrearmstart={ontriggerstart}
      ontest={ontesttrigger}
      {world}
    />
  {/if}
  {#if chosen.behavior === 'solid'}
  <label>
    {world ? 'Block depth' : 'Blocker depth'} <output>{(chosen.height ?? 0.25).toFixed(2)}</output>
    <input
      type="range"
      min=".02"
      max=".9"
      step=".01"
      value={chosen.height ?? 0.25}
      onpointerdown={onheightstart}
      onkeydown={(e) => {
        if (sliderKeys.includes(e.key) && !e.repeat) onheightstart();
      }}
      oninput={(e) => onheight(+e.currentTarget.value)}
    />
  </label>
  {#if world && onStage}
    {@const finish = chosen.finish ?? defaultSurfaceFinish()}
    <label>
      Finish
      <select value={stageFinishOf(finish)} onchange={(e) => onfinish({ ...finish, stage: e.currentTarget.value as StageSurface | 'inherit' })}>
        {#each STAGE_FINISHES as f}
          <option value={f.value}>{f.label}</option>
        {/each}
      </select>
    </label>
  {:else if world && !realObjects}
    {@const finish = chosen.finish ?? defaultSurfaceFinish()}
    <label>
      Block finish
      <select value={finish.preset} onchange={(e) => onfinish({ ...finish, preset: e.currentTarget.value as SurfaceFinishPreset })}>
        {#each FINISHES as f}
          <option value={f.value}>{f.label}</option>
        {/each}
      </select>
    </label>
    {#if finish.preset !== 'light'}
      <label class="color-row">
        Block color
        <input type="color" value={finish.color} onchange={(e) => onfinish({ ...finish, color: e.currentTarget.value })} />
      </label>
    {:else}
      <p class="hint">The block is drawn only by the light and shadow that fall on it, for projecting onto a real object.</p>
    {/if}
  {/if}
  {/if}
  {#if !onStage && !realObjects}
  <div class="group-label">Look</div>
  <label>
    Appearance
    <select value={appearance} onchange={(e) => setAppearance(e.currentTarget.value)}>
      <option value="effects">Drawn by the effects</option>
      <option value="custom">Custom</option>
      <option value="invisible">Invisible (interaction only)</option>
    </select>
  </label>
  {#if look && appearance === 'invisible'}
    <p class="hint">Nothing of this object is drawn. It still blocks, emits, attracts or triggers.</p>
  {:else if look}
    <label>
      Inside
      <select value={look.fill} onchange={(e) => onlook({ ...look, fill: e.currentTarget.value as SurfaceFill }, true)}>
        {#each FILLS as f}
          <option value={f.value}>{f.label}</option>
        {/each}
      </select>
    </label>
    {#each LOOK_SLIDERS as c}
      {#if !c.fillOnly || look.fill !== 'none'}
        <label>
          {c.label} <output>{Math.round(look[c.key] * 100)}%</output>
          <input
            type="range"
            min="0"
            max="1"
            step=".01"
            value={look[c.key]}
            onpointerdown={onlookstart}
            onkeydown={startSlide}
            oninput={(e) => slide({ [c.key]: +e.currentTarget.value })}
          />
        </label>
      {/if}
    {/each}
    <label class="check">
      <input
        type="checkbox"
        checked={look.hue !== undefined}
        onchange={(e) => {
          const { hue: _hue, ...rest } = look;
          onlook(e.currentTarget.checked ? { ...rest, hue: 185 } : rest, true);
        }}
      />
      Own color
    </label>
    {#if look.hue !== undefined}
      <label>
        Color <output>{Math.round(look.hue)}°</output>
        <input
          type="range"
          min="0"
          max="360"
          step="1"
          value={look.hue}
          onpointerdown={onlookstart}
          onkeydown={startSlide}
          oninput={(e) => slide({ hue: +e.currentTarget.value })}
        />
      </label>
    {/if}
  {/if}
  {/if}
  {#if !onStage}
  <div class="group-label">Attach an effect</div>
  <!-- In the 3D world only its own effects come from an object; Liquid is withdrawn (interactiveEffects.ts). -->
  <div class="tools">
    {#if world}
      <button class="ignite" disabled={effectsFull} onclick={() => onattach('flames')}>♨ Set it on fire</button>
      <button disabled={effectsFull} onclick={() => onattach('drips')}>Drips</button>
      <button disabled={effectsFull} onclick={() => onattach('fluid')}>Fluid</button>
      <button disabled={effectsFull} onclick={() => onattach('balls3d')}>Balls</button>
    {:else}
      <button class="ignite" disabled={effectsFull} onclick={() => onattach('fire')}>♨ Ignite</button>
      <button disabled={effectsFull} onclick={() => onattach('smoke')}>Smoke</button>
    {/if}
  </div>
  {#if effectsFull}
    <p class="hint limit">All effect slots are in use. Remove an effect to attach another.</p>
  {/if}
  {/if}
  <div class="tools">
    <button onclick={() => ontransform(0.9)}>Scale −</button>
    <button onclick={() => ontransform(1.1)}>Scale +</button>
    <button onclick={() => ontransform(1, ROTATE_STEP)} title="Rotate 15°">Rotate</button>
  </div>
  <div class="tools">
    <button onclick={onduplicate} disabled={full}>Duplicate</button>
    <button class="danger" onclick={ondelete}>Delete object</button>
  </div>
{:else}
  <p class="hint">Select or draw an object to edit its geometry and attach an effect.</p>
{/if}
<button class="wide" disabled={!canImportMapping} onclick={onimportmapping}>Import mapping outlines</button>

<style>
  .role-row {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 10px;
  }
  .role-row .segmented {
    display: flex;
  }
  .role-row .segmented button {
    flex: 1;
  }
</style>
