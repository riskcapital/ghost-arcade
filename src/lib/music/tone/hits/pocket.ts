import atlas from './pocket.wav?inline';

// WorkletGlobalScope has no DOM, fetch or AudioContext.decodeAudioData.
// Vite embeds this fixed mono 32 kHz PCM16 file in the worklet. Decode once
// for all the nodes in the scope, never in process() or on a pad strike.
function decode(url: string) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const table = new Uint8Array(128);
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = i;
  const first = url.indexOf(',') + 1;
  const bytes = new Uint8Array(Math.ceil((url.length - first) * 0.75));
  let word = 0,
    bits = 0,
    pos = 0;
  for (let i = first; i < url.length && url[i] !== '='; i++) {
    word = (word << 6) | table[url.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[pos++] = (word >>> bits) & 255;
    }
  }
  const header = new DataView(bytes.buffer);
  if (pos !== 44 + 202880 * 2 || header.getUint32(24, true) !== 32000 || header.getUint32(36) !== 0x64617461)
    throw new Error('Invalid Pocket drum atlas');
  return new Int16Array(bytes.buffer, 44, 202880);
}
const pcm = decode(atlas);
const boundaries = [
  0, 10240, 19520, 30720, 38720, 45120, 51200, 55360, 70080, 103680, 120000, 130560, 142080, 154560, 163520, 173440, 180800,
  193920, 202880,
];
const hits = boundaries.slice(1).map((end, i) => pcm.subarray(boundaries[i], end));

// Map the 8 performance pads to acoustic articulations, not an 8-note loop.
// Ghosts use a different stroke from the centre hit. The heaviest accents
// on the fast kit open into a rimshot, and the quiet hats close tighter.
export function stroke(slot: number, velocity: number, kit: string) {
  switch (slot) {
    case 0:
      return hits[velocity < 0.8 ? 1 : 0];
    case 1:
      if (velocity < 0.43) return hits[4];
      if (velocity < 0.72) return hits[kit === 'kit.veranda' ? 13 : 3];
      if (kit === 'kit.splice') return hits[velocity > 0.94 ? 12 : 11];
      return hits[kit === 'kit.baffle' ? 2 : 13];
    case 2:
      return hits[14];
    case 3:
      return hits[velocity < 0.54 ? 6 : 5];
    case 4:
      return hits[7];
    case 5:
      return hits[velocity > 0.71 ? 9 : 16];
    case 6:
      return hits[kit === 'kit.veranda' ? 15 : 10];
    default:
      return hits[kit === 'kit.baffle' ? 17 : 8];
  }
}
