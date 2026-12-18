import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/bridge', async (orig) => ({ ...(await orig<typeof import('$lib/bridge')>()), isElectron: false, invoke: vi.fn(async () => null) }));

function fakeVideo() {
  return {
    muted: false, playsInline: false, loop: false, src: '', videoWidth: 64, videoHeight: 32,
    onloadeddata: null as null | (() => void), onerror: null as null | (() => void),
    play: vi.fn(async () => {}), pause: vi.fn(), load: vi.fn(),
    removeAttribute(name: string) { if (name === 'src') this.src = ''; },
    requestVideoFrameCallback: vi.fn(() => 1),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('splat texture fallback video', () => {
  it('a layer removed while its video loads never starts that video', async () => {
    const videos: ReturnType<typeof fakeVideo>[] = [];
    vi.stubGlobal('document', {
      documentElement: { style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, dataset: {} },
      createElement: (tag: string) => {
        if (tag === 'video') { const v = fakeVideo(); videos.push(v); return v; }
        return { width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) };
      },
    });
    const { NativeRendererSync } = await import('./nativeRendererSync');
    const sync = new NativeRendererSync() as any;
    const state = sync.nativeSplatStateFor('splat-layer');
    state.textureSig = 'sig-1';
    const loading = sync.loadNativeSplatTexture('splat-layer', { textureType: 'video', texturePath: 'clip.mp4' }, 'sig-1');
    expect(videos).toHaveLength(1);
    // The layer goes away while the video is still loading (the removal path).
    sync.releaseNativeSplatTextureVideo(state, true);
    sync.nativeSplatState.delete('splat-layer');
    expect(videos[0].src).toBe('');
    // The load event still arrives.
    videos[0].onloadeddata?.();
    await loading;
    expect(videos[0].play).not.toHaveBeenCalled();
    expect(videos[0].requestVideoFrameCallback).not.toHaveBeenCalled();
    expect(state.textureVideo).toBe(null);
  });

  it('a load that finishes for a layer that is still there plays', async () => {
    const videos: ReturnType<typeof fakeVideo>[] = [];
    vi.stubGlobal('document', {
      documentElement: { style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, dataset: {} },
      createElement: (tag: string) => {
        if (tag === 'video') { const v = fakeVideo(); videos.push(v); return v; }
        return { width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) };
      },
    });
    const { NativeRendererSync } = await import('./nativeRendererSync');
    const sync = new NativeRendererSync() as any;
    const state = sync.nativeSplatStateFor('kept');
    state.textureSig = 'sig';
    const loading = sync.loadNativeSplatTexture('kept', { textureType: 'video', texturePath: 'clip.mp4' }, 'sig');
    videos[0].onloadeddata?.();
    await loading;
    expect(videos[0].play).toHaveBeenCalled();
    expect(state.textureVideo).toBe(videos[0]);
  });
});
