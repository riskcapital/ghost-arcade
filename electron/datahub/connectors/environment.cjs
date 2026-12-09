'use strict';

// Zero-key public feeds: Open-Meteo weather, USGS earthquakes, NOAA SWPC
// space weather. Each request carries only what the API needs (a location
// for weather; nothing for the global feeds), never anything about the user.

const { fetchJson, num, haversineKm, latLon, intervalMs } = require('./shared.cjs');

// --- weather:open-meteo ------------------------------------------------------

const OPEN_METEO_CURRENT = [
  'temperature_2m', 'relative_humidity_2m', 'precipitation', 'cloud_cover',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
];

/**
 * Wind vector the air moves towards, in m/s: x east, y north. Weather APIs
 * give the bearing the wind comes FROM, so the vector points the other way.
 */
function windVector(speed, fromDeg) {
  const rad = (fromDeg * Math.PI) / 180;
  return { x: -speed * Math.sin(rad), y: -speed * Math.cos(rad) };
}

function parseOpenMeteo(document) {
  const current = document?.current;
  if (!current || typeof current !== 'object') throw new Error('Open-Meteo reply has no "current" block');
  const speed = num(current.wind_speed_10m);
  const direction = num(current.wind_direction_10m);
  const values = {
    temperature: num(current.temperature_2m),
    humidity: num(current.relative_humidity_2m),
    precipitation: num(current.precipitation),
    cloudCover: num(current.cloud_cover),
    windSpeed: speed,
    windGusts: num(current.wind_gusts_10m),
    windDirection: direction,
  };
  if (speed !== undefined && direction !== undefined) {
    const v = windVector(speed, direction);
    values.windX = v.x;
    values.windY = v.y;
  }
  for (const key of Object.keys(values)) if (values[key] === undefined) delete values[key];
  return values;
}

const openMeteo = {
  type: 'weather:open-meteo',
  label: 'Weather (Open-Meteo)',
  fields: [
    { key: 'windSpeed', unit: 'm/s', domain: [0, 25] },
    { key: 'windGusts', unit: 'm/s', domain: [0, 35] },
    { key: 'windDirection', unit: 'deg', domain: [0, 360] },
    { key: 'windX', unit: 'm/s', domain: [-25, 25] },
    { key: 'windY', unit: 'm/s', domain: [-25, 25] },
    { key: 'temperature', unit: '°C', domain: [-20, 40] },
    { key: 'humidity', unit: '%', domain: [0, 100] },
    { key: 'precipitation', unit: 'mm', domain: [0, 10] },
    { key: 'cloudCover', unit: '%', domain: [0, 100] },
  ],
  defaults: { lat: 51.5074, lon: -0.1278, intervalMs: 600000 },
  create(config, env = {}) {
    const { lat, lon } = latLon(config, this.type);
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', lat.toFixed(4));
    url.searchParams.set('longitude', lon.toFixed(4));
    url.searchParams.set('current', OPEN_METEO_CURRENT.join(','));
    url.searchParams.set('wind_speed_unit', 'ms');
    return {
      // Open-Meteo refreshes "current" every 15 min; 10 min by default, never under 1.
      intervalMs: intervalMs(config, 600000, 60000),
      async poll() {
        return { values: parseOpenMeteo(await fetchJson(env, url)) };
      },
    };
  },
};

// --- seismic:usgs -----------------------------------------------------------

const USGS_FEEDS = {
  hour: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson',
  day: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
  significant: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson',
};

/**
 * Summarise a USGS GeoJSON summary feed. `seen` (a Set of event ids) is
 * updated; quakes not seen before at or above `minMagnitude` become events.
 * The first poll only primes `seen`, so restarting the app never replays an
 * hour of old quakes as new spikes.
 */
function parseUsgs(document, { lat, lon, minMagnitude = 0, radiusKm = 0, seen, nowMs = Date.now(), primed = true } = {}) {
  const features = Array.isArray(document?.features) ? document.features : null;
  if (!features) throw new Error('USGS reply has no features');
  const quakes = [];
  for (const feature of features) {
    const mag = num(feature?.properties?.mag);
    const time = num(feature?.properties?.time);
    const [qLon, qLat, depth] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates.map(num) : [];
    if (mag === undefined || time === undefined) continue;
    const distanceKm = lat !== undefined && qLat !== undefined && qLon !== undefined ? haversineKm(lat, lon, qLat, qLon) : undefined;
    if (radiusKm > 0 && (distanceKm === undefined || distanceKm > radiusKm)) continue;
    quakes.push({ id: String(feature.id ?? `${time}:${mag}`), mag, time, depth, lat: qLat, lon: qLon, distanceKm, place: feature?.properties?.place });
  }
  quakes.sort((a, b) => b.time - a.time);
  const latest = quakes[0];
  const events = [];
  for (const quake of quakes) {
    if (seen && !seen.has(quake.id)) {
      seen.add(quake.id);
      if (primed && quake.mag >= minMagnitude) {
        events.push({ field: 'latestMagnitude', kind: 'quake', value: quake.mag, label: quake.place ? String(quake.place).slice(0, 120) : '' });
      }
    }
  }
  // Keep the id set bounded to what the feed can still show.
  if (seen && seen.size > 4096) {
    const keep = new Set(quakes.map((quake) => quake.id));
    for (const id of seen) if (!keep.has(id)) seen.delete(id);
  }
  const values = {
    count: quakes.length,
    maxMagnitude: quakes.length ? Math.max(...quakes.map((quake) => quake.mag)) : 0,
  };
  if (latest) {
    values.latestMagnitude = latest.mag;
    if (latest.depth !== undefined) values.latestDepth = latest.depth;
    if (latest.distanceKm !== undefined) values.latestDistance = latest.distanceKm;
    values.latestAgeMinutes = Math.max(0, (nowMs - latest.time) / 60000);
  }
  // The newest few, one block of fields each, for effects that place them
  // (Quake rings reads them as a run of signals from q1Lat).
  quakes.slice(0, RECENT_QUAKES).forEach((quake, i) => {
    const k = `q${i + 1}`;
    if (quake.lat !== undefined && quake.lon !== undefined) {
      values[`${k}Lat`] = quake.lat;
      values[`${k}Lon`] = quake.lon;
    }
    values[`${k}Mag`] = quake.mag;
    if (quake.depth !== undefined) values[`${k}Depth`] = quake.depth;
    values[`${k}Age`] = Math.max(0, (nowMs - quake.time) / 60000);
  });
  return { values, events };
}

const RECENT_QUAKES = 8;
const RECENT_FIELDS = Array.from({ length: RECENT_QUAKES }, (_, i) => [
  { key: `q${i + 1}Lat`, unit: '°', domain: [-90, 90], group: 'recent' },
  { key: `q${i + 1}Lon`, unit: '°', domain: [-180, 180], group: 'recent' },
  { key: `q${i + 1}Mag`, unit: 'M', domain: [0, 8], group: 'recent' },
  { key: `q${i + 1}Depth`, unit: 'km', domain: [0, 700], group: 'recent' },
  { key: `q${i + 1}Age`, unit: 'min', domain: [0, 1440], group: 'recent' },
]).flat();

const usgs = {
  type: 'seismic:usgs',
  label: 'Earthquakes (USGS)',
  fields: [
    { key: 'latestMagnitude', unit: 'M', domain: [0, 8] },
    { key: 'maxMagnitude', unit: 'M', domain: [0, 8] },
    { key: 'latestDepth', unit: 'km', domain: [0, 700] },
    { key: 'latestDistance', unit: 'km', domain: [0, 20000] },
    { key: 'latestAgeMinutes', unit: 'min', domain: [0, 1440] },
    { key: 'count', unit: '', domain: [0, 400] },
    ...RECENT_FIELDS,
  ],
  defaults: { window: 'hour', minMagnitude: 2.5, radiusKm: 0, intervalMs: 60000 },
  create(config, env = {}) {
    const url = USGS_FEEDS[config.window] || USGS_FEEDS.hour;
    const hasPlace = config.lat !== undefined && config.lat !== '' && config.lon !== undefined && config.lon !== '';
    const place = hasPlace ? latLon(config, this.type) : {};
    const seen = new Set();
    let primed = false;
    const now = env.now || Date.now;
    return {
      intervalMs: intervalMs(config, 60000, 30000),
      async poll() {
        const result = parseUsgs(await fetchJson(env, url), {
          ...place,
          minMagnitude: Number(config.minMagnitude) || 0,
          radiusKm: Number(config.radiusKm) || 0,
          seen,
          nowMs: now(),
          primed,
        });
        primed = true;
        return result;
      },
    };
  },
};

// --- space:noaa-swpc --------------------------------------------------------

const SWPC = {
  plasma: 'https://services.swpc.noaa.gov/products/solar-wind/plasma-5-minute.json',
  mag: 'https://services.swpc.noaa.gov/products/solar-wind/mag-5-minute.json',
  kp: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
};

/**
 * SWPC products come as an array of rows whose first row names the columns
 * (older products), or as an array of objects (newer ones). Returns the
 * newest row with a number in `column`, as a number.
 */
function latestSwpcValue(document, column) {
  if (!Array.isArray(document) || !document.length) return undefined;
  if (Array.isArray(document[0])) {
    const index = document[0].indexOf(column);
    if (index < 0) return undefined;
    for (let row = document.length - 1; row >= 1; row--) {
      const value = num(document[row]?.[index]);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  for (let row = document.length - 1; row >= 0; row--) {
    const value = num(document[row]?.[column]);
    if (value !== undefined) return value;
  }
  return undefined;
}

const swpc = {
  type: 'space:noaa-swpc',
  label: 'Space weather (NOAA SWPC)',
  fields: [
    { key: 'solarWindSpeed', unit: 'km/s', domain: [250, 900] },
    { key: 'density', unit: 'p/cm³', domain: [0, 30] },
    { key: 'bz', unit: 'nT', domain: [-20, 20] },
    { key: 'bt', unit: 'nT', domain: [0, 30] },
    { key: 'kp', unit: 'Kp', domain: [0, 9] },
  ],
  defaults: { intervalMs: 300000 },
  create(config, env = {}) {
    return {
      intervalMs: intervalMs(config, 300000, 60000),
      async poll() {
        // Three products; one failing still lets the others through.
        const [plasma, mag, kp] = await Promise.allSettled([
          fetchJson(env, SWPC.plasma), fetchJson(env, SWPC.mag), fetchJson(env, SWPC.kp),
        ]);
        if (plasma.status === 'rejected' && mag.status === 'rejected' && kp.status === 'rejected') throw plasma.reason;
        const values = {};
        const put = (key, value) => { if (value !== undefined) values[key] = value; };
        if (plasma.status === 'fulfilled') {
          put('solarWindSpeed', latestSwpcValue(plasma.value, 'speed'));
          put('density', latestSwpcValue(plasma.value, 'density'));
        }
        if (mag.status === 'fulfilled') {
          put('bz', latestSwpcValue(mag.value, 'bz_gsm'));
          put('bt', latestSwpcValue(mag.value, 'bt'));
        }
        if (kp.status === 'fulfilled') put('kp', latestSwpcValue(kp.value, 'Kp') ?? latestSwpcValue(kp.value, 'kp_index'));
        return { values };
      },
    };
  },
};

module.exports = {
  connectors: [openMeteo, usgs, swpc],
  parseOpenMeteo,
  parseUsgs,
  latestSwpcValue,
  windVector,
  USGS_FEEDS,
  SWPC,
};
