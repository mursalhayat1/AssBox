/**
 * MovieBox-powered recommendation assembly for AssBox.
 *
 * MovieBox decides what is recommended; TMDB only resolves each MovieBox item
 * to display metadata (title, year, poster, overview, rating) and a detail
 * route. Items are kept in MovieBox order, ambiguous TMDB matches are dropped
 * rather than guessed, and results are deduped across sections (first section
 * wins) and excluded against the user's library.
 *
 * Upstream calls run sequentially for a request and are cached in a bounded TTL
 * cache with single-flight, so concurrent identical requests share one chain.
 */

import { createTtlCache, type TtlCache } from './cache.js';
import type { MovieboxClient, MovieboxItem } from './moviebox.js';
import {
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
  /** Unique per row, e.g. `favorite-<tmdbId>` for a For You favorite row. */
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

export interface RecommendationServiceDeps {
  moviebox: Pick<MovieboxClient, 'search' | 'recommend'>;
  tmdb: { searchTmdb: typeof searchTmdb; getTmdbTitle: typeof getTmdbTitle };
  cache?: TtlCache;
}

const SECTION_LIMIT = 12;
const MAX_RECOMMEND_PAGES = 2;
/** One Recommend page of 24 is enough to fill a favorite row after TMDB mapping. */
const FAVORITE_RECOMMEND_PER_PAGE = 24;
/**
 * For You builds one row per favorite, and every row costs several sequential
 * upstream calls (seed search, Recommend, then a TMDB search per item), each
 * bounded by an 8s timeout. Processing at most 8 favorites per request keeps
 * the function under its maxDuration; favorites beyond that are ignored for
 * now.
 */
const MAX_FOR_YOU_FAVORITES = 8;

/** Shared per-request state: library exclusions plus cross-section dedupe. */
interface AssemblyContext {
  excluded: Set<string>;
  seen: Set<string>;
}

function idKey(mediaType: TmdbMediaType, tmdbId: number): string {
  return `${mediaType}:${tmdbId}`;
}

function subjectTypeFor(mediaType: TmdbMediaType): number {
  return mediaType === 'movie' ? 1 : 2;
}

function mediaTypeFor(subjectType: number): TmdbMediaType | null {
  if (subjectType === 1) return 'movie';
  if (subjectType === 2) return 'tv';
  return null;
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

function comparableTitle(title: string): string {
  return normalizeTitle(stripBracketedSuffix(title));
}

/**
 * Picks the MovieBox search hit for a seed. Title equality and the same media
 * kind come first; a year within one year disambiguates remakes, and anything
 * still ambiguous yields null instead of the wrong subject.
 */
function pickMovieboxItem(
  items: MovieboxItem[],
  want: { mediaType: TmdbMediaType; year?: number },
  title: string,
): MovieboxItem | null {
  const subjectType = subjectTypeFor(want.mediaType);
  const pool = items.filter((item) => item.subjectType === subjectType);
  if (pool.length === 0) return null;

  const wanted = normalizeTitle(title);
  const exact = pool.filter((item) => normalizeTitle(item.title) === wanted);
  const matches =
    exact.length > 0 ? exact : pool.filter((item) => comparableTitle(item.title) === comparableTitle(title));
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const year = want.year;
  const viable = matches.filter(
    (item) => year === undefined || item.year === undefined || Math.abs(item.year - year) <= 1,
  );
  if (viable.length === 1) return viable[0];
  if (year !== undefined) {
    const exactYear = viable.filter((item) => item.year === year);
    if (exactYear.length === 1) return exactYear[0];
  }
  return null;
}

export function createRecommendationService(deps: RecommendationServiceDeps): RecommendationService {
  const cache = deps.cache ?? createTtlCache();

  /** TMDB search shared across sections and requests; key per the design. */
  async function searchTmdbCached(title: string): Promise<TmdbCandidate[]> {
    const key = `tmdb:${normalizeTitle(title)}`;
    const hit = cache.get<TmdbCandidate[]>(key);
    if (hit !== undefined) return hit;
    const result = await cache.singleFlight(key, () => deps.tmdb.searchTmdb(title));
    cache.set(key, result);
    return result;
  }

  /** Maps MovieBox items to TMDB candidates in order, dropping anything unsafe. */
  async function mapItems(items: MovieboxItem[], context: AssemblyContext): Promise<TmdbCandidate[]> {
    const mapped: TmdbCandidate[] = [];
    for (const item of items) {
      if (mapped.length >= SECTION_LIMIT) break;
      const mediaType = mediaTypeFor(item.subjectType);
      if (!mediaType) continue;

      const title = stripBracketedSuffix(item.title);
      const candidates = await searchTmdbCached(title);
      const match = pickUnambiguousMatch(candidates, { title, year: item.year, mediaType });
      if (!match) continue;

      const key = idKey(match.mediaType, match.id);
      if (context.excluded.has(key) || context.seen.has(key)) continue;
      context.seen.add(key);
      mapped.push(match);
    }
    return mapped;
  }

  /** Resolves a seed's title and year, falling back to TMDB when the seed has no title. */
  async function resolveSeed(seed: RecommendationSeed): Promise<{ title: string; year?: number } | null> {
    let title = seed.title?.trim() ?? '';
    let year = seed.year;
    if (!title) {
      const display = await deps.tmdb.getTmdbTitle(seed.tmdbId, seed.mediaType);
      if (!display) return null;
      title = display.title.trim();
      year ??= display.year;
    }
    if (!title) return null;
    return { title, year };
  }

  /** Finds the MovieBox subject for a resolved seed, or null when it is ambiguous. */
  async function findMovieboxSubject(
    seed: RecommendationSeed,
    resolved: { title: string; year?: number },
  ): Promise<MovieboxItem | null> {
    const searchResults = await deps.moviebox.search(resolved.title, {
      subjectType: subjectTypeFor(seed.mediaType),
    });
    return pickMovieboxItem(searchResults, { mediaType: seed.mediaType, year: resolved.year }, resolved.title);
  }

  /** Resolves a seed to a MovieBox subject, then maps its Recommend items. */
  async function collectForSeed(seed: RecommendationSeed, context: AssemblyContext): Promise<TmdbCandidate[]> {
    const resolved = await resolveSeed(seed);
    if (!resolved) return [];
    const item = await findMovieboxSubject(seed, resolved);
    if (!item) return [];

    const collected: TmdbCandidate[] = [];
    for (let page = 1; page <= MAX_RECOMMEND_PAGES; page += 1) {
      const recommendations = await deps.moviebox.recommend(item.subjectId, { page });
      collected.push(...(await mapItems(recommendations, context)));
      if (collected.length >= SECTION_LIMIT || recommendations.length === 0) break;
    }
    return collected.slice(0, SECTION_LIMIT);
  }

  /**
   * Builds one favorite row: a single Recommend page of 24 items, mapped with
   * the same TMDB resolution, cross-row dedupe and library exclusions as every
   * other section. Returns null when the seed cannot be resolved.
   */
  async function collectForFavorite(
    seed: RecommendationSeed,
    context: AssemblyContext,
  ): Promise<{ title: string; items: TmdbCandidate[] } | null> {
    const resolved = await resolveSeed(seed);
    if (!resolved) return null;
    const item = await findMovieboxSubject(seed, resolved);
    if (!item) return null;

    const recommendations = await deps.moviebox.recommend(item.subjectId, {
      page: 1,
      perPage: FAVORITE_RECOMMEND_PER_PAGE,
    });
    return { title: resolved.title, items: await mapItems(recommendations, context) };
  }

  return {
    async forYou(data: ForYouUserData): Promise<RecommendationSection[]> {
      const context: AssemblyContext = {
        excluded: new Set(data.excludeTmdbIds),
        seen: new Set(),
      };

      // One row per favorite, in the user's order, capped per request.
      const sections: RecommendationSection[] = [];
      let firstError: unknown;
      for (const favorite of data.favorites.slice(0, MAX_FOR_YOU_FAVORITES)) {
        try {
          const row = await collectForFavorite(favorite, context);
          if (row && row.items.length > 0) {
            sections.push({
              id: `favorite-${favorite.tmdbId}`,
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
        const items = await collectForSeed({ tmdbId, mediaType }, context);
        cache.set(key, items);
        return items;
      });
    },
  };
}
