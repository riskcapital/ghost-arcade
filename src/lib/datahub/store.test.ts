import { describe, expect, it } from 'vitest';
import { applyFrame, createSignalTable, dataSignalName, parseDataSignalName, starterFeeds } from './store';

describe('datahub store', () => {
  it('names signals data:<feed>.<field> and parses them back', () => {
    expect(dataSignalName('weather', 'windSpeed')).toBe('data:weather.windSpeed');
    expect(parseDataSignalName('data:weather.windSpeed')).toEqual({ feed: 'weather', field: 'windSpeed' });
    expect(parseDataSignalName('audio:bass')).toBeNull();
    expect(parseDataSignalName('data:nofield')).toBeNull();
  });

  it('applies frames by layout and drops frames from an older layout', () => {
    const table = createSignalTable({ version: 3, signals: [
      { name: 'data:a.x', feed: 'a', field: 'x', unit: '', row: 0, column: 0, index: 0 },
      { name: 'data:a.y', feed: 'a', field: 'y', unit: '', row: 0, column: 1, index: 1 },
    ] });
    expect(applyFrame(table, { t: 1, layoutVersion: 2, values: new Float32Array([1, 1]), trig: new Uint8Array(2) })).toBe(false);
    expect(applyFrame(table, { t: 2, layoutVersion: 3, values: new Float32Array([0.25, 0.75]), trig: new Uint8Array([0, 1]) })).toBe(true);
    expect([...table.values]).toEqual([0.25, 0.75]);
    expect(table.pendingTrig[1]).toBe(1);
    applyFrame(table, { t: 3, layoutVersion: 3, values: new Float32Array([0, 0]), trig: new Uint8Array(2) });
    expect(table.pendingTrig[1]).toBe(1); // stays until read
  });

  it('starter feeds are valid ids with the zero-key connectors', () => {
    const feeds = starterFeeds(59.437, 24.7536);
    expect(feeds.map((f) => f.type)).toEqual(['astro:sun-moon', 'weather:open-meteo', 'seismic:usgs', 'space:noaa-swpc']);
    for (const feed of feeds) expect(feed.id).toMatch(/^[a-z][a-z0-9_-]*$/);
  });
});
