import { describe, expect, it } from 'vitest';
import { createLinePattern, createPatternMove } from './patternModel';
import { resolvePatternTimes } from './patternChain';
import { blockLineStates, blockPatternBeat, handoffOut, normalizePatternBlock, patternBlockMedia, tintStates } from './patternBlock';
import { normalizeClipMedia } from '../stores/showTimeline';
import { evaluateShowTracks } from '../show/tracks/showTrackEval';
import type { ShowLayerTrack } from '../types';

const pole = (id: string) => ({ id, group: '', stroke: { type: 'solid', color: [1, 1, 1, 0.8], width: 4 } as never });

function onePole() {
  const p = createLinePattern('Drop');
  p.moves = [createPatternMove({ kind: 'line', id: 'a' }, { mode: 'stage', stageId: p.stages[0].id, delay: 0 }, { easing: 'linear', length: 4 })];
  return p;
}

describe('pattern blocks', () => {
  it('loops, stretches or plays once', () => {
    expect(blockPatternBeat('loop', 4, 9, 16)).toBe(1);
    expect(blockPatternBeat('loop', 4, 3, 16, 2)).toBe(2);
    expect(blockPatternBeat('stretch', 4, 4, 8)).toBe(2);
    expect(blockPatternBeat('once', 4, 9, 16)).toBe(9);
  });

  it('keeps its lines dark before the block starts (the first half of a hand-off)', () => {
    const p = onePole();
    const t = resolvePatternTimes(p);
    expect(blockLineStates(p, t, [pole('a')], -1).get('a')!.opacity).toBe(0);
    expect(blockLineStates(p, t, [pole('a')], 2).get('a')!.to).toBeCloseTo(0.5);
  });

  it('hands off by pulling each lit stretch back, and tints in the line\'s alpha', () => {
    const lit = new Map([['a', { from: 0, to: 1, opacity: 1, reverse: false, feather: 0, look: null }]]);
    expect(handoffOut(lit, 0).get('a')!.to).toBe(1);
    expect(handoffOut(lit, 0.5).get('a')!.to).toBeCloseTo(0.5);
    expect(handoffOut(lit, 1).get('a')!.to).toBe(0);
    const look = tintStates(lit, [pole('a')], '#ff0000').get('a')!.look as unknown as { color: number[] };
    expect(look.color).toEqual([1, 0, 0, 0.8]);
  });

  it('survives a save as block media, and drops junk', () => {
    const media = normalizeClipMedia(JSON.parse(JSON.stringify({ ...patternBlockMedia(onePole(), 'stretch'), pattern: { ...patternBlockMedia(onePole()).pattern, fit: 'stretch', tint: '#00ff00', handoff: true } })))!;
    expect(media.kind).toBe('layer');
    expect(media.pattern).toMatchObject({ fit: 'stretch', tint: '#00ff00', handoff: true });
    expect(normalizePatternBlock({ patternId: 'x', fit: 'sideways', tint: 'red' })).toEqual({ patternId: 'x', fit: 'loop' });
    expect(normalizeClipMedia({ kind: 'video', name: 'v', src: 'a', pattern: { patternId: 'x' } })!.pattern).toBeUndefined();
  });

  it('keeps both blocks at full through a hand-off, and fades them through a crossfade', () => {
    const block = (id: string, start: number, handoff: boolean) => ({
      id, startTime: start, duration: 4, inPoint: 0, endBehaviour: 'loop', fadeIn: 0, fadeOut: 0,
      media: { kind: 'layer', name: id, src: '', pattern: { patternId: 'p', fit: 'loop', ...(handoff ? { handoff: true } : {}) } },
      ...(start > 0 ? { transitionIn: 'dissolve', transitionDuration: 2 } : {}),
    });
    const track = (handoff: boolean) => ({ id: 'row', layerId: 'L', layerName: 'Lines', template: null, lanes: [], gap: 'hide', muted: false, locked: false, collapsed: false,
      clips: [block('one', 0, false), block('two', 4, handoff)] }) as unknown as ShowLayerTrack;
    const hand = evaluateShowTracks([track(true)], 4.5, { playing: true, seekGeneration: 0 }).tracks[0];
    expect(hand.opacity).toBe(1);
    expect(hand.xfade?.opacity).toBe(1);
    const fade = evaluateShowTracks([track(false)], 4.5, { playing: true, seekGeneration: 0 }).tracks[0];
    expect(fade.opacity).toBeLessThan(1);
  });
});
