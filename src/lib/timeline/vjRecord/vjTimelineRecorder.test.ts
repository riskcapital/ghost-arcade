/**
 * VJ launches of Map-layer clips become blocks of the layer's own content on
 * its row while the Timeline records, with the clip transitions as fades.
 */
import { describe, expect, it } from 'vitest';
import { createVjTimelineRecorder, vjRecordRows, type VjRecordRow } from './vjTimelineRecorder';

function harness() {
  let rolling = true;
  let t = 0;
  const blocks: Array<{ layer: string; start: number; end: number; fadeIn: number; fadeOut: number }> = [];
  const rec = createVjTimelineRecorder({
    rolling: () => rolling,
    now: () => t,
    layerOf: (id) => (id === 'gone' ? null : ({ id, name: id } as any)),
    write: (layer, media, start, end, fades) => {
      expect(media.kind).toBe('layer');
      blocks.push({ layer: layer.id, start, end, ...fades });
      return `b${blocks.length}`;
    },
  });
  return {
    rec, blocks,
    at: (s: number) => { t = s; },
    stop: () => { rolling = false; },
  };
}

const clip = (id: string, layer: string, type = 'lines') => ({ id, type, name: id, src: '', sourceLayerId: layer }) as any;
const row = (key: string, c: any, transition = 0): VjRecordRow => ({ key, clip: c, transition });

describe('VJ launches recorded onto the Timeline', () => {
  it('a launch is a block from its launch until the next clip, the transitions its fades', () => {
    const h = harness();
    h.at(2); h.rec.step([row('A:0', clip('lines', 'L1'), 0.5)]);
    h.at(6); h.rec.step([row('A:0', clip('paint', 'L2', 'lightpainting'), 1)]);
    h.at(9); h.rec.step([row('A:0', null)]);
    expect(h.blocks).toEqual([
      { layer: 'L1', start: 2, end: 6, fadeIn: 0.5, fadeOut: 1 },
      { layer: 'L2', start: 6, end: 9, fadeIn: 1, fadeOut: 0 },
    ]);
  });

  it('each deck records its own block; stopping the Timeline ends them', () => {
    const h = harness();
    h.at(1); h.rec.step([row('A:0', clip('lines', 'L1')), row('B:0', clip('world', 'W', 'interactive'))]);
    expect(h.rec.openRows()).toEqual(['A:0', 'B:0']);
    h.at(5); h.stop(); h.rec.step([row('A:0', clip('lines', 'L1')), row('B:0', clip('world', 'W', 'interactive'))]);
    expect(h.blocks.map((b) => [b.layer, b.start, b.end])).toEqual([['L1', 1, 5], ['W', 1, 5]]);
    expect(h.rec.openRows()).toEqual([]);
  });

  it('the same clip playing on is one block, not one per change', () => {
    const h = harness();
    const c = clip('lines', 'L1');
    h.at(0); h.rec.step([row('A:0', c)]);
    h.at(1); h.rec.step([row('A:0', c)]);
    h.at(2); h.rec.step([row('A:0', null)]);
    expect(h.blocks).toHaveLength(1);
  });

  it('records nothing for clips not made from a layer, Forge worlds, or a layer that is gone', () => {
    const h = harness();
    h.at(0); h.rec.step([
      row('A:0', { id: 'v', type: 'video', name: 'v', src: 'x.mp4' }),
      row('A:1', clip('gw', 'L9', 'ghworld')),
      row('A:2', clip('lost', 'gone')),
    ]);
    h.at(3); h.rec.step([row('A:0', null), row('A:1', null), row('A:2', null)]);
    expect(h.blocks).toEqual([]);
  });

  it('reads the deck rows, B only with the crossfader on, muted rows as empty', () => {
    const c = clip('lines', 'L1');
    const state = {
      crossfaderEnabled: false,
      layerStates: [{ activeClip: c, mute: false, transitionDuration: 2 }, { activeClip: c, mute: true }],
      bankBLayerStates: [{ activeClip: c, mute: false }],
    } as any;
    expect(vjRecordRows(state).map((r) => [r.key, r.clip?.id ?? null, r.transition])).toEqual([['A:0', 'lines', 2], ['A:1', null, 0]]);
    expect(vjRecordRows({ ...state, crossfaderEnabled: true }).map((r) => r.key)).toEqual(['A:0', 'A:1', 'B:0']);
  });
});
