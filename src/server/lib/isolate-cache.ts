/**
 * Lightweight in-isolate TTL + LRU cache and singleflight coalescing for
 * Cloudflare Workers. Zero external cost: lives purely in Worker isolate RAM.
 *
 * Disabled automatically under Vitest so in-memory test databases recreated
 * between cases never observe stale rows from an earlier test.
 */

type CacheEntry<V> = {
  value: V;
  expiresAt: number;
};

const allCaches = new Set<{ clear(): void }>();
const inFlight = new Map<string, Promise<unknown>>();

export function isIsolateCacheEnabled(): boolean {
  try {
    if (typeof process !== "undefined" && process.env?.VITEST) {
      return false;
    }
  } catch {
    // Cloudflare Workers without process.env
  }
  return true;
}

export class TtlLruCache<V> {
  private readonly store = new Map<string, CacheEntry<V>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly bypassTestGuard: boolean;

  constructor(options: {
    maxEntries: number;
    defaultTtlMs: number;
    bypassTestGuard?: boolean;
  }) {
    this.maxEntries = options.maxEntries;
    this.defaultTtlMs = options.defaultTtlMs;
    this.bypassTestGuard = options.bypassTestGuard ?? false;
    allCaches.add(this);
  }

  private enabled(): boolean {
    return this.bypassTestGuard || isIsolateCacheEnabled();
  }

  get(key: string): V | undefined {
    if (!this.enabled()) return undefined;
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency for LRU eviction.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs): void {
    if (!this.enabled() || ttlMs <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  deleteByPrefix(prefix: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
  }
}

/**
 * Coalesces concurrent calls with the same key inside the current isolate so a
 * burst of parallel requests (e.g. 14 server functions on page load) executes
 * the underlying D1/R2/HTTP work once instead of 14 times.
 */
export function singleflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn().finally(() => {
    if (inFlight.get(key) === promise) {
      inFlight.delete(key);
    }
  });
  inFlight.set(key, promise);
  return promise;
}

export function clearAllIsolateCaches(): void {
  for (const cache of allCaches) {
    cache.clear();
  }
  inFlight.clear();
}
