'use strict';

// More zero-key public feeds: NOAA ocean buoys (and tide stations), Open-Meteo
// air quality, the space station's position, and flights overhead (OpenSky).
// Each request carries only what the API needs (a station id or a location),
// never anything about the user. Parsers are pure, so they test offline.

const { FeedError, fetchJson, num, haversineKm, latLon, intervalMs } = require('./shared.cjs');

const finite = (v) => (Number.isFinite(v) ? v : undefined);
const clean = (values) => {
  for (const key of Object.keys(values)) if (values[key] === undefined) delete values[key];
  return values;
};

// --- ocean:noaa-buoy ---------------------------------------------------------

/**
 * NDBC realtime2 standard meteorological text: two header lines (`#YY MM
 * DD hh mm WDIR WSPD GST WVHT DPD APD MWD PRES ATMP WTMP ...`, then units),
 * newest observation first; `MM` is missing. Returns the newest value of
 * each column (searching down until one is present).
 */
function parseNdbc(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  const header = lines.find((l) => l.startsWith('#YY') || l.startsWith('YY'));
  if (!header) throw new FeedError('buoy reply has no header');
  const cols = header.replace(/^#/, '').trim().split(/\s+/);
  const rows = lines.filter((l) => !l.startsWith('#')).map((l) => l.trim().split(/\s+/));
  if (!rows.length) throw new FeedError('buoy reply has no observations');
  const latest = (name) => {
    const i = cols.indexOf(name);
    if (i < 0) return undefined;
    for (const row of rows.slice(0, 24)) {
      const v = row[i] === 'MM' ? undefined : num(row[i]);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  return clean({
    waveHeight: latest('WVHT'),
    swellPeriod: latest('DPD'),
    meanPeriod: latest('APD'),
    waveDirection: latest('MWD'),
    waterTemp: latest('WTMP'),
    airTemp: latest('ATMP'),
    buoyWind: latest('WSPD'),
    pressure: latest('PRES'),
  });
}

/** NOAA CO-OPS water level JSON: `{ data: [{ t, v }] }`, newest last. */
function parseTide(doc) {
  const data = Array.isArray(doc?.data) ? doc.data : [];
  for (let i = data.length - 1; i >= 0; i--) {
    const v = num(data[i]?.v);
    if (v !== undefined) return v;
  }
  return undefined;
}

const STATION = /^[A-Za-z0-9]{3,8}$/;

const buoy = {
  type: 'ocean:noaa-buoy',
  label: 'Ocean buoy + tides (NOAA)',
  fields: [
    { key: 'waveHeight', unit: 'm', domain: [0, 8] },
    { key: 'swellPeriod', unit: 's', domain: [0, 20] },
    { key: 'meanPeriod', unit: 's', domain: [0, 15] },
    { key: 'waveDirection', unit: 'deg', domain: [0, 360] },
    { key: 'waterTemp', unit: '°C', domain: [0, 30] },
    { key: 'airTemp', unit: '°C', domain: [-20, 40] },
    { key: 'buoyWind', unit: 'm/s', domain: [0, 25] },
    { key: 'pressure', unit: 'hPa', domain: [960, 1050] },
    { key: 'tideLevel', unit: 'm', domain: [-3, 3] },
  ],
  // 46026: San Francisco; tide 9414290: San Francisco (Golden Gate).
  defaults: { station: '46026', tideStation: '', intervalMs: 600000 },
  create(config, env = {}) {
    const station = String(config.station || '').trim();
    if (!STATION.test(station)) throw new FeedError('ocean:noaa-buoy needs an NDBC station id (like 46026)');
    const tideStation = String(config.tideStation || '').trim();
    if (tideStation && !/^\d{7}$/.test(tideStation)) throw new FeedError('A tide station id is 7 digits (like 9414290)');
    return {
      intervalMs: intervalMs(config, 600000, 300000),
      async poll() {
        const text = await fetchJson(env, `https://www.ndbc.noaa.gov/data/realtime2/${station.toUpperCase()}.txt`, { text: true });
        const values = parseNdbc(text);
        if (tideStation) {
          const url = new URL('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter');
          for (const [k, v] of Object.entries({ product: 'water_level', date: 'latest', station: tideStation, datum: 'MLLW', units: 'metric', time_zone: 'gmt', format: 'json', application: 'ghost-arcade' })) url.searchParams.set(k, v);
          const tide = parseTide(await fetchJson(env, url.toString()).catch(() => null));
          if (tide !== undefined) values.tideLevel = tide;
        }
        return { values };
      },
    };
  },
};

// --- air:open-meteo ----------------------------------------------------------

const AIR_CURRENT = ['pm2_5', 'pm10', 'ozone', 'nitrogen_dioxide', 'uv_index', 'european_aqi', 'us_aqi', 'grass_pollen', 'birch_pollen'];

function parseAir(doc) {
  const c = doc?.current;
  if (!c || typeof c !== 'object') throw new FeedError('air quality reply has no current values');
  return clean({
    pm25: finite(num(c.pm2_5)),
    pm10: finite(num(c.pm10)),
    ozone: finite(num(c.ozone)),
    no2: finite(num(c.nitrogen_dioxide)),
    uvIndex: finite(num(c.uv_index)),
    europeanAqi: finite(num(c.european_aqi)),
    usAqi: finite(num(c.us_aqi)),
    grassPollen: finite(num(c.grass_pollen)),
    birchPollen: finite(num(c.birch_pollen)),
  });
}

const air = {
  type: 'air:open-meteo',
  label: 'Air quality (Open-Meteo)',
  fields: [
    { key: 'pm25', unit: 'µg/m³', domain: [0, 75] },
    { key: 'pm10', unit: 'µg/m³', domain: [0, 150] },
    { key: 'ozone', unit: 'µg/m³', domain: [0, 240] },
    { key: 'no2', unit: 'µg/m³', domain: [0, 200] },
    { key: 'uvIndex', unit: '', domain: [0, 11] },
    { key: 'europeanAqi', unit: '', domain: [0, 100] },
    { key: 'usAqi', unit: '', domain: [0, 300] },
    { key: 'grassPollen', unit: 'grains/m³', domain: [0, 200] },
    { key: 'birchPollen', unit: 'grains/m³', domain: [0, 500] },
  ],
  defaults: { lat: 51.5074, lon: -0.1278, intervalMs: 900000 },
  create(config, env = {}) {
    const { lat, lon } = latLon(config, this.type);
    return {
      intervalMs: intervalMs(config, 900000, 600000),
      async poll() {
        const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
        url.searchParams.set('latitude', lat.toFixed(4));
        url.searchParams.set('longitude', lon.toFixed(4));
        url.searchParams.set('current', AIR_CURRENT.join(','));
        return { values: parseAir(await fetchJson(env, url.toString())) };
      },
    };
  },
};

// --- space:iss ---------------------------------------------------------------

/** wheretheiss.at: latitude, longitude, altitude (km), velocity (km/h), visibility. */
function parseIss(doc, place) {
  const lat = num(doc?.latitude);
  const lon = num(doc?.longitude);
  if (lat === undefined || lon === undefined) throw new FeedError('station reply has no position');
  const values = {
    issLat: lat,
    issLon: lon,
    altitude: finite(num(doc?.altitude)),
    speed: finite(num(doc?.velocity)),
    daylight: doc?.visibility === 'daylight' ? 1 : 0,
  };
  if (place) {
    const ground = haversineKm(place.lat, place.lon, lat, lon);
    values.distance = ground;
    // 1 directly overhead, 0 past ~2,000 km (below the horizon).
    values.overhead = Math.max(0, 1 - ground / 2000);
  }
  return clean(values);
}

const iss = {
  type: 'space:iss',
  label: 'Space station (ISS)',
  fields: [
    { key: 'issLat', unit: '°', domain: [-52, 52] },
    { key: 'issLon', unit: '°', domain: [-180, 180] },
    { key: 'altitude', unit: 'km', domain: [400, 440] },
    { key: 'speed', unit: 'km/h', domain: [27500, 27700] },
    { key: 'daylight', unit: '', domain: [0, 1] },
    { key: 'distance', unit: 'km', domain: [0, 20000] },
    { key: 'overhead', unit: '', domain: [0, 1] },
  ],
  defaults: { lat: 51.5074, lon: -0.1278, intervalMs: 10000 },
  create(config, env = {}) {
    const hasPlace = config.lat !== undefined && config.lat !== '' && config.lon !== undefined && config.lon !== '';
    const place = hasPlace ? latLon(config, this.type) : null;
    return {
      intervalMs: intervalMs(config, 10000, 5000),
      async poll() {
        return { values: parseIss(await fetchJson(env, 'https://api.wheretheiss.at/v1/satellites/25544'), place) };
      },
    };
  },
};

// --- air:flights (OpenSky) ---------------------------------------------------

/**
 * OpenSky state vectors: `states` rows of [icao24, callsign, country,
 * time_position, last_contact, lon, lat, baro_altitude, on_ground,
 * velocity, true_track, vertical_rate, ...]. Airborne ones only.
 */
function parseFlights(doc, place) {
  const states = Array.isArray(doc?.states) ? doc.states : [];
  const flying = states
    .map((s) => ({ lon: num(s?.[5]), lat: num(s?.[6]), alt: num(s?.[7]), ground: s?.[8] === true, speed: num(s?.[9]), track: num(s?.[10]) }))
    .filter((f) => !f.ground && f.lat !== undefined && f.lon !== undefined);
  const values = { count: flying.length };
  if (flying.length) {
    const alts = flying.map((f) => f.alt).filter((a) => a !== undefined);
    if (alts.length) values.meanAltitude = alts.reduce((a, b) => a + b, 0) / alts.length;
    let nearest = null;
    for (const f of flying) {
      const d = haversineKm(place.lat, place.lon, f.lat, f.lon);
      if (!nearest || d < nearest.d) nearest = { ...f, d };
    }
    values.nearestDistance = nearest.d;
    if (nearest.alt !== undefined) values.nearestAltitude = nearest.alt;
    if (nearest.track !== undefined) values.nearestHeading = nearest.track;
    if (nearest.speed !== undefined) values.nearestSpeed = nearest.speed;
  }
  return clean(values);
}

const flights = {
  type: 'air:flights',
  label: 'Flights overhead (OpenSky)',
  fields: [
    { key: 'count', unit: '', domain: [0, 60] },
    { key: 'nearestDistance', unit: 'km', domain: [0, 100] },
    { key: 'nearestAltitude', unit: 'm', domain: [0, 12000] },
    { key: 'nearestHeading', unit: 'deg', domain: [0, 360] },
    { key: 'nearestSpeed', unit: 'm/s', domain: [0, 300] },
    { key: 'meanAltitude', unit: 'm', domain: [0, 12000] },
  ],
  defaults: { lat: 51.5074, lon: -0.1278, radiusKm: 50, intervalMs: 300000 },
  create(config, env = {}) {
    const place = latLon(config, this.type);
    const radius = Math.min(200, Math.max(5, Number(config.radiusKm) || 50));
    const dLat = radius / 111;
    const dLon = radius / (111 * Math.max(0.15, Math.cos((place.lat * Math.PI) / 180)));
    return {
      // Anonymous OpenSky allows a few hundred small requests a day: 5 min minimum.
      intervalMs: intervalMs(config, 300000, 300000),
      async poll() {
        const url = new URL('https://opensky-network.org/api/states/all');
        url.searchParams.set('lamin', (place.lat - dLat).toFixed(3));
        url.searchParams.set('lamax', (place.lat + dLat).toFixed(3));
        url.searchParams.set('lomin', (place.lon - dLon).toFixed(3));
        url.searchParams.set('lomax', (place.lon + dLon).toFixed(3));
        return { values: parseFlights(await fetchJson(env, url.toString()), place) };
      },
    };
  },
};

module.exports = { connectors: [buoy, air, iss, flights], parseNdbc, parseTide, parseAir, parseIss, parseFlights };
