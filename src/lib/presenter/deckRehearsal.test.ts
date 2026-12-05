import { describe, expect, it } from 'vitest';
import { normalizeDeck } from './deckNormalize';
import { addSlideTime, paceDelta, paceText, rehearsalSummary } from './deckRehearsal';

function deck() {
  return normalizeDeck({
    slides: Array.from({ length: 6 }, (_x, i) => ({
      id: `s${i}`,
      layout: i === 0 ? 'title' : 'bullets',
      elements: [{ kind: 'text', role: 'body', text: i === 4 ? 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty' : 'A point' }],
    })),
  }).deck;
}

describe('rehearsal coach', () => {
  it('adds up time per slide, across visits', () => {
    let t: Record<string, number> = {};
    t = addSlideTime(t, 's1', 1000);
    t = addSlideTime(t, 's1', 500.4);
    t = addSlideTime(t, '', 999);
    t = addSlideTime(t, 's2', -5);
    expect(t).toEqual({ s1: 1500 });
  });

  it('says what ran long, what was rushed, what was missed, and against the target', () => {
    const d = deck();
    const slides = { s0: 30000, s1: 40000, s2: 35000, s3: 180000, s4: 2000 };
    const s = rehearsalSummary(d, { at: '', slides }, 3);
    expect(s.totalMs).toBe(287000);
    expect(s.slides[3].flag).toBe('long');
    expect(s.slides[4].flag).toBe('rushed');
    expect(s.slides[5].ms).toBe(0);
    expect(s.advice[0]).toMatch(/1:47 over your 3 minutes/);
    expect(s.advice.join(' ')).toMatch(/Slide 4 took 3:00/);
    expect(s.advice.join(' ')).toMatch(/Slide 5 went by too fast/);
    expect(s.advice.join(' ')).toMatch(/Not reached: slide 6/);
  });

  it('keeps times with the deck, for slides it still has', () => {
    const d = deck();
    const n = normalizeDeck({ ...d, rehearsal: { at: 'x', slides: { s0: 1000, gone: 5, s1: -3 }, targetMinutes: 12.4 } }).deck;
    expect(n.rehearsal).toEqual({ at: 'x', slides: { s0: 1000 }, targetMinutes: 12 });
  });

  it('paces the show against the rehearsal', () => {
    const d = { ...deck(), rehearsal: { at: '', slides: { s0: 60000, s1: 60000, s2: 60000 } } };
    // On slide 3 after 2 minutes, 10s in: right on pace.
    expect(paceText(paceDelta(d, 2, 130000, 10000))).toBe('On pace');
    // On slide 2 after 3 minutes, 90s in (30s longer than rehearsed): behind.
    expect(paceText(paceDelta(d, 1, 180000, 90000))).toBe('1:00 behind');
    // Already on slide 3 after 1 minute.
    expect(paceText(paceDelta(d, 2, 60000, 0))).toBe('1:00 ahead');
    expect(paceDelta(deck(), 1, 1000, 0)).toBeNull();
  });
});
