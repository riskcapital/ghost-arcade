// Reads files straight out of an npm .tgz (gzip'd tar), without unpacking it.
import fs from 'fs';
import zlib from 'zlib';

/** Every regular file in the tarball as path -> Buffer, for paths `want` accepts. */
export function readTgz(file, want = () => true) {
  const buf = zlib.gunzipSync(fs.readFileSync(file));
  const out = new Map();
  let off = 0;
  let longName = null;
  while (off + 512 <= buf.length) {
    const head = buf.subarray(off, off + 512);
    if (head.every((b) => b === 0)) break;
    const str = (a, b) => head.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    let name = str(0, 100);
    const prefix = str(345, 500);
    if (prefix) name = prefix + '/' + name;
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 48);
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    if (type === 'L') { longName = body.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (longName) { name = longName; longName = null; }
    if ((type === '0' || type === '\0') && want(name)) out.set(name, Buffer.from(body));
  }
  return out;
}
