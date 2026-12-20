import type { PoseLandmark } from '../../mediapipe/signals';

/** A single MediaPipe pose in the same 18-joint order and stage units as bodyJointsOf.
 * Depth is relative to the pelvis. Keep the body centred for close-up framing. */
export function trackedPose(p: PoseLandmark[] | undefined, mirror: boolean): number[][] | null {
  if (!p || p.length < 33) return null;
  const seen = (i: number) => p[i] && (p[i].visibility ?? 1) >= 0.35 &&
    [p[i].x, p[i].y, p[i].z].every(Number.isFinite);
  if (![11, 12, 23, 24].every(seen)) return null;
  const x = (p[23].x + p[24].x) / 2;
  const y = (p[23].y + p[24].y) / 2;
  const scale = 0.55 / Math.max(0.14, y - (p[11].y + p[12].y) / 2);
  const point = (i: number, fallback: number[]) => seen(i)
    ? [(p[i].x - x) * (mirror ? -1 : 1) * 4 / 3, y - p[i].y, -p[i].z * 0.65]
      .map((v, axis) => Math.max(-1.45, Math.min(1.45, v * scale)) + (axis === 1 ? 0.91 : 0))
    : fallback;
  const hip = [0, 0.91, 0];
  const l = point(11, hip), r = point(12, hip);
  const neck = l.map((v, i) => (v + r[i]) / 2);
  const le = point(13, l), re = point(14, r), lw = point(15, le), rw = point(16, re);
  const lk = point(25, point(23, hip)), rk = point(26, point(24, hip));
  return [neck.map((v, i) => v * 0.7 + hip[i] * 0.3), lw, rw, point(0, neck), neck, hip,
    l, r, le, re, point(23, hip), point(24, hip), lk, rk, point(27, lk), point(28, rk), point(19, lw), point(20, rw)];
}
