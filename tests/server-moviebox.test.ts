import { describe, expect, it } from 'vitest';
import { createMovieboxClient } from '../server/moviebox';

const TOKEN = 'guest-token-value';
const TOKEN_COOKIE = 'cookie-token-value';
const ACCOUNT_COOKIE = 'cookie-account-value';

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
  signal: AbortSignal | null | undefined;
}

interface QueuedResponse {
  status?: number;
  body?: unknown;
  headers?: Array<[string, string]>;
}

interface FakeUpstreamOptions {
  search?: QueuedResponse[];
  recommend?: QueuedResponse[];
}

const SEARCH_PAYLOAD = {
  code: 0,
  message: 'ok',
  data: {
    pager: { page: 1, perPage: 24, hasMore: false },
    counts: { total: 3 },
    items: [
      {
        subjectId: '111',
        subjectType: 1,
        title: 'Inception [Hindi]',
        releaseDate: '2010-09-01',
        cover: { url: 'https://cdn.example/inception.jpg' },
        imdbRatingValue: '8.8',
      },
      {
        subjectId: '222',
        subjectType: 2,
        title: 'Some Series',
        releaseDate: { year: 2021, month: 3, day: 2 },
        poster: { url: 'https://cdn.example/series.jpg' },
        score: 6.5,
      },
      {
        subjectId: '333',
        subjectType: 5,
        title: 'Some Music Video',
        releaseDate: { year: 2022 },
      },
      { subjectType: 1, title: 'Missing id' },
      null,
    ],
  },
};

const RECOMMEND_PAYLOAD = {
  code: 0,
  message: 'ok',
  data: {
    items: [
      {
        subjectId: '6071361600823381168',
        subjectType: 1,
        title: 'Avengers Endgame: Encore',
        releaseDate: '2026-11-13',
        cover: { url: 'https://cdn.example/avengers.jpeg' },
        imdbRatingValue: '6.0',
      },
    ],
  },
};

function jsonResponse(body: unknown, init: { status?: number; headers?: Array<[string, string]> } = {}): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const [name, value] of init.headers ?? []) headers.append(name, value);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function fakeUpstream(options: FakeUpstreamOptions = {}) {
  const calls: RecordedCall[] = [];
  const searchQueue = [...(options.search ?? [])];
  const recommendQueue = [...(options.recommend ?? [])];

  const fetchImpl: typeof fetch = async (input, init) => {
    const request = init ?? {};
    const url = requestUrl(input);
    calls.push({
      url,
      method: (request.method ?? 'GET').toUpperCase(),
      headers: new Headers(request.headers),
      body: typeof request.body === 'string' ? request.body : undefined,
      signal: request.signal,
    });

    if (url.endsWith('/subject/search-suggest')) {
      return jsonResponse(
        { code: 0, message: 'ok', data: { items: [], keyword: 'avatar', ops: [] } },
        {
          headers: [
            ['x-user', JSON.stringify({ token: TOKEN, userId: 'guest-user', userType: 0, appType: 3 })],
            ['set-cookie', `token=${TOKEN_COOKIE}; Path=/; HttpOnly`],
          ],
        },
      );
    }
    if (url.includes('/app/get-latest-app-pkgs')) {
      return jsonResponse(
        { code: 0, message: 'ok', data: [] },
        { headers: [['set-cookie', `account=${ACCOUNT_COOKIE}; Path=/`]] },
      );
    }
    if (url.endsWith('/subject/search')) {
      const queued = searchQueue.shift();
      return queued
        ? jsonResponse(queued.body ?? {}, { status: queued.status, headers: queued.headers })
        : jsonResponse(SEARCH_PAYLOAD);
    }
    if (url.includes('/web/subject/detail-rec')) {
      const queued = recommendQueue.shift();
      return queued
        ? jsonResponse(queued.body ?? {}, { status: queued.status, headers: queued.headers })
        : jsonResponse(RECOMMEND_PAYLOAD);
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  return {
    calls,
    fetchImpl,
    bootstrapCalls: () => calls.filter((call) => call.url.endsWith('/subject/search-suggest')),
    appPkgsCalls: () => calls.filter((call) => call.url.includes('/app/get-latest-app-pkgs')),
    searchCalls: () => calls.filter((call) => call.url.endsWith('/subject/search')),
    recommendCalls: () => calls.filter((call) => call.url.includes('/web/subject/detail-rec')),
  };
}

describe('createMovieboxClient', () => {
  it('bootstraps a guest session before the first search and sends the bearer token plus cookies', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    await client.search('Inception');

    expect(upstream.bootstrapCalls()).toHaveLength(1);
    expect(upstream.bootstrapCalls()[0].method).toBe('POST');
    expect(upstream.bootstrapCalls()[0].url).toBe('https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search-suggest');
    expect(JSON.parse(upstream.bootstrapCalls()[0].body ?? '{}')).toEqual({ keyword: 'avatar', perPage: 0 });

    expect(upstream.appPkgsCalls()).toHaveLength(1);
    expect(upstream.appPkgsCalls()[0].method).toBe('GET');
    expect(upstream.appPkgsCalls()[0].url).toBe(
      'https://h5.aoneroom.com/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox',
    );

    const order = upstream.calls.map((call) => {
      if (call.url.endsWith('/subject/search-suggest')) return 'bootstrap';
      if (call.url.includes('/app/get-latest-app-pkgs')) return 'app-pkgs';
      if (call.url.endsWith('/subject/search')) return 'search';
      return 'other';
    });
    expect(order).toEqual(['bootstrap', 'app-pkgs', 'search']);

    const searchCall = upstream.searchCalls()[0];
    expect(searchCall.method).toBe('POST');
    expect(searchCall.url).toBe('https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search');
    expect(searchCall.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    const cookie = searchCall.headers.get('cookie') ?? '';
    expect(cookie).toContain(`token=${TOKEN_COOKIE}`);
    expect(cookie).toContain(`account=${ACCOUNT_COOKIE}`);
    expect(JSON.parse(searchCall.body ?? '{}')).toEqual({
      keyword: 'Inception',
      page: 1,
      perPage: 24,
      subjectType: 0,
    });
  });

  it('reuses the guest session for later searches', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    await client.search('Inception');
    await client.search('Interstellar');

    expect(upstream.bootstrapCalls()).toHaveLength(1);
    expect(upstream.appPkgsCalls()).toHaveLength(1);
    expect(upstream.searchCalls()).toHaveLength(2);
  });

  it('bounds every upstream request with an 8s timeout signal', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    await client.search('Inception');
    await client.recommend('123');

    expect(upstream.calls.length).toBeGreaterThan(0);
    for (const call of upstream.calls) {
      expect(call.signal).toBeInstanceOf(AbortSignal);
      expect(call.signal?.aborted).toBe(false);
    }
  });

  it('fetches recommendations from the verified detail-rec endpoint', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    const items = await client.recommend('123');

    const call = upstream.recommendCalls()[0];
    expect(call.method).toBe('GET');
    expect(call.url).toBe(
      'https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec?subjectId=123&page=1&perPage=24',
    );
    expect(call.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(items).toEqual([
      {
        subjectId: '6071361600823381168',
        title: 'Avengers Endgame: Encore',
        subjectType: 1,
        year: 2026,
        poster: 'https://cdn.example/avengers.jpeg',
        score: 6,
      },
    ]);
  });

  it('passes explicit paging options through to the recommend query', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    await client.recommend('456', { page: 2, perPage: 10 });

    expect(upstream.recommendCalls()[0].url).toBe(
      'https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec?subjectId=456&page=2&perPage=10',
    );
  });

  it('maps items defensively and keeps non movie/TV subject types', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    const items = await client.search('Inception');

    expect(items).toEqual([
      {
        subjectId: '111',
        title: 'Inception [Hindi]',
        subjectType: 1,
        year: 2010,
        poster: 'https://cdn.example/inception.jpg',
        score: 8.8,
      },
      {
        subjectId: '222',
        title: 'Some Series',
        subjectType: 2,
        year: 2021,
        poster: 'https://cdn.example/series.jpg',
        score: 6.5,
      },
      { subjectId: '333', title: 'Some Music Video', subjectType: 5, year: 2022 },
    ]);
  });

  it('returns an empty list when the upstream payload has no items array', async () => {
    const upstream = fakeUpstream({
      search: [{ body: { code: 0, message: 'ok', data: { pager: {}, counts: {} } } }],
    });
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    await expect(client.search('Inception')).resolves.toEqual([]);
  });

  it('re-bootstraps once and retries when the first search is rejected with 401', async () => {
    const upstream = fakeUpstream({
      search: [{ status: 401, body: { code: 401, message: 'unauthorized', data: null } }],
    });
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    const items = await client.search('Inception');

    expect(items).toHaveLength(3);
    expect(upstream.bootstrapCalls()).toHaveLength(2);
    expect(upstream.searchCalls()).toHaveLength(2);
  });

  it('fails gracefully after a repeated 401 without leaking tokens or cookies', async () => {
    const upstream = fakeUpstream({
      search: [
        { status: 401, body: { code: 401, message: 'unauthorized', data: null } },
        { status: 401, body: { code: 401, message: 'unauthorized', data: null } },
      ],
    });
    const client = createMovieboxClient({ fetchImpl: upstream.fetchImpl });

    const error = await client.search('Inception').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(upstream.searchCalls()).toHaveLength(2);
    expect(upstream.bootstrapCalls()).toHaveLength(2);

    const message = (error as Error).message;
    expect(message).not.toContain(TOKEN);
    expect(message).not.toContain(TOKEN_COOKIE);
    expect(message).not.toContain(ACCOUNT_COOKIE);
  });

  it('re-bootstraps after the session TTL elapses', async () => {
    let clock = 1_000_000;
    const upstream = fakeUpstream();
    const client = createMovieboxClient({
      fetchImpl: upstream.fetchImpl,
      now: () => clock,
      sessionTtlMs: 60_000,
    });

    await client.search('Inception');
    clock += 59_999;
    await client.search('Inception');
    expect(upstream.bootstrapCalls()).toHaveLength(1);

    clock += 2;
    await client.search('Inception');
    expect(upstream.bootstrapCalls()).toHaveLength(2);
  });

  it('honors webHost and apiHost overrides', async () => {
    const upstream = fakeUpstream();
    const client = createMovieboxClient({
      fetchImpl: upstream.fetchImpl,
      webHost: 'web.example.test',
      apiHost: 'api.example.test',
    });

    await client.search('Inception');
    await client.recommend('123');

    expect(upstream.bootstrapCalls()[0].url).toBe('https://api.example.test/wefeed-h5api-bff/subject/search-suggest');
    expect(upstream.appPkgsCalls()[0].url).toBe(
      'https://web.example.test/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox',
    );
    expect(upstream.searchCalls()[0].url).toBe('https://api.example.test/wefeed-h5api-bff/subject/search');
    expect(upstream.recommendCalls()[0].url).toBe(
      'https://web.example.test/wefeed-h5-bff/web/subject/detail-rec?subjectId=123&page=1&perPage=24',
    );
  });
});
