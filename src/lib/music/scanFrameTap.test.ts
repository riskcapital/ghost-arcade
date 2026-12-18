import { describe, expect, it } from 'vitest';
import { ScanFrameTap, type ScanTapReply } from './scanSynth';

const frame = (seq: number, value: number): ScanTapReply => ({ frame_seq: seq, width: 1, height: 1, rgba_b64: btoa(String.fromCharCode(value, value, value, 255)) });

describe('scan frame tap', () => {
  it('reuses the held picture while the output has not changed', async () => {
    const asked: Array<number | null> = [];
    const replies: ScanTapReply[] = [frame(5, 200), { unchanged: true, frame_seq: 5 }];
    const tap = new ScanFrameTap(async (since) => { asked.push(since); return replies.shift() ?? null; });
    expect((await tap.frame())?.pixels[0]).toBe(200);
    expect((await tap.frame())?.pixels[0]).toBe(200);
    expect(asked).toEqual([null, 5]);
  });

  it('a read that lands after Stop changes nothing', async () => {
    let release!: (r: ScanTapReply) => void;
    const tap = new ScanFrameTap(() => new Promise((r) => { release = r; }));
    const pending = tap.frame();
    tap.invalidate();
    release(frame(9, 255));
    expect(await pending).toBe(null);
  });
});
