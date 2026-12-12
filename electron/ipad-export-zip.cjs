'use strict';
/**
 * Rewrites one stored entry of a finished zip in place, with bytes of the
 * same length, and fixes its CRC in the local header and the central
 * directory. A `.ghostshow` lists every file's SHA-256 in `manifest.json`,
 * which must be the first entry; the hashes of the media are only known once
 * the media is written, so the manifest goes in first with placeholder hashes
 * of the same length and is filled in here. Nothing else is read again.
 */
const fs = require('fs/promises');
const zlib = require('zlib');

const U32 = 0xFFFFFFFF;

async function readAt(handle, start, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, start);
  if (bytesRead !== length) throw new Error('The package ended early.');
  return buffer;
}

/** The ZIP64 extra field's values for the fields that overflowed, in order. */
function zip64Values(extra, wanted) {
  for (let p = 0; p + 4 <= extra.length;) {
    const tag = extra.readUInt16LE(p), len = extra.readUInt16LE(p + 2);
    if (tag === 0x0001) {
      const out = [];
      for (let i = 0; i < wanted && 4 + i * 8 + 8 <= len; i++) out.push(Number(extra.readBigUInt64LE(p + 4 + i * 8)));
      return out;
    }
    p += 4 + len;
  }
  return [];
}

/** Where the central directory starts and how many records it has. */
async function centralDirectory(handle, size) {
  if (size < 22) throw new Error('Not a zip.');
  const end = await readAt(handle, size - 22, 22);
  if (end.readUInt32LE(0) !== 0x06054b50) throw new Error('Not a zip written by the package writer.');
  let count = end.readUInt16LE(10);
  let start = end.readUInt32LE(16);
  if (count === 0xFFFF || start === U32 || end.readUInt32LE(12) === U32) {
    const locator = await readAt(handle, size - 42, 20);
    if (locator.readUInt32LE(0) !== 0x07064b50) throw new Error('The ZIP64 locator is missing.');
    const end64 = await readAt(handle, Number(locator.readBigUInt64LE(8)), 56);
    if (end64.readUInt32LE(0) !== 0x06064b50) throw new Error('The ZIP64 end record is missing.');
    count = Number(end64.readBigUInt64LE(32));
    start = Number(end64.readBigUInt64LE(48));
  }
  return { start, count };
}

async function patchStoredEntry(zipPath, name, data) {
  const handle = await fs.open(zipPath, 'r+');
  try {
    const { size } = await handle.stat();
    const { start, count } = await centralDirectory(handle, size);
    let p = start;
    for (let n = 0; n < count; n++) {
      const record = await readAt(handle, p, 46);
      if (record.readUInt32LE(0) !== 0x02014b50) throw new Error('The central directory is damaged.');
      const nameLen = record.readUInt16LE(28), extraLen = record.readUInt16LE(30), commentLen = record.readUInt16LE(32);
      const tail = await readAt(handle, p + 46, nameLen + extraLen);
      if (tail.subarray(0, nameLen).toString('utf8') === name) {
        if (record.readUInt16LE(10) !== 0) throw new Error(`${name} is not stored.`);
        let entrySize = record.readUInt32LE(24);
        let local = record.readUInt32LE(42);
        const overflow = zip64Values(tail.subarray(nameLen), 3);
        let next = 0;
        if (entrySize === U32) { entrySize = overflow[next]; next += 2; } // uncompressed, then compressed
        if (local === U32) local = overflow[next];
        if (entrySize !== data.length) throw new Error(`${name} would change size (${entrySize} → ${data.length}).`);
        const header = await readAt(handle, local, 30);
        if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('A local header is damaged.');
        const dataStart = local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
        await handle.write(data, 0, data.length, dataStart);
        const crc = Buffer.alloc(4);
        crc.writeUInt32LE(zlib.crc32(data) >>> 0, 0);
        await handle.write(crc, 0, 4, local + 14);
        await handle.write(crc, 0, 4, p + 16);
        await handle.sync();
        return;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    throw new Error(`${name} is not in the package.`);
  } finally {
    await handle.close();
  }
}

module.exports = { patchStoredEntry };
