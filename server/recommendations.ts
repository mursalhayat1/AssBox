/**
 * Trakt-powered recommendation assembly for AssBox.
 *
 * Trakt decides what is recommended (the related titles of a seed); TMDB only
 * resolves each Trakt item to display metadata (title, year) and a detail
 * route. Items are kept in Trakt order, ambiguous TMDB matches are dropped
 * rather than guessed, and results are deduped across sections (first section
 * wins) and excluded against the user's library.
 *
 * Upstream calls are cached in a bounded TTL cache with single-flight, so
 * concurrent identical requests share one chain.
 */

import { createTtlCache, type TtlCache } from './cache.js';
import type { TraktTitleItem } from './trakt.js';
import {
  getTmdbDetails,
  getTmdbTitle,
  normalizeTitle,
  pickUnambiguousMatch,
  searchTmdb,
  type TmdbCandidate,
  type TmdbMediaType,
} from './tmdb.js';

export interface RecommendationSeed {
  tmdbId: number;
  mediaType: TmdbMediaType;
  title?: string;
  year?: number;
}

export interface RecommendationSection {
  /** Unique per row, e.g. `favorite-movie-<tmdbId>` for a For You favorite row. */
  id: string;
  title: string;
  items: TmdbCandidate[];
}

export interface ForYouUserData {
  favorites: RecommendationSeed[];
  rated: RecommendationSeed[];
  recentlyWatched: RecommendationSeed[];
  watched: RecommendationSeed[];
  excludeTmdbIds: string[];
}

export interface RecommendationService {
  forYou(data: ForYouUserData): Promise<RecommendationSection[]>;
  similar(tmdbId: number, mediaType: TmdbMediaType): Promise<TmdbCandidate[]>;
}

/** The Trakt calls the service needs; injected so tests can fake upstream. */
export interface RecommendationTraktSource {
  findTraktId(tmdbId: number, mediaType: TmdbMediaType): Promise<number | null>;
  relatedTitles(traktId: number, mediaType: TmdbMediaType, limit: number): Promise<TraktTitleItem[]>;
}

export interface RecommendationServiceDeps {
  trakt: RecommendationTraktSource;
  tmdb: {
    searchTmdb: typeof searchTmdb;
    getTmdbTitle: typeof getTmdbTitle;
    getTmdbDetails: typeof getTmdbDetails;
  };
  cache?: TtlCache;
  /** Clock for the For You time budget; injected by tests. */
  now?: () => number;
}

const SECTION_LIMIT = 12;
/** One related page of 24 is enough to fill a 12-item row after TMDB mapping. */
const RELATED_LIMIT = 24;
/**
 * For You builds one row per favorite, and every row costs several upstream
 * calls (Trakt id resolution, related titles, then a TMDB lookup per item),
 * each bounded by an 8s timeout. The function has a 60s maxDuration, so work is
 * time-boxed instead of favorite-capped: once this budget is spent no new
 * favorite row is started and the rows completed so far are returned.
 */
const FOR_YOU_TIME_BUDGET_MS = 45_000;
/** TMDB resolutions in flight while mapping one row; commits stay in order. */
const MAP_CONCURRENCY = 4;

/** Shared per-request state: library exclusions plus cross-section dedupe. */
interface AssemblyContext {
  excluded: Set<string>;
  seen: Set<string>;
}

function idKey(mediaType: TmdbMediaType, tmdbId: number): string {
  return `${mediaType}:${tmdbId}`;
}

/**
 * Drops a trailing bracketed suffix such as "[Hindi]" or "(Dubbed)" so a
 * language-tagged upstream title still matches its plain title. A title that is
 * only a bracketed group is left untouched.
 */
function stripBracketedSuffix(title: string): string {
  const stripped = title
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s*\[[^\]]*\]\s*$/, '')
    .trim();
  return stripped || title.trim();
}

export function createRecommendationService(deps: RecommendationServiceDeps): RecommendationService {
  const cache = deps.cache ?? createTtlCache();
  const now = deps.now ?? Date.now;

  /** TMDB search shared across sections and requests; key per the design. */
  async function searchTmdbCached(title: string): Promise<TmdbCandidate[]> {
    const key = `tmdb:${normalizeTitle(title)}`;
    const hit = cache.get<TmdbCandidate[]>(key);
    if (hit !== undefined) return hit;
    const result = await cache.singleFlight(key, () => deps.tmdb.searchTmdb(title));
    cache.set(key, result);
    return result;
  }

  /** Resolves a seed to its Trakt id once per cache window. */
  async function findTraktIdCached(seed: RecommendationSeed): Promise<number | null> {
    const key = `trakt:${seed.mediaType}:${seed.tmdbId}`;
    const hit = cache.get<number | null>(key);
    if (hit !== undefined) return hit;
    return cache.singleFlight(key, async () => {
      const traktId = await deps.trakt.findTraktId(seed.tmdbId, seed.mediaType);
      cache.set(key, traktId);
      return traktId;
    });
  }

  /**
   * Resolves one related Trakt item to a TMDB candidate, or null when it cannot
   * be resolved safely. A TMDB id is trusted directly (full display details);
   * without one the title is searched and must match unambiguously.
   */
  async function resolveRelatedCandidate(
    item: TraktTitleItem,
    mediaType: TmdbMediaType,
  ): Promise<TmdbCandidate | null> {
    const tmdbId = item.ids.tmdb;
    if (tmdbId !== undefined) return deps.tmdb.getTmdbDetails(tmdbId, mediaType);

    const title = stripBracketedSuffix(item.title);
    if (!title) return null;
    return pickUnambiguousMatch(await searchTmdbCached(title), { title, year: item.year, mediaType });
  }

  /**
   * Claims a resolved candidate for the current row unless it is excluded or
   * already used. Committing in Trakt order keeps the first occurrence.
   */
  function claimRelatedCandidate(
    candidate: TmdbCandidate | null,
    context: AssemblyContext,
  ): TmdbCandidate | null {
    if (!candidate) return null;
    const key = idKey(candidate.mediaType, candidate.id);
    if (context.excluded.has(key) || context.seen.has(key)) return null;
    context.seen.add(key);
    return candidate;
  }

  /**
   * Maps Trakt related items to TMDB candidates in order, dropping anything
   * unsafe. A small pool resolves items ahead of the commit point, but results
   * are committed strictly in Trakt order and an item is only resolved while
   * the row could still need it, so output, upstream calls and failures match
   * a sequential pass.
   */
  async function mapRelatedItems(
    items: TraktTitleItem[],
    mediaType: TmdbMediaType,
    context: AssemblyContext,
  ): Promise<TmdbCandidate[]> {
    const mapped: TmdbCandidate[] = [];
    const pending: Array<Promise<TmdbCandidate | null>> = [];
    let next = 0;

    function startNext(): void {
      if (next >= items.length || mapped.length + pending.length >= SECTION_LIMIT) return;
      const promise = resolveRelatedCandidate(items[next], mediaType);
      // Rejections surface when the item is awaited; mark them handled now so
      // a failing read-ahead is never an unhandled rejection.
      void promise.catch(() => {});
      pending.push(promise);
      next += 1;
    }

    for (let started = 0; started < MAP_CONCURRENCY; started += 1) startNext();
    while (pending.length > 0) {
      const candidate = claimRelatedCandidate((await pending.shift()) ?? null, context);
      if (candidate) mapped.push(candidate);
      if (mapped.length >= SECTION_LIMIT) break;
      startNext();
    }
    return mapped;
  }

  /** Trakt id for a seed, then its related titles mapped to TMDB candidates. */
  async function collectRelated(seed: RecommendationSeed, context: AssemblyContext): Promise<TmdbCandidate[]> {
    const traktId = await findTraktIdCached(seed);
    if (traktId === null) return [];
    const related = await deps.trakt.relatedTitles(traktId, seed.mediaType, RELATED_LIMIT);
    return mapRelatedItems(related, seed.mediaType, context);
  }

  /** Resolves a seed's title, falling back to TMDB when the seed has no title. */
  async function resolveSeedTitle(seed: RecommendationSeed): Promise<string | null> {
    const title = seed.title?.trim();
    if (title) return title;
    const display = await deps.tmdb.getTmdbTitle(seed.tmdbId, seed.mediaType);
    return display?.title.trim() || null;
  }

  /**
   * Builds one favorite row, or null when the seed title or its related titles
   * resolve to nothing.
   */
  async function collectForFavorite(
    seed: RecommendationSeed,
    context: AssemblyContext,
  ): Promise<{ title: string; items: TmdbCandidate[] } | null> {
    const title = await resolveSeedTitle(seed);
    if (!title) return null;
    const items = await collectRelated(seed, context);
    return { title, items };
  }

  return {
    async forYou(data: ForYouUserData): Promise<RecommendationSection[]> {
      const context: AssemblyContext = {
        excluded: new Set(data.excludeTmdbIds),
        seen: new Set(),
      };

      // One row per favorite, in the user's order, until the time budget is spent.
      const startedAt = now();
      const sections: RecommendationSection[] = [];
      let firstError: unknown;
      for (const favorite of data.favorites) {
        if (now() - startedAt >= FOR_YOU_TIME_BUDGET_MS) break;
        try {
          const row = await collectForFavorite(favorite, context);
          if (row && row.items.length > 0) {
            sections.push({
              id: `favorite-${favorite.mediaType}-${favorite.tmdbId}`,
              title: `Because You Loved "${row.title}"`,
              items: row.items,
            });
          }
        } catch (error) {
          // One failing favorite must not take the remaining rows down.
          firstError ??= error;
        }
      }
      // Nothing rendered at all: report the upstream failure instead of pretending
      // the user has no recommendations.
      if (sections.length === 0 && firstError !== undefined) throw firstError;
      return sections;
    },

    async similar(tmdbId: number, mediaType: TmdbMediaType): Promise<TmdbCandidate[]> {
      const key = `similar:${mediaType}:${tmdbId}`;
      const hit = cache.get<TmdbCandidate[]>(key);
      if (hit !== undefined) return hit;
      return cache.singleFlight(key, async () => {
        const context: AssemblyContext = {
          excluded: new Set([idKey(mediaType, tmdbId)]),
          seen: new Set(),
        };
        const items = await collectRelated({ tmdbId, mediaType }, context);
        cache.set(key, items);
        return items;
      });
    },
  };
}
