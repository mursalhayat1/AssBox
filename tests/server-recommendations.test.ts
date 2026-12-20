import { describe, expect, it } from 'vitest';
import {
  createRecommendationService,
  type ForYouUserData,
  type RecommendationSeed,
} from '../server/recommendations';
import type { TmdbCandidate, TmdbMediaType } from '../server/tmdb';
import type { TraktIds, TraktTitleItem } from '../server/trakt';

function tmdbCandidate(overrides: Partial<TmdbCandidate> & { id: number; title: string }): TmdbCandidate {
  return { mediaType: 'movie', ...overrides };
}

function seed(overrides: Partial<RecommendationSeed> & { tmdbId: number }): RecommendationSeed {
  return { mediaType: 'movie', title: `Seed ${overrides.tmdbId}`, ...overrides };
}

function userData(overrides: Partial<ForYouUserData> = {}): ForYouUserData {
  return { favorites: [], rated: [], recentlyWatched: [], watched: [], excludeTmdbIds: [], ...overrides };
}

function traktItem(ids: TraktIds, overrides: Partial<TraktTitleItem> = {}): TraktTitleItem {
  return { ids, title: `Title ${ids.trakt}`, ...overrides };
}

interface FindTraktIdCall {
  tmdbId: number;
  mediaType: TmdbMediaType;
}

interface RelatedTitlesCall {
  traktId: number;
  mediaType: TmdbMediaType;
  limit: number;
}

interface FakeTraktConfig {
  find?: (tmdbId: number, mediaType: TmdbMediaType) => number | null;
  related?: (traktId: number, mediaType: TmdbMediaType, limit: number) => TraktTitleItem[];
}

function fakeTrakt(config: FakeTraktConfig = {}) {
  const findCalls: FindTraktIdCall[] = [];
  const relatedCalls: RelatedTitlesCall[] = [];

  const trakt = {
    async findTraktId(tmdbId: number, mediaType: TmdbMediaType): Promise<number | null> {
      findCalls.push({ tmdbId, mediaType });
      return config.find ? config.find(tmdbId, mediaType) : tmdbId;
    },
    async relatedTitles(traktId: number, mediaType: TmdbMediaType, limit: number): Promise<TraktTitleItem[]> {
      relatedCalls.push({ traktId, mediaType, limit });
      return config.related ? config.related(traktId, mediaType, limit) : [];
    },
  };

  return { trakt, findCalls, relatedCalls };
}

interface FakeTmdbConfig {
  search?: (query: string) => TmdbCandidate[];
  /** Keyed by `${mediaType}:${tmdbId}`; null simulates a deleted title for getTmdbTitle. */
  titles?: Record<string, { title: string; year?: number } | null>;
  /** Keyed by `${mediaType}:${tmdbId}`; null simulates a deleted title for getTmdbDetails. */
  details?: Record<string, TmdbCandidate | null>;
}

function fakeTmdb(config: FakeTmdbConfig = {}) {
  const searchCalls: string[] = [];
  const titleCalls: Array<{ tmdbId: number; mediaType: TmdbMediaType }> = [];
  const detailsCalls: Array<{ tmdbId: number; mediaType: TmdbMediaType }> = [];
  const idsByName = new Map<string, number>();
  let nextId = 1;

  // Default: every query has exactly one same-title movie candidate with a stable id.
  function defaultSearch(query: string): TmdbCandidate[] {
    if (!idsByName.has(query)) idsByName.set(query, nextId);
    nextId += 1;
    return [tmdbCandidate({ id: idsByName.get(query) ?? 0, title: query })];
  }

  const tmdb = {
    async searchTmdb(query: string): Promise<TmdbCandidate[]> {
      searchCalls.push(query);
      return (config.search ?? defaultSearch)(query);
    },
    async getTmdbTitle(tmdbId: number, mediaType: TmdbMediaType) {
      titleCalls.push({ tmdbId, mediaType });
      const key = `${mediaType}:${tmdbId}`;
      const titles = config.titles ?? {};
      if (key in titles) return titles[key];
      return { title: `Title ${tmdbId}` };
    },
    async getTmdbDetails(tmdbId: number, mediaType: TmdbMediaType): Promise<TmdbCandidate | null> {
      detailsCalls.push({ tmdbId, mediaType });
      const key = `${mediaType}:${tmdbId}`;
      const details = config.details ?? {};
      if (key in details) return details[key];
      return tmdbCandidate({ id: tmdbId, mediaType, title: `Title ${tmdbId}` });
    },
  };

  return { tmdb, searchCalls, titleCalls, detailsCalls };
}

function createService(
  options: { trakt?: FakeTraktConfig; tmdb?: FakeTmdbConfig; now?: () => number } = {},
) {
  const trakt = fakeTrakt(options.trakt);
  const tmdb = fakeTmdb(options.tmdb);
  const service = createRecommendationService({ trakt: trakt.trakt, tmdb: tmdb.tmdb, now: options.now });
  return { service, trakt, tmdb };
}

describe('forYou', () => {
  it('builds one row per favorite, in order, labeled with the favorite title', async () => {
    const { service, trakt, tmdb } = createService({
      trakt: { related: (traktId) => [traktItem({ trakt: traktId, tmdb: traktId + 100 })] },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Inception' }), seed({ tmdbId: 2, title: 'Heat' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-1', 'favorite-movie-2']);
    expect(sections.map((section) => section.title)).toEqual([
      'Because You Loved "Inception"',
      'Because You Loved "Heat"',
    ]);
    expect(sections.map((section) => section.items.map((item) => item.id))).toEqual([[101], [102]]);
    expect(trakt.findCalls).toEqual([
      { tmdbId: 1, mediaType: 'movie' },
      { tmdbId: 2, mediaType: 'movie' },
    ]);
    expect(tmdb.detailsCalls).toEqual([
      { tmdbId: 101, mediaType: 'movie' },
      { tmdbId: 102, mediaType: 'movie' },
    ]);
  });

  it('keeps movie and tv rows for the same TMDB id distinct', async () => {
    const { service } = createService({
      trakt: { related: (traktId) => [traktItem({ trakt: traktId + 10, tmdb: traktId + 100 })] },
    });

    const sections = await service.forYou(
      userData({
        favorites: [
          seed({ tmdbId: 1, mediaType: 'movie', title: 'Movie' }),
          seed({ tmdbId: 1, mediaType: 'tv', title: 'Show' }),
        ],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-1', 'favorite-tv-1']);
  });

  it('preserves Trakt ordering within a row', async () => {
    const { service } = createService({
      trakt: {
        related: () => [
          traktItem({ trakt: 1, tmdb: 3 }),
          traktItem({ trakt: 2, tmdb: 1 }),
          traktItem({ trakt: 3, tmdb: 2 }),
        ],
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections).toHaveLength(1);
    expect(sections[0].id).toBe('favorite-movie-1');
    expect(sections[0].items.map((item) => item.id)).toEqual([3, 1, 2]);
  });

  it('resolves full display metadata from ids.tmdb without searching by title', async () => {
    const fightClub = tmdbCandidate({
      id: 550,
      mediaType: 'movie',
      title: 'Fight Club',
      year: 1999,
      posterPath: '/fight-club.jpg',
      overview: 'An insomniac office worker forms an underground fight club.',
      voteAverage: 8.4,
    });
    const { service, tmdb } = createService({
      trakt: { related: () => [traktItem({ trakt: 1, tmdb: 550 }, { title: 'Fight Club', year: 1999 })] },
      tmdb: { details: { 'movie:550': fightClub } },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(tmdb.detailsCalls).toEqual([{ tmdbId: 550, mediaType: 'movie' }]);
    expect(tmdb.titleCalls).toEqual([]);
    expect(tmdb.searchCalls).toEqual([]);
    expect(sections[0].items).toEqual([fightClub]);
  });

  it('drops related items whose TMDB id no longer resolves', async () => {
    const { service } = createService({
      trakt: {
        related: () => [traktItem({ trakt: 1, tmdb: 999 }), traktItem({ trakt: 2, tmdb: 1000 })],
      },
      tmdb: { details: { 'movie:999': null } },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections[0].items.map((item) => item.id)).toEqual([1000]);
  });

  it('falls back to the normalized title search when ids.tmdb is missing, rejecting ambiguity', async () => {
    const { service, tmdb } = createService({
      trakt: {
        related: () => [
          traktItem({ trakt: 1 }, { title: 'Dune', year: 2010 }),
          traktItem({ trakt: 2 }, { title: 'Unfindable' }),
          traktItem({ trakt: 3 }, { title: 'Heat', year: 1995 }),
        ],
      },
      tmdb: {
        search: (query) => {
          if (query === 'Dune') {
            return [
              tmdbCandidate({ id: 1, title: 'Dune', year: 2009 }),
              tmdbCandidate({ id: 2, title: 'Dune', year: 2011 }),
            ];
          }
          if (query === 'Heat') return [tmdbCandidate({ id: 3, title: 'Heat', year: 1995 })];
          return [];
        },
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(tmdb.searchCalls).toEqual(['Dune', 'Unfindable', 'Heat']);
    expect(sections[0].items.map((item) => item.id)).toEqual([3]);
  });

  it('excludes library ids and keeps a duplicate only in the first row', async () => {
    const related: Record<number, TraktTitleItem[]> = {
      1: [traktItem({ trakt: 1, tmdb: 10 }), traktItem({ trakt: 2, tmdb: 11 }), traktItem({ trakt: 3, tmdb: 12 })],
      2: [traktItem({ trakt: 4, tmdb: 10 }), traktItem({ trakt: 5, tmdb: 13 })],
    };
    const { service } = createService({ trakt: { related: (traktId) => related[traktId] ?? [] } });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'A' }), seed({ tmdbId: 2, title: 'B' })],
        excludeTmdbIds: ['movie:11'],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-1', 'favorite-movie-2']);
    expect(sections[0].items.map((item) => item.id)).toEqual([10, 12]);
    expect(sections[1].items.map((item) => item.id)).toEqual([13]);
  });

  it('caps a row at 12 items and requests one related page of 24', async () => {
    const many = Array.from({ length: 15 }, (_, index) => traktItem({ trakt: index + 1, tmdb: 100 + index }));
    const { service, trakt } = createService({ trakt: { related: () => many } });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections[0].items).toHaveLength(12);
    expect(trakt.relatedCalls).toEqual([{ traktId: 1, mediaType: 'movie', limit: 24 }]);
  });

  it('skips favorites that yield no recommendations', async () => {
    const { service } = createService({
      trakt: {
        related: (traktId) => (traktId === 2 ? [traktItem({ trakt: 20, tmdb: 200 })] : []),
      },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Empty' }), seed({ tmdbId: 2, title: 'Full' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-2']);
    expect(sections[0].title).toBe('Because You Loved "Full"');
  });

  it('returns no rows when the user has no favorites', async () => {
    const { service, trakt } = createService();

    await expect(
      service.forYou(
        userData({
          rated: [seed({ tmdbId: 1 })],
          recentlyWatched: [seed({ tmdbId: 2 })],
          watched: [seed({ tmdbId: 3 })],
        }),
      ),
    ).resolves.toEqual([]);
    expect(trakt.findCalls).toEqual([]);
    expect(trakt.relatedCalls).toEqual([]);
  });

  it('builds a row for every favorite, not just the 8 most recent', async () => {
    const { service, trakt } = createService({
      trakt: { related: (traktId) => [traktItem({ trakt: traktId * 10, tmdb: traktId * 10 })] },
    });

    const favorites = Array.from({ length: 10 }, (_, index) =>
      seed({ tmdbId: index + 1, title: `Favorite ${index}` }),
    );
    const sections = await service.forYou(userData({ favorites }));

    expect(sections).toHaveLength(10);
    expect(sections.map((section) => section.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `favorite-movie-${index + 1}`),
    );
    expect(trakt.findCalls.map((call) => call.tmdbId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('stops starting new favorite rows once the time budget is spent, keeping finished rows', async () => {
    let clock = 0;
    const { service, trakt } = createService({
      now: () => clock,
      trakt: {
        related: (traktId) => {
          clock += 46_000; // the first row alone outlives the 45s budget
          return [traktItem({ trakt: traktId * 10, tmdb: traktId * 10 })];
        },
      },
    });

    const favorites = Array.from({ length: 10 }, (_, index) =>
      seed({ tmdbId: index + 1, title: `Favorite ${index}` }),
    );
    const sections = await service.forYou(userData({ favorites }));

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-1']);
    expect(trakt.findCalls.map((call) => call.tmdbId)).toEqual([1]);
  });

  it('passes each seed media type to Trakt', async () => {
    const { service, trakt } = createService();

    await service.forYou(
      userData({
        favorites: [
          seed({ tmdbId: 1, mediaType: 'movie', title: 'Movie Seed' }),
          seed({ tmdbId: 2, mediaType: 'tv', title: 'TV Seed' }),
        ],
      }),
    );

    expect(trakt.findCalls).toEqual([
      { tmdbId: 1, mediaType: 'movie' },
      { tmdbId: 2, mediaType: 'tv' },
    ]);
  });

  it('falls back to getTmdbTitle when a favorite has no title', async () => {
    const { service, tmdb } = createService({
      tmdb: { titles: { 'movie:550': { title: 'Fight Club', year: 1999 } } },
      trakt: { related: () => [traktItem({ trakt: 1, tmdb: 551 })] },
    });

    const sections = await service.forYou(userData({ favorites: [{ tmdbId: 550, mediaType: 'movie' }] }));

    expect(tmdb.titleCalls[0]).toEqual({ tmdbId: 550, mediaType: 'movie' });
    expect(sections[0].title).toBe('Because You Loved "Fight Club"');
  });

  it('returns no row when the seed is not on Trakt', async () => {
    const { service } = createService({ trakt: { find: () => null } });

    await expect(
      service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] })),
    ).resolves.toEqual([]);
  });

  it('rejects when the only favorite row fails upstream', async () => {
    const { service } = createService({
      trakt: {
        related: () => {
          throw new Error('upstream down');
        },
      },
    });

    await expect(service.forYou(userData({ favorites: [seed({ tmdbId: 1 })] }))).rejects.toThrow('upstream down');
  });

  it('keeps other rows when one favorite fails upstream', async () => {
    const { service } = createService({
      trakt: {
        related: (traktId) => {
          if (traktId === 1) throw new Error('upstream down');
          return [traktItem({ trakt: 20, tmdb: 200 })];
        },
      },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Broken' }), seed({ tmdbId: 2, title: 'Working' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-movie-2']);
  });
});

describe('similar', () => {
  it('maps related titles of the seed media type', async () => {
    const breakingBad = tmdbCandidate({ id: 1400, mediaType: 'tv', title: 'Breaking Bad', year: 2008 });
    const { service, trakt, tmdb } = createService({
      trakt: { related: () => [traktItem({ trakt: 1, tmdb: 1400 }, { title: 'Breaking Bad' })] },
      tmdb: { details: { 'tv:1400': breakingBad } },
    });

    const items = await service.similar(1399, 'tv');

    expect(trakt.findCalls).toEqual([{ tmdbId: 1399, mediaType: 'tv' }]);
    expect(trakt.relatedCalls).toEqual([{ traktId: 1399, mediaType: 'tv', limit: 24 }]);
    expect(tmdb.detailsCalls).toEqual([{ tmdbId: 1400, mediaType: 'tv' }]);
    expect(items).toEqual([breakingBad]);
  });

  it('excludes the seed itself from similar results', async () => {
    const { service } = createService({
      trakt: {
        related: () => [traktItem({ trakt: 1, tmdb: 603 }), traktItem({ trakt: 2, tmdb: 604 })],
      },
    });

    await expect(service.similar(603, 'movie')).resolves.toEqual([
      { id: 604, mediaType: 'movie', title: 'Title 604' },
    ]);
  });

  it('shares one upstream chain between parallel calls for the same title', async () => {
    const many = Array.from({ length: 12 }, (_, index) => traktItem({ trakt: index + 1, tmdb: 100 + index }));
    const { service, trakt, tmdb } = createService({ trakt: { related: () => many } });

    const [first, second] = await Promise.all([service.similar(603, 'movie'), service.similar(603, 'movie')]);

    expect(first).toEqual(second);
    expect(first).toHaveLength(12);
    expect(tmdb.detailsCalls).toHaveLength(12);
    expect(trakt.findCalls).toHaveLength(1);
    expect(trakt.relatedCalls).toHaveLength(1);
  });

  it('serves a repeated similar() call from the cache', async () => {
    const { service, trakt } = createService();

    await service.similar(603, 'movie');
    await service.similar(603, 'movie');

    expect(trakt.findCalls).toHaveLength(1);
    expect(trakt.relatedCalls).toHaveLength(1);
  });
});
