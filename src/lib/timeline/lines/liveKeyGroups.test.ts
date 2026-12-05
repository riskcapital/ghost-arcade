/**
 * Live key and the project's groups: regrouping pieces with the playhead
 * parked is held, and Update puts it on the Timeline as a group
 * arrangement (the old group comes apart there, the new groups are group
 * rows from there) while the project's groups go back as they were. Adding
 * or deleting a piece is named as a project edit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { derived, get, writable } from 'svelte/store';
import type { Layer } from '../../types';

const state = writable<{ layers: Layer[]; selectedLayerId: string | null }>({ layers: [], selectedLayerId: null });
vi.mock('../../stores/layers', () => ({
  project: {
    subscribe: state.subscribe,
    selectLayer: () => {},
    update: state.update,
    setLayerSource: (id: string, source: unknown) => state.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === id ? ({ ...l, source } as Layer) : l)) })),
  },
  layers: derived(state, (s) => s.layers),
  selectedLayerId: derived(state, (s) => s.selectedLayerId),
}));
let manualClock = false;
vi.mock('../../audio/visualAudio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../audio/visualAudio')>()),
  isVisualAudioManualClock: () => manualClock,
}));
vi.mock('../../ableton/abletonBridge', () => ({
  abletonBridge: { liveParamValue: () => null, liveLevelValue: () => null, watchLiveSources: () => {} },
}));

const { showTimeline, setShowCompositionLoader, parkedShowDoc } = await import('../../stores/showTimeline');
const { setHistoryCallback } = await import('../../stores/historyHooks');
const { runMidiTaps } = await import('../../midi/midiTaps');
const { currentLineFrame } = await import('./lineRuntime');
const lines = await import('./timelineLines');
const liveEdit = await import('../liveEdit');
const { recordDiscreteAction } = await import('../../stores/historyHooks');
const { lineValueAt } = await import('./lineEvaluator');

function layer(id: string): Layer {
  return {
    id, name: id, type: 'media', visible: true, opacity: 1, blendMode: 'normal',
    source: { id: `s-${id}`, type: 'shader', src: 'x.fs', name: 'x', shaderInputs: [{ NAME: 'speed', TYPE: 'float', MIN: 0, MAX: 4, DEFAULT: 1 }], shaderValues: { speed: 1 } },
  } as unknown as Layer;
}


const corners = (x: number) => ({ topLeft: { x, y: 0.6 }, topRight: { x: x + 0.2, y: 0.6 }, bottomRight: { x: x + 0.2, y: 0.4 }, bottomLeft: { x, y: 0.4 } });
const shader = (name: string) => ({ id: `lib-${name}`, type: 'shader', src: `./ISF/${name}.fs`, name, shaderCode: `// ${name}\nvoid main(){}`, shaderInputs: [], shaderValues: {} });
const piece = (id: string, x: number, parentGroupId: string | null): Layer =>
  ({ id, name: id, type: 'media', visible: true, opacity: 1, blendMode: 'normal', corners: corners(x), source: null, parentGroupId } as unknown as Layer);
const group = (id: string, name: string, unified: boolean, content: string): Layer =>
  ({ id, name, type: 'group', visible: true, opacity: 1, blendMode: 'normal', source: null,
    groupConfig: { shaderMode: unified ? 'unified' : 'individual', overrideStyles: false, shaderSource: shader(content) } } as unknown as Layer);

// The project: "Whole wall" over three pieces.
const project0 = (): Layer[] => [group('wall', 'Whole wall', true, 'GridMatrix'), piece('L', 0.05, 'wall'), piece('C', 0.4, 'wall'), piece('R', 0.75, 'wall')];
// In the Layers panel at 0:30: ungroup it, make Left, Mid (Individual) and Right.
const regrouped = (): Layer[] => [
  group('g1', 'Left', true, 'GridMatrix'), piece('L', 0.05, 'g1'),
  group('g2', 'Mid', false, 'TestBars'), piece('C', 0.4, 'g2'),
  group('g3', 'Right', true, 'UVGrid'), piece('R', 0.75, 'g3'),
];
const grouping = () => get(state).layers.map((l) => [l.id, l.type === 'group' ? 'group' : (l.parentGroupId ?? null)]);

let steps = 0;
let uninstall: () => void = () => {};
beforeEach(() => {
  showTimeline._resetForTest();
  setShowCompositionLoader(() => {});
  steps = 0;
  setHistoryCallback(() => { steps++; });
  state.set({ layers: project0(), selectedLayerId: 'L' });
  uninstall = lines.installTimelineLines();
  showTimeline.openDoc('timeline');
  showTimeline.syncStageRows(get(state).layers, []);
  lines.setFollowEdits(true);
  lines.armLines('touch');
  showTimeline.seek(30);
});
afterEach(() => {
  liveEdit._resetLiveEditForTest();
  uninstall();
  lines._resetTimelineLinesForTest();
  setShowCompositionLoader(null);
  showTimeline._resetForTest();
});

describe('Live key: group arrangements', () => {
  it('a regroup with the playhead parked is held, showing as made', () => {
    state.update((p) => ({ ...p, layers: regrouped() }));
    const held = get(liveEdit.heldEdits);
    expect(held.map((e) => [e.kind, e.t])).toEqual([['groups', 30]]);
    // The stage shows it now: the project has the new groups until Update or Discard.
    expect(grouping()).toEqual([['g1', 'group'], ['L', 'g1'], ['g2', 'group'], ['C', 'g2'], ['g3', 'group'], ['R', 'g3']]);
    expect(get(liveEdit.projectEditNote)).toBeNull();
  });

  it('Update: the old group comes apart at 0:30, three group rows start there, the project groups go back, one step', async () => {
    state.update((p) => ({ ...p, layers: regrouped() }));
    const before = steps;
    expect(liveEdit.updateHeldEdits()).toBe(1);
    await new Promise((r) => setTimeout(r, 700));
    expect(steps - before).toBe(1);
    expect(grouping()).toEqual([['wall', 'group'], ['L', 'wall'], ['C', 'wall'], ['R', 'wall']]);
    const s = get(showTimeline);
    const apart = s.lines.find((l) => l.key === 'group:apart');
    expect(apart && 'id' in apart.target ? apart.target.id : null).toBe('wall');
    expect(Number(lineValueAt(apart!, 10))).toBe(0);
    expect(Number(lineValueAt(apart!, 31))).toBe(1);
    expect((s.whereOrders ?? []).map((o) => [o.name, o.slots])).toEqual([['Left', [['L']]], ['Mid', [['C']]], ['Right', [['R']]]]);
    const rows = s.layerTracks.filter((t) => t.group);
    expect(rows.map((t) => [t.layerName, t.group!.unified, t.clips.map((c) => [c.media.name, c.startTime, !!c.where])])).toEqual([
      ['Left', true, [['GridMatrix', 30, true]]],
      ['Mid', false, [['TestBars', 30, true]]],
      ['Right', true, [['UVGrid', 30, true]]],
    ]);
    expect(get(liveEdit.heldEdits)).toHaveLength(0);
    // Putting the groups back was not a new edit to hold.
    expect(get(liveEdit.heldEdits)).toEqual([]);
  });

  it('a Unified switch flipped on a new group is what its row is, not a line on a group that is gone', () => {
    state.update((p) => ({ ...p, layers: regrouped() }));
    state.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === 'g2' ? ({ ...l, groupConfig: { ...l.groupConfig!, shaderMode: 'unified' } } as Layer) : l)) }));
    liveEdit.updateHeldEdits();
    const s = get(showTimeline);
    expect(s.lines.filter((l) => 'id' in l.target && l.target.id === 'g2')).toEqual([]);
    expect(s.layerTracks.find((t) => t.layerName === 'Mid')?.group?.unified).toBe(true);
  });

  it('Discard puts the project groups back and writes nothing', () => {
    state.update((p) => ({ ...p, layers: regrouped() }));
    expect(liveEdit.discardHeldEdits()).toBe(true);
    expect(grouping()).toEqual([['wall', 'group'], ['L', 'wall'], ['C', 'wall'], ['R', 'wall']]);
    const s = get(showTimeline);
    expect(s.lines).toEqual([]);
    expect(s.layerTracks.some((t) => t.group)).toBe(false);
    expect(get(liveEdit.heldEdits)).toHaveLength(0);
  });

  it('the arrangement survives a save and reopen', () => {
    state.update((p) => ({ ...p, layers: regrouped() }));
    liveEdit.updateHeldEdits();
    const saved = JSON.parse(JSON.stringify(showTimeline.serialize()));
    const want = get(showTimeline);
    showTimeline._resetForTest();
    showTimeline.hydrate(saved);
    const got = get(showTimeline);
    expect(got.lines.find((l) => l.key === 'group:apart')?.points).toEqual(want.lines.find((l) => l.key === 'group:apart')?.points);
    expect((got.whereOrders ?? []).map((o) => o.name)).toEqual(['Left', 'Mid', 'Right']);
    expect(got.layerTracks.filter((t) => t.group).map((t) => [t.layerName, t.group, t.clips.map((c) => [c.media.name, c.startTime])]))
      .toEqual(want.layerTracks.filter((t) => t.group).map((t) => [t.layerName, t.group, t.clips.map((c) => [c.media.name, c.startTime])]));
  });

  it('while playing, a regroup is a project edit, named', () => {
    showTimeline.play();
    state.update((p) => ({ ...p, layers: regrouped() }));
    showTimeline.pause();
    expect(get(liveEdit.heldEdits).some((e) => e.kind === 'groups')).toBe(false);
    expect(get(liveEdit.projectEditNote)?.parts).toEqual(['Regrouped 3 pieces']);
  });

  it('adding a piece is a project edit, named; with Live key off nothing is', () => {
    state.update((p) => ({ ...p, layers: [...p.layers, piece('N', 0.9, null)] }));
    expect(get(liveEdit.projectEditNote)).toEqual({ what: null, parts: ['Added “N”'] });
    lines.disarmLines();
    expect(get(liveEdit.projectEditNote)).toBeNull();
    state.update((p) => ({ ...p, layers: p.layers.filter((l) => l.id !== 'N') }));
    expect(get(liveEdit.projectEditNote)).toBeNull();
  });
});
