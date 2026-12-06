import { describe, expect, it } from 'vitest';
import {
  feedLocation, fieldDomain, fieldsToLines, formatDuration, formatRaw, linesToFields, newFeed, newFeedId,
  pollChoices, polyline, rangeText, responseSeconds, shaderRead, smoothingText, stateTone, stepResponse, withLocation,
} from './panel';
import type { DataConnectorInfo, DataFeedSpec } from './types';

const weather: DataConnectorInfo = {
  type: 'weather:open-meteo', label: 'Weather (Open-Meteo)', stub: false, offline: false, dynamicFields: false,
  fields: [{ key: 'windSpeed', unit: 'm/s', domain: [0, 25] }], defaults: { lat: 51.5, lon: -0.1, intervalMs: 600000 },
};

describe('Data panel helpers', () => {
  it('names new feeds after their source without clashing', () => {
    expect(newFeedId('weather:open-meteo', [])).toBe('weather');
    expect(newFeedId('weather:open-meteo', ['weather', 'weather2'])).toBe('weather3');
    const feed = newFeed(weather, [], { lat: 59.437, lon: 24.754 });
    expect(feed).toMatchObject({ id: 'weather', type: 'weather:open-meteo', enabled: true, config: { lat: 59.437, lon: 24.754, intervalMs: 600000 } });
  });

  it('reads and moves the location of the located feeds only', () => {
    const feeds: DataFeedSpec[] = [
      { id: 'q', type: 'seismic:usgs', config: {} },
      { id: 'sky', type: 'astro:sun-moon', config: { lat: 1, lon: 2 } },
    ];
    expect(feedLocation(feeds)).toEqual({ lat: 1, lon: 2 });
    const moved = withLocation(feeds, 5, 6);
    expect(moved[0].config).toEqual({});
    expect(moved[1].config).toEqual({ lat: 5, lon: 6 });
  });

  it('formats durations, readings and ranges', () => {
    expect(formatDuration(600000)).toBe('10 min');
    expect(formatDuration(2500)).toBe('2.5 s');
    expect(formatRaw(7.4123, 'm/s')).toBe('7.41 m/s');
    expect(formatRaw(-3.25, '°C')).toBe('−3.25 °C');
    expect(formatRaw(248, 'deg')).toBe('248 °');
    expect(formatRaw(NaN, 'm/s')).toBe('–');
    expect(rangeText([0, 20])).toBe('0 – 20');
    expect(rangeText(null)).toBe('auto');
    expect(smoothingText({ mode: 'slew', tauMs: 30000 })).toBe('Slew · 30 s');
    expect(smoothingText({ mode: 'spring', stiffness: 18 })).toBe('Spring · 18');
  });

  it('uses the field option, then the connector range; null means adaptive', () => {
    expect(fieldDomain(undefined, [0, 25])).toEqual([0, 25]);
    expect(fieldDomain({ domain: [1, 2] }, [0, 25])).toEqual([1, 2]);
    expect(fieldDomain({ domain: null }, [0, 25])).toBeNull();
    expect(fieldDomain({ curve: 'log' }, [0, 25])).toEqual([0, 25]);
  });

  it('round-trips field lines for selectors and MQTT topics, and reports bad lines', () => {
    const http = linesToFields('http:json', 'wind = $.current.wind\n# note\npeak = $.items[*].v|max\n');
    expect(http).toEqual({ fields: { wind: '$.current.wind', peak: '$.items[*].v|max' }, errors: [] });
    expect(fieldsToLines('http:json', http.fields)).toBe('wind = $.current.wind\npeak = $.items[*].v|max');
    const mqtt = linesToFields('mqtt:client', 'co2 = museum/room1/co2\ntemp = museum/+/env, $.t');
    expect(mqtt.fields).toEqual({ co2: { topic: 'museum/room1/co2' }, temp: { topic: 'museum/+/env', selector: '$.t' } });
    expect(fieldsToLines('mqtt:client', mqtt.fields)).toBe('co2 = museum/room1/co2\ntemp = museum/+/env, $.t');
    expect(linesToFields('http:json', '9x = $.a\nnoequals').errors).toHaveLength(2);
  });

  it('step response settles at 1 for each smoothing', () => {
    for (const s of [{ mode: 'spring' as const, stiffness: 18, damping: 1 }, { mode: 'slew' as const, tauMs: 800 }, { mode: 'none' as const }]) {
      const r = stepResponse(s, responseSeconds(s));
      expect(r[0]).toBeLessThanOrEqual(1);
      expect(r.at(-1)).toBeCloseTo(1, 1);
    }
    const under = stepResponse({ mode: 'spring', stiffness: 40, damping: 0.3 }, 3);
    expect(Math.max(...under)).toBeGreaterThan(1.2); // underdamped overshoots
  });

  it('draws polylines inside the box and writes shader reads', () => {
    expect(polyline([0, 1], 100, 20, 0, 1, 2)).toBe('0,18 100,2');
    expect(shaderRead(3, 1, 6)).toBe('IMG_NORM_PIXEL(dataTex0, vec2((3 + 0.5) / 16.0, (1 + 0.5) / 6.0)).r');
    expect(pollChoices('weather:open-meteo')[0]).toBe(60000);
    expect(stateTone('replay', true)).toBe('replay');
    expect(stateTone('live', false)).toBe('off');
  });
});
