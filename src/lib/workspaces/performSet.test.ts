import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * W2-2: switching workspace only changes the view. A live Perform set keeps
 * its output layers, clips and transports through any number of workspace
 * switches; only End Perform set (or closing the project) stops it.
 */
const h = vi.hoisted(() => {
  const videos: any[] = [];
  class FakeVideo extends EventTarget {
    loop = false; muted = false; playsInline = false; preload = ''; crossOrigin = '';
    readyState = 4; duration = 4; currentTime = 0; paused = true; videoWidth = 64; videoHeight = 36;
    playbackRate = 1; error = null; srcObject = null; _src = '';
    get src() { return this._src; }
    set src(value: string) { this._src = value; }
    play = vi.fn(async () => { this.paused = false; });
    pause = vi.fn(() => { this.paused = true; });
    load = vi.fn();
    removeAttribute = vi.fn((name: string) => { if (name === 'src') this._src = ''; });
  }
  const element = (tag: string) => {
    if (tag === 'video') { const video = new FakeVideo(); videos.push(video); return video; }
    return { getContext: () => null, style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, remove: vi.fn() };
  };
  return { videos, element };
});

vi.mock('../bridge', async (original) => ({
  ...(await original<typeof import('../bridge')>()),
  isDesktopApp: true,
  isElectron: true,
  invoke: vi.fn(async () => null),
}));

vi.stubGlobal('document', {
  createElement: h.element,
  addEventListener() {}, removeEventListener() {},
  body: { appendChild() {}, removeChild() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
  documentElement: {
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    dataset: {},
  },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => storage.clear(), key: () => null, length: 0,
});
vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => setTimeout(() => callback(performance.now()), 16));
vi.stubGlobal('cancelAnimationFrame', (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));

const win = new EventTarget();
vi.stubGlobal('window', win);

const { vjClipLauncher, vjOutputLayers, vjSetInBackground, vjSetRunning, vjOnOutputs } = await import('../stores/vjClipLauncher');
const { vjClipTransitions } = await import('../stores/vjClipTransitions');
const { keyframeTimeline } = await import('../stores/keyframeTimeline');
const { workspace } = await import('../stores/workspace');
const { enterPerform, leavePerform, endPerformSet, vjSetPlaying, END_PERFORM_SET_EVENT } = await import('./performSet');
const { get } = await import('svelte/store');

afterAll(() => {
  keyframeTimeline.stop();
  vi.unstubAllGlobals();
});

const shader = (id: string) => ({ id, type: 'shader', name: id, src: `./ISF/${id}.fs`, shaderCode: 'void main(){}' }) as any;
const state = () => get(vjClipLauncher);
// workspace.setActive reaches vjClipLauncher through a dynamic import.
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A stand-in for the DMX / WLED senders: each tick sends a frame while the
 *  output has VJ layers on it, and counts the ticks it had nothing to send. */
function mockSender() {
  let layers: unknown = null;
  const unsubscribe = vjOutputLayers.subscribe((l) => { layers = l; });
  const sent = { frames: 0, gaps: 0 };
  return { sent, tick() { if (layers) sent.frames++; else sent.gaps++; }, stop: unsubscribe };
}

// What the VJ panel does on END_PERFORM_SET_EVENT (closeVJMode), reduced to
// its effect on the launcher.
const ended = vi.fn(() => {
  vjClipLauncher.stopAllForLeave();
  vjClipLauncher.setLive(false);
  vjClipLauncher.setOpen(false, { fromWorkspace: true });
  workspace.closeAll();
});
win.addEventListener(END_PERFORM_SET_EVENT, ended);

beforeEach(async () => {
  vjClipLauncher.reset();
  vjClipTransitions.clear();
  workspace.closeAll();
  await settle();
  ended.mockClear();
});

async function goLive() {
  vjClipLauncher.setClip(0, 0, shader('red'));
  enterPerform();
  await settle();
  vjClipLauncher.triggerClipNow(0, 0, 'A');
  expect(state().isOpen && state().isLive).toBe(true);
}

describe('workspace switching never stops a live set', () => {
  it('leaving Perform keeps the set live in the background', async () => {
    await goLive();
    leavePerform();
    await settle();
    expect(state().isOpen).toBe(false);
    expect(state().isLive).toBe(true);
    expect(vjSetInBackground(state())).toBe(true);
    expect(vjSetRunning(state())).toBe(true);
    expect(state().layerStates[0].activeClip?.id).toBe('red');
    expect(get(workspace)).toBe('main');
    expect(ended).not.toHaveBeenCalled();
  });

  it('cycles Map, Perform, Timeline and Studio many times with no gap in the output', async () => {
    const sender = mockSender();
    const stopAll = vi.spyOn(vjClipLauncher, 'stopAll');
    await goLive();
    // Map = mapping editor, Timeline = the editor with the Timeline tray,
    // Studio = the other full-screen workspaces; every hop leaves the view.
    const views = ['map', 'perform', 'timeline', 'perform', 'studio', 'perform'] as const;
    for (let round = 0; round < 5; round++) {
      for (const view of views) {
        if (view === 'perform') enterPerform();
        else {
          leavePerform();
          if (view === 'studio') workspace.setActive('stage');
          if (view === 'timeline') workspace.setActive('projection-sim');
          workspace.setActive('main');
        }
        await settle();
        for (let t = 0; t < 3; t++) sender.tick();
        expect(state().isLive).toBe(true);
        expect(state().layerStates[0].activeClip?.id).toBe('red');
      }
    }
    expect(sender.sent.gaps).toBe(0);
    expect(sender.sent.frames).toBe(5 * views.length * 3);
    expect(stopAll).not.toHaveBeenCalled();
    expect(ended).not.toHaveBeenCalled();
    stopAll.mockRestore();
    sender.stop();
  });

  it('the workspace store leaving VJ only hides the panel', async () => {
    await goLive();
    workspace.setActive('stage');
    await settle();
    expect(state().isOpen).toBe(false);
    expect(state().isLive).toBe(true);
    expect(get(vjOutputLayers)).not.toBeNull();
  });

  it('End Perform set stops it and hands the output back to the map', async () => {
    await goLive();
    leavePerform();
    await settle();
    endPerformSet();
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(state().isLive).toBe(false);
    expect(vjSetRunning(state())).toBe(false);
    expect(get(vjOutputLayers)).toBeNull();
  });

  it('leaving Perform while the set is not live ends it (nothing on the outputs)', async () => {
    enterPerform();
    vjClipLauncher.setLive(false);
    leavePerform();
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('leaving Perform with nothing playing ends the set, so the map is back on the outputs', async () => {
    vjClipLauncher.setClip(0, 0, shader('red'));
    enterPerform();
    await settle();
    expect(state().isLive).toBe(true);
    expect(vjSetPlaying(state())).toBe(false);
    leavePerform();
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(state().isLive).toBe(false);
    expect(get(vjOutputLayers)).toBeNull();
  });

  it('a set that was playing and was stopped ends when Perform is left', async () => {
    await goLive();
    vjClipLauncher.stopAllForLeave();
    await settle();
    expect(vjSetPlaying(state())).toBe(false);
    leavePerform();
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('entering Perform with a set in the background does not restart it', async () => {
    await goLive();
    leavePerform();
    await settle();
    const before = state().layerStates[0].activeClip;
    enterPerform();
    await settle();
    expect(state().isOpen && state().isLive).toBe(true);
    expect(state().layerStates[0].activeClip).toBe(before);
  });
});

/**
 * Opening VJ makes the set live, but the outputs keep showing Mapping until
 * the first clip is fired; from then until the set ends VJ owns them.
 */
describe('vjOnOutputs', () => {
  const clip = { id: 'c1', name: 'Clip' };
  const set = (over: { isLive?: boolean; a?: unknown[]; b?: unknown[]; pending?: unknown[] } = {}) => ({
    isLive: over.isLive ?? true,
    layerStates: (over.a ?? [{ activeClip: null }, { activeClip: null }]) as any,
    bankBLayerStates: (over.b ?? []) as any,
    pendingTriggers: (over.pending ?? []) as any,
  });

  it('leaves Mapping on the outputs while a live set has fired nothing', () => {
    vjOnOutputs(set({ isLive: false }));
    expect(vjOnOutputs(set())).toBe(false);
  });

  it('goes on air with the first clip, queued or playing, on either deck', () => {
    vjOnOutputs(set({ isLive: false }));
    expect(vjOnOutputs(set({ pending: [{ id: 't1' }] }))).toBe(true);
    vjOnOutputs(set({ isLive: false }));
    expect(vjOnOutputs(set({ b: [{ activeClip: clip }] }))).toBe(true);
  });

  it('stays on air after every clip stops, so Stop All still blacks out', () => {
    vjOnOutputs(set({ isLive: false }));
    expect(vjOnOutputs(set({ a: [{ activeClip: clip }] }))).toBe(true);
    expect(vjOnOutputs(set())).toBe(true);
  });

  it('starts over when the set ends', () => {
    vjOnOutputs(set({ a: [{ activeClip: clip }] }));
    expect(vjOnOutputs(set({ isLive: false }))).toBe(false);
    expect(vjOnOutputs(set())).toBe(false);
  });
});
