import { describe, expect, it } from 'vitest';
import { StandaloneVoices, isStandaloneVoice, lockedVoiceInputs } from './standaloneVoices';
import { VOICE_SOURCES } from './visualVoices';

const silent = { isActive: false, level: 0, energy: 0, peak: 0, bass: 0, bassFast: 0, mid: 0, treble: 0, high: 0, sub: 0, lowMid: 0, highMid: 0, air: 0, presence: 0, kick: 0, snare: 0, beat: 0, beatPhase: 0, lfoBeat: 0, lfoHalf: 0, lfoBar: 0, centroid: 0, bpm: 0 } as any;
const kickIndex = VOICE_SOURCES.findIndex((s) => s.id === 'kick');

describe('Audio Lab voices outside Audio Lab', () => {
  it('tells a placed voice from one Audio Lab drives', () => {
    expect(isStandaloneVoice('./ISF/VX-Barcode.fs', 'shader-123')).toBe(true);
    expect(isStandaloneVoice('ISF/VX-Barcode.fs', 'music-voice:layer1:0:VX-Barcode.fs')).toBe(false);
    expect(isStandaloneVoice('ISF/VX-Barcode.fs', 'layer1:stack:9:item2:VX-Barcode.fs')).toBe(false);
    expect(isStandaloneVoice('./ISF/Plasma.fs', 'x')).toBe(false);
  });

  it('plays the auto pattern with no sound: the kick hits on the beat and the motion clock runs', () => {
    const v = new StandaloneVoices();
    let hits = 0;
    let lastHit = 0;
    let phase0 = 0;
    for (let f = 0; f < 60 * 8; f++) {
      v.advance({ time: f / 60, bpm: 120 }, silent);
      const i = v.inputs(kickIndex, false);
      if (f === 60 * 3) phase0 = i.vxPhase;
      if (i.vxHit > 0.5 && lastHit <= 0.5) hits++;
      lastHit = i.vxHit;
    }
    expect(v.auto).toBe(true);
    // 120 bpm for 8 s is 16 beats; the first couple of seconds ease into auto.
    expect(hits).toBeGreaterThan(8);
    expect(v.inputs(kickIndex, false).vxPhase).toBeGreaterThan(phase0);
  });

  it('follows the live kick when sound comes in', () => {
    const v = new StandaloneVoices();
    for (let f = 0; f < 600; f++) {
      const beat = (f % 30) < 3;
      v.advance({ time: f / 60, bpm: 120 }, { ...silent, isActive: true, level: 0.4, energy: 0.4, kick: beat ? 1 : 0, bassFast: beat ? 0.9 : 0.1 });
    }
    expect(v.auto).toBe(false);
    expect(v.inputs(kickIndex, false).vxCount).toBeGreaterThan(5);
  });

  it('hides a voice without a paid licence', () => {
    const locked = lockedVoiceInputs();
    expect(locked.vxAuto).toBe(1);
    expect(locked.vxPresence).toBe(0);
  });
});

describe('wall-clock times', () => {
  it('runs from a large app clock without stepping through it', () => {
    const v = new StandaloneVoices();
    const start = performance.now();
    const base = Date.now() / 1000;
    for (let f = 0; f < 120; f++) v.advance({ time: base + f / 60, bpm: 120 }, silent);
    expect(performance.now() - start).toBeLessThan(500);
    expect(v.inputs(kickIndex, false).vxPhase).toBeGreaterThan(0);
  });
});
