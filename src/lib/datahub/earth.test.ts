import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const earth = require('../../../electron/datahub/connectors/earth.cjs');
const { getConnector, describeConnectors } = require('../../../electron/datahub/connectors/index.cjs');

describe('more zero-key feeds', () => {
  it('reads the newest NDBC buoy values, skipping missing ones', () => {
    const text = [
      '#YY  MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE',
      '#yr  mo dy hr mn degT m/s  m/s     m   sec   sec degT   hPa  degC  degC  degC  nmi  hPa    ft',
      '2026 12 09 10 50 290  7.0  9.0    MM    MM    MM  MM 1018.2  12.1  13.4    MM   MM   MM    MM',
      '2026 12 09 10 40 290  6.0  8.0   2.4  11.0   7.5 280 1018.1  12.0  13.4    MM   MM   MM    MM',
    ].join('\n');
    const v = earth.parseNdbc(text);
    expect(v.waveHeight).toBe(2.4);
    expect(v.swellPeriod).toBe(11);
    expect(v.buoyWind).toBe(7);
    expect(v.waterTemp).toBe(13.4);
  });

  it('reads tide level, air quality, the station and flights', () => {
    expect(earth.parseTide({ data: [{ t: 'a', v: '0.5' }, { t: 'b', v: '0.61' }] })).toBe(0.61);
    const a = earth.parseAir({ current: { pm2_5: 12.3, us_aqi: 51, uv_index: 2 } });
    expect(a).toMatchObject({ pm25: 12.3, usAqi: 51, uvIndex: 2 });
    const s = earth.parseIss({ latitude: 51.5, longitude: -0.12, altitude: 420, velocity: 27600, visibility: 'eclipsed' }, { lat: 51.5, lon: -0.13 });
    expect(s.daylight).toBe(0);
    expect(s.overhead).toBeGreaterThan(0.99);
    const f = earth.parseFlights({ states: [
      ['a', 'X1', 'UK', 0, 0, -0.1, 51.6, 3000, false, 200, 90],
      ['b', 'X2', 'UK', 0, 0, 0.5, 51.9, 9000, false, 230, 180],
      ['c', 'X3', 'UK', 0, 0, -0.12, 51.5, 0, true, 0, 0],
    ] }, { lat: 51.5, lon: -0.12 });
    expect(f.count).toBe(2);
    expect(f.nearestAltitude).toBe(3000);
    expect(f.nearestHeading).toBe(90);
  });

  it('offers the new feeds and hides the unfinished ones', () => {
    const offered = describeConnectors().map((c: { type: string }) => c.type);
    for (const t of ['ocean:noaa-buoy', 'air:open-meteo', 'space:iss', 'air:flights']) expect(offered).toContain(t);
    expect(offered).not.toContain('crowd:text');
    expect(getConnector('crowd:text')?.stub).toBe(true);
  });

  it('rejects a bad station id', () => {
    expect(() => getConnector('ocean:noaa-buoy').create({ station: '../etc' })).toThrow();
  });
});
