import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const astro = require('../../../electron/datahub/connectors/astro.cjs');

// Reference values: the suncalc test suite (same algorithm, Kyiv-ish, 2013-03-05 UTC).
const REF_DATE = Date.parse('2013-03-05T00:00:00Z');
const LAT = 50.5;
const LNG = 30.5;

describe('astro:sun-moon math', () => {
  it('matches the reference sun position', () => {
    const sun = astro.sunPosition(REF_DATE, LAT, LNG);
    expect(sun.azimuth).toBeCloseTo(-2.5003175907168385, 9);
    expect(sun.altitude).toBeCloseTo(-0.7000406838781611, 9);
  });

  it('matches the reference moon position and illumination', () => {
    const moon = astro.moonPosition(REF_DATE, LAT, LNG);
    expect(moon.azimuth).toBeCloseTo(-0.9783999522438226, 9);
    expect(moon.altitude).toBeCloseTo(0.014551482243892251, 9);
    expect(moon.distance).toBeCloseTo(364121.37256256194, 3);
    const illum = astro.moonIllumination(REF_DATE);
    expect(illum.fraction).toBeCloseTo(0.4848068202456373, 9);
    expect(illum.phase).toBeCloseTo(0.7548368838538762, 9);
    expect(illum.angle).toBeCloseTo(1.6732942678578346, 9);
  });

  it('matches the reference sun times to the second', () => {
    const times = astro.sunTimes(REF_DATE, LAT, LNG);
    const expected: Record<string, string> = {
      solarNoon: '2013-03-05T10:10:57Z',
      nadir: '2013-03-04T22:10:57Z',
      sunrise: '2013-03-05T04:34:56Z',
      sunset: '2013-03-05T15:46:57Z',
      dawn: '2013-03-05T04:02:17Z',
      dusk: '2013-03-05T16:19:36Z',
      nauticalDawn: '2013-03-05T03:24:31Z',
      nauticalDusk: '2013-03-05T16:57:22Z',
      goldenHourEnd: '2013-03-05T05:19:01Z',
      goldenHour: '2013-03-05T15:02:52Z',
    };
    for (const [name, iso] of Object.entries(expected)) {
      expect(Math.abs(times[name] - Date.parse(iso)), name).toBeLessThan(1000);
    }
  });

  it('agrees with physical expectations at other places and dates', () => {
    // London, midsummer, 12:02 UTC (solar noon): ~90 - 51.5 + 23.44 = 61.9 deg, due south.
    const london = astro.sample(Date.parse('2024-06-21T12:02:00Z'), 51.5074, -0.1278);
    expect(london.sunElevation).toBeGreaterThan(61.3);
    expect(london.sunElevation).toBeLessThan(62.5);
    expect(Math.abs(london.sunAzimuth - 180)).toBeLessThan(2);
    expect(london.daylight).toBe(1);
    expect(london.golden).toBe(0);
    // Same place at local midnight: well below the horizon.
    const night = astro.sample(Date.parse('2024-06-21T23:00:00Z'), 51.5074, -0.1278);
    expect(night.sunElevation).toBeLessThan(-10);
    expect(night.daylight).toBe(0);
    // Sydney at sunrise-ish in midwinter: sun low in the east-northeast, golden light.
    const sydney = astro.sample(Date.parse('2024-06-20T21:10:00Z'), -33.8688, 151.2093);
    expect(sydney.sunElevation).toBeGreaterThan(-3);
    expect(sydney.sunElevation).toBeLessThan(6);
    expect(sydney.sunAzimuth).toBeGreaterThan(45);
    expect(sydney.sunAzimuth).toBeLessThan(80);
    expect(sydney.golden).toBe(1);
    // Moon: full on 2024-01-25 17:54 UTC, new on 2024-01-11 11:57 UTC.
    const full = astro.sample(Date.parse('2024-01-25T17:54:00Z'), 0, 0);
    expect(full.moonIllumination).toBeGreaterThan(0.99);
    expect(Math.abs(full.moonPhase - 0.5)).toBeLessThan(0.02);
    const fresh = astro.sample(Date.parse('2024-01-11T11:57:00Z'), 0, 0);
    expect(fresh.moonIllumination).toBeLessThan(0.01);
    expect(Math.min(fresh.moonPhase, 1 - fresh.moonPhase)).toBeLessThan(0.02);
  });

  it('runs offline as a connector and refuses a bad location', async () => {
    const feed = astro.connector.create({ lat: 51.5, lon: -0.12 }, { now: () => Date.parse('2024-06-21T12:02:00Z') });
    const { values } = await feed.poll();
    expect(Object.keys(values).sort()).toEqual(astro.connector.fields.map((f: { key: string }) => f.key).sort());
    expect(values.sunElevation).toBeGreaterThan(60);
    expect(() => astro.connector.create({ lat: 120, lon: 0 })).toThrow(/lat/);
  });
});
