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
  import { onDestroy, tick, untrack } from 'svelte';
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
  import { firstViableForm, formFor, soloGraph } from './audition';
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
    PORT_COLORS,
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
  import { inkDefs } from '../../forge/ink';
  import { FAMILY_LABELS, NODE_BY_TYPE, NODE_DEFS, defaultValues, inputPins, type NodeDef, type ParamDef } from './nodes';
  import { GRAPH_TEMPLATES, nodeHeight } from './templates';

  interface Props {
    graph?: ApparitionGraph;
  }
  let { graph: initial }: Props = $props();

  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const session = get(studioTarget);
  const target = session?.edit;

  // ── View state ───────────────────────────────────────────────────────
  let choosing = $state(!initial);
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
  let rightWidth = $state(400);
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
  let coreDiag = $state<{ token: DocToken; issues: string[] } | null>(null);
  const coreWork = new LatestWork<CoreValidation | null>(current, (r, t) => {
    coreDiag = { token: t, issues: r && !r.ok ? r.diagnostics.map(issueText) : [] };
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
  const soloForm = $derived(
    formFor(graph, selected ?? graph.wires.find((w) => w.id === selectedWire)?.from.node ?? null),
  );
  const autoForm = $derived(!result.bundle && !lastGood ? firstViableForm(graph) : null);
  const preview = $derived.by(() => {
    if (audition) return { graph: audition.graph, label: `Try · ${audition.label}` };
    if (view === 'solo' && soloForm)
      return { graph: soloGraph(graph, soloForm), label: `Solo · ${NODE_BY_TYPE.get(soloForm.type)?.label}` };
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
  let lastFrame: { jpeg: string; scene: string } | null = null;
  /** The candidate Random is judging, shown in the monitor while it holds. */
  let judgeStill = $state('');
  // While Random renders its candidates the monitor holds and shows them (one private preview at a time).
  const monitorScene = $derived(scene || lastGood?.scene || '');
  const monitorWarning = $derived(
    !scene && lastGood ? `Showing revision ${lastGood.revision} · ${firstIssue?.message ?? 'incomplete graph'}` : '',
  );
  function liveInkScene() {
    const bundle = previewResult.bundle;
    const ink = bundle?.manifest.stage.inkPlate;
    if (!bundle || !ink?.music || typeof ink.sceneId !== 'string') return;
    return apparitionParams(bundle, null, null, specterAudioMotion({ shaderId: ink.sceneId }));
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

  // ── Graph view ───────────────────────────────────────────────────────

  const NODE_W = 196;
  const HEAD = 30;
  const ROW = 20;
  // Hide unused controls when switching editions, while leaving existing
  // wires visible so the artist can detach or restore them.
  const defOf = (n: GraphNode): NodeDef | undefined => {
    const def = NODE_BY_TYPE.get(n.type);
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
    if (selected && !nodeById.has(selected)) selected = null;
    if (selectedWire && !graph.wires.some((w) => w.id === selectedWire)) selectedWire = null;
  });

  function outPoint(n: GraphNode, port: string) {
    const i = Math.max(0, defOf(n)?.outputs.findIndex((p) => p.key === port) ?? 0);
    return { x: n.x + NODE_W, y: n.y + HEAD + 4 + i * ROW + ROW / 2 };
  }
  function inPoint(n: GraphNode, port: string) {
    const def = defOf(n);
    const outs = def?.outputs.length ?? 0;
    const i = Math.max(0, def ? inputPins(def).findIndex((p) => p.key === port) : 0);
    return { x: n.x, y: n.y + HEAD + 4 + (outs + i) * ROW + ROW / 2 };
  }
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  const wireType = (w: GraphWire) =>
    defOf(nodeById.get(w.from.node)!)?.outputs.find((p) => p.key === w.from.port)?.type ?? 'scalar';
  const wires = $derived(
    graph.wires.flatMap((w) => {
      const a = nodeById.get(w.from.node);
      const b = nodeById.get(w.to.node);
      if (!a || !b || !w.id) return [];
      const p = outPoint(a, w.from.port);
      const q = inPoint(b, w.to.port);
      return [{ w, id: w.id, d: curve(p, q), p, q, type: wireType(w) }];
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
  let nodeDrag: { id: string; sx: number; sy: number; ox: number; oy: number; split: string | null } | null = null;
  let splitWire = $state<string | null>(null);
  let panDrag: { sx: number; sy: number; ox: number; oy: number } | null = null;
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
    const hit = e.target as HTMLElement;
    // Panels over the canvas keep their own clicks: capturing here would swallow them.
    if (hit.closest('.chooser, .pop')) return;
    if (e.button !== 0 || hit.closest('.node, .hit, .handle, .inline-x')) return;
    selected = null;
    selectedWire = null;
    panDrag = { sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
    capture(e);
  }
  function nodeDown(e: PointerEvent, n: GraphNode) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.port')) return;
    e.stopPropagation();
    tray = null;
    selected = n.id;
    selectedWire = null;
    begin('drag:' + n.id);
    nodeDrag = { id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, split: null };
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
      rightWidth = Math.min(640, Math.max(300, divider.w - (e.clientX - divider.sx)));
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
    if (nodeDrag) {
      const n = nodeById.get(nodeDrag.id);
      if (!n) return;
      n.x = Math.round(nodeDrag.ox + (e.clientX - nodeDrag.sx) / zoom);
      n.y = Math.round(nodeDrag.oy + (e.clientY - nodeDrag.sy) / zoom);
      splitWire = splittable(n) ? wireUnder(e) : null;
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
    if (wireDrag) {
      const d = wireDrag;
      wireDrag = null;
      const h = hoverAt(e);
      if (h?.ok) {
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
    panDrag = null;
    if (history.gesture?.startsWith('scrub:')) end();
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
    const q = t.query.trim().toLowerCase();
    const d = t.drag;
    const fits = (def: NodeDef) => {
      if (def.type === 'output' && graph.nodes.some((n) => n.type === 'output')) return false;
      if (!d) return true;
      return d.fixed === 'from'
        ? inputPins(def).some((p) => compatible(d.type, p.type)) && def.outputs.length > 0
        : def.outputs.some((p) => compatible(p.type, d.type));
    };
    const rank = (def: NodeDef) => (d && d.fixed === 'from' && ['geo', 'strands', 'blocks'].includes(d.type) ? (def.family === 'deform' ? 0 : 1) : 0);
    return NODE_DEFS.filter(fits)
      .filter((def) => !q || `${def.label} ${def.description}`.toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, q ? 8 : 5);
  }
  function placeNode(def: NodeDef, at: { x: number; y: number }) {
    const id = newNodeId(graph, def.type);
    graph.nodes.push({ id, type: def.type, x: Math.round(at.x), y: Math.round(at.y - 20), values: defaultValues(def) });
    return id;
  }
  function chooseTray(def: NodeDef) {
    const t = tray;
    tray = null;
    if (!t) return;
    edit(() => {
      const id = placeNode(def, t.at);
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
    if (!selected) return;
    const id = selected;
    edit(() => {
      graph.nodes = graph.nodes.filter((n) => n.id !== id);
      graph.wires = graph.wires.filter((w) => w.from.node !== id && w.to.node !== id);
    });
    selected = null;
  }

  function frame(ids: string[] | null) {
    if (!canvas) return;
    const list = ids ? graph.nodes.filter((n) => ids.includes(n.id)) : graph.nodes;
    if (!list.length) return;
    const rect = canvas.getBoundingClientRect();
    const xs = list.map((n) => n.x);
    const ys = list.map((n) => n.y);
    const w = Math.max(...xs) + NODE_W - Math.min(...xs);
    const h = Math.max(...list.map((n) => n.y + nodeHeight(n))) - Math.min(...ys);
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
      if (wireDrag || nodeDrag || panDrag || history.gesture) return cancelGestures();
      if (tray || pinMenu) return void ((tray = null), (pinMenu = null));
      if (randomOpen) return leaveRandom(false);
      if (typing) return (e.target as HTMLElement).blur();
      if (choosing) return void (choosing = false);
      return close();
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
    if (mod) return;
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
      if (e.key === 'ArrowLeft') n.x -= step;
      if (e.key === 'ArrowRight') n.x += step;
      if (e.key === 'ArrowUp') n.y -= step;
      if (e.key === 'ArrowDown') n.y += step;
    }
  }
  function keyUp(e: KeyboardEvent) {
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
  const GLYPH: Record<string, string> = {
    strands: '〰', blocks: '▦', geo: '▲', scalar: '#', color: '◆', field: '◎', material: '◐', glass: '◇',
    light: '☀', camera: '⌖', smoke: '≋', fluid: '≈',
  };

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
  const CANDIDATES = 4;
  /** A typed seed replays exactly that draw. Roll renders several candidates
   *  in the private preview and keeps the one that judges best (judge.ts). */
  async function roll(seed?: number) {
    rOriginal ??= JSON.stringify(graph);
    const base: ApparitionGraph = JSON.parse(rOriginal);
    const draw = (s: number) => randomize(base, { mode: rMode, seed: s, intensity: rIntensity, locks: rLocks, selection: rMode === 'mutate' ? selected : null, set: rSet });
    const token = ++rollToken;
    const live = () => token === rollToken;
    let chosen: { seed: number; graph: ApparitionGraph } | null = null;
    let reason = '';
    if (seed !== undefined) {
      const r = draw(seed);
      if (r.graph) chosen = { seed, graph: r.graph };
      else reason = r.reason ?? 'No candidate';
    } else {
      const first = crypto.getRandomValues(new Uint32Array(1))[0];
      let best: { seed: number; graph: ApparitionGraph; score: number; why: string[] } | null = null;
      for (let i = 0; i < CANDIDATES && live(); i++) {
        const s = (first + Math.imul(i, 0x9e3779b1)) >>> 0;
        const r = draw(s);
        if (!r.graph) {
          reason = r.reason ?? 'No candidate';
          continue;
        }
        judging = `Rendering candidate ${i + 1} of ${CANDIDATES}`;
        const bundle = compileGraph(r.graph).bundle;
        const verdict = bundle ? await renderAndJudge(apparitionParams(bundle), () => !live()) : null;
        if (verdict && live()) judgeStill = verdict.jpeg;
        const score = verdict?.score ?? 0.01;
        if (!best || score > best.score) best = { seed: s, graph: r.graph, score, why: verdict?.why ?? [] };
        if (score >= 0.97) break;
      }
      if (!live()) return;
      judging = '';
      judgeStill = '';
      if (best) chosen = best;
      if (best && best.score < 0.5) reason = `Best of ${CANDIDATES} still reads weak: ${best.why.join(', ') || 'low score'}`;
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
    if (lastFrame && own && lastFrame.scene === own) return lastFrame.jpeg;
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
    NODE_DEFS.filter((d) => d.type !== 'output' || !graph.nodes.some((n) => n.type === 'output')).filter(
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
            <div class="seg">
              {#each [['surprise', 'Surprise me'], ['mutate', 'Mutate selection'], ['similar', 'More like this']] as [id, label]}
                <button class:on={rMode === id} onclick={() => (rMode = id as RandomMode)}>{label}</button>
              {/each}
            </div>
            {#if rMode === 'surprise'}
              <div class="row">
                <span class="lbl">From</span>
                <select aria-label="Recipes" value={rSet} onchange={(e) => (rSet = e.currentTarget.value as RecipeSet)}>
                  {#each RECIPE_SETS as [id, label]}<option value={id}>{label}</option>{/each}
                </select>
              </div>
            {/if}
            <div class="row">
              <span class="lbl">Intensity</span>
              <div class="seg">
                {#each ['low', 'medium', 'wild'] as id}
                  <button class:on={rIntensity === id} onclick={() => (rIntensity = id as Intensity)}>{id[0].toUpperCase() + id.slice(1)}</button>
                {/each}
              </div>
            </div>
            <div class="row">
              <span class="lbl">Lock</span>
              <div class="chips">
                {#each LOCKS as lock}
                  <button
                    class="chip"
                    class:on={rLocks.includes(lock)}
                    onclick={() => (rLocks = rLocks.includes(lock) ? rLocks.filter((l) => l !== lock) : [...rLocks, lock])}
                    >{lock[0].toUpperCase() + lock.slice(1)}</button
                  >
                {/each}
              </div>
            </div>
            {#if rMode === 'mutate' && !selected}<small>No node selected: the whole draft may change.</small>{/if}
            <div class="row">
              <span class="lbl">Seed</span>
              <div class="seed-ctl">
                <input
                  class="seed"
                  type="number"
                  value={rSeed}
                  onchange={(e) => roll(e.currentTarget.valueAsNumber >>> 0)}
                  aria-label="Seed"
                />
                <button class="icon" disabled={rAt <= 0} onclick={() => step(-1)} aria-label="Previous">‹</button>
                <button class="icon" disabled={rAt >= rTrail.length - 1} onclick={() => step(1)} aria-label="Next">›</button>
                <button class="primary-soft" disabled={!!judging} onclick={() => roll()}>Roll</button>
              </div>
            </div>
            {#if judging}<small class="hint" role="status">{judging}…</small>
            {:else if rWhy}<small class="warn">{rWhy}{rAt < 0 ? '. The draft is unchanged.' : '.'}</small>{/if}
            <div class="row end">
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
      <button class="icon close" onclick={close} aria-label="Close">✕</button>
    </header>

    <div class="main" class:nolib={!libOpen}>
      {#if libOpen}
        <aside class="lib" aria-label="Nodes">
          <input class="search" type="search" placeholder="Search nodes   Tab" bind:value={libQuery} aria-label="Search nodes" />
          <div class="lib-list">
            {#each families as family}
              {@const list = shownDefs.filter((d) => d.family === family)}
              {#if list.length}
                <div class="fam"><span class="sw {family}"></span>{FAMILY_LABELS[family]}</div>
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
                      selectedWire = c.id;
                      selected = null;
                      tray = null;
                    }}
                  />
                  <path
                    d={c.d}
                    class="wire t-{c.type}"
                    class:sel={selectedWire === c.id}
                    class:faded
                    class:moving={wireDrag?.moving === c.id}
                    class:split={splitWire === c.id}
                  />
                {/each}
                {#if wireDrag}
                  {@const anchor = nodeById.get(wireDrag.end.node)}
                  {#if anchor}
                    {@const fixed = wireDrag.fixed === 'from' ? outPoint(anchor, wireDrag.end.port) : inPoint(anchor, wireDrag.end.port)}
                    <path
                      d={wireDrag.fixed === 'from' ? curve(fixed, wireDrag) : curve(wireDrag, fixed)}
                      class="wire dragging t-{wireDrag.type}"
                      class:bad={wireDrag.hover && !wireDrag.hover.ok}
                    />
                  {/if}
                {/if}
              </svg>
              {#each wires.filter((c) => c.id === selectedWire && !wireDrag) as c (c.id)}
                <button
                  class="inline-x"
                  style="left: {(c.p.x + c.q.x) / 2 - 9}px; top: {(c.p.y + c.q.y) / 2 - 9}px"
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
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="node"
                  class:sel={selected === n.id}
                  class:faded={traced && !traced.has(n.id)}
                  class:issue={result.issues.some((i) => i.node === n.id)}
                  style="left: {n.x}px; top: {n.y}px; width: {NODE_W}px;"
                  onpointerdown={(e) => nodeDown(e, n)}
                >
                  <div class="nhead"><span class="sw {def?.family ?? 'output'}"></span>{def?.label ?? n.type}</div>
                  <div class="rows">
                    {#each def?.outputs ?? [] as p}
                      {@const h = wireDrag?.hover}
                      <div class="row out">
                        <span>{p.label}</span><span class="glyph">{GLYPH[p.type] ?? ''}</span>
                        <span
                          class="port t-{p.type}"
                          class:match={wireDrag?.fixed === 'to' && compatible(p.type, wireDrag.type)}
                          class:hot={h?.node === n.id && h.port === p.key}
                          data-port-node={n.id}
                          data-port={p.key}
                          data-side="from"
                          data-type={p.type}
                          onpointerdown={(e) => outDown(e, n, p.key, p.type)}
                          title={`${p.label} · ${p.type}`}
                        ></span>
                      </div>
                    {/each}
                    {#each def ? inputPins(def) : [] as p}
                      {@const wired = !!wiredPin(n.id, p.key)}
                      {@const h = wireDrag?.hover}
                      <div class="row in">
                        <span
                          class="port t-{p.type}"
                          class:empty={!wired}
                          class:match={wireDrag?.fixed === 'from' && compatible(wireDrag.type, p.type) &&
                            acceptsControl(def!, p.type, nodeById.get(wireDrag.end.node)?.type)}
                          class:hot={h?.node === n.id && h.port === p.key}
                          class:replace={h?.node === n.id && h.port === p.key && h.replace}
                          data-port-node={n.id}
                          data-port={p.key}
                          data-side="to"
                          data-type={p.type}
                          onpointerdown={(e) => inDown(e, n, p.key, p.type)}
                          title={`${p.label} · ${p.type}${p.multi ? ' · several' : ''}`}
                        ></span>
                        <span class="glyph">{GLYPH[p.type] ?? ''}</span>
                        <span class="pin-label">{p.label}</span>
                        {#if wired}
                          <span class="val from">← {defOf(nodeById.get(wiredPin(n.id, p.key)!.from.node)!)?.label?.split(' ')[0] ?? ''}</span>
                        {:else if n.values[p.key] !== undefined}
                          {#if Array.isArray(n.values[p.key])}<span class="chip-c" style="background: {hex(n.values[p.key])}"></span>{:else}<span class="val">{shortValue(n.values[p.key])}</span>{/if}
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>

            {#if tray}
              {@const list = trayChoices(tray)}
              <div class="pop tray" style="left: {tray.x}px; top: {tray.y}px" onpointerdown={(e) => e.stopPropagation()} role="menu" tabindex="-1">
                <div class="h">
                  {tray.drag ? (tray.drag.moving ? 'Reroute this branch' : 'Connect to…') : selectedWire && !tray.drag ? 'Cable' : 'Add node'}
                </div>
                {#if !tray.drag || !selectedWire}
                  <!-- svelte-ignore a11y_autofocus -->
                  <input class="search" placeholder="Search" bind:value={tray.query} autofocus onkeydown={(e) => e.key === 'Enter' && list[0] && chooseTray(list[0])} />
                {/if}
                {#each list as def (def.type)}
                  <button class="v" onclick={() => chooseTray(def)}><b>{def.label}</b><small>{def.description}</small></button>
                {/each}
                {#if tray.drag?.moving || (!tray.drag && selectedWire)}
                  <button class="v danger" onclick={() => disconnect(tray?.drag?.moving ?? selectedWire)}><b>Disconnect</b><small>Remove this branch only</small></button>
                {/if}
              </div>
            {/if}
            {#if pinMenu}
              {@const pm = pinMenu}
              <div class="pop tray" style="left: {pm.x}px; top: {pm.y}px" onpointerdown={(e) => e.stopPropagation()} role="menu" tabindex="-1">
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
              <button class:on={view === 'solo'} disabled={!soloForm} onclick={() => (view = 'solo')} title={soloForm ? '' : 'Select a form or something it feeds'}>Solo</button>
              <button class:on={view === 'stage'} disabled={!destParams || stageFull} onclick={() => (view = 'stage')} title={destParams ? '' : 'No Stage to preview in'}>In Stage</button>
            </div>
          </div>
          <Monitor
            onframe={(jpeg, shown) => (lastFrame = { jpeg, scene: shown })}
            scene={monitorScene}
            liveScene={liveInkScene}
            hold={!!judging}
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
            {#each selectedDef.params.filter((p) => selectedNode?.type !== 'matterSystem' || p.key === 'preset' || liquidGroup(p.key) === (liquid ? liquidTab : 'Material')) as p (p.key)}
              {@const wire = wiredPin(selectedNode.id, p.key)}
              {#if selectedNode.type === 'matterSystem' && p.key === 'stageCollision'}
                <p class="d hint">For liquid presets, move the emitter with the layer pad. Negative gravity Y pulls down. Drive Splash impulse with a kick.</p>
              {/if}
              <div class="pr property-row" class:numeric={!wire && (p.kind === 'number' || p.kind === 'int')}>
                <span class="plabel">{p.label}</span>
                {#if wire}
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
    padding: 12px;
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
    width: min(1680px, 98vw);
    height: min(980px, 96vh);
    display: grid;
    grid-template-rows: var(--ga-bar-h) 1fr 26px;
    background: var(--ga-faceplate-bg, var(--ga-panel));
    color: var(--ga-ink-1);
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard);
    box-shadow: inset 0 1px 0 var(--ga-metal-hi, rgba(255, 255, 255, 0.08)), 0 24px 80px rgba(0, 0, 0, 0.58);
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
    width: 330px;
    display: grid;
    gap: 8px;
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
  /* Random's rows share one grid: labels in a fixed column, every
     control filling the column beside them to the same right edge. */
  .random > .row {
    display: grid;
    grid-template-columns: 56px minmax(0, 1fr);
    column-gap: 8px;
    align-items: center;
  }
  .random > .row:has(> .chips) {
    align-items: start;
  }
  .random > .row:has(> .chips) > .lbl {
    line-height: var(--ga-control-h-sm);
  }
  .random > .row > select {
    width: 100%;
  }
  .random > .row.end {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }
  .random > small {
    padding-left: 64px;
  }
  .lbl {
    color: var(--mute);
  }
  .chips {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
  }
  .chip {
    padding: 0 6px;
    border-radius: var(--ga-r-hard);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .seed-ctl {
    display: flex;
    gap: 4px;
    align-items: center;
    min-width: 0;
  }
  .seed-ctl .seed {
    flex: 1;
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
    grid-template-columns: 200px 1fr 6px var(--right);
    min-height: 0;
  }
  .main.nolib {
    grid-template-columns: 1fr 6px var(--right);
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
  .sw.ink { background: #f58166; }
  .sw.particle {
    background: #fde047;
  }
  .sw.form {
    background: #d99a5b;
  }
  .sw.deform {
    background: #b07ee8;
  }
  .sw.look {
    background: #5fb6d9;
  }
  .sw.signal {
    background: var(--ga-green);
  }
  .sw.output {
    background: var(--ga-ink-0);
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
  .graph-space {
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
  .t-strands,
  .t-blocks,
  .t-geo {
    stroke: #d99a5b;
    --pin: #d99a5b;
  }
  .t-scalar {
    stroke: var(--ga-green);
    --pin: var(--ga-green);
  }
  .t-color {
    stroke: var(--ga-amber, #e0a63a);
    --pin: var(--ga-amber, #e0a63a);
  }
  .t-material,
  .t-glass {
    stroke: #5fb6d9;
    --pin: #5fb6d9;
  }
  .t-field {
    stroke: #b07ee8;
    --pin: #b07ee8;
  }
  .t-light {
    stroke: var(--ga-ink-0);
    --pin: var(--ga-ink-0);
  }
  .t-camera,
  .t-smoke,
  .t-fluid {
    stroke: var(--ga-ink-1);
    --pin: var(--ga-ink-1);
  }
  .t-matter,
  .t-cloth,
  .t-surface,
  .t-particles,
  .t-environment {
    stroke: #5fb6d9;
    --pin: #5fb6d9;
  }
  /* Mercurial World parts */
  .t-pelagic, .t-school, .t-plankton, .t-thermocline, .t-mercury, .t-creatures, .t-tendrils,
  .t-relics, .t-garden, .t-palette, .t-response, .t-flight, .t-coating {
    stroke: #d98ab8;
    --pin: #d98ab8;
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
    display: flex;
    gap: 7px;
    align-items: center;
    height: 30px;
    padding: 0 10px;
    font-weight: var(--ga-weight-control);
    font-size: var(--ga-text-control);
    border-bottom: 1px solid var(--ga-line-2);
    cursor: grab;
  }
  .rows {
    padding: 4px 0;
  }
  .row.out,
  .row.in {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 20px;
    padding: 0 10px;
    color: var(--ga-ink-1);
  }
  .row.out {
    justify-content: flex-end;
  }
  .glyph {
    font-size: var(--ga-text-micro);
    color: var(--ga-ink-2);
    width: 12px;
    text-align: center;
  }
  .pin-label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .val {
    margin-left: auto;
    color: var(--ga-ink-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .val.from {
    color: var(--ga-green);
  }
  .chip-c {
    margin-left: auto;
    width: 14px;
    height: 10px;
    border-radius: var(--ga-r-hard);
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
  .row.in .port {
    left: -7px;
  }
  .row.out .port {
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
