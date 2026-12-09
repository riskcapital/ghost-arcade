/**
 * DataHub in the renderer: feed status for the panel and the conditioned
 * signals `data:<feed>.<field>` for anything that wants to follow them.
 *
 * The feeds themselves run in a worker process (electron/datahub); this
 * store only receives what main forwards:
 *  - datahub-frame  ~30 Hz: one Float32Array of 0..1 values in layout order.
 *    Kept out of Svelte stores (no reactivity churn at frame rate): read with
 *    dataSignal(name) or subscribe with onDataHubFrame().
 *  - datahub-layout: which signal sits at which index.
 *  - datahub-status / datahub-event: low rate, kept in stores.
 * Shaders do not go through here: the core gets the same values as
 * dataTex0 (table) / dataTex1 (history) straight from main.
 */
import { writable, get } from 'svelte/store';
import { invoke, isElectron, onElectronEvent } from '../bridge';
import type {
  DataConnectorInfo,
  DataFeedSpec,
  DataFeedStatus,
  DataHubEvent,
  DataHubFrame,
  DataHubLayout,
  DataHubState,
  DataSignalInfo,
} from './types';

export const DATA_SIGNAL_PREFIX = 'data:';

export function dataSignalName(feed: string, field: string): string {
  return `${DATA_SIGNAL_PREFIX}${feed}.${field}`;
}

/** `data:weather.windSpeed` -> { feed: 'weather', field: 'windSpeed' }. */
export function parseDataSignalName(name: string): { feed: string; field: string } | null {
  if (!name.startsWith(DATA_SIGNAL_PREFIX)) return null;
  const rest = name.slice(DATA_SIGNAL_PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0 || dot === rest.length - 1) return null;
  return { feed: rest.slice(0, dot), field: rest.slice(dot + 1) };
}

export const dataHubStatus = writable<DataFeedStatus[]>([]);
export const dataHubLayout = writable<DataHubLayout>({ version: 0, signals: [] });
export const dataHubEvents = writable<DataHubEvent[]>([]);

const MAX_EVENTS = 50;

/**
 * Signal values by name, rebuilt per layout and refilled per frame. Kept as
 * plain module state so the frame path allocates nothing.
 */
export interface DataSignalTable {
  layoutVersion: number;
  index: Map<string, number>;
  values: Float32Array;
  raw: Float32Array;
  trig: Uint8Array;
  /** Triggers since the last takeDataTrigger() per signal. */
  pendingTrig: Uint8Array;
  t: number;
}

export function createSignalTable(layout: DataHubLayout): DataSignalTable {
  const index = new Map<string, number>();
  for (const signal of layout.signals) index.set(signal.name, signal.index);
  const count = layout.signals.length;
  return {
    layoutVersion: layout.version,
    index,
    values: new Float32Array(count),
    raw: new Float32Array(count).fill(NaN),
    trig: new Uint8Array(count),
    pendingTrig: new Uint8Array(count),
    t: 0,
  };
}

/** Copies a frame into the table. Frames from an older layout are dropped. */
export function applyFrame(table: DataSignalTable, frame: DataHubFrame): boolean {
  if (frame.layoutVersion !== table.layoutVersion) return false;
  const count = Math.min(table.values.length, frame.values.length);
  for (let i = 0; i < count; i++) {
    table.values[i] = frame.values[i];
    table.raw[i] = frame.raw?.[i] ?? NaN;
    table.trig[i] = frame.trig?.[i] ?? 0;
    if (table.trig[i]) table.pendingTrig[i] = 1;
  }
  table.t = frame.t;
  return true;
}

let table: DataSignalTable = createSignalTable({ version: 0, signals: [] });
const frameListeners = new Set<(table: DataSignalTable) => void>();
const eventListeners = new Set<(event: DataHubEvent) => void>();
let unsubscribers: Array<() => void> = [];

/** Latest conditioned value 0..1 of a signal (0 if unknown). */
export function dataSignal(name: string): number {
  const at = table.index.get(name);
  return at === undefined ? 0 : table.values[at];
}

/** Latest raw reading of a signal in its own units (NaN if none yet). */
export function dataSignalRaw(name: string): number {
  const at = table.index.get(name);
  return at === undefined ? NaN : table.raw[at];
}

/** True once per trigger: reading it clears it. */
export function takeDataTrigger(name: string): boolean {
  const at = table.index.get(name);
  if (at === undefined || !table.pendingTrig[at]) return false;
  table.pendingTrig[at] = 0;
  return true;
}

export function dataSignalNames(): string[] {
  return get(dataHubLayout).signals.map((signal) => signal.name);
}

export function dataSignalInfo(name: string): DataSignalInfo | null {
  return get(dataHubLayout).signals.find((signal) => signal.name === name) ?? null;
}

export function onDataHubFrame(listener: (table: DataSignalTable) => void): () => void {
  frameListeners.add(listener);
  return () => frameListeners.delete(listener);
}

export function onDataHubEvent(listener: (event: DataHubEvent) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

function setLayout(layout: DataHubLayout): void {
  dataHubLayout.set(layout);
  table = createSignalTable(layout);
}

/** Starts listening to main. Idempotent; returns a stop function. */
export function startDataHubStore(): () => void {
  if (!isElectron || unsubscribers.length) return stopDataHubStore;
  const on = (channel: string, cb: (...args: any[]) => void) => {
    const off = onElectronEvent(channel, cb);
    if (off) unsubscribers.push(off);
  };
  on('datahub-layout', (layout: DataHubLayout) => setLayout(layout));
  on('datahub-status', (feeds: DataFeedStatus[]) => dataHubStatus.set(Array.isArray(feeds) ? feeds : []));
  on('datahub-frame', (frame: DataHubFrame) => {
    if (!applyFrame(table, frame)) return;
    for (const listener of frameListeners) listener(table);
  });
  on('datahub-event', (event: DataHubEvent) => {
    dataHubEvents.update((list) => [event, ...list].slice(0, MAX_EVENTS));
    for (const listener of eventListeners) listener(event);
  });
  void getDataHubState()
    .then((state) => {
      if (state?.layout) setLayout(state.layout);
      if (state?.feeds) dataHubStatus.set(state.feeds);
    })
    .catch(() => {});
  return stopDataHubStore;
}

export function stopDataHubStore(): void {
  for (const off of unsubscribers) off();
  unsubscribers = [];
}

export const listDataConnectors = () => invoke<DataConnectorInfo[]>('datahub_list_connectors');
export const getDataHubState = () => invoke<DataHubState>('datahub_get_state');
export const setDataFeeds = (feeds: DataFeedSpec[], enabled = true) =>
  invoke<{ feeds: number; signals: number }>('datahub_set_feeds', { feeds, enabled });
export const testDataFeed = (feed: DataFeedSpec) =>
  invoke<{ values: Record<string, number>; events?: unknown[] }>('datahub_test_feed', feed as unknown as Record<string, any>);
export const getDataHistory = (feed: string, field: string, hours = 24) =>
  invoke<Array<[number, number]>>('datahub_history', { feed, field, hours });
export const pickDataFile = () => invoke<string | null>('datahub_pick_file');
/** Store (or, with an empty value, delete) a named secret in the OS keychain; use it in a feed as `${secret:name}`. */
export const setDataSecret = (name: string, value: string) => invoke<{ ok: boolean; persisted: boolean; error?: string }>('datahub_set_secret', { name, value });
/** Names of the stored secrets (never their values). */
export const listDataSecrets = () => invoke<string[]>('datahub_list_secrets');

/** Starter feeds for a location: the offline sky plus the zero-key public feeds. */
export function starterFeeds(lat: number, lon: number): DataFeedSpec[] {
  return [
    { id: 'sky', type: 'astro:sun-moon', label: 'Sun & Moon', config: { lat, lon } },
    { id: 'weather', type: 'weather:open-meteo', label: 'Weather', config: { lat, lon } },
    {
      id: 'quakes',
      type: 'seismic:usgs',
      label: 'Earthquakes',
      config: { window: 'hour', minMagnitude: 2.5 },
      fields: { latestMagnitude: { curve: 'log' } },
    },
    { id: 'space', type: 'space:noaa-swpc', label: 'Space weather', config: {} },
  ];
}

/** The Data panel (DataHubPanel.svelte) is open. */
export const dataHubPanelOpen = writable(false);

/** Window event that opens the Data panel from anywhere (Settings, the tour, a menu). */
export const OPEN_DATAHUB_EVENT = 'open-datahub';

export function openDataHubPanel(): void {
  dataHubPanelOpen.set(true);
}
