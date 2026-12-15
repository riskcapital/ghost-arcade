import { afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Export for iPad: the conversion cache (LRU under a cap) and the one-at-a-time queue. */
const require = createRequire(import.meta.url);
const { createIpadMediaCache, createSerialQueue, ipadExportCacheDir } = require('../../../electron/ipad-export-media-cache.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-ipad-cache-test-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const key = (n: number) => n.toString(16).padEnd(64, '0');
function add(cache: any, n: number, bytes: number) {
  const temp = cache.partialPath(key(n), 'mp4');
  fs.writeFileSync(temp, Buffer.alloc(bytes, 1));
  return cache.put(key(n), temp, `${key(n).slice(0, 32)}.mp4`, { n });
}

describe('iPad export cache', () => {
  it('lives in userData/ipad-export-cache', () => {
    expect(ipadExportCacheDir(path.join(root, 'user'))).toBe(path.join(root, 'user', 'ipad-export-cache'));
    expect(() => ipadExportCacheDir('relative')).toThrow();
  });

  it('evicts the least recently used entries past the cap, never ones this export used', () => {
    let t = 1000;
    const dir = path.join(root, 'lru');
    const cache = createIpadMediaCache({ dir, capBytes: 300, now: () => t });
    add(cache, 1, 100); t += 1;
    add(cache, 2, 100); t += 1;
    add(cache, 3, 100); t += 1;
    cache.endSession();
    expect(cache.lookup(key(1))).toMatchObject({ bytes: 100, meta: { n: 1 } }); // 1 is now the newest
    t += 1;
    add(cache, 4, 100); // over the cap: but 1 and 4 were used by this export, 2 is the oldest
    expect(cache.keys().sort()).toEqual([key(1), key(3), key(4)]);
    add(cache, 5, 100); // 3 goes
    add(cache, 6, 100); // only protected entries are left: the folder may pass the cap until the export ends
    expect(cache.keys().sort()).toEqual([key(1), key(4), key(5), key(6)]);
    expect(cache.endSession().length).toBe(1);
    expect(cache.totalBytes()).toBe(300);
    expect(fs.readdirSync(dir).filter(f => f.endsWith('.mp4')).length).toBe(3);
  });

  it('survives a restart, drops missing files and cut-off partials', () => {
    const dir = path.join(root, 'restart');
    const first = createIpadMediaCache({ dir });
    const kept = add(first, 1, 10);
    add(first, 2, 10);
    fs.rmSync(path.join(dir, `${key(2).slice(0, 32)}.mp4`));
    fs.writeFileSync(first.partialPath(key(3), 'mp4'), 'cut off');
    const second = createIpadMediaCache({ dir });
    expect(second.keys()).toEqual([key(1)]);
    expect(second.lookup(key(1))?.path).toBe(kept.path);
    expect(second.lookup(key(2))).toBeNull();
    expect(fs.readdirSync(dir).sort()).toEqual([`${key(1).slice(0, 32)}.mp4`, 'index.json']);
  });
});

describe('iPad export queue', () => {
  it('runs one job at a time, in order, and waits for the Video Converter', async () => {
    const queue = createSerialQueue({ pollMs: 10 });
    const order: string[] = [];
    let converterBusy = true;
    const job = async (name: string, ms: number) => {
      const release = await queue.acquire({ isVideoConverterBusy: () => converterBusy });
      order.push(`start ${name}`);
      await new Promise(r => setTimeout(r, ms));
      order.push(`end ${name}`);
      release();
    };
    const all = Promise.all([job('a', 30), job('b', 5), job('c', 5)]);
    await new Promise(r => setTimeout(r, 50));
    expect(order).toEqual([]);
    converterBusy = false;
    await all;
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('a cancelled wait gives its turn up without blocking the next job', async () => {
    const queue = createSerialQueue({ pollMs: 10 });
    const release = await queue.acquire();
    const controller = new AbortController();
    const waiting = queue.acquire({ signal: controller.signal });
    const next = queue.acquire();
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    release();
    const releaseNext = await next;
    expect(queue.busy).toBe(true);
    releaseNext();
    expect(queue.busy).toBe(false);
  });
});
