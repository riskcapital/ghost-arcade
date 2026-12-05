/**
 * Link Audio through the built addon: two sessions in this process, one
 * publishing a channel, the other finding it, listening and reading the
 * audio back with beat stamps. Opt-in (GA_LINK_AUDIO_TEST=1) because it
 * joins the Link session on the local network, and needs
 * electron/native/build/Release/link_addon.node.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const addonPath = join(process.cwd(), 'electron/native/build/Release/link_addon.node');
const suite = process.env.GA_LINK_AUDIO_TEST === '1' && existsSync(addonPath) ? describe : describe.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

suite('Link Audio in the native addon', () => {
  it('a published channel is found, heard, and stamped with the session beat', async () => {
    const { LinkSession } = createRequire(import.meta.url)(addonPath);
    const sender = new LinkSession(120);
    const listener = new LinkSession(120);
    const events: string[] = [];
    listener.setEventHandler((ev: { type: string }) => events.push(ev.type));
    sender.enable(true);
    listener.enable(true);
    // Off until asked.
    expect(listener.isAudioEnabled()).toBe(false);
    expect(listener.subscribeAudio('0000000000000000')).toBe(false);
    sender.enableAudio(true);
    listener.enableAudio(true);
    const name = `GA test ${Math.random().toString(36).slice(2, 8)}`;
    expect(sender.publishAudio(name)).toBe(true);

    const sampleRate = 48000;
    let phase = 0;
    const writer = setInterval(() => {
      const frames = 480;
      const buf = new Float32Array(frames * 2);
      for (let i = 0; i < frames; i++) {
        const v = 0.5 * Math.sin(phase);
        phase += (2 * Math.PI * 440) / sampleRate;
        buf[i * 2] = v;
        buf[i * 2 + 1] = -v;
      }
      sender.writeAudio(buf, 2, sampleRate);
    }, 10);

    try {
      let channel: { id: string; name: string; peerName: string } | undefined;
      for (let n = 0; n < 100 && !channel; n++) {
        await sleep(50);
        channel = listener.audioChannels().find((c: { name: string }) => c.name === name);
      }
      expect(channel, 'the published channel').toBeDefined();
      expect(channel!.id).toMatch(/^[0-9a-f]{16}$/);
      expect(channel!.peerName).toBe('Ghost Arcade');
      expect(listener.subscribeAudio(channel!.id)).toBe(true);

      let frames = 0;
      let peak = 0;
      let antiphase = true;
      let stamp: { beat: number; now: number; tempo: number } | null = null;
      for (let n = 0; n < 100 && frames < sampleRate; n++) {
        await sleep(20);
        const r = listener.readAudio(channel!.id, 8192);
        if (!r?.frames) continue;
        frames += r.frames;
        for (let i = 0; i < r.samples.length; i += 2) {
          peak = Math.max(peak, Math.abs(r.samples[i]));
          if (Math.abs(r.samples[i] + r.samples[i + 1]) > 1e-3) antiphase = false;
        }
        if (r.beat !== null) stamp = { beat: r.beat, now: listener.getState().beat, tempo: r.tempo };
      }
      expect(frames).toBeGreaterThanOrEqual(sampleRate);
      // 16-bit on the wire: half scale comes back within a step.
      expect(peak).toBeGreaterThan(0.49);
      expect(peak).toBeLessThan(0.51);
      // Left and right stay apart (the sender wrote them opposite).
      expect(antiphase).toBe(true);
      expect(stamp).not.toBeNull();
      expect(stamp!.tempo).toBeCloseTo(120, 3);
      // The first frame read is a little before now (the buffering), never after.
      const behind = stamp!.now - stamp!.beat;
      expect(behind).toBeGreaterThan(-0.01);
      expect(behind).toBeLessThan(1);
      expect(events).toContain('channels');
    } finally {
      clearInterval(writer);
      sender.unpublishAudio();
      sender.enableAudio(false);
      listener.enableAudio(false);
      sender.enable(false);
      listener.enable(false);
      listener.setEventHandler(null);
    }
    // Gone from the session once unpublished.
    expect(sender.writeAudio(new Float32Array(4), 2, sampleRate)).toBe(false);
  }, 20000);

  it('a first free loop takes the tempo and the bar line for every peer, and starts them there; refused while playing', async () => {
    const { LinkSession } = createRequire(import.meta.url)(addonPath);
    const a = new LinkSession(120);
    const b = new LinkSession(120);
    for (const s of [a, b]) {
      s.enableStartStopSync(true);
      s.enable(true);
    }
    try {
      for (let n = 0; n < 100 && (a.getState().peers < 1 || b.getState().peers < 1); n++) await sleep(50);
      expect(a.getState().peers).toBeGreaterThan(0);
      const at = a.clockMicros() - 250_000;
      expect(a.takeTempoAt(97.5, at, 0, 4, true)).toBe(true);
      let state = b.getState();
      for (let n = 0; n < 100 && (Math.abs(state.tempo - 97.5) > 1e-3 || !state.playing); n++) {
        await sleep(20);
        state = b.getState();
      }
      expect(state.tempo).toBeCloseTo(97.5, 3);
      expect(state.playing).toBe(true);
      // The bar line is where the loop started over, for the other peer too (same host clock).
      const bar = Math.round(b.timeAtBeat(Math.floor(state.beat / 4) * 4, 4));
      const barsSince = ((bar - at) / 1e6) * (97.5 / 60) / 4;
      expect(Math.abs(barsSince - Math.round(barsSince))).toBeLessThan(0.001);
      // Playing now: nothing moves.
      expect(b.takeTempoAt(140, b.clockMicros(), 0, 4, false)).toBe(false);
      expect(a.getState().tempo).toBeCloseTo(97.5, 3);
    } finally {
      for (const s of [a, b]) {
        s.setIsPlaying(false);
        s.enable(false);
      }
    }
  }, 20000);
});
