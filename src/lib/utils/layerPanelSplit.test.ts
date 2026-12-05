import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  splitLayout, ratioAt, clampRatio, loadSplitRatio, saveSplitRatio, loadSplitFocus, saveSplitFocus,
  LAYERS_LIST_MIN, PROPERTIES_MIN, SPLITTER_H, DEFAULT_SPLIT,
} from './layerPanelSplit';

const CHROME = 77; // Layers title + Composition row

describe('layer panel split', () => {
  it('splits a tall panel at the ratio', () => {
    const l = splitLayout(1000, CHROME, 0.5);
    expect(l.tight).toBe(false);
    expect(l.layersPx).toBe(Math.round((1000 - SPLITTER_H) / 2));
  });

  it('keeps both minimums', () => {
    const up = splitLayout(700, CHROME, 0.1);
    expect(up.layersPx).toBe(CHROME + LAYERS_LIST_MIN);
    const down = splitLayout(700, CHROME, 0.9);
    expect(down.layersPx).toBe(700 - SPLITTER_H - PROPERTIES_MIN);
  });

  it('goes tight when both cannot fit', () => {
    const edge = CHROME + LAYERS_LIST_MIN + PROPERTIES_MIN + SPLITTER_H;
    expect(splitLayout(edge, CHROME, 0.5).tight).toBe(false);
    expect(splitLayout(edge - 1, CHROME, 0.5).tight).toBe(true);
    expect(splitLayout(122, CHROME, 0.5).tight).toBe(true);
  });

  it('clamps ratios', () => {
    expect(clampRatio('x')).toBe(DEFAULT_SPLIT);
    expect(clampRatio(-1)).toBe(0.1);
    expect(clampRatio(5)).toBe(0.9);
    expect(ratioAt(SPLITTER_H / 2 + 497, 1000)).toBeCloseTo(0.5, 5);
  });

  describe('storage', () => {
    beforeEach(() => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
      });
    });
    it('round-trips the ratio and focus', () => {
      expect(loadSplitRatio()).toBe(DEFAULT_SPLIT);
      saveSplitRatio(0.7);
      expect(loadSplitRatio()).toBe(0.7);
      expect(loadSplitFocus()).toBe('layers');
      saveSplitFocus('properties');
      expect(loadSplitFocus()).toBe('properties');
    });
  });
});
