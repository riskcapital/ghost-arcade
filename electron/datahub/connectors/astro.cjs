'use strict';

// astro:sun-moon — sun and moon positions, golden hour and moon phase from
// latitude/longitude and the clock alone. No network, so it is the one feed
// an installation can always count on.
//
// The formulas are the standard low-precision ones from Meeus' "Astronomical
// Algorithms" as popularised for the web by suncalc (positions good to well
// under a degree, rise/set to about a minute), which is far below anything a
// projector can show.

const PI = Math.PI;
const RAD = PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;

const toJulian = (ms) => ms / DAY_MS - 0.5 + J1970;
const fromJulian = (j) => (j + 0.5 - J1970) * DAY_MS;
const toDays = (ms) => toJulian(ms) - J2000;

const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));
// Azimuth measured from south, positive towards west (the textbook form).
const azimuthFromSouth = (H, phi, dec) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
const altitude = (H, phi, dec) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
const siderealTime = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;
const solarMeanAnomaly = (d) => RAD * (357.5291 + 0.98560028 * d);

function eclipticLongitude(M) {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const perihelion = RAD * 102.9372;
  return M + C + perihelion + PI;
}

function sunCoords(d) {
  const L = eclipticLongitude(solarMeanAnomaly(d));
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

function moonCoords(d) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.229350 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(M) };
}

function astroRefraction(h) {
  const hh = h < 0 ? 0 : h;
  return 0.0002967 / Math.tan(hh + 0.00312536 / (hh + 0.08901179));
}

/** Sun position in radians: azimuth from south (west positive), altitude. */
function sunPosition(ms, lat, lng) {
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const d = toDays(ms);
  const c = sunCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  return { azimuth: azimuthFromSouth(H, phi, c.dec), altitude: altitude(H, phi, c.dec) };
}

/** Moon position in radians (altitude refracted) and distance in km. */
function moonPosition(ms, lat, lng) {
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const d = toDays(ms);
  const c = moonCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  let h = altitude(H, phi, c.dec);
  h += astroRefraction(h);
  return { azimuth: azimuthFromSouth(H, phi, c.dec), altitude: h, distance: c.dist };
}

/** fraction lit 0..1; phase 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
function moonIllumination(ms) {
  const d = toDays(ms);
  const s = sunCoords(d);
  const m = moonCoords(d);
  const sunDist = 149598000;
  const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
  const inc = Math.atan2(sunDist * Math.sin(phi), m.dist - sunDist * Math.cos(phi));
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
  );
  return {
    fraction: (1 + Math.cos(inc)) / 2,
    phase: 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / PI,
    angle,
  };
}

const J0 = 0.0009;
const julianCycle = (d, lw) => Math.round(d - J0 - lw / (2 * PI));
const approxTransit = (Ht, lw, n) => J0 + (Ht + lw) / (2 * PI) + n;
const solarTransitJ = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
const hourAngle = (h, phi, dec) => Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));

/** Sun event times (epoch ms, NaN when the sun never reaches that altitude that day). */
function sunTimes(ms, lat, lng) {
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const d = toDays(ms);
  const n = julianCycle(d, lw);
  const ds = approxTransit(0, lw, n);
  const M = solarMeanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L, 0);
  const jNoon = solarTransitJ(ds, M, L);
  const out = { solarNoon: fromJulian(jNoon), nadir: fromJulian(jNoon - 0.5) };
  for (const [angle, rise, set] of [
    [-0.833, 'sunrise', 'sunset'],
    [-6, 'dawn', 'dusk'],
    [-12, 'nauticalDawn', 'nauticalDusk'],
    [6, 'goldenHourEnd', 'goldenHour'],
  ]) {
    const w = hourAngle(angle * RAD, phi, dec);
    const jSet = solarTransitJ(approxTransit(w, lw, n), M, L);
    const jRise = jNoon - (jSet - jNoon);
    out[rise] = fromJulian(jRise);
    out[set] = fromJulian(jSet);
  }
  return out;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Compass bearing in degrees (0 north, 90 east) from a from-south azimuth. */
const bearingDeg = (azimuthFromSouthRad) => ((azimuthFromSouthRad / RAD + 180) % 360 + 360) % 360;

/**
 * Everything the feed publishes, for one instant and place. Angles in
 * degrees; factors 0..1.
 *  - daylight: 0 below civil twilight (-6 deg), 1 once the sun is 6 deg up.
 *  - golden: 1 while the sun sits between -4 and 6 deg, fading over 2-4 deg
 *    either side (the warm low-sun light photographers chase).
 */
function sample(ms, lat, lng) {
  const sun = sunPosition(ms, lat, lng);
  const moon = moonPosition(ms, lat, lng);
  const illum = moonIllumination(ms);
  const sunEl = sun.altitude / RAD;
  const golden = smoothstep(-6, -4, sunEl) * (1 - smoothstep(6, 10, sunEl));
  return {
    sunAzimuth: bearingDeg(sun.azimuth),
    sunElevation: sunEl,
    daylight: smoothstep(-6, 6, sunEl),
    golden,
    moonAzimuth: bearingDeg(moon.azimuth),
    moonElevation: moon.altitude / RAD,
    moonPhase: illum.phase,
    moonIllumination: illum.fraction,
  };
}

const FIELDS = [
  { key: 'sunAzimuth', unit: 'deg', domain: [0, 360] },
  { key: 'sunElevation', unit: 'deg', domain: [-90, 90] },
  { key: 'daylight', unit: '', domain: [0, 1] },
  { key: 'golden', unit: '', domain: [0, 1] },
  { key: 'moonAzimuth', unit: 'deg', domain: [0, 360] },
  { key: 'moonElevation', unit: 'deg', domain: [-90, 90] },
  { key: 'moonPhase', unit: '', domain: [0, 1] },
  { key: 'moonIllumination', unit: '', domain: [0, 1] },
];

function validLatLng(config) {
  const lat = Number(config?.lat);
  const lng = Number(config?.lon ?? config?.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error('astro:sun-moon needs lat in -90..90');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error('astro:sun-moon needs lon in -180..180');
  return { lat, lng };
}

const connector = {
  type: 'astro:sun-moon',
  label: 'Sun & Moon',
  offline: true,
  fields: FIELDS,
  defaults: { lat: 51.5074, lon: -0.1278, intervalMs: 1000 },
  create(config, env = {}) {
    const { lat, lng } = validLatLng(config);
    const now = env.now || Date.now;
    return {
      intervalMs: Math.max(250, Number(config.intervalMs) || 1000),
      async poll() {
        // `timeOffsetMs` scrubs the sky for look-dev ("what does dusk look like").
        return { values: sample(now() + (Number(config.timeOffsetMs) || 0), lat, lng) };
      },
    };
  },
};

module.exports = { connector, sample, sunPosition, moonPosition, moonIllumination, sunTimes, bearingDeg };
