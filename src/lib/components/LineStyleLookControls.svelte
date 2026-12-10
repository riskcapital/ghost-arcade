<script lang="ts">
  /**
   * A line's Style controls (its stroke type's own, LINE_STYLE_CONTROLS) and
   * the Look section every style has (feather, glow, taper, colour along the
   * line). Values come in as the stroke and look; changes go out through
   * onstroke(key, value) and onlook(patch).
   */
  import { LINE_LOOK_DEFAULTS, LINE_STYLE_CONTROLS, type LineLook, type LineStroke } from '../lines/types';

  interface Props {
    stroke: LineStroke;
    look: LineLook | undefined;
    onstroke: (key: string, value: unknown) => void;
    onlook: (patch: Partial<LineLook>) => void;
  }
  let { stroke, look, onstroke, onlook }: Props = $props();

  const lk = $derived({ ...LINE_LOOK_DEFAULTS, ...(look ?? {}) });

  function rgbaToHex(rgba: readonly number[]): string {
    const h = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
    return `#${h(rgba[0])}${h(rgba[1])}${h(rgba[2])}`;
  }
  function hexToRgba(hex: string, alpha = 1): [number, number, number, number] {
    return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, alpha];
  }
</script>

<!-- This style's own controls, beyond thickness and colour -->
{#if LINE_STYLE_CONTROLS[stroke.type]?.length}
  <div class="sec-label">Style</div>
  {#each LINE_STYLE_CONTROLS[stroke.type] ?? [] as ctl (ctl.key)}
    {@const val = Number((stroke as unknown as Record<string, number>)[ctl.key] ?? ctl.default)}
    <div class="control-row">
      <span class="control-label">{ctl.label}</span>
      {#if ctl.options}
        <select class="param-select" value={String(Math.round(val))}
          onchange={(e) => onstroke(ctl.key, Number((e.target as HTMLSelectElement).value))}>
          {#each ctl.options as opt, i}<option value={String(i)}>{opt}</option>{/each}
        </select>
      {:else}
        <input type="range" min={ctl.min} max={ctl.max} step={ctl.step} value={val}
          oninput={(e) => onstroke(ctl.key, parseFloat((e.target as HTMLInputElement).value))} />
        <span class="control-value">{ctl.step >= 1 ? Math.round(val) : val.toFixed(2)}</span>
      {/if}
    </div>
  {/each}
{/if}

<!-- Look: on every style -->

<div class="sec-label">Look</div>
<div class="control-row">
  <span class="control-label">Edge feather</span>
  <input type="range" min="0" max="1" step="0.01" value={lk.feather}
    oninput={(e) => onlook({ feather: parseFloat((e.target as HTMLInputElement).value) })} />
  <span class="control-value">{lk.feather.toFixed(2)}</span>
</div>
<div class="control-row">
  <span class="control-label">Glow</span>
  <input type="range" min="0" max="3" step="0.05" value={lk.glow}
    oninput={(e) => onlook({ glow: parseFloat((e.target as HTMLInputElement).value) })} />
  <span class="control-value">{lk.glow.toFixed(2)}</span>
</div>
<div class="control-row">
  <span class="control-label">Taper start</span>
  <input type="range" min="0" max="1" step="0.01" value={lk.taperStart}
    oninput={(e) => onlook({ taperStart: parseFloat((e.target as HTMLInputElement).value) })} />
  <span class="control-value">{lk.taperStart.toFixed(2)}</span>
</div>
<div class="control-row">
  <span class="control-label">Taper end</span>
  <input type="range" min="0" max="1" step="0.01" value={lk.taperEnd}
    oninput={(e) => onlook({ taperEnd: parseFloat((e.target as HTMLInputElement).value) })} />
  <span class="control-value">{lk.taperEnd.toFixed(2)}</span>
</div>
<div class="control-row">
  <span class="control-label">Colour to</span>
  <input type="color" value={rgbaToHex(lk.endColor)}
    oninput={(e) => onlook({ endColor: hexToRgba((e.target as HTMLInputElement).value, 1) })} />
  <input type="range" min="0" max="1" step="0.01" value={lk.gradient}
    oninput={(e) => onlook({ gradient: parseFloat((e.target as HTMLInputElement).value) })} />
  <span class="control-value">{lk.gradient.toFixed(2)}</span>
</div>

<style>
  .sec-label {
    display: flex; align-items: center; justify-content: space-between;
    font-size: var(--ga-text-eyebrow); font-weight: 700; color: var(--ga-ink-2); text-transform: uppercase; letter-spacing: var(--ga-eyebrow-tracking);
    margin: 16px 0 8px; padding-top: 12px; border-top: 1px solid var(--ga-line-1);
  }
  .control-row { display: flex; align-items: center; gap: 8px; min-height: var(--ga-control-h); margin-bottom: 4px; }
  .control-label { width: 84px; font-size: var(--ga-text-control); color: var(--ga-ink-1); flex-shrink: 0; }
  .control-row input[type="range"] { flex: 1; min-width: 0; height: 4px; appearance: none; background: var(--ga-line-2); border-radius: 2px; outline: none; }
  .control-row input[type="range"]::-webkit-slider-thumb {
    appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--ga-selection-line); cursor: pointer; border: 2px solid var(--ga-panel);
  }
  .control-row input[type="color"] { width: 40px; height: var(--ga-control-h-sm); border: 1px solid var(--ga-line-2); border-radius: var(--ga-r-hard); cursor: pointer; padding: 0; }
  .control-row select {
    flex: 1; min-width: 0; height: var(--ga-control-h); background: var(--ga-slot); color: var(--ga-ink-0); border: 1px solid var(--ga-line-2);
    padding: 0 8px; border-radius: var(--ga-r-hard); font-size: var(--ga-text-control);
  }
  .control-value { width: 45px; text-align: right; font-size: var(--ga-text-meta); color: var(--ga-ink-1); font-variant-numeric: tabular-nums; flex-shrink: 0; }
</style>
