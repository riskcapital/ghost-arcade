<!--
  Apparition Studio: a node editor built around the picture. Left, the node
  library; centre, the graph; right, the live private preview above the
  selection's settings. Every edit raises the document revision; async work
  (core checks, saving) applies only to the revision it started from. Only
  Save, New layer and Add/Update write library files, each as a new
  immutable system id; drafts (layout and loose experiments included) are
  kept apart for recovery.
-->
<script lang="ts">
  import { get } from 'svelte/store';
  import { invoke, isElectron } from '$lib/bridge';
  import { keepInside } from './keepInside';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { POUR_SETTINGS, pourGroup } from '../schema';
  import { completeWithAI } from '$lib/api/ai-client';
  import { compileGraph } from '../compiler';
  import { graphFromPrompt } from '../copilot';
  import { aiSettings, installBundle, playSystem, studioTarget, takenIds } from '../actions';
  import { validateInCore, type CoreValidation } from '../api';
  import { bundleProducer } from '../registry';
  import { apparitionParams } from '../scene';
  import { project } from '../../stores/layers';
  import {
    STAGE_SHADER_ID,
    STAGE_SLOTS,
    cannotAdd,
    stageDef,
    stageInstances,
    stageParams,
    writeInstances,
    type StageInstance,
  } from '../../forge/apparitionStage';
  import { addToStage, freeSpot, retargetInstance } from '../stageEdit';
  import Monitor from './Monitor.svelte';
  import { acceptsControl, connect, suggestions } from './creative';
  import { firstViableForm, soloGraph } from './audition';
  import {
    History,
    LatestWork,
    creationId,
    dropDraft,
    ensureWireIds,
    keepLayout,
    listDrafts,
    newDocId,
    storeDraft,
    type DocToken,
    type StoredDraft,
  } from './document';
  import { LOCKS, RECIPE_SETS, randomize, type Intensity, type Lock, type RandomMode, type RecipeSet } from './random';
  import { renderAndJudge } from './judgeRender';
  import { autoControlPicks, autoControls } from './autoControls';
  import { PARAM_SLOTS, issueText } from '../schema';
  import {
    portColor,
    familyCategory,
    CATEGORY_COLORS,
    type Family,
    compatible,
    emptyGraph,
    newNodeId,
    type ApparitionGraph,
    type GraphNode,
    type GraphWire,
    type ParamValue,
    type PortType,
    type WireEnd,
  } from './graph';
  import { specterAudioMotion } from '../../audio/audioMotion';
  import { applyDancerFields } from '../../dancer/dancerField';
  import { inkDefs } from '../../forge/ink';
  import { FAMILY_LABELS, NODE_BY_TYPE, NODE_DEFS, defaultValues, inputPins, type NodeDef, type ParamDef } from './nodes';
  import { GRAPH_TEMPLATES } from './templates';
  import AuditionBar from './AuditionBar.svelte';
  import WgslEditor from './WgslEditor.svelte';
  import { checkFxInCore } from '../api';
  import BlockPicker from './BlockPicker.svelte';
  import Minimap from './Minimap.svelte';
  import { AuditionEngine } from './auditionAudio';
  import { SignalRuntime } from '../signals';
  import { FEEL_KEYS } from './soundNodes';
  import {
    CARD_W,
    CARD_HEAD,
    SPARK_H,
    autoTidy,
    cardHeight,
    thumbed,
    clipText,
    copySelection,
    frameAround,
    hasSpark,
    inBox,
    inFrame,
    parseClip,
    pasteClip,
    pinPoint,
    shownInputs,
    type Clip,
  } from './canvasOps';
  import { soloBranch } from './audition';
  import { blockCosts } from './blockCosts';
  import { registerLiveStudio } from './liveStudio';
  import { availableMedia, findMediaLayer, setStudioMediaRefs } from './mediaSources';
  import { groupBlocks, nodeDef, saveSubBlock, savedSubBlocks, ungroupBlock, SUB_BLOCK } from './subBlocks';
  import { nativeRendererRuntime } from '../../stores/nativeRenderer';
  import SpecterCreatorWorkspace from '../SpecterCreatorWorkspace.svelte';
  import type { CreatorScene } from '../specterCreator';

  interface Props {
    graph?: ApparitionGraph;
    mode?: 'nodes' | 'creator';
    creatorScene?: unknown;
  }
  let { graph: initial, mode: initialMode, creatorScene: initialCreatorScene }: Props = $props();

  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const session = get(studioTarget);
  const target = session?.edit;

  // ── View state ───────────────────────────────────────────────────────
  let studioMode = $state<'nodes' | 'creator'>(initialMode ?? session?.mode ?? 'nodes');
  let creatorSeedScene = $state<CreatorScene | undefined>(
    (initialCreatorScene ?? session?.creatorScene ?? initial?.creatorScene) as CreatorScene | undefined,
  );
  let choosing = $state(!initial && studioMode !== 'creator');
  let drafts = $state<StoredDraft[]>(listDrafts());
  let selected = $state<string | null>(null);
  let selectedWire = $state<string | null>(null);
  let pan = $state({ x: 0, y: 0 });
  let zoom = $state(0.8);
  let canvas = $state<HTMLDivElement | null>(null);
  let libQuery = $state('');
  let inspect = $state<'graph' | 'mesh' | 'field' | 'manifest'>('graph');
  let status = $state('');
  let busy = $state(false);
  // The inspector takes about a quarter of the window, within reason.
  let rightWidth = $state(Math.round(Math.min(560, Math.max(360, (typeof innerWidth === 'number' ? innerWidth : 1600) * 0.25))));
  // The Studio fills the app window; Full screen takes the whole display too.
  let fullScreen = $state(typeof document !== 'undefined' && !!document.fullscreenElement);
  function toggleFullScreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen().catch(() => {});
  }
  onMount(() => {
    const sync = () => (fullScreen = !!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    // Edge to edge: the window's own buttons would sit on the Studio's bar.
    if (isElectron) void invoke('window_buttons_visible', { visible: false }).catch(() => {});
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (isElectron) void invoke('window_buttons_visible', { visible: true }).catch(() => {});
      // Leaving the Studio leaves its full screen too.
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  });
  let libOpen = $state(true);
  let pointer = { x: 200, y: 200 };

  // ── Document ─────────────────────────────────────────────────────────
  let graph = $state<ApparitionGraph>(ensureWireIds(initial ? clone(initial) : GRAPH_TEMPLATES[0].make()));
  let docId = $state(newDocId());
  let revision = $state(0);
  let savedRevision = $state(-1);
  let closed = false;
  const history = new History(100);
  let canUndo = $state(false);
  let canRedo = $state(false);
  const syncHistory = () => ((canUndo = history.canUndo), (canRedo = history.canRedo));

  const snap = $derived(JSON.stringify(graph));
  let lastSnap = '';
  /** The document as it was opened: a draft is kept only once it differs (a real edit). */
  let openedSnap = JSON.stringify(graph);
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  let coreTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const s = snap;
    untrack(() => afterEdit(s));
  });
  function afterEdit(s: string) {
    if (s === lastSnap) return;
    lastSnap = s;
    revision++;
    const token = { doc: docId, revision };
    clearTimeout(draftTimer);
    if (!choosing && s !== openedSnap)
      draftTimer = setTimeout(() => {
        if (!closed && token.doc === docId)
          storeDraft({ doc: docId, revision: token.revision, savedAt: Date.now(), graph: clone(graph), target });
      }, 600);
  }
  const current = (t: DocToken) => !closed && t.doc === docId && t.revision === revision;
  const token = (): DocToken => ({ doc: docId, revision });

  function edit(fn: () => void) {
    const before = JSON.stringify(graph);
    fn();
    history.push(before, JSON.stringify(graph));
    syncHistory();
  }
  function begin(key: string) {
    history.begin(key, JSON.stringify(graph));
  }
  function end() {
    history.end(JSON.stringify(graph));
    syncHistory();
  }
  function load(json: string | null) {
    if (json === null) return;
    graph = ensureWireIds(JSON.parse(json));
    cancelGestures();
    syncHistory();
  }
  function undo() {
    leaveRandom(true);
    load(history.undo(JSON.stringify(graph)));
  }
  function redo() {
    leaveRandom(true);
    load(history.redo(JSON.stringify(graph)));
  }
  /** A different document: new identity, fresh history, nothing pending. */
  function openDocument(next: ApparitionGraph, doc = newDocId()) {
    leaveRandom(false);
    coreWork.cancel();
    clearTimeout(coreTimer);
    clearTimeout(draftTimer);
    docId = doc;
    graph = ensureWireIds(next);
    openedSnap = JSON.stringify(graph);
    history.clear();
    syncHistory();
    savedRevision = -1;
    lastGood = null;
    coreDiag = null;
    cancelGestures();
    selected = null;
    selectedWire = null;
    choosing = false;
    status = '';
    void tick().then(() => fit());
  }

  // ── Compile, core check, diagnostics ─────────────────────────────────
  const result = $derived(compileGraph(graph));
  let coreDiag = $state<{ token: DocToken; issues: string[]; raw?: Array<{ file: string; line: number; column: number; message: string }> } | null>(null);
  const coreWork = new LatestWork<CoreValidation | null>(current, (r, t) => {
    coreDiag = { token: t, issues: r && !r.ok ? r.diagnostics.map(issueText) : [], raw: r && !r.ok ? r.diagnostics : [] };
  });
  $effect(() => {
    const bundle = result.bundle;
    const t = token();
    clearTimeout(coreTimer);
    if (!bundle) return;
    coreTimer = setTimeout(() => coreWork.schedule(t, () => validateInCore(bundleProducer(bundle), false)), 300);
  });
  const coreIssues = $derived(coreDiag && coreDiag.token.doc === docId && coreDiag.token.revision === revision ? coreDiag.issues : []);
  const vertices = $derived(
    result.bundle?.manifest.meshes.reduce(
      (sum, m) => sum + (m.kind === 'blocks' ? m.maxStrips * 24 : m.maxStrips * (m.steps + 1) * m.lanes),
      0,
    ) ?? 0,
  );

  // ── Stage destination ────────────────────────────────────────────────
  const stages = $derived($project.layers.filter((l) => l.gpuLayerContent?.shaderId === STAGE_SHADER_ID));
  let destination = $state(
    target?.layerId ??
      session?.stage ??
      get(project).layers.find((l) => l.id === get(project).selectedLayerId && l.gpuLayerContent?.shaderId === STAGE_SHADER_ID)?.id ??
      get(project).layers.find((l) => l.gpuLayerContent?.shaderId === STAGE_SHADER_ID)?.id ??
      '',
  );
  const destParams = $derived(
    (stages.find((l) => l.id === destination)?.gpuLayerContent?.params ?? null) as Record<string, unknown> | null,
  );
  const destList = $derived(destParams ? stageInstances(destParams) : []);
  const editing = $derived(!!target && target.layerId === destination);
  const inkRoot = $derived(graph.wires.find(w => w.to.port === 'ink')?.from.node);
  const inkScene = $derived(inkRoot ? inkDefs.find(d => d.id === graph.nodes.find(n => n.id === inkRoot)?.values.sceneId) : undefined);
  const inkSettings = $derived(new Map(inkScene?.paramSchema.map(c => [c.key, c])));
  const stageFull = $derived(!!inkScene || (!!destParams && !editing && !!cannotAdd(destList, 'apparition:_')));

  // ── Preview ──────────────────────────────────────────────────────────
  type View = 'result' | 'solo' | 'stage';
  let view = $state<View>(target ? 'stage' : 'result');
  let audition = $state<{ graph: ApparitionGraph; label: string } | null>(null);
  let lastGood = $state<{ scene: string; revision: number } | null>(null);
  /** Solo works on any block that reaches the Output: its branch alone, lit and framed. */
  const soloTarget = $derived.by(() => {
    const id = selected ?? graph.wires.find((w) => w.id === selectedWire)?.from.node ?? null;
    if (!id) return null;
    const g = soloBranch(graph, id);
    return g ? { graph: g, label: NODE_BY_TYPE.get(nodeById.get(id)?.type ?? '')?.label ?? '' } : null;
  });
  const autoForm = $derived(!result.bundle && !lastGood ? firstViableForm(graph) : null);
  const preview = $derived.by(() => {
    if (audition) return { graph: audition.graph, label: `Try · ${audition.label}` };
    if (view === 'solo' && soloTarget) return { graph: soloTarget.graph, label: `Solo · ${soloTarget.label}` };
    if (autoForm)
      return { graph: soloGraph(graph, autoForm), label: `Auditioning ${NODE_BY_TYPE.get(autoForm.type)?.label}` };
    return { graph, label: view === 'stage' ? 'In Stage' : 'Result' };
  });
  const previewResult = $derived(preview.graph === graph ? result : compileGraph(preview.graph));
  function stageScene(bundle: NonNullable<typeof result.bundle>): string {
    if (!destParams || bundle.manifest.stage.inkPlate) return '';
    const own = editing ? destList.find((s) => s.id === target!.instance) : undefined;
    const draft = { id: '_studioDraft', scene: apparitionParams(bundle, own?.params ?? {}) };
    let next: StageInstance[];
    if (own) next = destList.map((s) => (s.id === own.id ? { ...s, system: draft.id, hidden: false } : s));
    else if (destList.length < STAGE_SLOTS)
      next = [...destList, { id: '_draft', system: draft.id, place: { position: freeSpot(destList), turn: 0, scale: 1 } }];
    else return '';
    return JSON.stringify(stageParams({ ...destParams, ...writeInstances(next), stageSolo: '' }, null, draft));
  }
  const scene = $derived.by(() => {
    const bundle = previewResult.bundle;
    if (!bundle) return '';
    if (view === 'stage' && !audition) return stageScene(bundle) || JSON.stringify(apparitionParams(bundle));
    return JSON.stringify(apparitionParams(bundle));
  });
  // The last frame of the draft itself (never of an audition or a Try choice).
  $effect(() => {
    if (scene && !audition && !autoForm) untrack(() => (lastGood = { scene, revision }));
  });
  const firstIssue = $derived(result.issues[0]);
  /** What Random is rendering right now ('' when idle). */
  let judging = $state('');
  /** The monitor's latest frame and the scene it showed: the library thumbnail when it is the draft itself. */
  let lastFrame: { jpeg: () => string; scene: string } | null = null;
  /** The candidate Random is judging, shown in the monitor while it holds. */
  let judgeStill = $state('');
  // While Random renders its candidates the monitor holds and shows them (one private preview at a time).
  const monitorScene = $derived(scene || lastGood?.scene || '');
  const monitorWarning = $derived(
    !scene && lastGood ? `Showing revision ${lastGood.revision} · ${firstIssue?.message ?? 'incomplete graph'}` : '',
  );
  // ── Audition & live signals ───────────────────────────────────────────
  const engine = new AuditionEngine();
  /** The canvas's live view (sparklines, living wires, range dots). */
  const canvasBus = new SignalRuntime();
  /** The preview's own bus: the bundle's slots, as a layer would run them. */
  const previewBus = new SignalRuntime();
  let liveValues: Float32Array = canvasBus.values;
  const sparkHistory = new Map<number, Float32Array>();
  let sparkAt = 0;
  function liveInkScene() {
    const bundle = previewResult.bundle;
    const slots = bundle?.manifest.signals;
    if (bundle && slots?.length) {
      const scene = apparitionParams(bundle, null, null, null, previewBus.evaluate(slots, engine));
      return (bundle.manifest.stage.field as { dancer?: unknown } | undefined)?.dancer
        ? applyDancerFields(scene, { time: performance.now() / 1000, aspect: 16 / 9, key: '_studioDraft' })
        : scene;
    }
    // A Dancer's field moves every frame: this frame's skeleton.
    if (bundle && (bundle.manifest.stage.field as { dancer?: unknown } | undefined)?.dancer) {
      return applyDancerFields(apparitionParams(bundle), { time: performance.now() / 1000, aspect: 16 / 9, key: '_studioDraft' });
    }
    const ink = bundle?.manifest.stage.inkPlate;
    if (!bundle || !ink?.music || typeof ink.sceneId !== 'string') return;
    return apparitionParams(bundle, null, null, specterAudioMotion({ shaderId: ink.sceneId }));
  }
  // Once a frame: the audition advances, the canvas's bus runs, and the
  // sparklines, living wires and range dots follow it (straight to the DOM).
  onMount(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      engine.params = Object.fromEntries((result.bundle?.manifest.controls ?? []).map((c) => [c.key, 'default' in c ? c.default : 0]));
      engine.frame();
      const mon = result.monitor;
      if (!mon || !canvas) return;
      liveValues = canvasBus.evaluate(mon.slots, engine);
      sparkAt = (sparkAt + 1) % 90;
      for (const slot of Object.values(mon.outputs)) {
        let h = sparkHistory.get(slot);
        if (!h) sparkHistory.set(slot, (h = new Float32Array(90)));
        h[sparkAt] = liveValues[slot];
      }
      for (const el of canvas.querySelectorAll<SVGPathElement>('path[data-live-slot]')) {
        const v = liveValues[Number(el.dataset.liveSlot)] ?? 0;
        const src = wireSource.get(el);
        const k = Math.max(0, Math.min(1, src ? (v - src[0]) / (src[1] - src[0] || 1) : v));
        el.style.opacity = String(0.45 + 0.55 * k);
        el.style.strokeWidth = String(1.6 + 2.6 * k);
      }
      for (const c of canvas.querySelectorAll<HTMLCanvasElement>('canvas[data-spark]')) drawSpark(c, c.dataset.spark!, mon.outputs);
      for (const d of document.querySelectorAll<HTMLElement>('[data-live-dot]')) {
        const v = liveValues[Number(d.dataset.liveDot)] ?? 0;
        const lo = Number(d.dataset.lo), hi = Number(d.dataset.hi);
        d.style.left = `calc(${Math.max(0, Math.min(100, ((v - lo) / (hi - lo || 1)) * 100))}% - 4px)`;
      }
    };
    loop();
    // AI control works on this document while it is open: each write is one undo step.
    const unlink = registerLiveStudio({
      get: () => clone(graph),
      set: (next, note) => {
        if (randomOpen) leaveRandom(true);
        choosing = false;
        edit(() => (graph = ensureWireIds(clone(next))));
        status = note;
      },
    });
    return () => {
      cancelAnimationFrame(raf);
      engine.stop();
      unlink();
    };
  });
  /** A living wire's own sweep, to scale its glow to 0..1. */
  const wireSource = new WeakMap<Element, [number, number]>();
  $effect(() => {
    void wires;
    void tick().then(() => {
      for (const el of canvas?.querySelectorAll<SVGPathElement>('path[data-live-slot]') ?? []) {
        const c = wires.find((x) => String(x.live) === el.dataset.liveSlot);
        const src = c && nodeById.get(c.w.from.node);
        const r = c?.w.range ?? (src && NODE_BY_TYPE.get(src.type)?.bus ? [Number(src.values.rangeMin ?? 0), Number(src.values.rangeMax ?? 1)] : undefined);
        if (r) wireSource.set(el, r as [number, number]);
      }
    });
  });
  function drawSpark(c: HTMLCanvasElement, nodeId: string, outputs: Record<string, number>) {
    const g = c.getContext('2d');
    if (!g) return;
    const n = nodeById.get(nodeId);
    const def = n && defOf(n);
    if (!def) return;
    const w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    const color = famColor(def.family);
    const ports = def.outputs.filter((o) => outputs[`${nodeId}:${o.key}`] !== undefined);
    // The wired outputs, or the first, drawn as lines; the first filled.
    const shown = ports.filter((o) => graph.wires.some((x) => x.from.node === nodeId && x.from.port === o.key));
    const list = (shown.length ? shown : ports.slice(0, 1)).slice(0, 3);
    const lo = Number(n!.values.rangeMin ?? 0), hi = Number(n!.values.rangeMax ?? 1);
    list.forEach((o, k) => {
      const hist = sparkHistory.get(outputs[`${nodeId}:${o.key}`]);
      if (!hist) return;
      g.beginPath();
      for (let i = 0; i < 90; i++) {
        const v = hist[(sparkAt + 1 + i) % 90];
        const y = h - 3 - Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * (h - 6);
        const x = (i / 89) * w;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.strokeStyle = color;
      g.globalAlpha = k === 0 ? 1 : 0.55;
      g.lineWidth = 3;
      g.stroke();
      if (k === 0) {
        g.lineTo(w, h);
        g.lineTo(0, h);
        g.closePath();
        g.globalAlpha = 0.14;
        g.fillStyle = color;
        g.fill();
      }
      g.globalAlpha = 1;
    });
  }
  const monitorLabel = $derived(`${preview.label} · rev ${revision}`);

  /** Wire the auditioned form into the Output (adding a neutral surface if none). */
  function connectAudition() {
    const form = autoForm;
    const port = form && defOf(form)?.outputs[0];
    if (!form || !port) return;
    edit(() => {
      let out = graph.nodes.find((n) => n.type === 'output');
      if (!out) {
        out = { id: newNodeId(graph, 'output'), type: 'output', x: form.x + 500, y: form.y, values: {} };
        graph.nodes.push(out);
      }
      const free = ['meshA', 'meshB'].find((k) => !wiredPin(out!.id, k)) ?? 'meshA';
      connect(graph, { from: { node: form.id, port: port.key }, to: { node: out.id, port: free } });
      const mat = free === 'meshA' ? 'materialA' : 'materialB';
      if (!wiredPin(out.id, mat)) {
        const def = NODE_BY_TYPE.get('pbrMetal')!;
        const id = newNodeId(graph, 'pbrMetal');
        graph.nodes.push({ id, type: 'pbrMetal', x: out.x - 250, y: out.y + 220, values: defaultValues(def) });
        connect(graph, { from: { node: id, port: 'out' }, to: { node: out.id, port: mat } });
      }
    });
  }

  // ── GPU cost: each block's measured milliseconds, while it plays on a layer ──
  let showCost = $state(false);
  let costs = $state<Map<string, number>>(new Map());
  let costBase: { frames: number; passes: Record<string, [number, number]> } | undefined;
  $effect(() => {
    if (!showCost) return;
    const unsub = nativeRendererRuntime.subscribe((s) => {
      const report = s.passTiming;
      if (!report) return;
      if (costBase && report.frames - costBase.frames >= 30) {
        costs = blockCosts(graph, costBase, report);
        costBase = report;
      } else if (!costBase) costBase = report;
    });
    return () => {
      unsub();
      costBase = undefined;
      costs = new Map();
    };
  });
  const costLevel = (ms: number) => (ms >= 2 ? 'hot' : ms >= 0.5 ? 'warm' : 'cool');

  // ── Live thumbnails: each picture-making block solo, rendered while the Studio is idle ──
  let thumbs = $state<Record<string, string>>({});
  const thumbKeys = new Map<string, string>();
  let thumbBusy = false;
  // Off by default: the thumbnails share the core's one private preview, which pauses while they render.
  let showThumbs = $state(false);
  let thumbing = $state(false);
  const THUMB_TYPES = new Set(['goo', 'particleField', 'matterSystem', 'clothSheet', 'sdfSurface', 'feedback', 'warp', 'customMagic', 'pbrMetal', 'surface']);
  async function refreshThumbs() {
    if (thumbBusy || closed || judging || !showThumbs) return;
    thumbBusy = true;
    thumbing = true;
    try {
      for (const n of graph.nodes) {
        if (closed || judging) break;
        const isForm = !!defOf(n)?.shape;
        if (!isForm && !THUMB_TYPES.has(n.type)) continue;
        const solo = soloBranch(graph, n.id);
        if (!solo) continue;
        const key = JSON.stringify(solo);
        if (thumbKeys.get(n.id) === key) continue;
        const r = compileGraph(solo);
        if (!r.bundle) continue;
        const v = await renderAndJudge(apparitionParams(r.bundle), () => closed || !!judging, { settle: 500, gap: 120, limit: 5000 }).catch(() => null);
        thumbKeys.set(n.id, key);
        if (v) thumbs = { ...thumbs, [n.id]: 'data:image/jpeg;base64,' + v.jpeg };
      }
    } finally {
      thumbBusy = false;
      thumbing = false;
    }
  }
  let thumbTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void revision;
    clearTimeout(thumbTimer);
    if (showThumbs) thumbTimer = setTimeout(() => void refreshThumbs(), 2500);
  });

  // Model layers this graph shows as Media forms: the sync sends their meshes so the preview can draw them.
  $effect(() => {
    const ids = graph.nodes.filter((n) => n.type === 'mediaForm' && n.values.kind === 'model').map((n) => findMediaLayer(String(n.values.source ?? ''), 'model')?.id).filter((x): x is string => !!x);
    setStudioMediaRefs(ids);
    return () => setStudioMediaRefs([]);
  });

  // ── Custom Magic code: the core's errors on the block's own lines ──────
  let fxProblems = $state<Record<string, Array<{ line: number; column: number; message: string }>>>({});
  let fxTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const blocks = graph.nodes.filter((n) => n.type === 'customMagic' && String(n.values.mode ?? 'fx') === 'fx').map((n) => [n.id, String(n.values.code ?? '')] as const);
    clearTimeout(fxTimer);
    fxTimer = setTimeout(async () => {
      const next: typeof fxProblems = {};
      for (const [id, code] of blocks) {
        const r = await checkFxInCore(code);
        next[id] = r && !r.ok ? r.diagnostics : [];
      }
      fxProblems = next;
    }, 250);
  });
  /** Problems in a Custom Magic code setting, numbered as the block shows its code. */
  function codeProblems(n: GraphNode, key: string) {
    if (key === 'code') return fxProblems[n.id] ?? [];
    const raw = coreDiag?.raw ?? [];
    const file = key === 'sdfCode' ? result.files?.field : result.files?.mesh;
    const fname = key === 'sdfCode' ? 'field.wgsl' : 'mesh.wgsl';
    const marker = key === 'sdfCode' ? `fn sdf_${n.id.replace(/[^A-Za-z0-9]/g, '_')}(` : 'fn surface0(';
    const at = file ? file.split('\n').findIndex((l) => l.startsWith(marker)) : -1;
    if (at < 0) return raw.filter((d) => d.file === fname && !d.line).map((d) => ({ line: 0, column: 0, message: d.message }));
    // The block's code starts after the slider lines it is given.
    const start = at + 1 + (key === 'sdfCode' ? 2 : 1);
    return raw.filter((d) => d.file === fname).map((d) => ({ line: d.line ? Math.max(1, d.line - start) : 0, column: d.column, message: d.message }));
  }

  // ── Graph view ───────────────────────────────────────────────────────

  const famColor = (f: Family) => { const c = familyCategory(f); return c ? CATEGORY_COLORS[c] : 'var(--ga-ink-0)'; };
  const NODE_W = CARD_W;
  // Hide unused controls when switching editions, while leaving existing
  // wires visible so the artist can detach or restore them.
  const defOf = (n: GraphNode): NodeDef | undefined => {
    const def = nodeDef(n);
    if (!inkScene || !def || (def.family !== 'ink' && def.type !== 'output')) return def;
    const connected = (key: string) => graph.wires.some(w => w.to.node === n.id && w.to.port === key);
    const inputs = def.inputs.filter(p => connected(p.key) || p.key === 'ink' ||
      NODE_BY_TYPE.get(p.key)?.params.some(setting => inkSettings.has(setting.key)));
    const params = def.params.filter(p => p.key === 'sceneId' || inkSettings.has(p.key) || connected(p.key))
      .map(p => ({ ...p, label: inkSettings.get(p.key)?.label ?? p.label }));
    return { ...def, inputs, params };
  };
  const nodeById = $derived(new Map(graph.nodes.map((n) => [n.id, n])));
  $effect(() => {
    if (selected && !picked.includes(selected)) picked = [selected];
  });
  $effect(() => {
    if (picked.some((id) => !nodeById.has(id))) picked = picked.filter((id) => nodeById.has(id));
  });
  $effect(() => {
    if (selected && !nodeById.has(selected)) selected = null;
    if (selectedWire && !graph.wires.some((w) => w.id === selectedWire)) selectedWire = null;
  });

  function outPoint(n: GraphNode, port: string) {
    return pinPoint(defOf(n), n, graph.wires, 'out', port);
  }
  function inPoint(n: GraphNode, port: string) {
    return pinPoint(defOf(n), n, graph.wires, 'in', port, dragFits);
  }
  const heightOf = (n: GraphNode) => (syncThumbed(), cardHeight(defOf(n), n, graph.wires, dragFits));
  /** A point along a wire (t from its output end): the cable's × sits near its input, clear of a second click. */
  const bezierAt = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    const u = 1 - t;
    const x = u * u * u * a.x + 3 * u * u * t * (a.x + dx) + 3 * u * t * t * (b.x - dx) + t * t * t * b.x;
    const y = u * u * u * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * b.y;
    return { x, y };
  };
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  const wireType = (w: GraphWire): PortType => {
    const from = nodeById.get(w.from.node);
    if (from?.type === 'reroute') return rerouteType(from);
    return defOf(from!)?.outputs.find((p) => p.key === w.from.port)?.type ?? 'scalar';
  };
  /** A reroute dot carries whatever runs into it. */
  function rerouteType(n: GraphNode, depth = 0): PortType {
    const up = graph.wires.find((w) => w.to.node === n.id);
    const from = up && nodeById.get(up.from.node);
    if (!up || !from || depth > 32) return 'any';
    return from.type === 'reroute' ? rerouteType(from, depth + 1) : (defOf(from)?.outputs.find((p) => p.key === up.from.port)?.type ?? 'any');
  }
  /** Cards grow by a thumbnail once one exists: the pin positions follow. */
  function syncThumbed() {
    thumbed.clear();
    if (showThumbs) for (const id of Object.keys(thumbs)) thumbed.add(id);
  }
  const wires = $derived(
    (syncThumbed(), graph.wires).flatMap((w) => {
      const a = nodeById.get(w.from.node);
      const b = nodeById.get(w.to.node);
      if (!a || !b || !w.id) return [];
      const p = outPoint(a, w.from.port);
      const q = inPoint(b, w.to.port);
      const live = result.monitor?.wires[w.id];
      return [{ w, id: w.id, d: curve(p, q), p, q, type: a.type === 'reroute' ? rerouteType(a) : wireType(w), live }];
    }),
  );
  /** While tracing (a selection or a drag), paths not touching it fade. */
  const traced = $derived.by(() => {
    const focus = wireDrag?.end.node ?? selected;
    if (!focus) return null;
    const keep = new Set([focus]);
    for (const id of keep) for (const w of graph.wires) if (w.to.node === id) keep.add(w.from.node);
    const down = new Set([focus]);
    for (const id of down) for (const w of graph.wires) if (w.from.node === id) down.add(w.to.node);
    return new Set([...keep, ...down]);
  });
  const wiredPin = (node: string, port: string) => graph.wires.find((w) => w.to.node === node && w.to.port === port);

  // ── Gestures ─────────────────────────────────────────────────────────
  type DragEnd = 'from' | 'to';
  interface WireDrag {
    /** Which end stays put; the other follows the pointer. */
    fixed: DragEnd;
    end: WireEnd;
    type: PortType;
    x: number;
    y: number;
    moving: string | null;
    hover: { node: string; port: string; ok: boolean; replace: boolean } | null;
  }
  let wireDrag = $state<WireDrag | null>(null);
  /** While a wire is dragged from an output: the inputs it could plug into show on every card. */
  const dragFits = $derived(wireDrag && wireDrag.fixed === 'from' ? (p: { type: PortType }) => compatible(wireDrag!.type, p.type) : undefined);
  let nodeDrag: { id: string; sx: number; sy: number; ox: number; oy: number; split: string | null; others: Array<{ n: GraphNode; ox: number; oy: number }> } | null = null;
  /** Every selected block (box select, shift-click); `selected` is the one the inspector shows. */
  let picked = $state<string[]>([]);
  let marquee = $state<{ a: { x: number; y: number }; b: { x: number; y: number }; add: boolean } | null>(null);
  let frameDrag: { id: string; sx: number; sy: number; ox: number; oy: number; nodes: Array<{ n: GraphNode; ox: number; oy: number }> } | null = null;
  let spaceHeld = false;
  let lastWireTap = { id: '', at: 0 };
  let clip: Clip | null = null;
  /** A wire dropped on a block's body: which of its settings to drive. */
  let targetMenu = $state<{ x: number; y: number; node: string; from: WireEnd; query: string } | null>(null);
  let splitWire = $state<string | null>(null);
  // `deselect`: a plain left press on empty canvas; it clears the selection if it ends without moving.
  let panDrag: { sx: number; sy: number; ox: number; oy: number; deselect?: boolean } | null = null;
  let tray = $state<{ x: number; y: number; drag: WireDrag | null; query: string; at: { x: number; y: number } } | null>(null);
  let pinMenu = $state<{ x: number; y: number; node: string; port: string } | null>(null);
  let nudging = false;

  function cancelGestures() {
    wireDrag = null;
    nodeDrag = null;
    panDrag = null;
    splitWire = null;
    tray = null;
    pinMenu = null;
    marquee = null;
    frameDrag = null;
    targetMenu = null;
    const before = history.cancel();
    if (before !== null && before !== JSON.stringify(graph)) graph = JSON.parse(before);
  }

  function toGraph(e: { clientX: number; clientY: number }) {
    const rect = canvas!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom };
  }
  function toCanvas(e: { clientX: number; clientY: number }) {
    const rect = canvas!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function capture(e: PointerEvent) {
    try {
      canvas?.setPointerCapture(e.pointerId);
    } catch {
      /* not capturable (synthetic) */
    }
  }

  function canvasDown(e: PointerEvent) {
    tray = null;
    pinMenu = null;
    targetMenu = null;
    const hit = e.target as HTMLElement;
    // Panels over the canvas keep their own clicks: capturing here would swallow them.
    if (hit.closest('.chooser, .pop, .picker, .minimap, .ctools')) return;
    if (hit.closest('.node, .hit, .handle, .inline-x, .fhead')) return;
    // A plain drag on empty canvas moves the view (as do middle/right drag, Space and Alt).
    // Shift-drag or ⌘/Ctrl-drag selects with a box; Shift adds to the selection.
    const boxSelect = e.button === 0 && (e.shiftKey || e.metaKey || e.ctrlKey) && !spaceHeld && !e.altKey;
    if (!boxSelect) {
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      e.preventDefault();
      panDrag = { sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, deselect: e.button === 0 && !spaceHeld && !e.altKey };
      capture(e);
      return;
    }
    if (!e.shiftKey) {
      selected = null;
      picked = [];
    }
    selectedWire = null;
    const p = toGraph(e);
    marquee = { a: p, b: p, add: e.shiftKey };
    capture(e);
  }
  function nodeDown(e: PointerEvent, n: GraphNode) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.port, .qi')) return;
    e.stopPropagation();
    tray = null;
    targetMenu = null;
    selectedWire = null;
    if (e.shiftKey) {
      picked = picked.includes(n.id) ? picked.filter((x) => x !== n.id) : [...picked, n.id];
      selected = picked.includes(n.id) ? n.id : (picked[0] ?? null);
      return;
    }
    if (!picked.includes(n.id)) picked = [n.id];
    selected = n.id;
    begin('drag:' + n.id);
    const others = picked.filter((id) => id !== n.id).map((id) => nodeById.get(id)).filter(Boolean).map((m) => ({ n: m!, ox: m!.x, oy: m!.y }));
    nodeDrag = { id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, split: null, others };
    capture(e);
  }
  function frameDown(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const f = graph.frames?.find((x) => x.id === id);
    if (!f) return;
    begin('frame:' + id);
    frameDrag = { id, sx: e.clientX, sy: e.clientY, ox: f.x, oy: f.y, nodes: inFrame(graph, f).map((nid) => nodeById.get(nid)!).filter(Boolean).map((n) => ({ n, ox: n.x, oy: n.y })) };
    picked = frameDrag.nodes.map((x) => x.n.id);
    capture(e);
  }
  function startWire(e: PointerEvent, d: Omit<WireDrag, 'x' | 'y' | 'hover'>) {
    e.stopPropagation();
    e.preventDefault();
    tray = null;
    pinMenu = null;
    const p = toGraph(e);
    wireDrag = { ...d, x: p.x, y: p.y, hover: null };
    capture(e);
  }
  function outDown(e: PointerEvent, n: GraphNode, port: string, type: PortType) {
    if (e.button !== 0) return;
    startWire(e, { fixed: 'from', end: { node: n.id, port }, type, moving: null });
  }
  /** An input: empty starts a cable toward an output; filled moves its incoming cable. */
  function inDown(e: PointerEvent, n: GraphNode, port: string, type: PortType) {
    if (e.button !== 0) return;
    const into = graph.wires.filter((w) => w.to.node === n.id && w.to.port === port);
    if (!into.length) return startWire(e, { fixed: 'to', end: { node: n.id, port }, type, moving: null });
    const w = into.find((x) => x.id === selectedWire) ?? (into.length === 1 ? into[0] : null);
    if (!w) {
      e.stopPropagation();
      const c = toCanvas(e);
      pinMenu = { x: c.x, y: c.y, node: n.id, port };
      return;
    }
    selectedWire = w.id!;
    selected = null;
    startWire(e, { fixed: 'from', end: w.from, type: wireType(w), moving: w.id! });
  }
  /** Either end of the selected cable: reroute only that branch. */
  function handleDown(e: PointerEvent, w: GraphWire, which: DragEnd) {
    if (e.button !== 0) return;
    if (which === 'to') startWire(e, { fixed: 'from', end: w.from, type: wireType(w), moving: w.id! });
    else {
      const pin = inputPins(defOf(nodeById.get(w.to.node)!)!).find((p) => p.key === w.to.port);
      startWire(e, { fixed: 'to', end: w.to, type: pin?.type ?? wireType(w), moving: w.id! });
    }
  }

  function hoverAt(e: PointerEvent) {
    const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>(
      '[data-port-node]',
    );
    if (!el || !wireDrag) return null;
    const node = el.dataset.portNode!;
    const port = el.dataset.port!;
    const side = el.dataset.side as DragEnd;
    // A drag holding the `from` end drops on inputs, and vice versa.
    if ((wireDrag.fixed === 'from') !== (side === 'to')) return null;
    const type = el.dataset.type as PortType;
    const ok = wireDrag.fixed === 'from' ? compatible(wireDrag.type, type) : compatible(type, wireDrag.type);
    const def = defOf(nodeById.get(node)!);
    const multi = side === 'to' && !!def && !!inputPins(def).find((p) => p.key === port)?.multi;
    const replace = side === 'to' && !multi && graph.wires.some((w) => w.to.node === node && w.to.port === port && w.id !== wireDrag!.moving);
    return { node, port, ok, replace };
  }

  function move(e: PointerEvent) {
    if (divider) {
      rightWidth = Math.min(Math.max(640, Math.round(innerWidth * 0.4)), Math.max(300, divider.w - (e.clientX - divider.sx)));
      return;
    }
    if (canvas) pointer = toGraph(e);
    if (wireDrag) {
      const p = toGraph(e);
      wireDrag = { ...wireDrag, x: p.x, y: p.y, hover: hoverAt(e) };
      return;
    }
    if (panDrag) {
      pan = { x: panDrag.ox + e.clientX - panDrag.sx, y: panDrag.oy + e.clientY - panDrag.sy };
      return;
    }
    if (marquee) {
      marquee = { ...marquee, b: toGraph(e) };
      return;
    }
    if (frameDrag) {
      const f = graph.frames?.find((x) => x.id === frameDrag!.id);
      const dx = (e.clientX - frameDrag.sx) / zoom, dy = (e.clientY - frameDrag.sy) / zoom;
      if (f) Object.assign(f, { x: Math.round(frameDrag.ox + dx), y: Math.round(frameDrag.oy + dy) });
      for (const o of frameDrag.nodes) Object.assign(o.n, { x: Math.round(o.ox + dx), y: Math.round(o.oy + dy) });
      return;
    }
    if (nodeDrag) {
      const n = nodeById.get(nodeDrag.id);
      if (!n) return;
      const dx = (e.clientX - nodeDrag.sx) / zoom, dy = (e.clientY - nodeDrag.sy) / zoom;
      n.x = Math.round(nodeDrag.ox + dx);
      n.y = Math.round(nodeDrag.oy + dy);
      for (const o of nodeDrag.others) Object.assign(o.n, { x: Math.round(o.ox + dx), y: Math.round(o.oy + dy) });
      splitWire = !nodeDrag.others.length && splittable(n) ? wireUnder(e) : null;
    }
  }

  /** A loose node with a matching input and output can drop onto a cable. */
  function splittable(n: GraphNode) {
    const def = defOf(n);
    return !!def && def.outputs.length > 0 && inputPins(def).length > 0 && !graph.wires.some((w) => w.from.node === n.id || w.to.node === n.id);
  }
  function wireUnder(e: PointerEvent): string | null {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const id = (el as HTMLElement).dataset?.wire;
      if (id) {
        const w = graph.wires.find((x) => x.id === id);
        const n = nodeDrag && nodeById.get(nodeDrag.id);
        const def = n && defOf(n);
        if (!w || !def) return null;
        const t = wireType(w);
        const into = inputPins(def).find((p) => compatible(t, p.type));
        const toPin = inputPins(defOf(nodeById.get(w.to.node)!)!).find((p) => p.key === w.to.port);
        return into && toPin && def.outputs.some((o) => compatible(o.type, toPin.type)) ? id : null;
      }
    }
    return null;
  }

  function up(e: PointerEvent) {
    divider = null;
    if (marquee) {
      const m = marquee;
      marquee = null;
      if (Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) > 4) {
        const ids = inBox(graph, m.a, m.b, heightOf);
        picked = m.add ? [...new Set([...picked, ...ids])] : ids;
        selected = picked.length === 1 ? picked[0] : (picked[0] ?? null);
      }
    }
    if (frameDrag) {
      frameDrag = null;
      end();
    }
    if (wireDrag) {
      const d = wireDrag;
      wireDrag = null;
      const h = hoverAt(e);
      const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      // Drag-to-slider: a signal wire dropped on a setting in the inspector drives it.
      const slider = !h && d.fixed === 'from' && d.type === 'scalar' ? under?.closest<HTMLElement>('[data-param]') : null;
      const card = !h && d.fixed === 'from' && !slider ? under?.closest<HTMLElement>('[data-node]') : null;
      if (slider && selectedNode) {
        driveSetting(d.end, selectedNode.id, slider.dataset.param!);
      } else if (card && card.dataset.node !== d.end.node) {
        const c = toCanvas(e);
        targetMenu = { x: Math.min(c.x, (canvas?.clientWidth ?? 800) - 270), y: Math.min(c.y, (canvas?.clientHeight ?? 600) - 360), node: card.dataset.node!, from: d.end, query: '' };
        void tick().then(() => canvas?.querySelector<HTMLInputElement>('.tmenu input')?.focus());
      } else if (h?.ok) {
        const wire =
          d.fixed === 'from'
            ? { from: d.end, to: { node: h.node, port: h.port } }
            : { from: { node: h.node, port: h.port }, to: d.end };
        let ok = false;
        edit(() => (ok = connect(graph, d.moving ? { ...wire, id: d.moving } : wire, d.moving ?? -1)));
        status = ok ? '' : 'That would make a loop or repeat an existing cable.';
        if (ok && d.moving) selectedWire = d.moving;
      } else if (h && !h.ok) {
        status = 'Those pins carry different kinds of data.';
      } else if ((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('.canvas')) {
        const c = toCanvas(e);
        tray = { x: c.x, y: c.y, drag: d, query: '', at: toGraph(e) };
      }
    }
    if (nodeDrag) {
      const id = nodeDrag.id;
      if (splitWire) split(id, splitWire);
      nodeDrag = null;
      splitWire = null;
      end();
    }
    // A plain click on empty canvas (no drag) still clears the selection.
    if (panDrag?.deselect && Math.hypot(e.clientX - panDrag.sx, e.clientY - panDrag.sy) < 4) {
      selected = null;
      picked = [];
      selectedWire = null;
    }
    panDrag = null;
    if (history.gesture?.startsWith('scrub:')) end();
  }

  /** A Sound & Motion output: its own sweep on the setting (from the setting's value, up 40% of its range). */
  function defaultRange(from: WireEnd, node: GraphNode, key: string): [number, number] | undefined {
    if (!NODE_BY_TYPE.get(nodeById.get(from.node)?.type ?? '')?.bus) return undefined;
    const p = defOf(node)?.params.find((x) => x.key === key);
    if (!p || p.min === undefined || p.max === undefined) return undefined;
    const v = Math.min(p.max, Math.max(p.min, Number(node.values[key] ?? p.default)));
    const span = p.max - p.min;
    const hi = Math.min(p.max, v + span * 0.4);
    const lo = hi - v < span * 0.05 ? Math.max(p.min, v - span * 0.4) : v;
    const round = (x: number) => Math.round(x * 1000) / 1000;
    return [round(lo), round(hi)];
  }
  /** Wire `from` into setting `key` of `nodeId` (drag-to-slider, the setting picker). */
  function driveSetting(from: WireEnd, nodeId: string, key: string) {
    const node = nodeById.get(nodeId);
    if (!node) return;
    let ok = false;
    edit(() => {
      ok = connect(graph, { from, to: { node: nodeId, port: key } });
      const range = defaultRange(from, node, key);
      const w = graph.wires.find((x) => x.to.node === nodeId && x.to.port === key && x.from.node === from.node);
      if (ok && w && range) w.range = range;
    });
    status = ok ? `${defOf(nodeById.get(from.node)!)?.label} now drives ${defOf(node)?.params.find((p) => p.key === key)?.label ?? key}.` : 'That setting cannot follow this signal, or it would make a loop.';
  }
  /** The settings and inputs of a block a wire of `type` can drive. */
  function settingTargets(nodeId: string, type: PortType) {
    const n = nodeById.get(nodeId);
    const def = n && defOf(n);
    return def ? inputPins(def).filter((p) => compatible(type, p.type)) : [];
  }
  function toggle(n: GraphNode, key: 'bypass' | 'expanded') {
    edit(() => {
      if (n[key]) delete n[key];
      else n[key] = true;
    });
  }
  function soloNode(n: GraphNode) {
    selected = n.id;
    picked = [n.id];
    view = view === 'solo' && selected === n.id ? 'result' : 'solo';
  }
  /** Double-click a wire: a reroute dot there, to bend it. */
  function insertReroute(wid: string, e: MouseEvent) {
    const w = graph.wires.find((x) => x.id === wid);
    if (!w) return;
    const at = toGraph(e);
    edit(() => {
      const id = newNodeId(graph, 'reroute');
      graph.nodes.push({ id, type: 'reroute', x: Math.round(at.x - 6), y: Math.round(at.y - 6), values: {} });
      graph.wires = graph.wires.filter((x) => x.id !== wid);
      connect(graph, { from: w.from, to: { node: id, port: 'in' } });
      connect(graph, { ...w, from: { node: id, port: 'out' } });
    });
  }
  function tidy() {
    edit(() => autoTidy(graph, heightOf));
    void tick().then(fit);
  }
  /** A labelled frame around the selected blocks. */
  function frameSelection() {
    const nodes = (picked.length ? picked : selected ? [selected] : []).map((id) => nodeById.get(id)!).filter(Boolean);
    if (!nodes.length) return void (status = 'Select some blocks to frame.');
    edit(() => {
      graph.frames = [...(graph.frames ?? []), { id: `f${Date.now().toString(36)}`, label: 'Section', ...frameAround(nodes, heightOf) }];
    });
  }
  function renameFrame(id: string, label: string) {
    edit(() => {
      const f = graph.frames?.find((x) => x.id === id);
      if (f) f.label = label.trim().slice(0, 40) || 'Section';
    });
  }
  function removeFrame(id: string) {
    edit(() => {
      graph.frames = graph.frames?.filter((x) => x.id !== id);
      if (!graph.frames?.length) delete graph.frames;
    });
  }
  function copy() {
    const c = copySelection(graph, picked.length ? picked : selected ? [selected] : []);
    if (!c) return false;
    clip = c;
    void navigator.clipboard?.writeText(clipText(c)).catch(() => {});
    status = `Copied ${c.nodes.length} block${c.nodes.length === 1 ? '' : 's'}.`;
    return true;
  }
  async function paste(at = pointer) {
    const text = await navigator.clipboard?.readText().catch(() => '');
    const c = (text && parseClip(text)) || clip;
    if (!c) return;
    edit(() => {
      picked = pasteClip(graph, c, at);
      selected = picked[0] ?? null;
    });
  }
  function duplicate() {
    const c = copySelection(graph, picked.length ? picked : selected ? [selected] : []);
    if (!c) return;
    const x = Math.min(...c.nodes.map((n) => n.x)) + 40, y = Math.min(...c.nodes.map((n) => n.y)) + 40;
    edit(() => {
      picked = pasteClip(graph, c, { x, y });
      selected = picked[0] ?? null;
    });
  }

  /** Drag either end of a wire's sweep on the inspector's track. */
  function rangeDown(e: PointerEvent, w: GraphWire, r: [number, number], lo: number, hi: number, stepSize: number) {
    e.preventDefault();
    const track = e.currentTarget as HTMLElement;
    const rect = track.getBoundingClientRect();
    const at = (x: number) => {
      const v = lo + ((x - rect.left) / rect.width) * (hi - lo);
      return Math.min(hi, Math.max(lo, Math.round(v / stepSize) * stepSize));
    };
    const v0 = at(e.clientX);
    const end = Math.abs(v0 - r[0]) <= Math.abs(v0 - r[1]) ? 0 : 1;
    const live = graph.wires.find((x) => x.id === w.id);
    if (!live) return;
    begin('range:' + w.id);
    const set = (x: number) => {
      const next: [number, number] = [...(live.range ?? r)] as [number, number];
      next[end] = Math.round(at(x) * 1000) / 1000;
      live.range = next;
    };
    set(e.clientX);
    const moveFn = (ev: PointerEvent) => set(ev.clientX);
    const upFn = () => {
      window.removeEventListener('pointermove', moveFn);
      window.removeEventListener('pointerup', upFn);
      history.end(JSON.stringify(graph));
      syncHistory();
    };
    window.addEventListener('pointermove', moveFn);
    window.addEventListener('pointerup', upFn);
  }

  /** Insert node `id` into cable `wid`, both edges in one step (inside the drag's history entry). */
  function split(id: string, wid: string) {
    const w = graph.wires.find((x) => x.id === wid);
    const def = defOf(nodeById.get(id)!);
    if (!w || !def) return;
    const t = wireType(w);
    const into = inputPins(def).find((p) => compatible(t, p.type))!;
    const out = def.outputs[0];
    const next = clone(graph);
    next.wires = next.wires.filter((x) => x.id !== wid);
    if (connect(next, { from: w.from, to: { node: id, port: into.key } }) && connect(next, { id: wid, from: { node: id, port: out.key }, to: w.to }))
      graph = next;
    else status = 'That cable cannot pass through this node.';
  }

  function wheel(e: WheelEvent) {
    if (choosing) return;
    e.preventDefault();
    const rect = canvas!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const next = Math.min(2, Math.max(0.25, zoom * Math.exp(-e.deltaY * 0.0015)));
    pan = { x: mx - ((mx - pan.x) * next) / zoom, y: my - ((my - pan.y) * next) / zoom };
    zoom = next;
  }

  // ── Insert tray (drop in empty space, Tab, double-click) ──────────────
  function trayChoices(t: NonNullable<typeof tray>) {
    const d = t.drag;
    const fits = (def: NodeDef) => {
      if (def.type === 'output' && graph.nodes.some((n) => n.type === 'output')) return false;
      if (!d) return true;
      return d.fixed === 'from'
        ? inputPins(def).some((p) => compatible(d.type, p.type)) && def.outputs.length > 0
        : def.outputs.some((p) => compatible(p.type, d.type));
    };
    const rank = (def: NodeDef) => (d && d.fixed === 'from' && ['geo', 'strands', 'blocks'].includes(d.type) ? (def.family === 'deform' ? 0 : 1) : 0);
    return NODE_DEFS.filter((def) => def.type !== 'reroute' && def.type !== SUB_BLOCK && fits(def)).sort((a, b) => rank(a) - rank(b));
  }
  function placeNode(def: NodeDef, at: { x: number; y: number }) {
    // A saved sub-block from My blocks.
    const mine = def.type.startsWith('my:') ? myBlocks.find((b) => 'my:' + b.name === def.type) : undefined;
    const type = mine ? SUB_BLOCK : def.type;
    const id = newNodeId(graph, type);
    graph.nodes.push({ id, type, x: Math.round(at.x), y: Math.round(at.y - 20), values: mine ? { title: mine.name, inner: mine.inner } : defaultValues(def) });
    return id;
  }
  // ── Sub-blocks ──
  let myBlocks = $state(savedSubBlocks());
  const myBlockDefs = $derived(myBlocks.map((b): NodeDef => ({ type: 'my:' + b.name, label: b.name, family: 'custom', description: 'One of My blocks (a saved sub-block).', inputs: [], outputs: [], params: [] })));
  function group() {
    const ids = picked.length ? picked : [];
    if (ids.length < 2) return void (status = 'Select two or more blocks to fold into a sub-block.');
    let id: string | null = null;
    edit(() => (id = groupBlocks(graph, ids)));
    if (id) {
      selected = id;
      picked = [id];
      status = 'Folded into a sub-block. ⇧⌘G unfolds it.';
    }
  }
  function ungroup(id = selected) {
    const n = id ? nodeById.get(id) : undefined;
    if (n?.type !== SUB_BLOCK) return;
    let ids: string[] = [];
    edit(() => (ids = ungroupBlock(graph, n.id)));
    picked = ids;
    selected = ids[0] ?? null;
  }
  function chooseTray(def: NodeDef) {
    const t = tray;
    tray = null;
    if (!t) return;
    edit(() => {
      const id = placeNode(def, t.at);
      selected = id;
      const d = t.drag;
      if (!d) return;
      const pinIn = inputPins(def).find((p) => compatible(d.type, p.type));
      const pinOut = def.outputs.find((p) => compatible(p.type, d.type));
      if (d.fixed === 'from' && pinIn) {
        const moving = d.moving ? graph.wires.find((w) => w.id === d.moving) : undefined;
        connect(graph, { from: d.end, to: { node: id, port: pinIn.key } });
        // Rerouting into a new node: it takes the old destination too, when it can.
        if (moving && def.outputs[0]) {
          if (!connect(graph, { id: moving.id, from: { node: id, port: def.outputs[0].key }, to: moving.to }, moving.id))
            graph.wires = graph.wires.filter((w) => w.id !== moving.id);
        }
      } else if (d.fixed === 'to' && pinOut) {
        connect(graph, { from: { node: id, port: pinOut.key }, to: d.end }, d.moving ?? -1);
      }
      selected = id;
    });
  }
  function disconnect(wid: string | null) {
    tray = null;
    if (!wid) return;
    edit(() => (graph.wires = graph.wires.filter((w) => w.id !== wid)));
    selectedWire = null;
  }
  function openSearch() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    tray = {
      x: Math.min(rect.width - 260, Math.max(8, pointer.x * zoom + pan.x)),
      y: Math.min(rect.height - 240, Math.max(8, pointer.y * zoom + pan.y)),
      drag: null,
      query: '',
      at: { ...pointer },
    };
  }

  function addFromLibrary(def: NodeDef) {
    const rect = canvas?.getBoundingClientRect();
    const at = rect
      ? { x: (rect.width / 2 - pan.x) / zoom - NODE_W / 2, y: (rect.height / 2 - pan.y) / zoom }
      : { x: 200, y: 200 };
    edit(() => (selected = placeNode(def, at)));
  }

  function removeSelected() {
    if (selectedWire) return disconnect(selectedWire);
    const ids = new Set(picked.length ? picked : selected ? [selected] : []);
    if (!ids.size) return;
    edit(() => {
      // Deleting a reroute dot joins its wire back up.
      for (const id of ids) {
        const n = nodeById.get(id);
        if (n?.type !== 'reroute') continue;
        const up = graph.wires.find((w) => w.to.node === id);
        const downs = graph.wires.filter((w) => w.from.node === id);
        if (up) for (const d of downs) graph.wires.push({ ...d, from: up.from });
      }
      graph.nodes = graph.nodes.filter((n) => !ids.has(n.id));
      graph.wires = graph.wires.filter((w) => !ids.has(w.from.node) && !ids.has(w.to.node));
    });
    selected = null;
    picked = [];
  }

  function frame(ids: string[] | null) {
    if (!canvas) return;
    const list = ids ? graph.nodes.filter((n) => ids.includes(n.id)) : graph.nodes;
    if (!list.length) return;
    const rect = canvas.getBoundingClientRect();
    const xs = list.map((n) => n.x);
    const ys = list.map((n) => n.y);
    const w = Math.max(...xs) + NODE_W - Math.min(...xs);
    const h = Math.max(...list.map((n) => n.y + heightOf(n))) - Math.min(...ys);
    zoom = Math.min(1.1, Math.max(0.3, Math.min(rect.width / (w + 80), rect.height / (h + 80))));
    pan = {
      x: rect.width / 2 - (Math.min(...xs) + w / 2) * zoom,
      y: rect.height / 2 - (Math.min(...ys) + h / 2) * zoom,
    };
  }
  const fit = () => frame(null);

  function key(e: KeyboardEvent) {
    const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // The active gesture first, then menus, then the chooser, then the Studio.
      if (wireDrag || nodeDrag || panDrag || marquee || frameDrag || history.gesture) return cancelGestures();
      if (tray || pinMenu || targetMenu) return void ((tray = null), (pinMenu = null), (targetMenu = null));
      if (randomOpen) return leaveRandom(false);
      if (typing) return (e.target as HTMLElement).blur();
      if (choosing) return void (choosing = false);
      return close();
    }
    // ⌃⌘F: the Studio full screen (the whole display), and back.
    if (e.ctrlKey && e.metaKey && e.code === 'KeyF') {
      e.preventDefault();
      return toggleFullScreen();
    }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      return redo();
    }
    if (mod && e.key.toLowerCase() === 'c') {
      if (copy()) e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      return void paste();
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      return duplicate();
    }
    if (mod && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      return e.shiftKey ? ungroup() : group();
    }
    if (mod && e.key.toLowerCase() === 'a' && !choosing) {
      e.preventDefault();
      picked = graph.nodes.map((n) => n.id);
      return;
    }
    if (mod) return;
    if (e.key === ' ') {
      spaceHeld = true;
      e.preventDefault();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return removeSelected();
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      return openSearch();
    }
    if (e.key === 'f' || e.key === 'F') return e.shiftKey ? fit() : frame(selected ? [selected] : null);
    if (selected && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const n = nodeById.get(selected);
      if (!n) return;
      if (!nudging) begin('nudge:' + n.id);
      nudging = true;
      const step = e.shiftKey ? 50 : 10;
      const all = new Set([n.id, ...picked]);
      for (const id of all) {
        const m = nodeById.get(id);
        if (!m) continue;
        if (e.key === 'ArrowLeft') m.x -= step;
        if (e.key === 'ArrowRight') m.x += step;
        if (e.key === 'ArrowUp') m.y -= step;
        if (e.key === 'ArrowDown') m.y += step;
      }
    }
  }
  function keyUp(e: KeyboardEvent) {
    if (e.key === ' ') spaceHeld = false;
    if (nudging && e.key.startsWith('Arrow')) {
      nudging = false;
      end();
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────
  const selectedNode = $derived(selected ? (nodeById.get(selected) ?? null) : null);
  let liquidTab = $state('Material');
  const liquidTabs = ['Material', 'Emitter', 'Emitter B', 'Emitter C', 'Fluid forces', 'Surface detail'];
  function liquidGroup(key: string) {
    if (['stageCollision', 'floor', 'pour'].includes(key)) return 'Emitter';
    if (key === 'liquidSurface') return 'Surface detail';
    return POUR_SETTINGS.some(([k]) => k === key) ? pourGroup(key) : 'Material';
  }
  const selectedDef = $derived(selectedNode ? (defOf(selectedNode) ?? null) : null);
  const choices = $derived(suggestions(graph, selectedNode, selectedWire));
  /** Layer control preferences on a setting: pin, hide, or a label. */
  function controlPreference(n: GraphNode, key: string, mode: string, label?: string) {
    edit(() => {
      const prev = n.layerControls?.[key];
      const next = {
        mode: mode === 'hide' || mode === 'pin' ? (mode as 'hide' | 'pin') : undefined,
        label: label === undefined ? prev?.label : label.trim() || undefined,
      };
      n.layerControls = { ...n.layerControls, [key]: next };
      if (!next.mode && !next.label) delete n.layerControls[key];
      if (!Object.keys(n.layerControls).length) delete n.layerControls;
    });
  }
  // What Save publishes on the layer besides the Expose controls and pins.
  const autoPicks = $derived(autoControlPicks(graph));
  function setValue(n: GraphNode, p: ParamDef, value: ParamValue, gesture = false) {
    if (gesture) {
      begin('scrub:' + n.id + ':' + p.key);
      n.values[p.key] = value;
    } else edit(() => (n.values[p.key] = value));
  }
  const hex = (c: ParamValue) =>
    `#${(Array.isArray(c) ? c : [255, 255, 255]).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
  const rgb = (h: string): [number, number, number] =>
    [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  const shortValue = (v: ParamValue) =>
    (Array.isArray(v) ? '' : typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v)).slice(0, 10);

  // ── Random ───────────────────────────────────────────────────────────
  let randomOpen = $state(false);
  let rMode = $state<RandomMode>('surprise');
  let rIntensity = $state<Intensity>('low');
  let rSet = $state<RecipeSet>('specters');
  let rLocks = $state<Lock[]>([]);
  let rSeed = $state(0);
  let rTrail = $state<{ seed: number; graph: ApparitionGraph }[]>([]);
  let rAt = $state(-1);
  let rOriginal: string | null = null;
  let rWhy = $state('');
  let rollToken = 0;
  /** A typed seed replays exactly that draw; Roll shows a fresh random draw. */
  async function roll(seed?: number) {
    rOriginal ??= JSON.stringify(graph);
    const base: ApparitionGraph = JSON.parse(rOriginal);
    const media = availableMedia();
    const draw = (s: number) => randomize(base, { mode: rMode, seed: s, intensity: rIntensity, locks: rLocks, selection: rMode === 'mutate' ? selected : null, set: rSet, media });
    const token = ++rollToken;
    const live = () => token === rollToken;
    let chosen: { seed: number; graph: ApparitionGraph } | null = null;
    let reason = '';
    if (seed !== undefined) {
      const r = draw(seed);
      if (r.graph) chosen = { seed, graph: r.graph };
      else reason = r.reason ?? 'No candidate';
    } else {
      // One random draw, shown straight away (randomize itself retries until it compiles).
      const s = crypto.getRandomValues(new Uint32Array(1))[0];
      const r = draw(s);
      if (r.graph) chosen = { seed: s, graph: r.graph };
      else reason = r.reason ?? 'No candidate';
    }
    if (!live()) return;
    if (!chosen) {
      rWhy = reason;
      return;
    }
    rSeed = chosen.seed;
    rWhy = reason;
    rTrail = [...rTrail.slice(0, rAt + 1), { seed: chosen.seed, graph: chosen.graph }];
    rAt = rTrail.length - 1;
    graph = clone(chosen.graph);
  }
  function step(by: number) {
    const i = rAt + by;
    if (i < 0 || i >= rTrail.length) return;
    rAt = i;
    rSeed = rTrail[i].seed;
    graph = clone(rTrail[i].graph);
  }
  /** Keep commits the shown variation as one undo step; otherwise the original returns. */
  function leaveRandom(keep: boolean) {
    rollToken++;
    judging = '';
    if (rOriginal !== null) {
      if (keep) history.push(rOriginal, JSON.stringify(graph));
      else graph = JSON.parse(rOriginal);
      syncHistory();
    }
    rOriginal = null;
    rTrail = [];
    rAt = -1;
    randomOpen = false;
  }

  // ── Actions ──────────────────────────────────────────────────────────
  function useTemplate(t: (typeof GRAPH_TEMPLATES)[number] | null) {
    const next = t
      ? t.make()
      : (() => {
          const g = emptyGraph();
          g.nodes.push({ id: 'out', type: 'output', x: 700, y: 120, values: {} });
          return g;
        })();
    next.id = creationId(next.label, takenIds());
    openDocument(next);
  }
  function recover(d: StoredDraft) {
    openDocument(clone(d.graph), d.doc);
  }
  function discardDraft(d: StoredDraft) {
    dropDraft(d.doc);
    drafts = listDrafts();
  }

  /** The library card's picture: the monitor's frame of this draft, or one rendered for it now. */
  async function thumbnailFor(bundle: NonNullable<typeof result.bundle>): Promise<string | null> {
    const own = result.bundle ? JSON.stringify(apparitionParams(result.bundle)) : '';
    if (lastFrame && own && lastFrame.scene === own) return lastFrame.jpeg();
    judging = 'Taking a thumbnail';
    try {
      const v = await renderAndJudge(apparitionParams(bundle), () => closed, { settle: 1400, gap: 300 });
      return v ? 'data:image/jpeg;base64,' + v.jpeg : null;
    } finally {
      judging = '';
    }
  }

  async function publish(mode: 'layer' | 'stage' | 'save') {
    if (busy || !result.bundle) return;
    leaveRandom(true);
    const started = token();
    // Its key settings come through as layer controls (sliders and colours in the inspector).
    let draft: ApparitionGraph = autoControls(clone(graph));
    // A new creation every time: siblings keep their own immutable source.
    const id = creationId(graph.label || graph.id, takenIds());
    draft.id = id;
    let compiled = compileGraph(draft);
    if (!compiled.files || !compiled.bundle || compiled.issues.length) {
      // The controls never stand in the way of saving: fall back to the graph as drawn.
      draft = { ...clone(graph), id };
      compiled = compileGraph(draft);
    }
    if (!compiled.files || !compiled.bundle) return;
    const stageId = destination;
    if (mode === 'stage' && stageId && !editing) {
      const why = cannotAdd(destList, 'apparition:' + draft.id);
      if (why) {
        status = why + '. Save to the library or choose another Stage.';
        return;
      }
    }
    busy = true;
    try {
      const thumbnail = await thumbnailFor(compiled.bundle);
      const saved = await installBundle({ ...compiled.files, graph: JSON.stringify(draft), ...(thumbnail ? { thumbnail } : {}) }, { exclusive: true });
      if (!saved.id) {
        coreDiag = { token: started, issues: saved.issues.map(issueText) };
        status = 'The render core rejected this revision. Nothing was saved.';
        return;
      }
      // Closed or switched while checking: the library copy stays, layers are left alone.
      if (closed || docId !== started.doc) return;
      savedRevision = started.revision;
      dropDraft(started.doc);
      const shader = 'apparition:' + saved.id;
      if (mode === 'layer') {
        if (!playSystem(saved.id, draft.label, { newLayer: true })) throw Error('Saved, but the layer could not be created.');
        status = `Saved revision ${started.revision} and put it on a new layer.`;
      } else if (mode === 'stage') {
        if (editing) {
          if (!retargetInstance(stageId, target!.instance, target!.shader, shader))
            throw Error('The Stage object changed while saving. Saved to the library only.');
          return close();
        }
        if (!stageId || !stages.some((l) => l.id === stageId)) {
          const id = project.addLayer(draft.label + ' · Stage', 'apparition');
          if (!id) throw Error('Saved, but the Stage could not be created.');
          project.updateGPULayerContent(id, {
            shaderId: STAGE_SHADER_ID,
            params: {
              ...stageDef.defaultParams,
              stage0System: '',
              stage1System: '',
              ...writeInstances([{ id: 'obj-1', system: shader, label: draft.label, place: { position: [0, 0, 0], turn: 0, scale: 1 } }]),
            },
          });
          destination = id;
        } else {
          const r = addToStage(stageId, shader, { label: draft.label });
          if (!r.id) throw Error(`${r.reason}. Saved to the library only.`);
        }
        return close();
      } else status = `Saved revision ${started.revision} to the library as a new system.`;
    } catch (e) {
      status = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  let copilotPrompt = $state('');
  let copilotIssues = $state<string[]>([]);
  async function runCopilot() {
    const ai = aiSettings();
    if (!ai.ready) {
      status = 'Add a Claude or Gemini API key in Settings > AI to use the copilot.';
      return;
    }
    if (!copilotPrompt.trim() || busy) return;
    busy = true;
    copilotIssues = [];
    const started = token();
    const complete = async (system: string, prompt: string) =>
      (await completeWithAI({ ...ai, system, prompt, maxTokens: 16000 })).text;
    try {
      const out = await graphFromPrompt(copilotPrompt, complete, (p) => validateInCore(p, true), {
        current: graph,
        takenIds: takenIds(),
        onStatus: (m) => (status = m),
      });
      if (!current(started)) return void (status = 'The draft changed while the copilot worked; its graph was not applied.');
      if (out.graph && out.issues.length === 0) {
        edit(() => (graph = ensureWireIds(keepLayout(graph, out.graph!))));
        copilotPrompt = '';
        status = `Graph ready${out.attempts > 1 ? ` (fixed in ${out.attempts} tries)` : ''}.`;
      } else {
        copilotIssues = out.issues;
        status = "The copilot's graph did not pass its checks. The draft is unchanged.";
      }
    } catch (err) {
      status = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function close() {
    rollToken++;
    judging = '';
    closed = true;
    coreWork.cancel();
    clearTimeout(coreTimer);
    clearTimeout(draftTimer);
    if (revision > 1 && savedRevision !== revision && !choosing && JSON.stringify(graph) !== openedSnap)
      storeDraft({ doc: docId, revision, savedAt: Date.now(), graph: clone(graph), target });
    studioTarget.set(null);
  }
  onDestroy(() => {
    closed = true;
    coreWork.cancel();
    clearTimeout(coreTimer);
    clearTimeout(draftTimer);
  });

  let divider: { sx: number; w: number } | null = null;
  $effect(() => {
    if (canvas && !choosing) void tick().then(fit);
  });

  const families = $derived(inkScene
    ? ['ink', 'signal', 'world', 'particle', 'form', 'deform', 'look', 'output'] as const
    : ['world', 'ink', 'particle', 'form', 'deform', 'look', 'signal', 'output'] as const);
  const shownDefs = $derived(
    NODE_DEFS.filter((d) => d.type !== 'reroute' && d.type !== SUB_BLOCK && (d.type !== 'output' || !graph.nodes.some((n) => n.type === 'output'))).filter(
      (d) => !libQuery || `${d.label} ${d.description}`.toLowerCase().includes(libQuery.toLowerCase()),
    ),
  );
  const breadcrumb = $derived(
    editing
      ? `${stages.find((l) => l.id === destination)?.name ?? 'Stage'} ▸ ${destList.find((s) => s.id === target!.instance)?.label ?? 'object'}`
      : 'Library',
  );
  const dirty = $derived(savedRevision !== revision);
</script>

<svelte:window
  onkeydown={key}
  onkeyup={keyUp}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={cancelGestures}
/>

<div class="backdrop">
  <div
    class="studio"
    role="dialog"
    aria-label="Apparition Studio"
    style="--right: {rightWidth}px"
    onpointerdowncapture={(e) => {
      // A click anywhere outside the Start from list closes it (New… toggles it).
      const at = e.target as HTMLElement;
      if (choosing && !at.closest('.chooser, [data-chooser-toggle]')) choosing = false;
    }}
  >
    <header class="top">
      <div class="seg" role="group" aria-label="Studio mode">
        <button class:on={studioMode === 'nodes'} onclick={() => (studioMode = 'nodes')} title="Visual Node Graph Editor">Nodes</button>
        <button class:on={studioMode === 'creator'} onclick={() => { studioMode = 'creator'; choosing = false; }} title="3D-First Visual Specter Creator">3D Creator</button>
      </div>
      {#if studioMode === 'nodes'}
      <button class="icon lib-toggle" onclick={() => (libOpen = !libOpen)} title="Node library" aria-label="Node library">☰</button>
      <span class="crumb">{breadcrumb} ▸</span>
      <input class="name" bind:value={graph.label} onfocus={() => begin('label')} onblur={end} aria-label="System name" translate="no" />
      <span class="status-pill" class:dirty>
        <span class="dot"></span>{dirty ? `Draft · rev ${revision}` : `Saved · rev ${revision}`}
      </span>
      <span class="spacer"></span>
      <button class="icon" onclick={undo} disabled={!canUndo} title="Undo (⌘Z)" aria-label="Undo">↶</button>
      <button class="icon" onclick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)" aria-label="Redo">↷</button>
      <button data-chooser-toggle onclick={() => (choosing = !choosing)}>New…</button>
      <div class="anchor">
        <button class:on={randomOpen} onclick={() => (randomOpen ? leaveRandom(false) : (randomOpen = true))}>✦ Random</button>
        {#if randomOpen}
          <div class="pop random" role="dialog" aria-label="Random">
            <div class="seg rmode">
              {#each [['surprise', 'Surprise me'], ['mutate', 'Mutate selection'], ['similar', 'More like this']] as [id, label]}
                <button class:on={rMode === id} onclick={() => (rMode = id as RandomMode)}>{label}</button>
              {/each}
            </div>
            <div class="rform">
              {#if rMode === 'surprise'}
                <span class="lbl">From</span>
                <select aria-label="Recipes" value={rSet} onchange={(e) => (rSet = e.currentTarget.value as RecipeSet)}>
                  {#each RECIPE_SETS as [id, label]}<option value={id}>{label}</option>{/each}
                </select>
              {/if}
              <span class="lbl">Intensity</span>
              <div class="seg">
                {#each ['low', 'medium', 'wild'] as id}
                  <button class:on={rIntensity === id} onclick={() => (rIntensity = id as Intensity)}>{id[0].toUpperCase() + id.slice(1)}</button>
                {/each}
              </div>
              <span class="lbl lbl-top">Lock</span>
              <div class="chips">
                {#each LOCKS as lock}
                  <button
                    class="chip"
                    class:on={rLocks.includes(lock)}
                    aria-pressed={rLocks.includes(lock)}
                    onclick={() => (rLocks = rLocks.includes(lock) ? rLocks.filter((l) => l !== lock) : [...rLocks, lock])}
                    >{lock[0].toUpperCase() + lock.slice(1)}</button
                  >
                {/each}
              </div>
              <span class="lbl">Seed</span>
              <div class="seed-ctl">
                <input
                  class="seed"
                  type="number"
                  value={rSeed}
                  onchange={(e) => roll(e.currentTarget.valueAsNumber >>> 0)}
                  aria-label="Seed"
                />
                <button class="icon" disabled={rAt <= 0} onclick={() => step(-1)} aria-label="Previous" title="Previous draw">‹</button>
                <button class="icon" disabled={rAt >= rTrail.length - 1} onclick={() => step(1)} aria-label="Next" title="Next draw">›</button>
                <button class="primary-soft roll" disabled={!!judging} onclick={() => roll()}>Roll</button>
              </div>
              {#if rMode === 'mutate' && !selected}<small class="note">No node selected: the whole draft may change.</small>{/if}
              {#if judging}<small class="note hint" role="status">{judging}…</small>
              {:else if rWhy}<small class="note warn">{rWhy}{rAt < 0 ? '. The draft is unchanged.' : '.'}</small>{/if}
            </div>
            <div class="rfoot">
              <button onclick={() => leaveRandom(false)}>Discard</button>
              <button class="primary" disabled={rAt < 0} onclick={() => leaveRandom(true)}>Keep</button>
            </div>
          </div>
        {/if}
      </div>
      <button class:on={inspect !== 'graph'} onclick={() => (inspect = inspect === 'graph' ? 'manifest' : 'graph')}>Inspect</button>
      <button onclick={() => publish('save')} disabled={busy || !result.bundle}>Save to library</button>
      <button onclick={() => publish('layer')} disabled={busy || !result.bundle}>New layer</button>
      {#if inkScene}
        <span class="d">Full frame · layer only</span>
      {:else if editing}
        <button class="primary" onclick={() => publish('stage')} disabled={busy || !result.bundle}>Update object</button>
      {:else}
        <span class="split">
          <button class="primary" onclick={() => publish('stage')} disabled={busy || !result.bundle || stageFull}
            >{destination ? 'Add to current Stage' : 'Create Stage'}</button
          >
          <select aria-label="Destination Stage" bind:value={destination}>
            {#each stages as l}<option value={l.id}>{l.name}</option>{/each}
            <option value="">New Stage</option>
          </select>
        </span>
      {/if}
      {:else}
        <span class="crumb">3D Specter Creator</span>
        <span class="spacer"></span>
      {/if}
      <span class="bar-sep" aria-hidden="true"></span>
      <button
        class="icon"
        class:on={fullScreen}
        onclick={toggleFullScreen}
        aria-pressed={fullScreen}
        aria-label={fullScreen ? 'Exit full screen' : 'Full screen'}
        title={fullScreen ? 'Exit full screen (⌃⌘F)' : 'Full screen (⌃⌘F)'}>{fullScreen ? '⤡' : '⤢'}</button
      >
      <button class="icon close" onclick={close} aria-label="Close Studio" title="Close Studio (Esc)">✕</button>
    </header>

    {#if studioMode === 'creator'}
      <SpecterCreatorWorkspace
        initialScene={creatorSeedScene}
        onOpenInNodes={(g) => {
          graph = ensureWireIds(clone(g));
          revision++;
          choosing = false;
          studioMode = 'nodes';
        }}
        onPlayOnLayer={(savedId, label) => {
          playSystem(savedId, label, { newLayer: true });
          close();
        }}
        onAddToStage={destination ? (shaderId, label) => {
          const st = stages.find((l) => l.id === destination);
          if (st) {
            const p = (st.gpuLayerContent?.params ?? {}) as Record<string, unknown>;
            const list = stageInstances(p);
            if (!cannotAdd(list, shaderId)) {
              const id = `obj-${Date.now().toString(36)}`;
              const next: StageInstance[] = [...list, { id, system: shaderId, label, params: {}, place: { position: freeSpot(list), turn: 0, scale: 1 } }];
              project.updateGPULayerParams(st.id, writeInstances(next));
            }
          }
          close();
        } : undefined}
        onClose={close}
      />
    {:else}
    <div class="main" class:nolib={!libOpen}>
      {#if libOpen}
        <aside class="lib" aria-label="Nodes">
          <input class="search" type="search" placeholder="Search nodes   Tab" bind:value={libQuery} aria-label="Search nodes" />
          <div class="lib-list">
            {#each families as family}
              {@const list = shownDefs.filter((d) => d.family === family)}
              {#if list.length}
                <div class="fam"><span class="sw" style:background={famColor(family)}></span>{FAMILY_LABELS[family]}</div>
                {#each list as def (def.type)}
                  <button class="item" onclick={() => addFromLibrary(def)} title={def.description}>{def.label}</button>
                {/each}
              {/if}
            {/each}
          </div>
          <div class="copilot">
            <textarea
              rows="2"
              bind:value={copilotPrompt}
              disabled={busy}
              placeholder="Describe a change for the copilot"
              aria-label="Describe a change"
              onkeydown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), runCopilot())}
            ></textarea>
          </div>
        </aside>
      {/if}

      <main class="center">
        <AuditionBar {engine} />
        {#if inspect === 'graph'}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="canvas"
            class:tracing={!!traced}
            bind:this={canvas}
            onpointerdown={canvasDown}
            ondblclick={(e) => !(e.target as HTMLElement).closest('.node') && ((pointer = toGraph(e)), openSearch())}
            onwheel={wheel}
            style="background-size: {24 * zoom}px {24 * zoom}px; background-position: {pan.x}px {pan.y}px;"
          >
            <div class="world" style="transform: translate({pan.x}px, {pan.y}px) scale({zoom});">
              {#each graph.frames ?? [] as f (f.id)}
                <div class="gframe" style="left: {f.x}px; top: {f.y}px; width: {f.w}px; height: {f.h}px; --fc: {f.color ?? 'var(--ga-ink-2)'}">
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div class="fhead" onpointerdown={(e) => frameDown(e, f.id)}>
                    <input class="flabel" value={f.label} aria-label="Section name" onpointerdown={(e) => e.stopPropagation()} onchange={(e) => renameFrame(f.id, e.currentTarget.value)} />
                    <button class="fx" title="Remove the frame (keeps its blocks)" aria-label="Remove frame" onpointerdown={(e) => e.stopPropagation()} onclick={() => removeFrame(f.id)}>×</button>
                  </div>
                </div>
              {/each}
              <svg class="wires" aria-hidden="true">
                {#each wires as c (c.id)}
                  {@const faded = traced && !(traced.has(c.w.from.node) && traced.has(c.w.to.node))}
                  <path
                    d={c.d}
                    class="hit"
                    data-wire={c.id}
                    style="stroke-width: {Math.max(14, 14 / zoom)}px"
                    oncontextmenu={(e) => {
                      e.preventDefault();
                      selectedWire = c.id;
                      selected = null;
                      const p = toCanvas(e);
                      tray = { x: p.x, y: p.y, drag: null, query: '', at: toGraph(e) };
                    }}
                    onpointerdown={(e) => {
                      e.stopPropagation();
                      // A second press on the same wire (or Alt-click): a reroute dot there.
                      const now = performance.now();
                      if (e.altKey || (lastWireTap.id === c.id && now - lastWireTap.at < 400)) {
                        lastWireTap = { id: '', at: 0 };
                        return insertReroute(c.id, e);
                      }
                      lastWireTap = { id: c.id, at: now };
                      selectedWire = c.id;
                      selected = null;
                      picked = [];
                      tray = null;
                    }}
                  />
                  <path
                    d={c.d}
                    class="wire"
                    class:live={c.live !== undefined}
                    data-live-slot={c.live}
                    style:stroke={portColor(c.type)}
                    class:sel={selectedWire === c.id}
                    class:faded
                    class:moving={wireDrag?.moving === c.id}
                    class:split={splitWire === c.id}
                    class:bypassed={nodeById.get(c.w.from.node)?.bypass || nodeById.get(c.w.to.node)?.bypass}
                  />
                {/each}
                {#if wireDrag}
                  {@const anchor = nodeById.get(wireDrag.end.node)}
                  {#if anchor}
                    {@const fixed = wireDrag.fixed === 'from' ? outPoint(anchor, wireDrag.end.port) : inPoint(anchor, wireDrag.end.port)}
                    <path
                      d={wireDrag.fixed === 'from' ? curve(fixed, wireDrag) : curve(wireDrag, fixed)}
                      class="wire dragging"
                      style:stroke={portColor(wireDrag.type)}
                      class:bad={wireDrag.hover && !wireDrag.hover.ok}
                    />
                  {/if}
                {/if}
              </svg>
              {#each wires.filter((c) => c.id === selectedWire && !wireDrag) as c (c.id)}
                <button
                  class="inline-x"
                  style="left: {bezierAt(c.p, c.q, 0.82).x - 9}px; top: {bezierAt(c.p, c.q, 0.82).y - 9}px"
                  onpointerdown={(e) => e.stopPropagation()}
                  onclick={() => disconnect(c.id)}
                  title="Disconnect (Delete)"
                  aria-label="Disconnect">×</button
                >
                <span class="handle" style="left: {c.p.x - 6}px; top: {c.p.y - 6}px" onpointerdown={(e) => handleDown(e, c.w, 'from')} title="Drag to another output"></span>
                <span class="handle" style="left: {c.q.x - 6}px; top: {c.q.y - 6}px" onpointerdown={(e) => handleDown(e, c.w, 'to')} title="Drag to another input"></span>
              {/each}
              {#each graph.nodes as n (n.id)}
                {@const def = defOf(n)}
                {@const color = n.type === 'reroute' ? portColor(rerouteType(n)) : famColor(def?.family ?? 'output')}
                {#if n.type === 'reroute'}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div class="node reroute" class:sel={picked.includes(n.id)} data-node={n.id} style="left: {n.x}px; top: {n.y}px; --cat: {color}" onpointerdown={(e) => nodeDown(e, n)}>
                    <span class="port" style:--pin={color} data-port-node={n.id} data-port="in" data-side="to" data-type="any" onpointerdown={(e) => inDown(e, n, 'in', 'any')} title="Reroute"></span>
                    <span class="port out" style:--pin={color} data-port-node={n.id} data-port="out" data-side="from" data-type={rerouteType(n)} onpointerdown={(e) => outDown(e, n, 'out', rerouteType(n))} title="Reroute"></span>
                  </div>
                {:else}
                  {@const ins = def ? shownInputs(def, n, graph.wires, dragFits) : []}
                  {@const outs = def?.outputs ?? []}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div
                    class="node"
                    class:sel={selected === n.id}
                    class:picked={picked.includes(n.id) && selected !== n.id}
                    class:faded={traced && !traced.has(n.id)}
                    class:issue={result.issues.some((i) => i.node === n.id)}
                    class:bypass={n.bypass}
                    class:hot={showCost && (costs.get(n.id) ?? 0) >= 2}
                    class:warm={showCost && (costs.get(n.id) ?? 0) >= 0.5 && (costs.get(n.id) ?? 0) < 2}
                    data-node={n.id}
                    style="left: {n.x}px; top: {n.y}px; width: {NODE_W}px; --cat: {color}"
                    onpointerdown={(e) => nodeDown(e, n)}
                  >
                    <div class="nhead">
                      <span class="ntitle">{def?.label ?? n.type}</span>
                      {#if n.type !== 'output'}
                        <span class="quick">
                          <button class="qi" class:on={n.bypass} title={n.bypass ? 'Bypassed: click to turn it back on' : 'Bypass'} aria-label="Bypass" onclick={() => toggle(n, 'bypass')}>◉</button>
                          <button class="qi" class:on={view === 'solo' && selected === n.id} title="Solo" aria-label="Solo" onclick={() => soloNode(n)}>☆</button>
                          {#if def && def.params.some((p) => p.pin !== false && (p.kind === 'number' || p.kind === 'color'))}
                            <button class="qi" class:on={n.expanded} title={n.expanded ? 'Show only wired settings' : 'Show every setting as a pin'} aria-label="Show settings" onclick={() => toggle(n, 'expanded')}>{n.expanded ? '−' : '+'}</button>
                          {/if}
                        </span>
                      {/if}
                    </div>
                    {#if showCost && costs.has(n.id)}
                      <span class="cost {costLevel(costs.get(n.id)!)}" title="Measured on the GPU while this system plays on a layer">{costs.get(n.id)!.toFixed(2)} ms</span>
                    {/if}
                    {#if showThumbs && thumbs[n.id]}
                      <img class="thumb" src={thumbs[n.id]} alt="" draggable="false" />
                    {/if}
                    {#if hasSpark(def)}
                      <canvas class="spark" data-spark={n.id} width={(NODE_W - 20) * 2} height={SPARK_H * 2} aria-hidden="true"></canvas>
                    {/if}
                    <div class="rows">
                      {#each Array.from({ length: Math.max(ins.length, outs.length) }) as _, i}
                        {@const pi = ins[i]}
                        {@const po = outs[i]}
                        {@const h = wireDrag?.hover}
                        <div class="row">
                          {#if pi}
                            {@const wired = wiredPin(n.id, pi.key)}
                            <span
                              class="port"
                              style:--pin={portColor(pi.type)}
                              class:empty={!wired}
                              class:match={wireDrag?.fixed === 'from' && compatible(wireDrag.type, pi.type) && acceptsControl(def!, pi.type, nodeById.get(wireDrag.end.node)?.type)}
                              class:hot={h?.node === n.id && h.port === pi.key}
                              class:replace={h?.node === n.id && h.port === pi.key && h.replace}
                              data-port-node={n.id}
                              data-port={pi.key}
                              data-side="to"
                              data-type={pi.type}
                              onpointerdown={(e) => inDown(e, n, pi.key, pi.type)}
                              title={`${pi.label}${pi.multi ? ' · several' : ''}`}
                            ></span>
                            <span class="pin-label">{pi.label}</span>
                            {#if wired && def?.params.some((p) => p.key === pi.key)}
                              <span class="val from">← {defOf(nodeById.get(wired.from.node)!)?.label?.split(' ')[0] ?? ''}</span>
                            {:else if !wired && n.values[pi.key] !== undefined && !Array.isArray(n.values[pi.key])}
                              <span class="val">{shortValue(n.values[pi.key])}</span>
                            {/if}
                          {:else}<span></span>{/if}
                          {#if po}
                            <span class="out-label">{po.label}</span>
                            <span
                              class="port out"
                              style:--pin={portColor(po.type)}
                              class:match={wireDrag?.fixed === 'to' && compatible(po.type, wireDrag.type)}
                              class:hot={h?.node === n.id && h.port === po.key}
                              data-port-node={n.id}
                              data-port={po.key}
                              data-side="from"
                              data-type={po.type}
                              onpointerdown={(e) => outDown(e, n, po.key, po.type)}
                              title={po.label}
                            ></span>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  </div>
                {/if}
              {/each}
              {#if marquee}
                <div class="marquee" style="left: {Math.min(marquee.a.x, marquee.b.x)}px; top: {Math.min(marquee.a.y, marquee.b.y)}px; width: {Math.abs(marquee.b.x - marquee.a.x)}px; height: {Math.abs(marquee.b.y - marquee.a.y)}px"></div>
              {/if}
            </div>

            <div class="ctools">
              <button onclick={tidy} title="Lay the graph out left to right">Tidy</button>
              <button onclick={frameSelection} disabled={!picked.length && !selected} title="A labelled frame around the selected blocks">Frame</button>
              <button onclick={duplicate} disabled={!picked.length && !selected} title="Duplicate (⌘D)">Duplicate</button>
              <button class:on={showThumbs} onclick={() => (showThumbs = !showThumbs)} title="Small live pictures on the blocks that make one">Thumbnails</button>
              <button class:on={showCost} onclick={() => (showCost = !showCost)} title="Each block's GPU time, measured while the system plays on a layer">GPU cost</button>
            </div>
            {#if canvas && graph.nodes.length > 1}
              <Minimap
                boxes={graph.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.type === 'reroute' ? 12 : NODE_W, h: heightOf(n), color: n.type === 'reroute' ? 'var(--ga-ink-2)' : famColor(defOf(n)?.family ?? 'output') }))}
                {pan}
                {zoom}
                view={{ w: canvas.clientWidth, h: canvas.clientHeight }}
                onpan={(p) => (pan = p)}
              />
            {/if}

            {#if tray}
              <BlockPicker
                x={tray.x}
                y={tray.y}
                title={tray.drag ? (tray.drag.moving ? 'Reroute this branch' : 'Connect to') : selectedWire ? 'Cable' : 'Add a block'}
                defs={tray.drag ? trayChoices(tray) : [...trayChoices(tray), ...myBlockDefs]}
                onchoose={chooseTray}
                oncancel={() => (tray = null)}
                action={tray.drag?.moving || (!tray.drag && selectedWire) ? { label: 'Disconnect', hint: 'Remove this branch only', run: () => disconnect(tray?.drag?.moving ?? selectedWire) } : null}
              />
            {/if}
            {#if targetMenu}
              {@const tm = targetMenu}
              {@const fromType = defOf(nodeById.get(tm.from.node)!)?.outputs.find((p) => p.key === tm.from.port)?.type ?? 'scalar'}
              {@const fits = settingTargets(tm.node, fromType).filter((p) => !tm.query || p.label.toLowerCase().includes(tm.query.toLowerCase()))}
              <div class="pop tray tmenu" use:keepInside style="left: {tm.x}px; top: {tm.y}px" onpointerdown={(e) => e.stopPropagation()} role="menu" tabindex="-1">
                <div class="h">Drive a setting of {defOf(nodeById.get(tm.node)!)?.label}</div>
                <!-- svelte-ignore a11y_autofocus -->
                <input class="search" placeholder="Search settings" autofocus value={tm.query} oninput={(e) => (targetMenu = { ...tm, query: e.currentTarget.value })}
                  onkeydown={(e) => { if (e.key === 'Enter' && fits[0]) { e.preventDefault(); const t = { ...tm }, key = fits[0].key; targetMenu = null; driveSetting(t.from, t.node, key); } }} aria-label="Search settings" />
                {#each fits as p (p.key)}
                  <button class="v" onclick={() => { const t = { ...tm }; targetMenu = null; driveSetting(t.from, t.node, p.key); }}><b>{p.label}</b></button>
                {:else}
                  <p class="d">Nothing on this block takes that wire.</p>
                {/each}
              </div>
            {/if}
            {#if pinMenu}
              {@const pm = pinMenu}
              <div class="pop tray" use:keepInside style="left: {pm.x}px; top: {pm.y}px" onpointerdown={(e) => e.stopPropagation()} role="menu" tabindex="-1">
                <div class="h">Pick a cable to move</div>
                {#each graph.wires.filter((w) => w.to.node === pm.node && w.to.port === pm.port) as w (w.id)}
                  <button class="v" onclick={() => ((selectedWire = w.id!), (pinMenu = null))}>
                    <b>{defOf(nodeById.get(w.from.node)!)?.label ?? w.from.node}</b><small>{w.from.port}</small>
                  </button>
                {/each}
              </div>
            {/if}

            {#if choosing}
              <div class="chooser">
                <h3>Start from</h3>
                <button onclick={() => { studioMode = 'creator'; choosing = false; }}>
                  <strong>✦ 3D Specter Creator</strong>
                  <span>Build visually in 3D with Optical Lenses, Forms, 3D Models, Splats, Physics &amp; Random Mode.</span>
                </button>
                {#each GRAPH_TEMPLATES as t}
                  <button onclick={() => useTemplate(t)}><strong>{t.label}</strong><span>{t.description}</span></button>
                {/each}
                <button onclick={() => useTemplate(null)}><strong>Empty graph</strong><span>Just the output node.</span></button>
                {#if drafts.filter((d) => d.doc !== docId).length}
                  <h3>Recover a draft</h3>
                  {#each drafts.filter((d) => d.doc !== docId) as d (d.doc)}
                    <div class="draft">
                      <button onclick={() => recover(d)}
                        ><strong>{d.graph.label}</strong><span>Revision {d.revision} · {new Date(d.savedAt).toLocaleString()}</span></button
                      >
                      <button class="icon" onclick={() => discardDraft(d)} aria-label="Discard draft" title="Discard draft">✕</button>
                    </div>
                  {/each}
                {/if}
                {#if initial || graph.nodes.length}<button class="link" onclick={() => (choosing = false)}>Keep the current graph</button>{/if}
              </div>
            {/if}
          </div>
        {:else}
          <div class="code-tabs">
            {#each [['mesh', 'mesh.wgsl'], ['field', 'field.wgsl'], ['manifest', 'manifest.json']] as [id, label]}
              <button class:on={inspect === id} onclick={() => (inspect = id as typeof inspect)}>{label}</button>
            {/each}
            <button onclick={() => (inspect = 'graph')}>Back to graph</button>
          </div>
          <pre class="code" translate="no">{inspect === 'mesh'
              ? (result.files?.mesh ?? '')
              : inspect === 'field'
                ? result.files?.field || '// No field.wgsl: kernels use the glass core.'
                : (result.files?.manifest ?? '')}</pre>
        {/if}
      </main>

      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="divider" onpointerdown={(e) => (divider = { sx: e.clientX, w: rightWidth })} title="Drag to resize"><i></i></div>

      <aside class="right" aria-label="Preview and settings">
        <div class="view">
          <div class="vtabs">
            <div class="seg">
              <button class:on={view === 'result'} onclick={() => (view = 'result')}>Result</button>
              <button class:on={view === 'solo'} disabled={!soloTarget} onclick={() => (view = 'solo')} title={soloTarget ? '' : 'Select a block that reaches the Output'}>Solo</button>
              <button class:on={view === 'stage'} disabled={!destParams || stageFull} onclick={() => (view = 'stage')} title={destParams ? '' : 'No Stage to preview in'}>In Stage</button>
            </div>
          </div>
          <Monitor
            onframe={(jpeg, shown) => (lastFrame = { jpeg, scene: shown })}
            scene={monitorScene}
            liveScene={liveInkScene}
            liveAudio={() => engine.coreAudio()}
            hold={!!judging || thumbing}
            still={judging ? judgeStill : ''}
            label={judging ? `Random · ${judging}` : monitorLabel}
            warning={monitorWarning}
            onwarning={() => firstIssue?.node && ((selected = firstIssue.node), frame([firstIssue.node]))}
          />
          {#if autoForm && !audition}
            <button class="primary-soft wide" onclick={connectAudition}>Connect to Output</button>
          {/if}
        </div>

        <div class="props">
          {#if selectedNode && selectedDef}
            <h3>{selectedDef.label}</h3>
            <p class="d">{selectedDef.description}</p>
            {@const liquid = selectedNode.type === 'matterSystem' && selectedNode.values.preset !== 'morph-glass'}
            {#if liquid}
              <div class="liquid-tabs">
                {#each liquidTabs as tab}
                  <button aria-pressed={liquidTab === tab} onclick={() => (liquidTab = tab)}>{tab}</button>
                {/each}
              </div>
              {#if liquidTab === 'Surface detail'}
                <p class="d hint">The liquid draws as one glossy surface. Volume surface swaps that for a marched volume with wet trails, foam, spray and drops.</p>
              {:else if liquidTab.startsWith('Emitter ')}
                <p class="d hint">Raise Flow to open this nozzle. Master pour controls all three streams.</p>
              {/if}
            {/if}
            {#each selectedDef.params.filter((p) => p.key !== 'inner' && (selectedNode?.type !== 'matterSystem' || p.key === 'preset' || liquidGroup(p.key) === (liquid ? liquidTab : 'Material'))) as p (p.key)}
              {@const wire = wiredPin(selectedNode.id, p.key)}
              {#if selectedNode.type === 'matterSystem' && p.key === 'stageCollision'}
                <p class="d hint">For liquid presets, move the emitter with the layer pad. Negative gravity Y pulls down. Drive Splash impulse with a kick.</p>
              {/if}
              <div class="pr property-row" class:numeric={!wire && (p.kind === 'number' || p.kind === 'int')} data-param={p.kind === 'number' && p.pin !== false ? p.key : undefined}>
                <span class="plabel">{p.label}</span>
                {#if wire && p.kind === 'number' && result.monitor?.wires[wire.id ?? ''] !== undefined}
                  {@const src = nodeById.get(wire.from.node)}
                  {@const bus = !!NODE_BY_TYPE.get(src?.type ?? '')?.bus}
                  {@const r = wire.range ?? (bus && src ? [Number(src.values.rangeMin ?? 0), Number(src.values.rangeMax ?? 1)] : null)}
                  {@const lo = p.min ?? 0}
                  {@const hi = p.max ?? 1}
                  {@const pct = (x: number) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo || 1)) * 100))}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <span
                    class="span2 modtrack"
                    title={bus ? 'Drag the ends to set how far the signal moves this setting' : ''}
                    onpointerdown={(e) => bus && r && rangeDown(e, wire, r as [number, number], lo, hi, p.step ?? 0.01)}
                  >
                    {#if r}<span class="modbar" style="left: {Math.min(pct(r[0]), pct(r[1]))}%; width: {Math.abs(pct(r[1]) - pct(r[0]))}%"></span>{/if}
                    <span class="moddot" data-live-dot={result.monitor?.wires[wire.id ?? '']} data-lo={lo} data-hi={hi}></span>
                  </span>
                  <span class="follows"><b>{defOf(src!)?.label?.split(' ')[0] ?? ''}</b> · <button class="link" onclick={() => disconnect(wire.id!)}>detach</button></span>
                {:else if wire}
                  <span class="follows"
                    >follows {defOf(nodeById.get(wire.from.node)!)?.label ?? wire.from.node} ·
                    <button class="link" onclick={() => disconnect(wire.id!)}>detach</button></span
                  >
                {:else if p.kind === 'number' || p.kind === 'int'}
                  {@const v = Number(selectedNode.values[p.key] ?? p.default)}
                  <input
                    class="span2 track"
                    style:--ga-range-pct={Math.max(0, Math.min(1, (v - (p.min ?? 0)) / ((p.max ?? 1) - (p.min ?? 0) || 1)))}
                    type="range"
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={Number(selectedNode.values[p.key] ?? p.default)}
                    oninput={(e) => setValue(selectedNode!, p, Number(e.currentTarget.value), true)}
                    onchange={end}
                  />
                  <input
                    class="num"
                    type="number"
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={Number(selectedNode.values[p.key] ?? p.default)}
                    onchange={(e) => setValue(selectedNode!, p, Number(e.currentTarget.value))}
                  />
                {:else if p.kind === 'select'}
                  <select class="span2" value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode!, p, e.currentTarget.value)}>
                    {#each p.options ?? [] as o}<option value={o.value}>{o.label}</option>{/each}
                  </select>
                {:else if p.kind === 'toggle'}
                  <input type="checkbox" checked={!!(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode!, p, e.currentTarget.checked)} />
                {:else if p.kind === 'color'}
                  <input
                    type="color"
                    value={hex(selectedNode.values[p.key] ?? p.default)}
                    oninput={(e) => setValue(selectedNode!, p, rgb(e.currentTarget.value), true)}
                    onchange={end}
                  />
                {:else if p.kind === 'code' && selectedNode.type === 'customMagic'}
                  {@const mode = String(selectedNode.values.mode ?? 'fx')}
                  {#if (mode === 'fx' && p.key === 'code') || (mode === 'sdf' && p.key === 'sdfCode') || (mode === 'surface' && p.key === 'surfaceCode')}
                    <div class="span2">
                      <WgslEditor value={String(selectedNode.values[p.key] ?? p.default)} problems={codeProblems(selectedNode, p.key)} label={p.label} onchange={(code) => setValue(selectedNode!, p, code)} />
                    </div>
                  {:else}
                    <span class="d span2">Used in {p.key === 'code' ? '2D effect' : p.key === 'sdfCode' ? '3D shape' : 'Surface'} mode</span>
                  {/if}
                {:else if p.kind === 'code'}
                  <textarea class="span2" rows="8" spellcheck="false" value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode!, p, e.currentTarget.value)}></textarea>
                {:else}
                  <input class="span2" type="text" value={String(selectedNode.values[p.key] ?? p.default)} onchange={(e) => setValue(selectedNode!, p, e.currentTarget.value)} />
                {/if}
              </div>
              {#if !wire && result.settings?.some((s) => s.node === selectedNode!.id && s.param === p.key)}
                {@const pref = selectedNode.layerControls?.[p.key]}
                {@const auto = autoPicks.get(selectedNode.id + ':' + p.key)}
                <div class="pub">
                  <select
                    aria-label="On the layer"
                    title="Pin keeps this setting on the layer; Hide keeps it off. Auto lets Save choose."
                    value={pref?.mode ?? 'auto'}
                    onchange={(e) => controlPreference(selectedNode!, p.key, e.currentTarget.value)}
                  >
                    <option value="auto">{auto ? 'Layer: auto ✓' : 'Layer: auto'}</option>
                    <option value="pin">Layer: pinned</option>
                    <option value="hide">Layer: hidden</option>
                  </select>
                  {#if auto || pref?.mode === 'pin'}
                    <input
                      aria-label="Layer label"
                      placeholder={auto ?? p.label}
                      maxlength="40"
                      value={pref?.label ?? ''}
                      onchange={(e) => controlPreference(selectedNode!, p.key, pref?.mode ?? 'auto', e.currentTarget.value)}
                    />
                  {/if}
                </div>
              {/if}
            {/each}
            {#if selectedNode.type === SUB_BLOCK}
              <div class="row-actions">
                <button onclick={() => (myBlocks = saveSubBlock(selectedNode!), (status = 'Saved to My blocks: find it in the block picker (Tab).'))}>Save to My blocks</button>
                <button onclick={() => ungroup(selectedNode!.id)}>Ungroup</button>
              </div>
            {/if}
            <button class="danger-soft" onclick={removeSelected}>Delete node</button>
          {:else if selectedWire}
            <h3>Cable</h3>
            <p class="d">Drag either end to reroute only this branch. Delete or × removes it.</p>
            <button onclick={() => disconnect(selectedWire)}>Disconnect</button>
          {:else}
            <h3>System</h3>
            <label class="pr"><span class="plabel">Description</span><textarea class="span2" rows="3" bind:value={graph.description} onfocus={() => begin('description')} onblur={end}></textarea></label>
            <p class="d">
              Drag from any pin to connect; drag a filled input or a selected cable's end to reroute. Drop in empty space for
              choices. Tab adds a node at the pointer, F frames the selection, Shift+F frames all.
            </p>
            {@const own = result.bundle?.manifest.controls ?? []}
            <div class="sec"><span>Layer controls</span><span>{Math.min(PARAM_SLOTS, own.length + autoPicks.size)} of {PARAM_SLOTS}</span></div>
            <div class="layer-controls">
              {#each own as c (c.key)}
                {@const from = result.settings?.find((s) => s.control.key === c.key)?.node ?? graph.nodes.find((n) => n.values.name === c.label)?.id}
                <button class="lc" onclick={() => from && ((selected = from), frame([from]))}><span>{c.label}</span><i>{c.group ?? ''}</i></button>
              {/each}
              {#each [...autoPicks] as [at, name] (at)}
                {@const node = at.split(':')[0]}
                <button class="lc auto" onclick={() => ((selected = node), frame([node]))}><span>{name}</span><i>on save</i></button>
              {/each}
            </div>
            <p class="d">Save adds the key settings as layer controls. Pin or hide a setting from its node.</p>
          {/if}
          {#if choices.length}
            <div class="sec"><span>Try next</span><span>hover to audition</span></div>
            <div class="next">
              {#each choices as choice}
                <button
                  class="v"
                  onmouseenter={() => (audition = { graph: choice.apply(), label: choice.label })}
                  onfocus={() => (audition = { graph: choice.apply(), label: choice.label })}
                  onmouseleave={() => (audition = null)}
                  onblur={() => (audition = null)}
                  onclick={() => {
                    audition = null;
                    edit(() => (graph = ensureWireIds(choice.apply())));
                  }}><b>{choice.label}</b></button
                >
              {/each}
            </div>
          {/if}
        </div>
      </aside>
    </div>

    <footer class="foot">
      {#if result.issues.length}
        <span class="bad">●</span>
        {#each result.issues.slice(0, 2) as i}
          <button class="link" onclick={() => i.node && ((selected = i.node), frame([i.node]))}
            >{i.node ? `${defOf(nodeById.get(i.node) ?? ({ type: '' } as GraphNode))?.label ?? i.node}: ` : ''}{i.message}</button
          >
        {/each}
      {:else}
        <span class="ok">● Compiled rev {revision} · {result.bundle?.manifest.meshes.length ?? 0} {result.bundle?.manifest.meshes.length === 1 ? 'mesh' : 'meshes'} · {vertices.toLocaleString()} vertices · {result.bundle?.manifest.controls.length ?? 0} controls · {result.ms.toFixed(1)} ms</span>
      {/if}
      {#each [...coreIssues, ...copilotIssues].slice(0, 2) as i}<span class="bad" translate="no">{i}</span>{/each}
      {#if status}<span class="status" role="status">{status}</span>{/if}
      <span class="spacer"></span>
      <span class="hint">Preview only · never on program, projector, capture or export</span>
    </footer>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 9998;
    background: color-mix(in srgb, var(--ga-void, #0a0908) 76%, transparent);
    backdrop-filter: blur(8px);
    display: grid;
    place-items: center;
    padding: 0;
  }
  .studio {
    --bg: var(--ga-panel);
    --panel: var(--ga-panel);
    --raise: var(--ga-raise);
    --line: var(--ga-line-1);
    --line2: var(--ga-line-2);
    --text: var(--ga-ink-0);
    --mute: var(--ga-ink-2);
    --accent: var(--ga-selection-line);
    /* Edge to edge in the app window. */
    width: 100vw;
    height: 100vh;
    display: grid;
    grid-template-rows: var(--ga-bar-h) 1fr 26px;
    background: var(--ga-faceplate-bg, var(--ga-panel));
    color: var(--ga-ink-1);
    border: 0;
    border-radius: 0;
    box-shadow: inset 0 1px 0 var(--ga-metal-hi, rgba(255, 255, 255, 0.08));
    overflow: hidden;
    font-size: var(--ga-text-body);
  }
  button {
    font: inherit;
    font-size: var(--ga-text-control);
    font-weight: var(--ga-weight-control);
    color: var(--ga-ink-1);
    background: var(--ga-raise);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    min-height: var(--ga-control-h-sm);
    padding: 0 10px;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }
  button:focus-visible {
    outline: 2px solid var(--ga-focus);
    outline-offset: 1px;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button.on {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
  }
  button.icon {
    padding: 0 8px;
  }
  .primary {
    background: var(--ga-accent-gradient, var(--ga-violet, #e7eef5));
    color: var(--ga-blue-800, #0b1020);
    border-color: transparent;
    font-weight: 700;
  }
  .primary:hover:not(:disabled) {
    border-color: transparent;
    filter: brightness(1.08);
  }
  .primary-soft {
    background: var(--ga-selection-bg);
    border-color: var(--ga-selection-line);
    color: var(--ga-selection-ink);
  }
  .wide {
    width: 100%;
    margin-top: 6px;
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  .danger-soft {
    margin-top: 12px;
    color: #ffb4a8;
  }
  input,
  select,
  textarea {
    font: inherit;
    color: var(--text);
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    font-size: var(--ga-text-control);
    min-height: var(--ga-control-h-sm);
    padding: 0 8px;
    min-width: 0;
  }
  textarea {
    padding: 6px 8px;
  }
  input:focus,
  select:focus,
  textarea:focus {
    outline: none;
    border-color: var(--ga-focus);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-bottom: 1px solid var(--line);
    background: var(--ga-faceplate-bg, var(--ga-panel));
  }
  .bar-sep {
    width: 1px;
    height: 18px;
    margin: 0 2px;
    background: var(--ga-line-2);
  }
  .crumb {
    color: var(--mute);
    white-space: nowrap;
  }
  .name {
    background: transparent;
    border-color: transparent;
    font-size: var(--ga-text-body);
    font-weight: var(--ga-weight-control);
    width: 200px;
  }
  .name:hover,
  .name:focus {
    border-color: var(--line2);
  }
  .status-pill {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ga-ink-2);
    padding: 3px 8px;
    border-radius: var(--ga-r-hard);
    background: var(--ga-slot);
    white-space: nowrap;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ga-green);
  }
  .dirty .dot {
    background: var(--ga-amber, #e0a63a);
  }
  .spacer {
    flex: 1;
  }
  .split {
    display: flex;
  }
  .split .primary {
    border-radius: var(--ga-r-hard) 0 0 var(--ga-r-hard);
  }
  .split select {
    border-radius: 0 var(--ga-r-hard) var(--ga-r-hard) 0;
    background: var(--ga-raise);
    border-color: var(--ga-line-2);
    color: var(--ga-ink-1);
    font-weight: var(--ga-weight-control);
    max-width: 130px;
  }
  .anchor {
    position: relative;
  }
  .pop {
    position: absolute;
    z-index: 20;
    background: color-mix(in srgb, var(--ga-card) 94%, transparent);
    backdrop-filter: blur(6px);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    box-shadow: 0 12px 30px #000b;
    padding: 8px;
  }
  .random {
    top: 34px;
    right: 0;
    width: 360px;
    max-width: calc(100vw - 32px);
    box-sizing: border-box;
    display: grid;
    gap: 12px;
    padding: 12px;
  }
  .seg {
    display: flex;
    align-items: stretch;
    height: var(--ga-control-h);
    padding: 2px;
    gap: 2px;
    box-sizing: border-box;
    background: var(--ga-slot);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
  }
  .seg button {
    flex: 1;
    min-height: 0;
    border: 0;
    border-radius: calc(var(--ga-r-hard) - 1px);
    background: transparent;
    color: var(--ga-ink-1);
    padding: 0 10px;
    white-space: nowrap;
  }
  .seg button:hover:not(.on):not(:disabled) {
    color: var(--ga-ink-0);
    background: rgba(255, 255, 255, 0.05);
  }
  .seg button.on {
    background: var(--ga-selection-bg);
    color: var(--ga-selection-ink);
    box-shadow: inset 0 0 0 1px var(--ga-selection-line);
  }
  .random .rmode button {
    padding: 0 8px;
  }
  /* Random's form: one label column, every control filling the column
     beside it to the same right edge. Its own classes, so the node
     cards' compact rows never leak in. */
  .rform {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    column-gap: 10px;
    row-gap: 10px;
    align-items: center;
  }
  .rform > select {
    width: 100%;
    min-width: 0;
  }
  .rform .lbl-top {
    align-self: start;
    line-height: var(--ga-control-h-sm);
  }
  .rform > .note {
    grid-column: 2;
    line-height: 1.35;
  }
  .rfoot {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    padding-top: 12px;
    border-top: 1px solid var(--ga-line-1);
  }
  .rfoot button {
    min-width: 72px;
  }
  .lbl {
    color: var(--mute);
  }
  .chips {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .chip {
    padding: 0 6px;
    border-radius: var(--ga-r-hard);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .seed-ctl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--ga-control-h-sm) var(--ga-control-h-sm) auto;
    gap: 6px;
    align-items: center;
    min-width: 0;
  }
  .seed-ctl .seed {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  .seed-ctl .icon {
    padding: 0;
  }
  .seed-ctl .roll {
    min-width: 56px;
  }
  .chip.on {
    background: var(--ga-selection-bg);
    border-color: var(--accent);
    color: var(--ga-selection-ink);
  }
  .seed {
    width: 0;
    font-variant-numeric: tabular-nums;
  }
  .warn {
    color: var(--ga-amber, #e0a63a);
  }
  .main {
    display: grid;
    /* The inspector never takes more than about a third of the window. */
    grid-template-columns: 200px minmax(0, 1fr) 6px min(var(--right), 34vw);
    min-height: 0;
  }
  .main.nolib {
    grid-template-columns: minmax(0, 1fr) 6px min(var(--right), 34vw);
  }
  .lib {
    border-right: 1px solid var(--line);
    background: var(--panel);
    display: grid;
    grid-template-rows: auto 1fr auto;
    min-height: 0;
    padding: 10px;
    gap: 8px;
  }
  .lib-list {
    overflow: auto;
    min-height: 0;
  }
  .search {
    width: 100%;
  }
  .fam {
    font-weight: 700;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow);
    letter-spacing: var(--ga-eyebrow-tracking);
    text-transform: uppercase;
    margin: 12px 0 4px;
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .item {
    display: block;
    width: 100%;
    text-align: left;
    background: none;
    border: none;
    color: var(--ga-ink-1);
    padding: 5px 8px;
  }
  .item:hover {
    background: var(--ga-sub);
  }
  .copilot textarea {
    width: 100%;
    resize: none;
  }
  .sw {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex: none;
  }
  .center {
    position: relative;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .canvas {
    position: relative;
    flex: 1;
    overflow: hidden;
    background-color: var(--ga-slot);
    background-image: radial-gradient(var(--ga-line-2) 1px, transparent 1px);
    touch-action: none;
    cursor: default;
  }
  .world {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
  }
  .wires {
    position: absolute;
    left: 0;
    top: 0;
    width: 1px;
    height: 1px;
    overflow: visible;
  }
  .hit {
    fill: none;
    stroke: transparent;
    pointer-events: stroke;
    cursor: pointer;
  }
  .wire {
    fill: none;
    stroke: var(--ga-ink-2);
    stroke-width: 2;
    pointer-events: none;
    transition: opacity 120ms;
  }
  .wire.sel {
    stroke: var(--accent) !important;
    stroke-width: 3;
  }
  .wire.faded {
    opacity: 0.18;
  }
  .wire.moving {
    opacity: 0.25;
    stroke-dasharray: 4 4;
  }
  .wire.split {
    stroke: var(--ga-ink-0) !important;
    stroke-width: 3;
  }
  .wire.dragging {
    stroke-dasharray: 6 4;
  }
  .wire.bad {
    stroke: #ffb4a8 !important;
  }
  .inline-x {
    position: absolute;
    width: 18px;
    height: 18px;
    padding: 0;
    border-radius: 50%;
    background: var(--ga-line-2);
    border: 1px solid var(--ga-line-3);
    font-size: var(--ga-text-meta);
    line-height: 1;
    display: grid;
    place-items: center;
    z-index: 3;
  }
  .handle {
    position: absolute;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--accent);
    border: 2px solid var(--ga-slot);
    cursor: grab;
    z-index: 3;
  }
  .node {
    position: absolute;
    background: var(--raise);
    border: 1px solid var(--line2);
    border-radius: var(--ga-r-hard);
    box-shadow: 0 6px 18px #0008;
    user-select: none;
    transition: opacity 120ms;
  }
  .node.sel {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ga-selection-line) 35%, transparent), 0 6px 18px #0008;
  }
  .node.issue {
    border-color: rgba(251, 191, 36, 0.28);
  }
  .node.faded {
    opacity: 0.45;
  }
  .nhead {
    position: relative;
    display: flex;
    gap: 6px;
    align-items: center;
    height: 28px;
    padding: 0 6px 0 12px;
    font-weight: var(--ga-weight-control);
    font-size: var(--ga-text-control);
    color: var(--ga-ink-0);
    border-bottom: 1px solid var(--ga-line-1);
    cursor: grab;
  }
  .nhead::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--cat);
    border-top-left-radius: var(--ga-r-hard);
  }
  .ntitle {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .quick {
    display: flex;
    gap: 1px;
    opacity: 0;
    transition: opacity 120ms;
  }
  .node:hover .quick,
  .node.sel .quick,
  .quick:has(.on) {
    opacity: 1;
  }
  .qi {
    min-height: 0;
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    background: none;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-meta);
    line-height: 1;
  }
  .qi:hover:not(:disabled) {
    color: var(--ga-ink-0);
    background: var(--ga-sub);
  }
  .qi.on {
    color: var(--cat);
  }
  .thumb {
    display: block;
    width: calc(100% - 20px);
    aspect-ratio: 16 / 9;
    margin: 6px 10px 2px;
    object-fit: cover;
    border-radius: 3px;
    border: 1px solid var(--ga-line-1);
    background: #000;
  }
  .cost {
    position: absolute;
    right: 6px;
    top: -9px;
    padding: 0 5px;
    border-radius: 8px;
    font-size: var(--ga-text-micro, 10px);
    font-variant-numeric: tabular-nums;
    background: var(--ga-panel);
    border: 1px solid var(--ga-line-2);
    color: var(--ga-ink-1);
  }
  .cost.warm {
    color: #efb35e;
    border-color: #efb35e88;
  }
  .cost.hot {
    color: #ff7a6b;
    border-color: #ff7a6b88;
  }
  .node.warm {
    box-shadow: 0 0 0 1px #efb35e66, 0 0 18px #efb35e33, 0 6px 18px #0008;
  }
  .node.hot {
    box-shadow: 0 0 0 1px #ff7a6b88, 0 0 22px #ff7a6b44, 0 6px 18px #0008;
  }
  .spark {
    display: block;
    width: calc(100% - 20px);
    height: 30px;
    margin: 6px 10px 2px;
  }
  .rows {
    padding: 4px 0;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 19px;
    padding: 0 10px;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-meta);
  }
  .out-label {
    margin-left: auto;
    white-space: nowrap;
    color: var(--ga-ink-1);
  }
  .pin-label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .val {
    color: var(--ga-ink-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .val.from {
    color: var(--ga-green);
  }
  .node.picked {
    border-color: color-mix(in srgb, var(--ga-selection-line) 60%, var(--ga-line-2));
  }
  .node.bypass {
    opacity: 0.5;
  }
  .node.bypass .ntitle {
    text-decoration: line-through;
    text-decoration-color: var(--ga-ink-2);
  }
  .node.reroute {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--cat);
    border: 2px solid var(--ga-slot);
    box-shadow: none;
    cursor: grab;
  }
  .node.reroute.sel {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .node.reroute .port {
    opacity: 0;
    width: 10px;
    height: 10px;
    top: -1px;
  }
  .node.reroute .port:not(.out) {
    left: -6px;
  }
  .node.reroute .port.out {
    right: -6px;
  }
  .wire.live {
    transition: none;
  }
  .wire.bypassed {
    stroke-dasharray: 3 4;
    opacity: 0.4;
  }
  .gframe {
    position: absolute;
    border: 1px solid color-mix(in srgb, var(--fc) 40%, transparent);
    background: color-mix(in srgb, var(--fc) 5%, transparent);
    border-radius: 6px;
  }
  .fhead {
    display: flex;
    align-items: center;
    height: 26px;
    padding: 0 4px 0 6px;
    cursor: grab;
  }
  .flabel {
    background: none;
    border: 1px solid transparent;
    color: var(--ga-ink-1);
    font-size: var(--ga-text-meta);
    min-height: 20px;
    width: 60%;
    padding: 0 4px;
  }
  .flabel:hover,
  .flabel:focus {
    border-color: var(--ga-line-2);
  }
  .fx {
    margin-left: auto;
    min-height: 0;
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    background: none;
    color: var(--ga-ink-2);
  }
  .gframe:not(:hover) .fx {
    opacity: 0;
  }
  .marquee {
    position: absolute;
    border: 1px solid var(--ga-selection-line);
    background: color-mix(in srgb, var(--ga-selection-line) 10%, transparent);
    pointer-events: none;
  }
  .ctools {
    position: absolute;
    left: 10px;
    top: 10px;
    z-index: 4;
    display: flex;
    gap: 4px;
  }
  .ctools button {
    background: color-mix(in srgb, var(--ga-raise) 92%, transparent);
  }
  .row-actions {
    display: flex;
    gap: 6px;
    margin-top: 10px;
  }
  .modtrack {
    position: relative;
    height: 4px;
    margin: 0 2px;
    background: var(--ga-line-2);
    border-radius: 2px;
    cursor: ew-resize;
  }
  .modtrack::before {
    content: '';
    position: absolute;
    inset: -8px 0;
  }
  .modbar {
    position: absolute;
    top: -2px;
    height: 8px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--ga-green) 28%, transparent);
    border: 1px solid var(--ga-green);
    box-sizing: border-box;
  }
  .moddot {
    position: absolute;
    top: -3px;
    left: -4px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ga-green);
    box-shadow: 0 0 8px var(--ga-green);
    pointer-events: none;
  }
  .follows b {
    color: var(--ga-green);
    font-weight: 600;
  }
  .port {
    position: absolute;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--pin);
    border: 2px solid var(--ga-slot);
    cursor: crosshair;
  }
  .row .port {
    left: -7px;
  }
  .row .port.out {
    left: auto;
    right: -7px;
  }
  .liquid-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin: 10px 0; }
  .liquid-tabs button[aria-pressed='true'] { border-color: var(--ga-selection-ink); color: var(--ga-selection-ink); }
  .port.empty {
    background: var(--ga-card);
    border-color: var(--pin);
  }
  .port::before {
    content: '';
    position: absolute;
    inset: -6px;
  }
  .port.match {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ga-selection-line) 35%, transparent);
  }
  .port.hot {
    transform: scale(1.35);
    box-shadow: 0 0 0 3px var(--accent);
  }
  .port.replace {
    box-shadow: 0 0 0 3px var(--ga-amber, #e0a63a);
  }
  .tray {
    width: 260px;
    max-height: 340px;
    overflow: auto;
    display: grid;
    gap: 2px;
  }
  .tray .h {
    color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow);
    padding: 2px 6px 6px;
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
  }
  .v {
    display: block;
    width: 100%;
    text-align: left;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--ga-r-hard);
    padding: 6px 8px;
  }
  .v:hover,
  .v:focus-visible {
    background: var(--ga-raise);
  }
  .v b {
    display: block;
    font-weight: var(--ga-weight-control);
  }
  .v small {
    color: var(--mute);
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .v.danger b {
    color: #ffb4a8;
  }
  .chooser {
    position: absolute;
    inset: 0;
    margin: auto;
    width: 420px;
    height: fit-content;
    max-height: 90%;
    overflow: auto;
    background: var(--ga-card);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    padding: 16px;
    display: grid;
    gap: 6px;
    box-shadow: 0 20px 40px #000c;
    z-index: 30;
  }
  .chooser h3 {
    margin: 4px 0;
    font-size: var(--ga-text-body);
  }
  .chooser > button,
  .draft > button:first-child {
    text-align: left;
    display: grid;
    gap: 2px;
    padding: 8px 10px;
  }
  .chooser span {
    color: var(--mute);
  }
  .draft {
    display: flex;
    gap: 6px;
  }
  .draft > button:first-child {
    flex: 1;
  }
  .code-tabs {
    display: flex;
    gap: 6px;
    padding: 8px;
    border-bottom: 1px solid var(--line);
  }
  .code {
    flex: 1;
    margin: 0;
    padding: 12px;
    overflow: auto;
    font: 11px/1.5 ui-monospace, Menlo, monospace;
    color: var(--ga-ink-1);
    white-space: pre;
  }
  .divider {
    background: var(--ga-faceplate-bg, var(--ga-panel));
    border-left: 1px solid var(--line);
    border-right: 1px solid var(--line);
    cursor: col-resize;
    display: grid;
    place-items: center;
  }
  .divider i {
    width: 2px;
    height: 28px;
    background: var(--ga-line-2);
    border-radius: 2px;
  }
  .right {
    display: grid;
    grid-template-rows: auto 1fr;
    min-height: 0;
    background: var(--panel);
  }
  .view {
    padding: 10px;
    border-bottom: 1px solid var(--line);
  }
  .vtabs {
    display: flex;
    margin-bottom: 8px;
  }
  .props {
    padding: 12px;
    overflow: auto;
    min-height: 0;
  }
  .props h3 {
    margin: 0 0 2px;
    font-size: var(--ga-text-body);
  }
  .d {
    color: var(--mute);
    margin: 0 0 12px;
    line-height: 1.45;
  }
  .pr {
    display: grid;
    grid-template-columns: 110px 1fr 64px;
    gap: 8px;
    align-items: center;
    margin: 7px 0;
    color: var(--ga-ink-1);
  }
  .span2 {
    grid-column: 2 / 4;
  }
  /* Numbers read like the app's parameter rows: label and value on one line, the fader under them. */
  .pr.numeric {
    grid-template-columns: 1fr 64px;
    row-gap: 6px;
    margin: 0;
    padding: 7px 0;
    border-bottom: 1px solid var(--ga-line-1);
  }
  .pr.numeric .track {
    grid-column: 1 / 3;
    grid-row: 2;
  }
  /* The app-wide field skin is !important; the value must read like the
     inspector's parameter values (blue, unboxed) until it is hovered. */
  .pr.numeric .num {
    border-color: transparent !important;
    background-color: transparent !important;
    color: var(--ga-blue-300, var(--ga-ink-0)) !important;
    box-shadow: none !important;
  }
  .pr.numeric .num:hover,
  .pr.numeric .num:focus {
    border-color: var(--ga-line-2) !important;
    background-color: var(--ga-slot) !important;
  }
  /* A row's "On the layer" picker belongs to that row: the divider goes under it. */
  .pr.numeric:has(+ .pub) {
    border-bottom: none;
    padding-bottom: 4px;
  }
  .plabel {
    font-size: var(--ga-text-control);
    color: var(--ga-ink-1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .follows {
    grid-column: 2 / 4;
    color: var(--ga-green);
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  input[type='range'] {
    accent-color: var(--accent);
    padding: 0;
    background: none;
    border: none;
  }
  .sec {
    font-weight: 700;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow);
    text-transform: uppercase;
    letter-spacing: var(--ga-eyebrow-tracking);
    margin: 16px 0 6px;
    display: flex;
    justify-content: space-between;
  }
  .pub {
    display: flex;
    gap: 4px;
    margin: 0;
    padding: 0 0 7px;
    border-bottom: 1px solid var(--ga-line-1);
  }
  .pub select,
  .pub input {
    min-height: 22px;
    font-size: var(--ga-text-meta, 11px);
    color: var(--ga-ink-2);
  }
  .pub input {
    flex: 1;
  }
  .layer-controls {
    display: grid;
    gap: 2px;
    margin-bottom: 8px;
  }
  /* Flush with the section header and the panel's right edge. */
  .lc {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    background: none;
    border-color: transparent;
    padding: 0;
    text-align: left;
  }
  .lc i {
    font-style: normal;
    color: var(--ga-ink-3);
  }
  .lc.auto span {
    color: var(--ga-ink-2);
  }
  .next {
    background: var(--ga-card);
    border: 1px solid var(--ga-raise);
    border-radius: var(--ga-r-hard);
    padding: 4px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 12px;
    border-top: 1px solid var(--line);
    color: var(--ga-ink-2);
    background: var(--panel);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
  }
  .ok {
    color: var(--ga-green);
  }
  .bad {
    color: #ffb4a8;
  }
  .status {
    color: var(--ga-selection-ink);
  }
  .hint {
    color: var(--ga-ink-3);
  }
  @media (max-width: 1200px) {
    .main {
      grid-template-columns: 1fr 6px var(--right);
    }
    .lib {
      display: none;
    }
    .lib-toggle {
      display: none;
    }
  }
</style>
