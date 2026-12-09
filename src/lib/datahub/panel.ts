/**
 * Pure helpers behind the Data panel (DataHubPanel.svelte): text for feed
 * rows and table cells, the field-list editor for the generic connectors,
 * the smoothing step response and new feed ids. Kept here so they are
 * tested without a DOM.
 */
import type {
  DataConnectorInfo,
  DataConnectorType,
  DataFeedSpec,
  DataFeedState,
  DataFieldOptions,
  DataSmoothing,
} from './types';

/** Short source names for feed rows. */
export const SOURCE_NAMES: Record<DataConnectorType, string> = {
  'astro:sun-moon': 'Sun & Moon',
  'weather:open-meteo': 'Open-Meteo',
  'seismic:usgs': 'USGS',
  'space:noaa-swpc': 'NOAA SWPC',
  'http:json': 'HTTP JSON',
  'ws:stream': 'WebSocket',
  'sse:stream': 'Server-sent events',
  'file:watch': 'File',
  'mqtt:client': 'MQTT',
  'ocean:noaa-buoy': 'Ocean buoy',
  'air:open-meteo': 'Air quality',
  'space:iss': 'Space station',
  'air:flights': 'Flights overhead',
  'script:js': 'Your script',
  'crowd:text': 'Crowd text',
  'bio:osc-ble': 'Heart rate / EEG',
};

/** Feed id stem per connector: signals read `data:<id>.<field>`. */
const ID_STEMS: Record<DataConnectorType, string> = {
  'astro:sun-moon': 'sky',
  'weather:open-meteo': 'weather',
  'seismic:usgs': 'quakes',
  'space:noaa-swpc': 'space',
  'http:json': 'api',
  'ws:stream': 'stream',
  'sse:stream': 'events',
  'file:watch': 'file',
  'mqtt:client': 'sensors',
  'ocean:noaa-buoy': 'ocean',
  'air:open-meteo': 'air',
  'space:iss': 'iss',
  'air:flights': 'flights',
  'script:js': 'script',
  'crowd:text': 'crowd',
  'bio:osc-ble': 'bio',
};

/** Connectors that take a latitude and longitude. */
export const LOCATED: ReadonlySet<DataConnectorType> = new Set(['astro:sun-moon', 'weather:open-meteo', 'air:open-meteo', 'space:iss', 'air:flights']);

/** Connectors whose fields the user declares (name = selector lines). */
export const DECLARED: ReadonlySet<DataConnectorType> = new Set(['http:json', 'ws:stream', 'sse:stream', 'file:watch', 'mqtt:client', 'script:js']);

/** Connectors that push instead of being polled on an interval. */
export const STREAMED: ReadonlySet<DataConnectorType> = new Set(['ws:stream', 'sse:stream', 'mqtt:client']);

export function newFeedId(type: DataConnectorType, taken: Iterable<string>): string {
  const used = new Set(taken);
  const stem = ID_STEMS[type] ?? 'feed';
  if (!used.has(stem)) return stem;
  for (let n = 2; n < 1000; n++) if (!used.has(`${stem}${n}`)) return `${stem}${n}`;
  return `${stem}${Date.now() % 100000}`;
}

/** A new feed of a connector type, located where the other located feeds are. */
export function newFeed(info: DataConnectorInfo, feeds: DataFeedSpec[], location: { lat: number; lon: number } | null): DataFeedSpec {
  const id = newFeedId(info.type, feeds.map((feed) => feed.id));
  const config: Record<string, unknown> = { ...info.defaults };
  if (location && LOCATED.has(info.type)) {
    config.lat = location.lat;
    config.lon = location.lon;
  }
  const label = info.type === 'astro:sun-moon' ? 'Sky' : (SOURCE_NAMES[info.type] ?? info.label);
  return { id, type: info.type, label, enabled: true, config };
}

/** The first located feed's position, the one the top bar shows. */
export function feedLocation(feeds: DataFeedSpec[]): { lat: number; lon: number } | null {
  for (const feed of feeds) {
    if (!LOCATED.has(feed.type)) continue;
    const lat = Number(feed.config.lat);
    const lon = Number(feed.config.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
  }
  return null;
}

/** Every located feed moved to one place. */
export function withLocation(feeds: DataFeedSpec[], lat: number, lon: number): DataFeedSpec[] {
  return feeds.map((feed) => (LOCATED.has(feed.type) ? { ...feed, config: { ...feed.config, lat, lon } } : feed));
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 s';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${+s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = s / 60;
  if (m < 60) return `${+m.toFixed(m < 10 ? 1 : 0)} min`;
  const h = m / 60;
  return `${+h.toFixed(h < 10 ? 1 : 0)} h`;
}

/** "2 min ago", "just now". */
export function formatAgo(ms: number | null, now: number): string {
  if (!ms) return 'no data yet';
  const d = now - ms;
  if (d < 5000) return 'just now';
  return `${formatDuration(d)} ago`;
}

export function formatClock(ms: number | null): string {
  if (!ms) return '--:--:--';
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** How often a feed reads, for its row. */
export function feedCadence(feed: DataFeedSpec): string {
  if (STREAMED.has(feed.type)) return 'live stream';
  if (feed.type === 'file:watch') return `checks every ${formatDuration(Number(feed.config.pollMs) || 2000)}`;
  const every = Number(feed.config.intervalMs);
  return Number.isFinite(every) && every > 0 ? `every ${formatDuration(every)}` : 'polled';
}

/** A raw reading with sensible precision and its unit. */
export function formatRaw(value: number, unit: string): string {
  if (!Number.isFinite(value)) return '–';
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  const text = value.toFixed(digits).replace('-', '−');
  if (!unit) return text;
  return unit === '°' || unit === '%' ? `${text} ${unit}` : `${text} ${unit === 'deg' ? '°' : unit}`;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '–';
  return String(+value.toFixed(Math.abs(value) >= 100 ? 0 : 2)).replace('-', '−');
}

/** The range a field is mapped from, or null for adaptive. */
export function fieldDomain(options: DataFieldOptions | undefined, fallback: [number, number] | null): [number, number] | null {
  if (options && 'domain' in options) return options.domain ?? null;
  return fallback;
}

export function rangeText(domain: [number, number] | null): string {
  if (!domain) return 'auto';
  return `${formatNumber(domain[0])} – ${formatNumber(domain[1])}`;
}

export const DEFAULT_SMOOTHING: Required<Pick<DataSmoothing, 'mode' | 'stiffness' | 'damping' | 'tauMs'>> = {
  mode: 'spring', stiffness: 18, damping: 1, tauMs: 800,
};

export function smoothingOf(options: DataFieldOptions | undefined): DataSmoothing {
  return { ...DEFAULT_SMOOTHING, ...(options?.smoothing ?? {}) };
}

export function smoothingText(s: DataSmoothing): string {
  if (s.mode === 'none') return 'None';
  if (s.mode === 'slew') return `Slew · ${formatDuration(s.tauMs ?? DEFAULT_SMOOTHING.tauMs)}`;
  return `Spring · ${formatNumber(s.stiffness ?? DEFAULT_SMOOTHING.stiffness)}`;
}

/**
 * The smoothing's response to a step from 0 to 1, sampled `samples` times
 * over `seconds`, with the same integration the worker's conditioner uses.
 */
export function stepResponse(s: DataSmoothing, seconds: number, samples = 120): number[] {
  const out: number[] = [];
  let value = 0;
  let velocity = 0;
  const dt = seconds / samples;
  const k = Math.max(0.01, s.stiffness ?? DEFAULT_SMOOTHING.stiffness);
  const c = 2 * Math.sqrt(k) * Math.max(0, s.damping ?? DEFAULT_SMOOTHING.damping);
  const tau = Math.max(0.001, (s.tauMs ?? DEFAULT_SMOOTHING.tauMs) / 1000);
  for (let i = 0; i < samples; i++) {
    if (s.mode === 'none') value = 1;
    else if (s.mode === 'slew') {
      let step = (1 - value) * (1 - Math.exp(-dt / tau));
      if (s.maxRate && s.maxRate > 0) step = Math.min(s.maxRate * dt, step);
      value += step;
    } else {
      let left = dt;
      while (left > 1e-9) {
        const h = Math.min(left, 1 / 240);
        velocity += (k * (1 - value) - c * velocity) * h;
        value += velocity * h;
        left -= h;
      }
    }
    out.push(value);
  }
  return out;
}

/** How long the step-response plot runs: long enough to settle. */
export function responseSeconds(s: DataSmoothing): number {
  if (s.mode === 'slew') return Math.min(600, Math.max(0.5, 5 * (s.tauMs ?? DEFAULT_SMOOTHING.tauMs) / 1000));
  if (s.mode === 'none') return 1;
  const k = Math.max(0.01, s.stiffness ?? DEFAULT_SMOOTHING.stiffness);
  const zeta = Math.max(0.05, s.damping ?? DEFAULT_SMOOTHING.damping);
  return Math.min(120, Math.max(0.5, 8 / (Math.sqrt(k) * Math.min(1, zeta))));
}

/** SVG polyline points for a series of values, scaled into w×h (y up). */
export function polyline(values: number[], w: number, h: number, lo?: number, hi?: number, pad = 2): string {
  if (!values.length) return '';
  let min = lo ?? Infinity;
  let max = hi ?? -Infinity;
  if (lo === undefined || hi === undefined) {
    for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  }
  const span = max - min || 1;
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  return values
    .map((v, i) => `${+(i * step).toFixed(1)},${+(h - pad - ((v - min) / span) * (h - 2 * pad)).toFixed(1)}`)
    .join(' ');
}

/**
 * The generic connectors' field map as editable lines and back:
 *   http/ws/sse/file:  windSpeed = $.current.wind
 *   mqtt:              co2 = museum/room1/co2, $.value
 */
export function fieldsToLines(type: DataConnectorType, fields: unknown): string {
  if (!fields || typeof fields !== 'object') return '';
  return Object.entries(fields as Record<string, unknown>)
    .map(([name, spec]) => {
      if (type === 'mqtt:client' && spec && typeof spec === 'object') {
        const { topic, selector } = spec as { topic?: string; selector?: string };
        return `${name} = ${topic ?? ''}${selector ? `, ${selector}` : ''}`;
      }
      if (type === 'script:js') return spec ? `${name} = ${String(spec)}` : name;
      return `${name} = ${String(spec ?? '')}`;
    })
    .join('\n');
}

export function linesToFields(type: DataConnectorType, text: string): { fields: Record<string, unknown>; errors: string[] } {
  const fields: Record<string, unknown> = {};
  const errors: string[] = [];
  text.split('\n').forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    const name = (eq > 0 ? trimmed.slice(0, eq) : '').trim();
    const rest = eq > 0 ? trimmed.slice(eq + 1).trim() : '';
    // A script's fields are just names, each with an optional range.
    if (type === 'script:js') {
      const bare = eq > 0 ? name : trimmed;
      if (!/^[A-Za-z_]\w{0,31}$/.test(bare)) {
        errors.push(`Line ${i + 1}: write a field name, optionally = min, max`);
        return;
      }
      fields[bare] = rest;
      return;
    }
    if (!/^[A-Za-z_]\w{0,31}$/.test(name) || !rest) {
      errors.push(`Line ${i + 1}: write name = ${type === 'mqtt:client' ? 'topic' : 'selector'}`);
      return;
    }
    if (type === 'mqtt:client') {
      const comma = rest.indexOf(',');
      const topic = (comma >= 0 ? rest.slice(0, comma) : rest).trim();
      const selector = comma >= 0 ? rest.slice(comma + 1).trim() : '';
      fields[name] = selector ? { topic, selector } : { topic };
    } else {
      fields[name] = rest;
    }
  });
  return { fields, errors };
}

export type DotTone = 'live' | 'replay' | 'error' | 'off';

export function stateTone(state: DataFeedState | undefined, enabled: boolean): DotTone {
  if (!enabled || state === 'off') return 'off';
  if (state === 'live') return 'live';
  if (state === 'replay' || state === 'stale') return 'replay';
  if (state === 'error') return 'error';
  return 'off';
}

export function stateText(state: DataFeedState | undefined, enabled: boolean): string {
  if (!enabled) return 'Off';
  switch (state) {
    case 'live': return 'Live';
    case 'replay': return 'Replaying cached data';
    case 'stale': return 'Offline';
    case 'error': return 'Not working';
    case 'waiting': return 'Waiting for the first reading';
    default: return 'Starting';
  }
}

/** The ISF expression that reads one dataTex0 cell. */
export function shaderRead(column: number, row: number, rows: number): string {
  return `IMG_NORM_PIXEL(dataTex0, vec2((${column} + 0.5) / 16.0, (${row} + 0.5) / ${Math.max(1, rows)}.0)).r`;
}

/** Options for "Poll every", starting at the connector's shortest interval. */
export function pollChoices(type: DataConnectorType): number[] {
  const min: Partial<Record<DataConnectorType, number>> = {
    'astro:sun-moon': 250, 'weather:open-meteo': 60000, 'seismic:usgs': 30000, 'space:noaa-swpc': 60000, 'http:json': 2000,
    'ocean:noaa-buoy': 300000, 'air:open-meteo': 600000, 'space:iss': 5000, 'air:flights': 300000,
  };
  const all = [1000, 5000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000];
  return all.filter((ms) => ms >= (min[type] ?? 1000));
}
