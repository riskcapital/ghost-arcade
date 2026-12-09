/**
 * DataHub types shared by the renderer store and (later) the panel.
 * The worker side lives in electron/datahub (CommonJS); these mirror the
 * shapes it sends over IPC.
 */

/** Connector types the worker knows. Stubs are listed but not runnable yet. */
export type DataConnectorType =
  | 'astro:sun-moon'
  | 'weather:open-meteo'
  | 'seismic:usgs'
  | 'space:noaa-swpc'
  | 'http:json'
  | 'ws:stream'
  | 'sse:stream'
  | 'file:watch'
  | 'mqtt:client'
  | 'ocean:noaa-buoy'
  | 'air:open-meteo'
  | 'space:iss'
  | 'air:flights'
  | 'script:js'
  | 'crowd:text'
  | 'bio:osc-ble';

export type DataCurve = 'linear' | 'sqrt' | 'square' | 'log' | 'smooth';

export interface DataSmoothing {
  /** spring: spring-damper; slew: exponential approach; none: step. */
  mode: 'spring' | 'slew' | 'none';
  /** Spring stiffness (1/s^2). Higher follows faster. */
  stiffness?: number;
  /** 1 = critically damped, < 1 overshoots, > 1 sluggish. */
  damping?: number;
  /** Slew time constant in ms. */
  tauMs?: number;
  /** Optional cap on change per second (0..1 units). */
  maxRate?: number;
}

export interface DataTrigger {
  /** delta: a jump of `amount`; rise/fall/cross: passing `threshold` (0..1 normalised). */
  mode: 'delta' | 'rise' | 'fall' | 'cross';
  amount?: number;
  threshold?: number;
  hysteresis?: number;
  cooldownMs?: number;
}

/** Per-field conditioning. Omitted fields use the connector's defaults. */
export interface DataFieldOptions {
  /** Physical range mapped to 0..1; null = adaptive rolling min/max. */
  domain?: [number, number] | null;
  curve?: DataCurve;
  invert?: boolean;
  smoothing?: DataSmoothing;
  trigger?: DataTrigger | null;
}

export interface DataFeedSpec {
  /** Short id; signals are named `data:<id>.<field>`. */
  id: string;
  type: DataConnectorType;
  label?: string;
  enabled?: boolean;
  /** Connector settings (lat/lon, url, selectors, interval ...). */
  config: Record<string, unknown>;
  fields?: Record<string, DataFieldOptions>;
  /** Silence after which the feed counts as down (default 3 poll intervals, min 1 min). */
  staleAfterMs?: number;
}

export interface DataFieldInfo {
  key: string;
  unit: string;
  domain: [number, number] | null;
}

export interface DataConnectorInfo {
  type: DataConnectorType;
  label: string;
  stub: boolean;
  offline: boolean;
  dynamicFields: boolean;
  fields: DataFieldInfo[];
  defaults: Record<string, unknown>;
}

export type DataFeedState = 'live' | 'replay' | 'stale' | 'waiting' | 'error' | 'off';

export interface DataFeedStatus {
  id: string;
  type: DataConnectorType;
  label: string;
  state: DataFeedState;
  /** Non-blocking outage note, e.g. "Weather is offline: replaying cached data". */
  warning: string | null;
  error: string | null;
  lastOkMs: number | null;
  lastErrorMs: number | null;
  polls: number;
  failures: number;
  /** 0 live .. 1 fully on cached replay. */
  mix: number;
  /** Readings in the 24 h cache. */
  cached: number;
}

export interface DataSignalInfo {
  /** `data:<feed>.<field>` */
  name: string;
  feed: string;
  field: string;
  unit: string;
  /** Row in dataTex0 (-1 past the last row). */
  row: number;
  /** Column in dataTex0 (-1 past the 16th field). */
  column: number;
  /** Index into frame values and dataTex1 rows. */
  index: number;
}

export interface DataHubLayout {
  version: number;
  signals: DataSignalInfo[];
}

export interface DataHubFrame {
  t: number;
  layoutVersion: number;
  /** Conditioned 0..1 values, one per signal in layout order. */
  values: Float32Array;
  /** Latest raw readings in the feed's own units (NaN before the first). */
  raw?: Float32Array;
  /** 1 on the tick a signal's trigger fired. */
  trig: Uint8Array;
}

export interface DataHubEvent {
  signal: string;
  kind: string;
  value: number;
  label: string;
  t: number;
}

export interface DataHubState {
  running: boolean;
  enabled: boolean;
  pid: number | null;
  layout: DataHubLayout;
  feeds: DataFeedStatus[];
  config: DataFeedSpec[];
  lastFrameAt: number | null;
  stats: { frames: number; textureUploads: number; textureDropped: number; textureErrors: number; restarts: number };
}

/** Where shaders find a signal: dataTex0 texel centre for (row, column). */
export const DATA_TABLE_COLUMNS = 16;
