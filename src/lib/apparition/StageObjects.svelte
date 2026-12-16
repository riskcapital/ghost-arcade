<script lang="ts">
  import { project } from '../stores/layers';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  import { DEFAULT_SLOTS, BUILT_INS } from '../forge/apparitionStage';
  import { apparitionSystems } from './registry';
  import { studioTarget } from './actions';
  export let layerId: string;
  export let params: Record<string, any>;
  export let setParam: (key: string, value: any) => void;
  let edit = -1;
  $: ids = DEFAULT_SLOTS.map(([id], i) => String(params[`stage${i}System`] ?? id));
  $: library = [...Object.keys(BUILT_INS), ...$apparitionSystems.filter((a) => a.def).map((a) => a.shaderId)];
  $: slot = 'stage' + edit;
  $: active = ids[edit];
  $: asset = $apparitionSystems.find((a) => a.shaderId === active);
  $: def = active && (asset?.def ?? getShaderDef(active));
  $: values = params[slot + 'Params'] ?? {};
  function change(key: string, value: any) {
    setParam(slot + 'Params', { ...values, [key]: value });
  }
  function duplicate(i: number) {
    const j = ids.indexOf('');
    if (j < 0 || !ids[i].startsWith('apparition:')) return;
    const updates: Record<string, unknown> = {};
    for (const suffix of ['Params', 'Y', 'Z', 'Turn', 'Scale']) {
      const value =
        params[`stage${i}${suffix}`] ??
        (suffix === 'Params' ? {} : suffix === 'Scale' ? 1 : suffix === 'Z' ? DEFAULT_SLOTS[i][2] : 0);
      updates[`stage${j}${suffix}`] = JSON.parse(JSON.stringify(value));
    }
    const x = Number(params[`stage${i}X`] ?? DEFAULT_SLOTS[i][1]);
    project.updateGPULayerParams(layerId, {
      ...updates,
      [`stage${j}Hidden`]: false,
      [`stage${j}X`]: x + (x > 3.5 ? -1.5 : 1.5),
    });
    setParam(`stage${j}System`, ids[i]);
    edit = j;
  }
  function select(i: number, id: string) {
    project.updateGPULayerParams(layerId, { [`stage${i}Params`]: {}, [`stage${i}Hidden`]: false });
    setParam(`stage${i}System`, id);
    edit = id ? i : -1;
  }
  const hex = (rgb: number[]) =>
    '#' +
    rgb
      .slice(0, 3)
      .map((c) => Math.round(c).toString(16).padStart(2, '0'))
      .join('');
</script>

<section>
  <strong>Stage objects</strong>
  {#each ids as id, i}
    <div class="line">
      <button class:on={edit === i} onclick={() => (edit = edit === i ? -1 : i)}
        >{i + 1} · {id ? (getShaderDef(id)?.label ?? id) : 'Add object'}</button
      >
      {#if id}
        <button onclick={() => setParam(`stage${i}Hidden`, !params[`stage${i}Hidden`])}
          >{params[`stage${i}Hidden`] ? 'Show' : 'Hide'}</button
        >
        <button onclick={() => (edit = edit === i ? -1 : i)}>{edit === i ? 'Done' : 'Edit'}</button>
      {/if}
    </div>
    {#if edit === i}
      <select aria-label="Object" value={id} onchange={(e) => select(i, e.currentTarget.value)}>
        <option value="">Empty</option>
        {#each library as key}
          <option value={key} disabled={!!BUILT_INS[key] && key !== id && ids.includes(key)}
            >{getShaderDef(key)?.label ?? key}</option
          >
        {/each}
      </select>
      {#if def}
        {#if asset && ids.includes('')}<button onclick={() => duplicate(i)}>Duplicate object</button>{/if}
        {#if asset?.graph}
          <button onclick={() => studioTarget.set({ graph: asset?.graph, edit: { layerId, slot: i, shader: id } })}
            >Edit nodes</button
          >
        {/if}
        {#each ['X', 'Y', 'Z', 'Turn', 'Scale'] as axis}
          {@const key = slot + axis}
          <label
            >{axis}<input
              type="number"
              step={axis === 'Turn' ? 1 : 0.05}
              min={axis === 'Scale' ? 0.25 : axis === 'Turn' ? -180 : -5}
              max={axis === 'Scale' ? 2 : axis === 'Turn' ? 180 : 5}
              value={params[key] ??
                (axis === 'Scale' ? 1 : axis === 'X' ? DEFAULT_SLOTS[i][1] : axis === 'Z' ? DEFAULT_SLOTS[i][2] : 0)}
              onchange={(e) => {
                if (e.currentTarget.checkValidity() && Number.isFinite(e.currentTarget.valueAsNumber))
                  setParam(key, e.currentTarget.valueAsNumber);
              }}
            /></label
          >
        {/each}
        {#each def.looks ?? [] as look}
          <button onclick={() => setParam(slot + 'Params', { ...def.defaultParams, ...look.params })}
            >{look.label}</button
          >
        {/each}
        {@const visible = def.paramSchema.filter((c) => c.group !== 'Camera')}
        {#each visible as c, ci}
          {#if c.group && visible[ci - 1]?.group !== c.group}<strong>{c.group}</strong>{/if}
          {@const val = values[c.key] ?? def.defaultParams[c.key]}
          {#if c.kind === 'slider'}
            <label
              >{c.label}<input
                type="range"
                min={c.min}
                max={c.max}
                step={c.step}
                value={val}
                oninput={(e) => change(c.key, e.currentTarget.valueAsNumber)}
              />{val}</label
            >
          {:else if c.kind === 'toggle'}
            <label
              >{c.label}<input
                type="checkbox"
                checked={val}
                onchange={(e) => change(c.key, e.currentTarget.checked)}
              /></label
            >
          {:else if c.kind === 'select'}
            <label
              >{c.label}<select value={val} onchange={(e) => change(c.key, e.currentTarget.value)}
                >{#each c.options as o}<option value={o.value}>{o.label}</option>{/each}</select
              ></label
            >
          {:else if c.kind === 'color' && Array.isArray(val)}
            <label
              >{c.label}<input
                type="color"
                value={hex(val)}
                oninput={(e) =>
                  change(
                    c.key,
                    e.currentTarget.value
                      .slice(1)
                      .match(/../g)
                      ?.map((x) => parseInt(x, 16)),
                  )}
              /></label
            >
          {/if}
        {/each}
      {/if}
    {/if}
  {/each}
  <small
    >Up to four glass cores share the camera, shadows and atmosphere.</small
  >
</section>

<style>
  section {
    padding: 10px;
    background: #171922;
    border-radius: 9px;
    font-size: 12px;
  }
  strong {
    color: #9cdfcf;
  }
  small {
    color: #aab3c3;
    line-height: 1.4;
  }
  .line,
  label {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 7px 0;
    justify-content: space-between;
  }
  button,
  select,
  input[type='number'] {
    color: inherit;
    background: #282c38;
    border: 1px solid #383f51;
    border-radius: 6px;
    padding: 5px;
    max-width: 100%;
  }
  button {
    cursor: pointer;
  }
  .line button:first-child {
    flex: 1;
    text-align: left;
  }
  .on,
  button:hover {
    border-color: #80eace;
  }
  input {
    min-width: 0;
    max-width: 45%;
    accent-color: #80eace;
  }
</style>
