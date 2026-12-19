import { describe, expect, it } from 'vitest';
import { NativeLiveSource, type LiveFrame } from './nativeLive';

/** A WebGL context that accepts everything and counts draws. */
function fakeGL() {
  const counts = { draws: 0 };
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_t, key: string) {
      if (key === 'counts') return counts;
      if (key === 'drawArrays') return () => { counts.draws++; };
      if (key === 'checkFramebufferStatus') return () => 0x8cd5;
      if (key === 'FRAMEBUFFER_COMPLETE') return 0x8cd5;
      if (key === 'getShaderParameter' || key === 'getProgramParameter') return () => true;
      if (/^[A-Z_0-9]+$/.test(key)) return 1;
      return () => ({});
    },
  });
  return gl as unknown as WebGLRenderingContext & { counts: typeof counts };
}

const frame = (sequence: number): LiveFrame => ({ type: 1, sequence, width: 4, height: 4, flags: 8, intrinsics: new Float32Array([1, 1, 0.5, 0.5]), planes: new Uint8Array(32) });

describe('depth preview redraws only for something new (audit 16)', () => {
  it('draws once per new depth frame or changed setting, not once per display frame', () => {
    const gl = fakeGL();
    const feed = { kind: 'depth', users: 1, closed: false, frame: frame(1) } as never as { frame: LiveFrame };
    const source = new NativeLiveSource(gl, 'depth', { feed: feed as never, release: () => {} }, () => {});
    const params = { depthLook: 1 };
    for (let i = 0; i < 120; i++) source.draw(params); // two seconds of display at 60 Hz, one depth frame
    expect(gl.counts.draws).toBe(1);
    feed.frame = frame(2);
    source.draw(params);
    expect(gl.counts.draws).toBe(2);
    source.draw({ depthLook: 1, depthYaw: 0.3 }); // an orbit moving: draws
    source.draw({ depthLook: 1, depthYaw: 0.4 });
    expect(gl.counts.draws).toBe(4);
    expect(source.version).toBe(4); // what a viewer copies: once per picture actually drawn
  });
});
