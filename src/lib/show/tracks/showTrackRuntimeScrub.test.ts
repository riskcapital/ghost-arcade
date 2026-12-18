/** A reset or a removed track cancels its paused-scrub seeker, so a retired
 *  show sends no more seeks (a pending animation frame included). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import type { Project } from '../../types';

const made: Array<{ cancel: ReturnType<typeof vi.fn>; seek: ReturnType<typeof vi.fn> }> = [];
vi.mock('$lib/bridge', async (orig) => ({ ...(await orig<typeof import('$lib/bridge')>()), getRawElectronApi: () => ({ invoke: async () => null }) }));
vi.mock('../../sync/nativeRendererSync', () => ({ getActiveNativeRendererSync: () => null }));
vi.mock('../../renderer/nativeVideoScrubber', () => ({
  createNativeVideoScrubber: () => { const s = { seek: vi.fn(), cancel: vi.fn() }; made.push(s); return s; },
}));
vi.mock('../../api/native-renderer', () => ({
  getNativeRendererStatus: async () => null,
  prefetchNativeRendererMedia: async () => null,
  probeNativeVideo: async () => null,
  submitNativeRendererCommands: async () => null,
}));
vi.mock('./showTrackActions', () => ({ addTrackForLayer: () => null, addTrackForNewLayer: () => null }));

const { installShowTrackRuntime } = await import('./showTrackRuntime');
const { showTimeline } = await import('../../stores/showTimeline');
const { showClipSources, showTrackFrame } = await import('../../stores/showTrackFrame');

describe('paused scrub seekers', () => {
  let dispose: (() => void) | null = null;
  afterEach(() => { dispose?.(); dispose = null; made.length = 0; showTimeline._resetForTest(); vi.unstubAllGlobals(); });

  it('are cancelled when the show is reset, a track leaves, or the runtime goes', () => {
    vi.stubGlobal('window', globalThis);
    dispose = installShowTrackRuntime({ project: writable({ layers: [] } as unknown as Project) });
    const scrub = (trackId: string) => showClipSources.scrubHandler!(trackId, { id: 's', src: 'v.mp4' } as never, 1, () => {});
    scrub('T1');
    scrub('T2');
    expect(made).toHaveLength(2);
    // T2 leaves the frame: its seeker stops.
    showTrackFrame.set({ tracks: [{ trackId: 'T1' }] } as never);
    expect(made[1].cancel).toHaveBeenCalled();
    expect(made[0].cancel).not.toHaveBeenCalled();
    // The show is reset (another show loaded): every seeker stops.
    showTimeline.clear();
    expect(made[0].cancel).toHaveBeenCalled();
    // A new scrub afterwards gets a fresh seeker; disposing stops it too.
    scrub('T1');
    expect(made).toHaveLength(3);
    dispose();
    dispose = null;
    expect(made[2].cancel).toHaveBeenCalled();
  });
});
