<script lang="ts">
  /**
   * Draw live on the program: the painting playing on the selected deck row takes the strokes drawn
   * over the program picture. Each stroke shows in the mix while it is drawn and is kept in the
   * painting (saved on this iPad), so it plays with the painting's own animation from then on.
   *
   * The Pencil always draws; a finger draws only with "Finger draws" on (so a finger can still
   * reach the rest of the app). Where the Pencil is: a crosshair while it hovers (iPads that report
   * hover), otherwise a marker where it last touched that fades out.
   */
  import { onDestroy } from 'svelte';
  import { brushById } from '../../../mobile/studio/pro/paint/brushes';
  import { savedBrushTune, type LiveTools } from './liveTools';
  import { DEFAULT_PLAYBACK, type PaintPlayback } from '../../../mobile/studio/pro/paint/sequence';
  import { newLayer, paintId, PAINT_CAPS, type PaintDoc, type PaintSample, type Stroke } from '../../../mobile/studio/pro/paint/paintDoc';
  import { loadPainting, savePainting } from '../../../mobile/studio/pro/paint/paintStore';
  import type { LiveStroke } from '../../../mobile/studio/pro/paint/brushRenderer';

  let {
    paintingId,
    tools,
    onlive,
    ondoc,
    onhover = () => {},
  }: {
    paintingId: string;
    /** Brush, colour, size and "Finger draws", set from the Live Draw bar (LiveDrawBar.svelte). */
    tools: LiveTools;
    /** The stroke being drawn (null when it ends), for the engine to draw into the mix. */
    onlive: (paintingId: string, live: LiveStroke | null) => void;
    /** The painting with a stroke added or taken away. */
    ondoc: (doc: PaintDoc) => void;
    /** Where the Pencil is, 0..1 over the picture (null when it leaves). */
    onhover?: (p: { x: number; y: number } | null) => void;
  } = $props();

  let doc = $state.raw<PaintDoc | null>(null);
  let added = $state<string[]>([]);
  let box: HTMLDivElement | undefined = $state();
  let live: LiveStroke | null = null;
  let t0 = 0;
  let marker = $state<{ x: number; y: number; hover: boolean } | null>(null);
  let markerTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    const id = paintingId;
    doc = null; added = [];
    void loadPainting(id).then((d) => { if (paintingId === id) doc = d; });
  });

  const brush = $derived(brushById(tools.brushId));
  /** The painting's draw mode follows the bar's mode (Stays drawn leaves it as it was). */
  function withMode(d: PaintDoc): PaintDoc {
    if (tools.mode === 'stay') return d;
    const base = d.playback ?? DEFAULT_PLAYBACK;
    const next: PaintPlayback = tools.mode === 'together' ? { ...base, stagger: false } : { ...base, stagger: true, order: tools.mode };
    return JSON.stringify(next) === JSON.stringify(d.playback) ? d : { ...d, playback: next };
  }
  $effect(() => {
    void tools.mode;
    if (doc) { const next = withMode(doc); if (next !== doc) commit(next); }
  });

  function where(e: PointerEvent) {
    const r = box!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }
  function sampleOf(e: PointerEvent): PaintSample {
    const p = where(e);
    const pen = e.pointerType === 'pen';
    const ev = e as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
    return { x: p.x, y: p.y, p: pen ? Math.max(0.02, e.pressure || 0.02) : 0.55, alt: pen ? (ev.altitudeAngle ?? Math.PI / 2) : Math.PI / 2, az: ev.azimuthAngle ?? 0, t: e.timeStamp - t0 };
  }
  function show(e: PointerEvent, hover: boolean) {
    const p = where(e);
    marker = { ...p, hover };
    onhover(p);
    clearTimeout(markerTimer);
    // No hover on this iPad: the last touch stays marked for a moment.
    if (!hover) markerTimer = setTimeout(() => { marker = null; onhover(null); }, 1500);
  }
  const draws = (e: PointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse' || tools.fingerDraws;

  function down(e: PointerEvent) {
    if (!doc || !draws(e) || e.button > 0) return;
    e.preventDefault();
    box!.setPointerCapture(e.pointerId);
    t0 = e.timeStamp;
    const top = doc.layers.at(-1);
    const tune = savedBrushTune(tools.brushId);
    const stroke: Stroke = { id: paintId('stroke'), brush: tools.brushId, color: [...tools.color], size: tools.size, opacity: 1, samples: [sampleOf(e)], anim: tools.mode === 'stay' ? (brush?.anim ?? 'none') : 'draw', beats: tools.mode === 'stay' ? 4 : 2, seed: Math.floor(Math.random() * 1e6), ...(tune ? { tune } : {}) };
    live = { layerId: top?.id ?? 'live', stroke };
    onlive(paintingId, live);
    show(e, false);
  }
  function move(e: PointerEvent) {
    if (!live) {
      if (e.pointerType === 'pen' && e.buttons === 0) show(e, true);
      return;
    }
    const list = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() ?? [];
    for (const c of list.length ? list : [e]) live.stroke.samples.push(sampleOf(c));
    onlive(paintingId, live);
    show(e, false);
    if (live.stroke.samples.length > PAINT_CAPS.samplesPerStroke) up();
  }
  function up() {
    if (!live || !doc) { live = null; return; }
    const stroke = live.stroke;
    live = null;
    onlive(paintingId, null);
    // A tap leaves a dot.
    if (stroke.samples.length === 1) { const s0 = stroke.samples[0]; stroke.samples.push({ ...s0, x: s0.x + 0.0005, t: s0.t + 16 }); }
    let layers = doc.layers.length ? doc.layers : [newLayer('Live')];
    const top = layers[layers.length - 1];
    if (top.strokes.length >= PAINT_CAPS.strokesPerLayer) return;
    layers = layers.map((l, i) => (i === layers.length - 1 ? { ...l, visible: true, strokes: [...l.strokes, stroke] } : l));
    commit(withMode({ ...doc, layers }));
    added = [...added, stroke.id];
  }
  function leave(e: PointerEvent) { if (e.pointerType === 'pen' && !live) { marker = null; onhover(null); } }
  /** Take back the last stroke drawn here (the bar's Undo). */
  export function undo() {
    // Strokes drawn since a Clear go first; then the Clear itself is undone.
    if (!added.length && cleared && doc) { const back = cleared; cleared = null; commit({ ...doc, layers: back }); return; }
    const id = added.at(-1);
    if (!id || !doc) return;
    added = added.slice(0, -1);
    commit({ ...doc, layers: doc.layers.map((l) => ({ ...l, strokes: l.strokes.filter((s) => s.id !== id) })) });
  }
  function commit(next: PaintDoc) {
    doc = next;
    ondoc(next);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void savePainting(next), 400);
  }
  onDestroy(() => {
    clearTimeout(markerTimer);
    if (saveTimer) { clearTimeout(saveTimer); if (doc) void savePainting(doc); }
    if (live) onlive(paintingId, null);
    onhover(null);
  });
  export const canUndo = () => added.length > 0 || !!cleared;
  /** What Clear took away: Undo puts it back. */
  let cleared: PaintDoc['layers'] | null = null;
  /** The bar's Clear: every stroke of the painting off the program (Undo brings them back). */
  export function clear() {
    if (!doc || !doc.layers.some((l) => l.strokes.length)) return;
    cleared = doc.layers;
    added = [];
    commit({ ...doc, layers: doc.layers.map((l) => ({ ...l, strokes: [] })) });
  }
</script>

<div class="live-draw" bind:this={box} role="application" aria-label="Draw on the program" class:finger={tools.fingerDraws}
  onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave}>
  {#if marker}<i class="mark" class:hover={marker.hover} style:left={`${marker.x * 100}%`} style:top={`${marker.y * 100}%`} aria-hidden="true"></i>{/if}
</div>

<style>
  .live-draw { position: absolute; inset: 0; z-index: 6; touch-action: none; cursor: crosshair; }
  .live-draw:not(.finger) { touch-action: pan-x pan-y; }
  .mark { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; pointer-events: none; opacity: 0.7; }
  .mark::before, .mark::after { content: ''; position: absolute; background: #fff; box-shadow: 0 0 0 1px #000a; }
  .mark::before { left: 10px; top: 0; width: 2px; height: 22px; }
  .mark::after { top: 10px; left: 0; width: 22px; height: 2px; }
  .mark.hover { opacity: 1; }
</style>
