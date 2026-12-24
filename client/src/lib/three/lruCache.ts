export interface LruEntryMeta<T> {
  key: string;
  value: T;
  bytes: number;
  refs: number;
  lastUsed: number;
}

/**
 * Pure bounded LRU cache with reference counting and byte/count caps.
 * Intentionally free of Three.js/DOM imports so eviction & disposal logic
 * can be unit-tested directly in Vitest/jsdom.
 */
export class BoundedLruCache<T> {
  private entries = new Map<string, LruEntryMeta<T>>();
  private tick = 0;
  private totalBytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
    private readonly onEvict: (key: string, value: T) => void
  ) {}

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    entry.lastUsed = ++this.tick;
    return entry.value;
  }

  acquire(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    entry.refs += 1;
    entry.lastUsed = ++this.tick;
    return entry.value;
  }

  release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    entry.lastUsed = ++this.tick;
    this.evictIfNeeded();
  }

  set(key: string, value: T, bytes = 0, initialRefs = 0): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      if (existing.value !== value) {
        this.onEvict(key, existing.value);
      }
      existing.value = value;
      existing.bytes = Math.max(0, bytes);
      existing.refs += initialRefs;
      existing.lastUsed = ++this.tick;
      this.totalBytes += existing.bytes;
    } else {
      this.entries.set(key, {
        key,
        value,
        bytes: Math.max(0, bytes),
        refs: Math.max(0, initialRefs),
        lastUsed: ++this.tick,
      });
      this.totalBytes += Math.max(0, bytes);
    }
    this.evictIfNeeded();
  }

  delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
    this.onEvict(key, entry.value);
    return true;
  }

  clear(): void {
    const toEvict = Array.from(this.entries.values());
    this.entries.clear();
    this.totalBytes = 0;
    for (const entry of toEvict) {
      this.onEvict(entry.key, entry.value);
    }
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      let victim: LruEntryMeta<T> | null = null;
      for (const entry of this.entries.values()) {
        if (entry.refs > 0) continue;
        if (!victim || entry.lastUsed < victim.lastUsed) {
          victim = entry;
        }
      }
      if (!victim) break; // All live entries are actively pinned
      this.entries.delete(victim.key);
      this.totalBytes -= victim.bytes;
      this.onEvict(victim.key, victim.value);
    }
  }
}
