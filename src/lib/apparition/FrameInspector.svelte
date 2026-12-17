<script lang="ts">
  import { nativeRendererRuntime } from '../stores/nativeRenderer';
  import type { RendererStatus } from '../api/native-renderer';
  import { passCosts } from './passCosts';

  let previous: RendererStatus['gpu_pass_timing'];
  let costs: ReturnType<typeof passCosts> = [];
  function sample(report: RendererStatus['gpu_pass_timing']) {
    if (report === previous) return;
    costs = passCosts(previous, report);
    previous = report;
  }
  $: sample($nativeRendererRuntime.passTiming);
  $: profile = $nativeRendererRuntime.frameProfile;
  $: budget = 1000 / (profile?.target || 60);
</script>

{#if profile?.wall && profile.target > 0}
  <details>
    <summary>Scene performance <b>{$nativeRendererRuntime.outputFps?.toFixed(1) ?? '—'} FPS</b></summary>
    <div class="line"><span>{$nativeRendererRuntime.outputSize ?? '—'}</span><span>{profile.target} FPS · {budget.toFixed(2)} ms</span></div>
    <div class="grid">
      <small>ms</small><small>P50</small><small>P95</small><small>P99</small>
      <span>Frame interval</span>
      {#each [profile.wall.p50, profile.wall.p95, profile.wall.p99] as ms}
        <span class:slow={ms > budget}>{ms.toFixed(2)}</span>
      {/each}
      {#if profile.forge}
        <span>Forge GPU</span>
        {#each [profile.forge.p50, profile.forge.p95, profile.forge.p99] as ms}
          <span class:slow={ms > budget}>{ms.toFixed(2)}</span>
        {/each}
      {/if}
    </div>
    <div class="line"><span>Intervals over budget</span><span>{profile.wall.over} / {profile.wall.count}</span></div>
    {#if profile.forge}
      <div class="line"><span>Forge GPU samples</span><span>{profile.forge.count}</span></div>
    {/if}
    {#if profile.telemetry}
      <div class="line">
        <span>Internal res</span>
        <span>{profile.telemetry.render_width}×{profile.telemetry.render_height}</span>
      </div>
      <div class="line">
        <span>Secondary glass</span>
        <span>{profile.telemetry.glass_tier}{profile.telemetry.glass_auto ? ' (Auto)' : ''}</span>
      </div>
      <div class="line">
        <span>Forge VRAM (est.)</span>
        <span>{profile.telemetry.memory_mb.toFixed(0)} MiB</span>
      </div>
    {/if}
    {#if costs.length}
      <div class="line"><span>GPU passes per sampled frame</span></div>
      {#each costs as cost}
        <div class="pass" style:--width={100 * cost.ms / costs[0].ms + '%'}>
          <span>{cost.name}</span><span>{cost.ms.toFixed(2)} ms</span>
        </div>
      {/each}
    {:else if !$nativeRendererRuntime.passTiming}
      <code>GA_CORE_PASS_TIMING=1</code>
    {/if}
  </details>
{/if}

<style>
  /* A flat inspector row, not a box: the summary reads like a section
     header with its live FPS in the value column. */
  details { margin: 8px 0 0; padding: 6px 0; border-top: 1px solid var(--ga-line-1, #ffffff12); border-bottom: 1px solid var(--ga-line-1, #ffffff12); font-size: var(--ga-text-meta, 11px); line-height: 1.6; font-variant-numeric: tabular-nums; color: var(--ga-ink-1, #c3ccd6); }
  summary { cursor: pointer; display: flex; align-items: center; gap: 6px; text-transform: uppercase; font-size: var(--ga-text-eyebrow); font-weight: 700; letter-spacing: var(--ga-eyebrow-tracking); color: var(--ga-ink-2); }
  b { margin-left: auto; color: #86e1d4; }
  .line, .pass { display: flex; justify-content: space-between; gap: 4px; margin-top: 5px; }
  .grid { display: grid; grid-template-columns: 1fr repeat(3, auto); gap: 3px 7px; margin: 6px 0; text-align: right; }
  .grid > :nth-child(4n+1) { text-align: left; }
  .slow { color: #ffb777; }
  .pass { padding: 2px 4px; background: linear-gradient(to right, #52ccba26 var(--width), transparent var(--width)); }
  .pass span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pass span:last-child { flex: none; }
  code { display: block; margin-top: 6px; font-size: 10px; color: #a1acba; }
</style>
