<!--
  Stage outliner: the objects of one Apparition Stage layer, in order.
  Each object is an instance record (forge/apparitionStage.ts); edits here
  change only that object. Graph-made objects reopen their exact graph in
  Studio; built-ins open their full parameter inspector.
-->
<script lang="ts">
  import { project, recordDiscreteAction, scheduleHistorySnapshot } from '../stores/layers';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  import type { GpuShaderDef } from '../renderer/gpuShaderTypes';
  import GpuShaderPicker from '../components/gpu/GpuShaderPicker.svelte';
  import { apparitionThumbMap, specterCatalogWithApparition, specterThumbUrl } from '../specters/specters';
  import {
    BUILT_INS,
    STAGE_SHADER_ID,
    STAGE_MAX_OBJECTS,
    cannotAdd,
    duplicateInstance,
    placeUpdate,
    stageInstances,
    writeInstances,
    type StageInstance,
    type StagePlace,
  } from '../forge/apparitionStage';
  import { apparitionSystems } from './registry';
  import { studioTarget } from './actions';
  import { addToStage, commitInstances } from './stageEdit';
  import { STAGE_POS_MAX, STAGE_POS_MIN, STAGE_SCALE_MAX, STAGE_SCALE_MIN, openStageEditor, selectStageInstance, stageSelection } from './stageSelection';
  import {
    isStageOverriddenCameraParam,
    isStageOverriddenLightParam,
    stageLightingModeOf,
  } from '../forge/stageLighting';

  interface Props {
    layerId: string;
    params: Record<string, any>;
    setParam: (key: string, value: any) => void;
    /** True when hosted inside the full-screen StageEditorWorkspace (hides redundant Edit Stage button). */
    inStageEditor?: boolean;
  }
  let { layerId, params, inStageEditor = false }: Props = $props();

  let renaming = $state<string | null>(null);
  let message = $state('');
  let baked = $state<Set<string>>(new Set());
  $effect(() => {
    void fetch('./gpu-shader-thumbs/index.json')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((l) => { baked = new Set(Array.isArray(l) ? l : []); });
  });

  const selected = $derived($stageSelection[layerId] ?? null);
  const setSelected = (id: string | null) => selectStageInstance(layerId, id);
  const list = $derived(stageInstances(params));
  const current = $derived(list.find((s) => s.id === selected) ?? null);
  const asset = $derived(current ? $apparitionSystems.find((a) => a.shaderId === current.system) : undefined);
  const def = $derived(current ? (asset?.def ?? getShaderDef(current.system)) : undefined);
  const customThumbs = $derived(apparitionThumbMap($apparitionSystems));
  const builtInDefs = Object.keys(BUILT_INS)
    .map((id) => getShaderDef(id))
    .filter((d): d is GpuShaderDef => !!d);
  // Full stageable library with thumbnails: built-ins + installed Studio Specters,
  // explicitly excluding Apparition Stage itself and Ink full-frame worlds.
  const stageLibrary = $derived(
    specterCatalogWithApparition(
      $apparitionSystems.filter((a) => !a.retired && !!a.def && !a.bundle?.manifest.stage.inkPlate),
      builtInDefs,
    ).filter((d) => d.id !== STAGE_SHADER_ID),
  );
  const thumbFor = (system: string) => specterThumbUrl(system, baked, null, customThumbs);
  const lightingMode = $derived(stageLightingModeOf(params));
  const stageRigOwnsLight = $derived(lightingMode === 'stage');
  const name = (s: StageInstance) => s.label || getShaderDef(s.system)?.label || s.system;

  function commit(next: StageInstance[]) {
    if (!commitInstances(layerId, next)) message = 'This layer is no longer a Stage.';
  }
  function patch(id: string, change: Partial<StageInstance>) {
    commit(list.map((s) => (s.id === id ? { ...s, ...change } : s)));
  }
  function move(id: string, place: Partial<StagePlace>, continuous = false) {
    project.updateGPULayerParams(layerId, placeUpdate(params, id, place));
    if (continuous) scheduleHistorySnapshot();
    else recordDiscreteAction();
  }
  function setValue(key: string, value: unknown) {
    if (!current) return;
    const next = list.map((s) => (s.id === current.id ? { ...s, params: { ...s.params, [key]: value } } : s));
    project.updateGPULayerParams(layerId, writeInstances(next));
    scheduleHistorySnapshot();
  }
  function reorder(id: string, by: number) {
    const i = list.findIndex((s) => s.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  }
  function duplicate(id: string) {
    const src = list.find((s) => s.id === id);
    const why = src && cannotAdd(list, src.system);
    if (why) {
      message = why;
      return;
    }
    const next = duplicateInstance(list, id);
    if (next) {
      commit(next);
      setSelected(next[next.findIndex((s) => s.id === id) + 1].id);
    }
  }
  function remove(id: string) {
    commit(list.filter((s) => s.id !== id));
    if (params.stageSolo === id) project.updateGPULayerParams(layerId, { stageSolo: '' });
    if (selected === id) setSelected(null);
  }
  function reset(id: string) {
    move(id, { position: [0, 0, 0], turn: 0, scale: 1, pitch: 0, roll: 0 });
  }
  function solo(id: string) {
    project.updateGPULayerParams(layerId, { stageSolo: params.stageSolo === id ? '' : id });
    recordDiscreteAction();
  }
  function addSystem(systemId: string) {
    if (!systemId) return;
    const r = addToStage(layerId, systemId);
    message = r.reason ?? '';
    if (r.id) setSelected(r.id);
  }
  function edit(s: StageInstance) {
    const a = $apparitionSystems.find((x) => x.shaderId === s.system);
    if (a?.graph) studioTarget.set({ graph: a.graph, edit: { layerId, instance: s.id, shader: s.system } });
    else setSelected(s.id);
  }
  const hex = (rgb: number[]) =>
    '#' + rgb.slice(0, 3).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
  const AXES: { label: string; get: (p: StagePlace) => number; set: (p: StagePlace, v: number) => Partial<StagePlace>; min: number; max: number; step: number }[] = [
    { label: 'X', get: (p) => p.position[0], set: (p, v) => ({ position: [v, p.position[1], p.position[2]] }), min: STAGE_POS_MIN, max: STAGE_POS_MAX, step: 0.05 },
    { label: 'Y', get: (p) => p.position[1], set: (p, v) => ({ position: [p.position[0], v, p.position[2]] }), min: STAGE_POS_MIN, max: STAGE_POS_MAX, step: 0.05 },
    { label: 'Z', get: (p) => p.position[2], set: (p, v) => ({ position: [p.position[0], p.position[1], v] }), min: STAGE_POS_MIN, max: STAGE_POS_MAX, step: 0.05 },
    { label: 'Turn°', get: (p) => p.turn, set: (_, v) => ({ turn: v }), min: -180, max: 180, step: 1 },
    { label: 'Tilt°', get: (p) => p.pitch ?? 0, set: (_, v) => ({ pitch: v }), min: -180, max: 180, step: 1 },
    { label: 'Roll°', get: (p) => p.roll ?? 0, set: (_, v) => ({ roll: v }), min: -180, max: 180, step: 1 },
    { label: 'Scale', get: (p) => p.scale, set: (_, v) => ({ scale: v }), min: STAGE_SCALE_MIN, max: STAGE_SCALE_MAX, step: 0.05 },
  ];
</script>

<section aria-label="Stage objects">
  <header>
    <strong>Stage objects</strong>
    <span class="head-right">
      <small>{list.length}/{STAGE_MAX_OBJECTS}</small>
      {#if !inStageEditor}
        <button class="edit-stage-btn" onclick={() => openStageEditor(layerId)} title="Open the full-screen 3D Stage Editor with viewport light cones, floor grid, and direct orbit">Edit Stage ⤢</button>
      {/if}
    </span>
  </header>
  <ul>
    {#each list as s, i (s.id)}
      <li class:on={selected === s.id} class:dim={s.hidden || (params.stageSolo && params.stageSolo !== s.id)}>
        {#if renaming === s.id}
          <input
            class="rename"
            value={s.label ?? ''}
            placeholder={getShaderDef(s.system)?.label ?? s.system}
            onkeydown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') renaming = null;
            }}
            onblur={(e) => {
              if (renaming === s.id) patch(s.id, { label: e.currentTarget.value.trim() || undefined });
              renaming = null;
            }}
          />
        {:else}
          {@const thumb = thumbFor(s.system)}
          <button
            class="name"
            onclick={() => setSelected(selected === s.id ? null : s.id)}
            ondblclick={() => edit(s)}
            title="Double-click to edit"
          >
            {#if thumb}<img class="row-thumb" src={thumb} alt="" />{/if}
            <span class="row-label">{#if s.broken}<span class="warn">⚠</span>{/if}{name(s)}</span>
          </button>
        {/if}
        <span class="tools">
          <button title="Rename" onclick={() => (renaming = s.id)}>✎</button>
          <button title={params.stageSolo === s.id ? 'Unsolo' : 'Solo'} class:lit={params.stageSolo === s.id} onclick={() => solo(s.id)}>S</button>
          <button title={s.hidden ? 'Show' : 'Hide'} onclick={() => patch(s.id, { hidden: !s.hidden })}>{s.hidden ? '◌' : '●'}</button>
          <button title="Move up" disabled={i === 0} onclick={() => reorder(s.id, -1)}>↑</button>
          <button title="Move down" disabled={i === list.length - 1} onclick={() => reorder(s.id, 1)}>↓</button>
        </span>
      </li>
    {/each}
  </ul>
  {#if list.length < STAGE_MAX_OBJECTS}
    <div class="add add-row">
      <div class="add-picker">
        <GpuShaderPicker
          shaders={stageLibrary}
          currentId={null}
          title="Add object to Stage"
          triggerLabel="+ Add object…"
          allowReselect
          disabledReason={(id) => cannotAdd(list, id)}
          onPick={addSystem}
        />
      </div>
      <button
        class="quick-lens-btn"
        onclick={() => addSystem('forge-lens')}
        title="Add an independent refractive Optical Lens to this Stage (stack multiple!)"
      >+ Optical Lens</button>
      {#if !inStageEditor}
        <button
          class="quick-lens-btn"
          onclick={() => openStageEditor(layerId, 'creator')}
          title="Open 3D Specter Creator to build a new Specter for this Stage"
        >+ Build 3D</button>
      {/if}
    </div>
  {/if}
  {#if message}<p class="msg" role="status">{message}</p>{/if}

  {#if current}
    <div class="inspector">
      {#if current.broken}
        <p class="msg">{current.broken}. The record is kept so nothing is lost; reset it or delete it.</p>
      {/if}
      <div class="actions">
        {#if asset?.graph}<button onclick={() => edit(current)}>Edit nodes</button>{/if}
        <button onclick={() => duplicate(current.id)}>Duplicate</button>
        <button onclick={() => reset(current.id)}>Reset</button>
        <button class="danger" onclick={() => remove(current.id)}>Delete</button>
      </div>
      <div class="grid">
        {#each AXES as axis}
          <label>
            <span>{axis.label}</span>
            <input
              type="number"
              min={axis.min}
              max={axis.max}
              step={axis.step}
              value={axis.get(current.place)}
              onchange={(e) => {
                const v = e.currentTarget.valueAsNumber;
                if (Number.isFinite(v) && e.currentTarget.checkValidity()) move(current.id, axis.set(current.place, v));
              }}
            />
          </label>
        {/each}
      </div>
      {#if def}
        {#if !asset?.graph && current.system.startsWith('apparition:')}
          <small>Compiled system: its declared controls only. The source graph was not saved with it.</small>
        {/if}
        {#each def.looks ?? [] as look}
          <button onclick={() => patch(current.id, { params: { ...def.defaultParams, ...look.params } })}>{look.label}</button>
        {/each}
        {@const visible = def.paramSchema.filter((c) => !isStageOverriddenCameraParam(c))}
        {@const hiddenCameraCount = def.paramSchema.length - visible.length}
        {#if hiddenCameraCount > 0}
          <small class="stage-owned-note">Camera &amp; Lens ({hiddenCameraCount}) are controlled by the single Stage camera.</small>
        {/if}
        {#each visible as c, ci (c.key)}
          {@const lightMuted = stageRigOwnsLight && isStageOverriddenLightParam(c)}
          {#if c.group && visible[ci - 1]?.group !== c.group}
            <strong class="group" class:muted-group={lightMuted}>
              {c.group}{#if lightMuted} <span class="override-pill">Stage Rig</span>{/if}
            </strong>
          {/if}
          {@const val = current.params?.[c.key] ?? def.defaultParams[c.key]}
          {#if c.kind === 'slider'}
            <label class="param" class:overridden={lightMuted} title={lightMuted ? 'Overridden by Stage Rig lighting — switch to Blend or Specters Only in Stage Lighting to edit' : undefined}
              ><span>{c.label}</span><input
                type="range"
                min={c.min}
                max={c.max}
                step={c.step}
                value={val}
                disabled={lightMuted}
                oninput={(e) => setValue(c.key, e.currentTarget.valueAsNumber)}
              /><output>{Number(val).toFixed(2)}</output></label
            >
          {:else if c.kind === 'toggle'}
            <label class="param" class:overridden={lightMuted} title={lightMuted ? 'Overridden by Stage Rig lighting — switch to Blend or Specters Only in Stage Lighting to edit' : undefined}
              ><span>{c.label}</span><input type="checkbox" checked={!!val} disabled={lightMuted} onchange={(e) => setValue(c.key, e.currentTarget.checked)} /></label
            >
          {:else if c.kind === 'select'}
            <label class="param" class:overridden={lightMuted} title={lightMuted ? 'Overridden by Stage Rig lighting — switch to Blend or Specters Only in Stage Lighting to edit' : undefined}
              ><span>{c.label}</span><select value={val} disabled={lightMuted} onchange={(e) => setValue(c.key, e.currentTarget.value)}
                >{#each c.options as o}<option value={o.value}>{o.label}</option>{/each}</select
              ></label
            >
          {:else if c.kind === 'color' && Array.isArray(val)}
            <label class="param" class:overridden={lightMuted} title={lightMuted ? 'Overridden by Stage Rig lighting — switch to Blend or Specters Only in Stage Lighting to edit' : undefined}
              ><span>{c.label}</span><input
                type="color"
                value={hex(val)}
                disabled={lightMuted}
                oninput={(e) => setValue(c.key, e.currentTarget.value.slice(1).match(/../g)?.map((x) => parseInt(x, 16)))}
              /></label
            >
          {/if}
        {/each}
      {/if}
    </div>
  {/if}
  <small>The Stage owns camera, environment, haze and smoke. One glass volume is shared; extra glass cores render at the secondary resolution.</small>
</section>

<style>
  section {
    padding: 10px;
    background: #15171d;
    border: 1px solid #23262f;
    border-radius: 8px;
    font-size: 12px;
    display: grid;
    gap: 8px;
  }
  .group {
    color: #9aa1b0;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .group.muted-group {
    opacity: 0.5;
  }
  .override-pill {
    padding: 1px 5px;
    border-radius: 3px;
    background: #1d263b;
    border: 1px solid #3c5694;
    color: #9cbcff;
    font-size: 9px;
    letter-spacing: 0.04em;
  }
  .stage-owned-note {
    font-size: 11px;
    color: #7f8899;
    font-style: italic;
  }
  .param.overridden {
    opacity: 0.36;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .head-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .edit-stage-btn {
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-color: #5278ff;
    background: #1d2b5c;
    color: #e2ebff;
  }
  .edit-stage-btn:hover {
    background: #273c82;
  }
  small {
    color: #9aa1b0;
    line-height: 1.4;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 4px;
    border-radius: 6px;
    padding: 2px;
  }
  li.on {
    background: #222839;
  }
  li.dim .name {
    opacity: 0.5;
  }
  .name,
  .rename {
    flex: 1;
    text-align: left;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row-thumb {
    width: 28px;
    height: 16px;
    object-fit: cover;
    border-radius: 2px;
    flex: 0 0 auto;
    background: #000;
  }
  .row-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tools {
    display: flex;
    gap: 2px;
  }
  .tools button {
    width: 22px;
    padding: 2px 0;
  }
  .lit {
    border-color: #6ea8ff;
    color: #cfe0ff;
  }
  .warn {
    color: #f0c05a;
    margin-right: 4px;
  }
  .add,
  .actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .add-row {
    flex-wrap: nowrap;
    align-items: stretch;
  }
  .add-picker {
    flex: 1 1 auto;
    min-width: 0;
  }
  .quick-lens-btn {
    flex: 0 0 auto;
    padding: 0 9px;
    border-radius: 6px;
    border: 1px solid rgba(95, 201, 214, 0.42);
    background: rgba(95, 201, 214, 0.14);
    color: #c2f7ff;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .quick-lens-btn:hover {
    background: rgba(95, 201, 214, 0.24);
    border-color: rgba(95, 201, 214, 0.72);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
  .grid label {
    display: grid;
    gap: 2px;
    color: #9aa1b0;
  }
  .param {
    display: grid;
    grid-template-columns: 96px 1fr 40px;
    align-items: center;
    gap: 6px;
    color: #b9bdc8;
  }
  .inspector {
    display: grid;
    gap: 8px;
    border-top: 1px solid #23262f;
    padding-top: 8px;
  }
  .msg {
    margin: 0;
    color: #f0c05a;
  }
  button,
  select,
  input[type='number'],
  .rename {
    font: inherit;
    color: inherit;
    background: #1d2028;
    border: 1px solid #2c303b;
    border-radius: 6px;
    padding: 4px 6px;
    min-width: 0;
  }
  button {
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button:hover:not(:disabled) {
    border-color: #6ea8ff;
  }
  .danger:hover {
    border-color: #e88a7a;
  }
  input[type='range'] {
    accent-color: #6ea8ff;
    min-width: 0;
  }
</style>
