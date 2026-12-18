import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTO_MAP_CAMERA_CANCELLED, openAutoMapCamera } from './autoMap';

class Track { live = true; stop() { this.live = false; } }

function camera(opts: { play?: () => Promise<void>; width?: number; slowPermission?: Promise<void> } = {}) {
  const tracks: Track[] = [];
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => {
        await opts.slowPermission;
        const t = new Track();
        tracks.push(t);
        return { getTracks: () => [t] };
      },
    },
  });
  const video = { playsInline: false, muted: false, srcObject: null as unknown, videoWidth: opts.width ?? 640, videoHeight: 480, paused: false, play: opts.play ?? (async () => {}) };
  return { tracks, video: video as unknown as HTMLVideoElement };
}

afterEach(() => vi.unstubAllGlobals());

describe('auto map camera ownership', () => {
  it('closing while permission is pending releases the camera that arrives late', async () => {
    let grant!: () => void;
    const c = camera({ slowPermission: new Promise<void>((r) => { grant = r; }) });
    const owner = new AbortController();
    const opening = openAutoMapCamera(c.video, 0, owner.signal);
    owner.abort(); // the workshop closed
    grant();
    await expect(opening).rejects.toThrow(AUTO_MAP_CAMERA_CANCELLED);
    expect(c.tracks.every((t) => !t.live)).toBe(true);
    expect(c.video.srcObject).toBe(null);
  });

  it('playback refused: the camera and the attached preview are released', async () => {
    const c = camera({ play: async () => { throw new Error('NotAllowedError'); } });
    await expect(openAutoMapCamera(c.video)).rejects.toThrow('NotAllowedError');
    expect(c.tracks.every((t) => !t.live)).toBe(true);
    expect(c.video.srcObject).toBe(null);
  });

  it('a camera that never sends a size is released', async () => {
    vi.useFakeTimers();
    const c = camera({ width: 0 });
    const opening = openAutoMapCamera(c.video);
    opening.catch(() => {});
    await vi.advanceTimersByTimeAsync(6000);
    await expect(opening).rejects.toThrow('did not start');
    expect(c.tracks.every((t) => !t.live)).toBe(true);
    vi.useRealTimers();
  });
});
