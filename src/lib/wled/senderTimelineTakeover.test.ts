import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

vi.mock('../stores/layers', () => ({ project: writable({ wledControllers: [] }) }));
vi.mock('../stores/audio', () => ({ audioStore: writable({ bpm: 120, manualBPM: null }) }));
vi.mock('../bridge', () => ({ invoke: vi.fn() }));

import { project } from '../stores/layers';
import { invoke } from '../bridge';
import { startWLEDSenders, stopWLEDSenders, tickWLEDSenders } from './sender';
import { createWLEDEffect } from './effects';
import { publishLedTimeline } from '../timeline/leds/ledRuntime';
import type { WLEDController } from '../types';

const canvas = { width: 16, height: 9, isConnected: true } as unknown as HTMLCanvasElement;
const lastPixels = () => {
  const calls = vi.mocked(invoke).mock.calls.filter(([command]) => command === 'wled_send_frame');
  return Array.from((calls.at(-1)?.[1] as { pixels: Uint8Array }).pixels);
};
const strip = { id: 'strip', name: 'Strip', ipAddr: '127.0.0.1', port: 21324, enabled: true, ledCount: 2, brightness: 1, gamma: 1 } as WLEDController;
let now = 1000;

async function frame() {
  now += 50;
  tickWLEDSenders(canvas);
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async () => ({ ok: true }));
  // A blue Colour block on the strip's LED row: the Timeline drives it.
  publishLedTimeline({
    time: 1, bpm: 120, lines: new Map(), where: new Map(), looks: [], allDriven: false,
    clips: [{ id: 'blue', rowId: 'led:strip', startTime: 0, duration: 10, fadeIn: 0, fadeOut: 0, kind: 'colour', color: '#0000ff', color2: '#000000', brightness: 1, speed: 0, width: 0.15, amount: 1 }],
  } as never);
  startWLEDSenders(canvas, 'editor');
});

afterEach(() => {
  stopWLEDSenders(canvas);
  publishLedTimeline(null);
  project.set({ wledControllers: [] } as never);
  vi.restoreAllMocks();
});

it('plays the Timeline LED row, and a latched LED FX takes over on top of it', async () => {
  const red = { ...createWLEDEffect('solid-color'), id: 'red', color: '#ff0000', blendMode: 'replace' as const };
  project.set({ wledControllers: [strip], wledEffects: [red] } as never);
  await frame();
  expect(lastPixels()).toEqual([0, 0, 255, 0, 0, 255]);
  project.set({ wledControllers: [strip], wledEffects: [{ ...red, active: true }] } as never);
  await frame();
  expect(lastPixels()).toEqual([255, 0, 0, 255, 0, 0]);
});

it('plays one LED FX at a time: the latched one, never a stack', async () => {
  const { applyWLEDEffects } = await import('./effects');
  const red = { ...createWLEDEffect('solid-color'), id: 'red', color: '#ff0000', active: true, blendMode: 'replace' as const };
  const green = { ...createWLEDEffect('solid-color'), id: 'green', color: '#00ff00', active: true, blendMode: 'add' as const };
  const out = new Uint8Array(6);
  applyWLEDEffects(new Uint8Array(6), out, strip, [], [red, green], undefined, 0);
  expect(Array.from(out)).toEqual([255, 0, 0, 255, 0, 0]);
});

