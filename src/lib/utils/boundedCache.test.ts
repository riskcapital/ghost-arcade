import { describe, expect, it } from 'vitest';
import { BoundedCache } from './boundedCache';

describe('bounded cache', () => {
  it('500 unique shader revisions stay within the count and byte bounds', () => {
    const cache = new BoundedCache<string, string>(200, 1_000_000, (v) => v.length * 2);
    for (let i = 0; i < 500; i++) cache.set(`rev-${i}`, 'x'.repeat(4000));
    expect(cache.size).toBeLessThanOrEqual(200);
    expect(cache.bytes).toBeLessThanOrEqual(1_000_000);
    expect(cache.has('rev-499')).toBe(true);
    expect(cache.has('rev-0')).toBe(false);
  });

  it('keeps what was used recently', () => {
    const cache = new BoundedCache<string, number>(2);
    cache.set('a', 1).set('b', 2);
    cache.get('a');
    cache.set('c', 3);
    expect([cache.has('a'), cache.has('b'), cache.has('c')]).toEqual([true, false, true]);
  });
});
