/**
 * Ghost Arcade Pro's Desktop Link: the Pro workspace talking to a Ghost Arcade desktop on the same
 * Wi-Fi, over the paired WebSocket the phone companion uses. Linked, Paint's stage lines also stream
 * to a light-painting layer on the desktop, with pressure, and the hovering Pencil shows a crosshair
 * on the projection.
 */
import { DesktopSender } from '../desktopSender';
import { DesktopFeedPreview } from '../desktopFeed';
import { DESK_BOUNCE_DEFAULT, readBounces, type DeskBounce } from './desktopBounce';
import { createFluxLink } from '../fluxLink';
import { readVjDeck, type VjDeck } from './desktopDeck';
import { LiveInputSender } from './liveInputSender';
import { deskInstrument, type DeskInstrument } from './touchStage';
import { rememberedDesktopSocket } from '../companionLink';
import { PAIRING_RESET_CLOSE_CODE, rememberPairingToken, withPairingToken } from '../../../remote/remotePairing';
import { desktopBrush, type LinkTarget } from './desktopLink';
import { desktopPoints, linesDiff, strokeSig } from './stageLinesSync';
import type { PaintDoc, Stroke } from './paint/paintDoc';
import type { LiveStroke } from './paint/brushRenderer';
import { feedSourceSrc, LinesFeed, LINES_FEED_NAME, type FeedStatus } from './linesFeed';
import { CORNERS, diffMessages, readDesktopLayer, type DesktopWarpLayer, type Handle } from './desktopWarp';

export type DeskTool = 'points' | 'warp' | 'curves' | 'mask';

export type LinkState = 'off' | 'connecting' | 'linked' | 'lost';
export type DesktopLayer = { id: string; name: string };

const SERVER_KEY = 'ghost-arcade_server_url';
const TARGET_KEY = 'ga-pro-desktop-paint-layer';
const PINS_KEY = 'ga-pro-desktop-pins';
const LINES_AS_KEY = 'ga-pro-lines-as';
const FEED_LAYER_KEY = 'ga-pro-lines-feed-layer';
/** Pins belong to one mesh of one layer: a resized mesh starts with none. */
const pinsKey = (l: DesktopWarpLayer) => (l.mesh ? `${l.id}:${l.mesh.rows}x${l.mesh.cols}` : '');

class DesktopLink {
  state = $state<LinkState>('off');
  host = $state('');
  error = $state('');
  /** The desktop's light-painting layers (from its sync). */
  layers = $state<DesktopLayer[]>([]);
  /** The layer strokes go to. */
  target = $state<string | null>(null);
  /** Stream Paint's stage lines to the desktop while linked. */
  stream = $state(true);
  /** The desktop's layers with a warp (corners or mesh), y down, and its selected layer and output size. */
  warp = $state.raw<DesktopWarpLayer[]>([]);
  selected = $state<string | null>(null);
  size = $state({ width: 1920, height: 1080 });
  /** The desktop's output picture (an object URL of its latest preview frame) while someone watches it. */
  preview = $state<string | null>(null);
  private watchers = 0;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  private previewWidth = 640;
  /**
   * How stage lines reach the desktop: as strokes on its light-painting layer (editable there), or as
   * a picture drawn by this iPad (exactly as here: draw-on timing, shader brushes) on any of its layers.
   */
  linesAs = $state<'strokes' | 'picture'>('strokes');
  feedLayer = $state<string | null>(null);
  feedStatus = $state<FeedStatus>('off');
  feedError = $state('');
  private feed: LinesFeed | null = null;
  /** What the desktop understands (its sync's `capabilities`); a released desktop sends none. */
  capabilities = $state.raw<string[]>([]);
  /** Each desktop layer's Touch Stage pad, by id. */
  kinds = $state.raw<Record<string, DeskInstrument>>({});
  /** The Touch Stage is open (in place of the mapping tools). */
  stage = $state(false);
  /** The Touch Stage's Pencil, fingers and tilt, about 60 times a second while it is open. */
  readonly live = new LiveInputSender((m) => this.send(m));
  /** Light Bounce for each desktop light painting (from the layer that lights from it), by its id. */
  bounces = $state.raw<Record<string, DeskBounce>>({});
  private depthSender: DesktopSender | null = null;
  private depthPreview: DesktopFeedPreview | null = null;
  /** The iPad's LiDAR depth going to the desktop as relief: off, starting, or what the desktop said. */
  depthStatus = $state('');
  depthOn = $state(false);
  /** The desktop's live deck (its vj_clips_sync): crossfader, macros, snapshots. Null until it sends one. */
  vj = $state.raw<VjDeck | null>(null);
  /** Until when a control moved here keeps its value against the desktop's echo (no bounce while dragging). */
  private vjHold = 0;
  /** Play's Flux pad also plays the desktop's output. */
  fluxToDesk = $state(false);
  /** Flux to the desktop, rate-limited, released when the link or the pad stops. */
  readonly flux = ((self: DesktopLink) => createFluxLink({ get readyState() { return self.ws?.readyState ?? 3; }, send: (text: string) => self.ws?.send(text) }))(this);
  /** Editing the desktop's mapping: the tool, the picked point and the undo steps, shared by the editor and the side panels. */
  tool = $state<DeskTool>('points');
  point = $state<Handle | null>(null);
  undoCount = $state(0);
  private undoSteps: DesktopWarpLayer[] = [];
  /** Mesh points the Warp brush leaves alone, per layer and mesh size ("row,col"); kept on this iPad. */
  pins = $state.raw<Record<string, string[]>>({});
  /** Layers edited here in the last moment: the desktop's sync does not overwrite them mid-gesture. */
  private held = new Map<string, number>();
  private sent = new Map<string, DesktopWarpLayer>();
  private flushQueued = false;
  private ws: WebSocket | null = null;
  private last: LinkTarget | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private stroking = false;
  private liveStroke: { look: Pick<Stroke, 'id' | 'brush' | 'color' | 'size' | 'opacity'>; points: { x: number; y: number }[] } | null = null;
  /** Strokes streamed live (id → what the desktop drew), so the painting's next change does not send them twice. */
  private streamed = new Map<string, string>();
  private linesFrom: PaintDoc | null = null;
  private linesTo: PaintDoc | null = null;
  private linesTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    try { this.target = localStorage.getItem(TARGET_KEY); } catch { /* */ }
    try { this.linesAs = localStorage.getItem(LINES_AS_KEY) === 'picture' ? 'picture' : 'strokes'; this.feedLayer = localStorage.getItem(FEED_LAYER_KEY); } catch { /* */ }
    try {
      const v = JSON.parse(localStorage.getItem(PINS_KEY) || '{}');
      if (v && typeof v === 'object') for (const [k, list] of Object.entries(v)) if (Array.isArray(list)) this.pins[k] = list.filter((x): x is string => typeof x === 'string' && /^\d{1,2},\d{1,2}$/.test(x)).slice(0, 1024);
    } catch { /* */ }
  }

  /** The remembered desktop (from an earlier pairing here or in the companion), if any. */
  remembered() { return rememberedDesktopSocket(); }

  connectRemembered(): boolean {
    const r = rememberedDesktopSocket();
    if (!r) return false;
    const u = new URL(r.url);
    const token = u.searchParams.get('pair') || '';
    u.search = '';
    this.connect({ url: u.toString(), token, host: r.host });
    return true;
  }

  /** `retrying`: a lost link trying again (it stays "lost" until it is back). */
  connect(t: LinkTarget, retrying = false) {
    this.close(false);
    this.last = t;
    this.host = t.host;
    this.error = '';
    this.state = retrying ? 'lost' : 'connecting';
    let socket: WebSocket;
    try { socket = new WebSocket(withPairingToken(t.url, t.token)); } catch { this.fail('That desktop address is not valid.'); return; }
    this.ws = socket;
    const timeout = setTimeout(() => {
      if (this.ws !== socket || this.state === 'linked') return;
      if (this.state === 'lost') { socket.close(); return; } // onclose tries again
      this.ws = null; socket.close(); this.fail(`No answer from ${t.host}. Is Ghost Arcade open there, on the same Wi-Fi?`);
    }, 8000);
    socket.onopen = () => {
      if (this.ws !== socket) return;
      clearTimeout(timeout);
      this.state = 'linked';
      this.tries = 0;
      try { localStorage.setItem(SERVER_KEY, t.url); } catch { /* */ }
      rememberPairingToken(t.token);
      this.send({ type: 'sync_request' });
    };
    socket.onmessage = (e) => { if (this.ws === socket) this.receive(e.data); };
    socket.onclose = (e) => {
      clearTimeout(timeout);
      if (this.ws !== socket) return;
      const was = this.state === 'linked';
      this.ws = null;
      this.stroking = false;
      if (e.code === PAIRING_RESET_CLOSE_CODE) { this.fail('The desktop reset its pairing. Scan its QR code again.'); this.last = null; return; }
      if (was || this.state === 'lost') { this.state = 'lost'; this.reconnect(); return; }
      if (this.state === 'connecting') this.fail(`Could not link to ${t.host}.`);
    };
  }

  private reconnect() {
    clearTimeout(this.retry);
    if (!this.last) return;
    const wait = Math.min(15000, 1000 * 2 ** this.tries++);
    this.retry = setTimeout(() => { if (this.last && this.state === 'lost') this.connect(this.last, true); }, wait);
  }

  private fail(message: string) { this.state = 'off'; this.error = message; }

  private receive(data: unknown) {
    if (typeof data !== 'string' || data.length > 20_000_000) return;
    let msg: { type?: string; layerId?: unknown; project?: { width?: unknown; height?: unknown; selectedLayerId?: unknown; layers?: { id?: unknown; name?: unknown; type?: unknown }[] } };
    try { msg = JSON.parse(data); } catch { return; }
    if (msg.type === 'select_layer' && typeof msg.layerId === 'string') { this.selected = msg.layerId; return; }
    if (msg.type === 'phone_camera_answer' || msg.type === 'phone_camera_ice' || msg.type === 'phone_vision_status') { void this.feed?.receive(msg as never).catch(() => undefined); return; }
    if (msg.type === 'output_preview_frame') { this.showFrame((msg as { jpeg?: unknown }).jpeg); return; }
    if (msg.type === 'vj_clips_sync') { this.takeDeck((msg as { vjClips?: unknown }).vjClips); return; }
    if (msg.type !== 'sync' || !Array.isArray(msg.project?.layers)) return;
    const p = msg.project!;
    const caps = (msg as { capabilities?: unknown }).capabilities;
    this.capabilities = Array.isArray(caps) ? caps.filter((c): c is string => typeof c === 'string').slice(0, 64) : [];
    this.bounces = readBounces(p.layers!);
    this.kinds = Object.fromEntries(p.layers!.filter((l) => l && typeof l.id === 'string').map((l) => [l.id as string, deskInstrument(l)]));
    if (typeof p.width === 'number' && typeof p.height === 'number' && p.width > 0 && p.height > 0) this.size = { width: p.width, height: p.height };
    if (typeof p.selectedLayerId === 'string' || p.selectedLayerId === null) this.selected = p.selectedLayerId as string | null;
    const now = performance.now();
    const local = new Map(this.warp.map((l) => [l.id, l]));
    this.warp = p.layers!.map((raw) => {
      const l = readDesktopLayer(raw);
      if (!l) return null;
      const mine = local.get(l.id);
      return mine && (this.held.get(l.id) ?? 0) > now ? mine : l;
    }).filter((l): l is DesktopWarpLayer => !!l);
    this.layers = msg.project!.layers!
      .filter((l) => l && l.type === 'lightpainting' && typeof l.id === 'string')
      .map((l) => ({ id: l.id as string, name: typeof l.name === 'string' && l.name ? l.name.slice(0, 60) : 'Light painting' }));
    if (!this.layers.some((l) => l.id === this.target)) this.setTarget(this.layers[0]?.id ?? null);
  }

  /** Draw on a desktop light painting from the Touch Stage (its own layer, not the stage lines' target). */
  neonStart(layerId: string, brush: Record<string, unknown>) { this.send({ type: 'lightpainting_stroke_start', layerId, brush }); }
  neonPoint(layerId: string, x: number, y: number, pressure: number, timestamp: number) {
    this.send({ type: 'lightpainting_stroke_point', layerId, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), pressure, timestamp });
  }
  neonEnd(layerId: string) { this.send({ type: 'lightpainting_stroke_end', layerId }); }
  /** Light Bounce for a light painting: on/off and how the light falls (`continuous`: a slider's drag, one undo step there). */
  setBounce(layerId: string, bounce: Partial<DeskBounce> & { relief?: 'depth' | 'none' }, continuous = false) {
    const { relief, ...look } = bounce;
    const had = this.bounces[layerId];
    if (had || look.enabled) this.bounces = { ...this.bounces, [layerId]: { ...(had ?? DESK_BOUNCE_DEFAULT), ...look } };
    this.send({ type: 'lightpainting_bounce', layerId, bounce, continuous });
    void relief;
  }
  /** Send the LiDAR depth picture to the desktop, where Light Bounce reads it as the wall's relief. */
  async startDepth(layerId: string) {
    this.stopDepth();
    if (!this.ws) return;
    this.depthOn = true;
    this.depthStatus = 'Starting the LiDAR…';
    const canvas = document.createElement('canvas');
    const preview = new DesktopFeedPreview(canvas, 'depth', (e) => (this.depthStatus = e));
    this.depthPreview = preview;
    try {
      await preview.start();
      if (this.depthPreview !== preview || !this.ws) return;
      const sender = new DesktopSender(this.ws, (text) => (this.depthStatus = text));
      this.depthSender = sender;
      await sender.start(canvas, 'depth');
      this.setBounce(layerId, { relief: 'depth' });
    } catch (e) {
      if (this.depthPreview === preview) { this.depthStatus = (e as Error).message || 'The LiDAR could not start.'; this.stopDepth(false); }
    }
  }
  stopDepth(clear = true) {
    this.depthSender?.stop();
    this.depthSender = null;
    this.depthPreview?.destroy();
    this.depthPreview = null;
    this.depthOn = false;
    if (clear) this.depthStatus = '';
  }

  private takeDeck(raw: unknown) {
    const next = readVjDeck(raw);
    if (!next) return;
    const mine = this.vj;
    // A fader or macro moved here a moment ago keeps its value until the desktop has caught up.
    this.vj = mine && performance.now() < this.vjHold ? { ...next, crossfaderValue: mine.crossfaderValue, macros: mine.macros } : next;
  }
  /** Play the desktop's deck: a crossfader, macro or snapshot message, reflected here at once. */
  deck(msg: Record<string, unknown> & { type: string }, local?: Partial<VjDeck>) {
    if (!this.send(msg)) return;
    if (local && this.vj) { this.vj = { ...this.vj, ...local }; this.vjHold = performance.now() + 600; }
  }

  pinsFor(l: DesktopWarpLayer): ReadonlySet<string> { return new Set(this.pins[pinsKey(l)] ?? []); }
  togglePin(l: DesktopWarpLayer, key: string) {
    const k = pinsKey(l);
    if (!k) return;
    const now = new Set(this.pins[k] ?? []);
    if (now.has(key)) now.delete(key); else now.add(key);
    this.setPins(k, [...now]);
  }
  clearPins(l: DesktopWarpLayer) { this.setPins(pinsKey(l), []); }
  private setPins(k: string, list: string[]) {
    const next = { ...this.pins };
    if (list.length) next[k] = list; else delete next[k];
    // Only a few dozen layers' worth are kept.
    const keys = Object.keys(next);
    for (const old of keys.slice(0, Math.max(0, keys.length - 64))) delete next[old];
    this.pins = next;
    try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* */ }
  }

  setTarget(id: string | null) {
    this.target = id;
    try { if (id) localStorage.setItem(TARGET_KEY, id); else localStorage.removeItem(TARGET_KEY); } catch { /* */ }
  }

  send(msg: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    try { this.ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  /** Pick the layer on the desktop too (its selection follows). */
  selectLayer(id: string) { this.selected = id; this.send({ type: 'select_layer', layerId: id }); }

  /**
   * A layer edited here: shown at once, and the points that changed go to the desktop at most once a
   * frame (control_point / mesh_point, the messages every desktop takes).
   */
  editLayer(next: DesktopWarpLayer) {
    const before = this.warp.find((l) => l.id === next.id);
    if (!before) return;
    if (!this.sent.has(next.id)) this.sent.set(next.id, before);
    this.held.set(next.id, performance.now() + 1500);
    this.warp = this.warp.map((l) => (l.id === next.id ? next : l));
    if (this.flushQueued) return;
    this.flushQueued = true;
    requestAnimationFrame(() => this.flush());
  }
  private flush() {
    this.flushQueued = false;
    for (const [id, from] of this.sent) {
      const now = this.warp.find((l) => l.id === id);
      if (!now) continue;
      for (const m of diffMessages(from, now)) this.send(m);
    }
    this.sent.clear();
  }
  /** Remember the layer as it was, for Undo (60 steps). */
  pushUndo(before: DesktopWarpLayer) {
    this.undoSteps.push(before);
    if (this.undoSteps.length > 60) this.undoSteps.shift();
    this.undoCount = this.undoSteps.length;
  }
  /** Put the last edited layer back as it was (on the desktop too). */
  undo() {
    const before = this.undoSteps.pop();
    this.undoCount = this.undoSteps.length;
    if (!before) return;
    const now = this.warp.find((l) => l.id === before.id);
    if (!now) return;
    if (now.mode === before.mode && now.mesh?.rows === before.mesh?.rows && now.mesh?.cols === before.mesh?.cols) this.editLayer(before);
    else if (before.mode === 'mesh') this.meshLayer(before);
    else this.cornersLayer(before);
  }
  /** One undo step, then the edit. */
  commit(next: DesktopWarpLayer) {
    const now = this.warp.find((l) => l.id === next.id);
    if (now) this.pushUndo(now);
    this.editLayer(next);
  }
  /** A layer's opacity (0..1) or visibility on the desktop. */
  setParam(id: string, param: 'opacity' | 'visible', value: number | boolean) {
    this.held.set(id, performance.now() + 1500);
    this.warp = this.warp.map((l) => (l.id !== id ? l : param === 'opacity' ? { ...l, opacity: value as number } : { ...l, visible: value as boolean }));
    this.send({ type: 'parameter', layerId: id, param, value });
  }
  /** Back to four corners on the desktop, the corners first so the picture does not jump. */
  cornersLayer(l: DesktopWarpLayer) {
    this.held.set(l.id, performance.now() + 1500);
    this.warp = this.warp.map((x) => (x.id === l.id ? { ...l, mode: 'corners' } : x));
    for (const c of CORNERS) this.send({ type: 'control_point', layerId: l.id, corner: c, position: { x: Math.round(l.corners[c].x * 1e5) / 1e5, y: Math.round((1 - l.corners[c].y) * 1e5) / 1e5 } });
    this.send({ type: 'warp_mode', layerId: l.id, mode: 'corners' });
  }
  /** Turn a corners layer into a mesh on the desktop, laid exactly on its corners. */
  meshLayer(mesh: DesktopWarpLayer) {
    if (!mesh.mesh) return;
    this.send({ type: 'warp_mode', layerId: mesh.id, mode: 'mesh' });
    this.send({ type: 'mesh_resize', layerId: mesh.id, rows: mesh.mesh.rows, cols: mesh.mesh.cols });
    this.held.set(mesh.id, performance.now() + 1500);
    this.warp = this.warp.map((l) => (l.id === mesh.id ? mesh : l));
    for (const m of diffMessages({ ...mesh, mode: 'corners' }, mesh)) this.send(m);
  }

  /** Strokes go out only while linked, streaming on, sending strokes (not the picture), and a layer chosen. */
  get painting() { return this.state === 'linked' && this.stream && this.linesAs === 'strokes' && !!this.target; }

  setLinesAs(v: 'strokes' | 'picture') {
    this.linesAs = v;
    try { localStorage.setItem(LINES_AS_KEY, v); } catch { /* */ }
  }
  setFeedLayer(id: string | null) {
    this.feedLayer = id;
    try { if (id) localStorage.setItem(FEED_LAYER_KEY, id); else localStorage.removeItem(FEED_LAYER_KEY); } catch { /* */ }
    this.placeFeed();
  }
  /** Start sending the lines as a picture (once; later calls only update the painting and tempo). */
  async startLinesFeed(doc: PaintDoc | null, bpm: number) {
    if (this.feed) { this.feed.doc = doc; this.feed.bpm = bpm; return; }
    if (this.state !== 'linked') return;
    try {
      const feed = new LinesFeed((m) => this.send(m), doc, bpm, (st, err) => {
        if (this.feed !== feed) return;
        this.feedStatus = st;
        this.feedError = err ?? '';
        if (st === 'live') this.placeFeed();
      });
      this.feed = feed;
      this.feedStatus = 'connecting';
      this.feedError = '';
      await feed.start();
    } catch (e) {
      this.feed?.stop(false);
      this.feed = null;
      this.feedStatus = 'failed';
      this.feedError = e instanceof Error ? e.message : 'The picture could not start.';
    }
  }
  stopLinesFeed() {
    this.feed?.stop(this.state === 'linked');
    this.feed = null;
    this.feedStatus = 'off';
  }
  /** The painting changed (or a stroke is being drawn): the picture follows at once. */
  feedDoc(doc: PaintDoc) { if (this.feed) this.feed.doc = doc; }
  feedLive(live: LiveStroke | null) { if (this.feed) this.feed.live = live; }
  /** Put the live picture on the chosen desktop layer. */
  private placeFeed() {
    if (!this.feed || this.feedStatus !== 'live' || !this.feedLayer) return;
    this.send({ type: 'set_layer_source', layerId: this.feedLayer, sourceType: 'video', sourceSrc: feedSourceSrc(this.feed.sessionId), sourceName: LINES_FEED_NAME });
  }

  /** `live`: the iPad's stroke (its id goes to the desktop, so Undo there can find it). */
  strokeStart(brush: Record<string, unknown>, live?: Pick<Stroke, 'id' | 'brush' | 'color' | 'size' | 'opacity'>) {
    if (!this.painting) return;
    this.liveStroke = live ? { look: live, points: [] } : null;
    this.stroking = this.send({ type: 'lightpainting_stroke_start', layerId: this.target, brush, ...(live ? { strokeId: live.id } : {}) });
  }
  strokePoint(x: number, y: number, pressure: number, timestamp: number) {
    if (!this.stroking) return;
    const q = { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
    this.liveStroke?.points.push(q);
    this.send({ type: 'lightpainting_stroke_point', layerId: this.target, ...q, pressure, timestamp });
  }
  strokeEnd() {
    if (!this.stroking) return;
    this.stroking = false;
    this.send({ type: 'lightpainting_stroke_end', layerId: this.target });
    const l = this.liveStroke;
    this.liveStroke = null;
    if (l && l.points.length >= 2) {
      this.streamed.set(l.look.id, strokeSig(l.look, l.points));
      if (this.streamed.size > 4000) this.streamed.delete(this.streamed.keys().next().value!);
    }
  }

  /**
   * The stage-lines painting changed on the iPad (Undo, Redo, delete, a moved selection…): strokes
   * that went away leave the desktop's layer, new or changed ones are sent whole. Changes are gathered
   * for a moment (a dragged selection sends its last place, not every step).
   */
  linesChanged(prev: PaintDoc, next: PaintDoc) {
    if (!this.painting || prev.id !== next.id) return;
    this.linesFrom ??= prev;
    this.linesTo = next;
    if (this.linesTimer) return;
    this.linesTimer = setTimeout(() => this.flushLines(), 150);
  }
  private flushLines() {
    this.linesTimer = undefined;
    const from = this.linesFrom, to = this.linesTo;
    this.linesFrom = this.linesTo = null;
    if (!from || !to || !this.painting) return;
    const { remove, add } = linesDiff(from, to, this.streamed);
    if (remove.length) this.send({ type: 'lightpainting_stroke_remove', layerId: this.target, strokeIds: remove });
    for (const s of add) {
      const points = desktopPoints(s);
      if (points.length < 2) continue;
      this.send({ type: 'lightpainting_stroke_add', layerId: this.target, strokeId: s.id, brush: desktopBrush(s, to.width), points });
    }
    for (const id of remove) this.streamed.delete(id);
  }
  hover(x: number, y: number) { if (this.painting) this.send({ type: 'lightpainting_hover', x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) }); }

  private showFrame(jpeg: unknown) {
    if (!this.watchers || typeof jpeg !== 'string' || !jpeg || jpeg.length > 4_000_000) return;
    let bytes: Uint8Array;
    try {
      const raw = atob(jpeg);
      bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    } catch { return; }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return; // only JPEG
    const old = this.preview;
    this.preview = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
    if (old) setTimeout(() => URL.revokeObjectURL(old), 1000); // the img may still be decoding it
  }

  /** A new frame size for whoever is watching (asked again at once). */
  setPreviewWidth(width: number) {
    if (width === this.previewWidth) return;
    this.previewWidth = width;
    if (this.watchers) this.askPreview(true);
  }

  private askPreview(on: boolean) { this.send({ type: 'output_preview_request', on, width: this.previewWidth }); }

  /**
   * Watch the desktop's output (the desktop sends frames only while someone here is watching, and
   * stops by itself if the asks stop). Returns the function that stops watching.
   */
  watchPreview(width = 640): () => void {
    this.previewWidth = width;
    this.watchers++;
    if (this.watchers === 1) {
      this.askPreview(true);
      this.watchTimer = setInterval(() => this.askPreview(true), 2000);
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.watchers = Math.max(0, this.watchers - 1);
      if (this.watchers) return;
      clearInterval(this.watchTimer);
      this.askPreview(false);
      const old = this.preview;
      this.preview = null;
      if (old) URL.revokeObjectURL(old);
    };
  }

  close(forget = true) {
    clearTimeout(this.retry);
    this.stopDepth();
    this.feed?.stop(false);
    this.feed = null;
    this.feedStatus = 'off';
    if (forget) this.last = null;
    const ws = this.ws;
    this.ws = null;
    this.stroking = false;
    try { ws?.close(); } catch { /* */ }
    if (this.preview) { URL.revokeObjectURL(this.preview); this.preview = null; } // a picture from a dropped link would be stale
    if (forget) { this.state = 'off'; this.layers = []; this.warp = []; this.undoSteps = []; this.undoCount = 0; this.point = null; }
  }
}

/** The one link this iPad keeps (it talks to one desktop at a time). */
export const desktopLink = new DesktopLink();
