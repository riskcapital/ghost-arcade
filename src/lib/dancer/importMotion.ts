/**
 * Import motion (BVH): a user's own motion capture file to a seamless dancer
 * loop, kept in the layer's settings (it travels with the project).
 */
import { parseBvh, toDancerJoints } from './bvh';
import { buildClip } from './loop';
import { encodeClip, type EncodedClip } from './motion';

/** Longest stretch of a file looked at for a loop (seconds). */
const MAX_SOURCE_SECONDS = 90;

export function motionFromBvhText(text: string, name: string): EncodedClip & { seconds: number } {
  const motion = parseBvh(text);
  const frames = Math.min(motion.frames, Math.round(MAX_SOURCE_SECONDS * motion.fps));
  const joints = toDancerJoints({ ...motion, frames, positions: motion.positions.subarray(0, frames * motion.names.length * 3) });
  const clip = buildClip({ fps: motion.fps, frames, joints }, { name, minSeconds: 2, maxSeconds: 12 });
  return { ...encodeClip(clip), seconds: clip.frames / clip.fps };
}

export async function importBvhFile(file: File): Promise<EncodedClip & { seconds: number }> {
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Imported motion';
  return motionFromBvhText(await file.text(), name);
}
