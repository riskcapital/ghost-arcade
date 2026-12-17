import { get } from 'svelte/store';
import { showTrackFrame } from '../../stores/showTrackFrame';

/**
 * A Timeline text clip's time this frame. The scene hands over the clip's
 * time when it was built; it then moves exactly as the Timeline's playhead
 * does (still when paused, back on a scrub back), until a new scene brings
 * a new one. Falls back to the frame clock when no show frame is known.
 */
export function textClipTime(
  state: { textClipAnchor?: { key: string; at: number; show: number | null } },
  clip: { clipId: string; localTime: number; rate: number; paused: boolean },
  graphTime: number,
): number {
  const frame = get(showTrackFrame);
  const show = frame ? frame.time : null;
  // Keyed on the clip and the time handed over, not the object: the scene
  // copies are made again on every build, from the same evaluation.
  const key = `${clip.clipId}|${clip.localTime}`;
  if (state.textClipAnchor?.key !== key) state.textClipAnchor = { key, at: graphTime, show };
  const anchor = state.textClipAnchor;
  // Playing: the frame clock carries it on (the show's frame store is not
  // written every frame). Stopped: it follows the playhead (scrubbing).
  const playing = frame ? frame.playing : !clip.paused;
  const moved = playing ? graphTime - anchor.at : show !== null && anchor.show !== null ? show - anchor.show : 0;
  return Math.max(0, clip.localTime + moved * (clip.rate || 1));
}
