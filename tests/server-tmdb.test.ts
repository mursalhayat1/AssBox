import { describe, expect, it } from 'vitest';
import {
  getTmdbDetails,
  getTmdbTitle,
  normalizeTitle,
  pickUnambiguousMatch,
  searchTmdb,
  type TmdbCandidate,
} from '../server/tmdb';

interface RecordedFetch {
  fetchImpl: typeof fetch;
  calls: string[];
  signals: Array<AbortSignal | null | undefined>;
}

/** A fetch stub that records URLs/signals and replays queued responses in order. */
function fakeFetch(...responses: Response[]): RecordedFetch {
  const calls: string[] = [];
  const signals: Array<AbortSignal | null | undefined> = [];
  const queue = [...responses];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    signals.push(init?.signal);
    const next = queue.shift();
    if (!next) throw new Error(`Unexpected fetch call: ${url}`);
    return next;
  };
  return { fetchImpl, calls, signals };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const MOVIE_RESULT = {
  id: 27205,
  media_type: 'movie',
  title: 'Inception',
  release_date: '2010-07-15',
  poster_path: '/inception.jpg',
  overview: 'A thief who steals corporate secrets through dream-sharing.',
  vote_average: 8.4,
};

const TV_RESULT = {
  id: 1399,
  media_type: 'tv',
  name: 'Inception',
  first_air_date: '2010-09-01',
};

const PERSON_RESULT = { id: 287, media_type: 'person', name: 'Leonardo DiCaprio' };

describe('normalizeTitle', () => {
  it('ignores case and a leading article', () => {
    expect(normalizeTitle('The Matrix')).toBe(normalizeTitle('matrix'));
    expect(normalizeTitle('The Matrix')).toBe('matrix');
  });

  it('strips accents, including mojibake carried over from upstream titles', () => {
    expect(normalizeTitle('Amélie')).toBe(normalizeTitle('amelie'));
    expect(normalizeTitle('AmÃ©lie')).toBe('amelie');
  });

  it('treats ampersands as "and" and punctuation as separators', () => {
    expect(normalizeTitle('Fast & Furious')).toBe(normalizeTitle('fast and furious'));
    expect(normalizeTitle('Mission: Impossible – Fallout')).toBe('mission impossible fallout');
  });

  it('tolerates bracketed language suffixes and extra whitespace', () => {
    expect(normalizeTitle('  Inception [Hindi] ')).toBe('inception hindi');
    expect(normalizeTitle('The  Matrix')).toBe('matrix');
  });
});

describe('pickUnambiguousMatch', () => {
  const matrixMovie: TmdbCandidate = { id: 603, mediaType: 'movie', title: 'The Matrix', year: 1999 };
  const matrixTv: TmdbCandidate = { id: 999, mediaType: 'tv', title: 'The Matrix', year: 1999 };

  it('filters out candidates of the other media type', () => {
    const picked = pickUnambiguousMatch([matrixTv, matrixMovie], {
      title: 'Matrix',
      year: 1999,
      mediaType: 'movie',
    });
    expect(picked).toEqual(matrixMovie);
  });

  it('requires normalized title equality', () => {
    expect(pickUnambiguousMatch([matrixMovie], { title: 'The Matrix Reloaded', mediaType: 'movie' })).toBeNull();
  });

  it('accepts a single matching candidate', () => {
    const dark: TmdbCandidate = { id: 70523, mediaType: 'tv', title: 'Dark', year: 2017 };
    expect(pickUnambiguousMatch([dark], { title: 'Dark', mediaType: 'tv' })).toEqual(dark);
  });

  it('prefers the exact year when two same-title movies match', () => {
    const original: TmdbCandidate = { id: 1, mediaType: 'movie', title: 'Dune', year: 1984 };
    const remake: TmdbCandidate = { id: 2, mediaType: 'movie', title: 'Dune', year: 2021 };
    expect(pickUnambiguousMatch([original, remake], { title: 'Dune', year: 2021, mediaType: 'movie' })).toEqual(remake);
  });

  it('returns null when two candidates remain equally plausible', () => {
    const earlier: TmdbCandidate = { id: 1, mediaType: 'movie', title: 'Dune', year: 2009 };
    const later: TmdbCandidate = { id: 2, mediaType: 'movie', title: 'Dune', year: 2011 };
    expect(pickUnambiguousMatch([earlier, later], { title: 'Dune', year: 2010, mediaType: 'movie' })).toBeNull();
  });

  it('returns null when two candidates share the exact year', () => {
    const first: TmdbCandidate = { id: 1, mediaType: 'movie', title: 'Dune', year: 2021 };
    const second: TmdbCandidate = { id: 2, mediaType: 'movie', title: 'Dune', year: 2021 };
    expect(pickUnambiguousMatch([first, second], { title: 'Dune', year: 2021, mediaType: 'movie' })).toBeNull();
  });

  it('returns null when the only candidate year differs by more than one', () => {
    const wrong: TmdbCandidate = { id: 1, mediaType: 'movie', title: 'Dune', year: 1984 };
    expect(pickUnambiguousMatch([wrong], { title: 'Dune', year: 1990, mediaType: 'movie' })).toBeNull();
  });

  it('accepts a single candidate whose year is unknown', () => {
    const unknown: TmdbCandidate = { id: 1, mediaType: 'movie', title: 'Dune' };
    expect(pickUnambiguousMatch([unknown], { title: 'Dune', year: 2021, mediaType: 'movie' })).toEqual(unknown);
  });
});

describe('searchTmdb', () => {
  it('maps movie and tv results from /search/multi and sends the api key', async () => {
    const upstream = fakeFetch(jsonResponse({ page: 1, results: [MOVIE_RESULT, TV_RESULT, PERSON_RESULT] }));

    const candidates = await searchTmdb('Inception', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl });

    expect(candidates).toEqual([
      {
        id: 27205,
        mediaType: 'movie',
        title: 'Inception',
        year: 2010,
        posterPath: '/inception.jpg',
        overview: 'A thief who steals corporate secrets through dream-sharing.',
        voteAverage: 8.4,
      },
      {
        id: 1399,
        mediaType: 'tv',
        title: 'Inception',
        year: 2010,
        posterPath: null,
        overview: '',
      },
    ]);

    const url = new URL(upstream.calls[0]);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.themoviedb.org/3/search/multi');
    expect(url.searchParams.get('query')).toBe('Inception');
    expect(url.searchParams.get('api_key')).toBe('test-key');
  });

  it('returns an empty list for a payload without results', async () => {
    const upstream = fakeFetch(jsonResponse({ page: 1 }));
    await expect(
      searchTmdb('Inception', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).resolves.toEqual([]);
  });

  it('throws on a non-OK response without echoing the api key', async () => {
    const upstream = fakeFetch(new Response('nope', { status: 500 }));
    const error = await searchTmdb('Inception', { apiKey: 'secret-key', fetchImpl: upstream.fetchImpl }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('500');
    expect((error as Error).message).not.toContain('secret-key');
  });

  it('refuses to call upstream without an api key', async () => {
    const upstream = fakeFetch();
    await expect(searchTmdb('Inception', { apiKey: '', fetchImpl: upstream.fetchImpl })).rejects.toThrow(
      /API key is not configured/,
    );
    expect(upstream.calls).toHaveLength(0);
  });
});

describe('getTmdbTitle', () => {
  it('resolves a movie title and year', async () => {
    const upstream = fakeFetch(jsonResponse({ id: 27205, title: 'Inception', release_date: '2010-07-15' }));

    await expect(getTmdbTitle(27205, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl })).resolves.toEqual({
      title: 'Inception',
      year: 2010,
    });

    const url = new URL(upstream.calls[0]);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.themoviedb.org/3/movie/27205');
    expect(url.searchParams.get('api_key')).toBe('test-key');
  });

  it('resolves a TV title and year', async () => {
    const upstream = fakeFetch(jsonResponse({ id: 1399, name: 'Breaking Bad', first_air_date: '2008-01-20' }));

    await expect(getTmdbTitle(1399, 'tv', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl })).resolves.toEqual({
      title: 'Breaking Bad',
      year: 2008,
    });
  });

  it('returns null on 404', async () => {
    const upstream = fakeFetch(new Response('', { status: 404 }));
    await expect(
      getTmdbTitle(1, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).resolves.toBeNull();
  });

  it('throws on other non-OK responses', async () => {
    const upstream = fakeFetch(new Response('', { status: 503 }));
    await expect(
      getTmdbTitle(1, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).rejects.toThrow('503');
  });
});

describe('getTmdbDetails', () => {
  it('resolves a movie to the same display fields a search result carries', async () => {
    const upstream = fakeFetch(
      jsonResponse({
        id: 27205,
        title: 'Inception',
        release_date: '2010-07-15',
        poster_path: '/inception.jpg',
        overview: 'A thief who steals corporate secrets through dream-sharing.',
        vote_average: 8.4,
      }),
    );

    await expect(
      getTmdbDetails(27205, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).resolves.toEqual({
      id: 27205,
      mediaType: 'movie',
      title: 'Inception',
      year: 2010,
      posterPath: '/inception.jpg',
      overview: 'A thief who steals corporate secrets through dream-sharing.',
      voteAverage: 8.4,
    });

    const url = new URL(upstream.calls[0]);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.themoviedb.org/3/movie/27205');
    expect(url.searchParams.get('api_key')).toBe('test-key');
  });

  it('resolves TV details from the tv endpoint', async () => {
    const upstream = fakeFetch(
      jsonResponse({
        id: 1399,
        name: 'Breaking Bad',
        first_air_date: '2008-01-20',
        poster_path: null,
        overview: '',
        vote_average: 8.9,
      }),
    );

    await expect(
      getTmdbDetails(1399, 'tv', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).resolves.toEqual({
      id: 1399,
      mediaType: 'tv',
      title: 'Breaking Bad',
      year: 2008,
      posterPath: null,
      overview: '',
      voteAverage: 8.9,
    });

    const url = new URL(upstream.calls[0]);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.themoviedb.org/3/tv/1399');
  });

  it('returns null on 404', async () => {
    const upstream = fakeFetch(new Response('', { status: 404 }));
    await expect(
      getTmdbDetails(1, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl }),
    ).resolves.toBeNull();
  });

  it('throws on other non-OK responses without echoing the api key', async () => {
    const upstream = fakeFetch(new Response('', { status: 503 }));
    const error = await getTmdbDetails(1, 'movie', { apiKey: 'secret-key', fetchImpl: upstream.fetchImpl }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('503');
    expect((error as Error).message).not.toContain('secret-key');
  });
});

describe('upstream timeouts', () => {
  it('bounds searchTmdb requests with a timeout signal', async () => {
    const upstream = fakeFetch(jsonResponse({ results: [] }));
    await searchTmdb('Inception', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl });

    expect(upstream.signals[0]).toBeInstanceOf(AbortSignal);
    expect(upstream.signals[0]?.aborted).toBe(false);
  });

  it('bounds getTmdbTitle requests with a timeout signal', async () => {
    const upstream = fakeFetch(jsonResponse({ id: 1, title: 'Inception' }));
    await getTmdbTitle(1, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl });

    expect(upstream.signals[0]).toBeInstanceOf(AbortSignal);
    expect(upstream.signals[0]?.aborted).toBe(false);
  });

  it('bounds getTmdbDetails requests with a timeout signal', async () => {
    const upstream = fakeFetch(jsonResponse({ id: 1, title: 'Inception' }));
    await getTmdbDetails(1, 'movie', { apiKey: 'test-key', fetchImpl: upstream.fetchImpl });

    expect(upstream.signals[0]).toBeInstanceOf(AbortSignal);
    expect(upstream.signals[0]?.aborted).toBe(false);
  });

  it('composes the timeout with a caller signal', async () => {
    const controller = new AbortController();
    const upstream = fakeFetch(jsonResponse({ results: [] }));
    await searchTmdb('Inception', {
      apiKey: 'test-key',
      fetchImpl: upstream.fetchImpl,
      signal: controller.signal,
    });

    controller.abort();
    expect(upstream.signals[0]?.aborted).toBe(true);
  });
});
