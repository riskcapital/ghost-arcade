import { describe, expect, it } from 'vitest';
import { TOUR_STEPS, cardPlace, cutout, normalizeRect } from './proTour';

describe('guided tour script', () => {
  it('has eight steps across every space, each lighting something up', () => {
    expect(TOUR_STEPS).toHaveLength(8);
    expect(new Set(TOUR_STEPS.map((s) => s.view))).toEqual(new Set(['map', 'play', 'paint', 'show']));
    for (const s of TOUR_STEPS) { expect(s.anchors.length).toBeGreaterThan(0); expect(s.title).not.toBe(''); }
    expect(new Set(TOUR_STEPS.map((s) => s.id)).size).toBe(8);
  });
});

describe('spotlight geometry', () => {
  const screen = { w: 1194, h: 834 };
  it('undoes CSS zoom on measured rects', () => {
    const r = normalizeRect({ left: 230, top: 115, width: 46, height: 23 }, 1.15);
    for (const [k, v] of Object.entries({ x: 200, y: 100, w: 40, h: 20 })) expect(r[k as keyof typeof r]).toBeCloseTo(v);
    expect(normalizeRect({ left: 10, top: 20, width: 30, height: 40 })).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });
  it('pads cut-outs and keeps them on screen; nothing for an element off screen', () => {
    expect(cutout({ x: 2, y: 2, w: 50, h: 20 }, screen)).toEqual({ x: 0, y: 0, w: 58, h: 28 });
    expect(cutout({ x: 1300, y: 10, w: 40, h: 40 }, screen)).toBeNull();
  });
  it('puts the card below, above or beside the target, else low over a full-screen one', () => {
    const card = { w: 360, h: 200 };
    expect(cardPlace({ x: 500, y: 10, w: 100, h: 40 }, card, screen)).toEqual({ x: 370, y: 64 });
    expect(cardPlace({ x: 500, y: 700, w: 100, h: 40 }, card, screen).y).toBe(486);
    const full = cardPlace({ x: 0, y: 0, w: 1194, h: 834 }, card, screen);
    expect(full.y).toBe(834 - 200 - 48);
    const p = cardPlace({ x: 1150, y: 300, w: 40, h: 300 }, card, screen);
    expect(p.x + card.w).toBeLessThanOrEqual(screen.w - 12);
  });
});
