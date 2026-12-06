import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_LANE_HEIGHT,
  automationSectionHeight,
  automationSummary,
  keyframeTimes,
  lyricSpans,
  parseAutomationOpen,
  sequencerSummary,
  showPresetSpans,
} from './automationLanesModel';

describe('Timeline Automation group', () => {
  it('starts folded: only a saved "1" opens it', () => {
    expect(parseAutomationOpen(null)).toBe(false);
    expect(parseAutomationOpen('0')).toBe(false);
    expect(parseAutomationOpen('junk')).toBe(false);
    expect(parseAutomationOpen('1')).toBe(true);
  });

  it('is the header alone when folded, four lanes more when open', () => {
    expect(automationSectionHeight(false, 24)).toBe(24);
    expect(automationSectionHeight(true, 24)).toBe(24 + 4 * AUTOMATION_LANE_HEIGHT);
  });

  it('names show preset blocks by their preset, then their saved label', () => {
    const spans = showPresetSpans([
      { id: 'a', startTime: 0, duration: 8, compositionId: 'c1' },
      { id: 'b', startTime: 8, duration: 4, compositionId: 'gone', label: 'Old drop' },
      { id: 'c', startTime: 12, duration: 4 },
    ], { c1: 'Warm open' });
    expect(spans.map((s) => s.label)).toEqual(['Warm open', 'Old drop', 'Preset']);
  });

  it('collects key times once across layers and counts used tracks', () => {
    const r = keyframeTimes({
      l1: { tracks: [{ keyframes: [{ time: 0 }, { time: 2 }] }, { keyframes: [], boolKeyframes: [{ time: 2 }] }] },
      l2: { tracks: [{ keyframes: [] }] },
    });
    expect(r).toEqual({ times: [0, 2], tracks: 2, layers: 1 });
  });

  it('summarises the sequencer pattern within its length', () => {
    const steps = [{ activeLayers: { a: true } }, { activeLayers: {} }, { activeLayers: { a: true, b: true } }, { activeLayers: { c: true } }];
    expect(sequencerSummary({ stepCount: 3, steps })).toEqual({ steps: 3, used: 2, layers: 2 });
  });

  it('lists lyric lines from text blocks only, in time order', () => {
    const spans = lyricSpans([
      { clips: [{ id: 'v', startTime: 0, duration: 4, media: { kind: 'video', name: 'clip.mp4' } }] },
      { clips: [{ id: 'l2', startTime: 6, duration: 2, media: { kind: 'text', text: 'second' } }, { id: 'l1', startTime: 1, duration: 2, media: { kind: 'text', text: 'first' } }] },
    ]);
    expect(spans.map((s) => s.id)).toEqual(['l1', 'l2']);
  });

  it('says what the folded group holds', () => {
    expect(automationSummary({ show: 2, keys: 1, seqUsed: 0, lyrics: 12 })).toBe('2 show presets, 1 key, 12 lyric lines');
    expect(automationSummary({ show: 0, keys: 0, seqUsed: 0, lyrics: 0 })).toBe('');
  });
});
