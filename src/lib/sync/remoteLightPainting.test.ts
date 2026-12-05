/**
 * Strokes from a paired iPad: checked, finished like the desktop's own, and a whole painting
 * ("Send to desktop") read into desktop strokes with its playback settings.
 */
import { describe, expect, it } from 'vitest';
import {
  capRemotePoints,
  completeRemoteBrush,
  finishRemotePoints,
  REMOTE_STROKE_MAX_POINTS,
  remoteStrokeBatch,
  remoteStrokeId,
  sanitizeRemotePlayback,
  sanitizeRemotePoints,
} from './remoteLightPainting';

const line = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i / Math.max(1, n - 1), y: 0.5, pressure: 0.5, timestamp: i * 10 }));
let next = 0;
const newId = () => `gen-${++next}`;

describe('remote light-painting strokes', () => {
  it('keeps both ends where the pen went down and lifted, and caps at 800 points', () => {
    const out = finishRemotePoints(line(5), 1);
    expect(out[0]).toEqual(line(5)[0]);
    expect(out[out.length - 1]).toEqual(line(5)[4]);
    const long = finishRemotePoints(line(3000), 0.5);
    expect(long).toHaveLength(REMOTE_STROKE_MAX_POINTS);
    expect(long[long.length - 1].x).toBe(1);
    expect(capRemotePoints([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it('takes only finite points, clamped to the canvas', () => {
    expect(sanitizeRemotePoints([{ x: 2, y: -1, pressure: 3 }, { x: NaN, y: 0 }, null, { x: 0.5, y: 0.5 }])).toEqual([
      { x: 1, y: 0, pressure: 1, timestamp: 0 },
      { x: 0.5, y: 0.5, pressure: 0.5, timestamp: 0 },
    ]);
    expect(sanitizeRemotePoints('x')).toEqual([]);
  });

  it('only takes ids made of safe characters', () => {
    expect(remoteStrokeId('stroke-1.a:b_2')).toBe('stroke-1.a:b_2');
    expect(remoteStrokeId('__proto__ x')).toBeNull();
    expect(remoteStrokeId('a'.repeat(101))).toBeNull();
    expect(remoteStrokeId(4)).toBeNull();
  });

  it("fills a brush from the desktop's defaults and reads the old pressure name", () => {
    const b = completeRemoteBrush({ color: [1, 2, 3], size: 9, pressureSensitivity: true });
    expect(b.color).toEqual([1, 2, 3]);
    expect(b.size).toBe(9);
    expect(b.pressureSensitive).toBe(true);
    expect(b.type).toBe('glow');
    expect(completeRemoteBrush(null).type).toBe('glow');
  });

  it('reads a whole painting: bad strokes left out, a repeated id keeps the last, missing ids made', () => {
    const strokes = remoteStrokeBatch([
      { strokeId: 'a', brush: { size: 4 }, points: line(3), duration: 500 },
      { strokeId: 'bad id!', points: line(3) },
      { strokeId: 'short', points: line(1) },
      { points: line(4) },
      { strokeId: 'a', brush: { size: 7 }, points: line(4) },
      null,
    ], newId);
    expect(strokes.map((s) => s.id)).toEqual(['gen-1', 'a']);
    const a = strokes[1];
    expect(a.brush.size).toBe(7);
    expect(a.duration).toBe(30);
    expect(a).toMatchObject({ visible: true, locked: false, drawMode: 'freehand' });
    expect(strokes[0].points.length).toBeLessThanOrEqual(REMOTE_STROKE_MAX_POINTS);
    expect(remoteStrokeBatch('nope', newId)).toEqual([]);
  });

  it('every stroke in a large painting is capped at 800 points', () => {
    const strokes = remoteStrokeBatch([{ strokeId: 'big', points: line(5000), brush: { smoothing: 0 } }], newId);
    expect(strokes[0].points).toHaveLength(REMOTE_STROKE_MAX_POINTS);
  });

  it('takes only known playback settings', () => {
    expect(sanitizeRemotePlayback({ sequenceMode: 'centerOut', staggerStrokes: false, staggerDelay: 99999, loopMode: 'pingpong', bloom: 3 }))
      .toEqual({ sequenceMode: 'centerOut', staggerStrokes: false, staggerDelay: 10000, loopMode: 'pingpong' });
    expect(sanitizeRemotePlayback({ sequenceMode: 'sideways', loopMode: 1, staggerStrokes: 'yes', staggerDelay: NaN })).toEqual({});
    expect(sanitizeRemotePlayback(undefined)).toEqual({});
  });
});
