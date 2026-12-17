import { describe, expect, it } from 'vitest';
import { JitterBuffer, JitterController, StereoResampler, beatAfter, jitterLimitFor, channelLabel, peakOf, sanitizeChannels } from './linkAudioCore';
import { beatOffsetsMs, detectOnsets, suggestTrim, summarizePass } from './linkCalibration';

/** Interleaved stereo ramp: left = n, right = -n. */
function ramp(from: number, frames: number): Float32Array {
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    out[i * 2] = from + i;
    out[i * 2 + 1] = -(from + i);
  }
  return out;
}

describe('resampling a chunked stream', () => {
  it('passes audio through untouched at the same rate', () => {
    const r = new StereoResampler(48000, 48000);
    expect(Array.from(r.push(ramp(0, 3)))).toEqual([0, -0, 1, -1, 2, -2]);
  });

  it('44.1k to 48k in chunks matches one pass over the whole, with no seam', () => {
    const whole = new StereoResampler(44100, 48000).push(ramp(0, 4410));
    const chunked = new StereoResampler(44100, 48000);
    const parts: number[] = [];
    for (let at = 0; at < 4410; at += 441) parts.push(...chunked.push(ramp(at, 441)));
    expect(parts.length).toBe(whole.length);
    // A linear ramp resampled linearly stays a ramp: each step is 44100/48000.
    for (let i = 2; i < parts.length; i += 2) expect(parts[i] - parts[i - 2]).toBeCloseTo(44100 / 48000, 2);
    for (let i = 0; i < parts.length; i++) expect(parts[i]).toBeCloseTo(whole[i], 2);
    // About 48000/44100 as many frames.
    expect(Math.abs(parts.length / 2 - 4410 * 48000 / 44100)).toBeLessThan(2);
  });

  it('48k to 44.1k keeps the channels apart', () => {
    const out = new StereoResampler(48000, 44100).push(ramp(10, 480));
    for (let i = 0; i < out.length; i += 2) expect(out[i + 1]).toBeCloseTo(-out[i], 6);
  });
});

describe('the jitter buffer', () => {
  it('waits for its target, plays in order, and waits again after an underrun', () => {
    const jb = new JitterBuffer(64, 8);
    jb.rampFrames = 0;
    const l = new Float32Array(4);
    const r = new Float32Array(4);
    jb.write(ramp(0, 6));
    expect(jb.read(l, r)).toBe(false);
    expect(Array.from(l)).toEqual([0, 0, 0, 0]);
    jb.write(ramp(6, 4));
    expect(jb.read(l, r)).toBe(true);
    expect(Array.from(l)).toEqual([0, 1, 2, 3]);
    expect(Array.from(r)).toEqual([-0, -1, -2, -3]);
    expect(jb.read(l, r)).toBe(true);
    expect(Array.from(l)).toEqual([4, 5, 6, 7]);
    // Two left: not a block. Silence, an underrun, and a wait for the target again.
    expect(jb.read(l, r)).toBe(false);
    expect(jb.underruns).toBe(1);
    jb.write(ramp(10, 4));
    expect(jb.read(l, r)).toBe(false);
    jb.write(ramp(14, 2));
    expect(jb.read(l, r)).toBe(true);
    expect(Array.from(l)).toEqual([8, 9, 10, 11]);
  });

  it('drops the oldest audio beyond its limit', () => {
    const jb = new JitterBuffer(64, 4, 8);
    jb.rampFrames = 0;
    jb.write(ramp(0, 12));
    expect(jb.waiting).toBe(8);
    expect(jb.dropped).toBe(4);
    const l = new Float32Array(4);
    jb.read(l, new Float32Array(4));
    expect(Array.from(l)).toEqual([4, 5, 6, 7]);
  });
});

describe('Link Audio helpers', () => {
  it('fades in over a few ms when it starts, after an underrun and after a trim (no clicks)', () => {
    const jb = new JitterBuffer(256, 8);
    jb.rampFrames = 4;
    const ones = (n: number) => new Float32Array(n * 2).fill(1);
    const l = new Float32Array(8);
    const r = new Float32Array(8);
    jb.write(ones(16));
    expect(jb.read(l, r)).toBe(true);
    expect(Array.from(l.slice(0, 5))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(jb.read(l, r)).toBe(true);
    expect(l[0]).toBe(1);
    jb.read(l, r); // underrun
    jb.write(ones(16));
    jb.read(l, r);
    expect(l[0]).toBe(0);
    jb.write(ones(64));
    jb.trimTo(8);
    jb.read(l, r);
    expect(l[0]).toBe(0);
    expect(l[7]).toBe(1);
  });

  it('keeps room above a raised wait for four more steps', () => {
    expect(jitterLimitFor(48000 * 0.04, 48000)).toBe(12000);
    expect(jitterLimitFor(9600, 48000)).toBe(13440);
  });

  it('a resampler coming back from pass-through starts on the next chunk’s first frame', () => {
    const rs = new StereoResampler();
    rs.setRates(48000, 48000);
    rs.setDrift(1);
    rs.push(Float32Array.from([0, 0, 1, 1, 2, 2]));
    rs.setDrift(1.0001);
    const out = rs.push(Float32Array.from([3, 3, 4, 4, 5, 5]));
    expect(out[0]).toBeCloseTo(3, 3);
  });

  it('beats run on at the tempo; peaks; channel lists are cleaned', () => {
    expect(beatAfter(10, 24000, 48000, 120)).toBeCloseTo(11, 9);
    expect(peakOf(Float32Array.from([0.1, -0.7, 0.3]))).toBeCloseTo(0.7, 6);
    const list = sanitizeChannels([{ id: '476c234032426c79', name: 'Main', peerId: 'x', peerName: 'Live' }, { id: 'nope' }, null]);
    expect(list).toEqual([{ id: '476c234032426c79', name: 'Main', peerId: 'x', peerName: 'Live' }]);
    expect(channelLabel(list[0])).toBe('Live · Main');
  });
});

describe('calibrating against Live', () => {
  function clicks(sampleRate: number, at: number[], seconds: number, noise = 0.001): Float32Array {
    const out = new Float32Array(Math.round(sampleRate * seconds));
    let seed = 1;
    for (let i = 0; i < out.length; i++) {
      seed = (seed * 16807) % 2147483647;
      out[i] = ((seed / 2147483647) * 2 - 1) * noise;
    }
    for (const t of at) {
      const start = Math.round(t * sampleRate);
      for (let i = 0; i < sampleRate * 0.02 && start + i < out.length; i++) {
        out[start + i] += 0.6 * Math.sin((2 * Math.PI * 1760 * i) / sampleRate) * Math.exp(-i / (sampleRate * 0.005));
      }
    }
    return out;
  }

  it('finds each click within a millisecond, once', () => {
    const sr = 48000;
    const at = [0.25, 0.75, 1.25, 1.75, 2.25];
    const onsets = detectOnsets(clicks(sr, at, 2.5), sr);
    expect(onsets).toHaveLength(at.length);
    onsets.forEach((frame, i) => expect(Math.abs(frame / sr - at[i])).toBeLessThan(0.001));
  });

  it('offsets wrap at half a beat; a pass is the median, and a wandering one is refused', () => {
    // 120 BPM: a beat is 500 ms.
    expect(beatOffsetsMs([4.02, 5.98, 7.5], 120).map((x) => Math.round(x))).toEqual([10, -10, 250]);
    expect(summarizePass([10, 11, 9, 10, 12, 10], 120)).toEqual({ offsetMs: 10, spreadMs: 0.5, count: 6 });
    // Clicks near half a beat late, some read as early: still one cluster.
    const near = summarizePass([249, 251, -249, 250, -250, 248], 120)!;
    expect(Math.abs(Math.abs(near.offsetMs) - 249.5)).toBeLessThan(1.5);
    expect(near.spreadMs).toBeLessThan(2);
    expect(summarizePass([10, 60, -40, 90, 0], 120)).toBeNull();
    expect(summarizePass([10, 10, 10], 120)).toBeNull();
  });

  it('the trim moves by how much later Live sounds than Ghost Arcade, within a half beat and the limit', () => {
    const pass = (offsetMs: number) => ({ offsetMs, spreadMs: 1, count: 8 });
    // Live 25 ms later than Ghost Arcade: play Ghost Arcade 25 ms later (less trim).
    expect(suggestTrim(10, pass(5), pass(30), 120)).toBe(-15);
    // Live earlier: more trim.
    expect(suggestTrim(0, pass(40), pass(12), 120)).toBe(28);
    // A whole beat apart is no difference.
    expect(suggestTrim(0, pass(5), pass(505), 120)).toBe(0);
    // Clamped to the setting's range.
    expect(suggestTrim(90, pass(0), pass(-60), 120)).toBe(100);
  });
});

describe('the player keeps steady through a network and a main thread that stutter', () => {
  it('trimTo lets go of latency that built up, and counts it', () => {
    const b = new JitterBuffer(48000, 1920, 12000);
    b.write(new Float32Array(9600 * 2));
    expect(b.trimTo(1920)).toBe(9600 - 1920);
    expect(b.waiting).toBe(1920);
    expect(b.trimmed).toBe(9600 - 1920);
    expect(b.trimTo(4000)).toBe(0);
  });

  it('an underrun raises the target a step, up to the most; a clean run brings it back', () => {
    const c = new JitterController(1920, 7680, 960, 5, 3);
    expect(c.update({ waiting: 0, underruns: 1 })).toEqual({ target: 2880 });
    expect(c.update({ waiting: 0, underruns: 2 })).toEqual({ target: 3840 });
    for (let i = 0; i < 10; i++) c.update({ waiting: 0, underruns: 3 + i });
    expect(c.target).toBe(7680);
    // Clean reports: down a step every five.
    for (let i = 0; i < 5; i++) c.update({ waiting: 7680, underruns: 12 });
    expect(c.target).toBe(6720);
  });

  it('a wait over target + two steps for several reports asks for a trim back to a step over the target', () => {
    const c = new JitterController(1920, 7680, 960, 100, 3);
    expect(c.update({ waiting: 6000, underruns: 0 })).toEqual({});
    expect(c.update({ waiting: 6000, underruns: 0 })).toEqual({});
    expect(c.update({ waiting: 6000, underruns: 0 })).toEqual({ trimTo: 2880 });
    // A single spike is ridden out.
    expect(c.update({ waiting: 6000, underruns: 0 })).toEqual({});
    expect(c.update({ waiting: 1900, underruns: 0 })).toEqual({});
    expect(c.update({ waiting: 6000, underruns: 0 })).toEqual({});
  });

  it('drift: consume a hair faster when the wait is long, slower when short, within 0.2%', () => {
    const c = new JitterController(1920, 7680, 960);
    expect(c.drift(1920)).toBe(1);
    expect(c.drift(3840)).toBeCloseTo(1.002, 6);
    expect(c.drift(100000)).toBeCloseTo(1.002, 6);
    expect(c.drift(0)).toBeCloseTo(0.998, 6);
  });

  it('a sender 500 ppm fast holds a steady wait with drift following (no growth, no underrun)', () => {
    const sr = 48000;
    const buf = new JitterBuffer(sr * 2, 1920, 12000);
    const ctl = new JitterController(1920, 7680, 960);
    const rs = new StereoResampler(sr, sr);
    const left = new Float32Array(128);
    const right = new Float32Array(128);
    let sent = 0;
    let rendered = 0;
    let maxWait = 0;
    // Ten minutes: 10 ms network chunks from a clock 500 ppm fast, read in 128-frame blocks.
    for (let ms = 0; ms < 600_000; ms += 10) {
      const due = Math.floor(((ms + 10) / 1000) * sr * 1.0005) - sent;
      sent += due;
      buf.write(rs.push(new Float32Array(due * 2).fill(0.25)));
      while (rendered + 128 <= ((ms + 10) / 1000) * sr) {
        buf.read(left, right);
        rendered += 128;
        if ((rendered / 128) % 64 === 0) {
          const r = ctl.update({ waiting: buf.waiting, underruns: buf.underruns });
          if (r.target !== undefined) buf.target = r.target;
          if (r.trimTo !== undefined) buf.trimTo(r.trimTo);
          rs.setDrift(ctl.drift(buf.waiting));
        }
      }
      if (ms > 5000) maxWait = Math.max(maxWait, buf.waiting);
    }
    expect(buf.underruns).toBe(0);
    expect(buf.dropped).toBe(0);
    // Held within a few blocks of the 40 ms target, not 300 ms of build-up.
    expect(maxWait).toBeLessThan(1920 + 1000);
  });
});
