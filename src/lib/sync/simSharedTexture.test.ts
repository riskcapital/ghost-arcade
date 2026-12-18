import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimSharedTextureFeed } from './simSharedTexture';

class FakeFrame {
  closed = false;
  constructor(public displayWidth = 1920, public displayHeight = 1080) {}
  close() { this.closed = true; }
}

function install(bridge: Record<string, unknown> | undefined) {
  (globalThis as unknown as { window: unknown }).window = bridge ? { simSharedTexture: bridge } : {};
}

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
  vi.restoreAllMocks();
});

describe('SimSharedTextureFeed', () => {
  it('stays off (mirror) without the preload bridge', () => {
    install(undefined);
    const feed = new SimSharedTextureFeed(true);
    expect(feed.supported).toBe(false);
    expect(feed.texture()).toBeNull();
  });

  it('hands out the live frame and closes the one before it', async () => {
    const frames: FakeFrame[] = [];
    install({
      available: true,
      error: () => '',
      attach: vi.fn(async () => ({ ok: true })),
      info: () => null,
      frame: () => { const f = new FakeFrame(); frames.push(f); return f; },
      detach: vi.fn(),
    });
    const feed = new SimSharedTextureFeed(true);
    expect(feed.texture()).toBeNull(); // attaching
    await tick();
    const first = feed.texture();
    expect(first).not.toBeNull();
    expect(first!.flipY).toBe(true);
    expect(first!.image).toBe(frames[0]);
    const second = feed.texture();
    expect(second).toBe(first);
    expect(frames[0].closed).toBe(true);
    expect(frames[1].closed).toBe(false);
    feed.dispose();
    expect(frames[1].closed).toBe(true);
  });

  it('gives up after repeated failed attaches so the mirror keeps the picture', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    install({
      available: true,
      error: () => '',
      attach: vi.fn(async () => ({ ok: false, reason: 'no core output' })),
      info: () => null,
      frame: () => null,
      detach: vi.fn(),
    });
    const feed = new SimSharedTextureFeed(true);
    for (let i = 0; i < 6; i++) {
      now += 1500;
      expect(feed.texture()).toBeNull();
      await tick();
    }
    expect(feed.supported).toBe(false);
    expect(feed.reason).toBe('no core output');
  });
});

describe('shared texture owners in one window', () => {
  it('a feed closing does not pull the texture from the loupe; the last owner releases it', async () => {
    vi.resetModules();
    const { claimSimSharedTexture, releaseSimSharedTexture, SimSharedTextureFeed } = await import('./simSharedTexture');
    const detach = vi.fn();
    install({ available: true, error: () => '', attach: async () => ({ ok: true }), info: () => null, frame: () => null, detach });
    const feed = new SimSharedTextureFeed(true);
    feed.texture(); // the Stage Sim feed starts using it
    const loupe = {};
    claimSimSharedTexture(loupe);
    feed.dispose();
    expect(detach).not.toHaveBeenCalled();
    releaseSimSharedTexture(loupe);
    expect(detach).toHaveBeenCalledTimes(1);
    // Releasing again is a no-op.
    releaseSimSharedTexture(loupe);
    expect(detach).toHaveBeenCalledTimes(1);
  });
});
