/**
 * The signal bus's frame budget: 64 mixed routes (every mode and curve,
 * 16 sources, 40 targets) evaluate in under 0.3 ms of JS a frame and
 * allocate nothing doing it.
 */
import { describe, expect, it } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import { compileSignalBus, evaluateSignalBus, SIGNAL_CURVES, SIGNAL_ROUTE_MODES, type SignalRoute, type SignalTargetInfo } from './signalBus';
import { LiveFrameWriter, clearLiveValues, resetLiveValuesForTest } from '../audio/liveParams';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc') as () => void;

const SOURCES = 16;
const TARGETS = 40;
const ROUTES = 64;

// Sources that move every frame, read the way the real readers are (no allocation).
const signal = new Float32Array(SOURCES);
let tick = 0;
function advance(): void {
  tick++;
  for (let i = 0; i < SOURCES; i++) signal[i] = 0.5 + 0.5 * Math.sin(tick * 0.07 * (i + 1));
}
const readerFor = (id: string) => {
  const i = Number(id.split(':')[1]);
  return () => signal[i]!;
};

function patch(): SignalRoute[] {
  return Array.from({ length: ROUTES }, (_, i) => ({
    id: `r${i}`,
    source: `cv:${i % SOURCES}` as SignalRoute['source'],
    targetPath: i % 5 === 0 ? `led:c${i % 3}:brightness` : `shader:p${i % TARGETS}`,
    layerId: `layer-${i % 4}`,
    mode: SIGNAL_ROUTE_MODES[i % 4]!,
    curve: SIGNAL_CURVES[(i >> 2) % 4]!,
    amount: ((i % 9) - 4) / 4,
    attackMs: (i % 3) * 20,
    releaseMs: 50 + (i % 7) * 40,
  }));
}

const info: SignalTargetInfo = { min: 0, max: 4, base: 1, step: 0.01, kind: 'continuous' };

function measure(frames: number, run: () => void): number {
  const t0 = performance.now();
  for (let f = 0; f < frames; f++) run();
  return (performance.now() - t0) / frames;
}

describe('signal bus frame budget', () => {
  it('64 mixed routes: under 0.3 ms a frame, no allocation', () => {
    const bus = compileSignalBus(patch(), () => info, readerFor);
    expect(bus.routeCount).toBe(ROUTES);
    const frame = () => { advance(); evaluateSignalBus(bus, 1 / 60); };
    // Warm up: the JIT settles before anything is measured.
    measure(5000, frame);

    const perFrame = measure(5000, frame);
    console.log(`[signal bus] evaluate, ${ROUTES} routes: ${(perFrame * 1000).toFixed(2)} µs/frame`);
    expect(perFrame).toBeLessThan(0.3);

    // Allocation: the heap does not grow over thousands of frames.
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let f = 0; f < 20000; f++) frame();
    const grown = process.memoryUsage().heapUsed - before;
    console.log(`[signal bus] heap after 20000 frames: ${grown} bytes`);
    // A single 16-byte object a frame would be 320 KB here.
    expect(grown).toBeLessThan(32 * 1024);
    for (let i = 0; i < bus.targetCount; i++) if (bus.targetLive[i]) expect(Number.isFinite(bus.out[i])).toBe(true);
  });

  it('evaluate and hand the values on as live values: still under 0.3 ms', () => {
    resetLiveValuesForTest();
    const bus = compileSignalBus(patch(), () => info, readerFor);
    const writer = new LiveFrameWriter('bus');
    const frame = () => {
      advance();
      evaluateSignalBus(bus, 1 / 60);
      for (let t = 0; t < bus.targetCount; t++) {
        const target = bus.targets[t]!;
        if (target.scope === 'layer') writer.layer(target.layerId, undefined, target.key, bus.out[t]!);
      }
      writer.commit();
    };
    measure(3000, frame);
    const perFrame = measure(3000, frame);
    console.log(`[signal bus] evaluate + live values: ${(perFrame * 1000).toFixed(2)} µs/frame`);
    expect(perFrame).toBeLessThan(0.3);
    clearLiveValues('bus');
  });
});
