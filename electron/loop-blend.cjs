'use strict';

/**
 * Perfect Loop export, in the encoder (src/lib/recording/perfectLoop.ts).
 *
 * The render sends `warmup + loop + overlap` frames in order. Warmup frames
 * are dropped. A blended loop's first `overlap` frames (the head) wait on
 * disk; the rest of the loop goes straight to FFmpeg; then each tail frame
 * is cosine-crossfaded onto its head frame and written last:
 *
 *   file = loop[overlap .. N-1] + mix(tail[i], head[i], w(i)),  i < overlap
 *   w(i) = 0.5 - 0.5 cos(pi * i / overlap)
 *
 * That is the classic head crossfade, rotated by `overlap` frames, so only
 * the head waits (never the whole loop) and the seam is still continuous:
 * the file's last frame is ~head[overlap - 1], followed by loop[overlap].
 * Bytes arrive in any chunking (the core streams a frame in pieces); the
 * blend is per byte, so it follows the chunks.
 */

const fs = require('fs');
const path = require('path');

function loopBlendWeight(index, overlap) {
  if (!(overlap > 0)) return 1;
  return 0.5 - 0.5 * Math.cos((Math.PI * index) / overlap);
}

/** `tail` crossfaded onto `head` by `w` (0: tail, 1: head), per byte, rounded. */
function blendBytes(tail, head, w) {
  const out = Buffer.allocUnsafe(tail.length);
  for (let i = 0; i < tail.length; i++) {
    const a = tail[i];
    out[i] = a + Math.round((head[i] - a) * w);
  }
  return out;
}

/**
 * The frames the file keeps from a `total`-frame render. Null when there is
 * nothing to drop or blend (a plain render).
 */
function createLoopBlend({ tempDir, frameBytes, totalFrames, warmupFrames = 0, overlapFrames = 0 }) {
  const warmup = Math.max(0, Math.round(Number(warmupFrames) || 0));
  const overlap = Math.max(0, Math.round(Number(overlapFrames) || 0));
  if (!warmup && !overlap) return null;
  const total = Math.round(Number(totalFrames) || 0);
  const loop = total - warmup - overlap;
  if (!(frameBytes > 0) || !(loop > 0) || overlap * 2 > loop) {
    throw new Error(`Invalid loop plan: ${total} frames with ${warmup} warmup and ${overlap} overlap.`);
  }
  const headPath = (i) => path.join(tempDir, `loop_head_${String(i).padStart(5, '0')}.raw`);
  let frame = -1;
  let offset = 0;
  let headHandle = null;
  let headHandleIndex = -1;

  async function headAt(i) {
    if (headHandleIndex !== i) {
      await headHandle?.close().catch(() => {});
      headHandle = await fs.promises.open(headPath(i), 'r');
      headHandleIndex = i;
    }
    return headHandle;
  }

  return {
    warmup,
    overlap,
    loop,
    /** Frames FFmpeg writes. */
    outputFrames: loop,
    /**
     * Route `chunk` (bytes of render frame `frameIndex`) to `write` (FFmpeg's
     * stdin), hold it, or drop it.
     */
    async write(chunk, frameIndex, write) {
      if (frameIndex !== frame) {
        frame = frameIndex;
        offset = 0;
      }
      const at = offset;
      offset += chunk.length;
      const f = frameIndex - warmup;
      if (f < 0) return;
      if (f < overlap) {
        await fs.promises.appendFile(headPath(f), chunk);
        return;
      }
      if (f < loop) {
        await write(chunk);
        return;
      }
      const i = f - loop;
      if (i >= overlap) return;
      const head = Buffer.allocUnsafe(chunk.length);
      const { bytesRead } = await (await headAt(i)).read(head, 0, chunk.length, at);
      if (bytesRead !== chunk.length) throw new Error(`Loop head frame ${i} is short at byte ${at}.`);
      await write(blendBytes(chunk, head, loopBlendWeight(i, overlap)));
      if (offset >= frameBytes) {
        await headHandle?.close().catch(() => {});
        headHandle = null;
        headHandleIndex = -1;
        await fs.promises.rm(headPath(i), { force: true }).catch(() => {});
      }
    },
    async close() {
      await headHandle?.close().catch(() => {});
      headHandle = null;
    },
  };
}

module.exports = { blendBytes, createLoopBlend, loopBlendWeight };
