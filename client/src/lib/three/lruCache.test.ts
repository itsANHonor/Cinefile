import { describe, expect, it, vi } from 'vitest';
import { BoundedLruCache } from './lruCache';

describe('BoundedLruCache (GPU texture budget)', () => {
  it('evicts the least-recently-used unpinned entry when maxEntries is exceeded', () => {
    const evicted: string[] = [];
    const cache = new BoundedLruCache<{ dispose: () => void }>(2, 1000, (key, val) => {
      evicted.push(key);
      val.dispose();
    });

    const d1 = vi.fn();
    const d2 = vi.fn();
    const d3 = vi.fn();
    cache.set('a', { dispose: d1 }, 100);
    cache.set('b', { dispose: d2 }, 100);
    cache.get('a'); // touch 'a' so 'b' becomes LRU
    cache.set('c', { dispose: d3 }, 100);

    expect(evicted).toEqual(['b']);
    expect(d2).toHaveBeenCalledTimes(1);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('c')).toBe(true);
  });

  it('respects ref-counting and evicts once released', () => {
    const evicted: string[] = [];
    const cache = new BoundedLruCache<number>(1, 1000, (key) => evicted.push(key));

    cache.set('pinned', 1, 100, 1);
    cache.set('other', 2, 100, 0);
    // 'other' is unpinned so it gets evicted first even though it is newer
    expect(evicted).toEqual(['other']);
    expect(cache.has('pinned')).toBe(true);

    cache.release('pinned');
    cache.set('third', 3, 100, 0);
    expect(evicted).toEqual(['other', 'pinned']);
  });

  it('enforces maxBytes budget', () => {
    const evicted: string[] = [];
    const cache = new BoundedLruCache<number>(10, 250, (key) => evicted.push(key));

    cache.set('t1', 1, 120);
    cache.set('t2', 2, 120);
    cache.set('t3', 3, 120);

    expect(evicted).toEqual(['t1']);
    expect(cache.bytes).toBe(240);
  });
});
