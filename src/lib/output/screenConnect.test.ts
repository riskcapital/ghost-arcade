import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get, writable } from 'svelte/store';

const calls: Array<[string, any]> = [];
const listeners = new Map<string, (...args: any[]) => void>();
let reply: (command: string, args: any) => any = () => null;

vi.mock('../bridge', () => ({
  isDesktopApp: true,
  invoke: vi.fn(async (command: string, args?: any) => {
    calls.push([command, args]);
    return reply(command, args);
  }),
  onElectronEvent: (channel: string, cb: (...args: any[]) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
}));
const screensStore = writable<any[]>([]);
const update = vi.fn();
vi.mock('../stores/screens', () => ({ screens: screensStore, screenActions: { update } }));

const connect = await import('./screenConnect');
const { screenOutputError } = await import('../stores/screenOutputStatus');

const tv = (id: number, x: number, label = `TV ${id}`) => ({ id, label, width: 1920, height: 1080, x, y: 0, isPrimary: false, scaleFactor: 1 });
const laptop = { id: 1, label: 'Built-in', width: 1512, height: 982, x: 0, y: 0, isPrimary: true, scaleFactor: 2 };
const screen = (id: string, over: Record<string, any> = {}): any => ({
  id, name: id, enabled: true, targetType: 'display', displayId: 10,
  displayFingerprint: { label: 'TV 10', width: 1920, height: 1080, scaleFactor: 1 }, ...over,
});

beforeEach(() => {
  calls.length = 0;
  update.mockClear();
  connect.openScreenWindowIds.set([]);
  connect.openingScreenIds.set([]);
  connect.connectedDisplays.set([]);
  screenOutputError.set(null);
});

describe('planScreenOpens', () => {
  const displays = [laptop, tv(10, 1512), tv(11, 3432)];

  it('opens every closed display Screen on its display', () => {
    const plan = connect.planScreenOpens([
      screen('a'),
      screen('b', { displayId: 11, displayFingerprint: { label: 'TV 11', width: 1920, height: 1080, scaleFactor: 1 } }),
      screen('open'),
      screen('off', { enabled: false }),
      screen('sender', { targetType: 'sender' }),
      // Saved before the field existed: a sender, as it always was.
      screen('legacy', { targetType: undefined }),
      screen('unassigned', { displayId: null }),
    ], displays, ['open']);
    expect(plan.requests).toEqual([{ sliceId: 'a', displayId: 10 }, { sliceId: 'b', displayId: 11 }]);
    expect(plan.missing).toEqual([]);
    expect(plan.retarget).toEqual([]);
  });

  it('never opens a Screen on another display when its own is gone', () => {
    const plan = connect.planScreenOpens([screen('a', { displayId: 1 , displayFingerprint: { label: 'TV 10', width: 1920, height: 1080, scaleFactor: 1 } })], [laptop], []);
    expect(plan.requests).toEqual([]);
    expect(plan.missing).toEqual(['a']);
  });

  it('follows a display Windows renumbered, and fingerprints a Screen that has none', () => {
    const plan = connect.planScreenOpens([
      screen('moved', { displayId: 99 }),
      screen('bare', { displayId: 11, displayFingerprint: undefined }),
    ], displays, []);
    expect(plan.requests).toEqual([{ sliceId: 'moved', displayId: 10 }, { sliceId: 'bare', displayId: 11 }]);
    expect(plan.retarget.map((r) => [r.sliceId, r.displayId])).toEqual([['moved', 10], ['bare', 11]]);
  });

  it('opens only the asked-for Screens, open or not', () => {
    const plan = connect.planScreenOpens([screen('a'), screen('b')], displays, ['a'], ['a']);
    expect(plan.requests).toEqual([{ sliceId: 'a', displayId: 10 }]);
  });
});

describe('openScreens', () => {
  it('opens all closed Screens in one batch call, publishing them as opening first', async () => {
    screensStore.set([screen('a'), screen('b', { displayId: 11, displayFingerprint: undefined }), screen('c')]);
    const openingSeen: string[][] = [];
    const unsub = connect.openingScreenIds.subscribe((ids) => openingSeen.push(ids));
    reply = (command, args) => {
      if (command === 'get_displays') return [laptop, tv(10, 1512), tv(11, 3432)];
      if (command === 'output_list_slice_windows') return ['c'];
      if (command === 'output_open_screens') {
        // The core is already drawing them when the windows are created.
        expect(get(connect.openingScreenIds)).toEqual(['a', 'b']);
        return { ok: false, results: [{ sliceId: 'a', ok: true, displayId: 10 }, { sliceId: 'b', ok: false, error: 'Display not connected' }] };
      }
      return null;
    };
    const outcome = await connect.openAllScreens();
    unsub();
    expect(calls.filter(([c]) => c === 'output_open_screens')).toEqual([
      ['output_open_screens', { screens: [{ sliceId: 'a', displayId: 10 }, { sliceId: 'b', displayId: 11 }] }],
    ]);
    expect(calls.filter(([c]) => c === 'output_open_slice_window')).toEqual([]);
    expect(outcome.results.map((r) => [r.sliceId, r.ok])).toEqual([['a', true], ['b', false]]);
    // Open at once, without waiting for the main process's announcement.
    expect(get(connect.openScreenWindowIds)).toEqual(['c', 'a']);
    expect(get(connect.openingScreenIds)).toEqual([]);
    expect(openingSeen.some((ids) => ids.length === 2)).toBe(true);
    expect(get(screenOutputError)).toBe('Display not connected');
    // The unfingerprinted Screen is pointed at its display.
    expect(update).toHaveBeenCalledWith('b', expect.objectContaining({ displayId: 11 }));
  });

  it('does nothing when every Screen is open', async () => {
    screensStore.set([screen('a')]);
    reply = (command) => (command === 'get_displays' ? [tv(10, 0)] : command === 'output_list_slice_windows' ? ['a'] : null);
    const outcome = await connect.openAllScreens();
    expect(outcome.results).toEqual([]);
    expect(calls.map(([c]) => c)).not.toContain('output_open_screens');
  });

  it('reports a failed batch for every Screen in it', async () => {
    screensStore.set([screen('a')]);
    reply = (command) => {
      if (command === 'get_displays') return [tv(10, 0)];
      if (command === 'output_list_slice_windows') return [];
      throw new Error('IPC command not allowed');
    };
    const outcome = await connect.openScreens({ retarget: false });
    expect(outcome.results).toEqual([{ sliceId: 'a', ok: false, error: 'IPC command not allowed' }]);
    expect(get(connect.openingScreenIds)).toEqual([]);
    expect(get(connect.openScreenWindowIds)).toEqual([]);
  });
});

describe('trackScreenWindows', () => {
  it('shares one set of listeners and follows the main process\'s announcements', async () => {
    reply = (command) => (command === 'get_displays' ? [tv(10, 0)] : command === 'output_list_slice_windows' ? [] : null);
    const stopA = connect.trackScreenWindows();
    const stopB = connect.trackScreenWindows();
    await Promise.resolve();
    expect(calls.filter(([c]) => c === 'get_displays')).toHaveLength(1);
    listeners.get('slice-windows-changed')!(['x', 'y']);
    expect(get(connect.openScreenWindowIds)).toEqual(['x', 'y']);
    // Fresh displays come from the copy while nothing changed...
    await Promise.resolve();
    calls.length = 0;
    expect(await connect.getConnectedDisplays()).toHaveLength(1);
    expect(calls).toEqual([]);
    // ...and are read again when a display changes.
    reply = (command) => (command === 'get_displays' ? [tv(10, 0), tv(11, 1920)] : null);
    listeners.get('displays-changed')!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(get(connect.connectedDisplays)).toHaveLength(2);
    stopA();
    expect(listeners.size).toBe(2);
    stopB();
    expect(listeners.size).toBe(0);
  });
});
