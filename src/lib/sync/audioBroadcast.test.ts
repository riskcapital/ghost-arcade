import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioAnalysis } from '../audio/analyzer';

// Output windows start the audio receiver and never stop it themselves: they
// close. The editor broadcasts audio frames only while it counts a receiver,
// so a closing window has to say goodbye or the broadcast never stops.
describe('audio broadcast receiver', () => {
  const g = globalThis as any;
  const hadWindow = 'window' in g;
  const previousWindow = g.window;
  let watcher: BroadcastChannel | null = null;

  afterEach(() => {
    watcher?.close();
    watcher = null;
    if (hadWindow) g.window = previousWindow;
    else delete g.window;
  });

  it('says goodbye when its page goes away', async () => {
    g.window = new EventTarget();
    const { startAudioBroadcastReceiver } = await import('./audioBroadcast');
    const seen: string[] = [];
    watcher = new BroadcastChannel('ghostarcade-audio-sync');
    watcher.onmessage = (ev) => { if (ev.data?.type) seen.push(ev.data.type); };
    const stop = startAudioBroadcastReceiver({ onFrame: () => {} });
    g.window.dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['audio-receiver-hello', 'audio-receiver-bye']);
    // Stopping again (a caller that also cleans up) does not say it twice.
    stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['audio-receiver-hello', 'audio-receiver-bye']);
    // The receiver can start again (a reload of the same page).
    const again = startAudioBroadcastReceiver({ onFrame: () => {} });
    again();
  });
});

// A kick, snare or beat is true on one analyser frame. The broadcast is
// throttled, so a hit on a skipped frame must reach the output windows on
// the next frame sent.
describe('audio broadcast hits', () => {
  function frame(hit: boolean): AudioAnalysis {
    return {
      fftData: new Float32Array(4), waveformData: new Float32Array(4),
      bands: { sub: 0, bass: 0, lowMid: 0, mid: 0, highMid: 0, treble: 0, air: 0, presence: 0, high: 0 },
      amplitude: 0, peak: 0, rms: 0,
      beat: { isBeat: hit, beatIntensity: hit ? 0.8 : 0, timeSinceLastBeat: 0, beatCount: 0 },
      kickSnare: {
        isKick: hit, kickIntensity: hit ? 0.7 : 0, timeSinceLastKick: 0,
        isSnare: hit, snareIntensity: hit ? 0.6 : 0, timeSinceLastSnare: 0,
      },
      bpm: 0, bpmConfidence: 0, beatPhase: 0, spectralCentroid: 0,
    } as AudioAnalysis;
  }

  it('carries a hit on a skipped frame to the next one sent', async () => {
    const { startAudioBroadcast, stopAudioBroadcast, broadcastAudioFrame } = await import('./audioBroadcast');
    const received: any[] = [];
    const receiver = new BroadcastChannel('ghostarcade-audio-sync');
    receiver.onmessage = (ev) => { if (ev.data?.type === 'audio-frame') received.push(ev.data); };
    let now = 1000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      startAudioBroadcast();
      receiver.postMessage({ type: 'audio-receiver-hello' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      broadcastAudioFrame(frame(false), true); // sent
      now += 5;
      broadcastAudioFrame(frame(true), true); // skipped by the throttle
      now += 20;
      broadcastAudioFrame(frame(false), true); // sent, carrying the hit
      now += 20;
      broadcastAudioFrame(frame(false), true); // sent, the hit is spent
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(received.map((f) => f.kickSnare.isKick)).toEqual([false, true, false]);
      expect(received.map((f) => f.kickSnare.isSnare)).toEqual([false, true, false]);
      expect(received.map((f) => f.beat.isBeat)).toEqual([false, true, false]);
      expect(received[1].kickSnare.kickIntensity).toBeCloseTo(0.7);
    } finally {
      spy.mockRestore();
      stopAudioBroadcast();
      receiver.close();
    }
  });
});
