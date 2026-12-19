/**
 * Sliding-window, per-key rate limiter for the public recommendations endpoint.
 *
 * State is in-memory and per process: on Vercel it guards one function
 * instance at a time and is a modest abuse limit, not a hard quota. Keys are
 * pruned as they expire and the map is swept once it grows past a bound, so
 * client-supplied keys cannot grow memory without limit.
 */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  now?: () => number;
}

/** Upper bound on tracked keys before expired entries are swept. */
const MAX_TRACKED_KEYS = 10_000;

export function createRateLimiter(options: RateLimiterOptions): (key: string) => RateLimitResult {
  const windowMs = Math.max(1, Math.trunc(options.windowMs));
  const max = Math.max(1, Math.trunc(options.max));
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();

  function alive(timestamps: number[], current: number): number[] {
    return timestamps.filter((timestamp) => current - timestamp < windowMs);
  }

  function dropExpired(current: number): void {
    for (const [key, timestamps] of hits) {
      const remaining = alive(timestamps, current);
      if (remaining.length === 0) hits.delete(key);
      else if (remaining.length !== timestamps.length) hits.set(key, remaining);
    }
  }

  return (key: string): RateLimitResult => {
    const current = now();
    if (!hits.has(key) && hits.size >= MAX_TRACKED_KEYS) dropExpired(current);

    const timestamps = alive(hits.get(key) ?? [], current);
    if (timestamps.length >= max) {
      hits.set(key, timestamps);
      const oldest = timestamps[0] ?? current;
      return { allowed: false, retryAfterMs: Math.max(1, oldest + windowMs - current) };
    }

    timestamps.push(current);
    hits.set(key, timestamps);
    return { allowed: true, retryAfterMs: 0 };
  };
}
