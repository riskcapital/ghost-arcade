import { afterEach, describe, expect, it } from 'vitest';
import { _resetProjectEditsForTest, asProjectEdit, createProjectEditWatcher, diffPieces, projectEditNote, projectEditText, type PieceChange } from './projectEdits';

const projectEditNotice = (c: PieceChange, what?: string) => projectEditText(projectEditNote(c, what));

type P = { id: string; name: string; type?: string; parentGroupId?: string | null };
const piece = (id: string, name = id, parentGroupId: string | null = null): P => ({ id, name, type: 'media', parentGroupId });

function harness(opts: { on?: boolean; notAPerson?: boolean } = {}) {
  const state = { on: opts.on ?? true, notAPerson: opts.notAPerson ?? false };
  const notices: string[] = [];
  const w = createProjectEditWatcher({ on: () => state.on, notAPerson: () => state.notAPerson, notice: (n) => notices.push(projectEditText(n)) });
  return { w, notices, state };
}

afterEach(() => _resetProjectEditsForTest());

describe('project edits under Live key', () => {
  it('diffs added, deleted and regrouped pieces', () => {
    const c = diffPieces([piece('a'), piece('b'), piece('c')], [piece('a', 'a', 'g'), piece('c'), piece('d', 'Front')]);
    expect(c).toEqual({ added: ['Front'], removed: ['b'], regrouped: ['a'] });
  });

  it('names one added piece, several deleted pieces, and a regroup', () => {
    expect(projectEditNotice({ added: ['Cube · Front'], removed: [], regrouped: [] })).toBe('Project edit: Added “Cube · Front”. Not keyed: it is in the whole show.');
    expect(projectEditNotice({ added: [], removed: ['a', 'b'], regrouped: [] })).toBe('Project edit: Deleted 2 pieces. Not keyed: it is in the whole show.');
    expect(projectEditNotice({ added: [], removed: [], regrouped: ['a', 'b', 'c'] })).toBe('Project edit: Regrouped 3 pieces. Not keyed: it is in the whole show.');
    expect(projectEditNotice({ added: ['x', 'y'], removed: ['a'], regrouped: [] }, 'Auto map')).toBe('Project edit: Auto map: Added 2 pieces, Deleted “a”. Not keyed: it is in the whole show.');
  });

  it('says it when a person adds or deletes a piece while Live key is on', () => {
    const { w, notices } = harness();
    const one = [piece('a')];
    w.observe(one);
    expect(notices).toEqual([]);
    w.observe([piece('a'), piece('b', 'Left wall')]);
    expect(notices).toEqual(['Project edit: Added “Left wall”. Not keyed: it is in the whole show.']);
  });

  it('a setting change on a piece is not a project edit (it is keyed)', () => {
    const { w, notices } = harness();
    w.observe([piece('a')]);
    w.observe([{ ...piece('a'), name: 'a' }]);
    expect(notices).toEqual([]);
  });

  it('says nothing with Live key off, and takes a fresh look when it comes on', () => {
    const { w, notices, state } = harness({ on: false });
    w.observe([piece('a')]);
    w.observe([piece('a'), piece('b')]);
    state.on = true;
    w.observe([piece('a'), piece('b')]);
    expect(notices).toEqual([]);
  });

  it('an undo or an engine is not a person: only the new baseline', () => {
    const { w, notices, state } = harness();
    w.observe([piece('a')]);
    state.notAPerson = true;
    w.observe([]);
    state.notAPerson = false;
    w.observe([]);
    expect(notices).toEqual([]);
  });

  it('a named operation (Auto map) is one notice across awaits', async () => {
    const { w, notices } = harness();
    w.observe([piece('own'), piece('old1'), piece('old2')]);
    await asProjectEdit('Auto map', async () => {
      w.observe([piece('own'), piece('old2')]);
      w.observe([piece('own')]);
      await Promise.resolve();
      w.observe([piece('own'), piece('n1', 'Cube · Top')]);
      w.observe([piece('own'), piece('n1', 'Cube · Top'), piece('n2', 'Cube · Left')]);
      expect(notices).toEqual([]);
    });
    expect(notices).toEqual(['Project edit: Auto map: Added 2 pieces, Deleted 2 pieces. Not keyed: it is in the whole show.']);
  });
});
