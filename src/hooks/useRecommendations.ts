/**
 * React hooks for the AssBox recommendations API.
 *
 * Results are cached in memory for five minutes per key (`for-you`,
 * `similar:<mediaType>:<id>`). For You is stale-while-revalidate: a cached
 * entry renders immediately even after it expires, and is refetched in the
 * background and replaced when fresh data arrives. `useForYouRecommendations()
 * .refresh()` clears the entry and refetches with the server cache bypassed.
 * Personalized entries are dropped whenever the signed-in user changes, and
 * mounted hooks clear what they render and refetch. Each hook ignores
 * responses that arrive after it unmounts or after its inputs changed.
 */

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import {
  fetchForYouRecommendations,
  fetchSimilarRecommendations,
  type RecommendationItem,
  type RecommendationSectionData,
} from '@/services/recommendations';

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const FOR_YOU_KEY = 'for-you';

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function similarKey(mediaType: 'movie' | 'tv', tmdbId: number): string {
  return `similar:${mediaType}:${tmdbId}`;
}

function readCache<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) return undefined;
  return entry.data as T;
}

/**
 * Reads a cache entry whether or not it is still fresh. Stale entries are kept
 * so a hook can render them instantly and revalidate in the background.
 */
function readCacheEntry<T>(key: string): { data: T; fresh: boolean } | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  return { data: entry.data as T, fresh: entry.expiresAt > Date.now() };
}

function writeCache(key: string, data: unknown): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(entryKey);
    }
  }
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

// ── Auth-aware cache ─────────────────────────────────────────────────────────
// For You sections are per user. The module cache is dropped whenever the
// signed-in user changes (sign in, sign out, account switch) and mounted hooks
// are notified so they clear what they render and refetch. `authEpoch` lets an
// in-flight request from the previous user detect the switch and discard its
// response instead of caching it for the next user.
type AuthChangeListener = () => void;
const authChangeListeners = new Set<AuthChangeListener>();
let signedInUserId: string | null = null;
let authEpoch = 0;

supabase.auth.onAuthStateChange((event, session) => {
  const userId = session?.user?.id ?? null;
  // The first event only reports the session that already existed at load.
  if (event === 'INITIAL_SESSION') {
    signedInUserId = userId;
    return;
  }
  // Token refreshes and profile updates keep the same user - nothing to drop.
  if (userId === signedInUserId) return;
  signedInUserId = userId;
  authEpoch += 1;
  cache.delete(FOR_YOU_KEY);
  for (const listener of authChangeListeners) listener();
});

/** A For You refetch request: `bypassCache` is set by an explicit refresh. */
interface ForYouRequest {
  id: number;
  bypassCache: boolean;
}

export function useForYouRecommendations(): {
  sections: RecommendationSectionData[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [sections, setSections] = useState<RecommendationSectionData[]>(
    () => readCacheEntry<RecommendationSectionData[]>(FOR_YOU_KEY)?.data ?? [],
  );
  const [loading, setLoading] = useState(
    () => readCacheEntry<RecommendationSectionData[]>(FOR_YOU_KEY) === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<ForYouRequest>({ id: 0, bypassCache: false });

  // The module cache is already cleared when auth changes; drop what is on
  // screen too and refetch for the new user (without bypassing the server
  // cache - the new user has no server entry yet).
  useEffect(() => {
    const listener = () => {
      setSections([]);
      setError(null);
      setLoading(true);
      setRequest((current) => ({ id: current.id + 1, bypassCache: false }));
    };
    authChangeListeners.add(listener);
    return () => {
      authChangeListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    let active = true;
    // An explicit refresh skips the client cache entirely. Otherwise any
    // cached entry (fresh or stale) renders at once; only stale entries
    // revalidate in the background.
    const entry = request.bypassCache
      ? undefined
      : readCacheEntry<RecommendationSectionData[]>(FOR_YOU_KEY);
    if (entry) {
      setSections(entry.data);
      setLoading(false);
      setError(null);
      if (entry.fresh) {
        return () => {
          active = false;
        };
      }
    } else {
      setLoading(true);
      setError(null);
    }

    const epoch = authEpoch;
    fetchForYouRecommendations({ refresh: request.bypassCache })
      .then((data) => {
        // Discard a response that belongs to the previous signed-in user.
        if (!active || epoch !== authEpoch) return;
        writeCache(FOR_YOU_KEY, data);
        setSections(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(errorMessage(err, 'Failed to load recommendations'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [request]);

  const refresh = useCallback(() => {
    cache.delete(FOR_YOU_KEY);
    setRequest((current) => ({ id: current.id + 1, bypassCache: true }));
  }, []);

  return { sections, loading, error, refresh };
}

export function useSimilarRecommendations(
  tmdbId: number,
  mediaType: 'movie' | 'tv',
): {
  items: RecommendationItem[];
  loading: boolean;
  error: string | null;
} {
  const cacheKey = similarKey(mediaType, tmdbId);
  const [items, setItems] = useState<RecommendationItem[]>(
    () => readCache<RecommendationItem[]>(cacheKey) ?? [],
  );
  const [loading, setLoading] = useState(
    () => readCache<RecommendationItem[]>(cacheKey) === undefined,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tmdbId) {
      setItems([]);
      setLoading(false);
      return;
    }

    let active = true;
    const cached = readCache<RecommendationItem[]>(cacheKey);
    if (cached) {
      setItems(cached);
      setLoading(false);
      setError(null);
      return () => {
        active = false;
      };
    }

    // Clear the previous title's items so a new id never shows stale results.
    setItems([]);
    setLoading(true);
    setError(null);
    fetchSimilarRecommendations(tmdbId, mediaType)
      .then((data) => {
        if (!active) return;
        writeCache(cacheKey, data);
        setItems(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(errorMessage(err, 'Failed to load similar titles'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [cacheKey, tmdbId, mediaType]);

  return { items, loading, error };
}
