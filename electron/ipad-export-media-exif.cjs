'use strict';
// EXIF orientation for still images. ffmpeg's handling differs between builds,
// so the iPad export reads the tag itself and applies it as plain filters
// (with the decoder's own rotation turned off).

const fs = require('fs');

/** The EXIF orientation (1-8) of a JPEG, or 1 when it has none. */
function jpegOrientationFromBuffer(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let offset = 2;
  while (offset + 4 <= b.length) {
    if (b[offset] !== 0xff) return 1;
    const marker = b[offset + 1];
    if (marker === 0xd9 || marker === 0xda) return 1; // end of image / start of scan
    const length = b.readUInt16BE(offset + 2);
    if (length < 2) return 1;
    if (marker === 0xe1 && b.toString('latin1', offset + 4, offset + 10) === 'Exif\0\0') {
      return tiffOrientation(b, offset + 10, Math.min(b.length, offset + 2 + length));
    }
    offset += 2 + length;
  }
  return 1;
}

function tiffOrientation(b, start, end) {
  if (start + 8 > end) return 1;
  const order = b.toString('latin1', start, start + 2);
  const little = order === 'II';
  if (!little && order !== 'MM') return 1;
  const u16 = at => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
  const u32 = at => (little ? b.readUInt32LE(at) : b.readUInt32BE(at));
  const ifd = start + u32(start + 4);
  if (ifd + 2 > end) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** Reads only the head of the file: EXIF sits before the picture data. */
function readImageOrientation(filePath) {
  if (!/\.(jpe?g|jfif)$/i.test(String(filePath))) return 1;
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(256 * 1024);
    const read = fs.readSync(fd, head, 0, head.length, 0);
    return jpegOrientationFromBuffer(head.subarray(0, read));
  } catch {
    return 1;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* already closed */ } }
  }
}

/** ffmpeg filters that stand an image upright for an EXIF orientation. */
function orientationFilters(orientation) {
  switch (Number(orientation)) {
    case 2: return ['hflip'];
    case 3: return ['hflip', 'vflip'];
    case 4: return ['vflip'];
    case 5: return ['transpose=0'];
    case 6: return ['transpose=1'];
    case 7: return ['transpose=3'];
    case 8: return ['transpose=2'];
    default: return [];
  }
}

/** Orientations 5-8 swap width and height. */
function orientationSwapsAxes(orientation) {
  return Number(orientation) >= 5 && Number(orientation) <= 8;
}

module.exports = { jpegOrientationFromBuffer, readImageOrientation, orientationFilters, orientationSwapsAxes };
