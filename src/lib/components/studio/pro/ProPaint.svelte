<script lang="ts">
  /**
   * Paint: Ghost Arcade Pro's painting studio. The Pencil paints (pressure, tilt, every sample it
   * gives); fingers move, zoom and turn the canvas, two fingers tapped undo, three redo, a finger held
   * still picks a colour. Strokes can move on the beat (draw on, pulse, flow, shimmer, wiggle), and a
   * painting goes onto a surface like any picture.
   */
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { DEFAULT_PLAYBACK, LOOP_MODES, SEQUENCE_ORDERS, type PaintPlayback } from '../../../mobile/studio/pro/paint/sequence';
  import Icon from '../StudioIcon.svelte';
  import { BRUSHES, BRUSH_GROUPS, brushById, normalizeTune, TUNE_RANGES, tunedBrush, tuneOf, type BrushDef, type BrushGroup, type BrushTune } from '../../../mobile/studio/pro/paint/brushes';
  import { BrushRenderer, type PaintView } from '../../../mobile/studio/pro/paint/brushRenderer';
  import { samplePainting } from '../../../mobile/studio/pro/paint/samplePainting';
  import { exportFilename, exportLoop, exportStill, seamlessBars } from '../../../mobile/studio/pro/paint/paintExport';
  import { shareFile } from '../../../mobile/studio/nativeShare';
  import type { RecordingResult } from '../../../mobile/studio/programRecorder';
  import { boxPoints, duplicateIn, inBox, lassoSelect, selectionBox, transformBox, transformLayer, type Pt, type SelBox, type Xform } from '../../../mobile/studio/pro/paint/selection';
  import { moveLineEnd, quickShape } from '../../../mobile/studio/pro/paint/quickShape';
  import { newLayer, newPaintDoc, paintId, PAINT_CAPS, STROKE_ANIMS, SYMMETRIES, symmetryMatrices, type Symmetry, type LayerBlend, type PaintDoc, type PaintSample, type Stroke, type StrokeAnim } from '../../../mobile/studio/pro/paint/paintDoc';
  import { deletePainting, deleteReference, listPaintings, loadPainting, loadReference, saveReference, savePainting, type PaintingInfo } from '../../../mobile/studio/pro/paint/paintStore';
  import './proPaint.css';

  /** `lines`: the show's stage lines (one painting over the whole output), opened straight from Map; `onsaved` after every save, so the projector follows. */
  /** `onlive`: every stroke as it is drawn (start, each sample, end) and the hovering Pencil, painting coordinates 0..1 (the Desktop Link streams them). */
  type PaintLive = { kind: 'start'; stroke: Stroke; layerId: string; width: number } | { kind: 'point'; x: number; y: number; p: number; t: number } | { kind: 'end' } | { kind: 'hover'; x: number; y: number };
  let { bpm = 120, onclose, onuse, onsaved, onlive, ondoc, initial = null, lines = false }: { bpm?: number; onclose: () => void; onuse?: (doc: PaintDoc) => void; onsaved?: (doc: PaintDoc) => void; onlive?: (e: PaintLive) => void; ondoc?: (prev: PaintDoc, next: PaintDoc) => void; initial?: PaintDoc | null; lines?: boolean } = $props();

  // ── Paintings on this iPad ─────────────────────────────────────────────────────────────────
  let paintings = $state<PaintingInfo[]>(listPaintings());
  let doc = $state.raw<PaintDoc | null>(null);
  const undoStack: PaintDoc[] = [];
  const redoStack: PaintDoc[] = [];
  let history = $state(0);
  /** `ondoc`: every change to the open painting (an edit, Undo, Redo), as before and after. */
  let lastDoc: PaintDoc | null = null;
  $effect(() => {
    const d = doc;
    untrack(() => {
      if (ondoc && d && lastDoc && d !== lastDoc && d.id === lastDoc.id) ondoc(lastDoc, d);
      lastDoc = d;
    });
  });
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  async function openSample() {
    const d = samplePainting();
    await savePainting(d);
    paintings = listPaintings();
    await open(d.id);
  }
  async function open(id: string | null) {
    const d = id ? await loadPainting(id) : newPaintDoc(`Painting ${paintings.length + 1}`);
    if (!d) return;
    doc = d;
    activeLayer = d.layers[d.layers.length - 1].id;
    void showReference(d);
    undoStack.length = 0; redoStack.length = 0; history++;
    await tick();
    fit();
  }
  async function close() {
    if (doc) await saveNow(true);
    doc = null;
    setRefUrl('');
    paintings = listPaintings();
  }
  async function remove(id: string) {
    await deletePainting(id);
    paintings = listPaintings();
  }

  function change(next: PaintDoc, record = true) {
    if (record && doc) { undoStack.push(doc); if (undoStack.length > 80) undoStack.shift(); redoStack.length = 0; }
    doc = next;
    history++;
    dirty = true;
    queueSave();
  }
  function undo() { clearSel(); if (!doc || !undoStack.length) return; redoStack.push(doc); doc = undoStack.pop()!; history++; dirty = true; queueSave(); }
  function redo() { clearSel(); if (!doc || !redoStack.length) return; undoStack.push(doc); doc = redoStack.pop()!; history++; dirty = true; queueSave(); }
  /**
   * The document is saved soon after each edit; its thumbnail (a GPU read-back that stalls the
   * next Pencil frames) only after a quiet spell, on leaving the painting, or on Put on surface.
   */
  let thumbTimer: ReturnType<typeof setTimeout> | undefined;
  function queueSave() {
    clearTimeout(saveTimer); saveTimer = setTimeout(() => void saveNow(), 1200);
    clearTimeout(thumbTimer); thumbTimer = setTimeout(() => void saveNow(true), 8000);
  }
  async function saveNow(withThumb = false) {
    clearTimeout(saveTimer);
    if (withThumb) clearTimeout(thumbTimer);
    if (!doc) return;
    const saved = doc;
    await savePainting(saved, withThumb ? thumbnail() : '').then(() => onsaved?.(saved)).catch(() => undefined);
  }

  // ── Brush, colour, animation ───────────────────────────────────────────────────────────────
  let brushId = $state('ink');
  const brush = $derived(brushById(brushId));

  // Brush settings: the painter's own, per brush, kept on this iPad and on every stroke painted with them.
  const TUNES = 'ga-pro-brush-tunes-v1';
  function loadTunes(): Record<string, BrushTune> {
    try {
      const raw = JSON.parse(localStorage.getItem(TUNES) ?? '{}');
      const out: Record<string, BrushTune> = {};
      for (const b of BRUSHES) { const t = normalizeTune(raw?.[b.id], b); if (t) out[b.id] = t; }
      return out;
    } catch { return {}; }
  }
  let tunes = $state<Record<string, BrushTune>>(loadTunes());
  const tuned = $derived(tunedBrush(brush, tunes[brushId]));
  function setTune(k: keyof BrushTune, v: number) {
    const t = normalizeTune({ ...tunes[brushId], [k]: v }, brush);
    const next = { ...tunes };
    if (t) next[brushId] = t; else delete next[brushId];
    tunes = next;
    try { localStorage.setItem(TUNES, JSON.stringify(next)); } catch { /* settings stay for this session */ }
    queuePreview();
  }
  function resetTune() {
    const next = { ...tunes }; delete next[brushId]; tunes = next;
    try { localStorage.setItem(TUNES, JSON.stringify(next)); } catch { /* */ }
    queuePreview();
  }
  // The pressure curve slider: 0..1 ↔ curve 0.3..3 (log), left soft, right firm.
  const CURVE = TUNE_RANGES.curve;
  const curveToSlider = (c: number) => Math.log(c / CURVE[0]) / Math.log(CURVE[1] / CURVE[0]);
  const sliderToCurve = (v: number) => CURVE[0] * Math.pow(CURVE[1] / CURVE[0], v);
  const curvePath = (c: number) => Array.from({ length: 21 }, (_, i) => { const x = i / 20; return `${i ? 'L' : 'M'}${(x * 100).toFixed(1)},${(100 - Math.pow(x, c) * 100).toFixed(1)}`; }).join('');
  type TuneRow = { k: keyof BrushTune; name: string; hint: string; show: (v: number) => string };
  const TUNE_ROWS: TuneRow[] = [
    { k: 'smoothing', name: 'Streamline', hint: 'Steadies the line behind the Pencil', show: (v) => `${Math.round(v * 100)}%` },
    { k: 'spacing', name: 'Spacing', hint: 'Gap between dabs; wide spacing makes dotted lines', show: (v) => `${Math.round(v * 100)}%` },
    { k: 'taper', name: 'Taper', hint: 'Thin ends at the start and finish', show: (v) => `${Math.round(v * 200)}%` },
    { k: 'lightSize', name: 'Light touch: size', hint: 'How big a stroke is at the lightest pressure', show: (v) => `${Math.round(v * 100)}%` },
    { k: 'lightOpacity', name: 'Light touch: opacity', hint: 'How strong a stroke is at the lightest pressure', show: (v) => `${Math.round(v * 100)}%` },
    { k: 'tiltSize', name: 'Tilt shading', hint: 'Lay the Pencil flat for a broader mark', show: (v) => `×${(1 + v).toFixed(1)}` },
    { k: 'jitterSize', name: 'Size jitter', hint: 'Each dab a different size', show: (v) => `${Math.round(v * 100)}%` },
    { k: 'scatter', name: 'Scatter', hint: 'Dabs thrown off the line', show: (v) => `${Math.round(v * 100)}%` },
  ];
  let sizes = $state<Record<string, number>>({});
  let opacities = $state<Record<string, number>>({});
  const size = $derived(sizes[brushId] ?? brush.size);
  const opacity = $derived(opacities[brushId] ?? 1);
  let color = $state<[number, number, number]>([1, 0.47, 0.35]);
  let hsv = $state<[number, number, number]>([0.03, 0.65, 1]);
  let recent = $state<string[]>([]);
  let anim = $state<StrokeAnim>('none');
  let beats = $state(4);
  let group = $state<BrushGroup>('Ink');
  let tray = $state<'brushes' | 'brush-settings' | 'color' | 'layers' | 'animate' | 'export' | null>(null);
  // ── Export ─────────────────────────────────────────────────────────────────────────────────
  let stillWidth = $state(1920);
  let transparent = $state(false);
  let loopBars = $state<number | null>(null);
  let exporting = $state<{ kind: 'still' | 'loop'; progress: number } | null>(null);
  let loopResult = $state<RecordingResult | null>(null);
  let exportError = $state('');
  let exportAbort: AbortController | null = null;
  let shareButton = $state<HTMLButtonElement>();
  const suggestedBars = $derived(doc ? seamlessBars(doc) : 4);
  async function shareStill() {
    if (!doc || exporting) return;
    exportError = ''; exporting = { kind: 'still', progress: 0 };
    try {
      const blob = await exportStill(doc, { width: stillWidth, transparent });
      await shareFile(exportFilename(doc, 'png'), blob, 'image/png', shareButton);
    } catch (e) { exportError = e instanceof Error ? e.message : 'The picture could not be made.'; }
    finally { exporting = null; }
  }
  async function recordLoop() {
    if (!doc || exporting) return;
    exportError = ''; loopResult = null; exportAbort = new AbortController();
    exporting = { kind: 'loop', progress: 0 };
    try {
      loopResult = await exportLoop(doc, { bars: loopBars ?? suggestedBars, bpm, width: 1920 }, (p) => { if (exporting) exporting = { kind: 'loop', progress: p }; }, exportAbort.signal);
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) exportError = e instanceof Error ? e.message : 'The loop could not be recorded.'; }
    finally { exporting = null; exportAbort = null; }
  }
  async function shareLoop() {
    if (!loopResult?.blob) return;
    try { await shareFile(loopResult.filename, loopResult.blob, loopResult.mimeType, shareButton); }
    catch (e) { exportError = e instanceof Error ? e.message : 'The video could not be shared.'; }
  }
  function dropLoop() { if (loopResult?.url) URL.revokeObjectURL(loopResult.url); loopResult = null; }
  let activeLayer = $state('');
  let fingerDraws = $state(true);
  /** Symmetry for new strokes (mirror, radial, kaleidoscope) about the painting's centre. */
  let symIndex = $state(0);
  const sym = $derived(SYMMETRIES[symIndex] ?? null);
  const symName = (x: Symmetry | null) => (!x ? 'Off' : x.kind === 'mirror' ? 'Mirror' : x.kind === 'radial' ? `${x.n} way` : `Kaleido ${x.n}`);
  /** The QuickShape the live stroke snapped to, shown as a badge. */
  let snapped = $state<'line' | 'ellipse' | null>(null);
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let holdAt = { x: 0, y: 0 };

  const SWATCHES = ['#ffffff', '#ff7759', '#ff3b6b', '#ff4fd8', '#b388f5', '#5278ff', '#18c9ff', '#46d18a', '#c8ff4f', '#ffe14f', '#f0a640', '#000000'];
  const hex = (c: [number, number, number]) => '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  const fromHex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  function hsvToRgb([h, s, v]: [number, number, number]): [number, number, number] {
    const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)];
  }
  function rgbToHsv([r, g, b]: [number, number, number]): [number, number, number] {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h / 6) + 1) % 1, mx ? d / mx : 0, mx];
  }
  function setColor(c: [number, number, number], keepHsv = false) {
    color = c;
    if (!keepHsv) hsv = rgbToHsv(c);
  }
  function setHsv(next: [number, number, number]) { hsv = next; color = hsvToRgb(next); }
  function remember() {
    const h = hex(color);
    recent = [h, ...recent.filter((x) => x !== h)].slice(0, 8);
  }
  function pickBrush(id: string) {
    brushId = id;
    const b = brushById(id);
    if (b.anim) anim = b.anim;
  }

  // ── Layers ─────────────────────────────────────────────────────────────────────────────────
  const layerIndex = $derived(doc ? doc.layers.findIndex((l) => l.id === activeLayer) : -1);
  function editLayer(id: string, patch: Partial<PaintDoc['layers'][number]>, record = true) {
    if (!doc) return;
    change({ ...doc, layers: doc.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }, record);
  }
  function addLayer() {
    if (!doc || doc.layers.length >= PAINT_CAPS.layers) return;
    const l = newLayer(`Layer ${doc.layers.length + 1}`);
    const at = Math.max(0, layerIndex) + 1;
    change({ ...doc, layers: [...doc.layers.slice(0, at), l, ...doc.layers.slice(at)] });
    activeLayer = l.id;
  }
  function deleteLayer(id: string) {
    if (!doc || doc.layers.length < 2) return;
    const i = doc.layers.findIndex((l) => l.id === id);
    const layers = doc.layers.filter((l) => l.id !== id);
    change({ ...doc, layers });
    activeLayer = layers[Math.min(i, layers.length - 1)].id;
  }
  function moveLayer(id: string, by: number) {
    if (!doc) return;
    const i = doc.layers.findIndex((l) => l.id === id), j = i + by;
    if (j < 0 || j >= doc.layers.length) return;
    const layers = [...doc.layers];
    [layers[i], layers[j]] = [layers[j], layers[i]];
    change({ ...doc, layers });
  }
  function setPlayback(p: PaintPlayback | null) {
    if (!doc) return;
    if (p) change({ ...doc, playback: p });
    else { const { playback: _gone, ...rest } = doc; change(rest); }
  }
  function animateLayer() {
    if (!doc || layerIndex < 0) return;
    const l = doc.layers[layerIndex];
    editLayer(l.id, { strokes: l.strokes.map((s) => ({ ...s, anim, beats })) });
  }

  // ── Canvas, view, render loop ──────────────────────────────────────────────────────────────
  let canvas = $state<HTMLCanvasElement>();
  let wrap = $state<HTMLDivElement>();
  let gl: WebGLRenderingContext | null = null;
  let renderer: BrushRenderer | null = null;
  let view = $state<PaintView>({ scale: 1, rotate: 0, tx: 0, ty: 0 });
  let dpr = $state(1);
  let dirty = true;
  let raf = 0;
  let failed = $state('');
  let live: { layerId: string; stroke: Stroke } | null = null;
  const start = performance.now();

  let glCanvas: HTMLCanvasElement | null = null;
  function setupGl() {
    if (!canvas || (gl && glCanvas === canvas)) return;
    // A painting reopened gets a new canvas: the old context and its renderer go with the old one.
    if (gl) { renderer?.dispose(); renderer = null; gl.getExtension('WEBGL_lose_context')?.loseContext(); gl = null; previews = {}; }
    glCanvas = canvas;
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) { failed = 'This iPad could not start the painting canvas.'; return; }
    try { renderer = new BrushRenderer(gl); } catch (e) { failed = e instanceof Error ? e.message : 'The brushes could not start.'; }
  }
  function resize() {
    if (!canvas || !wrap) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(wrap.clientWidth * dpr)), h = Math.max(1, Math.round(wrap.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
  }
  /** The whole painting in view, centred, upright. */
  function fit() {
    resize();
    if (!doc || !canvas) return;
    const m = 24 * dpr;
    const scale = Math.min((canvas.width - m * 2) / doc.width, (canvas.height - m * 2) / doc.height);
    view = { scale, rotate: 0, tx: (canvas.width - doc.width * scale) / 2, ty: (canvas.height - doc.height * scale) / 2 };
    dirty = true;
  }
  const beatNow = () => ((performance.now() - start) / 1000) * (bpm / 60);
  /** The painting animates (the last frame said so): keep drawing every frame. */
  let moving = true;
  function frame() {
    // On the paintings grid nothing draws: the loop stops until a painting opens.
    if (!doc) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    if (!renderer || !gl || !canvas) return;
    resize();
    // A still painting is drawn once per change, not 120 times a second.
    if (!dirty && !live && !moving) return;
    moving = renderer.render({ doc, view, target: null, width: canvas.width, height: canvas.height, time: (performance.now() - start) / 1000, beat: beatNow(), live, surround: [0.098, 0.094, 0.086] });
    dirty = false;
  }
  $effect(() => { if (doc && !raf) { moving = true; dirty = true; raf = requestAnimationFrame(frame); } });
  /** Each brush's own stroke, drawn once by the brush engine for the brushes tray. */
  let previews = $state<Record<string, string>>({});
  let tunedPreview = $state('');
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  function queuePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(() => { tunedPreview = previewImages([brush], tunes[brushId])[brushId] ?? ''; }, 60); }
  /** Each brush's own stroke (an S, light to heavy pressure), drawn by the brush engine. */
  function previewImages(list: readonly BrushDef[], tune?: BrushTune): Record<string, string> {
    const out: Record<string, string> = {};
    if (!gl || !renderer) return out;
    const w = 240, h = 80;
    const fb = gl.createFramebuffer()!, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    const px = new Uint8Array(w * h * 4);
    const tint: Record<string, [number, number, number]> = { Light: [1, 0.31, 0.85], Shader: [1, 0.47, 0.35], Paint: [0.32, 0.47, 1] };
    let n = 0;
    for (const b of list) {
      const samples: PaintSample[] = Array.from({ length: 48 }, (_, i) => { const t = i / 47; return { x: 0.08 + 0.84 * t, y: 0.5 + 0.22 * Math.sin(t * Math.PI * 2), p: 0.15 + 0.85 * Math.sin(t * Math.PI), alt: 0.9, az: 0.6, t: i * 8 }; });
      const erase = b.blend === 'erase' || b.blend === 'smudge' || b.blend === 'blur';
      const strokes: Stroke[] = [
        ...(erase ? [{ id: 'bg', brush: 'marker', color: [0.32, 0.47, 1] as [number, number, number], size: 60, opacity: 1, samples: samples.map((s) => ({ ...s, y: 0.5, p: 1 })), anim: 'none' as const, beats: 4, seed: 1 }] : []),
        { id: `pv-${b.id}-${tune ? `t${n++}${Date.now()}` : ''}`, brush: b.id, color: tint[b.group] ?? [1, 1, 1], size: Math.min(b.size, 26), opacity: 1, samples, anim: 'none', beats: 4, seed: 7, ...(tune ? { tune } : {}) },
      ];
      const pdoc: PaintDoc = { ...newPaintDoc('preview', w, h), layers: [{ ...newLayer(), strokes }] };
      renderer.render({ doc: pdoc, view: { scale: 1, rotate: 0, tx: 0, ty: 0 }, target: fb, width: w, height: h, time: 1.3, beat: 2, paper: true });
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      ctx.putImageData(img, 0, 0);
      out[b.id] = c.toDataURL('image/png');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
    renderer.forgetMissing(doc ?? newPaintDoc());
    dirty = true;
    return out;
  }
  function makePreviews() {
    if (!gl || !renderer || Object.keys(previews).length) return;
    previews = previewImages(BRUSHES);
  }

  // ── Reference photo (only in the studio: never on the output or in an export) ─────────────
  let refUrl = $state('');
  let refInput = $state<HTMLInputElement>();
  /** The rear camera straight away: a photo of the venue wall to trace. */
  let stageInput = $state<HTMLInputElement>();
  let refError = $state('');
  function setRefUrl(u: string) { if (refUrl) URL.revokeObjectURL(refUrl); refUrl = u; }
  async function showReference(d: PaintDoc) {
    setRefUrl('');
    if (!d.reference) return;
    const blob = await loadReference(d.id).catch(() => undefined);
    if (doc?.id === d.id && blob) setRefUrl(URL.createObjectURL(blob));
  }
  async function addReference(file: File | undefined) {
    if (!file || !doc) return;
    refError = '';
    try {
      await saveReference(doc.id, file);
      change({ ...doc, reference: doc.reference ? { ...doc.reference, visible: true } : { visible: true, opacity: 0.5, mode: 'behind', fit: 'cover' } }, false);
      await showReference(doc);
    } catch { refError = 'That photo could not be opened.'; }
  }
  function editReference(patch: Partial<NonNullable<PaintDoc['reference']>>) {
    if (doc?.reference) change({ ...doc, reference: { ...doc.reference, ...patch } }, false);
  }
  async function removeReference() {
    if (!doc) return;
    const { reference: _r, ...rest } = doc;
    change(rest, false);
    setRefUrl('');
    await deleteReference(doc.id).catch(() => undefined);
  }
  /** The reference placed over the painting where the view puts it (CSS px). */
  const refTransform = $derived.by(() => {
    const k = view.scale / dpr, c = Math.cos(view.rotate) * k, s = Math.sin(view.rotate) * k;
    return `matrix(${c}, ${s}, ${-s}, ${c}, ${view.tx / dpr}, ${view.ty / dpr})`;
  });

  function thumbnail(): string {
    if (!doc || !renderer || !gl || !canvas) return '';
    try {
      const w = 320, h = Math.round((320 * doc.height) / doc.width);
      const fb = gl.createFramebuffer()!, tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      renderer.render({ doc, view: { scale: w / doc.width, rotate: 0, tx: 0, ty: 0 }, target: fb, width: w, height: h, time: 4, beat: 8, paper: true });
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
      const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h; tmp.getContext('2d')!.putImageData(img, 0, 0);
      ctx.drawImage(tmp, 0, 0);
      return c.toDataURL('image/jpeg', 0.72);
    } catch { return ''; }
  }

  // ── Input ──────────────────────────────────────────────────────────────────────────────────
  const touches = new Map<number, { x: number; y: number; x0: number; y0: number; t0: number }>();
  let gesture: { view0: PaintView; c0: { x: number; y: number }; d0: number; a0: number; doc0: { x: number; y: number }; moved: boolean; fingers: number; t0: number } | null = null;
  let penDown: number | null = null;
  let hover = $state<{ x: number; y: number; r: number } | null>(null);
  let pressTimer: ReturnType<typeof setTimeout> | undefined;

  const local = (e: PointerEvent | { clientX: number; clientY: number }) => {
    const r = canvas!.getBoundingClientRect();
    return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
  };
  const toDoc = (p: { x: number; y: number }, v = view) => {
    const x = (p.x - v.tx) / v.scale, y = (p.y - v.ty) / v.scale, c = Math.cos(-v.rotate), s = Math.sin(-v.rotate);
    return { x: x * c - y * s, y: x * s + y * c };
  };
  function sampleOf(e: PointerEvent, t0: number): PaintSample {
    const p = toDoc(local(e));
    const pen = e.pointerType === 'pen';
    const ev = e as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
    let alt = ev.altitudeAngle ?? Math.PI / 2, az = ev.azimuthAngle ?? 0;
    if (ev.altitudeAngle === undefined && (e.tiltX || e.tiltY)) {
      const tx = (e.tiltX * Math.PI) / 180, ty = (e.tiltY * Math.PI) / 180;
      alt = Math.PI / 2 - Math.atan(Math.hypot(Math.tan(tx), Math.tan(ty)));
      az = Math.atan2(Math.tan(ty), Math.tan(tx));
    }
    return { x: p.x / doc!.width, y: p.y / doc!.height, p: pen ? Math.max(0.02, e.pressure || 0.02) : 0.55, alt: pen ? alt : Math.PI / 2, az: az - view.rotate, t: e.timeStamp - t0 };
  }
  let strokeT0 = 0;
  function beginStroke(e: PointerEvent) {
    if (!doc || layerIndex < 0) return;
    const layer = doc.layers[layerIndex];
    if (!layer.visible) editLayer(layer.id, { visible: true }, false);
    strokeT0 = e.timeStamp;
    live = { layerId: layer.id, stroke: { id: paintId('stroke'), brush: brushId, color: [...color], size, opacity, samples: [sampleOf(e, strokeT0)], anim, beats, seed: Math.floor(Math.random() * 1e6), ...(sym ? { sym } : {}), ...(tunes[brushId] ? { tune: { ...tunes[brushId] } } : {}), ...(layer.alphaLock ? { atop: true } : {}) } };
    snapped = null;
    tray = null;
    if (onlive && live) { onlive({ kind: 'start', stroke: live.stroke, layerId: live.layerId, width: doc.width }); const s0 = live.stroke.samples[0]; onlive({ kind: 'point', x: s0.x, y: s0.y, p: s0.p, t: s0.t }); }
  }
  /** Held still for a moment: the stroke becomes a straight line or an ellipse, when it is near one. */
  function armHold(e: PointerEvent) {
    const p = local(e);
    if (Math.hypot(p.x - holdAt.x, p.y - holdAt.y) < 4 * dpr) return;
    holdAt = p;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      if (!live || snapped || !doc) return;
      const q = quickShape(live.stroke.samples, doc.width, doc.height);
      if (q) { live.stroke.samples = q.samples; snapped = q.kind; }
    }, 600);
  }
  function extendStroke(e: PointerEvent) {
    if (!live) return;
    if (snapped === 'line') { live.stroke.samples = moveLineEnd(live.stroke.samples, sampleOf(e, strokeT0)); return; }
    if (snapped === 'ellipse') return;
    armHold(e);
    const list = (e as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] }).getCoalescedEvents?.() ?? [];
    for (const c of list.length ? list : [e]) { const q = sampleOf(c, strokeT0); live.stroke.samples.push(q); onlive?.({ kind: 'point', x: q.x, y: q.y, p: q.p, t: q.t }); }
    if (live.stroke.samples.length > PAINT_CAPS.samplesPerStroke) endStroke();
  }
  function endStroke() {
    clearTimeout(holdTimer);
    if (live) onlive?.({ kind: 'end' });
    snapped = null;
    if (!live || !doc) { live = null; return; }
    const { layerId, stroke } = live;
    live = null;
    const layer = doc.layers.find((l) => l.id === layerId);
    if (!layer || layer.strokes.length >= PAINT_CAPS.strokesPerLayer) return;
    change({ ...doc, layers: doc.layers.map((l) => (l.id === layerId ? { ...l, strokes: [...l.strokes, stroke] } : l)) });
    remember();
  }

  // ── Select: lasso strokes on the current layer (or every shown layer), then move, scale, turn, flip, copy or delete them ──
  let selectMode = $state(false);
  /** Select across every shown layer, not only the current one (each stroke stays on its own layer). */
  let selAcross = $state(false);
  function toggleAcross() { selAcross = !selAcross; clearSel(); }
  /** The layers a selection reads from. */
  const selLayers = (d: PaintDoc) => (selAcross ? d.layers.filter((l) => l.visible) : d.layers.filter((l) => l.id === activeLayer));
  let selIds = $state.raw<Set<string> | null>(null);
  let selBox = $state<SelBox | null>(null);
  let lasso = $state<Pt[] | null>(null);
  let selDrag: { id: number; kind: 'lasso' | 'move' | 'scale' | 'turn'; start: Pt; doc0: PaintDoc; box0: SelBox | null } | null = null;
  function clearSel() { selIds = null; selBox = null; lasso = null; selDrag = null; }
  function toggleSelect() { selectMode = !selectMode; clearSel(); tray = null; hover = null; }
  const docPt = (e: PointerEvent): Pt => toDoc(local(e));
  /** Screen (CSS px) point of a painting point, for the overlay. */
  const scr = (q: Pt) => { const cr = Math.cos(view.rotate), sr = Math.sin(view.rotate); return { x: ((q.x * cr - q.y * sr) * view.scale + view.tx) / dpr, y: ((q.x * sr + q.y * cr) * view.scale + view.ty) / dpr }; };
  const TURN_LIFT = 36, HANDLE = 26; // CSS px
  /** Apply `f` to the layers the selection is on (selected ids are unique in the painting, so others are untouched). */
  function withLayer(d: PaintDoc, f: (l: PaintDoc['layers'][number]) => PaintDoc['layers'][number]): PaintDoc {
    const on = new Set(selLayers(d).map((l) => l.id));
    return { ...d, layers: d.layers.map((l) => (on.has(l.id) ? f(l) : l)) };
  }
  function selDown(e: PointerEvent) {
    if (!doc) return;
    const p = docPt(e), k = dpr / view.scale;
    let kind: 'lasso' | 'move' | 'scale' | 'turn' = 'lasso';
    if (selBox && selIds) {
      const bp = boxPoints(selBox, TURN_LIFT * k), near = (q: Pt) => Math.hypot(q.x - p.x, q.y - p.y) < HANDLE * k;
      kind = near(bp.turn) ? 'turn' : bp.corners.some(near) ? 'scale' : inBox(selBox, p) ? 'move' : 'lasso';
    }
    if (kind === 'lasso') { clearSel(); lasso = [p]; }
    selDrag = { id: e.pointerId, kind, start: p, doc0: doc, box0: selBox };
  }
  function selMove(e: PointerEvent) {
    if (!selDrag || !doc) return;
    const p = docPt(e);
    if (selDrag.kind === 'lasso') { if (lasso) lasso = [...lasso, p]; return; }
    const b = selDrag.box0!, c = { x: b.cx, y: b.cy }, a = selDrag.start;
    const t: Xform = { dx: 0, dy: 0, scale: 1, angle: 0, about: c };
    if (selDrag.kind === 'move') { t.dx = p.x - a.x; t.dy = p.y - a.y; }
    else if (selDrag.kind === 'scale') t.scale = Math.min(20, Math.max(0.05, Math.hypot(p.x - c.x, p.y - c.y) / Math.max(1, Math.hypot(a.x - c.x, a.y - c.y))));
    else {
      let ang = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x);
      // Turning snaps to the nearest 45° (counting the box's own turn) within 3°.
      const total = b.angle + ang, snap = Math.round(total / (Math.PI / 4)) * (Math.PI / 4);
      if (Math.abs(total - snap) < (3 * Math.PI) / 180) ang = snap - b.angle;
      t.angle = ang;
    }
    doc = withLayer(selDrag.doc0, (l) => transformLayer(l, selIds!, t, doc!.width, doc!.height));
    selBox = transformBox(b, t);
  }
  function selUp() {
    const d = selDrag;
    selDrag = null;
    if (!d || !doc) return;
    if (d.kind === 'lasso') {
      const ids = lasso ? selLayers(doc).flatMap((l) => lassoSelect(l, lasso!, doc!.width, doc!.height)) : [];
      lasso = null;
      if (ids.length) pickSel(ids);
      return;
    }
    if (doc !== d.doc0) { undoStack.push(d.doc0); redoStack.length = 0; history++; dirty = true; queueSave(); }
  }
  function pickSel(ids: string[]) {
    if (!doc || layerIndex < 0) return;
    const set = new Set(ids);
    selIds = set;
    selBox = selectionBox(selLayers(doc).flatMap((l) => l.strokes.filter((x) => set.has(x.id))), doc.width, doc.height);
  }
  function selectAll() { if (doc && layerIndex >= 0) pickSel(selLayers(doc).flatMap((l) => l.strokes.map((x) => x.id))); }
  function flipSel(x: boolean) {
    if (!doc || !selIds || !selBox) return;
    const t: Xform = { dx: 0, dy: 0, scale: 1, angle: 0, about: { x: selBox.cx, y: selBox.cy }, flipX: x, flipY: !x };
    change(withLayer(doc, (l) => transformLayer(l, selIds!, t, doc!.width, doc!.height)));
  }
  function duplicateSel() {
    if (!doc || !selIds || !selBox) return;
    // Each layer gets copies of its own selected strokes, on top of it.
    const set = new Set<string>(), sel = selIds;
    const copied = withLayer(doc, (l) => { const r = duplicateIn(l, sel); for (const id of r.ids) set.add(id); return r.layer; });
    if (!set.size) return;
    const off = 24 * dpr / view.scale;
    const t: Xform = { dx: off, dy: off, scale: 1, angle: 0, about: { x: selBox.cx, y: selBox.cy } };
    change(withLayer(copied, (l) => transformLayer(l, set, t, doc!.width, doc!.height)));
    selIds = set; selBox = transformBox(selBox, t);
  }
  function deleteSel() {
    if (!doc || !selIds) return;
    const ids = selIds;
    change(withLayer(doc, (l) => ({ ...l, strokes: l.strokes.filter((x) => !ids.has(x.id)) })));
    clearSel();
  }

  function down(e: PointerEvent) {
    if (!doc) return;
    try { canvas!.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer tracks; its moves still arrive */ }
    if (e.pointerType === 'pen') {
      penDown = e.pointerId;
      fingerDraws = false; // a Pencil is here: fingers move the canvas
      cancelGesture();
      if (selectMode) { selDown(e); return; }
      beginStroke(e);
      return;
    }
    if (penDown !== null) return; // the resting hand
    const p = local(e);
    touches.set(e.pointerId, { ...p, x0: p.x, y0: p.y, t0: e.timeStamp });
    clearTimeout(pressTimer);
    if (touches.size === 1) {
      if (selectMode && (fingerDraws || e.pointerType === 'mouse')) { selDown(e); return; }
      if (fingerDraws && e.pointerType === 'touch') { beginStroke(e); armEyedropper(e); return; }
      if (e.pointerType === 'mouse') { beginStroke(e); return; }
      armEyedropper(e);
    } else {
      // A second finger: whatever the first was drawing (or moving) is dropped; the fingers move the canvas.
      if (selDrag && selDrag.id !== e.pointerId) { if (selDrag.kind !== 'lasso') { doc = selDrag.doc0; selBox = selDrag.box0; } lasso = null; selDrag = null; }
      if (live && live.stroke.samples.length < 12) { live = null; onlive?.({ kind: 'end' }); } else if (live) endStroke();
      startGesture(e.timeStamp);
    }
  }
  function armEyedropper(e: PointerEvent) {
    const p = local(e);
    pressTimer = setTimeout(() => {
      if (touches.size !== 1 || (gesture && gesture.moved)) return;
      const t = [...touches.values()][0];
      if (Math.hypot(t.x - p.x, t.y - p.y) > 10 * dpr) return;
      live = null;
      pick(p);
    }, 550);
  }
  function pick(p: { x: number; y: number }) {
    if (!gl || !canvas || !renderer || !doc) return;
    renderer.render({ doc, view, target: null, width: canvas.width, height: canvas.height, time: (performance.now() - start) / 1000, beat: beatNow(), surround: [0.098, 0.094, 0.086] });
    const px = new Uint8Array(4);
    gl.readPixels(Math.round(p.x), Math.round(canvas.height - p.y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    setColor([px[0] / 255, px[1] / 255, px[2] / 255]);
    remember();
  }
  function startGesture(t0: number) {
    const pts = [...touches.values()];
    const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
    const d = pts.length > 1 ? Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) : 1;
    const a = pts.length > 1 ? Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) : 0;
    gesture = { view0: { ...view }, c0: c, d0: d, a0: a, doc0: toDoc(c), moved: gesture?.moved ?? false, fingers: Math.max(gesture?.fingers ?? 0, pts.length), t0: gesture?.t0 ?? t0 };
  }
  function cancelGesture() { touches.clear(); gesture = null; clearTimeout(pressTimer); }
  function move(e: PointerEvent) {
    if (selDrag && e.pointerId === selDrag.id) {
      selMove(e);
      const t = touches.get(e.pointerId);
      if (t) { const p = local(e); t.x = p.x; t.y = p.y; }
      return;
    }
    if (e.pointerType === 'pen' && penDown === null) {
      if (selectMode) return;
      // The Pencil hovering: show the brush where it will land.
      const p = local(e);
      hover = { x: p.x / dpr, y: p.y / dpr, r: Math.max(3, (size * view.scale) / dpr / 2) };
      if (onlive && doc) { const q = toDoc(p); onlive({ kind: 'hover', x: q.x / doc.width, y: q.y / doc.height }); }
      return;
    }
    if (e.pointerId === penDown || (live && touches.size <= 1 && touches.has(e.pointerId)) || (live && e.pointerType === 'mouse')) {
      extendStroke(e);
      const t = touches.get(e.pointerId);
      if (t) { const p = local(e); t.x = p.x; t.y = p.y; if (Math.hypot(p.x - t.x0, p.y - t.y0) > 10 * dpr) clearTimeout(pressTimer); }
      return;
    }
    const t = touches.get(e.pointerId);
    if (!t) return;
    const p = local(e);
    t.x = p.x; t.y = p.y;
    if (Math.hypot(p.x - t.x0, p.y - t.y0) > 10 * dpr) clearTimeout(pressTimer);
    if (!gesture || touches.size < 2) return;
    const pts = [...touches.values()];
    const c = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const a = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    if (Math.hypot(c.x - gesture.c0.x, c.y - gesture.c0.y) > 8 * dpr || Math.abs(d - gesture.d0) > 8 * dpr) gesture.moved = true;
    if (!gesture.moved) return;
    let rot = gesture.view0.rotate + (a - gesture.a0);
    // Turning snaps upright within 5°.
    const deg = ((rot * 180) / Math.PI) % 360;
    if (Math.abs(deg) < 5 || Math.abs(Math.abs(deg) - 360) < 5) rot = 0;
    const scale = Math.min(40, Math.max(0.05, (gesture.view0.scale * d) / Math.max(1, gesture.d0)));
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const q = gesture.doc0;
    view = { scale, rotate: rot, tx: c.x - (q.x * cr - q.y * sr) * scale, ty: c.y - (q.x * sr + q.y * cr) * scale };
    dirty = true;
  }
  function up(e: PointerEvent) {
    clearTimeout(pressTimer);
    if (selDrag && e.pointerId === selDrag.id) { selUp(); touches.delete(e.pointerId); if (e.pointerId === penDown) penDown = null; return; }
    if (e.pointerId === penDown) { penDown = null; endStroke(); return; }
    const had = touches.get(e.pointerId);
    if (!had) { if (live && e.pointerType === 'mouse') endStroke(); return; }
    touches.delete(e.pointerId);
    if (live && !gesture) { endStroke(); return; }
    if (touches.size === 0) {
      // Fingers tapped together: two undo, three redo.
      if (gesture && !gesture.moved && e.timeStamp - gesture.t0 < 320) { if (gesture.fingers === 2) undo(); else if (gesture.fingers >= 3) redo(); }
      gesture = null;
    } else if (gesture) startGesture(gesture.t0);
  }
  function leave(e: PointerEvent) { if (e.pointerType === 'pen') hover = null; }

  function key(e: KeyboardEvent) {
    if (!doc || (e.target as HTMLElement)?.closest('input, textarea')) return;
    const cmd = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape' && tray) { tray = null; return; }
    if (e.key === 'Escape' && selectMode) { toggleSelect(); return; }
    if (cmd && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (e.key === '[') sizes = { ...sizes, [brushId]: Math.max(1, size / 1.25) };
    else if (e.key === ']') sizes = { ...sizes, [brushId]: Math.min(PAINT_CAPS.sizeMax, size * 1.25) };
    else if (e.key === 'e') pickBrush('erase-soft');
    else if (e.key === 'v') toggleSelect();
    else if ((e.key === 'Backspace' || e.key === 'Delete') && selIds) deleteSel();
    else if (e.key === 'b') tray = tray === 'brushes' ? null : 'brushes';
    else if (e.key === '0') fit();
  }

  onMount(() => {
    if (initial) { void savePainting(initial).then(() => open(initial.id)); }
    window.addEventListener('keydown', key);
    raf = requestAnimationFrame(frame);
  });
  onDestroy(() => {
    window.removeEventListener('keydown', key);
    cancelAnimationFrame(raf);
    clearTimeout(saveTimer);
    clearTimeout(thumbTimer);
    if (doc) void savePainting(doc, thumbnail());
    renderer?.dispose();
    clearTimeout(previewTimer);
    setRefUrl('');
  });
  $effect(() => { if (canvas && (!gl || glCanvas !== canvas)) { setupGl(); fit(); } });
  $effect(() => { if (tray === 'brushes' && gl && renderer) makePreviews(); });
  $effect(() => { void activeLayer; clearSel(); });
  $effect(() => { if (tray === 'brush-settings') { void brushId; queuePreview(); } });
  $effect(() => { void history; void view; dirty = true; });

  const sizeSlider = $derived(Math.sqrt((size - 1) / (PAINT_CAPS.sizeMax - 1)));
  const animNames: Record<StrokeAnim, string> = { none: 'Still', draw: 'Draw on', pulse: 'Pulse', flow: 'Flow', shimmer: 'Shimmer', wiggle: 'Wiggle' };
  const blendNames: Record<LayerBlend, string> = { normal: 'Normal', add: 'Add', screen: 'Screen', multiply: 'Multiply' };
  const canUndo = $derived(history >= 0 && undoStack.length > 0);
  const canRedo = $derived(history >= 0 && redoStack.length > 0);
  const strokeCount = $derived(doc ? doc.layers.reduce((n, l) => n + l.strokes.length, 0) : 0);
</script>

<div class="paint" role="application" aria-label="Paint">
  {#if !doc}
    <header class="paint-top">
      <button class="pt-btn" onclick={onclose} aria-label="Close Paint"><Icon name="close" size={18} /><span>Done</span></button>
      <h1>Paint</h1>
      <span class="grow"></span>
      <button class="pt-btn" onclick={openSample}><Icon name="play" size={18} /><span>Try the sample</span></button>
      <button class="pt-btn primary" onclick={() => open(null)}><Icon name="plus" size={18} /><span>New painting</span></button>
    </header>
    <div class="paint-home">
      {#if !paintings.length}
        <div class="paint-empty"><Icon name="paint" size={40} /><strong>Paint light onto your stage</strong><span>Brushes that feel the Pencil, strokes that move on the beat.</span>
          <button class="pt-btn primary" onclick={() => open(null)}><Icon name="plus" size={18} /><span>New painting</span></button></div>
      {:else}
        <div class="paint-grid">
          <button class="paint-card new" onclick={() => open(null)}><Icon name="plus" size={28} /><span>New painting</span></button>
          {#each paintings as p (p.id)}
            <div class="paint-card">
              <button class="thumb" onclick={() => open(p.id)} aria-label={`Open ${p.name}`}>{#if p.thumb}<img src={p.thumb} alt="" />{/if}</button>
              <div class="meta"><span><strong>{p.name}</strong><small>{p.strokes} strokes · {new Date(p.updated).toLocaleDateString()}</small></span>
                <button class="pt-icon" aria-label={`Delete ${p.name}`} onclick={() => remove(p.id)}><Icon name="trash" size={16} /></button></div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <header class="paint-top">
      {#if lines}<button class="pt-btn" onclick={async () => { await close(); onclose(); }} aria-label="Done with the stage lines"><Icon name="left" size={18} /><span>Map</span></button>
      {:else}<button class="pt-btn" onclick={close} aria-label="Back to paintings"><Icon name="left" size={18} /><span>Paintings</span></button>{/if}
      <input class="pt-name" value={doc.name} aria-label="Painting name" onchange={(e) => change({ ...doc!, name: e.currentTarget.value.slice(0, 80) || 'Painting' }, false)} />
      <span class="grow"></span>
      <button class="pt-btn" class:on={tray === 'brushes'} onclick={() => (tray = tray === 'brushes' ? null : 'brushes')} aria-expanded={tray === 'brushes'}><Icon name="paint" size={18} /><span>{brush.name}</span></button>
      <button class="pt-swatch" style:--c={hex(color)} class:on={tray === 'color'} onclick={() => (tray = tray === 'color' ? null : 'color')} aria-label="Colour" aria-expanded={tray === 'color'}></button>
      <button class="pt-btn" class:on={tray === 'animate'} onclick={() => (tray = tray === 'animate' ? null : 'animate')} aria-expanded={tray === 'animate'}><Icon name="tempo" size={18} /><span>{animNames[anim]}</span></button>
      <button class="pt-btn" class:on={tray === 'layers'} onclick={() => (tray = tray === 'layers' ? null : 'layers')} aria-expanded={tray === 'layers'}><Icon name="layers" size={18} /><span>Layers</span></button>
      <button class="pt-btn" class:on={tray === 'export'} onclick={() => (tray = tray === 'export' ? null : 'export')} aria-expanded={tray === 'export'} data-paint-export><Icon name="upload" size={18} /><span>Export</span></button>
      {#if lines}<span class="pt-lines-note">On the projector as you draw</span>{/if}
      {#if onuse && !lines}<button class="pt-btn primary" onclick={async () => { await saveNow(true); onuse(doc!); }}><Icon name="surface" size={18} /><span>Put on surface</span></button>{/if}
    </header>
    <div class="paint-body">
      <div class="paint-rail" aria-label="Brush size and opacity">
        <label class="vslider" aria-label="Size"><span class="v">{Math.round(size)}</span>
          <input type="range" min="0" max="1" step="0.001" value={sizeSlider} oninput={(e) => (sizes = { ...sizes, [brushId]: 1 + Math.pow(+e.currentTarget.value, 2) * (PAINT_CAPS.sizeMax - 1) })} /><span>Size</span></label>
        <label class="vslider" aria-label="Opacity"><span class="v">{Math.round(opacity * 100)}</span>
          <input type="range" min="0.02" max="1" step="0.01" value={opacity} oninput={(e) => (opacities = { ...opacities, [brushId]: +e.currentTarget.value })} /><span>Opacity</span></label>
        <button class="pt-icon" aria-label="Undo" disabled={!canUndo} onclick={undo}><Icon name="undo" size={18} /></button>
        <button class="pt-icon" aria-label="Redo" disabled={!canRedo} onclick={redo}><Icon name="redo" size={18} /></button>
        <button class="pt-icon" class:on={selectMode} aria-pressed={selectMode} aria-label="Select and move strokes" onclick={toggleSelect}><Icon name="frame" size={18} /></button>
      </div>
      <div class="paint-canvas" bind:this={wrap}>
        <canvas bind:this={canvas} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave} aria-label="Painting canvas"></canvas>
        {#if refUrl && doc.reference?.visible}<img class="paint-ref" class:over={doc.reference.mode === 'over'} src={refUrl} alt="" style:width={`${doc.width}px`} style:height={`${doc.height}px`} style:transform={refTransform} style:opacity={doc.reference.opacity} style:object-fit={doc.reference.fit} />{/if}
        {#if hover}<i class="hover-ring" style:left={`${hover.x}px`} style:top={`${hover.y}px`} style:width={`${hover.r * 2}px`} style:height={`${hover.r * 2}px`}></i>{/if}
        {#if failed}<p class="paint-failed">{failed}</p>{/if}
        <div class="paint-hud"><span>{strokeCount} strokes</span><span>{Math.round(view.scale * 100 / dpr)}%</span>{#if Math.abs(view.rotate) > 0.001}<span>{Math.round((view.rotate * 180) / Math.PI)}°</span>{/if}
          <button class="pt-mini" onclick={fit}>Fit</button>
          <button class="pt-mini" class:on={fingerDraws} aria-pressed={fingerDraws} onclick={() => (fingerDraws = !fingerDraws)}>Finger paints</button>
          {#if doc.layers[layerIndex]?.alphaLock}<button class="pt-mini on" aria-pressed="true" onclick={() => editLayer(activeLayer, { alphaLock: false })}>Alpha lock</button>{/if}
          {#if doc.reference && refUrl}<button class="pt-mini" class:on={doc.reference.visible} aria-pressed={doc.reference.visible} onclick={() => editReference({ visible: !doc!.reference!.visible })}>Reference</button>{/if}
          <button class="pt-mini" class:on={!!sym} onclick={() => (symIndex = (symIndex + 1) % SYMMETRIES.length)} aria-label={`Symmetry: ${symName(sym)}`}>Symmetry: {symName(sym)}</button></div>
        {#if sym && doc}
          <svg class="sym-guides" aria-hidden="true">
            {#each symmetryMatrices(sym) as m, i (i)}
              {@const c = { x: doc.width / 2, y: doc.height / 2 }}
              {@const r = Math.hypot(doc.width, doc.height) / 2}
              {@const dir = { x: m[1] * -1, y: m[3] * -1 }}
              {@const end = { x: c.x + dir.x * r, y: c.y + dir.y * r }}
              {@const s = (q: { x: number; y: number }) => { const cr = Math.cos(view.rotate), sr = Math.sin(view.rotate); return { x: ((q.x * cr - q.y * sr) * view.scale + view.tx) / dpr, y: ((q.x * sr + q.y * cr) * view.scale + view.ty) / dpr }; }}
              <line x1={s(c).x} y1={s(c).y} x2={s(end).x} y2={s(end).y} />
            {/each}
          </svg>
        {/if}
        {#if selectMode && doc}
          <svg class="sel-overlay" aria-hidden="true">
            {#if lasso && lasso.length > 1}<polyline points={lasso.map((q) => { const v = scr(q); return `${v.x},${v.y}`; }).join(' ')} />{/if}
            {#if selBox}
              {@const bp = boxPoints(selBox, (TURN_LIFT * dpr) / view.scale)}
              {@const cs = bp.corners.map(scr)}
              {@const tp = scr(bp.top)}
              {@const tn = scr(bp.turn)}
              <polygon points={cs.map((v) => `${v.x},${v.y}`).join(' ')} />
              <line x1={tp.x} y1={tp.y} x2={tn.x} y2={tn.y} />
              {#each cs as v, i (i)}<circle class="h" cx={v.x} cy={v.y} r="7" />{/each}
              <circle class="h turn" cx={tn.x} cy={tn.y} r="8" />
            {/if}
          </svg>
          <div class="sel-bar" role="toolbar" aria-label="Selection">
            {#if selIds}
              <span>{selIds.size} selected{selAcross ? ' on all layers' : ''}</span>
              <button onclick={() => flipSel(true)}>Flip ↔</button>
              <button onclick={() => flipSel(false)}>Flip ↕</button>
              <button onclick={duplicateSel}>Duplicate</button>
              <button onclick={deleteSel}>Delete</button>
              <button onclick={clearSel}>Deselect</button>
            {:else}
              <span>Draw around strokes on {selAcross ? 'every shown layer' : doc.layers[layerIndex]?.name ?? 'this layer'}</span>
              <button onclick={selectAll}>Select all</button>
            {/if}
            <button class:on={selAcross} aria-pressed={selAcross} aria-label="Select on all layers" onclick={toggleAcross}>All layers</button>
            <button class="done" onclick={toggleSelect}>Done</button>
          </div>
        {/if}
        {#if snapped}<span class="snap-badge">{snapped === 'line' ? 'Line' : 'Ellipse'}</span>{/if}
      </div>

      {#if tray === 'brushes'}
        <div class="paint-tray" role="dialog" aria-label="Brushes">
          <button class="pt-btn wide settings-open" onclick={() => (tray = 'brush-settings')}><Icon name="sliders" size={16} /><span>{brush.name} settings{tunes[brushId] ? ' · changed' : ''}</span></button>
          <div class="tray-tabs">{#each BRUSH_GROUPS as g (g)}<button class:on={group === g} onclick={() => (group = g)}>{g}</button>{/each}</div>
          <div class="brush-list">
            {#each BRUSHES.filter((x) => x.group === group) as b (b.id)}
              <button class="brush" class:on={b.id === brushId} onclick={() => pickBrush(b.id)}>
                {#if previews[b.id]}<img class="stroke-preview" src={previews[b.id]} alt="" />{:else}<i class="stroke-preview" data-shape={b.shape} data-blend={b.blend}></i>{/if}<span>{b.name}</span>{#if b.anim}<small>{animNames[b.anim]}</small>{/if}</button>
            {/each}
          </div>
        </div>
      {:else if tray === 'brush-settings'}
        {@const t = tuneOf(tuned)}
        <div class="paint-tray" role="dialog" aria-label={`${brush.name} settings`}>
          <div class="settings-head"><button class="pt-icon" aria-label="Back to brushes" onclick={() => (tray = 'brushes')}><Icon name="left" size={18} /></button><h3>{brush.name}</h3>
            <button class="pt-mini" disabled={!tunes[brushId]} onclick={resetTune}>Reset</button></div>
          {#if tunedPreview}<img class="stroke-preview big" src={tunedPreview} alt="" />{/if}
          <div class="curve-row">
            <svg viewBox="-4 -4 108 108" class="curve" aria-hidden="true"><path class="grid" d="M0,100 L100,0" /><path d={curvePath(t.curve)} /></svg>
            <label class="tune"><span><strong>Pressure curve</strong><b>{t.curve < 0.75 ? 'Soft' : t.curve > 1.3 ? 'Firm' : 'Even'}</b></span>
              <input type="range" min="0" max="1" step="0.005" value={curveToSlider(t.curve)} oninput={(e) => setTune('curve', sliderToCurve(+e.currentTarget.value))} aria-label="Pressure curve" />
              <small>Soft: light touches go further. Firm: it takes a press.</small></label>
          </div>
          {#each TUNE_ROWS as r (r.k)}
            {@const [lo, hi] = TUNE_RANGES[r.k]}
            <label class="tune"><span><strong>{r.name}</strong><b>{r.show(t[r.k])}</b></span>
              <input type="range" min={lo} max={hi} step={(hi - lo) / 200} value={t[r.k]} oninput={(e) => setTune(r.k, +e.currentTarget.value)} aria-label={r.name} />
              <small>{r.hint}</small></label>
          {/each}
          <p class="tray-hint">Strokes you have painted keep the settings they were painted with.</p>
        </div>
      {:else if tray === 'color'}
        <div class="paint-tray" role="dialog" aria-label="Colour">
          <div class="sv" style:--h={`${hsv[0] * 360}`} role="slider" tabindex="0" aria-label="Saturation and brightness" aria-valuenow={Math.round(hsv[1] * 100)}
            onpointerdown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const r = e.currentTarget.getBoundingClientRect(); setHsv([hsv[0], Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]); }}
            onpointermove={(e) => { if (!e.buttons) return; const r = e.currentTarget.getBoundingClientRect(); setHsv([hsv[0], Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]); }}
            onpointerup={remember}>
            <i style:left={`${hsv[1] * 100}%`} style:top={`${(1 - hsv[2]) * 100}%`}></i></div>
          <input class="hue" type="range" min="0" max="1" step="0.001" value={hsv[0]} aria-label="Hue" oninput={(e) => setHsv([+e.currentTarget.value, hsv[1], hsv[2]])} onchange={remember} />
          <div class="swatches">{#each SWATCHES as c (c)}<button style:--c={c} aria-label={c} onclick={() => { setColor(fromHex(c)); remember(); }}></button>{/each}</div>
          {#if recent.length}<div class="swatches recent"><small>Recent</small>{#each recent as c (c)}<button style:--c={c} aria-label={c} onclick={() => setColor(fromHex(c))}></button>{/each}</div>{/if}
          <p class="tray-hint">Hold a finger on the painting to pick a colour from it.</p>
        </div>
      {:else if tray === 'animate'}
        <div class="paint-tray" role="dialog" aria-label="Animate">
          {#if doc}<label class="tune"><span><strong>Audio react</strong><b>{Math.round((doc.audioReact ?? 0) * 100)}%</b></span>
            <input type="range" min="0" max="1" step="0.01" value={doc.audioReact ?? 0} aria-label="Audio react" data-audio-react
              onpointerdown={() => doc && change({ ...doc }, true)} oninput={(e) => { if (!doc) return; const v = +e.currentTarget.value; const { audioReact: _r, ...rest } = doc; change(v > 0 ? { ...rest, audioReact: v } : rest, false); }} />
            <small>The painting blooms and flashes with the music on the projector (with Mic or Player on)</small></label>{/if}
          <h3>New strokes</h3>
          <div class="anim-grid">{#each STROKE_ANIMS as a (a)}<button class:on={anim === a} onclick={() => (anim = a)}>{animNames[a]}</button>{/each}</div>
          <h3>One cycle</h3>
          <div class="anim-grid beats">{#each [1, 2, 4, 8, 16] as n (n)}<button class:on={beats === n} onclick={() => (beats = n)}>{n} {n === 1 ? 'beat' : 'beats'}</button>{/each}</div>
          <p class="tray-hint">At {bpm} BPM. Strokes keep the motion they were painted with.</p>
          <button class="pt-btn wide" onclick={animateLayer} disabled={layerIndex < 0}>Give every stroke on this layer: {animNames[anim]}</button>
          <h3 class="gap">Draw-on strokes play</h3>
          <div class="anim-grid two">
            <button class:on={!doc?.playback} onclick={() => setPlayback(null)}>Each on its own</button>
            <button class:on={!!doc?.playback} onclick={() => setPlayback(doc?.playback ?? DEFAULT_PLAYBACK)}>As a sequence</button>
          </div>
          {#if doc?.playback}
            {@const pb = doc.playback}
            <div class="anim-grid two">
              <button class:on={!pb.stagger} onclick={() => setPlayback({ ...pb, stagger: false })}>All at once</button>
              <button class:on={pb.stagger} onclick={() => setPlayback({ ...pb, stagger: true })}>One after another</button>
            </div>
            {#if pb.stagger}
              <h3>Order</h3>
              <div class="anim-grid">{#each SEQUENCE_ORDERS as o (o.id)}<button class:on={pb.order === o.id} onclick={() => setPlayback({ ...pb, order: o.id, ...(o.id === 'random' ? { seed: Math.floor(Math.random() * 1e6) } : {}) })}>{o.label}</button>{/each}</div>
              <h3>Gap between strokes</h3>
              <div class="anim-grid beats">{#each [0, 0.25, 0.5, 1, 2] as g (g)}<button class:on={pb.gapBeats === g} onclick={() => setPlayback({ ...pb, gapBeats: g })}>{g === 0 ? 'None' : `${g} ${g === 1 ? 'beat' : 'beats'}`}</button>{/each}</div>
            {/if}
            <h3>Loop</h3>
            <div class="anim-grid">{#each LOOP_MODES as l (l.id)}<button class:on={pb.loop === l.id} onclick={() => setPlayback({ ...pb, loop: l.id })}>{l.long}</button>{/each}</div>
            <p class="tray-hint">Like the desktop's Light Painting draw modes. Only strokes with Draw on take part.</p>
          {/if}
        </div>
      {:else if tray === 'export'}
        <div class="paint-tray" role="dialog" aria-label="Export">
          <h3>Still picture</h3>
          <div class="anim-grid two">{#each [[1920, '1080p'], [3840, '4K']] as [w, n] (w)}<button class:on={stillWidth === w} onclick={() => (stillWidth = +w)}>{n}</button>{/each}</div>
          <div class="anim-grid two"><button class:on={!transparent} onclick={() => (transparent = false)}>On black</button><button class:on={transparent} onclick={() => (transparent = true)}>Transparent</button></div>
          <button class="pt-btn wide" bind:this={shareButton} disabled={!!exporting} onclick={shareStill}>{exporting?.kind === 'still' ? 'Making the picture…' : 'Share PNG'}</button>
          <h3 class="gap">Moving loop</h3>
          <div class="anim-grid beats">{#each [1, 2, 4, 8, 16] as n (n)}<button class:on={(loopBars ?? suggestedBars) === n} onclick={() => (loopBars = n)}>{n} {n === 1 ? 'bar' : 'bars'}</button>{/each}</div>
          <p class="tray-hint">{(loopBars ?? suggestedBars) * 4} beats at {bpm} BPM, {Math.round(((loopBars ?? suggestedBars) * 4 * 60) / bpm)} s. {(loopBars ?? suggestedBars) % suggestedBars === 0 ? 'It repeats without a jump.' : `${suggestedBars} bars repeat without a jump.`}</p>
          {#if exporting?.kind === 'loop'}
            <div class="export-progress" role="progressbar" aria-valuenow={Math.round(exporting.progress * 100)} aria-valuemin={0} aria-valuemax={100}><i style:width={`${exporting.progress * 100}%`}></i></div>
            <button class="pt-btn wide" onclick={() => exportAbort?.abort()}>Cancel</button>
          {:else if loopResult}
            <video class="export-preview" src={loopResult.url} autoplay loop muted playsinline></video>
            <div class="anim-grid two"><button onclick={shareLoop}>Share video</button><button onclick={dropLoop}>Discard</button></div>
          {:else}
            <button class="pt-btn wide" disabled={!!exporting} onclick={recordLoop}>Record the loop (1080p)</button>
          {/if}
          {#if exportError}<p class="tray-hint error" role="alert">{exportError}</p>{/if}
        </div>
      {:else if tray === 'layers'}
        <div class="paint-tray" role="dialog" aria-label="Layers">
          <div class="layer-actions"><button class="pt-btn" onclick={addLayer} disabled={doc.layers.length >= PAINT_CAPS.layers}><Icon name="plus" size={16} /><span>Layer</span></button></div>
          <ol class="layer-list">
            {#each [...doc.layers].reverse() as l (l.id)}
              <li class:on={l.id === activeLayer} class:clipped={!!l.clip && doc.layers.indexOf(l) > 0}>
                <button class="pt-icon" aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`} onclick={() => editLayer(l.id, { visible: !l.visible })}><Icon name="eye" size={16} /></button>
                <button class="lname" onclick={() => (activeLayer = l.id)}><strong class:off={!l.visible}>{l.name}</strong><small>{l.strokes.length} strokes · {blendNames[l.blend]} · {Math.round(l.opacity * 100)}%{l.alphaLock ? ' · Alpha lock' : ''}{l.clip ? ' · Clipped' : ''}</small></button>
                {#if l.id === activeLayer}
                  <div class="lcontrols">
                    <input type="range" min="0" max="1" step="0.01" value={l.opacity} aria-label="Layer opacity" onpointerdown={() => editLayer(l.id, {}, true)} oninput={(e) => editLayer(l.id, { opacity: +e.currentTarget.value }, false)} />
                    <select value={l.blend} aria-label="Layer blend" onchange={(e) => editLayer(l.id, { blend: e.currentTarget.value as LayerBlend })}>{#each Object.entries(blendNames) as [v, n] (v)}<option value={v}>{n}</option>{/each}</select>
                    <button class="pt-icon" class:on={!!l.alphaLock} aria-pressed={!!l.alphaLock} aria-label="Alpha lock: paint only on what is already here" onclick={() => editLayer(l.id, { alphaLock: !l.alphaLock })}><Icon name={l.alphaLock ? 'lock' : 'unlock'} size={16} /></button>
                    <button class="pt-icon" class:on={!!l.clip} aria-pressed={!!l.clip} aria-label="Clip to the layer below: show only where it has paint" disabled={doc.layers.indexOf(l) === 0} onclick={() => editLayer(l.id, { clip: !l.clip })}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4v9a3 3 0 0 0 3 3h9" /><path d="M14 12l4 4-4 4" /></svg></button>
                    <button class="pt-icon" aria-label="Move up" onclick={() => moveLayer(l.id, 1)}>↑</button>
                    <button class="pt-icon" aria-label="Move down" onclick={() => moveLayer(l.id, -1)}>↓</button>
                    <button class="pt-icon" aria-label="Clear layer" onclick={() => editLayer(l.id, { strokes: [] })}><Icon name="close" size={16} /></button>
                    <button class="pt-icon" aria-label="Delete layer" disabled={doc.layers.length < 2} onclick={() => deleteLayer(l.id)}><Icon name="trash" size={16} /></button>
                  </div>
                {/if}
              </li>
            {/each}
          </ol>
          <div class="ref-block">
            <h3 class="gap">Reference photo</h3>
            <input bind:this={refInput} type="file" accept="image/*" hidden onchange={(e) => { void addReference(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            <input bind:this={stageInput} type="file" accept="image/*" capture="environment" hidden onchange={(e) => { void addReference(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            {#if doc.reference}
              <div class="ref-row">
                {#if refUrl}<img class="ref-thumb" src={refUrl} alt="" />{/if}
                <button class="pt-icon" aria-label={doc.reference.visible ? 'Hide the reference' : 'Show the reference'} class:on={doc.reference.visible} onclick={() => editReference({ visible: !doc!.reference!.visible })}><Icon name="eye" size={16} /></button>
                <input type="range" min="0.05" max="1" step="0.01" value={doc.reference.opacity} aria-label="Reference opacity" oninput={(e) => editReference({ opacity: +e.currentTarget.value })} />
              </div>
              <div class="anim-grid two"><button class:on={doc.reference.mode === 'behind'} onclick={() => editReference({ mode: 'behind' })}>Behind the paint</button><button class:on={doc.reference.mode === 'over'} onclick={() => editReference({ mode: 'over' })}>On top (trace)</button></div>
              <div class="anim-grid three"><button class:on={doc.reference.fit === 'cover'} onclick={() => editReference({ fit: 'cover' })}>Fill</button><button class:on={doc.reference.fit === 'contain'} onclick={() => editReference({ fit: 'contain' })}>Fit</button><button onclick={() => refInput?.click()}>Replace</button></div>
              <button class="pt-btn wide" onclick={() => stageInput?.click()} data-stage-photo><Icon name="camera" size={16} /><span>Take a new photo of the stage</span></button>
              <button class="pt-btn wide" onclick={removeReference}><Icon name="trash" size={16} /><span>Remove the reference</span></button>
            {:else}
              <button class="pt-btn wide" onclick={() => stageInput?.click()} data-stage-photo><Icon name="camera" size={16} /><span>Take a photo of the stage</span></button>
              <button class="pt-btn wide" onclick={() => refInput?.click()}><Icon name="library" size={16} /><span>Add a photo to paint over</span></button>
            {/if}
            <p class="tray-hint">A photo of the stage or venue to trace. Only you see it here: it is never on the projector or in an export.</p>
            {#if refError}<p class="tray-hint error" role="alert">{refError}</p>{/if}
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>
