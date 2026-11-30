<script lang="ts">
  /**
   * "Which screens?" -- a project opened on a machine whose venue rig differs
   * from the screens saved in the file. Keep venue rig is the default (and
   * already on while this is open); Load project screens applies the file's.
   */
  import { settings } from '../stores/settings';
  import { screenSetups } from '../stores/screenSetups';
  import { venuePrompt, keepVenueRig, loadProjectScreens } from '../outputs/venuePrompt';
  import { rigSummary } from '../outputs/venueRig';
  import { connectedDisplays } from '../outputs/outputsActions';
  import { outputDisplays } from '../outputs/displayMap';
  import { detectSeams } from '../outputs/rigLayouts';
  import type { OutputSlice } from '../stores/settings';

  let always = $state(false);

  const prompt = $derived($venuePrompt);
  const venue = $derived(rigSummary($settings.output));
  const fromFile = $derived(rigSummary(prompt?.projectStage));
  const connected = $derived(outputDisplays($connectedDisplays).length);
  const venueName = $derived($screenSetups.defaultSetup?.name ?? 'Venue rig');

  function keep() {
    if (always) screenSetups.setAlwaysKeepVenueRig(true);
    keepVenueRig();
  }
  function load() {
    loadProjectScreens();
  }

  /** Small picture of a rig: its Screens' crops, overlaps hatched, unmatched outputs dashed. */
  function shapes(slices: unknown, extra: number) {
    const list = (Array.isArray(slices) ? slices : []) as OutputSlice[];
    const active = list.filter((s) => s.enabled !== false);
    const seams = detectSeams(active.map((s, i) => ({ ...s, id: s.id ?? String(i) })));
    const W = 160, H = 44, ox = 0, oy = 0;
    const rects = active.map((s, i) => ({
      x: ox + s.cropX * W, y: oy + s.cropY * H, w: s.cropW * W, h: s.cropH * H,
      missing: i >= active.length - extra,
    }));
    const hatches = active.flatMap((s, i) => {
      const seam = seams[s.id ?? String(i)];
      return seam && seam.right > 0 ? [{ x: (s.cropX + s.cropW * (1 - seam.right)) * W, y: s.cropY * H, w: s.cropW * seam.right * W, h: s.cropH * H }] : [];
    });
    return { rects, hatches };
  }

  function onKey(e: KeyboardEvent) {
    if (!prompt) return;
    if (e.key === 'Escape') { e.stopPropagation(); keep(); }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if prompt}
  {@const missingOutputs = Math.max(0, fromFile.displays - connected)}
  {@const venuePic = shapes($settings.output.slices, 0)}
  {@const filePic = shapes(prompt.projectStage.slices, missingOutputs)}
  <div data-help-page="masks-slices" class="backdrop modal-backdrop" role="presentation">
    <section class="dlg modal-panel" role="dialog" aria-modal="true" aria-labelledby="venue-title">
      <header class="head">
        <h2 id="venue-title">Which screens?</h2>
        <button class="x" onclick={keep} aria-label="Keep venue rig">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>
      <div class="body">
        <p class="lead"><strong>{prompt.projectName}</strong> was made for different screens than the rig set up here.</p>
        <div class="cards">
          <button class="card selected" onclick={keep}>
            <span class="card-head"><span class="card-title">Keep venue rig</span><span class="pill">on now</span></span>
            <svg class="pic" viewBox="-4 -4 168 52" aria-hidden="true">
              {#each venuePic.rects as r}<rect x={r.x} y={r.y} width={r.w} height={r.h} />{/each}
            </svg>
            <span class="kv"><span>{venueName}</span><span class="mono">{venue.displays} displays</span></span>
            <span class="kv"><span>Canvas</span><span class="mono">{venue.width} × {venue.height}</span></span>
            <span class="status good">✓ {venue.displays <= connected ? 'All connected' : `Only ${connected} displays connected`}</span>
          </button>
          <button class="card" onclick={load}>
            <span class="card-head"><span class="card-title">Load project screens</span><span class="pill">in file</span></span>
            <svg class="pic" viewBox="-4 -4 168 52" aria-hidden="true">
              <defs><pattern id="venue-hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#2a1f1c" /><line x1="0" y1="0" x2="0" y2="4" stroke="#d58a5a" stroke-width="1.6" /></pattern></defs>
              {#each filePic.rects as r}<rect x={r.x} y={r.y} width={r.w} height={r.h} class:missing={r.missing} />{/each}
              {#each filePic.hatches as h}<rect x={h.x} y={h.y} width={h.w} height={h.h} class="hatch" style:fill="url(#venue-hatch)" />{/each}
            </svg>
            <span class="kv"><span>{fromFile.screens} screens</span><span class="mono">{fromFile.displays} displays</span></span>
            <span class="kv"><span>Canvas</span><span class="mono">{fromFile.width} × {fromFile.height}</span></span>
            {#if missingOutputs > 0}
              <span class="status warn">● Only {connected} displays connected</span>
            {:else}
              <span class="status good">✓ All connected</span>
            {/if}
          </button>
        </div>
        <p class="note">Your layers and cues load either way. Only the screen setup changes.</p>
        <label class="always"><input type="checkbox" bind:checked={always} /> Always keep the venue rig on this machine</label>
      </div>
      <footer class="foot">
        <button class="btn" onclick={load}>Load project screens</button>
        <button class="btn primary" onclick={keep}>Keep venue rig</button>
      </footer>
    </section>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 1250; display: flex; align-items: center; justify-content: center; padding: 24px; background: color-mix(in srgb, var(--ga-void, #0a0908) 70%, transparent); backdrop-filter: blur(6px); }
  .dlg { width: min(640px, 94vw); background: var(--ga-faceplate-bg, var(--ga-panel, #100f0d)); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.13)); border-radius: var(--ga-r-soft, 6px); box-shadow: 0 24px 80px rgba(0, 0, 0, 0.58); color: var(--ga-ink-1, #ada9a2); }
  .head { display: flex; align-items: center; padding: 14px 18px; border-bottom: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); }
  .head h2 { margin: 0; font-size: var(--ga-text-title, 16px); font-weight: 600; color: var(--ga-ink-0, #eef0f4); }
  .x { margin-left: auto; display: grid; place-items: center; width: 24px; height: 24px; background: none; border: 0; color: var(--ga-ink-2, #888); cursor: pointer; }
  .body { padding: 16px 18px; }
  .lead { margin: 0 0 12px; color: var(--ga-ink-1, #ccc); font-size: 13px; }
  .lead strong { color: var(--ga-ink-0, #fff); font-weight: 600; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; background: rgba(255, 255, 255, 0.02); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .card:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.24)); }
  .card-head { display: flex; align-items: center; justify-content: space-between; }
  .card-title { color: var(--ga-ink-0, #eef0f4); font-size: 14px; font-weight: 600; }
  .pill { padding: 1px 6px; border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.15)); border-radius: 3px; font-family: var(--ga-font-mono, ui-monospace, monospace); font-size: 10px; color: var(--ga-ink-2, #999); }
  .pic { width: 100%; height: 70px; padding: 12px 20%; box-sizing: border-box; background: #08090b; border-radius: 3px; }
  .pic rect { fill: #121a33; stroke: #5d7bff; stroke-width: 1.2; }
  .pic rect.hatch { stroke: #d58a5a; stroke-width: 0.8; }
  .pic pattern rect { fill: #2a1f1c; stroke: none; }
  .pic rect.missing { fill: none; stroke: #e39a5c; stroke-dasharray: 3 2; }
  .kv { display: flex; justify-content: space-between; font-size: 12px; color: var(--ga-ink-1, #bbb); }
  .mono { font-family: var(--ga-font-mono, ui-monospace, monospace); color: var(--ga-ink-0, #eee); }
  .status { font-size: 11px; }
  .status.good { color: var(--ga-green, #46d18a); }
  .status.warn { color: #f0a35e; }
  .note { margin: 14px 0 10px; font-size: 11px; color: var(--ga-ink-2, #888); }
  .always { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--ga-ink-1, #bbb); cursor: pointer; }
  .foot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.1)); }
  .btn { height: var(--ga-control-h, 26px); padding: 0 11px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: var(--ga-r-hard, 4px); color: var(--ga-ink-0, #eef0f4); font-size: 12px; font-weight: var(--ga-weight-control, 600); font-family: inherit; cursor: pointer; }
  .btn.primary { background: var(--ga-ink-0, #eef0f4); color: #111; border-color: transparent; }
</style>
