// Kinect tracking → controls, cues, OSC and MIDI.
//
// Polls the core's `depth_track` while anything needs it (a binding, an
// output, or the panel open), turns each reading into signals
// (kinectSignals.ts) and:
// - dispatches bindings through `midiRouter.dispatchPath`, so every
//   MIDI-learnable control, and `show:cue:<n>`, can be driven by the body;
// - sends every signal out over OSC (`/kinect/...`) when OSC out is on;
// - sends zones as MIDI notes and values as CC when MIDI out is on.
//
// Zones and bindings save with the project; the OSC and MIDI outputs are
// this machine's (localStorage), like the OSC listener.

import { writable, get } from 'svelte/store';
import { invoke as bridgeInvoke } from '$lib/bridge';
import { midiRouter } from '../midi/midiRouter';
import { midiManager } from '../midi/midiManager';
import { mediaPipeBus } from '../mediapipe/mediaPipeBus';
import { selectedLayer } from '../stores/layers';
import {
  KINECT_SIGNALS, ccBytes, nextZoneOn, oscAddress, readingValues, zoneLevel, zoneNoteBytes,
  zoneSignalId, zonesForCore, type KinectReading, type KinectZone,
} from './kinectSignals';

export type KinectBindingMode = 'continuous' | 'momentary' | 'trigger' | 'latch';

export interface KinectBinding {
  id: string;
  signalId: string;
  path: string;
  label?: string;
  layerId?: string;
  mode: KinectBindingMode;
  sourceMin: number;
  sourceMax: number;
  invert: boolean;
  smoothing: number;
  targetMin?: number;
  targetMax?: number;
}

export interface KinectOutputs {
  oscEnabled: boolean;
  oscHost: string;
  oscPort: number;
  oscPrefix: string;
  midiEnabled: boolean;
  midiOutputId: string | null;
  midiChannel: number;
}

export interface KinectLive {
  polling: boolean;
  reading: KinectReading | null;
  values: Record<string, number>;
  zoneLevels: Record<string, number>;
  zoneOn: Record<string, boolean>;
  error: string | null;
}

const OUTPUTS_KEY = 'ga.kinect.outputs';
const POLL_MS = 33;
const DEFAULT_OUTPUTS: KinectOutputs = {
  oscEnabled: false, oscHost: '127.0.0.1', oscPort: 9000, oscPrefix: '/kinect',
  midiEnabled: false, midiOutputId: null, midiChannel: 1,
};

function loadOutputs(): KinectOutputs {
  try {
    const raw = localStorage.getItem(OUTPUTS_KEY);
    if (raw) return { ...DEFAULT_OUTPUTS, ...JSON.parse(raw) };
  } catch {}
  return { ...DEFAULT_OUTPUTS };
}

export const kinectZones = writable<KinectZone[]>([]);
export const kinectBindings = writable<KinectBinding[]>([]);
export const kinectOutputs = writable<KinectOutputs>(loadOutputs());
export const kinectLive = writable<KinectLive>({
  polling: false, reading: null, values: {}, zoneLevels: {}, zoneOn: {}, error: null,
});

kinectOutputs.subscribe(o => { try { localStorage.setItem(OUTPUTS_KEY, JSON.stringify(o)); } catch {} });

let panelOpen = 0;
/** Signal bus routes reading a Kinect signal (control/signalBusSources.ts). */
let retained = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let pollCount = 0;
let zonesSent = '';
let values: Record<string, number> = {};
const smoothed = new Map<string, number>();
const latched = new Map<string, number>();
const zoneOn = new Map<string, boolean>();
/** Trigger bindings fired on the last poll, to send their release. */
let pendingRelease: KinectBinding[] = [];
const oscSent = new Map<string, number>();
const ccSent = new Map<number, number>();

function wanted(): boolean {
  const o = get(kinectOutputs);
  return panelOpen > 0 || retained > 0 || get(kinectBindings).length > 0 || o.oscEnabled || o.midiEnabled;
}

function reschedule(): void {
  if (timer) return;
  if (!wanted()) { kinectLive.update(s => ({ ...s, polling: false })); return; }
  timer = setTimeout(() => { timer = null; void poll(); }, POLL_MS);
}

async function poll(): Promise<void> {
  if (!wanted()) { kinectLive.update(s => ({ ...s, polling: false })); return; }
  const zones = get(kinectZones);
  const zonesJson = JSON.stringify(zonesForCore(zones));
  const params: Record<string, unknown> = { device: 0, preview: panelOpen > 0 && pollCount % 3 === 0 };
  if (zonesJson !== zonesSent || pollCount % 60 === 0) params.zones = JSON.parse(zonesJson);
  pollCount++;
  try {
    const r = await bridgeInvoke<KinectReading | null>('native_renderer_depth_track', params);
    if (params.zones) zonesSent = zonesJson;
    if (r) handleReading(r, zones);
    else kinectLive.update(s => ({ ...s, polling: true, error: 'The renderer is not running' }));
  } catch (e) {
    kinectLive.update(s => ({ ...s, polling: true, error: e instanceof Error ? e.message : String(e) }));
  }
  reschedule();
}

function handleReading(r: KinectReading, zones: KinectZone[]): void {
  values = readingValues(r, values);
  const levels: Record<string, number> = {};
  const edges: { zone: KinectZone; index: number; on: boolean }[] = [];
  zones.forEach((z, i) => {
    const id = zoneSignalId(z);
    const level = zoneLevel(r.zones?.[i] ?? 0, z);
    levels[id] = level;
    const was = zoneOn.get(id) ?? false;
    const now = nextZoneOn(was, level);
    if (now !== was) edges.push({ zone: z, index: i, on: now });
    zoneOn.set(id, now);
  });
  for (const id of [...zoneOn.keys()]) if (!(id in levels)) zoneOn.delete(id);

  kinectLive.update(s => {
    const prevMask = s.reading?.mask;
    return {
      polling: true,
      reading: r.mask || !prevMask ? r : { ...r, mask: prevMask },
      values: { ...values },
      zoneLevels: levels,
      zoneOn: Object.fromEntries(zoneOn),
      error: null,
    };
  });

  dispatchBindings(levels, edges);
  sendOutputs(levels, edges);
}

function dispatchPath(b: KinectBinding, value: number) {
  try { midiRouter.dispatchPath(b.path, value, { layerId: b.layerId, inputId: `kinect:${b.id}` }); }
  catch (e) { console.warn('[Kinect] dispatchPath failed', b.path, e); }
}

function dispatchBindings(levels: Record<string, number>, edges: { zone: KinectZone; on: boolean }[]) {
  for (const b of pendingRelease) dispatchPath(b, 0);
  pendingRelease = [];
  for (const b of get(kinectBindings)) {
    const isZone = b.signalId.startsWith('zone.');
    if (b.mode === 'continuous') {
      const raw = isZone ? levels[b.signalId] : values[b.signalId];
      if (typeof raw !== 'number') continue;
      let v = (raw - b.sourceMin) / Math.max(1e-6, b.sourceMax - b.sourceMin);
      v = Math.max(0, Math.min(1, v));
      if (b.invert) v = 1 - v;
      const prev = smoothed.get(b.id);
      const k = Math.max(0, Math.min(0.95, b.smoothing));
      const s = prev === undefined ? v : prev * k + v * (1 - k);
      if (prev !== undefined && Math.abs(prev - s) < 1e-4) continue;
      smoothed.set(b.id, s);
      const lo = b.targetMin ?? 0;
      const hi = b.targetMax ?? 1;
      dispatchPath(b, lo + s * (hi - lo));
      continue;
    }
    // Edge modes: zones on enter/leave, other signals when they cross 0.5.
    const edge = isZone
      ? edges.find(e => zoneSignalId(e.zone) === b.signalId)?.on
      : crossing(b);
    if (edge === undefined) continue;
    if (b.mode === 'momentary') dispatchPath(b, edge ? 1 : 0);
    else if (b.mode === 'trigger' && edge) { dispatchPath(b, 1); pendingRelease.push(b); }
    else if (b.mode === 'latch' && edge) {
      const next = latched.get(b.id) ? 0 : 1;
      latched.set(b.id, next);
      dispatchPath(b, next);
    }
  }
}

const crossState = new Map<string, boolean>();
function crossing(b: KinectBinding): boolean | undefined {
  const v = values[b.signalId];
  if (typeof v !== 'number') return undefined;
  const was = crossState.get(b.id) ?? false;
  const now = nextZoneOn(was, b.invert ? 1 - v : v);
  crossState.set(b.id, now);
  return now !== was ? now : undefined;
}

function sendOutputs(levels: Record<string, number>, edges: { zone: KinectZone; index: number; on: boolean }[]) {
  const o = get(kinectOutputs);
  if (o.oscEnabled) {
    const messages: { address: string; args: number[] }[] = [];
    for (const def of KINECT_SIGNALS) {
      const v = values[def.id];
      if (typeof v !== 'number') continue;
      const address = oscAddress(o.oscPrefix, def.id);
      const prev = oscSent.get(address);
      if (prev !== undefined && Math.abs(prev - v) < 0.002) continue;
      oscSent.set(address, v);
      messages.push({ address, args: [v] });
    }
    const zones = get(kinectZones);
    zones.forEach((z, i) => {
      const address = `${oscAddress(o.oscPrefix, '', i + 1)}/level`;
      const v = levels[zoneSignalId(z)] ?? 0;
      const prev = oscSent.get(address);
      if (prev === undefined || Math.abs(prev - v) >= 0.002) { oscSent.set(address, v); messages.push({ address, args: [v] }); }
    });
    for (const e of edges) messages.push({ address: oscAddress(o.oscPrefix, '', e.index + 1), args: [e.on ? 1 : 0] });
    const api = (window as any).ghostOSC;
    if (messages.length && api?.send) void api.send({ host: o.oscHost, port: o.oscPort, messages }).catch(() => {});
  }
  if (o.midiEnabled && o.midiOutputId) {
    for (const e of edges) midiManager.sendToOutput(o.midiOutputId, zoneNoteBytes(e.index, e.on, o.midiChannel));
    for (const def of KINECT_SIGNALS) {
      const v = values[def.id];
      if (typeof v !== 'number') continue;
      const step = Math.round(v * 127);
      if (ccSent.get(def.cc) === step) continue;
      ccSent.set(def.cc, step);
      midiManager.sendToOutput(o.midiOutputId, ccBytes(def.cc, v, o.midiChannel));
    }
  }
}

function genId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function clampZone(z: KinectZone): KinectZone {
  const x = Math.max(0, Math.min(0.98, z.x));
  const y = Math.max(0, Math.min(0.98, z.y));
  return {
    ...z, x, y,
    w: Math.max(0.02, Math.min(1 - x, z.w)),
    h: Math.max(0.02, Math.min(1 - y, z.h)),
    nearM: Math.max(0, Math.min(9, z.nearM)),
    farM: Math.max(z.nearM + 0.05, Math.min(10, z.farM)),
    fullArea: Math.max(0.002, Math.min(0.5, z.fullArea)),
  };
}

const ACTION_MODE: KinectBindingMode = 'trigger';

/** A Kinect signal's latest value (NaN before a reading), for the signal bus. Allocates nothing. */
export function kinectSignalValue(id: string): number {
  const v = values[id];
  return v === undefined ? NaN : v;
}

export const kinectBus = {
  /** Something reads the signals (a signal bus route): poll while it does. */
  retain(): () => void {
    retained++;
    reschedule();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      retained = Math.max(0, retained - 1);
    };
  },

  /** The panel is showing: poll (with the mask preview) while it is. */
  openPanel(): () => void {
    panelOpen++;
    reschedule();
    return () => { panelOpen = Math.max(0, panelOpen - 1); };
  },

  addZone(partial: Partial<KinectZone> = {}): KinectZone {
    const n = get(kinectZones).length + 1;
    const z = clampZone({
      id: genId('kz'), name: `Zone ${n}`, x: 0.1, y: 0.1, w: 0.25, h: 0.25,
      nearM: 0.5, farM: 4.0, fullArea: 0.03, ...partial,
    });
    kinectZones.update(zs => [...zs, z]);
    reschedule();
    return z;
  },
  updateZone(id: string, patch: Partial<KinectZone>): void {
    kinectZones.update(zs => zs.map(z => (z.id === id ? clampZone({ ...z, ...patch }) : z)));
  },
  removeZone(id: string): void {
    kinectZones.update(zs => zs.filter(z => z.id !== id));
    kinectBindings.update(bs => bs.filter(b => b.signalId !== `zone.${id}`));
  },

  addBinding(partial: Partial<KinectBinding> & Pick<KinectBinding, 'signalId' | 'path'>): KinectBinding {
    const isZone = partial.signalId.startsWith('zone.');
    const b: KinectBinding = {
      id: genId('kb'),
      mode: isZone ? 'momentary' : 'continuous',
      sourceMin: 0, sourceMax: 1, invert: false, smoothing: isZone ? 0 : 0.3,
      ...partial,
    };
    kinectBindings.update(bs => [...bs, b]);
    reschedule();
    return b;
  },
  updateBinding(id: string, patch: Partial<KinectBinding>): void {
    kinectBindings.update(bs => bs.map(b => (b.id === id ? { ...b, ...patch } : b)));
    smoothed.delete(id);
  },
  removeBinding(id: string): void {
    kinectBindings.update(bs => bs.filter(b => b.id !== id));
    smoothed.delete(id); latched.delete(id); crossState.delete(id);
    midiRouter.releaseInputs(`kinect:${id}`);
  },

  /** Zone → fire a cue on entry (cue list index from 0). */
  bindZoneToCue(zoneId: string, cueIndex: number, cueLabel: string): KinectBinding {
    return this.addBinding({ signalId: `zone.${zoneId}`, path: `show:cue:${cueIndex}`, label: `Cue ${cueLabel}`, mode: ACTION_MODE });
  },

  /** Click any control in the app to bind a signal to it. */
  async learn(signalId: string, label: string): Promise<KinectBinding | null> {
    const t = await mediaPipeBus.pickTarget();
    if (!t) return null;
    const isZone = signalId.startsWith('zone.');
    const layer = t.path.startsWith('map:') && !/^map:(preset|stage-effect):/.test(t.path) ? get(selectedLayer) : null;
    return this.addBinding({
      signalId,
      path: t.path,
      label: `${label} → ${t.label ?? t.path}${layer ? ` (${layer.name})` : ''}`,
      layerId: layer?.id,
      targetMin: t.min,
      targetMax: t.max,
      mode: t.action ? (isZone ? 'momentary' : 'trigger') : isZone ? 'momentary' : 'continuous',
    });
  },
  cancelLearn(): void { mediaPipeBus.cancelLearn(); },

  setOutputs(patch: Partial<KinectOutputs>): void {
    kinectOutputs.update(o => ({ ...o, ...patch }));
    oscSent.clear(); ccSent.clear();
    reschedule();
  },

  async learnBackground(): Promise<void> {
    try { await bridgeInvoke('native_renderer_depth_learn_background', { device: 0 }); } catch {}
  },
  async clearBackground(): Promise<void> {
    try { await bridgeInvoke('native_renderer_depth_clear_background', { device: 0 }); } catch {}
  },
  async setWindow(nearM: number, farM: number): Promise<void> {
    try { await bridgeInvoke('native_renderer_depth_set', { device: 0, near_mm: nearM * 1000, far_mm: farM * 1000 }); } catch {}
  },

  // ── Project save/load ──
  serialize(): { zones: KinectZone[]; bindings: KinectBinding[] } {
    return { zones: get(kinectZones), bindings: get(kinectBindings) };
  },
  hydrate(data: unknown): void {
    const d = (data && typeof data === 'object' ? data : {}) as { zones?: unknown; bindings?: unknown };
    const zones = Array.isArray(d.zones) ? d.zones.filter(isZone).map(clampZone) : [];
    const bindings = Array.isArray(d.bindings) ? d.bindings.filter(isBinding) : [];
    kinectZones.set(zones);
    kinectBindings.set(bindings);
    smoothed.clear(); latched.clear(); crossState.clear(); zoneOn.clear(); zonesSent = '';
    reschedule();
  },
  reset(): void { this.hydrate(null); },
};

function isZone(z: any): z is KinectZone {
  return z && typeof z.id === 'string' && ['x', 'y', 'w', 'h', 'nearM', 'farM', 'fullArea'].every(k => typeof z[k] === 'number')
    && typeof z.name === 'string';
}
function isBinding(b: any): b is KinectBinding {
  return b && typeof b.id === 'string' && typeof b.signalId === 'string' && typeof b.path === 'string'
    && ['continuous', 'momentary', 'trigger', 'latch'].includes(b.mode)
    && typeof b.sourceMin === 'number' && typeof b.sourceMax === 'number' && typeof b.smoothing === 'number';
}

// Outputs on at start (saved from last time) keep the poll alive.
kinectOutputs.subscribe(() => reschedule());
