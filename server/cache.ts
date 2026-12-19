/**
 * Bounded in-memory TTL cache with single-flight request deduplication.
 *
 * Used for upstream MovieBox/TMDB results in the recommendation service. On
 * Vercel the memory lives inside one function instance - it is not shared
 * across instances or deployments - so the cache is best-effort by design.
 */

export interface TtlCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export interface TtlCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 500;

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export function createTtlCache(options: TtlCacheOptions = {}): TtlCache {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? DEFAULT_MAX_ENTRIES));
  const now = options.now ?? Date.now;
  // Map insertion order doubles as recency order: the first key is the oldest.
  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<unknown>>();

  function read(key: string): CacheEntry | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() >= entry.expiresAt) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  }

  return {
    get<T>(key: string): T | undefined {
      return read(key)?.value as T | undefined;
    },

    set<T>(key: string, value: T): void {
      // Delete before set so a re-set key moves to the newest position.
      entries.delete(key);
      entries.set(key, { value, expiresAt: now() + ttlMs });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
    },

    singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const existing = inFlight.get(key);
      if (existing) return existing as Promise<T>;
      // The async wrapper keeps a synchronous throw from escaping before the
      // in-flight entry exists, and finally always clears it (success or not).
      const flight = (async () => fn())().finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, flight);
      return flight;
    },
  };
}
