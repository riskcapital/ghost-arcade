/**
 * Link Audio end to end on this machine, with no Live: the app's own code
 * (openLinkAudioOutput, acquireLinkAudioInput, the two worklet processors and
 * the main process's IPC handlers in electron/ipc/midi.cjs) against the real
 * addon, with a second process on the same addon standing in for Live (two
 * Link Audio sessions in one process cross-talk a little inside the vendored
 * library; across processes, as with Live, they do not).
 *
 *   app session  ──publish "Audio Lab" (a 220 Hz tone)──▶  peer reads it
 *   peer session ──publish "Live" (a 330 Hz tone)───────▶  app listens, through
 *                                                          the jitter buffer
 *
 * The audio thread is simulated: one 128-frame block at a time against the
 * wall clock, as a real context renders. Opt-in (GA_LINK_AUDIO_TEST=1): it
 * joins the Link session on the local network. GA_LINK_AUDIO_SOAK_S sets
 * how long it runs (default 8 s); the numbers are printed for the record.
 */
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const ROOT = process.cwd();
const addonPath = join(ROOT, 'electron/native/build/Release/link_addon.node');
const enabled = process.env.GA_LINK_AUDIO_TEST === '1' && existsSync(addonPath);
const suite = enabled ? describe : describe.skip;
const SOAK_S = Number(process.env.GA_LINK_AUDIO_SOAK_S) || 8;
const SR = 48000;
/** How far the stand-in's clock runs from ours, in ppm (a real interface is within ±100). */
const PEER_PPM = Number(process.env.GA_LINK_AUDIO_PEER_PPM) || 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── The main process: the real IPC handlers on two real sessions ──────────
const handlers = new Map<string, (event: unknown, args: any) => any>();
const require = createRequire(import.meta.url);
let appSession: any = null;
if (enabled) {
  // midi.cjs takes ipcMain from electron: hand it ours.
  const electronPath = require.resolve('electron');
  require.cache[electronPath] = {
    id: electronPath, filename: electronPath, loaded: true,
    exports: { app: {}, dialog: {}, shell: {}, ipcMain: { handle: (name: string, fn: any) => handlers.set(name, fn), on: () => {} } },
  } as any;
  const { LinkSession } = require(addonPath);
  appSession = new LinkSession(120);
  const { register } = require(join(ROOT, 'electron/ipc/midi.cjs'));
  register({
    abletonBridge: {}, closeOscSendSocket: () => {}, __dirname: join(ROOT, 'electron'), loadLinkAddon: () => ({ LinkSession }),
    nativeMidiHost: {}, sendOscBatch: () => {}, startOSC: () => {}, stopOSC: () => {}, linkSession: appSession, mainWindow: null,
  });
}

vi.mock('$lib/bridge', () => ({
  isElectron: true,
  getRawElectronApi: () => null,
  invoke: async (cmd: string, args?: any) => {
    const fn = handlers.get(cmd);
    if (!fn) throw new Error(`no handler ${cmd}`);
    return fn(null, args);
  },
}));
vi.mock('./linkAudioWorklet.ts?worker&url', () => ({ default: 'link-audio-worklet' }));

// ── The audio thread ───────────────────────────────────────────────────────
type Proc = { port: FakePort; process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean };
interface FakePort { onmessage: ((e: { data: any }) => void) | null; postMessage(m: any, t?: unknown): void }
const processors = new Map<string, new () => Proc>();
let pendingPort: FakePort | null = null;
const g = globalThis as any;
g.sampleRate = SR;
g.currentFrame = 0;
g.registerProcessor = (name: string, ctor: new () => Proc) => processors.set(name, ctor);
g.AudioWorkletProcessor = class {
  port: FakePort;
  constructor() {
    this.port = pendingPort!;
  }
};

class Graph {
  edges = new Map<object, Set<object>>();
  connect(from: object, to: object) {
    if (!this.edges.has(from)) this.edges.set(from, new Set());
    this.edges.get(from)!.add(to);
  }
  disconnect(from: object, to?: object) {
    if (to) this.edges.get(from)?.delete(to);
    else this.edges.delete(from);
  }
  /** Nodes feeding `to`. */
  into(to: object): object[] {
    return [...this.edges].filter(([, set]) => set.has(to)).map(([from]) => from);
  }
}

class FakeContext {
  sampleRate = SR;
  state = 'running';
  frame = 0;
  graph = new Graph();
  workletNodes: FakeWorkletNode[] = [];
  audioWorklet = { addModule: async () => {} };
  get currentTime() { return this.frame / SR; }
  createMediaStreamDestination() {
    const ctx = this;
    return { stream: { getTracks: () => [] }, connect() {}, disconnect(this: object) { ctx.graph.disconnect(this); } };
  }
  createGain() { return new FakeNode(this); }
  /** Render every whole block up to now on the wall clock. */
  render(upTo: number, tone: (frame: number) => number, onPlayed: (node: FakeWorkletNode, l: Float32Array) => void) {
    while (this.frame + 128 <= upTo) {
      g.currentFrame = this.frame;
      for (const node of [...this.workletNodes]) {
        if (!node.alive) continue;
        if (node.kind === 'capture') {
          const fed = this.graph.into(node).length > 0;
          const l = new Float32Array(128);
          const r = new Float32Array(128);
          if (fed) for (let i = 0; i < 128; i++) l[i] = r[i] = tone(this.frame + i);
          node.alive = node.proc.process([fed ? [l, r] : []], []);
        } else {
          const l = new Float32Array(128);
          const r = new Float32Array(128);
          node.alive = node.proc.process([], [[l, r]]);
          onPlayed(node, l);
        }
      }
      this.frame += 128;
    }
  }
}

class FakeNode {
  constructor(readonly ctx: FakeContext) {}
  connect(to: object) { this.ctx.graph.connect(this, to); return to; }
  disconnect(to?: object) { this.ctx.graph.disconnect(this, to); }
}

class FakeWorkletNode extends FakeNode {
  port: FakePort;
  proc: Proc;
  alive = true;
  kind: 'capture' | 'player';
  constructor(ctx: FakeContext, name: string) {
    super(ctx);
    const node = this;
    const toProc: FakePort = { onmessage: null, postMessage: (m) => queueMicrotask(() => procPort.onmessage?.({ data: m })) };
    const procPort: FakePort = { onmessage: null, postMessage: (m) => queueMicrotask(() => node.port.onmessage?.({ data: m })) };
    this.port = toProc;
    pendingPort = procPort;
    this.proc = new (processors.get(name)!)();
    this.kind = name === 'ghost-link-audio-capture' ? 'capture' : 'player';
    ctx.workletNodes.push(this);
  }
}
g.AudioWorkletNode = class extends FakeWorkletNode {
  constructor(ctx: FakeContext, name: string) { super(ctx, name); }
};

/** The stand-in for Live, in its own process: argv = addon, my channel, the channel to hear, seconds. */
const PEER_SCRIPT = `
const [addon, me, other, secs, ppm] = process.argv.slice(1);
const { LinkSession } = require(addon);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = new LinkSession(120); s.enable(true); s.enableAudio(true); s.publishAudio(me);
  // Written to the wall clock, as an audio device would: 480-frame buffers, caught up when a timer is late.
  let p = 0, written = 0; const t0 = Date.now();
  const w = setInterval(() => { while (written + 480 <= (Date.now() - t0) * 48 * (1 + Number(ppm || 0) / 1e6)) { const f = new Float32Array(960); for (let i = 0; i < 480; i++) { f[2*i] = f[2*i+1] = 0.5 * Math.sin(p); p += 2*Math.PI*330/48000; } s.writeAudio(f, 2, 48000); written += 480; } }, 5);
  let c; const end = Date.now() + Number(secs) * 1000;
  while (!c && Date.now() < end) { await sleep(50); c = s.audioChannels().find((x) => x.name === other); }
  if (c) s.subscribeAudio(c.id);
  let frames = 0, peak = 0, crossings = 0, last = 0, counted = 0;
  while (c && Date.now() < end) {
    await sleep(20);
    const r = s.readAudio(c.id, 8192);
    if (!r || !r.frames) continue;
    frames += r.frames;
    for (let i = 0; i < r.samples.length; i += 2) { const v = r.samples[i]; peak = Math.max(peak, Math.abs(v)); if ((v < 0) !== (last < 0)) crossings++; last = v; counted++; }
  }
  console.log('PEER ' + JSON.stringify({ frames, peak, hz: counted ? Math.round(crossings / 2 / (counted / 48000)) : 0 }));
  clearInterval(w); s.enable(false); process.exit(0);
})();
`;

/** Frequency of a mono stretch from its zero crossings. */
function crossingsHz(x: Float32Array): number {
  let n = 0;
  for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return (n / 2) / (x.length / SR);
}

suite('Link Audio loopback through the app’s own code', () => {
  afterAll(() => {
    try { appSession?.enableAudio(false); appSession?.enable(false); } catch { /* gone */ }
  });

  it(`publishes Audio Lab and listens to a peer for ${SOAK_S} s with no underruns once settled`, async () => {
    await import('./linkAudioWorklet');
    const { openLinkAudioOutput, acquireLinkAudioInput, linkAudioReaders } = await import('./linkAudio');
    const tag = Math.random().toString(36).slice(2, 7);
    // "Live": publishes a 330 Hz tone in 10 ms buffers and listens to Audio Lab's channel.
    const peer = spawn(process.execPath, ['-e', PEER_SCRIPT, addonPath, `Live ${tag}`, `Audio Lab ${tag}`, String(SOAK_S + 6), String(PEER_PPM)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let peerOut = '';
    peer.stdout.on('data', (d) => (peerOut += d));
    const peerDone = new Promise<any>((resolve) => peer.on('exit', () => {
      const line = peerOut.split('\n').find((l) => l.startsWith('PEER '));
      resolve(line ? JSON.parse(line.slice(5)) : null);
    }));
    appSession.enable(true);
    // The app's side goes through its handlers, as the renderer would.
    expect((await handlers.get('link_audio_enable')!(null, { on: true })).ok).toBe(true);

    const ctx = new FakeContext();
    const master = new FakeNode(ctx);
    const output = await openLinkAudioOutput(ctx as unknown as AudioContext, master as unknown as AudioNode, `Audio Lab ${tag}`);
    const tone220 = (f: number) => 0.4 * Math.sin((2 * Math.PI * 220 * f) / SR);

    let peerChannel: any;
    for (let n = 0; n < 300 && !peerChannel; n++) {
      await sleep(50);
      ctx.render(ctx.frame, tone220, () => {});
      const listed = (await handlers.get('link_audio_channels')!(null, {})).channels as any[];
      peerChannel = listed.find((c) => c.name === `Live ${tag}`);
    }
    expect(peerChannel, 'the peer’s channel, seen by the app').toBeDefined();

    // Two parts of the app listen to the same channel: one reader, counted.
    const tapA = await acquireLinkAudioInput(ctx as unknown as AudioContext, peerChannel.id);
    const tapB = await acquireLinkAudioInput(ctx as unknown as AudioContext, peerChannel.id);
    expect(tapA.node).toBe(tapB.node);
    expect(linkAudioReaders()[peerChannel.id]).toBe(2);
    tapB.release();
    expect(linkAudioReaders()[peerChannel.id]).toBe(1);

    let silentBlocksAfterSettle = 0;
    let startedAt = -1;
    const playedTail: Float32Array[] = [];
    const t0 = performance.now();
    ctx.frame = 0;
    const settleS = 2;
    let underrunsAtSettle = -1;
    let blocks = 0;
    let lateRenders = 0;
    const lateLog: { atS: number; ms: number; underrunsBefore: number }[] = [];
    let lastLoop = performance.now();
    while (performance.now() - t0 < SOAK_S * 1000) {
      await sleep(3);
      const now = performance.now();
      if (now - lastLoop > 25) {
        lateRenders += 1;
        lateLog.push({ atS: +((now - t0) / 1000).toFixed(2), ms: Math.round(now - lastLoop), underrunsBefore: tapA.stats().underruns });
      }
      lastLoop = now;
      const upTo = Math.floor(((now - t0) / 1000) * SR);
      ctx.render(upTo, tone220, (_node, l) => {
        blocks += 1;
        let peak = 0;
        for (const v of l) peak = Math.max(peak, Math.abs(v));
        if (startedAt < 0 && peak > 0.1) startedAt = blocks;
        else if (underrunsAtSettle >= 0 && peak < 1e-4) silentBlocksAfterSettle += 1;
        playedTail.push(l);
        if (playedTail.length > 400) playedTail.shift();
      });
      if (underrunsAtSettle < 0 && now - t0 > settleS * 1000) underrunsAtSettle = tapA.stats().underruns;
    }
    const stats = tapA.stats();
    const out = output.stats();
    const tail = new Float32Array(playedTail.reduce((n, b) => n + b.length, 0));
    playedTail.reduce((at, b) => (tail.set(b, at), at + b.length), 0);
    const report = {
      seconds: SOAK_S,
      peerPpm: PEER_PPM,
      stalls: lateLog,
      listen: { ...stats, underrunsAfterSettle: stats.underruns - Math.max(0, underrunsAtSettle), silentBlocksAfterSettle, hz: Math.round(crossingsHz(tail)), lateRenders },
      publish: { sent: out.sent, idle: out.idle, peer: null as any },
    };
    // Keep publishing while the peer finishes its count.
    const keep = setInterval(() => ctx.render(Math.floor(((performance.now() - t0) / 1000) * SR), tone220, () => {}), 3);
    report.publish.peer = await peerDone;
    clearInterval(keep);
    process.stdout.write(`LINK-AUDIO-LOOPBACK ${JSON.stringify(report)}\n`);

    // Audio Lab's master reached the peer: the tone, at its level (16-bit on the wire).
    const heard = report.publish.peer;
    expect(heard, 'the peer’s report').not.toBeNull();
    expect(heard.frames).toBeGreaterThan(SR * (SOAK_S - 2));
    expect(heard.peak).toBeGreaterThan(0.39);
    expect(heard.peak).toBeLessThan(0.41);
    expect(Math.abs(heard.hz - 220)).toBeLessThan(3);
    expect(out.sent).toBeGreaterThan(0);
    // The peer's channel plays here as its tone, steadily once the buffer settled.
    expect(startedAt).toBeGreaterThan(0);
    expect(Math.abs(report.listen.hz - 330)).toBeLessThan(3);
    // This process is also the audio thread here: a stall longer than the buffer starves both
    // ends at once. Any underrun must follow such a stall; with none, there are none.
    const longStalls = lateLog.filter((x) => x.ms >= 60).length;
    expect(report.listen.underrunsAfterSettle).toBeLessThanOrEqual(longStalls);
    // Latency stays near the target (no drift build-up).
    expect(stats.waitingMs).toBeLessThan(stats.targetMs + 60);
    process.stdout.write(`LINK-AUDIO-LONG-STALLS ${longStalls}\n`);

    // Link Audio off and on: the subscription is gone, and is made again while open.
    await handlers.get('link_audio_enable')!(null, { on: false });
    await handlers.get('link_audio_enable')!(null, { on: true });
    for (let n = 0; n < 100 && tapA.stats().resubscribes === 0; n++) {
      await sleep(30);
      ctx.render(Math.floor(((performance.now() - t0) / 1000) * SR), tone220, () => {});
    }
    expect(tapA.stats().resubscribes).toBeGreaterThan(0);

    // Let go: nothing reads, the player ends, no timers left.
    tapA.release();
    output.stop();
    expect(linkAudioReaders()[peerChannel.id]).toBeUndefined();
    await sleep(20);
    ctx.render(ctx.frame + 512, tone220, () => {});
    expect(ctx.workletNodes.every((n) => !n.alive)).toBe(true);
  }, 60_000 + SOAK_S * 1000);
});
