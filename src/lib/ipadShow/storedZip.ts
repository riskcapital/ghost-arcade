/**
 * Reads and writes the `.ghostshow` container: a ZIP whose entries are all stored (uncompressed),
 * with ZIP64 records when it is large. The iPad app reads packages natively (ShowPackage.swift);
 * this reader serves the browser build and the tests, and the writer makes test packages.
 *
 * Only what a show package needs: stored entries, the central directory, ZIP64. A compressed,
 * encrypted or out-of-bounds entry is refused.
 */
import { IPAD_SHOW_MESSAGES } from './ipadShowSchema';

export type ZipEntry = { name: string; offset: number; size: number; crc: number };

/** What the reader needs from a file: its size and byte ranges. A Blob or File fits. */
export type ByteSource = { size: number; slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } };

const damaged = (): never => { throw new Error(IPAD_SHOW_MESSAGES.damaged); };
const u16 = (v: DataView, at: number) => v.getUint16(at, true);
const u32 = (v: DataView, at: number) => v.getUint32(at, true);
const u64 = (v: DataView, at: number) => { const n = v.getUint32(at, true) + v.getUint32(at + 4, true) * 2 ** 32; return Number.isSafeInteger(n) ? n : damaged(); };

async function read(src: ByteSource, start: number, end: number): Promise<DataView> {
  if (start < 0 || end > src.size || end < start) damaged();
  return new DataView(await src.slice(start, end).arrayBuffer());
}

/** Every entry, with where its data starts. */
export async function readZipEntries(src: ByteSource): Promise<ZipEntry[]> {
  const tailLen = Math.min(src.size, 65557);
  const tail = await read(src, src.size - tailLen, src.size);
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error(IPAD_SHOW_MESSAGES.notShow);
  let count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOffset = u32(tail, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) damaged();
    const z64at = u64(tail, loc + 8);
    const z = await read(src, z64at, z64at + 56);
    if (u32(z, 0) !== 0x06064b50) damaged();
    count = u64(z, 32); cdSize = u64(z, 40); cdOffset = u64(z, 48);
  }
  if (count > 100000) damaged();
  const cd = await read(src, cdOffset, cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  let p = 0;
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || u32(cd, p) !== 0x02014b50) damaged();
    const flags = u16(cd, p + 8), method = u16(cd, p + 10), crc = u32(cd, p + 16);
    let size = u32(cd, p + 24), csize = u32(cd, p + 20), local = u32(cd, p + 42);
    const nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // ZIP64 extra field: only the fields that overflowed are present, in this order.
    let e = p + 46 + nameLen;
    const end = e + extraLen;
    while (e + 4 <= end) {
      const tag = u16(cd, e), len = u16(cd, e + 2);
      if (tag === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(cd, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
        if (local === 0xffffffff) { local = u64(cd, q); q += 8; }
      }
      e += 4 + len;
    }
    // Stored only, never encrypted (flag bit 0).
    if (method !== 0 || (flags & 1) || csize !== size) damaged();
    entries.push({ name, offset: local, size, crc });
    p += 46 + nameLen + extraLen + commentLen;
  }
  // Data starts after each local header (its own name and extra lengths).
  for (const entry of entries) {
    const h = await read(src, entry.offset, entry.offset + 30);
    if (u32(h, 0) !== 0x04034b50) damaged();
    entry.offset += 30 + u16(h, 26) + u16(h, 28);
    if (entry.offset + entry.size > src.size) damaged();
  }
  return entries;
}

export async function readZipText(src: ByteSource, entry: ZipEntry): Promise<string> {
  if (entry.size > 64 * 1024 * 1024) damaged();
  const v = await read(src, entry.offset, entry.offset + entry.size);
  return new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
}

export async function sha256Of(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A small stored zip in memory (tests and the browser build's sample show). No ZIP64. */
export function writeStoredZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    parts.push(new Uint8Array(h.buffer), name, f.data);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}
