import { describe, expect, it } from 'vitest';
import { findTraktId, relatedTitles, TraktError } from '../server/trakt';

interface RecordedCall {
  url: string;
  headers: Headers;
  signal: AbortSignal | null | undefined;
}

interface RecordedFetch {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
}

/** A fetch stub that records requests and replays queued responses (or throws) in order. */
function fakeFetch(...responses: Array<Response | Error>): RecordedFetch {
  const calls: RecordedCall[] = [];
  const queue = [...responses];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, headers: new Headers(init?.headers), signal: init?.signal });
    const next = queue.shift();
    if (!next) throw new Error(`Unexpected fetch call: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const CLIENT_ID = 'test-trakt-client-id';

const MOVIE_SEARCH_RESULT = {
  type: 'movie',
  score: 1000,
  movie: {
    title: 'Inception',
    year: 2010,
    ids: { trakt: 16662, slug: 'inception-2010', imdb: 'tt1375666', tmdb: 27205 },
  },
};

const SHOW_SEARCH_RESULT = {
  type: 'show',
  score: 1000,
  show: {
    title: 'Breaking Bad',
    year: 2008,
    ids: { trakt: 1388, slug: 'breaking-bad', imdb: 'tt0903747', tmdb: 1396 },
  },
};

const RELATED_MOVIES = [
  { title: 'Heat', year: 1995, ids: { trakt: 111, slug: 'heat-1995', imdb: 'tt0113277', tmdb: 949 } },
  { title: 'No TMDB id', year: 2000, ids: { trakt: 112, slug: 'no-tmdb', imdb: 'tt0000001', tmdb: null } },
  { title: 'Missing trakt id', year: 2001, ids: { slug: 'missing-trakt' } },
  null,
];

describe('findTraktId', () => {
  it('resolves a TMDB movie id through /search/tmdb/{id}?type=movie', async () => {
    const upstream = fakeFetch(jsonResponse([MOVIE_SEARCH_RESULT]));

    await expect(
      findTraktId(27205, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl }),
    ).resolves.toBe(16662);

    const url = new URL(upstream.calls[0].url);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.trakt.tv/search/tmdb/27205');
    expect(url.searchParams.get('type')).toBe('movie');
  });

  it('asks for a show when the media type is tv', async () => {
    const upstream = fakeFetch(jsonResponse([SHOW_SEARCH_RESULT]));

    await expect(findTraktId(1396, 'tv', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl })).resolves.toBe(
      1388,
    );

    const url = new URL(upstream.calls[0].url);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.trakt.tv/search/tmdb/1396');
    expect(url.searchParams.get('type')).toBe('show');
  });

  it('keeps only the search result of the requested type', async () => {
    const upstream = fakeFetch(jsonResponse([SHOW_SEARCH_RESULT, MOVIE_SEARCH_RESULT]));

    await expect(
      findTraktId(27205, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl }),
    ).resolves.toBe(16662);
  });

  it('returns null when Trakt has no match', async () => {
    const empty = fakeFetch(jsonResponse([]));
    await expect(findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: empty.fetchImpl })).resolves.toBeNull();

    const wrongType = fakeFetch(jsonResponse([SHOW_SEARCH_RESULT]));
    await expect(
      findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: wrongType.fetchImpl }),
    ).resolves.toBeNull();
  });

  it('returns null for a non-array payload', async () => {
    const upstream = fakeFetch(jsonResponse({ error: 'nope' }));
    await expect(
      findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl }),
    ).resolves.toBeNull();
  });
});

describe('relatedTitles', () => {
  it('builds /movies/{id}/related?limit=N and maps ids, title and year', async () => {
    const upstream = fakeFetch(jsonResponse(RELATED_MOVIES));

    const items = await relatedTitles(16662, 'movie', 24, { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl });

    expect(items).toEqual([
      { ids: { trakt: 111, tmdb: 949, imdb: 'tt0113277' }, title: 'Heat', year: 1995 },
      { ids: { trakt: 112, imdb: 'tt0000001' }, title: 'No TMDB id', year: 2000 },
    ]);

    const url = new URL(upstream.calls[0].url);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.trakt.tv/movies/16662/related');
    expect(url.searchParams.get('limit')).toBe('24');
  });

  it('uses the shows endpoint for tv seeds', async () => {
    const upstream = fakeFetch(jsonResponse([]));

    await relatedTitles(1388, 'tv', 10, { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl });

    const url = new URL(upstream.calls[0].url);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.trakt.tv/shows/1388/related');
    expect(url.searchParams.get('limit')).toBe('10');
  });

  it('returns an empty list for a non-array payload', async () => {
    const upstream = fakeFetch(jsonResponse({}));
    await expect(
      relatedTitles(1, 'movie', 10, { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl }),
    ).resolves.toEqual([]);
  });
});

describe('request headers', () => {
  it('sends the client id, API version, JSON content type and a browser UA', async () => {
    const upstream = fakeFetch(jsonResponse([]));

    await findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl });

    const headers = upstream.calls[0].headers;
    expect(headers.get('trakt-api-key')).toBe(CLIENT_ID);
    expect(headers.get('trakt-api-version')).toBe('2');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('user-agent')).toMatch(/Mozilla\/5\.0/);
  });
});

describe('timeouts', () => {
  it('bounds every request with an abort signal', async () => {
    const upstream = fakeFetch(jsonResponse([]));

    await findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl });

    expect(upstream.calls[0].signal).toBeInstanceOf(AbortSignal);
    expect(upstream.calls[0].signal?.aborted).toBe(false);
  });

  it('maps an aborted request to a timeout error', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });

    const error = await findTraktId(1, 'movie', {
      clientId: CLIENT_ID,
      fetchImpl,
      timeoutMs: 5,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TraktError);
    expect((error as TraktError).code).toBe('timeout');
  });
});

describe('error mapping', () => {
  it('throws a typed HTTP error without the client id', async () => {
    const upstream = fakeFetch(new Response('nope', { status: 500 }));

    const error = await findTraktId(1, 'movie', {
      clientId: 'secret-trakt-client-id',
      fetchImpl: upstream.fetchImpl,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TraktError);
    expect((error as TraktError).code).toBe('http');
    expect((error as TraktError).status).toBe(500);
    expect((error as Error).message).toContain('500');
    expect((error as Error).message).not.toContain('secret-trakt-client-id');
  });

  it('maps an invalid JSON body to invalid_response', async () => {
    const upstream = fakeFetch(new Response('not json', { status: 200 }));

    const error = await relatedTitles(1, 'movie', 10, {
      clientId: CLIENT_ID,
      fetchImpl: upstream.fetchImpl,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TraktError);
    expect((error as TraktError).code).toBe('invalid_response');
  });

  it('maps a network failure to a network error', async () => {
    const upstream = fakeFetch(new TypeError('fetch failed'));

    const error = await findTraktId(1, 'movie', { clientId: CLIENT_ID, fetchImpl: upstream.fetchImpl }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(TraktError);
    expect((error as TraktError).code).toBe('network');
  });

  it('refuses to call upstream without a client id', async () => {
    const upstream = fakeFetch();

    const error = await findTraktId(1, 'movie', { clientId: '', fetchImpl: upstream.fetchImpl }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(TraktError);
    expect((error as TraktError).code).toBe('not_configured');
    expect(upstream.calls).toHaveLength(0);
  });
});
