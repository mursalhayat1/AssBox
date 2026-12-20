import { describe, expect, it } from 'vitest';
import type { MovieboxClient, MovieboxItem } from '../server/moviebox';
import {
  createRecommendationService,
  type ForYouUserData,
  type RecommendationSeed,
} from '../server/recommendations';
import type { TmdbCandidate } from '../server/tmdb';

function boxItem(overrides: Partial<MovieboxItem> & { subjectId: string; title: string }): MovieboxItem {
  return { subjectType: 1, ...overrides };
}

function tmdbCandidate(overrides: Partial<TmdbCandidate> & { id: number; title: string }): TmdbCandidate {
  return { mediaType: 'movie', ...overrides };
}

function seed(overrides: Partial<RecommendationSeed> & { tmdbId: number }): RecommendationSeed {
  return { mediaType: 'movie', title: `Seed ${overrides.tmdbId}`, ...overrides };
}

function userData(overrides: Partial<ForYouUserData> = {}): ForYouUserData {
  return { favorites: [], rated: [], recentlyWatched: [], watched: [], excludeTmdbIds: [], ...overrides };
}

interface SearchCall {
  query: string;
  opts?: { subjectType?: number; page?: number; perPage?: number };
}

interface RecommendCall {
  subjectId: string;
  opts?: { page?: number; perPage?: number };
}

interface FakeMovieboxConfig {
  search?: (query: string, opts?: { subjectType?: number; page?: number; perPage?: number }) => MovieboxItem[];
  recommend?: (subjectId: string, opts?: { page?: number; perPage?: number }) => MovieboxItem[];
}

function fakeMoviebox(config: FakeMovieboxConfig = {}) {
  const searchCalls: SearchCall[] = [];
  const recommendCalls: RecommendCall[] = [];

  const client: Pick<MovieboxClient, 'search' | 'recommend'> = {
    async search(query, opts) {
      searchCalls.push({ query, opts });
      return config.search ? config.search(query, opts) : [boxItem({ subjectId: `subject-${query}`, title: query })];
    },
    async recommend(subjectId, opts) {
      recommendCalls.push({ subjectId, opts });
      return config.recommend ? config.recommend(subjectId, opts) : [];
    },
  };

  return { client, searchCalls, recommendCalls };
}

interface FakeTmdbConfig {
  search?: (query: string) => TmdbCandidate[];
  /** Keyed by `${mediaType}:${tmdbId}`; null simulates a deleted title. */
  titles?: Record<string, { title: string; year?: number } | null>;
}

function fakeTmdb(config: FakeTmdbConfig = {}) {
  const searchCalls: string[] = [];
  const titleCalls: Array<{ tmdbId: number; mediaType: 'movie' | 'tv' }> = [];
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
    async getTmdbTitle(tmdbId: number, mediaType: 'movie' | 'tv') {
      titleCalls.push({ tmdbId, mediaType });
      const key = `${mediaType}:${tmdbId}`;
      const titles = config.titles ?? {};
      if (key in titles) return titles[key];
      return { title: `Title ${tmdbId}` };
    },
  };

  return { tmdb, searchCalls, titleCalls };
}

function createService(options: { moviebox?: FakeMovieboxConfig; tmdb?: FakeTmdbConfig } = {}) {
  const moviebox = fakeMoviebox(options.moviebox);
  const tmdb = fakeTmdb(options.tmdb);
  const service = createRecommendationService({ moviebox: moviebox.client, tmdb: tmdb.tmdb });
  return { service, moviebox, tmdb };
}

describe('forYou', () => {
  it('builds one row per favorite, in order, labeled with the favorite title', async () => {
    const { service, moviebox, tmdb } = createService({
      moviebox: {
        recommend: (subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: `${subjectId}-rec`, title: `From ${subjectId}` })] : [],
      },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Inception' }), seed({ tmdbId: 2, title: 'Heat' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-1', 'favorite-2']);
    expect(sections.map((section) => section.title)).toEqual([
      'Because You Loved "Inception"',
      'Because You Loved "Heat"',
    ]);
    expect(sections.map((section) => section.items.map((item) => item.title))).toEqual([
      ['From subject-Inception'],
      ['From subject-Heat'],
    ]);
    expect(moviebox.searchCalls.map((call) => call.query)).toEqual(['Inception', 'Heat']);
    expect(tmdb.titleCalls).toEqual([]);
  });

  it('preserves MovieBox ordering within a row', async () => {
    const { service } = createService({
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1
            ? [
                boxItem({ subjectId: '1', title: 'Zulu' }),
                boxItem({ subjectId: '2', title: 'Alpha' }),
                boxItem({ subjectId: '3', title: 'Mike' }),
              ]
            : [],
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections).toHaveLength(1);
    expect(sections[0].id).toBe('favorite-1');
    expect(sections[0].title).toBe('Because You Loved "Inception"');
    expect(sections[0].items.map((item) => item.title)).toEqual(['Zulu', 'Alpha', 'Mike']);
  });

  it('drops MovieBox items that do not map unambiguously to TMDB', async () => {
    const { service } = createService({
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1
            ? [boxItem({ subjectId: '1', title: 'Dune', year: 2010 }), boxItem({ subjectId: '2', title: 'Unfindable' })]
            : [],
      },
      tmdb: {
        search: (query) =>
          query === 'Dune'
            ? [
                tmdbCandidate({ id: 1, title: 'Dune', year: 2009 }),
                tmdbCandidate({ id: 2, title: 'Dune', year: 2011 }),
              ]
            : [],
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections).toEqual([]);
  });

  it('excludes library ids and keeps a duplicate only in the first row', async () => {
    const ids: Record<string, number> = { Shared: 10, Excluded: 11, 'Only A': 12, 'Only B': 13 };
    const { service } = createService({
      moviebox: {
        recommend: (subjectId, opts) => {
          if (opts?.page !== 1) return [];
          return subjectId === 'subject-A'
            ? [
                boxItem({ subjectId: '1', title: 'Shared' }),
                boxItem({ subjectId: '2', title: 'Excluded' }),
                boxItem({ subjectId: '3', title: 'Only A' }),
              ]
            : [boxItem({ subjectId: '4', title: 'Shared' }), boxItem({ subjectId: '5', title: 'Only B' })];
        },
      },
      tmdb: { search: (query) => [tmdbCandidate({ id: ids[query] ?? 0, title: query })] },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'A' }), seed({ tmdbId: 2, title: 'B' })],
        excludeTmdbIds: ['movie:11'],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-1', 'favorite-2']);
    expect(sections[0].items.map((item) => item.id)).toEqual([10, 12]);
    expect(sections[1].items.map((item) => item.id)).toEqual([13]);
  });

  it('caps a row at 12 items and requests one Recommend page of 24', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      boxItem({ subjectId: String(index), title: `Title ${index}` }),
    );
    const { service, moviebox } = createService({
      moviebox: { recommend: (_subjectId, opts) => (opts?.page === 1 ? many : []) },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(sections[0].items).toHaveLength(12);
    expect(moviebox.recommendCalls).toEqual([
      { subjectId: 'subject-Inception', opts: { page: 1, perPage: 24 } },
    ]);
  });

  it('skips favorites that yield no recommendations', async () => {
    const { service } = createService({
      moviebox: {
        recommend: (subjectId, opts) =>
          opts?.page === 1 && subjectId === 'subject-Full'
            ? [boxItem({ subjectId: '1', title: 'A Result' })]
            : [],
      },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Empty' }), seed({ tmdbId: 2, title: 'Full' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-2']);
    expect(sections[0].title).toBe('Because You Loved "Full"');
  });

  it('returns no rows when the user has no favorites', async () => {
    const { service, moviebox } = createService();

    await expect(
      service.forYou(
        userData({
          rated: [seed({ tmdbId: 1 })],
          recentlyWatched: [seed({ tmdbId: 2 })],
          watched: [seed({ tmdbId: 3 })],
        }),
      ),
    ).resolves.toEqual([]);
    expect(moviebox.searchCalls).toEqual([]);
    expect(moviebox.recommendCalls).toEqual([]);
  });

  it('processes at most 8 favorites per request', async () => {
    const { service, moviebox } = createService({
      moviebox: {
        recommend: (subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: `${subjectId}-rec`, title: `From ${subjectId}` })] : [],
      },
    });

    const favorites = Array.from({ length: 10 }, (_, index) =>
      seed({ tmdbId: index + 1, title: `Favorite ${index}` }),
    );
    const sections = await service.forYou(userData({ favorites }));

    expect(sections).toHaveLength(8);
    expect(sections.map((section) => section.id)).toEqual(
      Array.from({ length: 8 }, (_, index) => `favorite-${index + 1}`),
    );
    expect(moviebox.searchCalls.map((call) => call.query)).toEqual(
      Array.from({ length: 8 }, (_, index) => `Favorite ${index}`),
    );
  });

  it('filters the seed search by media type', async () => {
    const { service, moviebox } = createService({ moviebox: { search: () => [] } });

    await service.forYou(
      userData({
        favorites: [
          seed({ tmdbId: 1, mediaType: 'movie', title: 'Movie Seed' }),
          seed({ tmdbId: 2, mediaType: 'tv', title: 'TV Seed' }),
        ],
      }),
    );

    expect(moviebox.searchCalls.map((call) => call.opts?.subjectType)).toEqual([1, 2]);
  });

  it('falls back to getTmdbTitle when a favorite has no title', async () => {
    const { service, moviebox, tmdb } = createService({
      tmdb: { titles: { 'movie:550': { title: 'Fight Club', year: 1999 } } },
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: '1', title: 'A Result' })] : [],
      },
    });

    const sections = await service.forYou(userData({ favorites: [{ tmdbId: 550, mediaType: 'movie' }] }));

    expect(tmdb.titleCalls).toEqual([{ tmdbId: 550, mediaType: 'movie' }]);
    expect(moviebox.searchCalls[0]?.query).toBe('Fight Club');
    expect(sections[0].title).toBe('Because You Loved "Fight Club"');
  });

  it('drops MovieBox items of non movie/tv subject types without querying TMDB', async () => {
    const { service, tmdb } = createService({
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1
            ? [
                boxItem({ subjectId: '1', title: 'A Music Video', subjectType: 3 }),
                boxItem({ subjectId: '2', title: 'A Real Movie', subjectType: 1 }),
              ]
            : [],
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 1, title: 'Inception' })] }));

    expect(tmdb.searchCalls).toEqual(['A Real Movie']);
    expect(sections[0].items.map((item) => item.title)).toEqual(['A Real Movie']);
  });

  it('matches MovieBox search titles carrying a bracketed language suffix', async () => {
    const { service, moviebox } = createService({
      moviebox: {
        search: (query) => [boxItem({ subjectId: 'subject-inception', title: `${query} [Hindi]` })],
        recommend: (_subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: '1', title: 'Inception [Hindi]' })] : [],
      },
    });

    const sections = await service.forYou(userData({ favorites: [seed({ tmdbId: 27205, title: 'Inception' })] }));

    expect(moviebox.recommendCalls[0]?.subjectId).toBe('subject-inception');
    expect(sections[0]?.items.map((item) => item.title)).toEqual(['Inception']);
  });

  it('rejects when the only favorite row fails upstream', async () => {
    const { service } = createService({
      moviebox: {
        search: () => {
          throw new Error('upstream down');
        },
      },
    });

    await expect(service.forYou(userData({ favorites: [seed({ tmdbId: 1 })] }))).rejects.toThrow(
      'upstream down',
    );
  });

  it('keeps other rows when one favorite fails upstream', async () => {
    const { service } = createService({
      moviebox: {
        search: (query) => {
          if (query === 'Broken') throw new Error('upstream down');
          return [boxItem({ subjectId: `subject-${query}`, title: query })];
        },
        recommend: (_subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: '1', title: 'Working Result' })] : [],
      },
    });

    const sections = await service.forYou(
      userData({
        favorites: [seed({ tmdbId: 1, title: 'Broken' }), seed({ tmdbId: 2, title: 'Working' })],
      }),
    );

    expect(sections.map((section) => section.id)).toEqual(['favorite-2']);
  });
});

describe('similar', () => {
  it('maps only candidates of the MovieBox item media type for a TV seed', async () => {
    const movieCandidate = tmdbCandidate({ id: 27205, mediaType: 'movie', title: 'Inception', year: 2010 });
    const tvCandidate = tmdbCandidate({ id: 999, mediaType: 'tv', title: 'Inception', year: 2010 });

    const { service, moviebox, tmdb } = createService({
      moviebox: {
        search: (query) => [boxItem({ subjectId: 'subject-inception', title: query, subjectType: 2 })],
        recommend: (_subjectId, opts) =>
          opts?.page === 1 ? [boxItem({ subjectId: '1', title: 'Inception', subjectType: 2 })] : [],
      },
      tmdb: {
        search: (query) => (query === 'Inception' ? [movieCandidate, tvCandidate] : []),
        titles: { 'tv:1399': { title: 'Inception' } },
      },
    });

    const items = await service.similar(1399, 'tv');

    expect(moviebox.searchCalls[0]?.opts?.subjectType).toBe(2);
    expect(tmdb.titleCalls).toEqual([{ tmdbId: 1399, mediaType: 'tv' }]);
    expect(items).toEqual([tvCandidate]);
  });

  it('excludes the seed itself from similar results', async () => {
    const self = tmdbCandidate({ id: 603, mediaType: 'movie', title: 'The Matrix', year: 1999 });
    const other = tmdbCandidate({ id: 604, mediaType: 'movie', title: 'The Matrix Reloaded', year: 2003 });
    const { service } = createService({
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1
            ? [
                boxItem({ subjectId: '1', title: 'The Matrix' }),
                boxItem({ subjectId: '2', title: 'The Matrix Reloaded' }),
              ]
            : [],
      },
      tmdb: {
        titles: { 'movie:603': { title: 'The Matrix', year: 1999 } },
        search: (query) =>
          query === 'The Matrix' ? [self] : query === 'The Matrix Reloaded' ? [other] : [],
      },
    });

    await expect(service.similar(603, 'movie')).resolves.toEqual([other]);
  });

  it('shares one upstream chain between parallel calls for the same title', async () => {
    const { service, moviebox, tmdb } = createService({
      moviebox: {
        recommend: (_subjectId, opts) =>
          opts?.page === 1
            ? Array.from({ length: 12 }, (_, index) =>
                boxItem({ subjectId: String(index), title: `Item ${index}` }),
              )
            : [],
      },
    });

    const [first, second] = await Promise.all([service.similar(603, 'movie'), service.similar(603, 'movie')]);

    expect(first).toEqual(second);
    expect(first).toHaveLength(12);
    expect(tmdb.titleCalls).toHaveLength(1);
    expect(moviebox.searchCalls).toHaveLength(1);
    expect(moviebox.recommendCalls).toHaveLength(1);
  });

  it('serves a repeated similar() call from the cache', async () => {
    const { service, moviebox } = createService();

    await service.similar(603, 'movie');
    await service.similar(603, 'movie');

    expect(moviebox.searchCalls).toHaveLength(1);
  });
});
