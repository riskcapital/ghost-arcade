<script lang="ts">
  /**
   * Patched sliders show it: a small blue marker on the slider, and a band
   * from where the parameter rests to where the bus has it this frame (the
   * way Auto draws its sweep on a slider, in the bus's blue).
   *
   * Drawn over the sliders rather than inside each panel, so it reaches
   * every slider the right-click menu reaches. It costs nothing with no
   * patch: the scan and the redraw run only while routes exist.
   */
  import { onDestroy } from 'svelte';
  import { project } from '../../stores/layers';
  import { currentSignalBus } from '../../control/signalBusRuntime';
  import { get } from 'svelte/store';
  import { CONTROL_SELECTOR, controlElementOf, sliderBusTarget } from '../../control/signalBusUi';
  import { activeBlock } from '../../show/tracks/showBlockEdit';
  import { busTargetId, routeTargetId } from '../../control/signalBusTargets';

  interface Mark {
    el: HTMLInputElement;
    id: string;
    /** Clip box: the slider's visible part, from the last scan. */
    clip: { left: number; top: number; right: number; bottom: number };
  }

  interface Drawn {
    key: string;
    left: number;
    top: number;
    width: number;
    height: number;
    rest: number;
    live: number | null;
  }

  const SCAN_MS = 250;
  const DRAW_MS = 1000 / 30;

  let marks: Mark[] = [];
  let drawn: Drawn[] = [];
  let scanTimer: ReturnType<typeof setInterval> | null = null;
  let drawTimer: ReturnType<typeof setInterval> | null = null;

  $: patched = new Set(($project.signalRoutes ?? []).filter((r) => r.enabled !== false).map(routeTargetId));
  $: if (patched.size) start(); else stop();

  function start() {
    if (scanTimer) return;
    scan();
    scanTimer = setInterval(scan, SCAN_MS);
    drawTimer = setInterval(draw, DRAW_MS);
  }

  function stop() {
    if (scanTimer) clearInterval(scanTimer);
    if (drawTimer) clearInterval(drawTimer);
    scanTimer = drawTimer = null;
    marks = [];
    drawn = [];
  }

  /** The part of an element its scrolling ancestors leave visible. */
  function clipOf(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const a = node.getBoundingClientRect();
        left = Math.max(left, a.left); right = Math.min(right, a.right);
        top = Math.max(top, a.top); bottom = Math.min(bottom, a.bottom);
      }
    }
    return { left, top, right, bottom };
  }

  /** Find the patched sliders on screen (four times a second, not every frame). */
  function scan() {
    const p = $project;
    const next: Mark[] = [];
    const found = new Set<HTMLInputElement>();
    for (const holder of document.querySelectorAll(CONTROL_SELECTOR)) {
      if (holder instanceof HTMLInputElement && holder.type === 'range') found.add(holder);
      else holder.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((el) => { if (controlElementOf(el) === holder) found.add(el); });
    }
    const blockId = get(activeBlock)?.clipId ?? null;
    for (const el of found) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height <= 0) continue;
      const target = sliderBusTarget(el, p, blockId);
      if (!target) continue;
      const id = busTargetId(target);
      if (!patched.has(id)) continue;
      const clip = clipOf(el);
      if (clip.right - clip.left < 8 || clip.bottom - clip.top <= 0) continue;
      // Something drawn over it (a dialog, the drawer): leave it unmarked.
      const hit = document.elementFromPoint((clip.left + clip.right) / 2, (clip.top + clip.bottom) / 2);
      if (hit && hit !== el && !el.parentElement?.contains(hit)) continue;
      next.push({ el, id, clip });
    }
    marks = next;
    draw();
  }

  function draw() {
    const bus = currentSignalBus();
    const index = new Map<string, number>();
    if (bus) for (let t = 0; t < bus.targetCount; t++) if (bus.targetLive[t]) index.set(busTargetId(bus.targets[t]!), t);
    const out: Drawn[] = [];
    for (const m of marks) {
      if (!m.el.isConnected) continue;
      const r = m.el.getBoundingClientRect();
      if (r.width < 8) continue;
      const min = parseFloat(m.el.min), max = parseFloat(m.el.max);
      const lo = Number.isFinite(min) ? min : 0;
      const span = (Number.isFinite(max) ? max : 1) - lo || 1;
      const frac = (v: number) => Math.max(0, Math.min(1, (v - lo) / span));
      const t = index.get(m.id);
      const rest = t !== undefined ? frac(bus!.targetBase[t]!) : frac(parseFloat(m.el.value));
      const live = t !== undefined ? frac(bus!.out[t]!) : null;
      // Keep inside the visible part of the slider.
      if (r.top < m.clip.top - 1 || r.bottom > m.clip.bottom + 1) continue;
      out.push({ key: `${m.id}#${out.length}`, left: r.left, top: r.top, width: r.width, height: r.height, rest, live });
    }
    drawn = out;
  }

  onDestroy(stop);

  // The thumb's centre runs from half a thumb in from each end.
  const INSET = 7;
  const x = (d: Drawn, f: number) => INSET + (d.width - INSET * 2) * f;
</script>

{#if drawn.length}
  <div class="bus-marks" aria-hidden="true">
    {#each drawn as d (d.key)}
      <div class="bus-mark" style="left:{d.left}px; top:{d.top}px; width:{d.width}px; height:{d.height}px">
        <span class="bus-dot"></span>
        {#if d.live !== null}
          {@const a = x(d, Math.min(d.rest, d.live))}
          {@const b = x(d, Math.max(d.rest, d.live))}
          <span class="bus-band" style="left:{a}px; width:{Math.max(0, b - a)}px"></span>
          <span class="bus-live" style="left:{x(d, d.live) - 1}px"></span>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .bus-marks { position: fixed; inset: 0; pointer-events: none; z-index: 60; }
  .bus-mark { position: fixed; }
  .bus-dot {
    position: absolute;
    left: -9px;
    top: 50%;
    width: 6px;
    height: 6px;
    margin-top: -3px;
    border-radius: 50%;
    background: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--ga-selection-line, #5278ff) 25%, transparent);
  }
  .bus-band {
    position: absolute;
    top: 50%;
    height: 6px;
    margin-top: -3px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--ga-selection-line, #5278ff) 45%, transparent);
  }
  .bus-live {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    border-radius: 1px;
    background: var(--ga-selection-line, #5278ff);
    box-shadow: 0 0 6px color-mix(in srgb, var(--ga-selection-line, #5278ff) 70%, transparent);
  }
</style>
