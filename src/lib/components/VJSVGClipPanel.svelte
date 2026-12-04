<script lang="ts">
  import type { SVGContent, SVGRenderMode, SVGMaterialPreset } from '../types';
  import { SVG_AUTOMATABLE_PARAMS, svgParamValue, type SvgParamDescriptor } from '../svg/svgParamSchema';
  import { isUsableSvgSource } from '../svg/svgSourceCheck';
  import { showToast } from '../stores/errorToast';

  export let content: SVGContent;
  export let onUpdate: (updates: Partial<SVGContent>) => void;
  /** The row's control scope, `vj:<row>` or `vj-b:<row>`, for MIDI learn. */
  export let midiPrefix: string;

  const renderModes: { value: SVGRenderMode; label: string }[] = [
    { value: 'source', label: 'Original SVG' },
    { value: 'flat', label: 'Flat (2D)' },
    { value: 'extrude', label: '3D extrude' },
  ];
  const materialPresets: { value: SVGMaterialPreset; label: string }[] = [
    { value: 'holographic', label: 'Holographic' },
    { value: 'chrome', label: 'Chrome' },
    { value: 'glass', label: 'Glass' },
    { value: 'neon', label: 'Neon' },
    { value: 'matte', label: 'Matte' },
  ];

  $: renderMode = content.renderMode ?? 'source';
  // The 3D and material params only draw in 3D extrude; the rest in every mode.
  $: groups = groupParams(renderMode === 'extrude');

  function groupParams(extruded: boolean): Array<[string, SvgParamDescriptor[]]> {
    const out = new Map<string, SvgParamDescriptor[]>();
    for (const param of SVG_AUTOMATABLE_PARAMS) {
      if (!extruded && (param.group === '3D' || param.group === 'Material')) continue;
      out.set(param.group, [...(out.get(param.group) ?? []), param]);
    }
    return [...out];
  }

  function shown(param: SvgParamDescriptor, value: number): string {
    if (param.step >= 1) return value.toFixed(0);
    if (param.step >= 0.1) return value.toFixed(1);
    if (param.step >= 0.01) return value.toFixed(2);
    return value.toFixed(4);
  }

  async function replaceArtwork(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const text = await file.text().catch(() => '');
    if (!isUsableSvgSource(text)) {
      showToast(`${file.name} is not a valid SVG file.`, 'error');
      return;
    }
    onUpdate({ svgSource: text });
  }
</script>

<div data-help-page="clip-launcher" class="svg-clip-panel">
  <section>
    <div class="section-label">Artwork</div>
    <div class="select-row">
      <span>{content.svgSource ? 'SVG loaded' : 'No SVG'}</span>
      <label class="file-button">
        <input type="file" accept=".svg,image/svg+xml" onchange={replaceArtwork} />
        {content.svgSource ? 'Replace' : 'Load SVG'}
      </label>
    </div>
    <label class="select-row"><span>Render mode</span>
      <select value={renderMode} onchange={(event) => onUpdate({ renderMode: (event.target as HTMLSelectElement).value as SVGRenderMode })}
        data-midi-path={`${midiPrefix}:svg:renderMode`} data-midi-label="SVG render mode"
        data-midi-min="0" data-midi-max={renderModes.length - 1} data-midi-step="1"
        data-midi-discrete={renderModes.map((mode) => mode.value).join(',')}>
        {#each renderModes as mode}<option value={mode.value}>{mode.label}</option>{/each}
      </select>
    </label>
    {#if renderMode === 'extrude'}
      <label class="select-row"><span>Material</span>
        <select value={content.materialPreset ?? 'holographic'} onchange={(event) => onUpdate({ materialPreset: (event.target as HTMLSelectElement).value as SVGMaterialPreset })}
          data-midi-path={`${midiPrefix}:svg:materialPreset`} data-midi-label="SVG material"
          data-midi-min="0" data-midi-max={materialPresets.length - 1} data-midi-step="1"
          data-midi-discrete={materialPresets.map((preset) => preset.value).join(',')}>
          {#each materialPresets as preset}<option value={preset.value}>{preset.label}</option>{/each}
        </select>
      </label>
    {/if}
  </section>

  {#each groups as [group, params] (group)}
    <section>
      <div class="section-label">{group}</div>
      {#each params as param (param.key)}
        {@const value = svgParamValue(content, param)}
        <label class="range-row"><span>{param.label}</span>
          <input type="range" min={param.min} max={param.max} step={param.step} {value}
            data-midi-path={`${midiPrefix}:svg:${param.key}`} data-midi-label={param.label}
            data-midi-min={param.min} data-midi-max={param.max} data-midi-step={param.step}
            oninput={(event) => onUpdate({ [param.key]: Number((event.target as HTMLInputElement).value) } as Partial<SVGContent>)} />
          <output>{shown(param, value)}</output>
        </label>
      {/each}
    </section>
  {/each}
</div>

<style>
  .svg-clip-panel { display: flex; flex-direction: column; gap: 0; padding: 0 10px 14px; color: var(--ga-ink-1, #ada9a2); font-size: var(--ga-text-control, 12px); }
  /* Flat sections: an eyebrow and a hairline, as in the other clip panels. */
  section { padding: 10px 0; border-top: 1px solid var(--ga-line-1, rgba(245, 236, 222, 0.07)); display: flex; flex-direction: column; gap: 4px; }
  section:first-child { border-top: 0; }
  .section-label { margin-bottom: 4px; color: var(--ga-ink-2, #89857e); font-size: var(--ga-text-eyebrow, 10px); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking, 0.08em); line-height: 1.2; text-transform: uppercase; }
  .range-row { display: grid; grid-template-columns: 80px minmax(80px, 1fr) 44px; align-items: center; gap: 8px; min-height: var(--ga-control-h, 26px); }
  .range-row input { width: 100%; accent-color: var(--ga-slider-fill, var(--ga-selection-line, #5278ff)); }
  output { color: var(--ga-ink-1, #ada9a2); font: var(--ga-text-meta, 11px) var(--ga-font-mono, monospace); font-variant-numeric: tabular-nums; text-align: right; }
  .select-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--ga-control-h, 26px); }
  select { height: var(--ga-control-h, 26px); box-sizing: border-box; min-width: 150px; max-width: 70%; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); background: var(--ga-slot, #060504); color: var(--ga-ink-0, #f2ede4); padding: 0 8px; font-size: var(--ga-text-control, 12px); }
  .file-button { display: inline-flex; align-items: center; height: var(--ga-control-h-sm, 22px); box-sizing: border-box; padding: 0 8px; border: 1px solid var(--ga-line-2, rgba(245, 236, 222, 0.13)); border-radius: var(--ga-r-hard, 5px); background: var(--ga-card, #16140f); color: var(--ga-ink-1, #ada9a2); font-weight: var(--ga-weight-control, 600); cursor: pointer; }
  .file-button:hover { border-color: var(--ga-line-3, rgba(245, 236, 222, 0.24)); color: var(--ga-ink-0, #f2ede4); }
  .file-button input { display: none; }
</style>
